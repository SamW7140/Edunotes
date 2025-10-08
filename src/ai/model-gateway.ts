import { serializeNotebookContext, parseOverviewResponse, parseQuestionResponse, parseStudyArtifactsResponse } from './remote-types';
import {
  NotebookContext,
  NotebookOverview,
  NotebookQuestion,
  NotebookStudyArtifacts,
} from '../core/notebook-types';
import { PluginDataStore } from '../storage/plugin-data-store';

interface FetchLike {
  (input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

const DEFAULT_HEADERS = { 'Content-Type': 'application/json' } as const;

export class ModelGateway {
  constructor(
    private readonly store: PluginDataStore,
    private readonly fetchImpl: FetchLike = fetch
  ) {}

  async generateOverview(context: NotebookContext): Promise<NotebookOverview> {
    if (this.store.getSettings().modelProvider === 'custom-endpoint') {
      const payload = await this.dispatchToRemote('overview', { context: serializeNotebookContext(context) });
      return parseOverviewResponse(payload);
    }
    return this.generateOverviewLocally(context);
  }

  async answerQuestion(
    context: NotebookContext,
    question: string,
    history: NotebookQuestion[] = []
  ): Promise<NotebookQuestion> {
    if (this.store.getSettings().modelProvider === 'custom-endpoint') {
      const payload = await this.dispatchToRemote('question', {
        context: serializeNotebookContext(context),
        question,
        history,
      });
      return parseQuestionResponse(payload);
    }
    return this.answerQuestionLocally(context, question, history);
  }

  async generateStudyArtifacts(context: NotebookContext): Promise<NotebookStudyArtifacts> {
    if (this.store.getSettings().modelProvider === 'custom-endpoint') {
      const payload = await this.dispatchToRemote('artifacts', {
        context: serializeNotebookContext(context),
      });
      return parseStudyArtifactsResponse(payload);
    }
    return this.generateStudyArtifactsLocally(context);
  }

  private async dispatchToRemote(action: string, body: Record<string, unknown>): Promise<unknown> {
    const settings = this.store.getSettings();
    const endpoint = settings.modelEndpoint.trim();
    if (!endpoint) {
      throw new Error('Custom model endpoint is not configured.');
    }

    const headers: Record<string, string> = { ...DEFAULT_HEADERS };
    if (settings.modelApiKey.trim()) {
      headers['Authorization'] = `Bearer ${settings.modelApiKey.trim()}`;
    }

    const response = await this.fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ action, ...body }),
    });

    if (!response.ok) {
      throw new Error(`Model endpoint request failed with status ${response.status}`);
    }

    const payload = await response.json();
    return payload;
  }

  private async generateOverviewLocally(context: NotebookContext): Promise<NotebookOverview> {
    const joined = context.chunks.map((chunk) => chunk.content).join('\n\n');
    const summary = joined.slice(0, 500) || 'No content available to summarize.';
    const sentences = summary.split(/(?<=[.!?])\s+/).filter(Boolean);
    const keyPoints = sentences.slice(0, 3);
    return {
      summary,
      keyPoints,
      followUpQuestions: ['What topics need deeper research?', 'How does this relate to previous notes?'],
    };
  }

  private async answerQuestionLocally(
    context: NotebookContext,
    question: string,
    history: NotebookQuestion[]
  ): Promise<NotebookQuestion> {
    const allText = context.chunks.map((chunk) => chunk.content).join('\n');
    const matched = allText.includes(question)
      ? 'The notebook already covers this topic directly in the provided content.'
      : 'No direct answer was found. Consider consulting additional sources or expanding the notebook.';
    return {
      question,
      answer: matched,
      sources: history.map((entry) => entry.question),
    };
  }

  private async generateStudyArtifactsLocally(context: NotebookContext): Promise<NotebookStudyArtifacts> {
    const flashcards = context.chunks.slice(0, 5).map((chunk) => ({
      prompt: chunk.heading ?? `What is discussed in chunk ${chunk.id}?`,
      answer: chunk.content.slice(0, 200),
    }));

    const studyGuides = [
      {
        title: context.notebook.title,
        sections: context.chunks.map((chunk) => ({
          heading: chunk.heading ?? `Section ${chunk.id}`,
          body: chunk.content,
        })),
      },
    ];

    return { flashcards, studyGuides };
  }
}

export default ModelGateway;
