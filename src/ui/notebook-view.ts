import { App, ItemView, Modal, Notice, TFile, type WorkspaceLeaf } from 'obsidian';
import type { PluginDataStore } from '../core/data-store';
import type { NotebookRepository } from '../notebooks/notebook-repository';
import type { NotebookDefinition, NotebookRunRecord, NotebookSourceInfo } from '../notebooks/types';
import type { AnalyticsTimeRange } from '../core/settings';
import type { RunAnalyticsSeries } from '../notebooks/analytics';
import { ConversationPanel } from './conversation-panel';
import type { NotebookEngine } from '../core/notebook-engine';
import type { NotebookExporter } from '../core/exporter';
import type { GenerationArtifact, GenerationProgressPayload, GenerationProgressState, PluginState } from '../core/state';
import { canonicalizeTag, stripTagSymbol } from '../utils/tags';
import { RegenerateNotebookModal } from './regenerate-notebook-modal';

export const NOTEBOOK_VIEW_TYPE = 'notebooklm-view';

interface NotebookViewDependencies {
  dataStore: PluginDataStore;
  repository: NotebookRepository;
  state: PluginState;
  engine: NotebookEngine;
  exporter: NotebookExporter;
}

export class NotebookWorkspaceView extends ItemView {
  private readonly dataStore: PluginDataStore;
  private readonly repository: NotebookRepository;
  private readonly state: PluginState;
  private readonly engine: NotebookEngine;
  private readonly exporter: NotebookExporter;
  private sidebarEl!: HTMLElement;
  private detailEl!: HTMLElement;
  private progressEl: HTMLElement | null = null;
  private activeNotebookId: string | null = null;
  private currentNotebook: NotebookDefinition | null = null;

  constructor(leaf: WorkspaceLeaf, deps: NotebookViewDependencies) {
    super(leaf);
    this.dataStore = deps.dataStore;
    this.repository = deps.repository;
    this.state = deps.state;
    this.engine = deps.engine;
    this.exporter = deps.exporter;
  }

  getViewType(): string {
    return NOTEBOOK_VIEW_TYPE;
  }

  getDisplayText(): string {
    return 'NotebookLM notebooks';
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.addClass('notebooklm-view');
    const layout = this.contentEl.createDiv('notebooklm-view__layout');
    this.sidebarEl = layout.createDiv('notebooklm-view__sidebar');
    this.detailEl = layout.createDiv('notebooklm-view__detail');

    this.registerEvent(this.dataStore.on('change', () => this.refresh()));
    this.registerEvent(this.state.on('active-notebook-changed', () => this.refresh()));
    this.registerEvent(
      this.state.on('generation-progress-changed', (payload: GenerationProgressPayload) => {
        if (payload.notebookId !== this.activeNotebookId) {
          return;
        }
        if (!this.currentNotebook) {
          return;
        }
        const notebook = this.repository.findById(payload.notebookId);
        if (notebook) {
          this.currentNotebook = notebook;
          this.renderProgress(notebook);
        }
      }),
    );

    this.refresh();
  }

  async onClose(): Promise<void> {
    this.sidebarEl.empty();
    this.detailEl.empty();
  }

  private refresh(): void {
    const notebooks = this.repository.list();
    const activeId = this.resolveActiveNotebookId(notebooks);
    const active = activeId ? this.repository.findById(activeId) ?? null : null;
    this.activeNotebookId = activeId;
    this.currentNotebook = active;
    this.renderSidebar(notebooks, activeId);
    this.renderDetail(active);
  }

  private renderSidebar(notebooks: NotebookDefinition[], activeId: string | null): void {
    this.sidebarEl.empty();
    this.sidebarEl.createEl('h3', { text: 'Notebooks' });

    if (notebooks.length === 0) {
      this.sidebarEl.createEl('p', { text: 'Create a notebook with the command palette to get started.' });
      return;
    }

    const list = this.sidebarEl.createEl('ul', { cls: 'notebooklm-view__notebook-list' });
    notebooks.forEach((notebook) => {
      const item = list.createEl('li', {
        cls: ['notebooklm-view__notebook-item', notebook.id === activeId ? 'is-active' : ''].join(' ').trim(),
      });
      const button = item.createEl('button', { text: notebook.name, cls: 'notebooklm-view__notebook-button' });
      button.addEventListener('click', () => this.state.setActiveNotebook(notebook.id));
      item.createEl('div', { text: notebook.tag, cls: 'notebooklm-view__notebook-tag' });
    });
  }

  private renderDetail(notebook: NotebookDefinition | null): void {
    this.detailEl.empty();
    if (!notebook) {
      this.detailEl.createEl('p', { text: 'Select a notebook to view summaries, sources, and conversations.' });
      return;
    }
    this.currentNotebook = notebook;

    const header = this.detailEl.createDiv('notebooklm-view__header');
    header.createEl('h2', { text: notebook.name });
    if (notebook.description) {
      header.createEl('p', { text: notebook.description, cls: 'notebooklm-view__description' });
    }

    const actions = header.createDiv('notebooklm-view__actions');
    const generateButton = actions.createEl('button', {
      text: notebook.analysis.overview ? 'Regenerate study materials' : 'Generate study materials',
      cls: 'mod-cta',
    });
    generateButton.addEventListener('click', async () => {
      generateButton.disabled = true;
      try {
        const updated = await this.engine.regenerateStudyMaterials(notebook.id);
        new Notice('Study materials updated.');
        this.state.setActiveNotebook(updated.id);
      } catch (error) {
        console.error(error);
        new Notice('Unable to generate study materials.');
      } finally {
        generateButton.disabled = false;
      }
    });

    const scopedButton = actions.createEl('button', { text: 'Regenerate selection…', cls: 'mod-secondary' });
    scopedButton.addEventListener('click', () => {
      const modal = new RegenerateNotebookModal(this.app, {
        notebook,
        engine: this.engine,
        getSettings: () => this.dataStore.getSettings(),
        onComplete: (updated) => this.state.setActiveNotebook(updated.id),
      });
      modal.open();
    });

    const exportMarkdown = actions.createEl('button', { text: 'Export Markdown', cls: 'mod-secondary' });
    exportMarkdown.addEventListener('click', () => this.performExport(notebook.id, 'markdown'));
    const exportJson = actions.createEl('button', { text: 'Export JSON', cls: 'mod-secondary' });
    exportJson.addEventListener('click', () => this.performExport(notebook.id, 'json'));

    this.progressEl = header.createDiv('notebooklm-view__progress');
    this.renderProgress(notebook);

    this.renderRunHistorySection(notebook);
    this.renderOverviewSection(notebook);
    this.renderSourcesSection(notebook);
    this.renderStudyAidsSection(notebook);
    this.renderConversationSection(notebook);
  }

  private renderProgress(notebook: NotebookDefinition): void {
    if (!this.progressEl) {
      return;
    }
    const progress = this.state.getGenerationProgress(notebook.id);
    const entries = (Object.entries(progress) as [GenerationArtifact, GenerationProgressState][]) // type narrowing
      .filter(([, state]) => state.status !== 'idle');

    this.progressEl.empty();
    this.progressEl.removeClass('is-hidden');

    this.progressEl.createEl('span', { text: 'Generation status', cls: 'notebooklm-view__progress-label' });

    if (entries.length === 0) {
      this.progressEl.createEl('p', {
        text: 'All notebook artefacts are up to date.',
        cls: 'notebooklm-view__progress-empty',
      });
    } else {
      const list = this.progressEl.createEl('ul', { cls: 'notebooklm-view__progress-list' });
      entries.forEach(([artifact, state]) => {
        const item = list.createEl('li');
        const badge = item.createSpan({
          cls: ['notebooklm-view__progress-badge', this.progressClass(state.status)].join(' ').trim(),
        });
        badge.createSpan({ text: this.formatArtifactLabel(artifact), cls: 'notebooklm-view__progress-name' });
        badge.createSpan({ text: this.formatStatusLabel(state.status) });
        if (state.status === 'error' && state.error) {
          item.createSpan({ text: state.error, cls: 'notebooklm-view__progress-error' });
        }
      });
    }

    const metrics = this.buildRunMetrics(notebook);
    if (metrics.totalRuns > 0) {
      const metricsRow = this.progressEl.createDiv('notebooklm-view__progress-metrics');
      metricsRow.createSpan({ text: `Runs: ${metrics.totalRuns}` });
      metricsRow.createSpan({ text: `Failures: ${metrics.failures}` });
      if (metrics.averageDurationMs !== null) {
        metricsRow.createSpan({ text: `Avg duration: ${this.formatDuration(metrics.averageDurationMs)}` });
      }
      if (metrics.lastCompletedAt) {
        metricsRow.createSpan({ text: `Last: ${this.formatTimestamp(metrics.lastCompletedAt)}` });
      }
    }
  }

  private progressClass(status: GenerationProgressState['status']): string {
    switch (status) {
      case 'running':
        return 'mod-running';
      case 'complete':
        return 'mod-complete';
      case 'error':
        return 'mod-error';
      default:
        return '';
    }
  }

  private formatStatusLabel(status: GenerationProgressState['status']): string {
    switch (status) {
      case 'running':
        return 'Running…';
      case 'complete':
        return 'Complete';
      case 'error':
        return 'Error';
      default:
        return 'Idle';
    }
  }

  private formatArtifactLabel(artifact: GenerationArtifact): string {
    switch (artifact) {
      case 'overview':
        return 'Overview';
      case 'questions':
        return 'Questions';
      case 'flashcards':
        return 'Flashcards';
      case 'studyGuide':
        return 'Study guide';
      case 'audio':
        return 'Audio';
      default:
        return artifact;
    }
  }

  private renderRunHistorySection(notebook: NotebookDefinition): void {
    const section = this.detailEl.createDiv('notebooklm-view__section notebooklm-view__section--history');
    section.createEl('h3', { text: 'Run history' });

    const history = notebook.history ?? [];
    if (history.length === 0) {
      section.createEl('p', { text: 'No generation or export runs recorded yet.' });
      return;
    }

    const list = section.createEl('ul', { cls: 'notebooklm-view__history-list' });
    history.slice(0, 12).forEach((run) => {
      const item = list.createEl('li', {
        cls: ['notebooklm-view__history-item', `notebooklm-view__history-item--${run.status}`].join(' '),
      });
      const header = item.createDiv('notebooklm-view__history-header');
      header.createSpan({ text: this.describeRunType(run), cls: 'notebooklm-view__history-type' });
      header.createSpan({ text: this.formatTimestamp(run.startedAt), cls: 'notebooklm-view__history-start' });

      if (run.status === 'running') {
        header.createSpan({ text: 'In progress…', cls: 'notebooklm-view__history-status' });
      } else if (run.durationMs !== null) {
        header.createSpan({ text: this.formatDuration(run.durationMs), cls: 'notebooklm-view__history-duration' });
      }

      const details = item.createDiv('notebooklm-view__history-details');
      const artifactSummary = this.describeRunArtifacts(run);
      if (artifactSummary) {
        details.createSpan({ text: artifactSummary, cls: 'notebooklm-view__history-artifacts' });
      }
      if (run.targetPath) {
        details.createSpan({ text: run.targetPath, cls: 'notebooklm-view__history-target' });
      }
      if (run.error) {
        details.createSpan({ text: run.error, cls: 'notebooklm-view__history-error' });
      }
    });

    if (history.length > 12) {
      section.createEl('p', { text: 'Showing the 12 most recent runs.' });
    }

    this.renderRunAnalytics(section, notebook);
  }

  private renderRunAnalytics(section: HTMLElement, notebook: NotebookDefinition): void {
    const settings = this.dataStore.getSettings();
    const timeRange = this.normalizeAnalyticsTimeRange(settings.analyticsTimeRange);
    const notebookFilter = this.normalizeAnalyticsNotebookFilter(settings.analyticsNotebookFilter);
    const allNotebooks = this.repository.list();
    const focusNotebookId = this.resolveAnalyticsFocusNotebook(notebookFilter, notebook);
    const analytics = this.repository.getRunAnalytics({
      timeRange,
      focusNotebookId,
    });

    const container = section.createDiv('notebooklm-view__analytics');
    const controls = container.createDiv('notebooklm-view__analytics-controls');

    const rangeSelect = controls.createEl('select', { cls: 'notebooklm-view__analytics-select' });
    const rangeOptions: { value: AnalyticsTimeRange; label: string }[] = [
      { value: '7d', label: 'Last 7 days' },
      { value: '30d', label: 'Last 30 days' },
      { value: '90d', label: 'Last 90 days' },
      { value: 'all', label: 'All time' },
    ];
    rangeOptions.forEach((option) => {
      const opt = rangeSelect.createEl('option');
      opt.value = option.value;
      opt.text = option.label;
    });
    rangeSelect.value = timeRange;
    rangeSelect.addEventListener('change', () => {
      const value = rangeSelect.value as AnalyticsTimeRange;
      const normalized = this.normalizeAnalyticsTimeRange(value);
      if (normalized !== timeRange) {
        void this.persistAnalyticsTimeRange(normalized);
      }
    });

    const notebookSelect = controls.createEl('select', { cls: 'notebooklm-view__analytics-select' });
    const notebookOptions: Array<{ value: string; label: string }> = [
      { value: 'active', label: notebook ? `Active notebook (${notebook.name})` : 'Active notebook' },
      { value: 'all', label: 'All notebooks' },
    ];
    allNotebooks.forEach((entry) => {
      notebookOptions.push({ value: entry.id, label: entry.name });
    });
    const optionValues = new Set(notebookOptions.map((option) => option.value));
    if (notebookFilter && !optionValues.has(notebookFilter)) {
      notebookOptions.push({ value: notebookFilter, label: 'Former notebook (missing)' });
    }
    notebookOptions.forEach((option) => {
      const opt = notebookSelect.createEl('option');
      opt.value = option.value;
      opt.text = option.label;
    });
    notebookSelect.value = optionValues.has(notebookFilter) ? notebookFilter : 'active';
    notebookSelect.addEventListener('change', () => {
      const value = notebookSelect.value;
      const normalized = this.normalizeAnalyticsNotebookFilter(value);
      if (normalized !== notebookFilter) {
        void this.persistAnalyticsNotebookFilter(normalized);
      }
    });

    const summary = container.createDiv('notebooklm-view__analytics-summary');
    if (analytics.totalRuns === 0) {
      summary.createSpan({
        text: `${this.describeTimeRange(timeRange)} • No runs recorded in this range.`,
      });
      container.createEl('p', {
        text: 'Run the notebook regeneration or export commands to populate analytics.',
        cls: 'notebooklm-view__analytics-empty',
      });
      return;
    }

    const summaryParts: string[] = [
      this.describeTimeRange(timeRange),
      this.formatRunCount(analytics.totalRuns),
    ];
    if (analytics.failedRuns > 0) {
      summaryParts.push(this.formatFailureCount(analytics.failedRuns));
    }
    if (analytics.averageDurationMs !== null) {
      summaryParts.push(`Avg ${this.formatDuration(analytics.averageDurationMs)}`);
    }
    summary.createSpan({ text: summaryParts.join(' • ') });

    this.renderAnalyticsChart(container, 'Average duration by artifact', analytics.perArtifact);
    this.renderAnalyticsChart(container, 'Average duration by notebook', analytics.perNotebook);

    if (analytics.worstNotebooks.length > 0) {
      const health = container.createDiv('notebooklm-view__analytics-health');
      health.createEl('h4', { text: 'Notebooks needing attention' });
      const list = health.createEl('ul', { cls: 'notebooklm-view__analytics-health-list' });
      analytics.worstNotebooks.forEach((entry) => {
        const item = list.createEl('li', { cls: 'notebooklm-view__analytics-health-item' });
        item.createSpan({ text: entry.label, cls: 'notebooklm-view__analytics-health-name' });
        const details: string[] = [this.formatFailureCount(entry.failedRuns)];
        details.push(this.formatRunCount(entry.totalRuns));
        details.push(`${this.formatSuccessRate(entry.successRate)} success`);
        item.createSpan({
          text: details.join(' • '),
          cls: 'notebooklm-view__analytics-health-metrics',
        });
      });
    }
  }

  private renderAnalyticsChart(container: HTMLElement, title: string, series: RunAnalyticsSeries[]): void {
    const block = container.createDiv('notebooklm-view__analytics-chart');
    block.createEl('h4', { text: title });
    if (series.length === 0) {
      block.createEl('p', {
        text: 'No activity recorded for this view.',
        cls: 'notebooklm-view__analytics-empty',
      });
      return;
    }

    const hasDuration = series.some((entry) => entry.averageDurationMs !== null);
    const mode: 'duration' | 'runs' = hasDuration ? 'duration' : 'runs';
    const metricMax = Math.max(
      ...series.map((entry) => {
        if (mode === 'duration') {
          return entry.averageDurationMs ?? 0;
        }
        return entry.totalRuns;
      }),
    );
    const resolvedMax = metricMax > 0 ? metricMax : 1;

    const grid = block.createDiv('notebooklm-view__analytics-chart-grid');
    series.forEach((entry) => {
      const row = grid.createDiv('notebooklm-view__analytics-row');
      if (entry.highlight) {
        row.addClass('mod-highlight');
      }
      if (entry.failedRuns > 0 && entry.successRate < 0.6) {
        row.addClass('mod-warning');
      }

      const label = row.createDiv('notebooklm-view__analytics-row-label');
      label.setText(entry.label);

      const bar = row.createDiv('notebooklm-view__analytics-bar');
      const fill = bar.createDiv('notebooklm-view__analytics-bar-fill');
      if (entry.highlight) {
        fill.addClass('mod-highlight');
      }
      const metricValue = mode === 'duration' ? entry.averageDurationMs ?? 0 : entry.totalRuns;
      const rawWidth = Math.round((metricValue / resolvedMax) * 100);
      const width = metricValue > 0 ? Math.max(4, rawWidth) : 0;
      fill.style.width = `${width}%`;

      const metrics = row.createDiv('notebooklm-view__analytics-metrics');
      const parts: string[] = [];
      if (mode === 'duration') {
        parts.push(entry.averageDurationMs !== null ? `avg ${this.formatDuration(entry.averageDurationMs)}` : 'avg —');
      }
      parts.push(this.formatRunCount(entry.totalRuns));
      parts.push(`${this.formatSuccessRate(entry.successRate)} success`);
      if (entry.failedRuns > 0) {
        parts.push(this.formatFailureCount(entry.failedRuns));
      }
      metrics.setText(parts.join(' • '));
    });
  }

  private normalizeAnalyticsTimeRange(value: AnalyticsTimeRange | string | undefined): AnalyticsTimeRange {
    if (value === '7d' || value === '30d' || value === '90d' || value === 'all') {
      return value;
    }
    return '30d';
  }

  private normalizeAnalyticsNotebookFilter(value: string | undefined): string {
    if (!value) {
      return 'active';
    }
    return value;
  }

  private resolveAnalyticsFocusNotebook(filter: string, notebook: NotebookDefinition): string | null {
    if (filter === 'all') {
      return null;
    }
    if (filter === 'active') {
      return notebook.id;
    }
    return filter;
  }

  private async persistAnalyticsTimeRange(range: AnalyticsTimeRange): Promise<void> {
    await this.dataStore.updateSettings((settings) => ({
      ...settings,
      analyticsTimeRange: range,
    }));
  }

  private async persistAnalyticsNotebookFilter(filter: string): Promise<void> {
    await this.dataStore.updateSettings((settings) => ({
      ...settings,
      analyticsNotebookFilter: filter,
    }));
  }

  private describeTimeRange(range: AnalyticsTimeRange): string {
    switch (range) {
      case '7d':
        return 'Last 7 days';
      case '30d':
        return 'Last 30 days';
      case '90d':
        return 'Last 90 days';
      case 'all':
      default:
        return 'All time';
    }
  }

  private formatRunCount(count: number): string {
    return count === 1 ? '1 run' : `${count} runs`;
  }

  private formatFailureCount(count: number): string {
    return count === 1 ? '1 failure' : `${count} failures`;
  }

  private formatSuccessRate(rate: number): string {
    const clamped = Math.max(0, Math.min(1, rate));
    return `${Math.round(clamped * 100)}%`;
  }

  private buildRunMetrics(notebook: NotebookDefinition): {
    totalRuns: number;
    failures: number;
    averageDurationMs: number | null;
    lastCompletedAt: string | null;
  } {
    const history = notebook.history ?? [];
    if (history.length === 0) {
      return { totalRuns: 0, failures: 0, averageDurationMs: null, lastCompletedAt: null };
    }
    const failures = history.filter((run) => run.status === 'failed').length;
    const completedDurations = history.filter((run) => run.status !== 'running' && run.durationMs !== null);
    const averageDurationMs =
      completedDurations.length > 0
        ? completedDurations.reduce((total, run) => total + (run.durationMs ?? 0), 0) / completedDurations.length
        : null;
    const lastCompleted = history.find((run) => run.completedAt);

    return {
      totalRuns: history.length,
      failures,
      averageDurationMs,
      lastCompletedAt: lastCompleted?.completedAt ?? null,
    };
  }

  private formatDuration(durationMs: number): string {
    if (!Number.isFinite(durationMs)) {
      return `${durationMs}`;
    }
    const totalSeconds = Math.max(0, Math.round(durationMs / 100) / 10);
    if (totalSeconds < 1) {
      return `${Math.max(1, Math.round(durationMs))}ms`;
    }
    const seconds = Math.round(durationMs / 1000);
    if (seconds < 60) {
      return `${seconds}s`;
    }
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;
    if (minutes < 60) {
      return `${minutes}m ${remainingSeconds}s`;
    }
    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    return `${hours}h ${remainingMinutes}m`;
  }

  private formatTimestamp(value: string | null | undefined): string {
    if (!value) {
      return 'Unknown';
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return value;
    }
    return date.toLocaleString();
  }

  private describeRunType(run: NotebookRunRecord): string {
    if (run.type === 'export') {
      if (run.format === 'json') {
        return 'Export (JSON)';
      }
      if (run.format === 'markdown') {
        return 'Export (Markdown)';
      }
      return 'Export';
    }
    return 'Generation';
  }

  private describeRunArtifacts(run: NotebookRunRecord): string | null {
    if (run.type === 'export') {
      return null;
    }
    const artifacts = Array.isArray(run.artifacts) ? run.artifacts : [];
    if (artifacts.length === 0) {
      return 'Artifacts: (full refresh)';
    }
    const labels = artifacts.map((artifact) => this.formatArtifactLabel(artifact as GenerationArtifact));
    return `Artifacts: ${labels.join(', ')}`;
  }

  private renderOverviewSection(notebook: NotebookDefinition): void {
    const section = this.detailEl.createDiv('notebooklm-view__section');
    section.createEl('h3', { text: 'Overview' });
    if (!notebook.analysis.overview) {
      section.createEl('p', { text: 'Generate study materials to see an overview of this notebook.' });
      return;
    }
    const pre = section.createEl('pre', { cls: 'notebooklm-view__overview' });
    pre.createEl('code', { text: notebook.analysis.overview.summary });
    if (notebook.analysis.overview.citations.length > 0) {
      const list = section.createEl('ul', { cls: 'notebooklm-view__citations' });
      notebook.analysis.overview.citations.forEach((citation) => {
        list.createEl('li', {
          text: citation.heading ? `${citation.heading} — ${citation.filePath}` : citation.filePath,
        });
      });
    }

    if (notebook.analysis.audioOverview) {
      this.renderAudioOverview(section, notebook);
    }
  }

  private renderSourcesSection(notebook: NotebookDefinition): void {
    const section = this.detailEl.createDiv('notebooklm-view__section');
    section.createEl('h3', { text: 'Sources' });
    let sources: NotebookSourceInfo[] = [];
    try {
      sources = this.repository.describeSources(notebook.id);
    } catch (error) {
      console.error(error);
      section.createEl('p', { text: 'Unable to load sources for this notebook.' });
      return;
    }

    if (sources.length === 0) {
      section.createEl('p', { text: 'No tagged files yet. Add the notebook tag to notes to include them here.' });
      return;
    }

    const summary = section.createDiv('notebooklm-view__source-summary');
    const included = sources.filter((source) => source.status === 'included' || source.status === 'pending-metadata').length;
    const excluded = sources.filter((source) => source.status === 'excluded').length;
    const missing = sources.filter((source) => source.status === 'missing').length;
    summary.createSpan({ text: `Included: ${included}` });
    summary.createSpan({ text: `Excluded: ${excluded}` });
    summary.createSpan({ text: `Missing: ${missing}` });

    const list = section.createEl('ul', { cls: 'notebooklm-view__sources' });
    const reorderable = sources.filter((source) => source.status === 'included' || source.status === 'pending-metadata');
    const indexByPath = new Map<string, number>();
    reorderable.forEach((source, index) => indexByPath.set(source.path, index));

    sources.forEach((source) => {
      const item = list.createEl('li', {
        cls: ['notebooklm-view__source-item', `notebooklm-view__source-item--${source.status}`].join(' '),
      });
      const header = item.createDiv('notebooklm-view__source-header');
      header.createEl('strong', { text: source.file ? source.file.basename : this.resolveSourceLabel(source.path) });
      header.createEl('code', { text: source.path, cls: 'notebooklm-view__source-path' });
      if (source.status !== 'included') {
        header.createSpan({ text: this.describeSourceStatus(source.status), cls: 'notebooklm-view__source-status' });
      }

      if (source.excerpt) {
        item.createEl('p', { text: source.excerpt, cls: 'notebooklm-view__source-excerpt' });
      }

      const actions = item.createDiv('notebooklm-view__source-actions');
      if (source.file) {
        const open = actions.createEl('button', { text: 'Open', cls: 'mod-secondary' });
        open.addEventListener('click', async () => {
          await this.app.workspace.getLeaf(true).openFile(source.file!);
        });
      }

      if (source.status === 'included' || source.status === 'pending-metadata') {
        const index = indexByPath.get(source.path) ?? -1;
        const up = actions.createEl('button', { text: 'Move up', cls: 'mod-secondary' });
        up.disabled = index <= 0;
        up.addEventListener('click', () => this.reorderSource(notebook, source.path, 'up'));
        const down = actions.createEl('button', { text: 'Move down', cls: 'mod-secondary' });
        down.disabled = index === -1 || index >= reorderable.length - 1;
        down.addEventListener('click', () => this.reorderSource(notebook, source.path, 'down'));

        const exclude = actions.createEl('button', { text: 'Exclude', cls: 'mod-warning' });
        exclude.addEventListener('click', () => this.toggleSourceExclusion(notebook, source, true));
      } else if (source.status === 'excluded') {
        const include = actions.createEl('button', { text: 'Include', cls: 'mod-cta' });
        include.addEventListener('click', () => this.toggleSourceExclusion(notebook, source, false));
      } else if (source.status === 'missing') {
        const forget = actions.createEl('button', { text: 'Forget entry', cls: 'mod-warning' });
        forget.addEventListener('click', () => this.forgetSourcePreference(notebook, source.path));
      }

      if (source.file) {
        const removeTag = actions.createEl('button', { text: 'Remove tag', cls: 'mod-warning' });
        removeTag.addEventListener('click', () => this.removeNotebookTag(notebook, source.file!));
      }
    });
  }

  private renderStudyAidsSection(notebook: NotebookDefinition): void {
    const section = this.detailEl.createDiv('notebooklm-view__section');
    section.createEl('h3', { text: 'Study aids' });

    if (notebook.analysis.questions.length === 0 && notebook.analysis.flashcards.length === 0) {
      section.createEl('p', { text: 'Run the study material generator to build questions and flashcards.' });
      return;
    }

    if (notebook.analysis.questions.length > 0) {
      const questionList = section.createEl('ol', { cls: 'notebooklm-view__questions' });
      notebook.analysis.questions.forEach((question) => {
        const item = questionList.createEl('li');
        item.createEl('strong', { text: question.prompt });
        item.createEl('p', { text: question.answer });
      });
    }

    if (notebook.analysis.flashcards.length > 0) {
      const flashcardList = section.createEl('ul', { cls: 'notebooklm-view__flashcards' });
      notebook.analysis.flashcards.forEach((card) => {
        const item = flashcardList.createEl('li');
        item.createEl('div', { text: `Q: ${card.front}`, cls: 'notebooklm-view__flashcard-front' });
        item.createEl('div', { text: `A: ${card.back}`, cls: 'notebooklm-view__flashcard-back' });
      });
    }

    if (notebook.analysis.studyGuide) {
      const guide = section.createDiv('notebooklm-view__study-guide');
      guide.createEl('h4', { text: 'Study guide' });
      notebook.analysis.studyGuide.sections.forEach((sectionInfo) => {
        const segment = guide.createDiv('notebooklm-view__study-guide-section');
        segment.createEl('h5', { text: sectionInfo.title });
        const bullets = segment.createEl('ul');
        sectionInfo.bulletPoints.forEach((point) => bullets.createEl('li', { text: point }));
      });
    }
  }

  private renderConversationSection(notebook: NotebookDefinition): void {
    const section = this.detailEl.createDiv('notebooklm-view__section notebooklm-view__section--conversation');
    section.createEl('h3', { text: 'Conversation' });
    const panel = new ConversationPanel({
      container: section,
      engine: this.engine,
      getNotebookId: () => this.state.getActiveNotebookId(),
      onUpdate: (updated) => this.state.setActiveNotebook(updated.id),
    });
    panel.render(notebook);
  }

  private resolveSourceLabel(path: string): string {
    const parts = path.split('/');
    return parts[parts.length - 1] ?? path;
  }

  private describeSourceStatus(status: NotebookSourceInfo['status']): string {
    switch (status) {
      case 'excluded':
        return 'Excluded';
      case 'missing':
        return 'Missing';
      case 'pending-metadata':
        return 'Pending metadata';
      default:
        return 'Included';
    }
  }

  private async reorderSource(notebook: NotebookDefinition, path: string, direction: 'up' | 'down'): Promise<void> {
    try {
      const sources = this.repository
        .describeSources(notebook.id)
        .filter((source) => source.status === 'included' || source.status === 'pending-metadata');
      const index = sources.findIndex((source) => source.path === path);
      if (index === -1) {
        return;
      }
      const swapIndex = direction === 'up' ? index - 1 : index + 1;
      if (swapIndex < 0 || swapIndex >= sources.length) {
        return;
      }
      const ordered = [...sources];
      const [moved] = ordered.splice(index, 1);
      ordered.splice(swapIndex, 0, moved);
      await this.repository.setSourceOrder(notebook.id, ordered.map((entry) => entry.path));
      this.state.setActiveNotebook(notebook.id);
    } catch (error) {
      console.error(error);
      new Notice('Unable to reorder sources.');
    }
  }

  private async toggleSourceExclusion(
    notebook: NotebookDefinition,
    source: NotebookSourceInfo,
    exclude: boolean,
  ): Promise<void> {
    try {
      await this.repository.setSourceExcluded(notebook.id, source.path, exclude);
      this.state.setActiveNotebook(notebook.id);
    } catch (error) {
      console.error(error);
      new Notice('Unable to update source inclusion.');
    }
  }

  private async forgetSourcePreference(notebook: NotebookDefinition, path: string): Promise<void> {
    try {
      await this.repository.forgetSourcePreference(notebook.id, path);
      this.state.setActiveNotebook(notebook.id);
    } catch (error) {
      console.error(error);
      new Notice('Unable to forget missing source.');
    }
  }

  private async removeNotebookTag(notebook: NotebookDefinition, file: TFile): Promise<void> {
    try {
      const confirmed = await this.confirmTagRemoval(notebook, file);
      if (!confirmed) {
        return;
      }
      const canonical = canonicalizeTag(notebook.tag);
      const bare = stripTagSymbol(canonical);
      await this.app.fileManager.processFrontMatter(file, (frontmatter) => {
        const tags = frontmatter.tags ?? frontmatter.tag;
        if (Array.isArray(tags)) {
          const filtered = tags.filter((entry: unknown) => {
            if (typeof entry !== 'string') {
              return true;
            }
            return canonicalizeTag(entry) !== canonical;
          });
          frontmatter.tags = filtered;
        } else if (typeof tags === 'string') {
          const filtered = tags
            .split(/[,\s]+/)
            .filter((entry) => canonicalizeTag(entry) !== canonical);
          frontmatter.tags = filtered;
        }
      });

      const original = await this.app.vault.read(file);
      const pattern = new RegExp(`(^|\s)#${this.escapeRegExp(bare)}\b`, 'g');
      const updated = original.replace(pattern, (match, prefix) => prefix);
      if (updated !== original) {
        await this.app.vault.modify(file, updated);
      }
      new Notice(`Removed ${canonical} from ${file.name}.`);
      this.state.setActiveNotebook(notebook.id);
    } catch (error) {
      console.error(error);
      new Notice('Unable to remove notebook tag from this file.');
    }
  }

  private async confirmTagRemoval(notebook: NotebookDefinition, file: TFile): Promise<boolean> {
    const settings = this.dataStore.getSettings();
    if (!settings.confirmTagRemoval) {
      return true;
    }

    return new Promise<boolean>((resolve) => {
      const modal = new ConfirmActionModal(this.app, {
        title: 'Remove notebook tag',
        message: `Remove ${notebook.tag} from ${file.name}?`,
        detail: 'The note will immediately leave this notebook once the tag is removed.',
        confirmLabel: 'Remove tag',
        confirmClass: 'mod-warning',
        onResult: resolve,
      });
      modal.open();
    });
  }

  private escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  private resolveActiveNotebookId(notebooks: NotebookDefinition[]): string | null {
    const activeId = this.state.getActiveNotebookId();
    if (activeId) {
      return activeId;
    }
    if (notebooks.length > 0) {
      const first = notebooks[0].id;
      this.state.setActiveNotebook(first);
      return first;
    }
    return null;
  }

  private async performExport(id: string, format: 'markdown' | 'json'): Promise<void> {
    try {
      const result = await this.exporter.export(id, format);
      new Notice(`Exported to ${result.path}`);
    } catch (error) {
      console.error(error);
      new Notice('Failed to export notebook.');
    }
  }

  private renderAudioOverview(container: HTMLElement, notebook: NotebookDefinition): void {
    const audio = notebook.analysis.audioOverview;
    if (!audio) {
      return;
    }

    const wrapper = container.createDiv('notebooklm-view__audio-overview');
    const audioEl = wrapper.createEl('audio', { cls: 'notebooklm-view__audio-player' }) as HTMLAudioElement;
    audioEl.controls = true;
    audioEl.src = this.app.vault.adapter.getResourcePath(audio.filePath);
    audioEl.setAttr('preload', 'metadata');

    const meta = wrapper.createDiv('notebooklm-view__audio-meta');
    const descriptionParts: string[] = ['Audio overview'];
    if (audio.voice) {
      descriptionParts.push(`voice: ${audio.voice}`);
    }
    descriptionParts.push(audio.format.toUpperCase());
    if (typeof audio.durationSeconds === 'number' && !Number.isNaN(audio.durationSeconds)) {
      const minutes = Math.floor(audio.durationSeconds / 60);
      const seconds = Math.round(audio.durationSeconds % 60)
        .toString()
        .padStart(2, '0');
      descriptionParts.push(`${minutes}:${seconds}`);
    }
    meta.createSpan({ text: descriptionParts.join(' · ') });

    const openButton = meta.createEl('button', {
      text: 'Open audio file',
      cls: 'mod-secondary notebooklm-view__audio-open',
    });
    openButton.addEventListener('click', async () => {
      const file = this.app.vault.getAbstractFileByPath(audio.filePath);
      if (file instanceof TFile) {
        await this.app.workspace.getLeaf(true).openFile(file);
      } else {
        new Notice('Audio file could not be found.');
      }
    });
  }
}

interface ConfirmActionOptions {
  title: string;
  message: string;
  detail?: string;
  confirmLabel: string;
  confirmClass?: string;
  cancelLabel?: string;
  onResult: (result: boolean) => void;
}

class ConfirmActionModal extends Modal {
  private readonly options: ConfirmActionOptions;
  private resolved = false;

  constructor(app: App, options: ConfirmActionOptions) {
    super(app);
    this.options = options;
  }

  onOpen(): void {
    this.modalEl.addClass('notebooklm-confirm-modal');
    this.titleEl.setText(this.options.title);
    this.contentEl.createEl('p', { text: this.options.message });
    if (this.options.detail) {
      this.contentEl.createEl('p', { text: this.options.detail, cls: 'notebooklm-confirm-modal__detail' });
    }

    const footer = this.contentEl.createDiv('notebooklm-confirm-modal__footer');
    const cancel = footer.createEl('button', { text: this.options.cancelLabel ?? 'Cancel' });
    cancel.addEventListener('click', () => this.resolve(false));

    const confirm = footer.createEl('button', {
      text: this.options.confirmLabel,
      cls: this.options.confirmClass ?? 'mod-cta',
    });
    confirm.addEventListener('click', () => this.resolve(true));
  }

  onClose(): void {
    if (!this.resolved) {
      this.options.onResult(false);
    }
    this.resolved = true;
    this.contentEl.empty();
  }

  private resolve(result: boolean): void {
    if (this.resolved) {
      return;
    }
    this.resolved = true;
    this.options.onResult(result);
    this.close();
  }
}
