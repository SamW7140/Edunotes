import { App, Notice } from 'obsidian';
import { ContextBuilder } from '../ai/context-builder';
import type { NotebookContext } from '../ai/context-builder';
import { ModelGateway, type StudyArtifactSelection } from '../ai/model-gateway';
import { NotebookAiCache } from '../ai/cache';
import { AudioOverviewService } from '../ai/audio-overview';
import type { NotebookRepository } from '../notebooks/notebook-repository';
import type { NotebookDefinition, NotebookConversationTurn } from '../notebooks/types';
import type { NotebookLMSettings } from './settings';
import type { GenerationArtifact, PluginState } from './state';

interface NotebookEngineOptions {
  app: App;
  repository: NotebookRepository;
  getSettings: () => NotebookLMSettings;
  state: PluginState;
}

interface RegenerationEventPayload {
  notebookId: string;
  artifacts: GenerationArtifact[];
  scope: Required<StudyMaterialScope>;
  timestamp: string;
  contextHash: string;
}

export interface StudyMaterialScope {
  overview?: boolean;
  questions?: boolean;
  flashcards?: boolean;
  studyGuide?: boolean;
  audio?: boolean;
}

export class NotebookEngine {
  private readonly app: App;
  private readonly repository: NotebookRepository;
  private readonly contextBuilder: ContextBuilder;
  private readonly modelGateway: ModelGateway;
  private readonly audioService: AudioOverviewService;
  private readonly getSettings: () => NotebookLMSettings;
  private readonly state: PluginState;

  constructor(options: NotebookEngineOptions) {
    this.app = options.app;
    this.repository = options.repository;
    this.getSettings = options.getSettings;
    this.state = options.state;
    this.contextBuilder = new ContextBuilder(this.app);
    this.modelGateway = new ModelGateway({ getSettings: this.getSettings });
    this.audioService = new AudioOverviewService({ app: this.app, getSettings: this.getSettings });
  }

  async ensureStudyMaterials(notebookId: string): Promise<NotebookDefinition> {
    const { notebook, context, contextHash } = await this.buildContext(notebookId);
    const settings = this.getSettings();
    const hasOverview = notebook.analysis.overview && NotebookAiCache.isOverviewFresh(notebook, contextHash);
    const audioFresh =
      settings.audioProvider === 'disabled'
        ? true
        : NotebookAiCache.isAudioOverviewFresh(notebook, contextHash);
    if (hasOverview && audioFresh) {
      return notebook;
    }
    return this.generateStudyMaterialsFromContext(notebookId, notebook, context, contextHash);
  }

  async regenerateStudyMaterials(notebookId: string): Promise<NotebookDefinition> {
    const { notebook, context, contextHash } = await this.buildContext(notebookId);
    return this.generateStudyMaterialsFromContext(notebookId, notebook, context, contextHash);
  }

  async regenerateStudyMaterialsScoped(
    notebookId: string,
    scope: StudyMaterialScope,
  ): Promise<NotebookDefinition> {
    const { notebook, context, contextHash } = await this.buildContext(notebookId);
    return this.generateStudyMaterialsFromContext(notebookId, notebook, context, contextHash, scope);
  }

  async askQuestion(notebookId: string, question: string): Promise<NotebookDefinition> {
    const { notebook, context } = await this.buildContext(notebookId);
    const userTurn: NotebookConversationTurn = {
      id: `turn_user_${Date.now().toString(36)}`,
      role: 'user',
      message: question.trim(),
      createdAt: new Date().toISOString(),
    };
    await this.repository.appendConversationTurn(notebookId, userTurn);

    const answer = await this.modelGateway.answerQuestion(context, question);
    const assistantTurn: NotebookConversationTurn = {
      id: `turn_ai_${Date.now().toString(36)}`,
      role: 'assistant',
      message: answer.answer,
      createdAt: new Date().toISOString(),
      citations: answer.citations,
    };
    return this.repository.appendConversationTurn(notebookId, assistantTurn);
  }

  async clearConversation(notebookId: string): Promise<NotebookDefinition> {
    return this.repository.replaceConversation(notebookId, []);
  }

  private async generateStudyMaterialsFromContext(
    notebookId: string,
    notebook: NotebookDefinition,
    context: NotebookContext,
    contextHash: string,
    scope?: StudyMaterialScope,
  ): Promise<NotebookDefinition> {
    const selection = this.resolveScope(scope);
    const artifactsInFlight: GenerationArtifact[] = [];
    if (selection.overview) {
      artifactsInFlight.push('overview');
    }
    if (selection.questions) {
      artifactsInFlight.push('questions');
    }
    if (selection.flashcards) {
      artifactsInFlight.push('flashcards');
    }
    if (selection.studyGuide) {
      artifactsInFlight.push('studyGuide');
    }
    if (selection.audio) {
      artifactsInFlight.push('audio');
    }

    const startedAt = new Date();
    let runRecordId: string | null = null;
    if (artifactsInFlight.length > 0) {
      const runRecord = await this.repository.startRun(notebookId, {
        type: 'generation',
        startedAt: startedAt.toISOString(),
        artifacts: artifactsInFlight,
        scope: selection,
        contextHash,
      });
      runRecordId = runRecord.id;
    }

    if (artifactsInFlight.length > 0) {
      const eventPayload: RegenerationEventPayload = {
        notebookId,
        artifacts: [...artifactsInFlight],
        scope: selection,
        timestamp: new Date().toISOString(),
        contextHash,
      };
      this.app.workspace.trigger('notebooklm:regeneration-started', eventPayload);
    }

    artifactsInFlight.forEach((artifact) => this.state.updateGenerationStatus(notebookId, artifact, 'running'));

    let slowNoticeTimeout: number | null = null;
    if (artifactsInFlight.length > 0) {
      const artifactLabel = artifactsInFlight
        .map((artifact) => this.describeArtifact(artifact))
        .join(', ');
      slowNoticeTimeout = window.setTimeout(() => {
        new Notice(`Still generating ${artifactLabel} for "${notebook.name}"…`);
      }, 10000);
    }

    let overview: NotebookDefinition['analysis']['overview'] = notebook.analysis.overview;
    try {
      if (selection.overview) {
        try {
          const overviewResult = await this.modelGateway.generateOverview(context, contextHash);
          overview = overviewResult.overview;
          this.state.updateGenerationStatus(notebookId, 'overview', 'complete');
        } catch (error) {
          this.state.updateGenerationStatus(notebookId, 'overview', 'error', this.describeError(error));
          throw error;
        }
      }

      const artifactSelection: StudyArtifactSelection = {
        questions: selection.questions,
        flashcards: selection.flashcards,
        studyGuide: selection.studyGuide,
      };

      let questions = notebook.analysis.questions;
      let flashcards = notebook.analysis.flashcards;
      let studyGuide = notebook.analysis.studyGuide;

      if (artifactSelection.questions || artifactSelection.flashcards || artifactSelection.studyGuide) {
        const activeArtifacts: GenerationArtifact[] = [];
        if (artifactSelection.questions) {
          activeArtifacts.push('questions');
        }
        if (artifactSelection.flashcards) {
          activeArtifacts.push('flashcards');
        }
        if (artifactSelection.studyGuide) {
          activeArtifacts.push('studyGuide');
        }
        try {
          const studyArtifacts = await this.modelGateway.generateStudyArtifacts(context, contextHash, artifactSelection);
          if (artifactSelection.questions) {
            questions = studyArtifacts.questions;
            this.state.updateGenerationStatus(notebookId, 'questions', 'complete');
          }
          if (artifactSelection.flashcards) {
            flashcards = studyArtifacts.flashcards;
            this.state.updateGenerationStatus(notebookId, 'flashcards', 'complete');
          }
          if (artifactSelection.studyGuide) {
            studyGuide = studyArtifacts.studyGuide;
            this.state.updateGenerationStatus(notebookId, 'studyGuide', 'complete');
          }
        } catch (error) {
          const message = this.describeError(error);
          activeArtifacts.forEach((artifact) => this.state.updateGenerationStatus(notebookId, artifact, 'error', message));
          throw error;
        }
      }

      let audioOverview: Awaited<ReturnType<AudioOverviewService['generate']>> | undefined;
      if (selection.audio) {
        const overviewForAudio = selection.overview ? overview : notebook.analysis.overview;
        if (overviewForAudio) {
          try {
            audioOverview = await this.audioService.generate({
              notebook,
              overview: overviewForAudio,
              existing: notebook.analysis.audioOverview,
            });
            this.state.updateGenerationStatus(notebookId, 'audio', 'complete');
          } catch (error) {
            console.warn('Failed to generate audio overview', error);
            audioOverview = undefined;
            this.state.updateGenerationStatus(notebookId, 'audio', 'error', this.describeError(error));
          }
        } else {
          audioOverview = null;
          this.state.updateGenerationStatus(notebookId, 'audio', 'complete');
        }
      }

      const updatePayload: Parameters<NotebookRepository['storePartialStudyArtifacts']>[1] = {};
      if (selection.overview) {
        updatePayload.overview = overview ?? null;
      }
      if (artifactSelection.questions) {
        updatePayload.questions = questions;
      }
      if (artifactSelection.flashcards) {
        updatePayload.flashcards = flashcards;
      }
      if (artifactSelection.studyGuide) {
        updatePayload.studyGuide = studyGuide ?? null;
      }
      if (selection.audio && audioOverview !== undefined) {
        updatePayload.audioOverview = audioOverview;
      }

      const hasUpdates = Object.keys(updatePayload).length > 0;
      let result = hasUpdates
        ? await this.repository.storePartialStudyArtifacts(notebookId, updatePayload)
        : notebook;

      if (artifactsInFlight.length > 0) {
        const finishedAt = new Date();
        if (runRecordId) {
          result = await this.repository.completeRun(notebookId, runRecordId, {
            completedAt: finishedAt.toISOString(),
            durationMs: finishedAt.getTime() - startedAt.getTime(),
            status: 'succeeded',
          });
        }
        const eventPayload: RegenerationEventPayload & { notebook: NotebookDefinition } = {
          notebookId,
          artifacts: [...artifactsInFlight],
          scope: selection,
          timestamp: finishedAt.toISOString(),
          contextHash,
          notebook: result,
        };
        this.app.workspace.trigger('notebooklm:regeneration-completed', eventPayload);
      }

      return result;
    } catch (error) {
      if (artifactsInFlight.length > 0) {
        if (runRecordId) {
          const finishedAt = new Date();
          await this.repository.completeRun(notebookId, runRecordId, {
            completedAt: finishedAt.toISOString(),
            durationMs: finishedAt.getTime() - startedAt.getTime(),
            status: 'failed',
            error: this.describeError(error),
          });
        }
        const eventPayload: RegenerationEventPayload & { error: string } = {
          notebookId,
          artifacts: [...artifactsInFlight],
          scope: selection,
          timestamp: new Date().toISOString(),
          contextHash,
          error: this.describeError(error),
        };
        this.app.workspace.trigger('notebooklm:regeneration-failed', eventPayload);
      }
      throw error;
    } finally {
      if (slowNoticeTimeout !== null) {
        window.clearTimeout(slowNoticeTimeout);
      }
      // Mark any artifacts still reported as running as idle so stalled entries clear.
      artifactsInFlight.forEach((artifact) => {
        const progress = this.state.getGenerationProgress(notebookId)[artifact];
        if (progress.status === 'running') {
          this.state.updateGenerationStatus(notebookId, artifact, 'idle');
        }
      });
    }
  }

  private async buildContext(notebookId: string): Promise<{
    notebook: NotebookDefinition;
    context: NotebookContext;
    contextHash: string;
  }> {
    const notebook = this.requireNotebook(notebookId);
    const files = this.repository.getFiles(notebookId);
    const settings = this.getSettings();
    const context = await this.contextBuilder.build(notebook, files, {
      maxCharacters: settings.maxContextCharacters,
    });
    const contextHash = NotebookAiCache.buildContextHash(context);
    return { notebook, context, contextHash };
  }

  private requireNotebook(id: string): NotebookDefinition {
    const notebook = this.repository.findById(id);
    if (!notebook) {
      throw new Error(`Notebook with id ${id} not found.`);
    }
    return notebook;
  }

  private resolveScope(scope?: StudyMaterialScope): Required<StudyMaterialScope> {
    return {
      overview: scope?.overview ?? true,
      questions: scope?.questions ?? true,
      flashcards: scope?.flashcards ?? true,
      studyGuide: scope?.studyGuide ?? true,
      audio: scope?.audio ?? true,
    };
  }

  private describeArtifact(artifact: GenerationArtifact): string {
    switch (artifact) {
      case 'overview':
        return 'the overview';
      case 'questions':
        return 'questions';
      case 'flashcards':
        return 'flashcards';
      case 'studyGuide':
        return 'study guide';
      case 'audio':
        return 'audio overview';
      default:
        return artifact;
    }
  }

  private describeError(error: unknown): string {
    if (error instanceof Error) {
      return error.message;
    }
    if (typeof error === 'string') {
      return error;
    }
    try {
      return JSON.stringify(error);
    } catch (_) {
      return 'Unknown error';
    }
  }
}
