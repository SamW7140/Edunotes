import {
  NotebookContext,
  NotebookFlashcard,
  NotebookOverview,
  NotebookQuestion,
  NotebookStudyArtifacts,
  NotebookStudyGuide,
  NotebookStudyGuideSection,
} from '../core/notebook-types';

export interface RemoteNotebookChunk {
  id: string;
  content: string;
  notePath?: string;
  heading?: string;
}

export interface RemoteNotebookMetadata {
  id: string;
  title: string;
  description?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface RemoteNotebookContextPayload {
  notebook: RemoteNotebookMetadata;
  chunks: RemoteNotebookChunk[];
  contextHash: string;
}

export interface RemoteOverviewResponse {
  overview: NotebookOverview;
}

export interface RemoteQuestionResponse {
  question: NotebookQuestion;
}

export interface RemoteStudyArtifactsResponse {
  flashcards: NotebookFlashcard[];
  studyGuides: NotebookStudyGuide[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isString = (value: unknown): value is string => typeof value === 'string';

const ensureString = (value: unknown, field: string): string => {
  if (!isString(value) || value.trim().length === 0) {
    throw new Error(`Invalid or missing field: ${field}`);
  }
  return value;
};

const ensureStringArray = (value: unknown, field: string): string[] => {
  if (!Array.isArray(value)) {
    throw new Error(`Expected an array for ${field}`);
  }
  return value.map((entry, index) => {
    if (!isString(entry)) {
      throw new Error(`Invalid ${field} entry at index ${index}`);
    }
    return entry;
  });
};

const ensureOptionalStringArray = (value: unknown, field: string): string[] | undefined => {
  if (value === undefined) {
    return undefined;
  }
  return ensureStringArray(value, field);
};

const ensureNotebookStudyGuideSections = (value: unknown, field: string): NotebookStudyGuideSection[] => {
  if (!Array.isArray(value)) {
    throw new Error(`Expected an array for ${field}`);
  }
  return value.map((entry, index) => {
    if (!isRecord(entry)) {
      throw new Error(`Invalid ${field} entry at index ${index}`);
    }
    return {
      heading: ensureString(entry.heading, `${field}[${index}].heading`),
      body: ensureString(entry.body, `${field}[${index}].body`),
    };
  });
};

const ensureNotebookStudyGuides = (value: unknown, field: string): NotebookStudyGuide[] => {
  if (!Array.isArray(value)) {
    throw new Error(`Expected an array for ${field}`);
  }
  return value.map((entry, index) => {
    if (!isRecord(entry)) {
      throw new Error(`Invalid ${field} entry at index ${index}`);
    }
    return {
      title: ensureString(entry.title, `${field}[${index}].title`),
      sections: ensureNotebookStudyGuideSections(entry.sections, `${field}[${index}].sections`),
    };
  });
};

const ensureFlashcards = (value: unknown, field: string): NotebookFlashcard[] => {
  if (!Array.isArray(value)) {
    throw new Error(`Expected an array for ${field}`);
  }
  return value.map((entry, index) => {
    if (!isRecord(entry)) {
      throw new Error(`Invalid ${field} entry at index ${index}`);
    }
    return {
      prompt: ensureString(entry.prompt, `${field}[${index}].prompt`),
      answer: ensureString(entry.answer, `${field}[${index}].answer`),
    };
  });
};

export const serializeNotebookContext = (context: NotebookContext): RemoteNotebookContextPayload => ({
  notebook: {
    id: context.notebook.id,
    title: context.notebook.title,
    description: context.notebook.description,
    createdAt: context.notebook.createdAt,
    updatedAt: context.notebook.updatedAt,
  },
  chunks: context.chunks.map((chunk) => ({
    id: chunk.id,
    content: chunk.content,
    notePath: chunk.notePath,
    heading: chunk.heading,
  })),
  contextHash: context.contextHash,
});

export const parseOverviewResponse = (payload: unknown): NotebookOverview => {
  if (!isRecord(payload)) {
    throw new Error('Overview response must be an object');
  }
  const overview = payload.overview;
  if (!isRecord(overview)) {
    throw new Error('Overview response is missing the overview object');
  }
  return {
    summary: ensureString(overview.summary, 'overview.summary'),
    keyPoints: ensureStringArray(overview.keyPoints, 'overview.keyPoints'),
    followUpQuestions: ensureOptionalStringArray(overview.followUpQuestions, 'overview.followUpQuestions') ?? [],
  };
};

export const parseQuestionResponse = (payload: unknown): NotebookQuestion => {
  if (!isRecord(payload)) {
    throw new Error('Question response must be an object');
  }
  const question = payload.question;
  if (!isRecord(question)) {
    throw new Error('Question response is missing the question object');
  }
  return {
    question: ensureString(question.question, 'question.question'),
    answer: ensureString(question.answer, 'question.answer'),
    sources: ensureOptionalStringArray(question.sources, 'question.sources'),
  };
};

export const parseStudyArtifactsResponse = (payload: unknown): NotebookStudyArtifacts => {
  if (!isRecord(payload)) {
    throw new Error('Study artifacts response must be an object');
  }
  return {
    flashcards: ensureFlashcards(payload.flashcards, 'flashcards'),
    studyGuides: ensureNotebookStudyGuides(payload.studyGuides, 'studyGuides'),
  };
};
