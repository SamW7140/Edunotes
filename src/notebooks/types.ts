import type { TFile } from 'obsidian';

export interface NotebookCitation {
  filePath: string;
  heading?: string | null;
}

export interface NotebookOverview {
  summary: string;
  citations: NotebookCitation[];
  generatedAt: string;
  contextHash: string;
}

export interface NotebookQuestion {
  id: string;
  prompt: string;
  answer: string;
  citations: NotebookCitation[];
  createdAt: string;
}

export interface NotebookFlashcard {
  id: string;
  front: string;
  back: string;
  sourcePath: string | null;
  createdAt: string;
}

export interface NotebookStudyGuideSection {
  id: string;
  title: string;
  bulletPoints: string[];
  sourcePaths: string[];
}

export interface NotebookStudyGuide {
  sections: NotebookStudyGuideSection[];
  generatedAt: string;
}

export interface NotebookAudioOverview {
  id: string;
  filePath: string;
  mimeType: string;
  format: string;
  provider: string;
  generatedAt: string;
  contextHash: string;
  durationSeconds?: number | null;
  voice?: string | null;
}

export type NotebookRunArtifact = 'overview' | 'questions' | 'flashcards' | 'studyGuide' | 'audio';

export type NotebookRunType = 'generation' | 'export';

export type NotebookRunStatus = 'running' | 'succeeded' | 'failed';

export interface NotebookRunScope {
  overview: boolean;
  questions: boolean;
  flashcards: boolean;
  studyGuide: boolean;
  audio: boolean;
}

export interface NotebookRunRecord {
  id: string;
  type: NotebookRunType;
  artifacts?: NotebookRunArtifact[];
  scope?: NotebookRunScope | null;
  format?: 'markdown' | 'json';
  targetPath?: string | null;
  contextHash?: string | null;
  startedAt: string;
  completedAt: string | null;
  durationMs: number | null;
  status: NotebookRunStatus;
  error?: string | null;
}

export interface NotebookAnalysisSnapshot {
  overview: NotebookOverview | null;
  questions: NotebookQuestion[];
  flashcards: NotebookFlashcard[];
  studyGuide: NotebookStudyGuide | null;
  audioOverview: NotebookAudioOverview | null;
  lastGeneratedAt: string | null;
}

export interface NotebookSourcePreferences {
  excluded: string[];
  order: string[];
}

export type NotebookSourceStatus = 'included' | 'excluded' | 'missing' | 'pending-metadata';

export interface NotebookSourceInfo {
  path: string;
  file: TFile | null;
  status: NotebookSourceStatus;
  matchedTag: string | null;
  excerpt: string | null;
  orderIndex: number;
}

export interface NotebookConversationTurn {
  id: string;
  role: 'user' | 'assistant';
  message: string;
  createdAt: string;
  citations?: NotebookCitation[];
}

export interface NotebookExportRecord {
  id: string;
  format: 'markdown' | 'json';
  path: string;
  createdAt: string;
}

export interface NotebookDefinition {
  id: string;
  name: string;
  tag: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
  analysis: NotebookAnalysisSnapshot;
  conversation: NotebookConversationTurn[];
  exports: NotebookExportRecord[];
  sourcePreferences: NotebookSourcePreferences;
  history: NotebookRunRecord[];
}

export interface NotebookTagPreview {
  file: TFile;
  matchedTag: string;
  /** Excerpt around the first heading or sentence in the file. */
  excerpt: string | null;
}

export interface NotebookPreview {
  notebook: NotebookDefinition;
  matches: NotebookTagPreview[];
  totalMatches: number;
}

export function createEmptyNotebookAnalysis(): NotebookAnalysisSnapshot {
  return {
    overview: null,
    questions: [],
    flashcards: [],
    studyGuide: null,
    audioOverview: null,
    lastGeneratedAt: null,
  };
}
