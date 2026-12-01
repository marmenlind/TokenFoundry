import { sha256 } from '@noble/hashes/sha2.js';
import { utf8Bytes } from '../../lib/utf8.ts';
import type { FigmaBundle } from './contract.ts';

export function sourceDigest(files: readonly { path: string; text: string }[]): string {
  if (new Set(files.map(file => file.path)).size !== files.length) throw new Error('Source file paths must be unique before computing a revision.');
  const bytes = utf8Bytes(JSON.stringify(files.toSorted((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)));
  return [...sha256(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
export async function sourceRevision(files: FigmaBundle['files']): Promise<string> { return sourceDigest(files); }

