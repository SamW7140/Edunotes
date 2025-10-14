import { normalizePath, type App } from 'obsidian';
import type { NotebookRepository } from '../notebooks/notebook-repository';
import type { NotebookDefinition } from '../notebooks/types';

export type ExportFormat = 'markdown' | 'json';

interface ExportResult {
  path: string;
}

export class NotebookExporter {
  private readonly app: App;
  private readonly repository: NotebookRepository;
  private readonly exportFolder = 'NotebookLM/exports';

  constructor(app: App, repository: NotebookRepository) {
    this.app = app;
    this.repository = repository;
  }

  async export(notebookId: string, format: ExportFormat): Promise<ExportResult> {
    const notebook = this.requireNotebook(notebookId);
    await this.ensureFolder();

    const fileName = this.buildFileName(notebook, format);
    const path = normalizePath(`${this.exportFolder}/${fileName}`);
    const startedAt = new Date();
    const runRecord = await this.repository.startRun(notebookId, {
      type: 'export',
      startedAt: startedAt.toISOString(),
      format,
      targetPath: path,
    });

    this.app.workspace.trigger('notebooklm:export-started', {
      notebookId,
      format,
      path,
      timestamp: startedAt.toISOString(),
    });

    const contents = format === 'markdown'
      ? this.renderMarkdown(notebook)
      : JSON.stringify(notebook, null, 2);

    try {
      await this.app.vault.adapter.write(path, contents);

      await this.repository.recordExport(notebookId, {
        id: `export_${Date.now().toString(36)}`,
        format,
        path,
        createdAt: startedAt.toISOString(),
      });

      const finishedAt = new Date();
      const notebookWithHistory = await this.repository.completeRun(notebookId, runRecord.id, {
        completedAt: finishedAt.toISOString(),
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        status: 'succeeded',
        targetPath: path,
      });

      this.app.workspace.trigger('notebooklm:export-completed', {
        notebookId,
        format,
        path,
        timestamp: finishedAt.toISOString(),
        notebook: notebookWithHistory,
      });

      return { path };
    } catch (error) {
      const finishedAt = new Date();
      await this.repository.completeRun(notebookId, runRecord.id, {
        completedAt: finishedAt.toISOString(),
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        status: 'failed',
        error: error instanceof Error ? error.message : String(error),
        targetPath: path,
      });
      this.app.workspace.trigger('notebooklm:export-failed', {
        notebookId,
        format,
        path,
        timestamp: finishedAt.toISOString(),
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  private async ensureFolder(): Promise<void> {
    const normalized = normalizePath(this.exportFolder);
    const exists = await this.app.vault.adapter.exists(normalized);
    if (!exists) {
      await this.app.vault.adapter.mkdir(normalized);
    }
  }

  private buildFileName(notebook: NotebookDefinition, format: ExportFormat): string {
    const safeName = notebook.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'notebook';
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const extension = format === 'markdown' ? 'md' : 'json';
    return `${safeName}-${timestamp}.${extension}`;
  }

  private renderMarkdown(notebook: NotebookDefinition): string {
    const lines: string[] = [];
    lines.push(`# ${notebook.name}`);
    if (notebook.description) {
      lines.push('', notebook.description);
    }
    lines.push('', `Tag scope: ${notebook.tag}`);

    if (notebook.analysis.overview) {
      lines.push('', '## Overview', '', notebook.analysis.overview.summary);
      if (notebook.analysis.audioOverview) {
        const audio = notebook.analysis.audioOverview;
        const durationSeconds =
          typeof audio.durationSeconds === 'number' && !Number.isNaN(audio.durationSeconds)
            ? Math.max(0, audio.durationSeconds)
            : null;
        const formattedDuration =
          durationSeconds !== null
            ? ` (${Math.floor(durationSeconds / 60)}:${Math.round(durationSeconds % 60)
                .toString()
                .padStart(2, '0')})`
            : '';
        lines.push('', `Audio overview: ${audio.filePath}${formattedDuration}`);
      }
    }

    if (notebook.analysis.questions.length > 0) {
      lines.push('', '## Study questions');
      notebook.analysis.questions.forEach((question, index) => {
        lines.push('', `${index + 1}. ${question.prompt}`, '', `   ${question.answer}`);
      });
    }

    if (notebook.analysis.flashcards.length > 0) {
      lines.push('', '## Flashcards');
      notebook.analysis.flashcards.forEach((card) => {
        lines.push('', `**Q:** ${card.front}`, `**A:** ${card.back}`);
      });
    }

    if (notebook.analysis.studyGuide) {
      lines.push('', '## Study guide');
      notebook.analysis.studyGuide.sections.forEach((section) => {
        lines.push('', `### ${section.title}`);
        section.bulletPoints.forEach((point) => {
          lines.push(`- ${point}`);
        });
      });
    }

    if (notebook.conversation.length > 0) {
      lines.push('', '## Recent conversation');
      notebook.conversation.slice(-10).forEach((turn) => {
        const prefix = turn.role === 'user' ? 'You' : 'Assistant';
        lines.push('', `**${prefix}:** ${turn.message}`);
      });
    }

    return lines.join('\n');
  }

  private requireNotebook(id: string): NotebookDefinition {
    const notebook = this.repository.findById(id);
    if (!notebook) {
      throw new Error(`Notebook with id ${id} not found.`);
    }
    return notebook;
  }
}
