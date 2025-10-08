import { App, Plugin, PluginSettingTab, Setting } from 'obsidian';
import type { NotebookLMPlugin } from '../notebooklm-plugin';
import type { ModelProvider } from '../settings';

export class NotebookLMSettingsTab extends PluginSettingTab {
  constructor(
    app: App,
    plugin: Plugin,
    private readonly notebookPlugin: NotebookLMPlugin,
  ) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl('h2', { text: 'NotebookLM Bridge' });

    const settings = this.notebookPlugin.getSettings();

    new Setting(containerEl)
      .setName('Model provider')
      .setDesc('Select the model provider used to generate study materials.')
      .addDropdown((dropdown) => {
        dropdown.addOption('notebooklm', 'NotebookLM (default)');
        dropdown.addOption('custom-endpoint', 'Custom Python service');
        dropdown.setValue(settings.modelProvider);
        dropdown.onChange(async (value) => {
          await this.notebookPlugin.updateSettings({ modelProvider: value as ModelProvider });
          this.display();
        });
      });

    const endpointSetting = new Setting(containerEl)
      .setName('Service URL')
      .setDesc('Base URL of your custom Python service.');

    endpointSetting.addText((text) => {
      text
        .setPlaceholder('https://localhost:8000/api')
        .setValue(settings.modelEndpoint)
        .onChange(async (value) => {
          await this.notebookPlugin.updateSettings({ modelEndpoint: value.trim() });
        });
      text.setDisabled(settings.modelProvider !== 'custom-endpoint');
    });

    const apiKeySetting = new Setting(containerEl)
      .setName('API key')
      .setDesc('Optional API key passed to the service in an X-Api-Key header.');

    apiKeySetting.addText((text) => {
      text
        .setPlaceholder('sk-...')
        .setValue(settings.modelApiKey)
        .onChange(async (value) => {
          await this.notebookPlugin.updateSettings({ modelApiKey: value.trim() });
        });
      text.inputEl.type = 'password';
      text.setDisabled(settings.modelProvider !== 'custom-endpoint');
    });
  }
}
