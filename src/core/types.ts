export interface NotebookContext {
  notebookId: string;
  title: string;
  sourceFiles: string[];
  fullText: string;
}

export interface NotebookOverview {
  summary: string;
  keyTopics: string[];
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
  bullets: string[];
}

export interface NotebookStudyGuide {
  title: string;
  sections: NotebookStudyGuideSection[];
}
