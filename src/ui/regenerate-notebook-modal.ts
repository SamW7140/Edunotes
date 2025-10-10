import { Modal, Notice, Setting, type App } from 'obsidian';
import type { NotebookDefinition } from '../notebooks/types';
import type { NotebookEngine, StudyMaterialScope } from '../core/notebook-engine';
import type { NotebookLMSettings } from '../core/settings';

interface RegenerateModalOptions {
  notebook: NotebookDefinition;
  engine: NotebookEngine;
  getSettings: () => NotebookLMSettings;
  onComplete: (notebook: NotebookDefinition) => void;
}

export class RegenerateNotebookModal extends Modal {
  private readonly notebook: NotebookDefinition;
  private readonly engine: NotebookEngine;
  private readonly getSettings: () => NotebookLMSettings;
  private readonly onComplete: (notebook: NotebookDefinition) => void;

  private selections: Required<StudyMaterialScope>;
  private confirmButton: HTMLButtonElement | null = null;

  constructor(app: App, options: RegenerateModalOptions) {
    super(app);
    this.notebook = options.notebook;
    this.engine = options.engine;
    this.getSettings = options.getSettings;
    this.onComplete = options.onComplete;

    const settings = this.getSettings();
    this.selections = {
      overview: true,
      questions: true,
      flashcards: settings.enableFlashcards,
      studyGuide: settings.enableStudyGuides,
      audio: settings.audioProvider !== 'disabled',
    };
  }

  onOpen(): void {
    this.titleEl.setText(`Regenerate ${this.notebook.name}`);
    this.contentEl.empty();
    this.contentEl.addClass('notebooklm-regenerate-modal');
    this.contentEl.createEl('p', {
      text: 'Choose which notebook artefacts should be regenerated. Unselected items keep their current values.',
    });

    this.renderOverviewToggle();
    this.renderQuestionToggle();
    this.renderFlashcardToggle();
    this.renderStudyGuideToggle();
    this.renderAudioToggle();
    this.renderFooter();
    this.updateConfirmState();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private renderOverviewToggle(): void {
    new Setting(this.contentEl)
      .setName('Overview summary')
      .setDesc('Regenerate the notebook overview markdown summary.')
      .addToggle((toggle) => {
        toggle.setValue(this.selections.overview).onChange((value) => {
          this.selections.overview = value;
          this.updateConfirmState();
        });
      });
  }

  private renderQuestionToggle(): void {
    new Setting(this.contentEl)
      .setName('Questions & answers')
      .setDesc('Refresh saved NotebookLM questions and answers.')
      .addToggle((toggle) => {
        toggle.setValue(this.selections.questions).onChange((value) => {
          this.selections.questions = value;
          this.updateConfirmState();
        });
      });
  }

  private renderFlashcardToggle(): void {
    const settings = this.getSettings();
    const desc = settings.enableFlashcards
      ? 'Regenerate spaced-repetition flashcards derived from your sources.'
      : 'Flashcard generation is disabled in settings.';
    new Setting(this.contentEl)
      .setName('Flashcards')
      .setDesc(desc)
      .addToggle((toggle) => {
        toggle.setValue(this.selections.flashcards).onChange((value) => {
          this.selections.flashcards = value;
          this.updateConfirmState();
        });
        if (!settings.enableFlashcards) {
          toggle.setDisabled(true);
          this.selections.flashcards = false;
        }
      });
  }

  private renderStudyGuideToggle(): void {
    const settings = this.getSettings();
    const desc = settings.enableStudyGuides
      ? 'Refresh the structured study guide outline.'
      : 'Study guide generation is disabled in settings.';
    new Setting(this.contentEl)
      .setName('Study guide')
      .setDesc(desc)
      .addToggle((toggle) => {
        toggle.setValue(this.selections.studyGuide).onChange((value) => {
          this.selections.studyGuide = value;
          this.updateConfirmState();
        });
        if (!settings.enableStudyGuides) {
          toggle.setDisabled(true);
          this.selections.studyGuide = false;
        }
      });
  }

  private renderAudioToggle(): void {
    const settings = this.getSettings();
    const audioEnabled = settings.audioProvider !== 'disabled';
    const desc = audioEnabled
      ? 'Rebuild the spoken audio overview using the configured provider.'
      : 'Audio overviews are disabled in settings.';
    new Setting(this.contentEl)
      .setName('Audio overview')
      .setDesc(desc)
      .addToggle((toggle) => {
        toggle.setValue(this.selections.audio).onChange((value) => {
          this.selections.audio = value;
          this.updateConfirmState();
        });
        if (!audioEnabled) {
          toggle.setDisabled(true);
          this.selections.audio = false;
        }
      });
  }

  private renderFooter(): void {
    const footer = this.contentEl.createDiv('notebooklm-regenerate-modal__footer');
    const cancel = footer.createEl('button', { text: 'Cancel' });
    cancel.addEventListener('click', () => this.close());

    this.confirmButton = footer.createEl('button', { text: 'Regenerate', cls: 'mod-cta' });
    this.confirmButton.addEventListener('click', () => this.performRegeneration());
  }

  private updateConfirmState(): void {
    const anySelected =
      this.selections.overview ||
      this.selections.questions ||
      this.selections.flashcards ||
      this.selections.studyGuide ||
      this.selections.audio;
    if (this.confirmButton) {
      if (anySelected) {
        this.confirmButton.removeAttribute('disabled');
      } else {
        this.confirmButton.setAttr('disabled', 'true');
      }
    }
  }

  private async performRegeneration(): Promise<void> {
    if (!this.confirmButton) {
      return;
    }
    this.confirmButton.setAttr('disabled', 'true');
    const scope: StudyMaterialScope = { ...this.selections };
    try {
      const notebook = await this.engine.regenerateStudyMaterialsScoped(this.notebook.id, scope);
      new Notice('Notebook artefacts updated.');
      this.onComplete(notebook);
      this.close();
    } catch (error) {
      console.error(error);
      new Notice('Unable to regenerate the selected artefacts.');
      this.confirmButton.removeAttribute('disabled');
    }
  }
}
