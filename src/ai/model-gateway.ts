import { requestUrl } from 'obsidian';
import type { NotebookLMSettings } from '../core/settings';
import type {
  NotebookCitation,
  NotebookOverview,
  NotebookQuestion,
  NotebookFlashcard,
  NotebookStudyGuide,
  NotebookStudyGuideSection,
} from '../notebooks/types';
import type { NotebookContext, NotebookContextChunk } from './context-builder';
import type {
  RemoteModelAction,
  RemoteNotebookContext,
  RemoteOverviewRequest,
  RemoteOverviewResponse,
  RemoteQuestionRequest,
  RemoteQuestionResponse,
  RemoteResponseEnvelope,
  RemoteStudyMaterialsRequest,
  RemoteStudyMaterialsResponse,
} from './remote-types';

export interface OverviewGenerationResult {
  overview: NotebookOverview;
}

export interface QuestionAnswerResult {
  answer: string;
  citations: NotebookCitation[];
}

export interface StudyArtifactsResult {
  questions: NotebookQuestion[];
  flashcards: NotebookFlashcard[];
  studyGuide: NotebookStudyGuide | null;
}

export interface StudyArtifactSelection {
  questions: boolean;
  flashcards: boolean;
  studyGuide: boolean;
}

interface ModelGatewayOptions {
  getSettings: () => NotebookLMSettings;
}

export class ModelGateway {
  private readonly getSettings: () => NotebookLMSettings;

  constructor(options: ModelGatewayOptions) {
    this.getSettings = options.getSettings;
  }

  async generateOverview(context: NotebookContext, contextHash: string): Promise<OverviewGenerationResult> {
    const settings = this.getSettings();
    if (settings.modelProvider === 'custom-endpoint') {
      const payload: RemoteOverviewRequest = {
        context: this.serializeContext(context),
        contextHash,
      };
      const response = await this.callRemote<RemoteOverviewRequest, RemoteOverviewResponse>('generate-overview', payload);
      const overview = this.normalizeOverview(response.overview, contextHash);
      return { overview };
    }

    return this.generateLocalOverview(context, contextHash);
  }

  async answerQuestion(context: NotebookContext, question: string): Promise<QuestionAnswerResult> {
    const settings = this.getSettings();
    if (settings.modelProvider === 'custom-endpoint') {
      const payload: RemoteQuestionRequest = {
        context: this.serializeContext(context),
        question,
      };
      const response = await this.callRemote<RemoteQuestionRequest, RemoteQuestionResponse>('answer-question', payload);
      return this.normalizeQuestionAnswer(response);
    }

    return this.generateLocalQuestionAnswer(context, question);
  }

  async generateStudyArtifacts(
    context: NotebookContext,
    contextHash: string,
    scope?: Partial<StudyArtifactSelection>,
  ): Promise<StudyArtifactsResult> {
    const selection = this.resolveStudyArtifactSelection(scope);
    if (!selection.questions && !selection.flashcards && !selection.studyGuide) {
      return { questions: [], flashcards: [], studyGuide: null };
    }
    const settings = this.getSettings();
    if (settings.modelProvider === 'custom-endpoint') {
      const payload: RemoteStudyMaterialsRequest = {
        context: this.serializeContext(context),
        contextHash,
        options: {
          enableFlashcards: settings.enableFlashcards && selection.flashcards,
          enableStudyGuides: settings.enableStudyGuides && selection.studyGuide,
          includeQuestions: selection.questions,
          includeFlashcards: selection.flashcards,
          includeStudyGuide: selection.studyGuide,
        },
      };
      const response = await this.callRemote<RemoteStudyMaterialsRequest, RemoteStudyMaterialsResponse>(
        'generate-study-materials',
        payload,
      );
      const normalized = this.normalizeStudyArtifacts(response, contextHash);
      return {
        questions: selection.questions ? normalized.questions : [],
        flashcards:
          selection.flashcards && settings.enableFlashcards ? normalized.flashcards : [],
        studyGuide:
          selection.studyGuide && settings.enableStudyGuides ? normalized.studyGuide : null,
      };
    }

    return this.generateLocalStudyArtifacts(context, contextHash, selection);
  }

  private async callRemote<TRq, TRs>(action: RemoteModelAction, payload: TRq): Promise<TRs> {
    const settings = this.getSettings();
    const endpoint = settings.modelEndpoint.trim();
    if (!endpoint) {
      throw new Error('Set a custom model endpoint in NotebookLM settings to use the Python Edunotes integration.');
    }

    try {
      const response = await requestUrl({
        url: endpoint,
        method: 'POST',
        headers: this.buildRemoteHeaders(settings.modelApiKey, action),
        body: JSON.stringify({ action, payload }),
        throw: false,
      });

      if (response.status >= 400) {
        const snippet = response.text ? response.text.slice(0, 200) : 'Unknown error';
        throw new Error(`Remote model request failed (${response.status}): ${snippet}`);
      }

      const rawBody = (response.json ?? (response.text ? JSON.parse(response.text) : null)) as
        | RemoteResponseEnvelope<TRs>
        | TRs
        | null;
      if (!rawBody) {
        throw new Error('Remote model response was empty.');
      }

      if (typeof rawBody === 'object' && 'success' in rawBody) {
        const envelope = rawBody as RemoteResponseEnvelope<TRs>;
        if (!envelope.success) {
          throw new Error(envelope.error || 'Remote model reported an error.');
        }
        if (envelope.data === undefined) {
          throw new Error('Remote model response did not include data.');
        }
        return envelope.data;
      }

      return rawBody as TRs;
    } catch (error) {
      if (error instanceof Error) {
        throw new Error(`Remote NotebookLM request failed: ${error.message}`);
      }
      throw new Error('Remote NotebookLM request failed due to an unknown error.');
    }
  }

  private buildRemoteHeaders(apiKey: string, action: RemoteModelAction): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-NotebookLM-Action': action,
    };
    const trimmed = apiKey.trim();
    if (trimmed.length > 0) {
      headers.Authorization = `Bearer ${trimmed}`;
    }
    return headers;
  }

  private serializeContext(context: NotebookContext): RemoteNotebookContext {
    return {
      notebook: {
        id: context.notebook.id,
        name: context.notebook.name,
        tag: context.notebook.tag,
        description: context.notebook.description ?? null,
        createdAt: context.notebook.createdAt,
        updatedAt: context.notebook.updatedAt,
      },
      totalLength: context.totalLength,
      chunks: context.chunks.map((chunk) => ({
        filePath: chunk.file.path,
        heading: chunk.heading,
        content: chunk.content,
        length: chunk.length,
      })),
    };
  }

  private normalizeOverview(raw: unknown, fallbackContextHash: string): NotebookOverview {
    if (!raw || typeof raw !== 'object') {
      throw new Error('Remote overview payload was empty.');
    }
    const data = raw as Record<string, unknown>;
    const summary = typeof data.summary === 'string' ? data.summary : null;
    if (!summary) {
      throw new Error('Remote overview did not include a summary.');
    }
    const citations = this.normalizeCitations(data.citations);
    const generatedAt = typeof data.generatedAt === 'string' && data.generatedAt.length > 0
      ? data.generatedAt
      : new Date().toISOString();
    const contextHash = typeof data.contextHash === 'string' && data.contextHash.length > 0
      ? data.contextHash
      : fallbackContextHash;
    return {
      summary,
      citations,
      generatedAt,
      contextHash,
    };
  }

  private normalizeQuestionAnswer(response: RemoteQuestionResponse): QuestionAnswerResult {
    const rawAnswer = response?.answer;
    const answer = typeof rawAnswer === 'string'
      ? rawAnswer.trim()
      : rawAnswer && typeof rawAnswer === 'object' && 'text' in rawAnswer && typeof (rawAnswer as { text?: string }).text === 'string'
        ? ((rawAnswer as { text?: string }).text ?? '').trim()
        : '';
    if (!answer) {
      throw new Error('Remote model did not return an answer.');
    }
    const citationsSource = response.citations ?? (rawAnswer as { citations?: unknown })?.citations;
    const citations = this.normalizeCitations(citationsSource);
    return { answer, citations };
  }

  private normalizeStudyArtifacts(response: RemoteStudyMaterialsResponse, contextHash: string): StudyArtifactsResult {
    const questions = this.normalizeQuestions(response.questions, contextHash);
    const flashcards = this.normalizeFlashcards(response.flashcards, contextHash);
    const studyGuide = this.normalizeStudyGuide(response.studyGuide);
    return { questions, flashcards, studyGuide };
  }

  private normalizeQuestions(raw: unknown, contextHash: string): NotebookQuestion[] {
    if (!Array.isArray(raw)) {
      return [];
    }
    const fallbackTimestamp = new Date().toISOString();
    return raw
      .map((item, index) => {
        if (!item || typeof item !== 'object') {
          return null;
        }
        const data = item as Record<string, unknown>;
        const prompt = typeof data.prompt === 'string' ? data.prompt.trim() : '';
        const answer = typeof data.answer === 'string' ? data.answer.trim() : '';
        if (!prompt || !answer) {
          return null;
        }
        const id = typeof data.id === 'string' && data.id.length > 0
          ? data.id
          : `remote_q_${index}_${contextHash}`;
        const createdAt = typeof data.createdAt === 'string' && data.createdAt.length > 0
          ? data.createdAt
          : fallbackTimestamp;
        const citations = this.normalizeCitations(data.citations);
        return { id, prompt, answer, citations, createdAt };
      })
      .filter((value): value is NotebookQuestion => value !== null);
  }

  private normalizeFlashcards(raw: unknown, contextHash: string): NotebookFlashcard[] {
    if (!Array.isArray(raw)) {
      return [];
    }
    const fallbackTimestamp = new Date().toISOString();
    return raw
      .map((item, index) => {
        if (!item || typeof item !== 'object') {
          return null;
        }
        const data = item as Record<string, unknown>;
        const front = typeof data.front === 'string' ? data.front.trim() : '';
        const back = typeof data.back === 'string' ? data.back.trim() : '';
        if (!front || !back) {
          return null;
        }
        const id = typeof data.id === 'string' && data.id.length > 0
          ? data.id
          : `remote_fc_${index}_${contextHash}`;
        const createdAt = typeof data.createdAt === 'string' && data.createdAt.length > 0
          ? data.createdAt
          : fallbackTimestamp;
        const sourcePath = typeof data.sourcePath === 'string' && data.sourcePath.length > 0 ? data.sourcePath : null;
        return { id, front, back, sourcePath, createdAt };
      })
      .filter((value): value is NotebookFlashcard => value !== null);
  }

  private normalizeStudyGuide(raw: unknown): NotebookStudyGuide | null {
    if (!raw || typeof raw !== 'object') {
      return null;
    }
    const data = raw as Record<string, unknown>;
    const sections = this.normalizeSections(data.sections);
    if (sections.length === 0) {
      return null;
    }
    const generatedAt = typeof data.generatedAt === 'string' && data.generatedAt.length > 0
      ? data.generatedAt
      : new Date().toISOString();
    return { sections, generatedAt };
  }

  private normalizeSections(raw: unknown): NotebookStudyGuideSection[] {
    if (!Array.isArray(raw)) {
      return [];
    }
    return raw
      .map((item, index) => {
        if (!item || typeof item !== 'object') {
          return null;
        }
        const data = item as Record<string, unknown>;
        const title = typeof data.title === 'string' ? data.title.trim() : '';
        if (!title) {
          return null;
        }
        const id = typeof data.id === 'string' && data.id.length > 0
          ? data.id
          : `remote_section_${index}`;
        const bulletPoints = this.ensureArrayOfStrings(data.bulletPoints);
        if (bulletPoints.length === 0) {
          return null;
        }
        const sourcePaths = this.ensureArrayOfStrings(data.sourcePaths);
        return { id, title, bulletPoints, sourcePaths };
      })
      .filter((value): value is NotebookStudyGuideSection => value !== null);
  }

  private normalizeCitations(raw: unknown): NotebookCitation[] {
    if (!Array.isArray(raw)) {
      return [];
    }
    return raw
      .map((item) => {
        if (!item || typeof item !== 'object') {
          return null;
        }
        const data = item as Record<string, unknown>;
        const filePath = typeof data.filePath === 'string' ? data.filePath : null;
        if (!filePath) {
          return null;
        }
        const heading =
          typeof data.heading === 'string'
            ? data.heading
            : data.heading === null
              ? null
              : undefined;
        return heading === undefined ? { filePath } : { filePath, heading };
      })
      .filter((value): value is NotebookCitation => value !== null);
  }

  private ensureArrayOfStrings(raw: unknown): string[] {
    if (!Array.isArray(raw)) {
      return [];
    }
    return raw
      .map((value) => (typeof value === 'string' ? value.trim() : ''))
      .filter((value) => value.length > 0);
  }

  private generateLocalOverview(context: NotebookContext, contextHash: string): OverviewGenerationResult {
    const bulletPoints = this.buildBulletPoints(context.chunks, 6);
    const summary =
      bulletPoints.length > 0
        ? ['# Notebook overview', '', ...bulletPoints.map((point) => `- ${point}`)].join('\n')
        : 'No tagged notes were ingested yet. Add the notebook tag to notes and regenerate.';
    const citations =
      bulletPoints.length > 0 ? context.chunks.slice(0, bulletPoints.length).map((chunk) => this.buildCitation(chunk)) : [];

    const overview: NotebookOverview = {
      summary,
      citations,
      generatedAt: new Date().toISOString(),
      contextHash,
    };

    return { overview };
  }

  private generateLocalQuestionAnswer(context: NotebookContext, question: string): QuestionAnswerResult {
    const normalizedQuestion = question.trim();
    if (!normalizedQuestion) {
      throw new Error('Question cannot be empty.');
    }

    const lowerQuestion = normalizedQuestion.toLowerCase();
    const keywords = lowerQuestion
      .split(/\s+/)
      .filter((word) => word.length > 3)
      .slice(0, 5);

    const rankedChunks = this.rankChunks(context.chunks, keywords);
    const citations = rankedChunks.slice(0, 3).map((chunk) => this.buildCitation(chunk));
    const answerParts = rankedChunks.slice(0, 3).map((chunk) => this.extractAnswerSnippet(chunk, keywords));

    const answer =
      answerParts.length > 0
        ? answerParts.join(' ')
        : 'I could not find a direct answer in the tagged notes. Try broadening your question or adding more context.';

    return { answer, citations };
  }

  private generateLocalStudyArtifacts(
    context: NotebookContext,
    contextHash: string,
    selection: StudyArtifactSelection,
  ): StudyArtifactsResult {
    const settings = this.getSettings();
    const now = new Date().toISOString();
    const baseSections = this.buildSections(context.chunks, 5);

    const questions: NotebookQuestion[] = selection.questions
      ? baseSections.slice(0, 5).map((section, index) => ({
          id: `q_${index}_${contextHash}`,
          prompt: `What are the key points about ${section.title}?`,
          answer: section.bulletPoints.join(' '),
          citations: section.sourcePaths.slice(0, 3).map((path) => ({ filePath: path })),
          createdAt: now,
        }))
      : [];

    const flashcards: NotebookFlashcard[] =
      selection.flashcards && settings.enableFlashcards
        ? baseSections.slice(0, 4).map((section, index) => ({
            id: `fc_${index}_${contextHash}`,
            front: section.title,
            back: section.bulletPoints.join('\n'),
            sourcePath: section.sourcePaths[0] ?? null,
            createdAt: now,
          }))
        : [];

    const studyGuide: NotebookStudyGuide | null =
      selection.studyGuide && settings.enableStudyGuides
        ? {
            sections: baseSections,
            generatedAt: now,
          }
        : null;

    return {
      questions,
      flashcards,
      studyGuide,
    };
  }

  private resolveStudyArtifactSelection(scope?: Partial<StudyArtifactSelection>): StudyArtifactSelection {
    return {
      questions: scope?.questions ?? true,
      flashcards: scope?.flashcards ?? true,
      studyGuide: scope?.studyGuide ?? true,
    };
  }

  private buildBulletPoints(chunks: NotebookContextChunk[], limit: number): string[] {
    const points: string[] = [];
    for (const chunk of chunks) {
      if (points.length >= limit) {
        break;
      }
      const heading = chunk.heading ?? 'Untitled section';
      const snippet = chunk.content.split(/\n+/)[0].slice(0, 160);
      const point = `${heading} — ${snippet}`;
      points.push(point.trim());
    }
    return points;
  }

  private buildCitation(chunk: NotebookContextChunk): NotebookCitation {
    return {
      filePath: chunk.file.path,
      heading: chunk.heading,
    };
  }

  private rankChunks(chunks: NotebookContextChunk[], keywords: string[]): NotebookContextChunk[] {
    if (keywords.length === 0) {
      return chunks.slice(0, 3);
    }
    const scored = chunks.map((chunk) => ({
      chunk,
      score: this.scoreChunk(chunk, keywords),
    }));
    scored.sort((a, b) => b.score - a.score);
    return scored.filter((entry) => entry.score > 0).map((entry) => entry.chunk);
  }

  private scoreChunk(chunk: NotebookContextChunk, keywords: string[]): number {
    const lower = chunk.content.toLowerCase();
    let score = 0;
    for (const keyword of keywords) {
      if (lower.includes(keyword)) {
        score += 1;
      }
    }
    return score;
  }

  private extractAnswerSnippet(chunk: NotebookContextChunk, keywords: string[]): string {
    const sentences = chunk.content.split(/(?<=[.!?])\s+/);
    for (const sentence of sentences) {
      const lower = sentence.toLowerCase();
      if (keywords.some((keyword) => lower.includes(keyword))) {
        return sentence.trim();
      }
    }
    return sentences[0]?.trim() ?? chunk.content.slice(0, 200).trim();
  }

  private buildSections(chunks: NotebookContextChunk[], maxSections: number): NotebookStudyGuideSection[] {
    const sections: NotebookStudyGuideSection[] = [];
    const grouped = new Map<string, NotebookStudyGuideSection>();

    for (const chunk of chunks) {
      const key = chunk.file.path;
      const title = chunk.heading ?? chunk.file.basename;
      const bulletPoints = chunk.content.split(/\n+/).map((line) => line.trim()).filter(Boolean).slice(0, 4);
      if (bulletPoints.length === 0) {
        continue;
      }

      const existing = grouped.get(key);
      if (existing) {
        const merged = new Set([...existing.bulletPoints, ...bulletPoints]);
        existing.bulletPoints = Array.from(merged).slice(0, 6);
        existing.sourcePaths = Array.from(new Set([...existing.sourcePaths, chunk.file.path]));
        continue;
      }

      const section: NotebookStudyGuideSection = {
        id: `section_${sections.length}_${chunk.file.path}`,
        title,
        bulletPoints,
        sourcePaths: [chunk.file.path],
      };
      sections.push(section);
      grouped.set(key, section);
      if (sections.length >= maxSections) {
        break;
      }
    }

    return sections;
  }
}
