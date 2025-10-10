import type { App, Plugin } from 'obsidian';
import { PluginSettingTab, Setting } from 'obsidian';
import { PluginDataStore } from '../core/data-store';
import type { AudioProvider, ModelProvider, NotebookLMSettings } from '../core/settings';

export class NotebookLMSettingsTab extends PluginSettingTab {
  private readonly dataStore: PluginDataStore;

  constructor(app: App, plugin: Plugin, dataStore: PluginDataStore) {
    super(app, plugin);
    this.dataStore = dataStore;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl('h2', { text: 'Edunotes NotebookLM' });
    containerEl.createEl('p', {
      text: 'Configure how notebooks are created, how context is generated, and how the plugin connects to the Python Edunotes backend.',
      cls: 'setting-item-description',
    });

    const settings = this.dataStore.getSettings();

    new Setting(containerEl)
      .setName('Notebook tag prefix')
      .setDesc('Applied when suggesting tags for new notebooks.')
      .addText((text) => {
        text.setPlaceholder('notebook/')
          .setValue(settings.notebookTagPrefix)
          .onChange(async (value) => {
            const normalized = value.trim() || 'notebook/';
            await this.saveSettings((current) => ({
              ...current,
              notebookTagPrefix: normalized,
            }));
          });
      });

    new Setting(containerEl)
      .setName('Suggest tags from notebook name')
      .setDesc('Automatically derive a tag when creating a notebook.')
      .addToggle((toggle) => {
        toggle.setValue(settings.suggestTagsFromName).onChange(async (value) => {
          await this.saveSettings((current) => ({
            ...current,
            suggestTagsFromName: value,
          }));
        });
      });

    new Setting(containerEl)
      .setName('Remember last active notebook')
      .setDesc('Reopen the previously active notebook on startup.')
      .addToggle((toggle) => {
        toggle.setValue(settings.rememberLastNotebook).onChange(async (value) => {
          await this.saveSettings((current) => ({
            ...current,
            rememberLastNotebook: value,
          }));
        });
      });

    new Setting(containerEl)
      .setName('Confirm before removing notebook tag')
      .setDesc('Show a confirmation dialog when stripping the notebook tag from a source file.')
      .addToggle((toggle) => {
        toggle.setValue(settings.confirmTagRemoval).onChange(async (value) => {
          await this.saveSettings((current) => ({
            ...current,
            confirmTagRemoval: value,
          }));
        });
      });

    new Setting(containerEl)
      .setName('Model provider')
      .setDesc('Choose the AI engine used for summaries, questions, and study aids.')
      .addDropdown((dropdown) => {
        dropdown.addOption('local-extractive', 'Local extractive (offline)');
        dropdown.addOption('custom-endpoint', 'Custom endpoint (Python Edunotes)');
        dropdown.setValue(settings.modelProvider);
        dropdown.onChange(async (value) => {
          const provider = (value as ModelProvider) ?? 'local-extractive';
          await this.saveSettings(
            (current) => ({
              ...current,
              modelProvider: provider,
            }),
            true,
          );
        });
      });

    if (settings.modelProvider === 'custom-endpoint') {
      new Setting(containerEl)
        .setName('Model endpoint URL')
        .setDesc('HTTP endpoint of the Python Edunotes service. The plugin sends notebook context to this URL.')
        .addText((text) => {
          text.inputEl.type = 'url';
          text.setPlaceholder('https://localhost:8000/api/notebooklm')
            .setValue(settings.modelEndpoint)
            .onChange(async (value) => {
              await this.saveSettings((current) => ({
                ...current,
                modelEndpoint: value.trim(),
              }));
            });
        });

      new Setting(containerEl)
        .setName('API key (optional)')
        .setDesc('Bearer token sent with remote requests. Leave blank if your server does not require authentication.')
        .addText((text) => {
          text.inputEl.type = 'password';
          text.setPlaceholder('Optional secret')
            .setValue(settings.modelApiKey)
            .onChange(async (value) => {
              await this.saveSettings((current) => ({
                ...current,
                modelApiKey: value.trim(),
              }));
            });
        });
    }

    new Setting(containerEl)
      .setName('Maximum context size')
      .setDesc('Upper bound on the number of characters sent to the AI provider when generating summaries.')
      .addSlider((slider) => {
        slider.setLimits(2000, 20000, 500);
        slider.setValue(settings.maxContextCharacters);
        slider.setDynamicTooltip();
        slider.onChange(async (value) => {
          await this.saveSettings((current) => ({
            ...current,
            maxContextCharacters: value,
          }));
        });
      });

    new Setting(containerEl)
      .setName('Enable citations')
      .setDesc('Include inline citations with generated answers when supported by the provider.')
      .addToggle((toggle) => {
        toggle.setValue(settings.enableCitations).onChange(async (value) => {
          await this.saveSettings((current) => ({
            ...current,
            enableCitations: value,
          }));
        });
      });

    new Setting(containerEl)
      .setName('Generate flashcards')
      .setDesc('Create spaced-repetition flashcards alongside notebook summaries.')
      .addToggle((toggle) => {
        toggle.setValue(settings.enableFlashcards).onChange(async (value) => {
          await this.saveSettings((current) => ({
            ...current,
            enableFlashcards: value,
          }));
        });
      });

    new Setting(containerEl)
      .setName('Generate study guides')
      .setDesc('Produce structured study guides summarizing each source.')
      .addToggle((toggle) => {
        toggle.setValue(settings.enableStudyGuides).onChange(async (value) => {
          await this.saveSettings((current) => ({
            ...current,
            enableStudyGuides: value,
          }));
        });
      });

    containerEl.createEl('h3', { text: 'Audio overview' });
    containerEl.createEl('p', {
      text: 'Synthesize spoken summaries alongside the generated overview. Audio files are saved inside your vault.',
      cls: 'setting-item-description',
    });

    new Setting(containerEl)
      .setName('Audio provider')
      .setDesc('Choose how audio overviews are generated.')
      .addDropdown((dropdown) => {
        dropdown.addOption('disabled', 'Disabled');
        dropdown.addOption('custom-endpoint', 'Custom endpoint (Python Edunotes)');
        dropdown.setValue(settings.audioProvider);
        dropdown.onChange(async (value) => {
          const provider = (value as AudioProvider) ?? 'disabled';
          await this.saveSettings(
            (current) => ({
              ...current,
              audioProvider: provider,
            }),
            true,
          );
        });
      });

    if (settings.audioProvider === 'custom-endpoint') {
      new Setting(containerEl)
        .setName('Audio endpoint URL')
        .setDesc('HTTP endpoint that returns base64-encoded audio for the notebook overview summary.')
        .addText((text) => {
          text.inputEl.type = 'url';
          text.setPlaceholder('https://localhost:8000/api/audio')
            .setValue(settings.audioEndpoint)
            .onChange(async (value) => {
              await this.saveSettings((current) => ({
                ...current,
                audioEndpoint: value.trim(),
              }));
            });
        });

      new Setting(containerEl)
        .setName('Audio API key (optional)')
        .setDesc('Bearer token sent with audio synthesis requests. Leave blank when authentication is not required.')
        .addText((text) => {
          text.inputEl.type = 'password';
          text.setPlaceholder('Optional secret')
            .setValue(settings.audioApiKey)
            .onChange(async (value) => {
              await this.saveSettings((current) => ({
                ...current,
                audioApiKey: value.trim(),
              }));
            });
        });

      new Setting(containerEl)
        .setName('Preferred voice')
        .setDesc('Voice identifier passed to the audio endpoint. The available options depend on your backend.')
        .addText((text) => {
          text.setPlaceholder('standard')
            .setValue(settings.audioVoice)
            .onChange(async (value) => {
              await this.saveSettings((current) => ({
                ...current,
                audioVoice: value.trim() || 'standard',
              }));
            });
        });

      new Setting(containerEl)
        .setName('Audio format')
        .setDesc('File format requested from the endpoint (e.g., mp3, wav, ogg).')
        .addText((text) => {
          text.setPlaceholder('mp3')
            .setValue(settings.audioFormat)
            .onChange(async (value) => {
              const normalized = value.trim().toLowerCase() || 'mp3';
              await this.saveSettings((current) => ({
                ...current,
                audioFormat: normalized,
              }));
            });
        });
    }

    new Setting(containerEl)
      .setName('Audio output folder')
      .setDesc('Relative vault path where generated audio files are stored.')
      .addText((text) => {
        text.setPlaceholder('NotebookLM/audio')
          .setValue(settings.audioOutputFolder)
          .onChange(async (value) => {
            const normalized = value.trim() || 'NotebookLM/audio';
            await this.saveSettings((current) => ({
              ...current,
              audioOutputFolder: normalized,
            }));
          });
      });
  }

  private async saveSettings(
    mutator: (settings: NotebookLMSettings) => NotebookLMSettings,
    rerender = false,
  ): Promise<void> {
    await this.dataStore.updateSettings(mutator);
    if (rerender) {
      this.display();
    }
  }
}
