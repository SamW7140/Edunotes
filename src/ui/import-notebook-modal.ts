import { Modal, Notice, Setting, TFile, type App } from 'obsidian';
import type { NotebookImporter } from '../core/importer';
import type { NotebookRepository } from '../notebooks/notebook-repository';
import type { ImportedNotebookPayload } from '../notebooks/notebook-repository';
import type { NotebookDefinition, NotebookConversationTurn } from '../notebooks/types';

interface ImportModalOptions {
  importer: NotebookImporter;
  repository: NotebookRepository;
  onComplete: (notebook: NotebookDefinition) => void;
}

export class ImportNotebookModal extends Modal {
  private readonly importer: NotebookImporter;
  private readonly repository: NotebookRepository;
  private readonly onComplete: (notebook: NotebookDefinition) => void;

  private files: TFile[] = [];
  private selectedFile: TFile | null = null;
  private preview: ImportedNotebookPayload | null = null;
  private mode: 'create' | 'merge' = 'create';
  private targetNotebookId: string | null = null;
  private nameInput: HTMLInputElement | null = null;
  private tagInput: HTMLInputElement | null = null;
  private descriptionInput: HTMLTextAreaElement | null = null;
  private importButton: HTMLButtonElement | null = null;
  private tagWarningEl: HTMLElement | null = null;
  private previewContainer: HTMLElement | null = null;
  private targetDropdown: HTMLSelectElement | null = null;
  private targetSettingEl: HTMLElement | null = null;

  constructor(app: App, options: ImportModalOptions) {
    super(app);
    this.importer = options.importer;
    this.repository = options.repository;
    this.onComplete = options.onComplete;
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass('notebooklm-import-modal');
    this.contentEl.createEl('h2', { text: 'Import Notebook bundle' });

    this.files = this.app.vault
      .getFiles()
      .filter((file) => ['json', 'md'].includes(file.extension.toLowerCase()))
      .sort((a, b) => a.path.localeCompare(b.path));

    if (this.files.length === 0) {
      this.contentEl.createEl('p', {
        text: 'No NotebookLM exports found in this vault. Export a notebook first, then run this command again.',
      });
      return;
    }

    this.renderFileSelector();
    this.renderModeSelector();
    this.renderNameInput();
    this.renderTagInput();
    this.renderDescriptionInput();
    this.renderPreview();
    this.renderFooter();

    this.selectFile(this.files[0]);
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private renderFileSelector(): void {
    const setting = new Setting(this.contentEl)
      .setName('Notebook bundle')
      .setDesc('Select the JSON or Markdown export to import.');

    setting.addDropdown((dropdown) => {
      this.files.forEach((file) => dropdown.addOption(file.path, file.path));
      dropdown.onChange((value) => {
        const file = this.files.find((candidate) => candidate.path === value) ?? null;
        if (file) {
          this.selectFile(file);
        }
      });
      if (this.files[0]) {
        dropdown.setValue(this.files[0].path);
      }
    });
  }

  private renderModeSelector(): void {
    const notebooks = this.repository.list();
    const setting = new Setting(this.contentEl)
      .setName('Import mode')
      .setDesc('Create a new notebook or merge into an existing one.');

    setting.addDropdown((dropdown) => {
      dropdown.addOption('create', 'Create new notebook');
      if (notebooks.length > 0) {
        dropdown.addOption('merge', 'Merge into existing notebook');
      }
      dropdown.onChange((value) => {
        this.mode = value === 'merge' ? 'merge' : 'create';
        this.updateModeControls();
        this.validateTag();
      });
      dropdown.setValue('create');
    });

    if (notebooks.length > 0) {
      const targetSetting = new Setting(this.contentEl)
        .setName('Target notebook')
        .setDesc('When merging, choose the notebook that should receive the imported summaries.');
      targetSetting.addDropdown((dropdown) => {
        notebooks.forEach((notebook) => dropdown.addOption(notebook.id, `${notebook.name} (${notebook.tag})`));
        dropdown.onChange((value) => {
          this.targetNotebookId = value;
        });
        if (notebooks[0]) {
          dropdown.setValue(notebooks[0].id);
          this.targetNotebookId = notebooks[0].id;
        }
        this.targetDropdown = dropdown.selectEl;
      });
      this.targetDropdown = targetSetting.controlEl.querySelector('select');
      this.targetSettingEl = targetSetting.settingEl;
    }

    this.updateModeControls();
  }

  private renderNameInput(): void {
    const setting = new Setting(this.contentEl).setName('Notebook name');
    setting.addText((text) => {
      this.nameInput = text.inputEl;
      text.onChange(() => this.validateTag());
    });
  }

  private renderTagInput(): void {
    const setting = new Setting(this.contentEl)
      .setName('Notebook tag')
      .setDesc('Notes carrying this tag will join the imported notebook.');

    setting.addText((text) => {
      this.tagInput = text.inputEl;
      text.onChange(() => this.validateTag());
    });

    setting.addExtraButton((button) => {
      button.setIcon('refresh-cw');
      button.setTooltip('Suggest unique tag');
      button.onClick(() => {
        const suggestion = this.repository.generateTagSuggestion(this.preview?.name ?? 'Notebook');
        if (this.tagInput) {
          this.tagInput.value = suggestion;
          this.validateTag();
        }
      });
    });

    this.tagWarningEl = setting.controlEl.createDiv('notebooklm-import-modal__warning');
  }

  private renderDescriptionInput(): void {
    const setting = new Setting(this.contentEl).setName('Description');
    setting.addTextArea((area) => {
      this.descriptionInput = area.inputEl;
      area.inputEl.rows = 3;
    });
  }

  private renderPreview(): void {
    this.previewContainer = this.contentEl.createDiv('notebooklm-import-modal__preview');
  }

  private renderFooter(): void {
    const footer = this.contentEl.createDiv('notebooklm-import-modal__footer');
    const cancel = footer.createEl('button', { text: 'Cancel', cls: 'mod-warning' });
    cancel.addEventListener('click', () => this.close());

    this.importButton = footer.createEl('button', { text: 'Import notebook', cls: 'mod-cta' });
    this.importButton.addEventListener('click', () => this.performImport());
  }

  private async selectFile(file: TFile): Promise<void> {
    this.selectedFile = file;
    try {
      this.preview = await this.importer.previewFile(file);
      this.populateFieldsFromPreview();
      this.renderPreviewSummary();
      this.validateTag();
    } catch (error) {
      console.error(error);
      this.preview = null;
      this.renderPreviewSummary();
      this.validateTag();
    }
  }

  private populateFieldsFromPreview(): void {
    if (!this.preview) {
      return;
    }
    if (this.nameInput) {
      this.nameInput.value = this.preview.name;
    }
    if (this.tagInput) {
      this.tagInput.value = this.preview.tag;
    }
    if (this.descriptionInput) {
      this.descriptionInput.value = this.preview.description ?? '';
    }
  }

  private renderPreviewSummary(): void {
    if (!this.previewContainer) {
      return;
    }
    this.previewContainer.empty();
    if (!this.preview) {
      this.previewContainer.createEl('p', { text: 'Select a bundle to see a preview.' });
      return;
    }

    const stats = this.previewContainer.createDiv('notebooklm-import-modal__stats');
    const statList = stats.createEl('ul', { cls: 'notebooklm-import-modal__stats-list' });
    statList.createEl('li', { text: `Overview available: ${this.preview.analysis.overview ? 'Yes' : 'No'}` });
    statList.createEl('li', { text: `Questions: ${this.preview.analysis.questions.length}` });
    statList.createEl('li', { text: `Flashcards: ${this.preview.analysis.flashcards.length}` });
    const guideSections = this.preview.analysis.studyGuide?.sections.length ?? 0;
    statList.createEl('li', { text: `Study guide sections: ${guideSections}` });
    statList.createEl('li', { text: `Conversation turns: ${this.preview.conversation.length}` });

    if (this.preview.analysis.overview) {
      const overviewSection = this.previewContainer.createDiv('notebooklm-import-modal__section');
      overviewSection.createEl('h4', { text: 'Overview preview' });
      const pre = overviewSection.createEl('pre', { cls: 'notebooklm-import-modal__overview' });
      pre.createEl('code', { text: this.truncateSummary(this.preview.analysis.overview.summary) });
      if (this.preview.analysis.overview.citations.length > 0) {
        const citationList = overviewSection.createEl('ul', { cls: 'notebooklm-import-modal__citations' });
        this.preview.analysis.overview.citations.forEach((citation) => {
          const label = citation.heading ? `${citation.heading} — ${citation.filePath}` : citation.filePath;
          citationList.createEl('li', { text: label });
        });
      }
    }

    const citationSummary = this.collectCitationSummary(this.preview);
    if (citationSummary.length > 0) {
      const docSection = this.previewContainer.createDiv('notebooklm-import-modal__section');
      docSection.createEl('h4', { text: 'Referenced sources' });
      const docList = docSection.createEl('ul');
      citationSummary.forEach((entry) => {
        docList.createEl('li', { text: `${entry.filePath} (${entry.count} citation${entry.count === 1 ? '' : 's'})` });
      });
    }

    if (this.preview.conversation.length > 0) {
      this.renderConversationPreview(this.preview.conversation);
    }

    if (this.preview.analysis.questions.length > 0) {
      const questionSection = this.previewContainer.createDiv('notebooklm-import-modal__section');
      questionSection.createEl('h4', { text: 'Questions & citations' });
      const questionList = questionSection.createEl('ul', { cls: 'notebooklm-import-modal__question-list' });
      this.preview.analysis.questions.slice(0, 5).forEach((question) => {
        const item = questionList.createEl('li');
        item.createEl('strong', { text: question.prompt });
        if (question.citations.length > 0) {
          const refs = item.createEl('ul', { cls: 'notebooklm-import-modal__citations' });
          question.citations.forEach((citation) => {
            const label = citation.heading ? `${citation.heading} — ${citation.filePath}` : citation.filePath;
            refs.createEl('li', { text: label });
          });
        }
      });
      if (this.preview.analysis.questions.length > 5) {
        const remaining = this.preview.analysis.questions.length - 5;
        questionSection.createEl('p', {
          text: `+${remaining} more question${remaining === 1 ? '' : 's'} in bundle`,
          cls: 'notebooklm-import-modal__more',
        });
      }
    }

    if (this.preview.analysis.studyGuide?.sections.length) {
      const guideSection = this.previewContainer.createDiv('notebooklm-import-modal__section');
      guideSection.createEl('h4', { text: 'Study guide sections' });
      const list = guideSection.createEl('ul', { cls: 'notebooklm-import-modal__study-guide' });
      this.preview.analysis.studyGuide.sections.slice(0, 4).forEach((sectionInfo) => {
        const item = list.createEl('li');
        item.createEl('strong', { text: sectionInfo.title });
        const bullets = item.createEl('ul');
        sectionInfo.bulletPoints.slice(0, 3).forEach((point) => bullets.createEl('li', { text: point }));
        if (sectionInfo.bulletPoints.length > 3) {
          bullets.createEl('li', { text: '…' });
        }
      });
      if (this.preview.analysis.studyGuide.sections.length > 4) {
        const remaining = this.preview.analysis.studyGuide.sections.length - 4;
        guideSection.createEl('p', {
          text: `+${remaining} more section${remaining === 1 ? '' : 's'} in bundle`,
          cls: 'notebooklm-import-modal__more',
        });
      }
    }
  }

  private truncateSummary(summary: string): string {
    const trimmed = summary.trim();
    if (trimmed.length <= 800) {
      return trimmed;
    }
    return `${trimmed.slice(0, 797)}…`;
  }

  private renderConversationPreview(conversation: NotebookConversationTurn[]): void {
    if (!this.previewContainer) {
      return;
    }
    const section = this.previewContainer.createDiv('notebooklm-import-modal__section');
    section.createEl('h4', { text: 'Conversation preview' });

    const conversationList = section.createDiv('notebooklm-import-modal__conversation');
    const limit = 6;
    conversation.slice(0, limit).forEach((turn) => {
      const turnEl = conversationList.createDiv({
        cls: [
          'notebooklm-import-modal__conversation-turn',
          `notebooklm-import-modal__conversation-turn--${turn.role}`,
        ],
      });
      const label = turn.role === 'user' ? 'User' : 'Assistant';
      turnEl.createEl('strong', { text: label, cls: 'notebooklm-import-modal__conversation-label' });
      turnEl.createEl('p', {
        text: this.truncateConversationMessage(turn.message),
        cls: 'notebooklm-import-modal__conversation-message',
      });
      if (turn.citations && turn.citations.length > 0) {
        const refs = turnEl.createEl('ul', { cls: 'notebooklm-import-modal__citations' });
        turn.citations.forEach((citation) => {
          const labelText = citation.heading ? `${citation.heading} — ${citation.filePath}` : citation.filePath;
          refs.createEl('li', { text: labelText });
        });
      }
    });

    if (conversation.length > limit) {
      const remaining = conversation.length - limit;
      section.createEl('p', {
        text: `+${remaining} more turn${remaining === 1 ? '' : 's'} in bundle`,
        cls: 'notebooklm-import-modal__more',
      });
    }
  }

  private truncateConversationMessage(message: string): string {
    const trimmed = message.trim();
    if (trimmed.length <= 400) {
      return trimmed;
    }
    return `${trimmed.slice(0, 397)}…`;
  }

  private collectCitationSummary(payload: ImportedNotebookPayload): { filePath: string; count: number }[] {
    const counts = new Map<string, number>();
    const add = (path: string | null | undefined) => {
      if (!path) {
        return;
      }
      const current = counts.get(path) ?? 0;
      counts.set(path, current + 1);
    };

    if (payload.analysis.overview) {
      payload.analysis.overview.citations.forEach((citation) => add(citation.filePath));
    }
    payload.analysis.questions.forEach((question) => {
      question.citations.forEach((citation) => add(citation.filePath));
    });
    payload.analysis.flashcards.forEach((card) => add(card.sourcePath));
    payload.analysis.studyGuide?.sections.forEach((section) => {
      section.sourcePaths.forEach((path) => add(path));
    });
    payload.conversation.forEach((turn) => {
      turn.citations?.forEach((citation) => add(citation.filePath));
    });

    return Array.from(counts.entries())
      .map(([filePath, count]) => ({ filePath, count }))
      .sort((a, b) => {
        if (b.count !== a.count) {
          return b.count - a.count;
        }
        return a.filePath.localeCompare(b.filePath);
      });
  }

  private async performImport(): Promise<void> {
    if (!this.selectedFile || !this.preview) {
      new Notice('Select an export before importing.');
      return;
    }

    if (this.mode === 'merge' && !this.targetNotebookId) {
      new Notice('Choose a notebook to merge into.');
      return;
    }

    if (!this.validateTag()) {
      new Notice('Resolve tag conflicts before importing.');
      return;
    }

    try {
      this.importButton?.setAttr('disabled', 'true');
      const notebook = await this.importer.importFile(this.selectedFile, {
        mode: this.mode,
        targetNotebookId: this.mode === 'merge' ? this.targetNotebookId ?? undefined : undefined,
        overrideName: this.mode === 'create' ? this.nameInput?.value : undefined,
        overrideTag: this.mode === 'create' ? this.tagInput?.value : undefined,
        overrideDescription: this.mode === 'create' ? this.descriptionInput?.value : undefined,
      });
      new Notice(this.mode === 'merge' ? 'Notebook merged successfully.' : 'Notebook imported successfully.');
      this.close();
      this.onComplete(notebook);
    } catch (error) {
      console.error(error);
      new Notice('Unable to import the selected notebook.');
    } finally {
      this.importButton?.removeAttribute('disabled');
    }
  }

  private updateModeControls(): void {
    if (this.descriptionInput) {
      this.descriptionInput.disabled = this.mode === 'merge';
    }
    if (this.nameInput) {
      this.nameInput.disabled = this.mode === 'merge';
    }
    if (this.tagInput) {
      this.tagInput.disabled = this.mode === 'merge';
    }
    if (this.tagWarningEl) {
      this.tagWarningEl.classList.toggle('is-hidden', this.mode !== 'create');
    }
    if (this.targetSettingEl) {
      this.targetSettingEl.classList.toggle('is-hidden', this.mode !== 'merge');
    }
  }

  private validateTag(): boolean {
    const tag = this.tagInput?.value.trim();
    let isValid = true;

    if (this.mode === 'create') {
      const conflict = tag ? this.repository.findByTag(tag) : null;
      if (!tag) {
        this.tagWarningEl?.setText('Enter a tag to scope the imported notebook.');
        isValid = false;
      } else if (conflict) {
        this.tagWarningEl?.setText(`The tag ${tag} is already in use by "${conflict.name}".`);
        isValid = false;
      } else {
        this.tagWarningEl?.setText('');
      }
    } else {
      this.tagWarningEl?.setText('');
    }

    if (this.importButton) {
      if (!this.selectedFile || !isValid) {
        this.importButton.setAttr('disabled', 'true');
      } else {
        this.importButton.removeAttribute('disabled');
      }
    }
    return isValid;
  }
}
