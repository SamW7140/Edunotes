import type {
  NotebookContext,
  NotebookFlashcard,
  NotebookOverview,
  NotebookQuestion,
  NotebookStudyGuide,
} from '../core/types';
import type { NotebookLMSettings } from '../settings';
import {
  createOverviewRequest,
  createQuestionRequest,
  createStudyArtifactsRequest,
  parseOverviewResponse,
  parseQuestionResponse,
  parseStudyArtifactsResponse,
} from './remote-types';

interface StudyArtifactsResult {
  flashcards: NotebookFlashcard[];
  studyGuides: NotebookStudyGuide[];
}

type SettingsProvider = () => NotebookLMSettings;

export class ModelGateway {
  constructor(private readonly getSettings: SettingsProvider) {}

  async generateOverview(context: NotebookContext): Promise<NotebookOverview> {
    const settings = this.getSettings();
    if (settings.modelProvider === 'custom-endpoint') {
      const payload = createOverviewRequest(context);
      const response = await this.post(settings.modelEndpoint, payload, parseOverviewResponse);
      return response.overview;
    }

    return this.generateLocalOverview(context);
  }

  async answerQuestion(
    context: NotebookContext,
    question: string,
  ): Promise<NotebookQuestion> {
    const settings = this.getSettings();
    if (settings.modelProvider === 'custom-endpoint') {
      const payload = createQuestionRequest(context, question);
      const response = await this.post(settings.modelEndpoint, payload, parseQuestionResponse);
      return response.question;
    }

    return this.answerQuestionLocally(question);
  }

  async generateStudyArtifacts(context: NotebookContext): Promise<StudyArtifactsResult> {
    const settings = this.getSettings();
    if (settings.modelProvider === 'custom-endpoint') {
      const payload = createStudyArtifactsRequest(context);
      const response = await this.post(settings.modelEndpoint, payload, parseStudyArtifactsResponse);
      return response;
    }

    return this.generateLocalStudyArtifacts(context);
  }

  private async post<T>(
    endpoint: string,
    payload: unknown,
    parser: (value: unknown) => T,
  ): Promise<T> {
    const trimmedEndpoint = endpoint.trim();
    if (!trimmedEndpoint) {
      throw new Error('Custom model endpoint is not configured.');
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    const apiKey = this.getSettings().modelApiKey.trim();
    if (apiKey) {
      headers['X-Api-Key'] = apiKey;
    }

    const response = await fetch(trimmedEndpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const message = await safeReadError(response);
      throw new Error(message ?? `Request failed with status ${response.status}`);
    }

    const data = await response.json();
    return parser(data);
  }

  private generateLocalOverview(context: NotebookContext): NotebookOverview {
    const sentences = context.fullText
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean);
    const summary = sentences.slice(0, 3).join(' ');
    const keyTopics = context.sourceFiles.slice(0, 5);
    const followUpQuestions = sentences
      .slice(3, 6)
      .map((sentence, index) => `What else should I know about ${sentence || `topic ${index + 1}`}?`);

    return {
      summary: summary || 'No summary available yet.',
      keyTopics: keyTopics.length > 0 ? keyTopics : ['Primary notes'],
      followUpQuestions:
        followUpQuestions.length > 0 ? followUpQuestions : ['What are the key takeaways from this notebook?'],
    };
  }

  private answerQuestionLocally(question: string): NotebookQuestion {
    return {
      question,
      answer: 'Connect a custom endpoint to generate AI-powered answers.',
    };
  }

  private generateLocalStudyArtifacts(context: NotebookContext): StudyArtifactsResult {
    const keyTopics = context.sourceFiles.slice(0, 3);
    const flashcards: NotebookFlashcard[] = keyTopics.map((topic) => ({
      prompt: `Describe ${topic}`,
      answer: 'Provide details once a custom model is configured.',
    }));

    const studyGuides: NotebookStudyGuide[] = [
      {
        title: `Study guide for ${context.title}`,
        sections: [
          {
            heading: 'Next steps',
            bullets: [
              'Connect a custom endpoint to receive AI-generated guides.',
              'Review your notes to identify areas that need clarification.',
            ],
          },
        ],
      },
    ];

    return { flashcards, studyGuides };
  }
}

async function safeReadError(response: Response): Promise<string | undefined> {
  try {
    const text = await response.text();
    return text || undefined;
  } catch (error) {
    console.error('Failed to read error response', error);
    return undefined;
  }
}
