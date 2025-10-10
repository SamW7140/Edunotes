import { Notice, Plugin, TAbstractFile, TFile } from 'obsidian';
import { PluginDataStore } from './data-store';
import { PluginState, type GenerationArtifact, type GenerationProgressState } from './state';
import { TagIndexer } from '../indexing/tag-indexer';
import { NotebookRepository } from '../notebooks/notebook-repository';
import type { NotebookDefinition } from '../notebooks/types';
import { CreateNotebookModal } from '../ui/create-notebook-modal';
import { NotebookWorkspaceView, NOTEBOOK_VIEW_TYPE } from '../ui/notebook-view';
import { NotebookEngine, type StudyMaterialScope } from './notebook-engine';
import { NotebookExporter } from './exporter';
import { canonicalizeTag } from '../utils/tags';
import { NotebookLMSettingsTab } from '../ui/settings-tab';
import { NotebookImporter } from './importer';
import { ImportNotebookModal } from '../ui/import-notebook-modal';
import { RegenerateNotebookModal } from '../ui/regenerate-notebook-modal';

export class NotebookLMPlugin extends Plugin {
  private dataStore!: PluginDataStore;
  private tagIndexer!: TagIndexer;
  private notebookRepository!: NotebookRepository;
  private engine!: NotebookEngine;
  private exporter!: NotebookExporter;
  private importer!: NotebookImporter;
  readonly state = new PluginState();
  private readonly fileTagCache = new Map<string, string[]>();
  private readonly refreshInFlight = new Map<string, Promise<void>>();
  private statusBar: HTMLElement | null = null;

  get notebooks(): NotebookRepository {
    return this.notebookRepository;
  }

  async onload(): Promise<void> {
    this.dataStore = new PluginDataStore(this);
    await this.dataStore.load();

    this.tagIndexer = new TagIndexer(this.app);
    this.notebookRepository = new NotebookRepository(this.dataStore, this.tagIndexer);
    this.engine = new NotebookEngine({
      app: this.app,
      repository: this.notebookRepository,
      getSettings: () => this.dataStore.getSettings(),
      state: this.state,
    });
    this.exporter = new NotebookExporter(this.app, this.notebookRepository);
    this.importer = new NotebookImporter(this.app, this.notebookRepository);

    this.statusBar = this.addStatusBarItem();
    this.statusBar.classList.add('notebooklm-statusbar');
    this.statusBar.textContent = 'NotebookLM: Idle';
    this.statusBar.setAttribute('title', 'Open Notebook workspace');
    this.statusBar.tabIndex = 0;
    this.statusBar.addEventListener('click', () => {
      void this.activateView();
    });
    this.statusBar.addEventListener('keydown', (event: KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        void this.activateView();
      }
    });

    this.addSettingTab(new NotebookLMSettingsTab(this.app, this, this.dataStore));

    this.registerView(NOTEBOOK_VIEW_TYPE, (leaf) =>
      new NotebookWorkspaceView(leaf, {
        dataStore: this.dataStore,
        repository: this.notebookRepository,
        state: this.state,
        engine: this.engine,
        exporter: this.exporter,
      }),
    );

    this.registerEvent(
      this.state.on('active-notebook-changed', async ({ id }) => {
        const settings = this.dataStore.getSettings();
        if (settings.rememberLastNotebook) {
          await this.dataStore.setLastActiveNotebook(id);
        }
        if (id) {
          void this.engine.ensureStudyMaterials(id).catch((error) => {
            console.warn('Failed to ensure study materials', error);
          });
        }
        this.updateStatusBar();
      }),
    );

    this.registerEvent(
      (this.app.workspace as any).on('notebooklm:regenerate-request', async (raw: unknown) => {
        const payload = (raw ?? {}) as { notebookId?: string; scope?: StudyMaterialScope };
        if (!payload.notebookId) {
          console.warn('NotebookLM automation request missing notebookId.');
          return;
        }
        try {
          const notebook = payload.scope
            ? await this.engine.regenerateStudyMaterialsScoped(payload.notebookId, payload.scope)
            : await this.engine.regenerateStudyMaterials(payload.notebookId);
          this.state.setActiveNotebook(notebook.id);
        } catch (error) {
          console.error('Failed to handle automation regeneration request', error);
        }
      }),
    );

    this.registerEvent(this.state.on('generation-progress-changed', () => this.updateStatusBar()));
    this.registerEvent(this.dataStore.on('change', () => this.updateStatusBar()));

    const lastActive = this.dataStore.getSettings().lastActiveNotebookId ?? null;
    this.state.setActiveNotebook(lastActive);

    this.registerCommands();
    this.registerVaultListeners();
    this.initializeFileTagCache();
    this.updateStatusBar();

    this.app.workspace.onLayoutReady(() => {
      if (this.notebookRepository.list().length > 0) {
        void this.activateView();
      }
    });
  }

  onunload(): void {
    this.app.workspace.getLeavesOfType(NOTEBOOK_VIEW_TYPE).forEach((leaf) => leaf.detach());
  }

  private updateStatusBar(): void {
    if (!this.statusBar) {
      return;
    }
    const statusBar = this.statusBar;
    const notebooks = this.notebookRepository.list();
    if (notebooks.length === 0) {
      statusBar.textContent = 'NotebookLM: No notebooks';
      statusBar.setAttribute('title', 'Create a notebook to begin.');
      statusBar.classList.remove('mod-running');
      statusBar.classList.remove('mod-error');
      return;
    }

    const running: { notebook: NotebookDefinition; artifacts: GenerationArtifact[] }[] = [];
    const errors: { notebook: NotebookDefinition; artifacts: { artifact: GenerationArtifact; message: string }[] }[] = [];

    notebooks.forEach((notebook) => {
      const progress = this.state.getGenerationProgress(notebook.id);
      const artifactEntries = Object.entries(progress) as [GenerationArtifact, GenerationProgressState][];
      const runningArtifacts = artifactEntries
        .filter(([, state]) => state.status === 'running')
        .map(([artifact]) => artifact);
      if (runningArtifacts.length > 0) {
        running.push({ notebook, artifacts: runningArtifacts });
      }
      const errorArtifacts = artifactEntries
        .filter(([, state]) => state.status === 'error')
        .map(([artifact, state]) => ({ artifact, message: state.error ?? '' }));
      if (errorArtifacts.length > 0) {
        errors.push({ notebook, artifacts: errorArtifacts });
      }
    });

    statusBar.classList.remove('mod-running');
    statusBar.classList.remove('mod-error');

    if (running.length > 0) {
      statusBar.textContent = `NotebookLM: Generating (${running.length})`;
      const tooltip = running
        .map((entry) => `${entry.notebook.name}: ${entry.artifacts.map((artifact) => this.describeArtifactForStatus(artifact)).join(', ')}`)
        .join('\n');
      statusBar.setAttribute('title', tooltip || 'NotebookLM generation in progress');
      statusBar.classList.add('mod-running');
      return;
    }

    if (errors.length > 0) {
      statusBar.textContent = 'NotebookLM: Attention needed';
      const tooltip = errors
        .map((entry) =>
          `${entry.notebook.name}: ${entry.artifacts
            .map(({ artifact, message }) => `${this.describeArtifactForStatus(artifact)}${message ? ` – ${message}` : ''}`)
            .join(', ')}`,
        )
        .join('\n');
      statusBar.setAttribute('title', tooltip || 'NotebookLM errors detected');
      statusBar.classList.add('mod-error');
      return;
    }

    const activeId = this.state.getActiveNotebookId();
    const activeNotebook = activeId ? notebooks.find((notebook) => notebook.id === activeId) : notebooks[0];
    const lastRun = activeNotebook?.history?.[0];
    if (lastRun) {
      const label = lastRun.type === 'export'
        ? lastRun.format === 'json'
          ? 'Export (JSON)'
          : lastRun.format === 'markdown'
            ? 'Export (Markdown)'
            : 'Export'
        : 'Generation';
      const statusLabel = lastRun.status === 'failed' ? 'failed' : 'completed';
      const timeLabel = this.formatStatusBarTime(lastRun.completedAt ?? lastRun.startedAt);
      statusBar.textContent = `NotebookLM: ${label} ${statusLabel} (${timeLabel})`;
      statusBar.setAttribute(
        'title',
        `${activeNotebook?.name ?? 'Notebook'} – ${label} ${statusLabel} at ${this.formatStatusBarTimeDetailed(
          lastRun.completedAt ?? lastRun.startedAt,
        )}`,
      );
      return;
    }

    statusBar.textContent = 'NotebookLM: Idle';
    statusBar.setAttribute('title', 'NotebookLM is idle');
  }

  private describeArtifactForStatus(artifact: GenerationArtifact): string {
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

  private formatStatusBarTime(value: string | null | undefined): string {
    if (!value) {
      return 'unknown';
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return 'unknown';
    }
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  private formatStatusBarTimeDetailed(value: string | null | undefined): string {
    if (!value) {
      return 'unknown';
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return 'unknown';
    }
    return date.toLocaleString();
  }

  private registerCommands(): void {
    this.addCommand({
      id: 'notebooklm-create-notebook',
      name: 'Create notebook from tag',
      callback: () => {
        const modal = new CreateNotebookModal(this.app, {
          repository: this.notebookRepository,
          onCreated: (notebook) => this.state.setActiveNotebook(notebook.id),
        });
        modal.open();
      },
    });

    this.addCommand({
      id: 'notebooklm-preview-active-membership',
      name: 'Preview active notebook membership',
      callback: () => {
        const active = this.state.getActiveNotebookId();
        if (!active) {
          new Notice('Select an active notebook to preview membership.');
          return;
        }
        try {
          const preview = this.notebookRepository.getPreview(active, 10);
          const paths = preview.matches.map((match) => match.file.path);
          if (paths.length === 0) {
            new Notice(`Notebook "${preview.notebook.name}" has no tagged notes yet.`);
            return;
          }
          new Notice(`Notebook "${preview.notebook.name}" includes: ${paths.join(', ')}`);
        } catch (error) {
          console.error(error);
          new Notice('Failed to build notebook preview. Check console for details.');
        }
      },
    });

    this.addCommand({
      id: 'notebooklm-cycle-active-notebook',
      name: 'Cycle active notebook',
      callback: () => {
        const notebooks = this.notebookRepository.list();
        if (notebooks.length === 0) {
          new Notice('Create a notebook before cycling between them.');
          return;
        }
        const next = this.resolveNextNotebook(notebooks);
        this.state.setActiveNotebook(next.id);
        new Notice(`Active notebook: ${next.name} (${next.tag})`);
      },
    });

    this.addCommand({
      id: 'notebooklm-open-workspace-view',
      name: 'Open Notebook workspace',
      callback: () => {
        void this.activateView();
      },
    });

    this.addCommand({
      id: 'notebooklm-generate-study-materials',
      name: 'Generate study materials for active notebook',
      callback: async () => {
        const id = this.state.getActiveNotebookId();
        if (!id) {
          new Notice('No active notebook selected.');
          return;
        }
        try {
          await this.engine.regenerateStudyMaterials(id);
          new Notice('Study materials generated.');
        } catch (error) {
          console.error(error);
          new Notice('Unable to generate study materials.');
        }
      },
    });

    this.addCommand({
      id: 'notebooklm-regenerate-selected-materials',
      name: 'Regenerate selected study materials',
      callback: () => {
        const id = this.state.getActiveNotebookId();
        if (!id) {
          new Notice('No active notebook selected.');
          return;
        }
        const notebook = this.notebookRepository.findById(id);
        if (!notebook) {
          new Notice('Active notebook could not be found.');
          return;
        }
        new RegenerateNotebookModal(this.app, {
          notebook,
          engine: this.engine,
          getSettings: () => this.dataStore.getSettings(),
          onComplete: (updated) => this.state.setActiveNotebook(updated.id),
        }).open();
      },
    });

    this.addCommand({
      id: 'notebooklm-export-active-markdown',
      name: 'Export active notebook (Markdown)',
      callback: async () => {
        const id = this.state.getActiveNotebookId();
        if (!id) {
          new Notice('No active notebook selected.');
          return;
        }
        try {
          const result = await this.exporter.export(id, 'markdown');
          new Notice(`Exported to ${result.path}`);
        } catch (error) {
          console.error(error);
          new Notice('Failed to export notebook.');
        }
      },
    });

    this.addCommand({
      id: 'notebooklm-export-active-json',
      name: 'Export active notebook (JSON)',
      callback: async () => {
        const id = this.state.getActiveNotebookId();
        if (!id) {
          new Notice('No active notebook selected.');
          return;
        }
        try {
          const result = await this.exporter.export(id, 'json');
          new Notice(`Exported to ${result.path}`);
        } catch (error) {
          console.error(error);
          new Notice('Failed to export notebook.');
        }
      },
    });

    this.addCommand({
      id: 'notebooklm-copy-last-export-path',
      name: 'Copy last export path',
      callback: async () => {
        const id = this.state.getActiveNotebookId();
        if (!id) {
          new Notice('No active notebook selected.');
          return;
        }
        const notebook = this.notebookRepository.findById(id);
        if (!notebook) {
          new Notice('Active notebook could not be found.');
          return;
        }
        if (notebook.exports.length === 0) {
          new Notice('No exports recorded yet for this notebook.');
          return;
        }
        const last = notebook.exports[notebook.exports.length - 1];
        try {
          await this.copyToClipboard(last.path);
          new Notice('Last export path copied to clipboard.');
        } catch (error) {
          console.error('Unable to copy export path to clipboard', error);
          new Notice(`Latest export path: ${last.path}`);
        }
      },
    });

    this.addCommand({
      id: 'notebooklm-import-bundle',
      name: 'Import NotebookLM bundle',
      callback: () => {
        const modal = new ImportNotebookModal(this.app, {
          importer: this.importer,
          repository: this.notebookRepository,
          onComplete: (notebook) => this.state.setActiveNotebook(notebook.id),
        });
        modal.open();
      },
    });
  }

  private resolveNextNotebook(notebooks: NotebookDefinition[]): NotebookDefinition {
    const currentId = this.state.getActiveNotebookId();
    if (!currentId) {
      return notebooks[0];
    }
    const currentIndex = notebooks.findIndex((notebook) => notebook.id === currentId);
    if (currentIndex === -1) {
      return notebooks[0];
    }
    const nextIndex = (currentIndex + 1) % notebooks.length;
    return notebooks[nextIndex];
  }

  private async activateView(): Promise<void> {
    const { workspace } = this.app;
    const existing = workspace.getLeavesOfType(NOTEBOOK_VIEW_TYPE);
    if (existing.length > 0) {
      workspace.revealLeaf(existing[0]);
      return;
    }
    const leaf = workspace.getRightLeaf(false) ?? workspace.getLeaf(true);
    await leaf.setViewState({ type: NOTEBOOK_VIEW_TYPE, active: true });
    workspace.revealLeaf(leaf);
  }

  private async copyToClipboard(text: string): Promise<void> {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }

    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.focus({ preventScroll: true });
    textarea.select();
    const successful = document.execCommand('copy');
    document.body.removeChild(textarea);
    if (!successful) {
      throw new Error('Clipboard copy command failed');
    }
  }

  private registerVaultListeners(): void {
    const { vault, metadataCache } = this.app;

    this.registerEvent(
      metadataCache.on('changed', (file, _data, cache) => {
        if (!(file instanceof TFile) || file.extension !== 'md') {
          return;
        }
        const tags = this.tagIndexer.getTagsFromCache(cache);
        this.storeFileTags(file.path, tags);
        this.refreshNotebooksForTags(tags);
      }),
    );

    this.registerEvent(
      vault.on('create', (file) => {
        if (!(file instanceof TFile) || file.extension !== 'md') {
          return;
        }
        const tags = this.tagIndexer.getTagsForFile(file);
        this.storeFileTags(file.path, tags);
        this.refreshNotebooksForTags(tags);
      }),
    );

    this.registerEvent(
      vault.on('rename', (file: TAbstractFile, oldPath: string) => {
        const previous = this.fileTagCache.get(oldPath) ?? [];
        this.fileTagCache.delete(oldPath);
        if (!(file instanceof TFile) || file.extension !== 'md') {
          if (previous.length > 0) {
            this.refreshNotebooksForTags(previous);
          }
          return;
        }
        const tags = this.tagIndexer.getTagsForFile(file);
        this.storeFileTags(file.path, tags);
        this.refreshNotebooksForTags([...new Set([...previous, ...tags])]);
      }),
    );

    this.registerEvent(
      vault.on('delete', (file: TAbstractFile) => {
        const cached = this.fileTagCache.get(file.path) ?? [];
        this.fileTagCache.delete(file.path);
        if (!(file instanceof TFile) || file.extension !== 'md') {
          if (cached.length > 0) {
            this.refreshNotebooksForTags(cached);
          }
          return;
        }
        this.refreshNotebooksForTags(cached);
      }),
    );
  }

  private storeFileTags(path: string, tags: string[]): void {
    if (tags.length === 0) {
      this.fileTagCache.delete(path);
    } else {
      this.fileTagCache.set(path, Array.from(tags));
    }
  }

  private refreshNotebooksForTags(tags: string[]): void {
    if (tags.length === 0) {
      return;
    }
    const notebookIds = this.findNotebookIdsForTags(tags);
    notebookIds.forEach((id) => this.queueNotebookRefresh(id));
  }

  private initializeFileTagCache(): void {
    const files = this.app.vault.getMarkdownFiles();
    for (const file of files) {
      const tags = this.tagIndexer.getTagsForFile(file);
      if (tags.length > 0) {
        this.storeFileTags(file.path, tags);
      }
    }
  }

  private findNotebookIdsForTags(tags: string[]): string[] {
    if (tags.length === 0) {
      return [];
    }
    const normalized = new Set(tags.map((tag) => canonicalizeTag(tag)));
    return this.notebookRepository
      .list()
      .filter((notebook) => normalized.has(canonicalizeTag(notebook.tag)))
      .map((notebook) => notebook.id);
  }

  private queueNotebookRefresh(id: string): void {
    if (this.refreshInFlight.has(id)) {
      return;
    }
    const promise = this.engine
      .ensureStudyMaterials(id)
      .then(() => undefined)
      .catch((error) => {
        console.warn(`Failed to refresh notebook ${id} after file change`, error);
      })
      .finally(() => {
        this.refreshInFlight.delete(id);
      });
    this.refreshInFlight.set(id, promise);
  }
}
