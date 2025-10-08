import type {
  NotebookContext,
  NotebookFlashcard,
  NotebookOverview,
  NotebookQuestion,
  NotebookStudyGuide,
  NotebookStudyGuideSection,
} from '../core/types';

interface BaseRequestDto {
  action: string;
  context: NotebookContext;
}

export interface OverviewRequestDto extends BaseRequestDto {
  action: 'generate-overview';
}

export interface QuestionRequestDto extends BaseRequestDto {
  action: 'answer-question';
  question: string;
}

export interface StudyArtifactsRequestDto extends BaseRequestDto {
  action: 'generate-study-artifacts';
}

export interface OverviewResponseDto {
  overview: NotebookOverview;
}

export interface QuestionResponseDto {
  question: NotebookQuestion;
}

export interface StudyArtifactsResponseDto {
  flashcards: NotebookFlashcard[];
  studyGuides: NotebookStudyGuide[];
}

export type RemoteResponseDto =
  | OverviewResponseDto
  | QuestionResponseDto
  | StudyArtifactsResponseDto;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isNotebookOverview(value: unknown): value is NotebookOverview {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.summary === 'string' &&
    isStringArray(value.keyTopics) &&
    isStringArray(value.followUpQuestions)
  );
}

function isNotebookQuestion(value: unknown): value is NotebookQuestion {
  if (!isRecord(value)) {
    return false;
  }

  const sources = value.sources;
  return (
    typeof value.question === 'string' &&
    typeof value.answer === 'string' &&
    (sources === undefined || isStringArray(sources))
  );
}

function isNotebookFlashcard(value: unknown): value is NotebookFlashcard {
  return (
    isRecord(value) &&
    typeof value.prompt === 'string' &&
    typeof value.answer === 'string'
  );
}

function isNotebookStudyGuideSection(value: unknown): value is NotebookStudyGuideSection {
  return (
    isRecord(value) &&
    typeof value.heading === 'string' &&
    isStringArray(value.bullets)
  );
}

function isNotebookStudyGuide(value: unknown): value is NotebookStudyGuide {
  return (
    isRecord(value) &&
    typeof value.title === 'string' &&
    Array.isArray(value.sections) &&
    value.sections.every(isNotebookStudyGuideSection)
  );
}

function parseOverview(value: unknown): NotebookOverview {
  if (!isNotebookOverview(value)) {
    throw new Error('Remote service returned an invalid overview payload.');
  }
  return value;
}

function parseQuestion(value: unknown): NotebookQuestion {
  if (!isNotebookQuestion(value)) {
    throw new Error('Remote service returned an invalid question payload.');
  }
  return value;
}

function parseFlashcards(value: unknown): NotebookFlashcard[] {
  if (!Array.isArray(value) || !value.every(isNotebookFlashcard)) {
    throw new Error('Remote service returned invalid flashcards.');
  }
  return value;
}

function parseStudyGuides(value: unknown): NotebookStudyGuide[] {
  if (!Array.isArray(value) || !value.every(isNotebookStudyGuide)) {
    throw new Error('Remote service returned invalid study guides.');
  }
  return value;
}

export function createOverviewRequest(context: NotebookContext): OverviewRequestDto {
  return {
    action: 'generate-overview',
    context,
  };
}

export function createQuestionRequest(
  context: NotebookContext,
  question: string,
): QuestionRequestDto {
  return {
    action: 'answer-question',
    context,
    question,
  };
}

export function createStudyArtifactsRequest(
  context: NotebookContext,
): StudyArtifactsRequestDto {
  return {
    action: 'generate-study-artifacts',
    context,
  };
}

export function parseOverviewResponse(value: unknown): OverviewResponseDto {
  if (!isRecord(value) || !('overview' in value)) {
    throw new Error('Remote service response missing overview field.');
  }

  return { overview: parseOverview((value as Record<string, unknown>).overview) };
}

export function parseQuestionResponse(value: unknown): QuestionResponseDto {
  if (!isRecord(value) || !('question' in value)) {
    throw new Error('Remote service response missing question field.');
  }

  return { question: parseQuestion((value as Record<string, unknown>).question) };
}

export function parseStudyArtifactsResponse(value: unknown): StudyArtifactsResponseDto {
  if (!isRecord(value)) {
    throw new Error('Remote service response missing study artifact fields.');
  }

  const record = value as Record<string, unknown>;

  return {
    flashcards: parseFlashcards(record.flashcards),
    studyGuides: parseStudyGuides(record.studyGuides),
  };
}
