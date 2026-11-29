import { build } from 'vite';
import { mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

async function files(directory: string, prefix = ''): Promise<string[]> {
  const entries = await readdir(join(directory, prefix), { withFileTypes: true });
  return (await Promise.all(entries.map(async entry => {
    const path = join(prefix, entry.name);
    return entry.isDirectory() ? files(directory, path) : [path];
  }))).flat();
}

const output = resolve('dist');
const temporary = resolve('.wrangler');
await mkdir(temporary, { recursive: true });
const staging = await mkdtemp(join(temporary, 'web-build-'));
if (dirname(staging) !== temporary) throw new Error('The build staging directory is outside its temporary parent.');
try {
  await build({ build: { outDir: staging } });
  const built = await files(staging);
  if (!built.includes('index.html')) throw new Error('The frontend build has no index.html.');
  await mkdir(output, { recursive: true });
  // Keep the served directory and its watchers intact. Publish the entry point
  // only after its assets are ready; each rename replaces a complete file.
  await Promise.all(built.filter(path => path !== 'index.html').map(async path => {
    await mkdir(dirname(join(output, path)), { recursive: true });
    await rename(join(staging, path), join(output, path));
  }));
  await rename(join(staging, 'index.html'), join(output, 'index.html'));
  const retained = new Set(built);
  await Promise.all((await files(output)).filter(path => !retained.has(path)).map(path => rm(join(output, path))));
} finally {
  await rm(staging, { recursive: true, force: true });
}
