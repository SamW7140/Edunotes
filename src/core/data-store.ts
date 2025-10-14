import { Events, type Plugin } from 'obsidian';
import { DEFAULT_SETTINGS, mergeSettings, type NotebookLMSettings } from './settings';
import type {
  NotebookDefinition,
  NotebookAnalysisSnapshot,
  NotebookConversationTurn,
  NotebookExportRecord,
  NotebookSourcePreferences,
  NotebookRunRecord,
} from '../notebooks/types';
import { createEmptyNotebookAnalysis } from '../notebooks/types';

export interface NotebookLMDataSchema {
  version: number;
  settings: NotebookLMSettings;
  notebooks: NotebookDefinition[];
}

const DATA_VERSION = 1;

const DEFAULT_DATA: NotebookLMDataSchema = {
  version: DATA_VERSION,
  settings: DEFAULT_SETTINGS,
  notebooks: [],
};

type StoreChangeEvent = {
  settings: NotebookLMSettings;
  notebooks: NotebookDefinition[];
};

export class PluginDataStore extends Events {
  private data: NotebookLMDataSchema = DEFAULT_DATA;
  private readonly plugin: Plugin;

  constructor(plugin: Plugin) {
    super();
    this.plugin = plugin;
  }

  async load(): Promise<void> {
    const stored = (await this.plugin.loadData()) as Partial<NotebookLMDataSchema> | null;

    const rawNotebooks = stored?.notebooks;
    const storedNotebooks = Array.isArray(rawNotebooks) ? rawNotebooks : [];

    this.data = {
      version: DATA_VERSION,
      settings: mergeSettings(DEFAULT_SETTINGS, stored?.settings),
      notebooks: storedNotebooks.map((notebook) => this.normalizeNotebook(notebook as Partial<NotebookDefinition>)),
    };
  }

  getSettings(): NotebookLMSettings {
    return { ...this.data.settings };
  }

  async updateSettings(updater: (settings: NotebookLMSettings) => NotebookLMSettings): Promise<void> {
    const updated = updater({ ...this.data.settings });
    this.data = {
      ...this.data,
      settings: { ...updated },
    };
    await this.save();
    this.emitChange();
  }

  setLastActiveNotebook(id: string | null): Promise<void> {
    return this.updateSettings((settings) => ({
      ...settings,
      lastActiveNotebookId: id,
    }));
  }

  getNotebooks(): NotebookDefinition[] {
    return this.data.notebooks.map((notebook) => this.cloneNotebook(notebook));
  }

  async replaceNotebooks(notebooks: NotebookDefinition[]): Promise<void> {
    this.data = {
      ...this.data,
      notebooks: notebooks.map((nb) => this.cloneNotebook(nb)),
    };
    await this.save();
    this.emitChange();
  }

  async mutateNotebooks(
    mutator: (notebooks: NotebookDefinition[]) => NotebookDefinition[],
  ): Promise<NotebookDefinition[]> {
    const next = mutator(this.getNotebooks());
    await this.replaceNotebooks(next);
    return next;
  }

  private async save(): Promise<void> {
    await this.plugin.saveData(this.data);
  }

  private emitChange(): void {
    const payload: StoreChangeEvent = {
      settings: this.getSettings(),
      notebooks: this.getNotebooks(),
    };
    this.trigger('change', payload);
  }

  private normalizeNotebook(raw: Partial<NotebookDefinition>): NotebookDefinition {
    const analysis = this.cloneAnalysis(raw.analysis ?? createEmptyNotebookAnalysis());
    const conversation = Array.isArray(raw.conversation)
      ? raw.conversation.map((turn) => ({ ...turn, citations: turn.citations ? [...turn.citations] : undefined }))
      : [];
    const exports = Array.isArray(raw.exports)
      ? raw.exports.map((entry) => ({ ...entry }))
      : [];

    return {
      id: raw.id ?? `nb_${Date.now().toString(36)}`,
      name: raw.name ?? 'Untitled notebook',
      tag: raw.tag ?? '#untitled',
      description: raw.description ?? undefined,
      createdAt: raw.createdAt ?? new Date().toISOString(),
      updatedAt: raw.updatedAt ?? new Date().toISOString(),
      analysis,
      conversation,
      exports,
      sourcePreferences: this.cloneSourcePreferences(raw.sourcePreferences),
      history: this.cloneHistory((raw as { history?: NotebookRunRecord[] | null }).history ?? null),
    };
  }

  private cloneNotebook(notebook: NotebookDefinition): NotebookDefinition {
    return {
      ...notebook,
      analysis: this.cloneAnalysis(notebook.analysis),
      conversation: notebook.conversation.map((turn) => ({
        ...turn,
        citations: turn.citations ? [...turn.citations] : undefined,
      })),
      exports: notebook.exports.map((entry) => ({ ...entry })),
      sourcePreferences: this.cloneSourcePreferences(notebook.sourcePreferences),
      history: this.cloneHistory(notebook.history),
    };
  }

  private cloneAnalysis(analysis: NotebookAnalysisSnapshot): NotebookAnalysisSnapshot {
    return {
      overview: analysis.overview
        ? {
            ...analysis.overview,
            citations: analysis.overview.citations.map((citation) => ({ ...citation })),
          }
        : null,
      questions: analysis.questions.map((question) => ({
        ...question,
        citations: question.citations.map((citation) => ({ ...citation })),
      })),
      flashcards: analysis.flashcards.map((card) => ({ ...card })),
      studyGuide: analysis.studyGuide
        ? {
            ...analysis.studyGuide,
            sections: analysis.studyGuide.sections.map((section) => ({
              ...section,
              bulletPoints: [...section.bulletPoints],
              sourcePaths: [...section.sourcePaths],
            })),
          }
        : null,
      audioOverview: analysis.audioOverview ? { ...analysis.audioOverview } : null,
      lastGeneratedAt: analysis.lastGeneratedAt,
    };
  }

  private cloneSourcePreferences(preferences?: NotebookSourcePreferences | null): NotebookSourcePreferences {
    const safe = preferences ?? { excluded: [], order: [] };
    const excludedSource = Array.isArray((safe as Partial<NotebookSourcePreferences>).excluded)
      ? (safe as Partial<NotebookSourcePreferences>).excluded!
      : [];
    const orderSource = Array.isArray((safe as Partial<NotebookSourcePreferences>).order)
      ? (safe as Partial<NotebookSourcePreferences>).order!
      : [];
    return {
      excluded: Array.from(new Set(excludedSource)).sort(),
      order: Array.from(new Set(orderSource)),
    };
  }

  private cloneHistory(history: NotebookRunRecord[] | null | undefined): NotebookRunRecord[] {
    if (!history || !Array.isArray(history)) {
      return [];
    }
    return history
      .filter((entry): entry is NotebookRunRecord => !!entry && typeof entry === 'object')
      .map((entry) => ({
        id: entry.id ?? `run_${Date.now().toString(36)}`,
        type: entry.type ?? 'generation',
        artifacts: Array.isArray(entry.artifacts) ? [...entry.artifacts] : undefined,
        scope: entry.scope
          ? {
              overview: !!entry.scope.overview,
              questions: !!entry.scope.questions,
              flashcards: !!entry.scope.flashcards,
              studyGuide: !!entry.scope.studyGuide,
              audio: !!entry.scope.audio,
            }
          : null,
        format: entry.format === 'json' ? 'json' : entry.format === 'markdown' ? 'markdown' : undefined,
        targetPath: typeof entry.targetPath === 'string' ? entry.targetPath : null,
        contextHash: typeof entry.contextHash === 'string' ? entry.contextHash : null,
        startedAt: typeof entry.startedAt === 'string' ? entry.startedAt : new Date().toISOString(),
        completedAt: typeof entry.completedAt === 'string' ? entry.completedAt : null,
        durationMs:
          typeof entry.durationMs === 'number' && Number.isFinite(entry.durationMs) && entry.durationMs >= 0
            ? entry.durationMs
            : null,
        status: entry.status === 'failed' ? 'failed' : entry.status === 'succeeded' ? 'succeeded' : 'running',
        error: typeof entry.error === 'string' ? entry.error : null,
      }));
  }
}
