import type { AnalyticsTimeRange } from '../core/settings';
import type { NotebookDefinition, NotebookRunRecord } from './types';

export interface RunAnalyticsOptions {
  timeRange: AnalyticsTimeRange;
  focusNotebookId?: string | null;
}

export interface RunAnalyticsSeries {
  id: string;
  label: string;
  totalRuns: number;
  failedRuns: number;
  successRate: number;
  averageDurationMs: number | null;
  lastRunAt: string | null;
  highlight: boolean;
}

export interface RunAnalyticsResult {
  timeframeStart: string | null;
  timeframeEnd: string;
  totalRuns: number;
  failedRuns: number;
  averageDurationMs: number | null;
  perNotebook: RunAnalyticsSeries[];
  perArtifact: RunAnalyticsSeries[];
  worstNotebooks: RunAnalyticsSeries[];
}

interface AggregationBucket {
  id: string;
  label: string;
  totalRuns: number;
  failedRuns: number;
  durationTotal: number;
  durationCount: number;
  lastRunAt: string | null;
  highlight: boolean;
}

interface RunEntry {
  notebook: NotebookDefinition;
  run: NotebookRunRecord;
  startedAt: number;
}

interface ArtifactDescriptor {
  id: string;
  label: string;
}

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

const ARTIFACT_LABELS: Record<string, string> = {
  overview: 'Overview',
  questions: 'Questions',
  flashcards: 'Flashcards',
  studyGuide: 'Study guide',
  audio: 'Audio overview',
  export: 'Export',
  general: 'General',
};

export function buildRunAnalytics(
  notebooks: NotebookDefinition[],
  options: RunAnalyticsOptions,
): RunAnalyticsResult {
  const now = new Date();
  const startDate = resolveTimeframeStart(options.timeRange, now);
  const startTimestamp = startDate ? startDate.getTime() : null;
  const runs = collectRuns(notebooks, startTimestamp);

  const notebookBuckets = new Map<string, AggregationBucket>();
  const artifactBuckets = new Map<string, AggregationBucket>();

  let totalRuns = 0;
  let failedRuns = 0;
  let durationTotal = 0;
  let durationCount = 0;

  runs.forEach((entry) => {
    const { notebook, run } = entry;
    const duration = normalizeDuration(run.durationMs);
    const completedAt = resolveCompletionTimestamp(run);

    totalRuns += 1;
    if (run.status === 'failed') {
      failedRuns += 1;
    }
    if (duration !== null) {
      durationTotal += duration;
      durationCount += 1;
    }

    const notebookBucket = ensureBucket(notebookBuckets, notebook.id, notebook.name);
    updateBucket(notebookBucket, run, duration, completedAt, notebook.id === options.focusNotebookId);

    const artifacts = resolveArtifacts(run);
    artifacts.forEach((artifact) => {
      const bucket = ensureBucket(artifactBuckets, artifact.id, artifact.label);
      updateBucket(bucket, run, duration, completedAt, notebook.id === options.focusNotebookId);
    });
  });

  const perNotebook = finalizeBuckets(notebookBuckets);
  const perArtifact = finalizeBuckets(artifactBuckets);
  const worstNotebooks = perNotebook
    .filter((series) => series.failedRuns > 0)
    .sort((a, b) => {
      const aFailureRate = a.failedRuns / Math.max(1, a.totalRuns);
      const bFailureRate = b.failedRuns / Math.max(1, b.totalRuns);
      if (aFailureRate === bFailureRate) {
        if (b.failedRuns === a.failedRuns) {
          return b.totalRuns - a.totalRuns;
        }
        return b.failedRuns - a.failedRuns;
      }
      return bFailureRate - aFailureRate;
    })
    .slice(0, 3);

  const averageDurationMs = durationCount > 0 ? durationTotal / durationCount : null;

  return {
    timeframeStart: startDate ? startDate.toISOString() : null,
    timeframeEnd: now.toISOString(),
    totalRuns,
    failedRuns,
    averageDurationMs,
    perNotebook,
    perArtifact,
    worstNotebooks,
  };
}

function collectRuns(notebooks: NotebookDefinition[], startTimestamp: number | null): RunEntry[] {
  const entries: RunEntry[] = [];
  notebooks.forEach((notebook) => {
    (notebook.history ?? []).forEach((run) => {
      const startedAt = parseTimestamp(run.startedAt);
      if (startedAt === null) {
        return;
      }
      if (startTimestamp !== null && startedAt < startTimestamp) {
        return;
      }
      entries.push({ notebook, run, startedAt });
    });
  });
  return entries.sort((a, b) => b.startedAt - a.startedAt);
}

function resolveTimeframeStart(range: AnalyticsTimeRange, now: Date): Date | null {
  switch (range) {
    case '7d':
      return new Date(now.getTime() - 7 * MILLISECONDS_PER_DAY);
    case '30d':
      return new Date(now.getTime() - 30 * MILLISECONDS_PER_DAY);
    case '90d':
      return new Date(now.getTime() - 90 * MILLISECONDS_PER_DAY);
    case 'all':
    default:
      return null;
  }
}

function parseTimestamp(value: string | null | undefined): number | null {
  if (!value) {
    return null;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function resolveCompletionTimestamp(run: NotebookRunRecord): string | null {
  if (run.completedAt) {
    return run.completedAt;
  }
  if (run.status === 'running') {
    return null;
  }
  return run.startedAt ?? null;
}

function normalizeDuration(value: number | null | undefined): number | null {
  if (typeof value !== 'number') {
    return null;
  }
  if (!Number.isFinite(value) || value < 0) {
    return null;
  }
  return value;
}

function ensureBucket(map: Map<string, AggregationBucket>, id: string, label: string): AggregationBucket {
  if (!map.has(id)) {
    map.set(id, {
      id,
      label,
      totalRuns: 0,
      failedRuns: 0,
      durationTotal: 0,
      durationCount: 0,
      lastRunAt: null,
      highlight: false,
    });
  }
  return map.get(id)!;
}

function updateBucket(
  bucket: AggregationBucket,
  run: NotebookRunRecord,
  duration: number | null,
  completedAt: string | null,
  highlight: boolean,
): void {
  bucket.totalRuns += 1;
  if (run.status === 'failed') {
    bucket.failedRuns += 1;
  }
  if (duration !== null) {
    bucket.durationTotal += duration;
    bucket.durationCount += 1;
  }
  if (completedAt) {
    bucket.lastRunAt = selectLatest(bucket.lastRunAt, completedAt);
  }
  if (highlight) {
    bucket.highlight = true;
  }
}

function selectLatest(current: string | null, candidate: string): string {
  if (!current) {
    return candidate;
  }
  const currentTs = parseTimestamp(current);
  const candidateTs = parseTimestamp(candidate);
  if (candidateTs === null) {
    return current;
  }
  if (currentTs === null) {
    return candidate;
  }
  return candidateTs > currentTs ? candidate : current;
}

function finalizeBuckets(map: Map<string, AggregationBucket>): RunAnalyticsSeries[] {
  return Array.from(map.values())
    .map<RunAnalyticsSeries>((bucket) => {
      const averageDurationMs = bucket.durationCount > 0 ? bucket.durationTotal / bucket.durationCount : null;
      const successRate = bucket.totalRuns > 0 ? (bucket.totalRuns - bucket.failedRuns) / bucket.totalRuns : 0;
      return {
        id: bucket.id,
        label: bucket.label,
        totalRuns: bucket.totalRuns,
        failedRuns: bucket.failedRuns,
        successRate,
        averageDurationMs,
        lastRunAt: bucket.lastRunAt,
        highlight: bucket.highlight,
      };
    })
    .sort((a, b) => {
      if (b.totalRuns === a.totalRuns) {
        return a.label.localeCompare(b.label);
      }
      return b.totalRuns - a.totalRuns;
    });
}

function resolveArtifacts(run: NotebookRunRecord): ArtifactDescriptor[] {
  if (run.type === 'export') {
    const id = run.format ? `export:${run.format}` : 'export';
    const label = run.format ? `Export (${run.format})` : ARTIFACT_LABELS.export;
    return [{ id, label }];
  }

  const descriptors: ArtifactDescriptor[] = [];
  if (Array.isArray(run.artifacts) && run.artifacts.length > 0) {
    run.artifacts.forEach((artifact) => {
      const id = `artifact:${artifact}`;
      const label = ARTIFACT_LABELS[artifact] ?? artifact;
      descriptors.push({ id, label });
    });
    return descriptors;
  }

  if (run.scope) {
    (['overview', 'questions', 'flashcards', 'studyGuide', 'audio'] as const).forEach((artifact) => {
      if (run.scope && run.scope[artifact]) {
        const id = `artifact:${artifact}`;
        const label = ARTIFACT_LABELS[artifact] ?? artifact;
        descriptors.push({ id, label });
      }
    });
    if (descriptors.length > 0) {
      return descriptors;
    }
  }

  return [{ id: 'artifact:general', label: ARTIFACT_LABELS.general }];
}
