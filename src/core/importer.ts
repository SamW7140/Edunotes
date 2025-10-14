import type { App, TFile } from 'obsidian';
import { Notice } from 'obsidian';
import type { NotebookRepository, ImportedNotebookPayload } from '../notebooks/notebook-repository';
import type {
  NotebookConversationTurn,
  NotebookDefinition,
  NotebookExportRecord,
  NotebookFlashcard,
  NotebookOverview,
  NotebookQuestion,
  NotebookRunArtifact,
  NotebookRunRecord,
  NotebookRunScope,
  NotebookStudyGuide,
  NotebookStudyGuideSection,
  NotebookSourcePreferences,
} from '../notebooks/types';
import { createEmptyNotebookAnalysis } from '../notebooks/types';

export type ImportMode = 'create' | 'merge';

interface ImportOptions {
  mode: ImportMode;
  targetNotebookId?: string;
  overrideTag?: string;
  overrideName?: string;
  overrideDescription?: string;
}

const RUN_ARTIFACTS: NotebookRunArtifact[] = ['overview', 'questions', 'flashcards', 'studyGuide', 'audio'];

export class NotebookImporter {
  private readonly app: App;
  private readonly repository: NotebookRepository;

  constructor(app: App, repository: NotebookRepository) {
    this.app = app;
    this.repository = repository;
  }

  async importFile(file: TFile, options: ImportOptions): Promise<NotebookDefinition> {
    const payload = await this.previewFile(file);
    const adjusted: ImportedNotebookPayload = {
      ...payload,
      tag: options.overrideTag?.trim() && options.mode === 'create' ? options.overrideTag.trim() : payload.tag,
      name: options.overrideName?.trim() && options.mode === 'create' ? options.overrideName.trim() : payload.name,
      description:
        options.overrideDescription !== undefined && options.mode === 'create'
          ? options.overrideDescription.trim() || undefined
          : payload.description,
    };

    if (options.mode === 'merge') {
      if (!options.targetNotebookId) {
        throw new Error('A target notebook must be provided when merging.');
      }
      return this.repository.mergeImportedNotebook(options.targetNotebookId, adjusted);
    }

    return this.repository.createFromImport(adjusted);
  }

  async previewFile(file: TFile): Promise<ImportedNotebookPayload> {
    const contents = await this.app.vault.read(file);
    return file.extension.toLowerCase() === 'json'
      ? this.parseJson(contents, file.path)
      : this.parseMarkdown(contents, file.path);
  }

  private parseJson(contents: string, path: string): ImportedNotebookPayload {
    try {
      const data = JSON.parse(contents) as Record<string, unknown>;
      return this.normalizeImportedNotebook(data);
    } catch (error) {
      console.error(`Failed to parse JSON import from ${path}`, error);
      new Notice('The selected JSON file is not a valid NotebookLM export.');
      throw new Error('Invalid JSON notebook export.');
    }
  }

  private parseMarkdown(contents: string, path: string): ImportedNotebookPayload {
    try {
      return this.parseMarkdownExport(contents);
    } catch (error) {
      console.error(`Failed to parse Markdown import from ${path}`, error);
      new Notice('The selected Markdown file is not a recognised NotebookLM export.');
      throw new Error('Invalid Markdown notebook export.');
    }
  }

  private normalizeImportedNotebook(raw: Record<string, unknown>): ImportedNotebookPayload {
    const name = typeof raw.name === 'string' && raw.name.trim().length > 0 ? raw.name.trim() : 'Imported notebook';
    const tag = typeof raw.tag === 'string' && raw.tag.trim().length > 0 ? raw.tag.trim() : '#imported';
    const description = typeof raw.description === 'string' ? raw.description : undefined;

    const analysis = this.normalizeAnalysis(raw.analysis);
    const conversation = this.normalizeConversation(raw.conversation);
    const exports = this.normalizeExports(raw.exports);
    const preferences = this.normalizePreferences(raw.sourcePreferences);
    const history = this.normalizeHistory(raw.history);

    return {
      name,
      tag,
      description,
      analysis,
      conversation,
      exports,
      sourcePreferences: preferences,
      history,
    };
  }

  private normalizeHistory(input: unknown): NotebookRunRecord[] {
    if (!Array.isArray(input)) {
      return [];
    }
    return input
      .filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null)
      .map((entry) => {
        const type = entry.type === 'export' ? 'export' : 'generation';
        const artifacts = Array.isArray(entry.artifacts)
          ? (entry.artifacts as unknown[]).filter(
              (artifact): artifact is NotebookRunArtifact =>
                typeof artifact === 'string' && RUN_ARTIFACTS.includes(artifact as NotebookRunArtifact),
            )
          : undefined;
        const scopeSource = entry.scope as Partial<NotebookRunScope> | undefined;
        const scope = scopeSource
          ? {
              overview: !!scopeSource.overview,
              questions: !!scopeSource.questions,
              flashcards: !!scopeSource.flashcards,
              studyGuide: !!scopeSource.studyGuide,
              audio: !!scopeSource.audio,
            }
          : null;
        const format = entry.format === 'json' ? 'json' : entry.format === 'markdown' ? 'markdown' : undefined;
        const startedAt = typeof entry.startedAt === 'string' ? entry.startedAt : new Date().toISOString();
        const completedAt = typeof entry.completedAt === 'string' ? entry.completedAt : null;
        const duration =
          typeof entry.durationMs === 'number' && Number.isFinite(entry.durationMs) && entry.durationMs >= 0
            ? entry.durationMs
            : null;
        const status = entry.status === 'failed' ? 'failed' : entry.status === 'succeeded' ? 'succeeded' : 'running';
        const targetPath = typeof entry.targetPath === 'string' ? entry.targetPath : null;
        const contextHash = typeof entry.contextHash === 'string' ? entry.contextHash : null;
        const error = typeof entry.error === 'string' ? entry.error : null;
        const id = typeof entry.id === 'string' ? entry.id : `run_${Date.now().toString(36)}`;
        const record: NotebookRunRecord = {
          id,
          type,
          artifacts: artifacts && artifacts.length > 0 ? artifacts : undefined,
          scope,
          format,
          targetPath,
          contextHash,
          startedAt,
          completedAt,
          durationMs: duration,
          status,
          error,
        };
        return record;
      })
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  }

  private normalizeAnalysis(input: unknown): NotebookDefinition['analysis'] {
    if (!input || typeof input !== 'object') {
      return createEmptyNotebookAnalysis();
    }
    const source = input as Record<string, unknown>;
    const analysis = createEmptyNotebookAnalysis();

    if (source.overview && typeof source.overview === 'object') {
      const overviewSource = source.overview as Record<string, unknown>;
      if (typeof overviewSource.summary === 'string') {
        const overview: NotebookOverview = {
          summary: overviewSource.summary,
          citations: Array.isArray(overviewSource.citations)
            ? overviewSource.citations
                .filter((citation): citation is { filePath: string; heading?: string | null } =>
                  typeof citation === 'object' && citation !== null && typeof (citation as { filePath?: unknown }).filePath === 'string',
                )
                .map((citation) => ({
                  filePath: (citation as { filePath: string }).filePath,
                  heading: typeof (citation as { heading?: unknown }).heading === 'string'
                    ? (citation as { heading: string }).heading
                    : null,
                }))
            : [],
          generatedAt:
            typeof overviewSource.generatedAt === 'string'
              ? overviewSource.generatedAt
              : new Date().toISOString(),
          contextHash: typeof overviewSource.contextHash === 'string' ? overviewSource.contextHash : 'imported',
        };
        analysis.overview = overview;
      }
    }

    if (Array.isArray(source.questions)) {
      analysis.questions = source.questions
        .filter((question) => question && typeof question === 'object')
        .map((question): NotebookQuestion => {
          const entry = question as Record<string, unknown>;
          const prompt = typeof entry.prompt === 'string' ? entry.prompt : 'Imported question';
          const answer = typeof entry.answer === 'string' ? entry.answer : '';
          const createdAt = typeof entry.createdAt === 'string' ? entry.createdAt : new Date().toISOString();
          const citations = Array.isArray(entry.citations)
            ? entry.citations
                .filter((citation): citation is { filePath: string; heading?: string | null } =>
                  typeof citation === 'object' && citation !== null && typeof (citation as { filePath?: unknown }).filePath === 'string',
                )
                .map((citation) => ({
                  filePath: (citation as { filePath: string }).filePath,
                  heading: typeof (citation as { heading?: unknown }).heading === 'string'
                    ? (citation as { heading: string }).heading
                    : null,
                }))
            : [];
          return {
            id: typeof entry.id === 'string' ? entry.id : this.generateId('question'),
            prompt,
            answer,
            citations,
            createdAt,
          };
        });
    }

    if (Array.isArray(source.flashcards)) {
      analysis.flashcards = source.flashcards
        .filter((card) => card && typeof card === 'object')
        .map((card): NotebookFlashcard => {
          const entry = card as Record<string, unknown>;
          return {
            id: typeof entry.id === 'string' ? entry.id : this.generateId('card'),
            front: typeof entry.front === 'string' ? entry.front : 'Front',
            back: typeof entry.back === 'string' ? entry.back : 'Back',
            sourcePath: typeof entry.sourcePath === 'string' ? entry.sourcePath : null,
            createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : new Date().toISOString(),
          };
        });
    }

    if (source.studyGuide && typeof source.studyGuide === 'object') {
      const guideSource = source.studyGuide as Record<string, unknown>;
      if (Array.isArray(guideSource.sections)) {
        const sections = guideSource.sections
          .filter((section) => section && typeof section === 'object')
          .map((section): NotebookStudyGuideSection => {
            const entry = section as Record<string, unknown>;
            const bulletPoints = Array.isArray(entry.bulletPoints)
              ? entry.bulletPoints.filter((point): point is string => typeof point === 'string')
              : [];
            const sourcePaths = Array.isArray(entry.sourcePaths)
              ? entry.sourcePaths.filter((point): point is string => typeof point === 'string')
              : [];
            return {
              id: typeof entry.id === 'string' ? entry.id : this.generateId('section'),
              title: typeof entry.title === 'string' ? entry.title : 'Section',
              bulletPoints,
              sourcePaths,
            };
          });
        analysis.studyGuide = {
          sections,
          generatedAt: typeof guideSource.generatedAt === 'string' ? guideSource.generatedAt : new Date().toISOString(),
        };
      }
    }

    if (source.audioOverview && typeof source.audioOverview === 'object') {
      const audioSource = source.audioOverview as Record<string, unknown>;
      if (typeof audioSource.filePath === 'string') {
        analysis.audioOverview = {
          id: typeof audioSource.id === 'string' ? audioSource.id : this.generateId('audio'),
          filePath: audioSource.filePath,
          mimeType: typeof audioSource.mimeType === 'string' ? audioSource.mimeType : 'audio/mpeg',
          format: typeof audioSource.format === 'string' ? audioSource.format : 'mp3',
          provider: typeof audioSource.provider === 'string' ? audioSource.provider : 'imported',
          generatedAt: typeof audioSource.generatedAt === 'string' ? audioSource.generatedAt : new Date().toISOString(),
          contextHash: typeof audioSource.contextHash === 'string' ? audioSource.contextHash : 'imported',
          durationSeconds: typeof audioSource.durationSeconds === 'number' ? audioSource.durationSeconds : null,
          voice: typeof audioSource.voice === 'string' ? audioSource.voice : null,
        };
      }
    }

    analysis.lastGeneratedAt = typeof (source as { lastGeneratedAt?: unknown }).lastGeneratedAt === 'string'
      ? ((source as { lastGeneratedAt: string }).lastGeneratedAt)
      : analysis.overview?.generatedAt ?? null;

    return analysis;
  }

  private normalizeConversation(input: unknown): NotebookConversationTurn[] {
    if (!Array.isArray(input)) {
      return [];
    }
    return input
      .filter((turn) => turn && typeof turn === 'object')
      .map((turn): NotebookConversationTurn => {
        const entry = turn as Record<string, unknown>;
        return {
          id: typeof entry.id === 'string' ? entry.id : this.generateId('turn'),
          role: entry.role === 'assistant' ? 'assistant' : 'user',
          message: typeof entry.message === 'string' ? entry.message : '',
          createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : new Date().toISOString(),
          citations: Array.isArray(entry.citations)
            ? entry.citations
                .filter((citation): citation is { filePath: string; heading?: string | null } =>
                  typeof citation === 'object' && citation !== null && typeof (citation as { filePath?: unknown }).filePath === 'string',
                )
                .map((citation) => ({
                  filePath: (citation as { filePath: string }).filePath,
                  heading: typeof (citation as { heading?: unknown }).heading === 'string'
                    ? (citation as { heading: string }).heading
                    : null,
                }))
            : undefined,
        };
      });
  }

  private normalizeExports(input: unknown): NotebookExportRecord[] {
    if (!Array.isArray(input)) {
      return [];
    }
    return input
      .filter((entry) => entry && typeof entry === 'object')
      .map((entry): NotebookExportRecord => {
        const record = entry as Record<string, unknown>;
        const format = record.format === 'markdown' ? 'markdown' : 'json';
        return {
          id: typeof record.id === 'string' ? record.id : this.generateId('export'),
          format,
          path: typeof record.path === 'string' ? record.path : 'unknown',
          createdAt: typeof record.createdAt === 'string' ? record.createdAt : new Date().toISOString(),
        };
      });
  }

  private normalizePreferences(input: unknown): NotebookSourcePreferences | null {
    if (!input || typeof input !== 'object') {
      return null;
    }
    const data = input as Record<string, unknown>;
    const excluded = Array.isArray(data.excluded)
      ? data.excluded.filter((entry): entry is string => typeof entry === 'string')
      : [];
    const order = Array.isArray(data.order)
      ? data.order.filter((entry): entry is string => typeof entry === 'string')
      : [];
    return { excluded, order };
  }

  private parseMarkdownExport(contents: string): ImportedNotebookPayload {
    const lines = contents.split(/\r?\n/);
    let name = 'Imported notebook';
    let description: string | undefined;
    let tag = '#imported';
    let overviewSummary = '';
    let inOverview = false;
    let inQuestions = false;
    let inFlashcards = false;
    let inStudyGuide = false;
    let currentSectionTitle: string | null = null;

    const questions: NotebookQuestion[] = [];
    const flashcards: NotebookFlashcard[] = [];
    const studySections: NotebookStudyGuideSection[] = [];
    let currentSectionBullets: string[] = [];

    for (const line of lines) {
      if (line.startsWith('# ')) {
        name = line.replace(/^#\s+/, '').trim() || name;
        inOverview = false;
        continue;
      }

      if (line.startsWith('Tag scope:')) {
        const extracted = line.split(':')[1]?.trim();
        if (extracted) {
          tag = extracted;
        }
        continue;
      }

      if (line.trim() === '## Overview') {
        inOverview = true;
        inQuestions = false;
        inFlashcards = false;
        inStudyGuide = false;
        overviewSummary = '';
        continue;
      }

      if (line.trim() === '## Study questions') {
        inOverview = false;
        inQuestions = true;
        inFlashcards = false;
        inStudyGuide = false;
        continue;
      }

      if (line.trim() === '## Flashcards') {
        inOverview = false;
        inQuestions = false;
        inFlashcards = true;
        inStudyGuide = false;
        continue;
      }

      if (line.trim() === '## Study guide') {
        inOverview = false;
        inQuestions = false;
        inFlashcards = false;
        inStudyGuide = true;
        continue;
      }

      if (line.startsWith('## ')) {
        inOverview = false;
        inQuestions = false;
        inFlashcards = false;
        inStudyGuide = false;
        continue;
      }

      if (inOverview) {
        overviewSummary += `${line}\n`;
        continue;
      }

      if (inQuestions) {
        const match = line.match(/^\d+\.\s+(.*)$/);
        if (match) {
          const prompt = match[1].trim();
          questions.push({
            id: this.generateId('question'),
            prompt,
            answer: '',
            citations: [],
            createdAt: new Date().toISOString(),
          });
        } else if (questions.length > 0) {
          const last = questions[questions.length - 1];
          last.answer = `${last.answer}\n${line}`.trim();
        }
        continue;
      }

      if (inFlashcards) {
        if (line.startsWith('**Q:**')) {
          flashcards.push({
            id: this.generateId('card'),
            front: line.replace('**Q:**', '').trim(),
            back: '',
            sourcePath: null,
            createdAt: new Date().toISOString(),
          });
        } else if (line.startsWith('**A:**') && flashcards.length > 0) {
          flashcards[flashcards.length - 1].back = line.replace('**A:**', '').trim();
        }
        continue;
      }

      if (inStudyGuide) {
        if (line.startsWith('### ')) {
          if (currentSectionTitle) {
            studySections.push({
              id: this.generateId('section'),
              title: currentSectionTitle,
              bulletPoints: currentSectionBullets,
              sourcePaths: [],
            });
            currentSectionBullets = [];
          }
          currentSectionTitle = line.replace('### ', '').trim();
          continue;
        }
        if (line.startsWith('- ')) {
          currentSectionBullets.push(line.replace(/^-\s*/, '').trim());
        }
        continue;
      }

      if (!description && line.trim().length > 0 && !line.startsWith('**')) {
        description = line.trim();
      }
    }

    if (currentSectionTitle) {
      studySections.push({
        id: this.generateId('section'),
        title: currentSectionTitle,
        bulletPoints: currentSectionBullets,
        sourcePaths: [],
      });
    }

    const overview: NotebookOverview = {
      summary: overviewSummary.trim(),
      citations: [],
      generatedAt: new Date().toISOString(),
      contextHash: 'imported',
    };

    return {
      name,
      tag,
      description,
      analysis: {
        overview,
        questions,
        flashcards,
        studyGuide: studySections.length > 0
          ? {
              sections: studySections,
              generatedAt: new Date().toISOString(),
            }
          : null,
        audioOverview: null,
        lastGeneratedAt: new Date().toISOString(),
      },
      conversation: [],
      exports: [],
      sourcePreferences: { excluded: [], order: [] },
    };
  }

  private generateId(prefix: string): string {
    return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  }
}
