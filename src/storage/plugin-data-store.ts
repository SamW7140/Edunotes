import type NotebookLMPlugin from '../../main';
import { NotebookStudyArtifacts } from '../core/notebook-types';

export type ModelProvider = 'notebooklm' | 'custom-endpoint';

export interface NotebookLMSettings {
  modelProvider: ModelProvider;
  modelEndpoint: string;
  modelApiKey: string;
}

interface PersistedData {
  settings: NotebookLMSettings;
  studyArtifacts: Record<string, NotebookStudyArtifacts>;
}

const DEFAULT_SETTINGS: NotebookLMSettings = {
  modelProvider: 'notebooklm',
  modelEndpoint: '',
  modelApiKey: '',
};

const DEFAULT_DATA: PersistedData = {
  settings: DEFAULT_SETTINGS,
  studyArtifacts: {},
};

export class PluginDataStore {
  private data: PersistedData = DEFAULT_DATA;

  constructor(private readonly plugin: NotebookLMPlugin) {}

  async load(): Promise<void> {
    const raw = (await this.plugin.loadData()) as Partial<PersistedData> | null;
    if (raw && raw.settings) {
      this.data = {
        settings: { ...DEFAULT_SETTINGS, ...raw.settings },
        studyArtifacts: raw.studyArtifacts ?? {},
      };
    } else {
      this.data = DEFAULT_DATA;
    }
  }

  getSettings(): NotebookLMSettings {
    return this.data.settings;
  }

  async updateSettings(update: Partial<NotebookLMSettings>): Promise<void> {
    this.data = {
      ...this.data,
      settings: { ...this.data.settings, ...update },
    };
    await this.save();
  }

  async storeStudyArtifacts(hash: string, artifacts: NotebookStudyArtifacts): Promise<void> {
    this.data = {
      ...this.data,
      studyArtifacts: { ...this.data.studyArtifacts, [hash]: artifacts },
    };
    await this.save();
  }

  getStudyArtifacts(hash: string): NotebookStudyArtifacts | undefined {
    return this.data.studyArtifacts[hash];
  }

  private async save(): Promise<void> {
    await this.plugin.saveData(this.data);
  }
}

export const createDefaultSettings = (): NotebookLMSettings => ({ ...DEFAULT_SETTINGS });
