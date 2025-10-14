import { Events } from 'obsidian';

export interface ActiveNotebookChangePayload {
  id: string | null;
}

export type GenerationArtifact = 'overview' | 'questions' | 'flashcards' | 'studyGuide' | 'audio';

export type GenerationStatus = 'idle' | 'running' | 'complete' | 'error';

export interface GenerationProgressState {
  status: GenerationStatus;
  error: string | null;
  updatedAt: string;
}

export interface GenerationProgressPayload extends GenerationProgressState {
  notebookId: string;
  artifact: GenerationArtifact;
}

const GENERATION_ARTIFACTS: GenerationArtifact[] = ['overview', 'questions', 'flashcards', 'studyGuide', 'audio'];
const DEFAULT_TIMESTAMP = new Date(0).toISOString();

export class PluginState extends Events {
  private activeNotebookId: string | null = null;
  private readonly generationProgress = new Map<string, Map<GenerationArtifact, GenerationProgressState>>();

  getActiveNotebookId(): string | null {
    return this.activeNotebookId;
  }

  setActiveNotebook(id: string | null): void {
    this.activeNotebookId = id;
    const payload: ActiveNotebookChangePayload = { id };
    this.trigger('active-notebook-changed', payload);
  }

  updateGenerationStatus(
    notebookId: string,
    artifact: GenerationArtifact,
    status: GenerationStatus,
    error?: string,
  ): void {
    const map = this.ensureGenerationMap(notebookId);
    const payload: GenerationProgressState = {
      status,
      error: status === 'error' ? error ?? 'Unknown error' : null,
      updatedAt: new Date().toISOString(),
    };
    map.set(artifact, payload);
    const eventPayload: GenerationProgressPayload = {
      notebookId,
      artifact,
      ...payload,
    };
    this.trigger('generation-progress-changed', eventPayload);
  }

  getGenerationProgress(notebookId: string): Record<GenerationArtifact, GenerationProgressState> {
    const map = this.ensureGenerationMap(notebookId);
    const resolve = (artifact: GenerationArtifact): GenerationProgressState => {
      const entry = map.get(artifact);
      if (entry) {
        return { ...entry };
      }
      const fallback: GenerationProgressState = {
        status: 'idle',
        error: null,
        updatedAt: DEFAULT_TIMESTAMP,
      };
      map.set(artifact, fallback);
      return { ...fallback };
    };

    return {
      overview: resolve('overview'),
      questions: resolve('questions'),
      flashcards: resolve('flashcards'),
      studyGuide: resolve('studyGuide'),
      audio: resolve('audio'),
    };
  }

  resetGenerationStatuses(notebookId: string, artifacts: GenerationArtifact[]): void {
    const map = this.ensureGenerationMap(notebookId);
    artifacts.forEach((artifact) => {
      map.set(artifact, {
        status: 'idle',
        error: null,
        updatedAt: new Date().toISOString(),
      });
    });
  }

  private ensureGenerationMap(notebookId: string): Map<GenerationArtifact, GenerationProgressState> {
    if (!this.generationProgress.has(notebookId)) {
      const map = new Map<GenerationArtifact, GenerationProgressState>();
      GENERATION_ARTIFACTS.forEach((artifact) => {
        map.set(artifact, {
          status: 'idle',
          error: null,
          updatedAt: DEFAULT_TIMESTAMP,
        });
      });
      this.generationProgress.set(notebookId, map);
    }
    return this.generationProgress.get(notebookId)!;
  }
}
