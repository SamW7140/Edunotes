import { App, PluginSettingTab, Setting } from 'obsidian';
import NotebookLMPlugin from '../../main';
import { ModelProvider } from '../storage/plugin-data-store';

export class NotebookSettingsTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: NotebookLMPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    const settings = this.plugin.dataStore.getSettings();

    new Setting(containerEl)
      .setName('Model provider')
      .setDesc('Choose between NotebookLM or a custom Python service endpoint.')
      .addDropdown((dropdown) => {
        dropdown.addOption('notebooklm', 'NotebookLM');
        dropdown.addOption('custom-endpoint', 'Custom endpoint');
        dropdown.setValue(settings.modelProvider);
        dropdown.onChange(async (value) => {
          await this.plugin.dataStore.updateSettings({ modelProvider: value as ModelProvider });
        });
      });

    new Setting(containerEl)
      .setName('Service URL')
      .setDesc('Base URL of the Python service that proxies NotebookLM.')
      .addText((text) => {
        text.setPlaceholder('https://example.com/notebooklm');
        text.setValue(settings.modelEndpoint);
        text.onChange(async (value) => {
          await this.plugin.dataStore.updateSettings({ modelEndpoint: value.trim() });
        });
      });

    new Setting(containerEl)
      .setName('API key')
      .setDesc('Optional API key for authenticating with the Python service.')
      .addText((text) => {
        text.inputEl.type = 'password';
        text.setPlaceholder('sk-...');
        text.setValue(settings.modelApiKey);
        text.onChange(async (value) => {
          await this.plugin.dataStore.updateSettings({ modelApiKey: value.trim() });
        });
      });
  }
}

export default NotebookSettingsTab;
