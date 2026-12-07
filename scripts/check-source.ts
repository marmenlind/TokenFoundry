import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const generated = new Set([
  '.git',
  'dist',
  'node_modules',
  '.wrangler',
  'test-results',
  'tmp',
  'figma/dist',
  'sources/originals',
  'kmp/.gradle',
  'kmp/.kotlin',
  'kmp/.wrangler',
  'kmp/test-results',
  'kmp/build',
  'kmp/app/build',
]);
const generatedModuleBuild = /^kmp\/(?:core|feature)\/[^/]+\/build$/u;
const code = /\.(?:[cm]?[jt]s|[jt]sx|astro)$/u;
const suppressed = /(?:\/\/|\/\*|<!--)\s*(?:(?:oxlint|eslint)-disable\b|@ts-(?:ignore|nocheck|expect-error)\b)/u;

async function check(folder: string): Promise<void> {
  const entries = await readdir(folder || '.', { withFileTypes: true });
  await Promise.all(entries.map(async entry => {
    const path = join(folder, entry.name);
    const normalizedPath = path.replaceAll('\\', '/');
    if (generated.has(normalizedPath) || generatedModuleBuild.test(normalizedPath)) return;
    if (entry.isDirectory()) {
      await check(path);
    } else if (entry.isFile() && code.test(normalizedPath)) {
      const contents = await readFile(path, 'utf8');
      if (suppressed.test(contents)) {
        throw new Error('Type or lint suppression is forbidden in ' + path + '.');
      }
    }
  }));
}

await check('');
