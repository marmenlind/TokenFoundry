import { expect } from '@playwright/test';
import { test } from './runtime-test.ts';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { openProjectArchive, parseProject, readProject, projectFile } from '../../lib/project.ts';
import { recoveryCopies } from './recovery-helpers.ts';
import { chooseOption } from './select-field.ts';
import { isRecord, requireValue } from '../../lib/json.ts';
import { isWorkspaceView } from '../../integrations/workspace/model.ts';
import { isBundle } from '../../integrations/figma/contract.ts';

const sources = [
  { path: 'base.tokens.json', text: '\uFEFF{\r\n "gap":{"$type":"number","$value":8},"extra":{"$type":"number","$value":3}\r\n}\r\n' },
  { path: 'component.tokens.json', text: '{"button":{"$type":"number","$value":"{gap}"}}\n' },
];
async function command(page: Page, label: string) {
  await page.getByRole('banner').getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: label, exact: true }).click();
}
async function change(page: Page, before: number, after: number) {
  await command(page, 'Import token changes…');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('dialog', { name: 'Import token changes' }).getByRole('button', { name: 'Choose file…' }).click();
  await (await chooser).setFiles({ name: 'changes.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ schemaVersion: 1, changes: [{ path: 'gap', before, after }] })) });
  await page.getByRole('button', { name: 'Apply to workspace', exact: true }).click();
}
async function reviewSave(page: Page) {
  await page.getByRole('banner').getByRole('button', { name: 'Review changes', exact: true }).click();
  await page.getByRole('button', { name: 'Review and save to folder', exact: true }).click();
  await page.getByRole('dialog', { name: 'Review changes', exact: true }).getByRole('button', { name: 'Save to folder', exact: true }).click();
}

test('multi-file download survives a fresh browser and keeps pending edits and project identity', async ({ page, browser }) => {
  await page.goto('/');
  await page.locator('input[type=file][multiple]:not([aria-label])').setInputFiles(sources.map(file => ({ name: file.path, mimeType: 'application/json', buffer: Buffer.from(file.text) })));
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('8');
  await change(page, 8, 12);
  await expect(page.locator('.workspace-save-state')).toHaveText('Browser copy only');
  await expect(page.locator('[data-service=local] .workspace-status-light')).toHaveAttribute('data-status', 'pending');
  const downloading = page.waitForEvent('download');
  await command(page, 'Download project (.foundry)');
  const file = await downloading;
  const bytes = await readFile(await file.path());
  const downloaded = openProjectArchive(bytes);
  const id = readProject(downloaded)?.projectId;
  expect(id).toBeTruthy();
  expect(downloaded.find(source => source.path === 'base.tokens.json')?.text).toBe(sources[0]?.text.replace('8', '12'));
  await expect(page.getByRole('banner').getByRole('button', { name: 'Review changes', exact: true })).toBeEnabled();
  await expect.poll(async () => (await recoveryCopies(page)).some(record => readProject(record.files)?.projectId === id)).toBe(true);
  const clean = await browser.newContext();
  const fresh = await clean.newPage();
  await fresh.goto('/');
  await fresh.locator('input[type=file][multiple]:not([aria-label])').setInputFiles({ name: file.suggestedFilename(), mimeType: 'application/zip', buffer: bytes });
  await expect(fresh.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('12');
  await expect(fresh.getByRole('button', { name: 'Value for button', exact: true })).toContainText('{gap}');
  await expect(fresh.locator('.workspace-save-state')).toHaveText('Browser copy only');
  await expect(fresh.locator('[data-service=workspace] .workspace-status-light')).toHaveAttribute('data-status', 'bad');
  await expect(fresh.locator('[data-service=figma] .workspace-status-light')).toHaveAttribute('data-status', 'bad');
  expect(new URL(fresh.url()).searchParams.has('workspace')).toBe(false);
  const again = fresh.waitForEvent('download');
  await command(fresh, 'Download project (.foundry)');
  expect(readProject(openProjectArchive(await readFile(await (await again).path())))?.projectId).toBe(id);
  await clean.close();
});

test('live folder saves, loads external edits and reconciles overlapping changes without losing a draft', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Writable folder handles require Chromium.');
  await page.addInitScript(files => {
    window.showSaveFilePicker = async () => (await navigator.storage.getDirectory()).getFileHandle('folder-copy.foundry', { create: true });
    window.showDirectoryPicker = async () => {
      const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('portable', { create: true });
      await Promise.all(files.map(async file => {
        const stream = await (await directory.getFileHandle(file.path, { create: true })).createWritable();
        await stream.write(file.text); await stream.close();
      }));
      return Object.assign(directory, { requestPermission: () => Promise.resolve('granted' as const) });
    };
  }, sources);
  await page.goto('/');
  await command(page, 'Open folder…');
  await expect(page.locator('[data-workspace-name]')).toHaveText('portable');
  await reviewSave(page);
  await expect(page.locator('[data-service=folder] .workspace-status-light')).toHaveAttribute('data-status', 'good');
  await change(page, 8, 12);
  await command(page, 'Save project file as…');
  await expect(page.locator('[data-service=project-file] .workspace-status-light')).toHaveAttribute('data-status', 'good');
  await expect(page.locator('[data-service=folder] .workspace-status-light')).toHaveAttribute('data-status', 'pending');
  const diskWrite = (text: string) => page.evaluate(async content => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('portable');
    const stream = await (await directory.getFileHandle('base.tokens.json')).createWritable();
    await stream.write(content); await stream.close();
  }, text);
  await diskWrite((sources[0]?.text ?? '').replace('8', '16'));
  await command(page, 'Refresh folder');
  const conflict = page.getByRole('dialog', { name: 'Reconcile folder changes', exact: true });
  await expect(conflict).toBeVisible();
  await chooseOption(conflict.getByRole('combobox'), { label: 'Keep your draft' });
  await conflict.getByRole('button', { name: 'Review merged changes', exact: true }).click();
  await expect(conflict).toBeHidden();
  await expect(page.locator('[data-service=folder] .workspace-status-light')).toHaveAttribute('data-status', 'pending');
  await reviewSave(page);
  await expect(page.locator('[data-service=folder] .workspace-status-light')).toHaveAttribute('data-status', 'good');
  const onDisk = await page.evaluate(async () => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('portable');
    return { source: new TextDecoder('utf-8', { ignoreBOM: true }).decode(await (await (await directory.getFileHandle('base.tokens.json')).getFile()).arrayBuffer()),
      manifest: await (await (await directory.getFileHandle('foundry.project.json')).getFile()).text() };
  });
  expect(onDisk.source).toBe(sources[0]?.text.replace('8', '12'));
  expect(readProject([{ path: projectFile, text: onDisk.manifest }, { path: 'base.tokens.json', text: onDisk.source }, requireValue(sources[1], 'component source')])?.projectId).toBeTruthy();
  await diskWrite(onDisk.source.replace('12', '20'));
  await page.evaluate(async text => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('portable');
    const stream = await (await directory.getFileHandle('foundry.project.json')).createWritable();
    await stream.write(text); await stream.close();
  }, JSON.stringify({ ...parseProject(onDisk.manifest), name: 'Renamed on disk' }, null, 2) + '\n');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByRole('navigation', { name: 'Foundry' }).getByRole('button', { name: 'Tokens', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('20');
  await expect(page.locator('[data-workspace-name]')).toHaveText('Renamed on disk');
  await expect(page.locator('[data-service=folder] .workspace-status-light')).toHaveAttribute('data-status', 'good');
});

test('adding sources reviews collisions, preserves the project and can be undone as one edit', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type=file][multiple]').setInputFiles(sources.map(file => ({ name: file.path, mimeType: 'application/json', buffer: Buffer.from(file.text) })));
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('8');
  await expect.poll(async () => (await recoveryCopies(page)).some(record => record.name === 'base.tokens.json')).toBe(true);
  const id = readProject((await recoveryCopies(page)).find(record => record.name === 'base.tokens.json')?.files ?? [])?.projectId;
  const chooser = page.waitForEvent('filechooser');
  await command(page, 'Add tokens…');
  await (await chooser).setFiles([
    { name: 'base.tokens.json', mimeType: 'application/json', buffer: Buffer.from('{"new":{"$type":"number","$value":4}}') },
    { name: 'card.tokens.json', mimeType: 'application/json', buffer: Buffer.from('{"card":{"$type":"number","$value":{"$ref":"base.tokens.json#/new/$value"}}}') },
  ]);
  const importing = page.getByRole('dialog', { name: 'Add token sources', exact: true });
  await chooseOption(importing.getByRole('combobox'), { label: 'Use another path' });
  await importing.getByRole('button', { name: 'Review import', exact: true }).click();
  await page.getByRole('dialog', { name: 'Add token sources', exact: true }).getByRole('button', { name: 'Apply to workspace', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Value for new', exact: true })).toHaveText('4');
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('8');
  await expect.poll(async () => (await recoveryCopies(page)).some(record => readProject(record.files)?.projectId === id && record.files.length === 5)).toBe(true);
  await page.getByRole('banner').getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Undo', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Value for new', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('8');
  await expect.poll(async () => (await recoveryCopies(page)).some(record => readProject(record.files)?.projectId === id && record.files.length === 3)).toBe(true);
});

test('a writable project file has its own receipt and refuses an external overwrite', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Writable file handles require Chromium.');
  await page.addInitScript(() => {
    window.showSaveFilePicker = async () => (await navigator.storage.getDirectory()).getFileHandle('playground.foundry', { create: true });
  });
  await page.goto('/');
  await page.locator('input[type=file][multiple]').setInputFiles(sources.map(file => ({ name: file.path, mimeType: 'application/json', buffer: Buffer.from(file.text) })));
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('8');
  await command(page, 'Save project file as…');
  const status = page.locator('[data-service=project-file] .workspace-status-light');
  await expect(status).toHaveAttribute('data-status', 'good');
  const saved = await page.evaluate(async () => Array.from(new Uint8Array(await (await (await (await navigator.storage.getDirectory()).getFileHandle('playground.foundry')).getFile()).arrayBuffer())));
  const id = readProject(openProjectArchive(Uint8Array.from(saved)))?.projectId;
  expect(id).toBeTruthy();
  await change(page, 8, 12);
  await expect(status).toHaveAttribute('data-status', 'pending');
  await command(page, 'Save project file');
  await expect(status).toHaveAttribute('data-status', 'good');
  const updated = await page.evaluate(async () => Array.from(new Uint8Array(await (await (await (await navigator.storage.getDirectory()).getFileHandle('playground.foundry')).getFile()).arrayBuffer())));
  const project = openProjectArchive(Uint8Array.from(updated));
  expect(readProject(project)?.projectId).toBe(id);
  expect(project.find(file => file.path === 'base.tokens.json')?.text).toBe(sources[0]?.text.replace('8', '12'));
  await page.evaluate(async () => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle('playground.foundry');
    const stream = await handle.createWritable(); await stream.write('external work'); await stream.close();
  });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(status).toHaveAttribute('data-status', 'pending');
  await expect(page.locator('.workspace-save-state')).toHaveText('Project file changed outside Foundry');
  await command(page, 'Save project file');
  await expect(status).toHaveAttribute('data-status', 'bad');
  await expect(page.getByText(/changed outside Foundry/u)).toBeVisible();
  expect(await page.evaluate(async () => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle('playground.foundry');
    return (await handle.getFile()).text();
  })).toBe('external work');
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('12');
});

test('cloud and Figma acknowledge project revisions independently and retain the portable manifest', async ({ page, request }) => {
  await page.goto('/');
  await page.locator('input[type=file][multiple]').setInputFiles(sources.map(file => ({ name: file.path, mimeType: 'application/json', buffer: Buffer.from(file.text) })));
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('8');
  await page.getByRole('navigation', { name: 'Foundry' }).getByRole('button', { name: 'Workspace', exact: true }).click();
  await page.getByRole('button', { name: 'Start shared workspace', exact: true }).click();
  await expect(page.locator('[data-service=workspace] .workspace-status-light')).toHaveAttribute('data-status', 'good');
  const id = new URL(page.url()).searchParams.get('workspace');
  const view: unknown = await (await request.get('/git/workspaces/' + id)).json();
  expect(isWorkspaceView(view)).toBe(true);
  if (!isWorkspaceView(view)) throw new Error('Workspace not saved.');
  const projectId = readProject(view.draft.files)?.projectId;
  expect(projectId).toBeTruthy(); expect(projectId).not.toBe(id);
  const paired: unknown = await (await request.post(`/git/workspaces/${id}/documents`, { headers: { Origin: 'http://127.0.0.1:4319' },
    data: { document: 'portable-library', name: 'Portable library', role: 'library' } })).json();
  if (!isRecord(paired) || typeof paired['connection'] !== 'string') throw new Error('No Figma connection.');
  const connection = new URL(paired['connection']); const headers = { Authorization: 'Bearer ' + connection.hash.slice(1) }; connection.hash = '';
  const bundle: unknown = await (await request.get(connection.href, { headers })).json();
  if (!isBundle(bundle)) throw new Error('Invalid plugin snapshot.');
  expect(readProject(bundle.files)?.projectId).toBe(projectId);
  expect(bundle.files.find(file => file.path === 'base.tokens.json')?.text).toBe(sources[0]?.text);
  const figma = page.locator('[data-service=figma] .workspace-status-light');
  expect((await request.post(connection.href, { headers, data: { action: 'acknowledge', revision: bundle.revision } })).ok()).toBe(true);
  await expect(figma).toHaveAttribute('data-status', 'good');
  await change(page, 8, 12);
  await expect(page.locator('[data-service=workspace] .workspace-status-light')).toHaveAttribute('data-status', 'good');
  await expect(figma).toHaveAttribute('data-status', 'pending');
  const updated: unknown = await (await request.get(connection.href, { headers })).json();
  if (!isBundle(updated)) throw new Error('Invalid updated snapshot.');
  expect(updated.revision).not.toBe(bundle.revision);
  expect(readProject(updated.files)?.projectId).toBe(projectId);
  expect((await request.post(connection.href, { headers, data: { action: 'acknowledge', revision: updated.revision } })).ok()).toBe(true);
  await expect(figma).toHaveAttribute('data-status', 'good');
});

for (const reload of [false, true]) test('an interrupted folder write resumes ' + (reload ? 'after a browser reload' : 'in the same session') + ' without a false conflict', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Writable folder handles require Chromium.');
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('interrupted', { create: true });
      const initial = await (await directory.getFileHandle('z.tokens.json', { create: true })).createWritable();
      await initial.write('{"gap":{"$type":"number","$value":8}}'); await initial.close();
      let failed = false;
      try { await directory.getFileHandle('.failed'); failed = true; } catch { /* First attempt. */ }
      function wrap(handle: FileSystemFileHandle) {
        const create = handle.createWritable.bind(handle);
        return Object.assign(handle, { createWritable: async (options?: FileSystemCreateWritableOptions) => {
          const stream = await create(options); const close = stream.close.bind(stream);
          return Object.assign(stream, { close: async () => {
            if (handle.name === 'new.tokens.json' && !failed) { failed = true; await directory.getFileHandle('.failed', { create: true }); throw new Error('Interrupted source write'); }
            await close();
          } });
        } });
      }
      const iterate = directory[Symbol.asyncIterator].bind(directory);
      const getFile = directory.getFileHandle.bind(directory);
      return Object.assign(directory, {
        requestPermission: () => Promise.resolve('granted' as const),
        getFileHandle: async (name: string, options?: FileSystemGetFileOptions) => wrap(await getFile(name, options)),
        [Symbol.asyncIterator]: async function* () {
          for await (const [name, handle] of iterate()) {
            const entry: [string, FileSystemHandle] = [name, handle.kind === 'file' ? wrap(handle) : handle];
            yield entry;
          }
        },
      });
    };
  });
  await page.goto('/');
  await command(page, 'Open folder…');
  await expect(page.locator('[data-workspace-name]')).toHaveText('interrupted');
  await reviewSave(page);
  await expect(page.locator('[data-service=folder] .workspace-status-light')).toHaveAttribute('data-status', 'good');
  const chooser = page.waitForEvent('filechooser');
  await command(page, 'Add tokens…');
  await (await chooser).setFiles({ name: 'new.tokens.json', mimeType: 'application/json', buffer: Buffer.from('{"new":{"$type":"number","$value":9}}') });
  await page.getByRole('dialog', { name: 'Add token sources', exact: true }).getByRole('button', { name: 'Review import', exact: true }).click();
  await page.getByRole('dialog', { name: 'Add token sources', exact: true }).getByRole('button', { name: 'Apply to workspace', exact: true }).click();
  await reviewSave(page);
  await expect(page.getByText(/Saving stopped partway through/u)).toBeVisible();
  if (reload) {
    await expect.poll(async () => (await recoveryCopies(page)).some(record => record.folderLocation?.write?.created.includes('new.tokens.json'))).toBe(true);
    await page.reload();
    await page.getByRole('dialog', { name: 'Recover local work', exact: true }).getByRole('button', { name: 'Resume', exact: true }).click();
    await expect(page.locator('.workspace-save-state')).toHaveText('Folder access needed');
    await command(page, 'Reconnect folder…');
  }
  const review = page.getByRole('dialog', { name: 'Review changes', exact: true });
  await review.getByRole('button', { name: 'Save to folder', exact: true }).click();
  await expect(review).toBeHidden();
  await expect(page.locator('[data-service=folder] .workspace-status-light')).toHaveAttribute('data-status', 'good');
  const saved = await page.evaluate(async () => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('interrupted');
    return { source: await (await (await directory.getFileHandle('new.tokens.json')).getFile()).text(),
      manifest: await (await (await directory.getFileHandle('foundry.project.json')).getFile()).text() };
  });
  expect(saved.source).toBe('{"new":{"$type":"number","$value":9}}');
  expect(parseProject(saved.manifest).files).toEqual(['new.tokens.json', 'z.tokens.json']);
});
