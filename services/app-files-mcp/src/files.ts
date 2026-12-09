import {createHash} from 'node:crypto';
import {McpError, invalid} from './errors.js';

/** The only file types an edit may touch. */
export const ALLOWED_EXTENSIONS = ['.tsx', '.ts', '.css', '.json', '.html', '.md'] as const;
export type AllowedExtension = (typeof ALLOWED_EXTENSIONS)[number];

export const MAX_PATH_LENGTH = 240;
export const MAX_SEGMENT_LENGTH = 100;

/** 2 MB of UTF-8 text, the size limit per file. */
export const DEFAULT_MAX_FILE_BYTES = 2 * 1024 * 1024;

export function sha256(content: string): string {
  return createHash('sha256').update(Buffer.from(content, 'utf8')).digest('hex');
}

export function byteLength(content: string): number {
  return Buffer.byteLength(content, 'utf8');
}

function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot).toLowerCase();
}

/**
 * Validates a path relative to the app's own folder and returns it unchanged.
 *
 * Rejected (never silently rewritten): empty paths, absolute paths, Windows drive letters,
 * backslashes, `.`/`..` segments, hidden segments, control characters, over-long segments,
 * anything that is not one of the allowed extensions, and the reserved name `manifest.json`
 * is allowed but `..json` style tricks are not. Because every segment is checked and `.`/`..`
 * are refused outright, a path can never escape the app folder.
 */
export function assertAppPath(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length === 0) throw invalid('path is required');
  if (raw.length > MAX_PATH_LENGTH) throw invalid(`path is longer than ${MAX_PATH_LENGTH} characters`);
  if (raw.trim() !== raw) throw invalid('path must not start or end with whitespace');
  if (/[\u0000-\u001f\u007f]/.test(raw)) throw invalid('path must not contain control characters');
  if (raw.includes('\\')) throw invalid('path must use forward slashes only');
  if (raw.startsWith('/')) throw invalid('path must be relative to the app folder (no leading slash)');
  if (/^[A-Za-z]:/.test(raw)) throw invalid('path must be relative to the app folder (no drive letter)');
  const segments = raw.split('/');
  for (const segment of segments) {
    if (segment === '') throw invalid('path must not contain empty segments');
    if (segment === '.' || segment === '..') throw invalid('path must not contain "." or ".." segments');
    if (segment.length > MAX_SEGMENT_LENGTH) throw invalid(`each path segment must be at most ${MAX_SEGMENT_LENGTH} characters`);
    if (segment.startsWith('.')) throw invalid('path must not contain hidden segments');
  }
  const extension = extensionOf(raw);
  if (!(ALLOWED_EXTENSIONS as readonly string[]).includes(extension)) {
    throw invalid(`only ${ALLOWED_EXTENSIONS.join(', ')} files can be edited (got "${extension || 'no extension'}")`, {
      allowed: ALLOWED_EXTENSIONS
    });
  }
  return raw;
}

/** A glob like `**\/*.tsx` or `Home/*` matched against an app path (no external dependency). */
export function globToRegExp(glob: string): RegExp {
  let source = '';
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob[index]!;
    if (char === '*') {
      if (glob[index + 1] === '*') {
        source += '.*';
        index += 1;
        if (glob[index + 1] === '/') index += 1;
      } else {
        source += '[^/]*';
      }
    } else if (char === '?') {
      source += '[^/]';
    } else {
      source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${source}$`);
}

/** Validates file content, including the per-file size limit. */
export function assertContent(raw: unknown, maxBytes: number): string {
  if (typeof raw !== 'string') throw invalid('content must be a string');
  const size = byteLength(raw);
  if (size > maxBytes) {
    throw new McpError('invalid_request', `file is ${size} bytes; the limit is ${maxBytes} bytes`, { size, limit: maxBytes });
  }
  return raw;
}

export function assertBaseSha(raw: unknown): string {
  if (raw === undefined || raw === null || raw === '') return '';
  if (typeof raw !== 'string' || !/^[a-f0-9]{64}$/.test(raw)) {
    throw invalid('base_sha256 must be the 64-character sha256 of the file you started from (or omit it for a new file)');
  }
  return raw;
}

/** Content sliced by character offsets; the sha always covers the WHOLE file. */
export function sliceContent(content: string, offset: number | undefined, limit: number | undefined) {
  const from = offset ?? 0;
  const size = content.length;
  if (!Number.isInteger(from) || from < 0) throw invalid('offset must be a whole number of characters, 0 or more');
  if (from > size) throw invalid(`offset ${from} is past the end of the file (${size} characters)`);
  const take = limit === undefined ? size - from : limit;
  if (!Number.isInteger(take) || take < 1) throw invalid('limit must be a whole number of characters, 1 or more');
  if (take > 1_000_000) throw invalid('limit must be 1000000 characters or fewer');
  const end = Math.min(size, from + take);
  return {text: content.slice(from, end), offset: from, nextOffset: end < size ? end : null, size, truncated: end < size};
}
