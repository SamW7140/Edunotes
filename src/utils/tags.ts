const SEPARATOR = '/';

export function canonicalizeTag(tag: string): string {
  let normalized = tag.trim();
  if (!normalized.startsWith('#')) {
    normalized = `#${normalized}`;
  }
  normalized = normalized.replace(/\s+/g, '-');
  return normalized.toLowerCase();
}

export function tagEquals(a: string, b: string): boolean {
  return canonicalizeTag(a) === canonicalizeTag(b);
}

export function stripTagSymbol(tag: string): string {
  const canonical = canonicalizeTag(tag);
  return canonical.slice(1);
}

export function slugify(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s/-]+/g, '')
    .replace(/\s+/g, '-');
}

export function generateTagFromName(name: string, prefix: string): string {
  const trimmedPrefix = prefix.trim();
  const sanitizedPrefix = trimmedPrefix.endsWith(SEPARATOR)
    ? trimmedPrefix
    : `${trimmedPrefix}${SEPARATOR}`;
  const slug = slugify(name);
  return canonicalizeTag(`${sanitizedPrefix}${slug || 'notebook'}`);
}
