import { App, normalizePath, requestUrl } from 'obsidian';
import { Buffer } from 'buffer';
import type { NotebookDefinition, NotebookAudioOverview, NotebookOverview } from '../notebooks/types';
import type { NotebookLMSettings } from '../core/settings';
import type { RemoteAudioOverviewRequest, RemoteAudioOverviewResponse, RemoteResponseEnvelope } from './remote-types';

type GenerateParams = {
  notebook: NotebookDefinition;
  overview: NotebookOverview;
  existing?: NotebookAudioOverview | null;
};

type AudioProvider = NotebookLMSettings['audioProvider'];

type RemoteResult = RemoteResponseEnvelope<RemoteAudioOverviewResponse> | RemoteAudioOverviewResponse;

type AudioInfo = {
  base64: string;
  mimeType: string;
  extension: string;
  durationSeconds: number | null;
  voice: string | null;
};

export class AudioOverviewService {
  private readonly app: App;
  private readonly getSettings: () => NotebookLMSettings;

  constructor(options: { app: App; getSettings: () => NotebookLMSettings }) {
    this.app = options.app;
    this.getSettings = options.getSettings;
  }

  async generate(params: GenerateParams): Promise<NotebookAudioOverview | null> {
    const settings = this.getSettings();
    const provider = settings.audioProvider;

    if (provider === 'disabled') {
      if (params.existing?.filePath) {
        await this.deleteAudioFile(params.existing.filePath);
      }
      return null;
    }

    if (!params.overview.summary.trim()) {
      return null;
    }

    if (provider !== 'custom-endpoint') {
      console.warn(`Unsupported audio provider: ${provider}`);
      return params.existing ?? null;
    }

    const remote = await this.callRemote(settings, params);
    const audio = this.parseAudio(remote, settings);

    const outputFolder = this.resolveOutputFolder(settings.audioOutputFolder);
    await this.ensureFolder(outputFolder);

    const fileName = this.buildFileName(params.notebook, audio.extension);
    const path = normalizePath(`${outputFolder}/${fileName}`);
    const buffer = Buffer.from(audio.base64, 'base64');

    await this.app.vault.adapter.writeBinary(path, buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));

    if (params.existing?.filePath && normalizePath(params.existing.filePath) !== path) {
      await this.deleteAudioFile(params.existing.filePath);
    }

    const now = new Date().toISOString();

    return {
      id: `audio_${Date.now().toString(36)}`,
      filePath: path,
      mimeType: audio.mimeType,
      format: audio.extension,
      provider,
      generatedAt: now,
      contextHash: params.overview.contextHash,
      durationSeconds: audio.durationSeconds,
      voice: audio.voice,
    };
  }

  private async callRemote(
    settings: NotebookLMSettings,
    params: GenerateParams,
  ): Promise<RemoteAudioOverviewResponse> {
    const endpoint = settings.audioEndpoint.trim();
    if (!endpoint) {
      throw new Error('Set an audio endpoint URL in NotebookLM settings to enable audio overviews.');
    }

    const payload: RemoteAudioOverviewRequest = {
      notebook: {
        id: params.notebook.id,
        name: params.notebook.name,
        tag: params.notebook.tag,
        description: params.notebook.description ?? null,
        createdAt: params.notebook.createdAt,
        updatedAt: params.notebook.updatedAt,
      },
      summary: params.overview.summary,
      contextHash: params.overview.contextHash,
      format: settings.audioFormat.trim() || 'mp3',
      voice: settings.audioVoice.trim() || undefined,
    };

    const response = await requestUrl({
      url: endpoint,
      method: 'POST',
      headers: this.buildHeaders(settings.audioApiKey, settings.audioProvider),
      body: JSON.stringify({ action: 'generate-audio-overview', payload }),
      throw: false,
    });

    if (response.status >= 400) {
      const snippet = response.text ? response.text.slice(0, 200) : 'Unknown error';
      throw new Error(`Audio endpoint responded with ${response.status}: ${snippet}`);
    }

    const rawBody = (response.json ?? (response.text ? JSON.parse(response.text) : null)) as RemoteResult | null;
    if (!rawBody) {
      throw new Error('Audio endpoint returned an empty response.');
    }

    if (typeof rawBody === 'object' && 'success' in rawBody) {
      if (!rawBody.success) {
        throw new Error(rawBody.error || 'Audio endpoint reported an error.');
      }
      if (!rawBody.data) {
        throw new Error('Audio endpoint response did not include data.');
      }
      return rawBody.data;
    }

    return rawBody as RemoteAudioOverviewResponse;
  }

  private parseAudio(response: RemoteAudioOverviewResponse, settings: NotebookLMSettings): AudioInfo {
    const audioField = (response as { audioContent?: unknown; audio?: unknown }).audioContent ?? response.audio;
    let base64: string | null = null;
    let mimeType: string | null = null;
    let extension: string | null = null;
    let durationSeconds: number | null = null;
    let voice: string | null = null;

    if (typeof audioField === 'string') {
      base64 = audioField;
    } else if (audioField && typeof audioField === 'object') {
      const record = audioField as Record<string, unknown>;
      base64 = typeof record.content === 'string' ? record.content : typeof record.base64 === 'string' ? record.base64 : null;
      mimeType = typeof record.mimeType === 'string' ? record.mimeType : null;
      extension = typeof record.fileExtension === 'string' ? record.fileExtension : null;
      durationSeconds = typeof record.durationSeconds === 'number' ? record.durationSeconds : null;
      voice = typeof record.voice === 'string' ? record.voice : null;
    }

    if (!base64) {
      throw new Error('Audio endpoint did not include base64 audio content.');
    }

    const requestedFormat = settings.audioFormat.trim().toLowerCase() || 'mp3';
    const resolvedExtension = (extension || requestedFormat || 'mp3').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'mp3';
    const resolvedMime =
      mimeType ||
      (resolvedExtension === 'wav'
        ? 'audio/wav'
        : resolvedExtension === 'ogg'
          ? 'audio/ogg'
          : 'audio/mpeg');

    return {
      base64,
      mimeType: resolvedMime,
      extension: resolvedExtension,
      durationSeconds,
      voice,
    };
  }

  private buildHeaders(apiKey: string, provider: AudioProvider): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-NotebookLM-Action': 'generate-audio-overview',
    };
    const trimmed = apiKey.trim();
    if (provider === 'custom-endpoint' && trimmed.length > 0) {
      headers.Authorization = `Bearer ${trimmed}`;
    }
    return headers;
  }

  private resolveOutputFolder(folder: string): string {
    const trimmed = folder.trim();
    return trimmed.length > 0 ? normalizePath(trimmed) : normalizePath('NotebookLM/audio');
  }

  private async ensureFolder(folder: string): Promise<void> {
    const exists = await this.app.vault.adapter.exists(folder);
    if (!exists) {
      await this.app.vault.adapter.mkdir(folder);
    }
  }

  private buildFileName(notebook: NotebookDefinition, extension: string): string {
    const safeName = notebook.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'notebook';
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safeExtension = extension.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'mp3';
    return `${safeName}-${timestamp}.${safeExtension}`;
  }

  private async deleteAudioFile(path: string): Promise<void> {
    try {
      const normalized = normalizePath(path);
      if (await this.app.vault.adapter.exists(normalized)) {
        await this.app.vault.adapter.remove(normalized);
      }
    } catch (error) {
      console.warn('Failed to delete audio overview file', path, error);
    }
  }
}
