export interface NotebookMetadata {
  id: string;
  title: string;
  description?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface NotebookChunk {
  id: string;
  content: string;
  notePath?: string;
  heading?: string;
}

export interface NotebookContext {
  notebook: NotebookMetadata;
  chunks: NotebookChunk[];
  contextHash: string;
}

export interface NotebookOverview {
  summary: string;
  keyPoints: string[];
  followUpQuestions: string[];
}

export interface NotebookQuestion {
  question: string;
  answer: string;
  sources?: string[];
}

export interface NotebookFlashcard {
  prompt: string;
  answer: string;
}

export interface NotebookStudyGuideSection {
  heading: string;
  body: string;
}

export interface NotebookStudyGuide {
  title: string;
  sections: NotebookStudyGuideSection[];
}

export interface NotebookStudyArtifacts {
  flashcards: NotebookFlashcard[];
  studyGuides: NotebookStudyGuide[];
}
