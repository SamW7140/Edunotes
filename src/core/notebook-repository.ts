import type {
  NotebookFlashcard,
  NotebookOverview,
  NotebookQuestion,
  NotebookStudyGuide,
} from './types';
import { PluginDataStore, type NotebookRecord } from '../data/plugin-data-store';

export class NotebookRepository {
  constructor(private readonly store: PluginDataStore) {}

  getNotebook(notebookId: string): NotebookRecord {
    return this.store.getNotebook(notebookId);
  }

  async saveOverview(notebookId: string, overview: NotebookOverview): Promise<void> {
    await this.store.updateNotebook(notebookId, (draft) => {
      draft.overview = overview;
    });
  }

  async appendQuestion(notebookId: string, question: NotebookQuestion): Promise<void> {
    await this.store.updateNotebook(notebookId, (draft) => {
      draft.questions.push(question);
    });
  }

  async saveStudyArtifacts(
    notebookId: string,
    flashcards: NotebookFlashcard[],
    studyGuides: NotebookStudyGuide[],
  ): Promise<void> {
    await this.store.updateNotebook(notebookId, (draft) => {
      draft.flashcards = flashcards;
      draft.studyGuides = studyGuides;
    });
  }
}
