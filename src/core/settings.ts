import type { DeepPartial } from '../utils/types';

export type ModelProvider = 'local-extractive' | 'custom-endpoint';
export type AudioProvider = 'disabled' | 'custom-endpoint';
export type AnalyticsTimeRange = '7d' | '30d' | '90d' | 'all';
export type AnalyticsNotebookFilter = 'all' | 'active' | string;

export interface NotebookLMSettings {
  /** Prefix applied when generating notebook-specific tags automatically. */
  notebookTagPrefix: string;
  /** When true, creating a notebook suggests a tag derived from its name using the configured prefix. */
  suggestTagsFromName: boolean;
  /** Remember the most recently opened notebook across sessions. */
  rememberLastNotebook: boolean;
  /** Ask for confirmation before stripping the notebook tag from a file. */
  confirmTagRemoval: boolean;
  /** Optional identifier of the last active notebook. */
  lastActiveNotebookId: string | null;
  /** Primary AI provider used for summaries and Q&A. */
  modelProvider: ModelProvider;
  /** Optional HTTPS endpoint for custom providers. */
  modelEndpoint: string;
  /** API key for remote providers (unused for local extractive mode). */
  modelApiKey: string;
  /** Maximum number of characters pulled into prompts. */
  maxContextCharacters: number;
  /** When true, assistant responses include inline citations. */
  enableCitations: boolean;
  /** Enables generation of flashcards during study guide runs. */
  enableFlashcards: boolean;
  /** Enables generation of structured study guides alongside summaries. */
  enableStudyGuides: boolean;
  /** Controls whether audio overviews are generated and how they are synthesized. */
  audioProvider: AudioProvider;
  /** Remote endpoint used when `audioProvider` is `custom-endpoint`. */
  audioEndpoint: string;
  /** Optional API key for the audio endpoint. */
  audioApiKey: string;
  /** Preferred voice hint passed to the audio provider. */
  audioVoice: string;
  /** Audio format requested from the provider (e.g., mp3, wav). */
  audioFormat: string;
  /** Vault-relative folder where generated audio files are written. */
  audioOutputFolder: string;
  /** Time range used for run analytics charts. */
  analyticsTimeRange: AnalyticsTimeRange;
  /** Notebook selector applied to analytics comparisons. */
  analyticsNotebookFilter: AnalyticsNotebookFilter;
}

export const DEFAULT_SETTINGS: NotebookLMSettings = {
  notebookTagPrefix: 'notebook/',
  suggestTagsFromName: true,
  rememberLastNotebook: true,
  confirmTagRemoval: true,
  lastActiveNotebookId: null,
  modelProvider: 'local-extractive',
  modelEndpoint: '',
  modelApiKey: '',
  maxContextCharacters: 6000,
  enableCitations: true,
  enableFlashcards: true,
  enableStudyGuides: true,
  audioProvider: 'disabled',
  audioEndpoint: '',
  audioApiKey: '',
  audioVoice: 'standard',
  audioFormat: 'mp3',
  audioOutputFolder: 'NotebookLM/audio',
  analyticsTimeRange: '30d',
  analyticsNotebookFilter: 'active',
};

export function mergeSettings(
  base: NotebookLMSettings,
  updates: DeepPartial<NotebookLMSettings> | undefined,
): NotebookLMSettings {
  if (!updates) {
    return { ...base };
  }

  return {
    ...base,
    ...updates,
  };
}
