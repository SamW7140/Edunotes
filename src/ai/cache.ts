import type { NotebookDefinition } from '../notebooks/types';
import type { NotebookContext } from './context-builder';

export class NotebookAiCache {
  static buildContextHash(context: NotebookContext): string {
    const parts = context.chunks.map((chunk) => `${chunk.file.path}::${chunk.heading ?? ''}::${chunk.length}`);
    const joined = parts.join('|');
    return hashString(joined);
  }

  static isOverviewFresh(notebook: NotebookDefinition, contextHash: string): boolean {
    return notebook.analysis.overview?.contextHash === contextHash;
  }

  static isAudioOverviewFresh(notebook: NotebookDefinition, contextHash: string): boolean {
    const audio = notebook.analysis.audioOverview;
    return !!audio && audio.contextHash === contextHash;
  }
}

function hashString(input: string): string {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}
