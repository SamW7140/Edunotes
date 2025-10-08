export type ModelProvider = 'notebooklm' | 'custom-endpoint';

export interface NotebookLMSettings {
  modelProvider: ModelProvider;
  modelEndpoint: string;
  modelApiKey: string;
}

export const DEFAULT_SETTINGS: NotebookLMSettings = {
  modelProvider: 'notebooklm',
  modelEndpoint: '',
  modelApiKey: '',
};
