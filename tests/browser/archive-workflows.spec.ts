import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { test } from './runtime-test.ts';
import { chooseOption } from './select-field.ts';
import { recoveryCopies } from './recovery-helpers.ts';
import { openProjectArchive, projectArchive, readProject } from '../../lib/project.ts';
import { openWorkspace, reviewSourcePath } from '../../lib/workspace.ts';
import { readFile } from 'node:fs/promises';

const original = '\uFEFF{\r\n "gap":{"$type":"number","$value":8},"extra":{"$type":"number","$value":3}\r\n}\r\n';
async function command(page: Page, name: string) {
  await page.getByRole('banner').getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}
async function saveAs(page: Page) {
  await command(page, 'Save as…'); await page.getByRole('dialog', { name: 'Save as', exact: true }).getByRole('button', { name: 'Project file', exact: true }).click();
}
async function edit(page: Page, before: number, after: number) {
  await command(page, 'Import token changes…');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose file…', exact: true }).click();
  await (await chooser).setFiles({ name: 'changes.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ schemaVersion: 1, changes: [{ path: 'gap', before, after }] })) });
  await page.getByRole('button', { name: 'Apply to workspace', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Review changes', exact: true })).toBeHidden();
}
async function load(page: Page) {
  await page.addInitScript(() => {
    window.showSaveFilePicker = async () => (await navigator.storage.getDirectory()).getFileHandle(localStorage.getItem('save-path') ?? 'work.foundry', { create: true });
  });
  await page.goto('/');
  await page.locator('input[type=file][multiple]').setInputFiles([
    { name: 'base.tokens.json', mimeType: 'application/json', buffer: Buffer.from(original) },
    { name: 'consumer.json', mimeType: 'application/json', buffer: Buffer.from('{"button":{"$type":"number","$value":{"$ref":"base.tokens.json#/gap/$value"}}}') },
  ]);
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('8');
}
async function disk(page: Page, path = 'work.foundry') {
  return Uint8Array.from(await page.evaluate(async name => [...new Uint8Array(await (await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile()).arrayBuffer())], path));
}
async function external(page: Page, bytes: Uint8Array) {
  await page.evaluate(async content => {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle('work.foundry');
    const stream = await handle.createWritable(); await stream.write(Uint8Array.from(content)); await stream.close();
  }, [...bytes]);
}

test('archive moves and external edits reconcile; conflict input and writable destinations survive reload', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Writable handles require Chromium.');
  await load(page); await saveAs(page);
  const status = page.locator('[data-service=project-file] .workspace-status-light');
  await expect(status).toHaveAttribute('data-status', 'good');
  const initial = openProjectArchive(await disk(page)), id = readProject(initial)?.projectId;
  await edit(page, 8, 12);
  const moved = reviewSourcePath(openWorkspace('Library', initial), 'base.tokens.json', 'theme.tokens.json').next.files;
  await external(page, projectArchive('Library', moved.map(file => ({ path: file.path, text: file.text.replace(':3', ':7') }))));
  await command(page, 'Refresh project file');
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('12');
  await expect(page.getByRole('button', { name: 'Value for extra', exact: true })).toHaveText('7');
  await expect(status).toHaveAttribute('data-status', 'pending');
  await command(page, 'Save'); await expect(status).toHaveAttribute('data-status', 'good');
  const saved = openProjectArchive(await disk(page));
  expect(readProject(saved)?.projectId).toBe(id);
  expect(openWorkspace('Library', saved).graph.resolved.get('button')).toBe(12);
  await edit(page, 12, 14);
  await external(page, projectArchive('Library', saved.map(file => ({ path: file.path, text: file.path === 'theme.tokens.json' ? file.text.replace(':12', ':16') : file.text }))));
  await command(page, 'Save');
  const conflict = page.getByRole('dialog', { name: 'Reconcile project file', exact: true });
  await chooseOption(conflict.getByRole('combobox'), { label: 'Keep your draft' });
  await expect.poll(async () => (await recoveryCopies(page)).some(record => record.archiveLocation?.choices?.length)).toBeTruthy();
  await page.reload();
  await page.getByRole('dialog', { name: 'Recover local work', exact: true }).getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(conflict.getByRole('combobox')).toHaveValue('Keep your draft');
  await conflict.getByRole('button', { name: 'Review merged changes', exact: true }).click();
  await page.getByRole('dialog', { name: 'Review changes', exact: true }).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(status).toHaveAttribute('data-status', 'good');
  expect(openWorkspace('Library', openProjectArchive(await disk(page))).graph.resolved.get('button')).toBe(14);
  await page.reload();
  await page.getByRole('dialog', { name: 'Recover local work', exact: true }).getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(status).toHaveAttribute('data-status', 'good');
  await edit(page, 14, 18); await page.keyboard.press('Control+s');
  await expect(status).toHaveAttribute('data-status', 'good');
  expect(openWorkspace('Library', openProjectArchive(await disk(page))).graph.resolved.get('button')).toBe(18);
});

test('another project in a remembered archive cannot be overwritten and Save as preserves the current project', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Writable handles require Chromium.');
  await load(page); await saveAs(page);
  const status = page.locator('[data-service=project-file] .workspace-status-light'); await expect(status).toHaveAttribute('data-status', 'good');
  const id = readProject(openProjectArchive(await disk(page)))?.projectId;
  const other = projectArchive('Other', [{ path: 'tokens.json', text: '{"other":{"$type":"number","$value":99}}' }]);
  await external(page, other); await command(page, 'Save');
  await expect(page.getByRole('status').filter({ hasText: 'another project' })).toBeVisible();
  expect(await disk(page)).toEqual(other);
  await page.evaluate(() => localStorage.setItem('save-path', 'copy.foundry')); await saveAs(page);
  await expect(status).toHaveAttribute('data-status', 'good');
  expect(readProject(openProjectArchive(await disk(page, 'copy.foundry')))?.projectId).toBe(id);
  expect(await disk(page)).toEqual(other);
});

test('Open project attaches the selected archive and Save updates that file', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Writable handles require Chromium.');
  await page.addInitScript(() => {
    window.showOpenFilePicker = async () => [(await (await navigator.storage.getDirectory()).getFileHandle('work.foundry'))];
  });
  await load(page); await saveAs(page);
  const status = page.locator('[data-service=project-file] .workspace-status-light'); await expect(status).toHaveAttribute('data-status', 'good');
  const id = readProject(openProjectArchive(await disk(page)))?.projectId;
  await command(page, 'Open example');
  await expect(status).toHaveCount(0);
  await command(page, 'Open project…');
  await expect(status).toHaveAttribute('data-status', 'good');
  await edit(page, 8, 12); await command(page, 'Save');
  await expect(status).toHaveAttribute('data-status', 'good');
  const files = openProjectArchive(await disk(page));
  expect(readProject(files)?.projectId).toBe(id);
  expect(openWorkspace('Opened', files).graph.resolved.get('button')).toBe(12);
});

test('Save falls back to a complete downloadable copy when writable handles are unavailable', async ({ page }) => {
  await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showDirectoryPicker; });
  await page.goto('/');
  await page.locator('input[type=file][multiple]').setInputFiles({ name: 'tokens.json', mimeType: 'application/json', buffer: Buffer.from(original) });
  await command(page, 'Save');
  const downloading = page.waitForEvent('download');
  await page.getByRole('dialog', { name: 'Save as', exact: true }).getByRole('button', { name: 'Project file', exact: true }).click();
  const download = await downloading;
  const sources = openProjectArchive(await readFile(await download.path()));
  expect(openWorkspace('Downloaded', sources).graph.resolved.get('gap')).toBe(8);
  await expect(page.locator('.workspace-save-state')).toHaveText('Browser copy only');
});

test('remembered file access can be denied and reconnected without losing the browser draft', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Writable handles require Chromium.');
  await page.addInitScript(() => {
    FileSystemHandle.prototype.queryPermission = () => Promise.resolve(localStorage.getItem('file-access') ? 'prompt' : 'granted');
    FileSystemHandle.prototype.requestPermission = () => Promise.resolve(localStorage.getItem('file-access') === 'denied' ? 'denied' : 'granted');
  });
  await load(page); await saveAs(page);
  const status = page.locator('[data-service=project-file] .workspace-status-light'); await expect(status).toHaveAttribute('data-status', 'good');
  await edit(page, 8, 12);
  await expect.poll(async () => (await recoveryCopies(page)).some(record => record.archiveLocation && record.files.some(file => file.text.includes(':12')))).toBe(true);
  await page.evaluate(() => localStorage.setItem('file-access', 'denied')); await page.reload();
  await page.getByRole('dialog', { name: 'Recover local work', exact: true }).getByRole('button', { name: 'Resume', exact: true }).click();
  const reconnect = page.getByRole('button', { name: 'Reconnect', exact: true }); await reconnect.click();
  await expect(reconnect).toBeVisible();
  expect(openWorkspace('Disk', openProjectArchive(await disk(page))).graph.resolved.get('gap')).toBe(8);
  await page.evaluate(() => localStorage.removeItem('file-access')); await reconnect.click();
  await expect(reconnect).toBeHidden();
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('12');
  await command(page, 'Save'); await expect(status).toHaveAttribute('data-status', 'good');
  expect(openWorkspace('Disk', openProjectArchive(await disk(page))).graph.resolved.get('gap')).toBe(12);
});
