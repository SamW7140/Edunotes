import { Notice } from 'obsidian';
import type { NotebookDefinition } from '../notebooks/types';
import type { NotebookEngine } from '../core/notebook-engine';

interface ConversationPanelOptions {
  container: HTMLElement;
  engine: NotebookEngine;
  getNotebookId: () => string | null;
  onUpdate: (notebook: NotebookDefinition) => void;
}

export class ConversationPanel {
  private readonly container: HTMLElement;
  private readonly engine: NotebookEngine;
  private readonly getNotebookId: () => string | null;
  private readonly onUpdate: (notebook: NotebookDefinition) => void;

  constructor(options: ConversationPanelOptions) {
    this.container = options.container;
    this.engine = options.engine;
    this.getNotebookId = options.getNotebookId;
    this.onUpdate = options.onUpdate;
  }

  render(notebook: NotebookDefinition): void {
    this.container.empty();
    const wrapper = this.container.createDiv('notebooklm-conversation');
    const history = wrapper.createDiv('notebooklm-conversation__history');

    if (notebook.conversation.length === 0) {
      history.createEl('p', { text: 'Ask a question to start a conversation grounded in your tagged notes.' });
    } else {
      notebook.conversation.forEach((turn) => {
        const turnEl = history.createDiv(`notebooklm-conversation__turn notebooklm-conversation__turn--${turn.role}`);
        turnEl.createEl('span', {
          text: turn.role === 'user' ? 'You' : 'Assistant',
          cls: 'notebooklm-conversation__speaker',
        });
        turnEl.createEl('div', { text: turn.message, cls: 'notebooklm-conversation__message' });
        if (turn.citations && turn.citations.length > 0) {
          const citationList = turnEl.createEl('ul', { cls: 'notebooklm-conversation__citations' });
          turn.citations.forEach((citation) => {
            citationList.createEl('li', {
              text: citation.heading ? `${citation.heading} — ${citation.filePath}` : citation.filePath,
            });
          });
        }
      });
    }

    const form = wrapper.createEl('form', { cls: 'notebooklm-conversation__input' });
    const textarea = form.createEl('textarea', { attr: { placeholder: 'Ask a question about this notebook…', rows: 3 } });
    const controls = form.createDiv('notebooklm-conversation__controls');
    const askButton = controls.createEl('button', { text: 'Ask', type: 'submit', cls: 'mod-cta' });
    const clearButton = controls.createEl('button', { text: 'Clear', type: 'button', cls: 'mod-warning' });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const notebookId = this.getNotebookId();
      if (!notebookId) {
        new Notice('Select a notebook before asking questions.');
        return;
      }
      const value = textarea.value.trim();
      if (!value) {
        new Notice('Enter a question first.');
        return;
      }
      askButton.disabled = true;
      clearButton.disabled = true;
      try {
        const updated = await this.engine.askQuestion(notebookId, value);
        this.onUpdate(updated);
        textarea.value = '';
      } catch (error) {
        console.error(error);
        new Notice('Failed to generate a response. Check the console for details.');
      } finally {
        askButton.disabled = false;
        clearButton.disabled = false;
      }
    });

    clearButton.addEventListener('click', async () => {
      const notebookId = this.getNotebookId();
      if (!notebookId) {
        return;
      }
      clearButton.disabled = true;
      askButton.disabled = true;
      try {
        const cleared = await this.engine.clearConversation(notebookId);
        this.onUpdate(cleared);
      } catch (error) {
        console.error(error);
        new Notice('Unable to clear conversation history.');
      } finally {
        clearButton.disabled = false;
        askButton.disabled = false;
      }
    });
  }
}
