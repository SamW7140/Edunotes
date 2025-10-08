import type { NotebookFlashcard, NotebookOverview, NotebookQuestion, NotebookStudyGuide } from '../core/types';
import { DEFAULT_SETTINGS, type NotebookLMSettings } from '../settings';

export interface NotebookRecord {
  overview?: NotebookOverview;
  questions: NotebookQuestion[];
  flashcards: NotebookFlashcard[];
  studyGuides: NotebookStudyGuide[];
}

interface PluginSaveData {
  settings: NotebookLMSettings;
  notebooks: Record<string, NotebookRecord>;
}

const DEFAULT_NOTEBOOK: NotebookRecord = {
  overview: undefined,
  questions: [],
  flashcards: [],
  studyGuides: [],
};

const DEFAULT_DATA: PluginSaveData = {
  settings: DEFAULT_SETTINGS,
  notebooks: {},
};

type LoadFn = () => Promise<PluginSaveData | undefined>;
type SaveFn = (data: PluginSaveData) => Promise<void>;

export class PluginDataStore {
  private data: PluginSaveData = DEFAULT_DATA;

  constructor(private readonly loadFn: LoadFn, private readonly saveFn: SaveFn) {}

  async load(): Promise<void> {
    const raw = await this.loadFn();
    if (!raw) {
      this.data = {
        settings: { ...DEFAULT_SETTINGS },
        notebooks: {},
      };
      return;
    }

    this.data = {
      settings: { ...DEFAULT_SETTINGS, ...raw.settings },
      notebooks: raw.notebooks ?? {},
    };
  }

  getSettings(): NotebookLMSettings {
    return this.data.settings;
  }

  async updateSettings(update: Partial<NotebookLMSettings>): Promise<NotebookLMSettings> {
    this.data = {
      ...this.data,
      settings: {
        ...this.data.settings,
        ...update,
      },
    };
    await this.persist();
    return this.data.settings;
  }

  getNotebook(notebookId: string): NotebookRecord {
    const record = this.ensureNotebook(notebookId);
    return this.cloneNotebook(record);
  }

  async updateNotebook(
    notebookId: string,
    updater: (draft: NotebookRecord) => void,
  ): Promise<NotebookRecord> {
    const current = this.ensureNotebook(notebookId);
    const draft = this.cloneNotebook(current);
    updater(draft);
    this.data.notebooks[notebookId] = draft;
    await this.persist();
    return this.cloneNotebook(draft);
  }

  private ensureNotebook(notebookId: string): NotebookRecord {
    if (!this.data.notebooks[notebookId]) {
      this.data.notebooks[notebookId] = this.cloneNotebook(DEFAULT_NOTEBOOK);
    }
    return this.data.notebooks[notebookId];
  }

  private async persist(): Promise<void> {
    await this.saveFn(this.data);
  }

  private cloneNotebook(record: NotebookRecord): NotebookRecord {
    return {
      overview: record.overview
        ? {
            ...record.overview,
            keyTopics: [...record.overview.keyTopics],
            followUpQuestions: [...record.overview.followUpQuestions],
          }
        : undefined,
      questions: record.questions.map((question) => ({
        ...question,
        sources: question.sources ? [...question.sources] : undefined,
      })),
      flashcards: record.flashcards.map((card) => ({ ...card })),
      studyGuides: record.studyGuides.map((guide) => ({
        ...guide,
        sections: guide.sections.map((section) => ({
          ...section,
          bullets: [...section.bullets],
        })),
      })),
    };
  }
}
