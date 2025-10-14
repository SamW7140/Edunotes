import type { App, CachedMetadata, TFile } from 'obsidian';
import { canonicalizeTag, tagEquals } from '../utils/tags';
import type { NotebookTagPreview } from '../notebooks/types';

export interface TagMatchDescriptor {
  file: TFile;
  matchedTag: string;
  excerpt: string | null;
  metadataReady: boolean;
}

export class TagIndexer {
  private readonly app: App;

  constructor(app: App) {
    this.app = app;
  }

  getFilesForTag(tag: string): TFile[] {
    const target = canonicalizeTag(tag);
    return this.app
      .vault
      .getMarkdownFiles()
      .filter((file) => this.fileHasTag(file, target));
  }

  fileMatchesTag(file: TFile, tag: string): boolean {
    const target = canonicalizeTag(tag);
    return this.fileHasTag(file, target);
  }

  getTagsForFile(file: TFile): string[] {
    const cache = this.app.metadataCache.getFileCache(file);
    return this.collectTags(cache);
  }

  getTagsFromCache(cache: CachedMetadata | null | undefined): string[] {
    return this.collectTags(cache ?? null);
  }

  describeTag(tag: string): TagMatchDescriptor[] {
    const target = canonicalizeTag(tag);
    return this.app
      .vault
      .getMarkdownFiles()
      .filter((file) => this.fileHasTag(file, target))
      .map((file): TagMatchDescriptor => {
        const cache = this.app.metadataCache.getFileCache(file);
        return {
          file,
          matchedTag: cache ? this.getMatchingTag(cache, tag) ?? target : target,
          excerpt: this.resolveExcerpt(cache),
          metadataReady: Boolean(cache),
        };
      });
  }

  buildPreview(tag: string, limit = 20): NotebookTagPreview[] {
    const matches: NotebookTagPreview[] = [];
    for (const descriptor of this.describeTag(tag)) {
      if (matches.length >= limit) {
        break;
      }
      matches.push({
        file: descriptor.file,
        matchedTag: descriptor.matchedTag,
        excerpt: descriptor.excerpt,
      });
    }
    return matches;
  }

  private fileHasTag(file: TFile, target: string): boolean {
    const tags = this.getTagsForFile(file);
    return tags.some((tag) => tag === target);
  }

  private collectTags(cache: CachedMetadata | null): string[] {
    const tags = new Set<string>();

    if (!cache) {
      return [];
    }

    if (cache.tags) {
      for (const entry of cache.tags) {
        if (entry.tag) {
          tags.add(canonicalizeTag(entry.tag));
        }
      }
    }

    const frontmatter = cache.frontmatter;
    if (frontmatter) {
      const fmTags = frontmatter.tags ?? frontmatter.tag;
      if (typeof fmTags === 'string') {
        fmTags
          .split(/[,\s]+/)
          .filter(Boolean)
          .map(canonicalizeTag)
          .forEach((tag) => tags.add(tag));
      } else if (Array.isArray(fmTags)) {
        fmTags
          .filter((tag): tag is string => typeof tag === 'string')
          .map(canonicalizeTag)
          .forEach((tag) => tags.add(tag));
      }
    }

    return Array.from(tags);
  }

  private getMatchingTag(cache: CachedMetadata, input: string): string | null {
    const candidate = canonicalizeTag(input);
    const tags = this.collectTags(cache);
    return tags.find((tag) => tagEquals(tag, candidate)) ?? null;
  }

  private resolveExcerpt(cache: CachedMetadata | null): string | null {
    if (!cache) {
      return null;
    }

    if (cache.frontmatter && typeof cache.frontmatter.title === 'string') {
      return cache.frontmatter.title;
    }

    if (cache.headings && cache.headings.length > 0) {
      return cache.headings[0].heading;
    }

    return null;
  }
}
