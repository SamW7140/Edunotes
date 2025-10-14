import { App, Modal, Notice, Setting, type TextComponent } from 'obsidian';
import type { NotebookRepository } from '../notebooks/notebook-repository';
import type { NotebookDefinition } from '../notebooks/types';

interface CreateNotebookModalProps {
  repository: NotebookRepository;
  onCreated?: (notebook: NotebookDefinition) => void;
}

export class CreateNotebookModal extends Modal {
  private readonly repository: NotebookRepository;
  private readonly onCreated?: (notebook: NotebookDefinition) => void;
  private name = '';
  private tag = '';
  private description = '';
  private tagManuallyEdited = false;

  constructor(app: App, props: CreateNotebookModalProps) {
    super(app);
    this.repository = props.repository;
    this.onCreated = props.onCreated;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('notebooklm-create-modal');

    contentEl.createEl('h2', { text: 'Create tag-scoped notebook' });

    let tagInput: TextComponent | null = null;

    const tagSetting = new Setting(contentEl)
      .setName('Notebook tag')
      .setDesc('All notes containing this tag will be enrolled automatically.');
    tagSetting.addText((text) => {
      tagInput = text;
      this.tag = this.repository.generateTagSuggestion('Notebook');
      text.setValue(this.tag);
      text.onChange((value) => {
        this.tag = value.trim();
        this.tagManuallyEdited = true;
      });
    });

    const nameSetting = new Setting(contentEl)
      .setName('Notebook name')
      .setDesc('Used for display within Obsidian.');
    nameSetting.addText((text) => {
      text.setPlaceholder('Course notes, project research, ...');
      text.onChange((value) => {
        this.name = value.trim();
        if (!this.tagManuallyEdited && value.trim().length > 0) {
          this.tag = this.repository.generateTagSuggestion(value);
          tagInput?.setValue(this.tag);
        }
      });
    });

    const descriptionSetting = new Setting(contentEl)
      .setName('Description')
      .setDesc('Optional context for future summaries or collaborators.');
    descriptionSetting.addTextArea((text) => {
      text.setPlaceholder('Outline the intent for this notebook (optional).');
      text.onChange((value) => {
        this.description = value.trim();
      });
    });
    descriptionSetting.controlEl.addClass('notebooklm-create-modal__description');

    const previewEl = contentEl.createEl('div', { cls: 'notebooklm-create-modal__preview' });
    previewEl.setText('Tag membership preview updates after creation.');

    const footer = contentEl.createEl('div', { cls: 'notebooklm-create-modal__footer' });
    const submitButton = footer.createEl('button', { text: 'Create notebook' });
    submitButton.addEventListener('click', () => void this.handleSubmit());
  }

  private async handleSubmit(): Promise<void> {
    if (!this.name) {
      new Notice('Name is required.');
      return;
    }

    try {
      const notebook = await this.repository.create({
        name: this.name,
        tag: this.tag,
        description: this.description,
      });
      new Notice(`Created notebook "${notebook.name}" with tag ${notebook.tag}`);
      this.onCreated?.(notebook);
      this.close();
    } catch (error) {
      console.error(error);
      new Notice('Failed to create notebook. Check console for details.');
    }
  }
}
