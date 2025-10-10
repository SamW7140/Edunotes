export type RemoteModelAction =
  | 'generate-overview'
  | 'answer-question'
  | 'generate-study-materials'
  | 'generate-audio-overview';

export interface RemoteNotebookSummary {
  id: string;
  name: string;
  tag: string;
  description?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RemoteNotebookContextChunk {
  filePath: string;
  heading: string | null;
  content: string;
  length: number;
}

export interface RemoteNotebookContext {
  notebook: RemoteNotebookSummary;
  totalLength: number;
  chunks: RemoteNotebookContextChunk[];
}

export interface RemoteOverviewRequest {
  context: RemoteNotebookContext;
  contextHash: string;
}

export interface RemoteOverviewResponse {
  overview: unknown;
}

export interface RemoteQuestionRequest {
  context: RemoteNotebookContext;
  question: string;
}

export interface RemoteQuestionResponse {
  answer: unknown;
  citations?: unknown;
}

export interface RemoteStudyMaterialsRequest {
  context: RemoteNotebookContext;
  contextHash: string;
  options: {
    enableFlashcards: boolean;
    enableStudyGuides: boolean;
    includeQuestions: boolean;
    includeFlashcards: boolean;
    includeStudyGuide: boolean;
  };
}

export interface RemoteStudyMaterialsResponse {
  questions: unknown;
  flashcards: unknown;
  studyGuide: unknown;
}

export interface RemoteResponseEnvelope<T> {
  success: boolean;
  data?: T;
  error?: string;
}

export interface RemoteAudioOverviewRequest {
  notebook: RemoteNotebookSummary;
  summary: string;
  contextHash: string;
  format?: string;
  voice?: string | undefined;
}

export interface RemoteAudioOverviewResponse {
  audio?: unknown;
  audioContent?: unknown;
  mimeType?: string;
  fileExtension?: string;
  durationSeconds?: number;
  voice?: string | null;
}
