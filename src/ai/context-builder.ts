import type { App, TFile } from 'obsidian';
import type { NotebookDefinition, NotebookCitation } from '../notebooks/types';

export interface NotebookContextChunk {
  file: TFile;
  heading: string | null;
  content: string;
  length: number;
}

export interface NotebookContext {
  notebook: NotebookDefinition;
  totalLength: number;
  chunks: NotebookContextChunk[];
}

export interface ContextBuildOptions {
  maxCharacters: number;
}

export class ContextBuilder {
  private readonly app: App;

  constructor(app: App) {
    this.app = app;
  }

  async build(notebook: NotebookDefinition, files: TFile[], options: ContextBuildOptions): Promise<NotebookContext> {
    const chunks: NotebookContextChunk[] = [];
    let totalLength = 0;

    for (const file of files) {
      const text = await this.app.vault.cachedRead(file);
      const normalized = text.replace(/\r?\n/g, '\n');
      const segments = this.segment(normalized);
      for (const segment of segments) {
        if (totalLength + segment.length > options.maxCharacters) {
          break;
        }
        chunks.push({
          file,
          heading: this.extractHeading(segment) ?? this.extractHeading(normalized),
          content: segment.trim(),
          length: segment.length,
        });
        totalLength += segment.length;
      }
      if (totalLength >= options.maxCharacters) {
        break;
      }
    }

    return {
      notebook,
      totalLength,
      chunks,
    };
  }

  buildCitations(chunk: NotebookContextChunk): NotebookCitation {
    return {
      filePath: chunk.file.path,
      heading: chunk.heading,
    };
  }

  private segment(text: string): string[] {
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      return [];
    }
    const paragraphs = trimmed.split(/\n{2,}/).map((paragraph) => paragraph.trim()).filter(Boolean);
    if (paragraphs.length <= 1) {
      return [trimmed];
    }
    return paragraphs;
  }

  private extractHeading(text: string): string | null {
    const headingMatch = text.match(/^#+\s+(.+)/m);
    if (headingMatch && headingMatch[1]) {
      return headingMatch[1].trim();
    }
    const sentenceMatch = text.match(/(.+?[.!?])(?:\s|$)/);
    if (sentenceMatch && sentenceMatch[1]) {
      return sentenceMatch[1].trim();
    }
    return null;
  }
}
