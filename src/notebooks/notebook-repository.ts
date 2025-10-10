import type { TFile } from 'obsidian';
import { PluginDataStore } from '../core/data-store';
import type {
  NotebookDefinition,
  NotebookPreview,
  NotebookOverview,
  NotebookQuestion,
  NotebookFlashcard,
  NotebookStudyGuide,
  NotebookConversationTurn,
  NotebookExportRecord,
  NotebookAudioOverview,
  NotebookSourceInfo,
  NotebookSourcePreferences,
  NotebookRunRecord,
  NotebookRunScope,
  NotebookRunArtifact,
} from './types';
import { createEmptyNotebookAnalysis } from './types';
import { TagIndexer, type TagMatchDescriptor } from '../indexing/tag-indexer';
import { canonicalizeTag, generateTagFromName, stripTagSymbol } from '../utils/tags';
import { buildRunAnalytics, type RunAnalyticsOptions, type RunAnalyticsResult } from './analytics';

interface NotebookCreateInput {
  name: string;
  tag?: string;
  description?: string;
}

interface NotebookUpdateInput {
  name?: string;
  tag?: string;
  description?: string;
}

interface StudyArtifactsInput {
  overview: NotebookOverview;
  questions: NotebookQuestion[];
  flashcards: NotebookFlashcard[];
  studyGuide: NotebookStudyGuide | null;
  audioOverview?: NotebookAudioOverview | null;
}

interface StudyArtifactsPartialInput {
  overview?: NotebookOverview | null;
  questions?: NotebookQuestion[];
  flashcards?: NotebookFlashcard[];
  studyGuide?: NotebookStudyGuide | null;
  audioOverview?: NotebookAudioOverview | null;
}

interface RunStartInput {
  type: NotebookRunRecord['type'];
  startedAt: string;
  artifacts?: NotebookRunArtifact[];
  scope?: NotebookRunScope | null;
  contextHash?: string | null;
  format?: 'markdown' | 'json';
  targetPath?: string | null;
}

interface RunCompletionInput {
  completedAt: string;
  durationMs: number | null;
  status: Exclude<NotebookRunRecord['status'], 'running'>;
  error?: string | null;
  targetPath?: string | null;
}

const RUN_HISTORY_LIMIT = 100;
const VALID_RUN_ARTIFACTS: NotebookRunArtifact[] = ['overview', 'questions', 'flashcards', 'studyGuide', 'audio'];

export interface ImportedNotebookPayload {
  name: string;
  tag: string;
  description?: string;
  analysis: NotebookDefinition['analysis'];
  conversation: NotebookConversationTurn[];
  exports: NotebookExportRecord[];
  sourcePreferences?: Partial<NotebookSourcePreferences> | null;
  history?: NotebookRunRecord[] | null;
}

export class NotebookRepository {
  private readonly store: PluginDataStore;
  private readonly indexer: TagIndexer;

  constructor(store: PluginDataStore, indexer: TagIndexer) {
    this.store = store;
    this.indexer = indexer;
  }

  list(): NotebookDefinition[] {
    return this.store.getNotebooks();
  }

  findById(id: string): NotebookDefinition | undefined {
    return this.list().find((notebook) => notebook.id === id);
  }

  async create(input: NotebookCreateInput): Promise<NotebookDefinition> {
    const settings = this.store.getSettings();
    const now = new Date().toISOString();
    const baseTag = input.tag
      ? canonicalizeTag(input.tag)
      : settings.suggestTagsFromName
        ? generateTagFromName(input.name, settings.notebookTagPrefix)
        : canonicalizeTag(`${settings.notebookTagPrefix}${Date.now().toString(36)}`);

    const tag = this.ensureUniqueTag(baseTag);
    const notebook: NotebookDefinition = {
      id: this.createNotebookId(),
      name: input.name.trim(),
      tag,
      description: input.description?.trim() || undefined,
      createdAt: now,
      updatedAt: now,
      analysis: createEmptyNotebookAnalysis(),
      conversation: [],
      exports: [],
      sourcePreferences: { excluded: [], order: [] },
      history: [],
    };

    await this.store.mutateNotebooks((notebooks) => [...notebooks, notebook]);
    if (settings.rememberLastNotebook) {
      await this.store.setLastActiveNotebook(notebook.id);
    }
    return notebook;
  }

  async update(id: string, input: NotebookUpdateInput): Promise<NotebookDefinition> {
    return this.updateNotebook(id, (notebook) => {
      const nextTag = input.tag ? this.ensureUniqueTag(canonicalizeTag(input.tag)) : notebook.tag;
      return {
        ...notebook,
        name: input.name !== undefined ? input.name.trim() : notebook.name,
        description: input.description !== undefined ? input.description.trim() || undefined : notebook.description,
        tag: nextTag,
        updatedAt: new Date().toISOString(),
      };
    });
  }

  async remove(id: string): Promise<void> {
    const remaining = await this.store.mutateNotebooks((notebooks) => notebooks.filter((nb) => nb.id !== id));
    const active = this.store.getSettings().lastActiveNotebookId;
    if (active === id) {
      const fallback = remaining.length > 0 ? remaining[0].id : null;
      await this.store.setLastActiveNotebook(fallback);
    }
  }

  async setActiveNotebook(id: string | null): Promise<void> {
    await this.store.setLastActiveNotebook(id);
  }

  getActiveNotebook(): NotebookDefinition | undefined {
    const id = this.store.getSettings().lastActiveNotebookId;
    if (!id) {
      return undefined;
    }
    return this.findById(id);
  }

  getRunAnalytics(options: RunAnalyticsOptions): RunAnalyticsResult {
    return buildRunAnalytics(this.list(), options);
  }

  getPreview(id: string, limit = 20): NotebookPreview {
    const notebook = this.findById(id);
    if (!notebook) {
      throw new Error(`Notebook with id ${id} not found.`);
    }
    const matches = this.indexer.buildPreview(notebook.tag, limit);
    return {
      notebook,
      matches,
      totalMatches: this.indexer.getFilesForTag(notebook.tag).length,
    };
  }

  getFiles(id: string): TFile[] {
    const notebook = this.findById(id);
    if (!notebook) {
      throw new Error(`Notebook with id ${id} not found.`);
    }
    const preferences = this.ensurePreferences(notebook);
    const excluded = new Set(preferences.excluded);
    const descriptors = this.indexer.describeTag(notebook.tag);
    const orderIndex = this.buildOrderIndex(preferences.order);
    return descriptors
      .filter((descriptor) => !excluded.has(descriptor.file.path))
      .sort((a, b) => this.compareByOrder(orderIndex, a.file.path, b.file.path))
      .map((descriptor) => descriptor.file);
  }

  generateTagSuggestion(name: string): string {
    const settings = this.store.getSettings();
    const base = generateTagFromName(name, settings.notebookTagPrefix);
    return this.ensureUniqueTag(base);
  }

  async storeStudyArtifacts(id: string, payload: StudyArtifactsInput): Promise<NotebookDefinition> {
    const partial: StudyArtifactsPartialInput = {
      overview: payload.overview,
      questions: payload.questions,
      flashcards: payload.flashcards,
      studyGuide: payload.studyGuide,
    };
    if (payload.audioOverview !== undefined) {
      partial.audioOverview = payload.audioOverview;
    }
    return this.storePartialStudyArtifacts(id, partial);
  }

  async storePartialStudyArtifacts(id: string, payload: StudyArtifactsPartialInput): Promise<NotebookDefinition> {
    return this.updateNotebook(id, (notebook) => {
      const analysis = this.cloneAnalysisSnapshot(notebook.analysis);

      if (Object.prototype.hasOwnProperty.call(payload, 'overview')) {
        const value = payload.overview ?? null;
        analysis.overview = value ? this.cloneOverview(value) : null;
        analysis.lastGeneratedAt = value ? value.generatedAt : null;
      }

      if (Object.prototype.hasOwnProperty.call(payload, 'questions')) {
        const questions = payload.questions ?? [];
        analysis.questions = questions.map((question) => this.cloneQuestion(question));
      }

      if (Object.prototype.hasOwnProperty.call(payload, 'flashcards')) {
        const flashcards = payload.flashcards ?? [];
        analysis.flashcards = flashcards.map((card) => ({ ...card }));
      }

      if (Object.prototype.hasOwnProperty.call(payload, 'studyGuide')) {
        const studyGuide = payload.studyGuide ?? null;
        analysis.studyGuide = studyGuide ? this.cloneStudyGuide(studyGuide) : null;
      }

      if (Object.prototype.hasOwnProperty.call(payload, 'audioOverview')) {
        analysis.audioOverview = this.cloneAudioOverview(payload.audioOverview);
      }

      return {
        ...notebook,
        analysis,
        updatedAt: new Date().toISOString(),
      };
    });
  }

  async appendConversationTurn(id: string, turn: NotebookConversationTurn): Promise<NotebookDefinition> {
    return this.updateNotebook(id, (notebook) => ({
      ...notebook,
      conversation: [...notebook.conversation, { ...turn, citations: turn.citations ? [...turn.citations] : undefined }],
      updatedAt: new Date().toISOString(),
    }));
  }

  async replaceConversation(id: string, turns: NotebookConversationTurn[]): Promise<NotebookDefinition> {
    return this.updateNotebook(id, (notebook) => ({
      ...notebook,
      conversation: turns.map((turn) => ({ ...turn, citations: turn.citations ? [...turn.citations] : undefined })),
      updatedAt: new Date().toISOString(),
    }));
  }

  async recordExport(id: string, record: NotebookExportRecord): Promise<NotebookDefinition> {
    return this.updateNotebook(id, (notebook) => ({
      ...notebook,
      exports: [...notebook.exports, { ...record }],
      updatedAt: new Date().toISOString(),
    }));
  }

  async startRun(id: string, input: RunStartInput): Promise<NotebookRunRecord> {
    let runRecord: NotebookRunRecord | null = null;
    await this.updateNotebook(id, (notebook) => {
      const created = this.buildRunRecord(input);
      const history = this.trimHistory([created, ...notebook.history]);
      runRecord = created;
      return {
        ...notebook,
        history,
        updatedAt: new Date().toISOString(),
      };
    });
    if (!runRecord) {
      throw new Error('Failed to record notebook run.');
    }
    return runRecord;
  }

  async completeRun(id: string, runId: string, update: RunCompletionInput): Promise<NotebookDefinition> {
    return this.updateNotebook(id, (notebook) => ({
      ...notebook,
      history: this.applyRunUpdate(notebook.history, runId, update),
      updatedAt: new Date().toISOString(),
    }));
  }

  clearCachedAnalysis(id: string): Promise<NotebookDefinition> {
    return this.updateNotebook(id, (notebook) => ({
      ...notebook,
      analysis: createEmptyNotebookAnalysis(),
      updatedAt: new Date().toISOString(),
    }));
  }

  async setSourceOrder(id: string, orderedPaths: string[]): Promise<NotebookDefinition> {
    return this.updateNotebook(id, (notebook) => {
      const preferences = this.ensurePreferences(notebook);
      const filtered = orderedPaths.filter((path) => !preferences.excluded.includes(path));
      const deduped = Array.from(new Set(filtered));
      return {
        ...notebook,
        sourcePreferences: {
          excluded: [...preferences.excluded].sort(),
          order: deduped,
        },
        updatedAt: new Date().toISOString(),
      };
    });
  }

  async setSourceExcluded(id: string, path: string, excluded: boolean): Promise<NotebookDefinition> {
    return this.updateNotebook(id, (notebook) => {
      const preferences = this.ensurePreferences(notebook);
      const excludedSet = new Set(preferences.excluded);
      const order = preferences.order.filter((entry) => entry !== path);
      if (excluded) {
        excludedSet.add(path);
      } else {
        excludedSet.delete(path);
        if (!order.includes(path)) {
          order.push(path);
        }
      }
      return {
        ...notebook,
        sourcePreferences: {
          excluded: Array.from(excludedSet).sort(),
          order,
        },
        updatedAt: new Date().toISOString(),
      };
    });
  }

  async forgetSourcePreference(id: string, path: string): Promise<NotebookDefinition> {
    return this.updateNotebook(id, (notebook) => {
      const preferences = this.ensurePreferences(notebook);
      return {
        ...notebook,
        sourcePreferences: {
          excluded: preferences.excluded.filter((entry) => entry !== path),
          order: preferences.order.filter((entry) => entry !== path),
        },
        updatedAt: new Date().toISOString(),
      };
    });
  }

  describeSources(id: string): NotebookSourceInfo[] {
    const notebook = this.findById(id);
    if (!notebook) {
      throw new Error(`Notebook with id ${id} not found.`);
    }
    const preferences = this.ensurePreferences(notebook);
    const descriptors = this.indexer.describeTag(notebook.tag);
    const descriptorByPath = new Map<string, TagMatchDescriptor>();
    descriptors.forEach((descriptor) => descriptorByPath.set(descriptor.file.path, descriptor));

    const paths = new Set<string>();
    descriptors.forEach((descriptor) => paths.add(descriptor.file.path));
    preferences.excluded.forEach((path) => paths.add(path));
    preferences.order.forEach((path) => paths.add(path));

    const excluded = new Set(preferences.excluded);
    const orderIndex = this.buildOrderIndex(preferences.order);

    const infos: NotebookSourceInfo[] = [];
    paths.forEach((path) => {
      const descriptor = descriptorByPath.get(path) ?? null;
      const isExcluded = excluded.has(path);
      const status = this.resolveSourceStatus(descriptor, isExcluded);
      infos.push({
        path,
        file: descriptor?.file ?? null,
        status,
        matchedTag: descriptor?.matchedTag ?? null,
        excerpt: descriptor?.excerpt ?? null,
        orderIndex: this.resolveOrderIndex(orderIndex, path),
      });
    });

    const rank: Record<string, number> = {
      included: 0,
      'pending-metadata': 1,
      excluded: 2,
      missing: 3,
    };

    infos.sort((a, b) => {
      const statusDiff = rank[a.status] - rank[b.status];
      if (statusDiff !== 0) {
        return statusDiff;
      }
      const orderDiff = a.orderIndex - b.orderIndex;
      if (orderDiff !== 0) {
        return orderDiff;
      }
      return a.path.localeCompare(b.path);
    });

    return infos;
  }

  async createFromImport(payload: ImportedNotebookPayload): Promise<NotebookDefinition> {
    const now = new Date().toISOString();
    const tag = this.ensureUniqueTag(canonicalizeTag(payload.tag));
    const analysis = this.cloneAnalysisSnapshot(payload.analysis);
    const conversation = payload.conversation.map((turn) => this.cloneConversationTurn(turn));
    const exports = payload.exports.map((entry) => ({ ...entry }));
    const preferences = this.mergePreferences({ excluded: [], order: [] }, payload.sourcePreferences ?? null);
    const history = this.cloneHistoryRecords(payload.history ?? null);

    const notebook: NotebookDefinition = {
      id: this.createNotebookId(),
      name: payload.name.trim() || 'Imported notebook',
      tag,
      description: payload.description?.trim() || undefined,
      createdAt: now,
      updatedAt: now,
      analysis,
      conversation,
      exports,
      sourcePreferences: preferences,
      history,
    };

    await this.store.mutateNotebooks((notebooks) => [...notebooks, notebook]);
    return notebook;
  }

  async mergeImportedNotebook(id: string, payload: ImportedNotebookPayload): Promise<NotebookDefinition> {
    return this.updateNotebook(id, (notebook) => {
      const mergedPreferences = this.mergePreferences(this.ensurePreferences(notebook), payload.sourcePreferences ?? null);
      const mergedConversation = [...notebook.conversation, ...payload.conversation.map((turn) => this.cloneConversationTurn(turn))];
      const mergedExports = [...notebook.exports, ...payload.exports.map((entry) => ({ ...entry }))];
      const mergedHistory = this.trimHistory([
        ...notebook.history,
        ...this.cloneHistoryRecords(payload.history ?? null),
      ]);

      return {
        ...notebook,
        description: notebook.description || payload.description?.trim() || undefined,
        analysis: this.cloneAnalysisSnapshot(payload.analysis),
        conversation: mergedConversation,
        exports: mergedExports,
        sourcePreferences: mergedPreferences,
        history: mergedHistory,
        updatedAt: new Date().toISOString(),
      };
    });
  }

  findByTag(tag: string): NotebookDefinition | undefined {
    const canonical = canonicalizeTag(tag);
    return this.list().find((notebook) => canonicalizeTag(notebook.tag) === canonical);
  }

  private cloneAudioOverview(audio: NotebookAudioOverview | null | undefined): NotebookAudioOverview | null {
    if (!audio) {
      return null;
    }
    return { ...audio };
  }

  private cloneOverview(overview: NotebookOverview): NotebookOverview {
    return {
      ...overview,
      citations: overview.citations.map((citation) => ({ ...citation })),
    };
  }

  private cloneQuestion(question: NotebookQuestion): NotebookQuestion {
    return {
      ...question,
      citations: question.citations.map((citation) => ({ ...citation })),
    };
  }

  private cloneStudyGuide(studyGuide: NotebookStudyGuide): NotebookStudyGuide {
    return {
      ...studyGuide,
      sections: studyGuide.sections.map((section) => ({
        ...section,
        bulletPoints: [...section.bulletPoints],
        sourcePaths: [...section.sourcePaths],
      })),
    };
  }

  private cloneAnalysisSnapshot(analysis: NotebookDefinition['analysis']): NotebookDefinition['analysis'] {
    return {
      overview: analysis.overview ? this.cloneOverview(analysis.overview) : null,
      questions: analysis.questions.map((question) => this.cloneQuestion(question)),
      flashcards: analysis.flashcards.map((card) => ({ ...card })),
      studyGuide: analysis.studyGuide ? this.cloneStudyGuide(analysis.studyGuide) : null,
      audioOverview: this.cloneAudioOverview(analysis.audioOverview),
      lastGeneratedAt: analysis.lastGeneratedAt,
    };
  }

  private cloneConversationTurn(turn: NotebookConversationTurn): NotebookConversationTurn {
    return {
      ...turn,
      citations: turn.citations ? [...turn.citations] : undefined,
    };
  }

  private buildRunRecord(input: RunStartInput): NotebookRunRecord {
    const artifacts = Array.isArray(input.artifacts)
      ? input.artifacts.filter((artifact): artifact is NotebookRunArtifact => VALID_RUN_ARTIFACTS.includes(artifact))
      : undefined;
    const scope = input.scope
      ? {
          overview: !!input.scope.overview,
          questions: !!input.scope.questions,
          flashcards: !!input.scope.flashcards,
          studyGuide: !!input.scope.studyGuide,
          audio: !!input.scope.audio,
        }
      : null;
    return {
      id: this.createRunId(),
      type: input.type === 'export' ? 'export' : 'generation',
      artifacts: artifacts && artifacts.length > 0 ? [...artifacts] : undefined,
      scope,
      format: input.format === 'json' ? 'json' : input.format === 'markdown' ? 'markdown' : undefined,
      targetPath: typeof input.targetPath === 'string' ? input.targetPath : null,
      contextHash: typeof input.contextHash === 'string' ? input.contextHash : null,
      startedAt: input.startedAt,
      completedAt: null,
      durationMs: null,
      status: 'running',
      error: null,
    };
  }

  private applyRunUpdate(history: NotebookRunRecord[], runId: string, update: RunCompletionInput): NotebookRunRecord[] {
    let matched = false;
    const entries = history.map((entry) => {
      const clone = this.cloneRunRecord(entry);
      if (clone.id !== runId) {
        return clone;
      }
      matched = true;
      return {
        ...clone,
        completedAt: update.completedAt,
        durationMs:
          typeof update.durationMs === 'number' && Number.isFinite(update.durationMs) && update.durationMs >= 0
            ? update.durationMs
            : null,
        status: update.status,
        error: update.error ?? null,
        targetPath:
          typeof update.targetPath === 'string' && update.targetPath.trim().length > 0
            ? update.targetPath
            : clone.targetPath ?? null,
      };
    });

    if (!matched) {
      const placeholder: NotebookRunRecord = {
        id: runId,
        type: 'generation',
        artifacts: [],
        scope: null,
        format: undefined,
        targetPath: typeof update.targetPath === 'string' ? update.targetPath : null,
        contextHash: null,
        startedAt: update.completedAt,
        completedAt: update.completedAt,
        durationMs:
          typeof update.durationMs === 'number' && Number.isFinite(update.durationMs) && update.durationMs >= 0
            ? update.durationMs
            : null,
        status: update.status,
        error: update.error ?? null,
      };
      entries.unshift(placeholder);
    }

    return this.trimHistory(entries);
  }

  private cloneRunRecord(record: NotebookRunRecord): NotebookRunRecord {
    const artifacts = Array.isArray(record.artifacts)
      ? record.artifacts.filter((artifact): artifact is NotebookRunArtifact => VALID_RUN_ARTIFACTS.includes(artifact))
      : undefined;
    const scope = record.scope
      ? {
          overview: !!record.scope.overview,
          questions: !!record.scope.questions,
          flashcards: !!record.scope.flashcards,
          studyGuide: !!record.scope.studyGuide,
          audio: !!record.scope.audio,
        }
      : null;
    const startedAt = typeof record.startedAt === 'string' ? record.startedAt : new Date().toISOString();
    const completedAt = typeof record.completedAt === 'string' ? record.completedAt : null;
    const duration =
      typeof record.durationMs === 'number' && Number.isFinite(record.durationMs) && record.durationMs >= 0
        ? record.durationMs
        : null;

    return {
      id: typeof record.id === 'string' ? record.id : this.createRunId(),
      type: record.type === 'export' ? 'export' : 'generation',
      artifacts: artifacts && artifacts.length > 0 ? [...artifacts] : undefined,
      scope,
      format: record.format === 'json' ? 'json' : record.format === 'markdown' ? 'markdown' : undefined,
      targetPath: typeof record.targetPath === 'string' ? record.targetPath : null,
      contextHash: typeof record.contextHash === 'string' ? record.contextHash : null,
      startedAt,
      completedAt,
      durationMs: duration,
      status: record.status === 'failed' ? 'failed' : record.status === 'succeeded' ? 'succeeded' : 'running',
      error: typeof record.error === 'string' ? record.error : null,
    };
  }

  private cloneHistoryRecords(history: NotebookRunRecord[] | null): NotebookRunRecord[] {
    if (!history) {
      return [];
    }
    return this.trimHistory(history.map((entry) => this.cloneRunRecord(entry)));
  }

  private trimHistory(history: NotebookRunRecord[]): NotebookRunRecord[] {
    const sorted = history
      .filter((entry) => !!entry)
      .map((entry) => this.cloneRunRecord(entry))
      .sort((a, b) => {
        const aTime = Date.parse(a.startedAt ?? '');
        const bTime = Date.parse(b.startedAt ?? '');
        if (Number.isNaN(aTime) && Number.isNaN(bTime)) {
          return 0;
        }
        if (Number.isNaN(aTime)) {
          return 1;
        }
        if (Number.isNaN(bTime)) {
          return -1;
        }
        return bTime - aTime;
      });
    return sorted.slice(0, RUN_HISTORY_LIMIT);
  }

  private createRunId(): string {
    return `run_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }

  private ensurePreferences(notebook: NotebookDefinition): NotebookSourcePreferences {
    const preferences = notebook.sourcePreferences ?? { excluded: [], order: [] };
    return {
      excluded: Array.from(new Set(preferences.excluded ?? [])).sort(),
      order: Array.from(new Set(preferences.order ?? [])),
    };
  }

  private buildOrderIndex(order: string[]): Map<string, number> {
    const map = new Map<string, number>();
    order.forEach((path, index) => {
      if (!map.has(path)) {
        map.set(path, index);
      }
    });
    return map;
  }

  private resolveOrderIndex(orderIndex: Map<string, number>, path: string): number {
    return orderIndex.has(path) ? orderIndex.get(path)! : Number.MAX_SAFE_INTEGER / 2;
  }

  private compareByOrder(orderIndex: Map<string, number>, a: string, b: string): number {
    const diff = this.resolveOrderIndex(orderIndex, a) - this.resolveOrderIndex(orderIndex, b);
    if (diff !== 0) {
      return diff;
    }
    return a.localeCompare(b);
  }

  private resolveSourceStatus(descriptor: TagMatchDescriptor | null, excluded: boolean): NotebookSourceInfo['status'] {
    if (!descriptor) {
      return 'missing';
    }
    if (excluded) {
      return 'excluded';
    }
    return descriptor.metadataReady ? 'included' : 'pending-metadata';
  }

  private mergePreferences(
    baseline: NotebookSourcePreferences,
    incoming: Partial<NotebookSourcePreferences> | null,
  ): NotebookSourcePreferences {
    const excluded = new Set(baseline.excluded);
    const order: string[] = [...baseline.order];

    if (incoming?.excluded) {
      incoming.excluded.forEach((path) => excluded.add(path));
    }

    if (incoming?.order) {
      incoming.order.forEach((path) => {
        if (!order.includes(path)) {
          order.push(path);
        }
      });
    }

    const normalizedOrder = order.filter((path) => !excluded.has(path));

    return {
      excluded: Array.from(excluded).sort(),
      order: normalizedOrder,
    };
  }

  private ensureUniqueTag(tag: string): string {
    const existing = new Set(this.store.getNotebooks().map((notebook) => canonicalizeTag(notebook.tag)));
    let candidate = canonicalizeTag(tag);
    let suffix = 1;
    while (existing.has(candidate)) {
      suffix += 1;
      const stripped = stripTagSymbol(candidate);
      candidate = canonicalizeTag(`${stripped}-${suffix}`);
    }
    return candidate;
  }

  private createNotebookId(): string {
    return `nb_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }

  private async updateNotebook(
    id: string,
    updater: (notebook: NotebookDefinition) => NotebookDefinition,
  ): Promise<NotebookDefinition> {
    let updatedNotebook: NotebookDefinition | undefined;
    await this.store.mutateNotebooks((notebooks) => {
      return notebooks.map((notebook) => {
        if (notebook.id !== id) {
          return notebook;
        }
        const next = updater(notebook);
        updatedNotebook = next;
        return next;
      });
    });

    if (!updatedNotebook) {
      throw new Error(`Notebook with id ${id} not found.`);
    }
    return updatedNotebook;
  }
}
