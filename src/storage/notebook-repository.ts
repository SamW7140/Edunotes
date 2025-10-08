import { NotebookContext, NotebookStudyArtifacts } from '../core/notebook-types';
import { PluginDataStore } from './plugin-data-store';

export class NotebookRepository {
  constructor(private readonly store: PluginDataStore) {}

  async storeStudyArtifacts(context: NotebookContext, artifacts: NotebookStudyArtifacts): Promise<void> {
    await this.store.storeStudyArtifacts(context.contextHash, artifacts);
  }

  getStoredArtifacts(context: NotebookContext): NotebookStudyArtifacts | undefined {
    return this.store.getStudyArtifacts(context.contextHash);
  }
}
