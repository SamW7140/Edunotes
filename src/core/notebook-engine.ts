import { Notice } from 'obsidian';
import ModelGateway from '../ai/model-gateway';
import {
  NotebookContext,
  NotebookOverview,
  NotebookQuestion,
  NotebookStudyArtifacts,
} from './notebook-types';
import { NotebookRepository } from '../storage/notebook-repository';

export class NotebookEngine {
  constructor(
    private readonly gateway: ModelGateway,
    private readonly repository: NotebookRepository
  ) {}

  async generateOverview(context: NotebookContext): Promise<NotebookOverview | undefined> {
    try {
      return await this.gateway.generateOverview(context);
    } catch (error) {
      this.reportError('Unable to generate overview', error);
      return undefined;
    }
  }

  async answerQuestion(
    context: NotebookContext,
    question: string,
    history: NotebookQuestion[] = []
  ): Promise<NotebookQuestion | undefined> {
    try {
      return await this.gateway.answerQuestion(context, question, history);
    } catch (error) {
      this.reportError('Unable to answer question', error);
      return undefined;
    }
  }

  async generateStudyArtifacts(context: NotebookContext): Promise<NotebookStudyArtifacts | undefined> {
    try {
      const artifacts = await this.gateway.generateStudyArtifacts(context);
      await this.repository.storeStudyArtifacts(context, artifacts);
      return artifacts;
    } catch (error) {
      this.reportError('Unable to generate study artifacts', error);
      return undefined;
    }
  }

  private reportError(message: string, error: unknown): void {
    console.error(message, error);
    new Notice(`${message}: ${(error as Error)?.message ?? 'Unknown error'}`);
  }
}

export default NotebookEngine;
