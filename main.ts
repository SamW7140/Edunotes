import { Plugin } from 'obsidian';
import { NotebookLMPlugin } from './src/notebooklm-plugin';

export default class NotebookLMHostPlugin extends Plugin {
  private notebookPlugin: NotebookLMPlugin | null = null;

  async onload(): Promise<void> {
    this.notebookPlugin = new NotebookLMPlugin(this);
    await this.notebookPlugin.onload();
  }

  async onunload(): Promise<void> {
    if (this.notebookPlugin) {
      await this.notebookPlugin.onunload();
    }
    this.notebookPlugin = null;
  }
}
