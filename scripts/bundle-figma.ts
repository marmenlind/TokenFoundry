import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { strToU8, zipSync } from 'fflate';

const readme = `TokenFoundry Figma Plugin
=========================

Use alongside the hosted web app: https://foundry.lindstruct.com

Quick setup in Figma Desktop (local manifest import):
1. Unzip this folder to a permanent location (or a synced cloud folder if sharing with a team).
2. Open Figma Desktop (browser Figma does not support local manifest imports).
3. Run: Plugins -> Development -> Import plugin from manifest...
4. Select manifest.json inside this folder.

Once imported, TokenFoundry appears under Plugins -> Development -> TokenFoundry.
If you place this folder in a synced drive (OneDrive, Google Drive, Dropbox, SharePoint),
replacing manifest.json, code.js, and ui.html updates the plugin automatically on next open.
`;

const sourceDir = resolve('figma/dist');
const required = ['manifest.json', 'code.js', 'ui.html'] as const;
const fileEntries = await Promise.all(required.map(async (name) => {
  const bytes = await readFile(resolve(sourceDir, name)).catch(() => {
    throw new Error(`Missing ${name} in figma/dist/. Run npm run build:figma first.`);
  });
  return [`tokenfoundry-figma-plugin/${name}`, new Uint8Array(bytes)] as const;
}));
const entries: Record<string, Uint8Array> = {
  'tokenfoundry-figma-plugin/README.txt': strToU8(readme),
  ...Object.fromEntries(fileEntries),
};

const outPath = resolve('dist/tokenfoundry-figma-plugin.zip');
await mkdir(dirname(outPath), { recursive: true });
await writeFile(outPath, zipSync(entries, { level: 9 }));
console.log('Bundled ' + outPath);
