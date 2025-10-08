import { Notice, Plugin } from 'obsidian';
import { ModelGateway } from './ai/model-gateway';
import { NotebookEngine } from './core/notebook-engine';
import { NotebookRepository } from './core/notebook-repository';
import type { NotebookContext } from './core/types';
import { PluginDataStore } from './data/plugin-data-store';
import { NotebookLMSettingsTab } from './ui/settings-tab';
import { DEFAULT_SETTINGS, type NotebookLMSettings } from './settings';

export class NotebookLMPlugin {
  private settings: NotebookLMSettings = DEFAULT_SETTINGS;
  private readonly dataStore: PluginDataStore;
  private readonly gateway: ModelGateway;
  private readonly repository: NotebookRepository;
  private readonly engine: NotebookEngine;

  constructor(private readonly host: Plugin) {
    this.dataStore = new PluginDataStore(() => this.host.loadData(), (data) => this.host.saveData(data));
    this.gateway = new ModelGateway(() => this.settings);
    this.repository = new NotebookRepository(this.dataStore);
    this.engine = new NotebookEngine(this.gateway, this.repository, (message) => new Notice(message));
  }

  async onload(): Promise<void> {
    await this.dataStore.load();
    this.settings = this.dataStore.getSettings();
    this.host.addSettingTab(new NotebookLMSettingsTab(this.host.app, this.host, this));
  }

  async onunload(): Promise<void> {}

  getSettings(): NotebookLMSettings {
    return this.settings;
  }

  getEngine(): NotebookEngine {
    return this.engine;
  }

  async updateSettings(update: Partial<NotebookLMSettings>): Promise<void> {
    this.settings = await this.dataStore.updateSettings(update);
  }

  getRepository(): NotebookRepository {
    return this.repository;
  }

  async generateOverview(notebookId: string, context: NotebookContext): Promise<void> {
    await this.engine.generateOverview(notebookId, context);
  }

  async answerQuestion(notebookId: string, context: NotebookContext, question: string): Promise<void> {
    await this.engine.answerQuestion(notebookId, context, question);
  }

  async generateStudyArtifacts(notebookId: string, context: NotebookContext): Promise<void> {
    await this.engine.generateStudyArtifacts(notebookId, context);
  }
}
