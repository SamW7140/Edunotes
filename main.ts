import { Notice, Plugin, TFile } from 'obsidian';
import ModelGateway from './src/ai/model-gateway';
import NotebookEngine from './src/core/notebook-engine';
import { NotebookContext } from './src/core/notebook-types';
import { PluginDataStore } from './src/storage/plugin-data-store';
import { NotebookRepository } from './src/storage/notebook-repository';
import NotebookSettingsTab from './src/ui/settings-tab';

export default class NotebookLMPlugin extends Plugin {
  dataStore!: PluginDataStore;
  engine!: NotebookEngine;

  async onload(): Promise<void> {
    this.dataStore = new PluginDataStore(this);
    await this.dataStore.load();

    const gateway = new ModelGateway(this.dataStore);
    const repository = new NotebookRepository(this.dataStore);
    this.engine = new NotebookEngine(gateway, repository);

    this.addSettingTab(new NotebookSettingsTab(this.app, this));

    this.addCommand({
      id: 'notebooklm-generate-overview',
      name: 'NotebookLM: Generate notebook overview',
      callback: () => this.generateOverviewForActiveFile(),
    });
  }

  onunload(): void {}

  private async generateOverviewForActiveFile(): Promise<void> {
    const file = this.app.workspace.getActiveFile();
    if (!file) {
      new Notice('Open a note to generate an overview.');
      return;
    }

    const context = await this.buildContextFromFile(file);
    const overview = await this.engine.generateOverview(context);
    if (overview) {
      console.info('NotebookLM overview', overview);
      new Notice('Notebook overview generated. Check the console for details.');
    }
  }

  private async buildContextFromFile(file: TFile): Promise<NotebookContext> {
    const content = await this.app.vault.read(file);
    const hash = `${file.path}-${content.length}`;
    return {
      notebook: {
        id: file.path,
        title: file.basename,
        updatedAt: file.stat.mtime?.toString(),
      },
      chunks: [
        {
          id: file.path,
          content,
          notePath: file.path,
          heading: file.basename,
        },
      ],
      contextHash: hash,
    };
  }
}
