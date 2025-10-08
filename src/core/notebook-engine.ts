import { Notice } from 'obsidian';
import type { ModelGateway } from '../ai/model-gateway';
import type { NotebookRepository } from './notebook-repository';
import type {
  NotebookContext,
  NotebookFlashcard,
  NotebookOverview,
  NotebookQuestion,
  NotebookStudyGuide,
} from './types';

interface StudyArtifactsResult {
  flashcards: NotebookFlashcard[];
  studyGuides: NotebookStudyGuide[];
}

export class NotebookEngine {
  constructor(
    private readonly gateway: ModelGateway,
    private readonly repository: NotebookRepository,
    private readonly notify: (message: string) => void = (message) => new Notice(message),
  ) {}

  async generateOverview(notebookId: string, context: NotebookContext): Promise<NotebookOverview> {
    try {
      const overview = await this.gateway.generateOverview(context);
      await this.repository.saveOverview(notebookId, overview);
      return overview;
    } catch (error) {
      this.handleError('Failed to generate notebook overview', error);
      throw error;
    }
  }

  async answerQuestion(
    notebookId: string,
    context: NotebookContext,
    question: string,
  ): Promise<NotebookQuestion> {
    try {
      const response = await this.gateway.answerQuestion(context, question);
      await this.repository.appendQuestion(notebookId, response);
      return response;
    } catch (error) {
      this.handleError('Unable to contact the model for an answer', error);
      throw error;
    }
  }

  async generateStudyArtifacts(
    notebookId: string,
    context: NotebookContext,
  ): Promise<StudyArtifactsResult> {
    try {
      const result = await this.gateway.generateStudyArtifacts(context);
      await this.repository.saveStudyArtifacts(
        notebookId,
        result.flashcards,
        result.studyGuides,
      );
      return result;
    } catch (error) {
      this.handleError('Failed to generate study materials', error);
      throw error;
    }
  }

  private handleError(message: string, error: unknown): void {
    const reason = error instanceof Error ? error.message : 'Unknown error';
    console.error(message, error);
    this.notify(`${message}: ${reason}`);
  }
}
