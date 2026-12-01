import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { test } from './runtime-test.ts';
import { recoveryCopies } from './recovery-helpers.ts';
import { closeProject, folderAction, openProject, projectPage, tokensPage } from './project-actions.ts';
import { chooseOption } from './select-field.ts';
import { githubFixture, installGitWorker } from './git-worker-harness.ts';
import { openProjectArchive, readProject } from '../../lib/project.ts';
import { readRecoveryExport } from '../../editor/lib/recovery.ts';
import { isRecord, requireValue } from '../../lib/json.ts';
import { isBundle } from '../../integrations/figma/contract.ts';

const sources = [
  { path: 'base.tokens.json', text: '\uFEFF{\r\n "gap":{"$type":"number","$value":8},"extra":{"$type":"number","$value":3}\r\n}\r\n' },
  { path: 'component.tokens.json', text: '{"button":{"$type":"number","$value":"{gap}"}}\n' },
];
const original = requireValue(sources[0], 'base source').text;
const changed = (value: number) => original.replace('"$value":8', '"$value":' + value);
async function command(page: Page, label: string) {
  await page.getByRole('banner').getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: label, exact: true }).click();
}
async function openSources(page: Page) {
  await page.goto('/');
  await page.locator('input[type=file][multiple]').setInputFiles(sources.map(file => ({ name: file.path, mimeType: 'application/json', buffer: Buffer.from(file.text) })));
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('8');
}
async function edit(page: Page, value: number) {
  await tokensPage(page);
  await page.getByRole('button', { name: 'Value for gap', exact: true }).dblclick();
  await page.getByRole('textbox', { name: 'Token value', exact: true }).fill(String(value));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText(String(value));
}
async function savedSource(page: Page) {
  return (await recoveryCopies(page))[0]?.files.find(file => file.path === 'base.tokens.json')?.text;
}
async function saveFolder(page: Page) {
  await page.getByRole('banner').getByRole('button', { name: 'Review changes', exact: true }).click();
  await page.getByRole('button', { name: 'Review and save to folder', exact: true }).click();
  await page.getByRole('dialog', { name: 'Review changes', exact: true }).getByRole('button', { name: 'Save to folder', exact: true }).click();
}

test('create, import and edit retain exact sources after close, resume and reload', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const create = page.getByRole('dialog', { name: 'Create project', exact: true });
  await create.getByRole('textbox', { name: 'Project name', exact: true }).fill('Critical kit');
  await create.getByRole('button', { name: 'Create', exact: true }).click();
  const choosing = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import files', exact: true }).click();
  await (await choosing).setFiles(sources.map(file => ({ name: file.path, mimeType: 'application/json', buffer: Buffer.from(file.text) })));
  const adding = page.getByRole('dialog', { name: 'Add token sources', exact: true });
  await adding.getByRole('button', { name: 'Review import', exact: true }).click();
  await adding.getByRole('button', { name: 'Apply to project', exact: true }).click();
  await edit(page, 12);
  await expect.poll(() => savedSource(page)).toBe(changed(12));
  const importing = page.waitForEvent('filechooser');
  await command(page, 'Add tokens…');
  await (await importing).setFiles({ name: 'base.tokens.json', mimeType: 'application/json', buffer: Buffer.from('{"gap":{"$type":"number","$value":16}}') });
  const merging = page.getByRole('dialog', { name: 'Add token sources', exact: true });
  await chooseOption(merging.getByRole('combobox', { name: 'Import base.tokens.json', exact: true }), { label: 'Merge tokens' });
  await merging.getByRole('button', { name: 'Review import', exact: true }).click();
  const conflicts = page.getByRole('dialog', { name: 'Reconcile imported tokens', exact: true });
  await chooseOption(conflicts.getByRole('combobox'), { label: 'Use import definition' });
  await conflicts.getByRole('button', { name: 'Review merged changes', exact: true }).click();
  await page.getByRole('dialog', { name: 'Add token sources', exact: true }).getByRole('button', { name: 'Apply to project', exact: true }).click();
  await expect.poll(() => savedSource(page)).toBe(changed(16));
  await closeProject(page);
  await page.getByRole('button', { name: 'Critical kit', exact: true }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('16');
  expect(await savedSource(page)).toBe(changed(16));
});

test('a portable download opens in a fresh browser with source bytes and identity intact', async ({ page, browser }) => {
  await openSources(page); await edit(page, 12);
  const downloading = page.waitForEvent('download');
  await command(page, 'Download project…');
  const download = await downloading, bytes = await readFile(await download.path());
  expect(download.suggestedFilename()).toBe('base.tokens.json.zip');
  expect(Object.keys(unzipSync(bytes)).every(path => path.startsWith('base.tokens.json/'))).toBe(true);
  const files = openProjectArchive(bytes), identity = readProject(files)?.projectId;
  expect(identity).toBeTruthy();
  expect(files.find(file => file.path === 'base.tokens.json')?.text).toBe(changed(12));
  const context = await browser.newContext(), fresh = await context.newPage();
  try {
    await fresh.goto('/');
    await fresh.locator('input[type=file][multiple]').setInputFiles({ name: download.suggestedFilename(), mimeType: 'application/zip', buffer: bytes });
    await expect(fresh.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('12');
    await expect(fresh.getByRole('button', { name: 'Value for button', exact: true })).toContainText('{gap}');
    await expect.poll(async () => readProject((await recoveryCopies(fresh))[0]?.files ?? [])?.projectId).toBe(identity);
    const copy = requireValue((await recoveryCopies(fresh))[0], 'imported project');
    expect(copy.github ?? copy.shared ?? copy.folder).toBeFalsy();
  } finally { await context.close(); }
  async function roundTripChanges(format: 'json' | 'patch') {
    const transferring = page.waitForEvent('download');
    await command(page, format === 'json' ? 'Export JSON changes (.json)' : 'Export patch (.patch)');
    const transfer = await transferring, content = await readFile(await transfer.path());
    const changeContext = await browser.newContext(), receiving = await changeContext.newPage();
    try {
      await openSources(receiving);
      await command(receiving, 'Import token changes…');
      const choosing = receiving.waitForEvent('filechooser');
      await receiving.getByRole('dialog', { name: 'Import token changes', exact: true }).getByRole('button', { name: 'Choose file…', exact: true }).click();
      await (await choosing).setFiles({ name: transfer.suggestedFilename(), mimeType: format === 'json' ? 'application/json' : 'text/plain', buffer: content });
      const pending = receiving.getByRole('dialog', { name: format === 'json' ? 'Review value changes' : 'Review changes', exact: true });
      await expect(pending).toBeVisible();
      await expect.poll(() => savedSource(receiving)).toBe(original);
      await pending.getByRole('button', { name: 'Apply to project', exact: true }).click();
      await expect.poll(() => savedSource(receiving)).toBe(changed(12));
      await expect(receiving.getByRole('button', { name: 'Value for extra', exact: true })).toHaveText('3');
    } finally { await changeContext.close(); }
  }
  await roundTripChanges('json');
  await roundTripChanges('patch');
});

test('folder conflict review preserves disk changes until the chosen draft is saved', async ({ page }) => {
  await page.addInitScript(files => {
    window.showDirectoryPicker = async () => {
      const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('critical-folder', { create: true });
      await Promise.all(files.map(async file => {
        const stream = await (await directory.getFileHandle(file.path, { create: true })).createWritable();
        await stream.write(file.text); await stream.close();
      }));
      const git = await directory.getDirectoryHandle('.git', { create: true });
      const config = await (await git.getFileHandle('config', { create: true })).createWritable();
      await config.write('[core]\nrepositoryformatversion = 0\n'); await config.close();
      return Object.assign(directory, { requestPermission: () => Promise.resolve('granted' as const) });
    };
  }, sources);
  await page.goto('/'); await openProject(page, 'folder'); await saveFolder(page);
  await tokensPage(page); await edit(page, 12);
  await page.evaluate(async text => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('critical-folder');
    const stream = await (await folder.getFileHandle('base.tokens.json')).createWritable();
    await stream.write(text); await stream.close();
  }, changed(16));
  const disk = () => page.evaluate(async () => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('critical-folder');
    return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await (await (await folder.getFileHandle('base.tokens.json')).getFile()).arrayBuffer());
  });
  await folderAction(page, 'Check for updates');
  const conflict = page.getByRole('dialog', { name: 'Reconcile folder changes', exact: true });
  await expect(conflict).toBeVisible();
  expect(await disk()).toBe(changed(16));
  await chooseOption(conflict.getByRole('combobox'), { label: 'Keep your draft' });
  await conflict.getByRole('button', { name: 'Review merged changes', exact: true }).click();
  await expect(conflict).toBeHidden();
  await saveFolder(page);
  await expect.poll(disk).toBe(changed(12));
  await projectPage(page);
  await page.getByRole('region', { name: 'Cloud storage', exact: true }).getByRole('button', { name: 'Connect', exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('workspace')).toBeTruthy();
  const cloud = new URL(page.url()).searchParams.get('workspace');
  await page.getByRole('region', { name: 'Project folder', exact: true }).getByRole('button', { name: 'Folder actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Disconnect folder', exact: true }).click();
  await expect.poll(async () => (await recoveryCopies(page))[0]?.folder).toBe(false);
  expect((await recoveryCopies(page))[0]?.folderLocation).toBeUndefined();
  await page.reload(); await tokensPage(page);
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('12');
  expect(new URL(page.url()).searchParams.get('workspace')).toBe(cloud);
  expect(await disk()).toBe(changed(12));
  expect(await page.evaluate(async () => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('critical-folder');
    return (await (await (await folder.getDirectoryHandle('.git')).getFileHandle('config')).getFile()).text();
  })).toBe('[core]\nrepositoryformatversion = 0\n');
  await projectPage(page);
  await expect(page.getByRole('region', { name: 'Project folder', exact: true })).toContainText('Not connected');
});

test('cloud edits reach an authorized Figma connection without flattening sources', async ({ page, request }) => {
  await openSources(page);
  await page.getByRole('navigation', { name: 'Foundry' }).getByRole('button', { name: 'Figma', exact: true }).click();
  await page.getByRole('button', { name: 'Connect Figma', exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('workspace')).toBeTruthy();
  const id = new URL(page.url()).searchParams.get('workspace');
  const code = page.getByRole('textbox', { name: 'One-time pairing code', exact: true });
  await expect(code).not.toHaveValue('');
  const invite = new URL(await code.inputValue()), secret = invite.hash.slice(1); invite.hash = '';
  const paired: unknown = await (await request.post(invite.href, { headers: { Authorization: 'Bearer ' + secret },
    data: { document: 'critical-library', name: 'Critical library' } })).json();
  if (!isRecord(paired) || typeof paired['connection'] !== 'string') throw new Error('Missing Figma connection');
  const connection = new URL(paired['connection']), headers = { Authorization: 'Bearer ' + connection.hash.slice(1) }; connection.hash = '';
  const snapshot: unknown = await (await request.get(connection.href, { headers })).json();
  if (!isBundle(snapshot)) throw new Error('Invalid Figma snapshot');
  expect(snapshot.files.find(file => file.path === 'base.tokens.json')?.text).toBe(original);
  const identity = readProject(snapshot.files)?.projectId;
  expect(identity).toBeTruthy();
  const cloudView: unknown = await (await request.get('/git/workspaces/' + id)).json();
  expect(isRecord(cloudView) && isRecord(cloudView['access']) && cloudView['access']['kind']).toBe('account');
  await tokensPage(page); await edit(page, 12);
  await expect.poll(async () => {
    const next: unknown = await (await request.get(connection.href, { headers })).json();
    return isBundle(next) && readProject(next.files)?.projectId === identity && next.files.find(file => file.path === 'base.tokens.json')?.text === changed(12);
  }).toBe(true);
  expect([401, 403]).toContain((await request.get(connection.href)).status());
});

test('Git saves update one request and republish after merge without losing local or upstream edits', async ({ page }) => {
  const git = githubFixture();
  let pause: Promise<void> | undefined;
  const initial = new Map(requireValue(git.commits.get(requireValue(git.refs.get('main'), 'main')), 'initial files'));
  initial.set('base.tokens.json', original); git.advance('main', initial);
  await installGitWorker(page, async (input, options) => { await pause; return git.transport(input, options); });
  let sessionUnavailable = true;
  await page.route('**/git/session', route => sessionUnavailable ? route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: 'Route not found.' }) }) : route.fallback());
  await page.goto('/'); await openProject(page, 'github');
  const opening = page.getByRole('dialog', { name: 'Open GitHub repository', exact: true });
  await expect(opening.getByRole('link', { name: 'Sign in to GitHub', exact: true })).toHaveAttribute('href', '/git/sign-in');
  sessionUnavailable = false;
  await opening.getByRole('button', { name: 'Retry', exact: true }).click();
  await page.getByRole('button', { name: 'Open repository', exact: true }).click();
  async function publish(update: boolean) {
    await page.getByRole('banner').getByRole('button', { name: 'Review changes', exact: true }).click();
    await page.getByRole('button', { name: update ? 'Review and update pull request' : 'Review and create pull request', exact: true }).click();
    const review = page.getByRole('dialog', { name: 'Review changes', exact: true });
    await review.getByRole('button', { name: update ? 'Update pull request' : 'Create pull request', exact: true }).click();
    await expect(review).toBeHidden();
  }
  await edit(page, 12); await publish(false);
  const branch = requireValue([...git.pulls.keys()][0], 'first request');
  await edit(page, 14); await publish(true); expect(git.pulls.size).toBe(1);
  expect(git.commits.get(requireValue(git.refs.get(branch), 'head'))?.get('base.tokens.json')).toBe(changed(14));
  git.finish(branch, true);
  const upstream = new Map(requireValue(git.commits.get(requireValue(git.refs.get('main'), 'main')), 'upstream files'));
  upstream.set('base.tokens.json', changed(14).replace('"$value":3', '"$value":5')); git.advance('main', upstream);
  await edit(page, 17); await projectPage(page);
  const held = Promise.withResolvers<void>(); pause = held.promise;
  await page.getByRole('region', { name: 'GitHub', exact: true }).getByRole('button', { name: 'Check for updates', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Foundry' }).getByRole('button', { name: 'Tokens', exact: true })).toBeEnabled({ timeout: 1000 });
  await edit(page, 19);
  await page.getByRole('button', { name: 'Value for gap', exact: true }).dblclick();
  const field = page.getByRole('textbox', { name: 'Token value', exact: true });
  await field.fill('21');
  const refreshed = page.waitForResponse(response => new URL(response.url()).pathname === '/git/open');
  held.resolve(); pause = undefined;
  await refreshed;
  await expect(field).toHaveValue('21');
  await page.keyboard.press('Enter');
  await tokensPage(page);
  await expect(page.getByRole('button', { name: 'Value for extra', exact: true })).toHaveText('5');
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('21');
  await publish(false);
  const next = requireValue([...git.pulls.keys()][0], 'new request'); expect(next).not.toBe(branch);
  const files = requireValue(git.commits.get(requireValue(git.refs.get(next), 'new head')), 'published files');
  expect(files.get('base.tokens.json')).toBe(changed(21).replace('"$value":3', '"$value":5'));
  expect(files.get('unrelated.txt')).toBe('Keep this file\n');
  await projectPage(page);
  const closing = Promise.withResolvers<void>(); pause = closing.promise;
  await page.getByRole('region', { name: 'GitHub', exact: true }).getByRole('button', { name: 'Check for updates', exact: true }).click();
  await closeProject(page);
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  const create = page.getByRole('dialog', { name: 'Create project', exact: true });
  await create.getByRole('textbox', { name: 'Project name', exact: true }).fill('Next project');
  await create.getByRole('button', { name: 'Create', exact: true }).click();
  const oldResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/git/open');
  closing.resolve(); pause = undefined; await oldResponse;
  await expect(page.locator('[data-workspace-name]')).toHaveText('Next project');
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveCount(0);
});

test('storage failure keeps edits downloadable and recoverable in a fresh browser', async ({ page, browser }) => {
  await page.addInitScript(() => {
    Object.defineProperty(IDBObjectStore.prototype, 'put', { value: () => { throw new DOMException('Storage full', 'QuotaExceededError'); } });
  });
  await openSources(page); await edit(page, 12);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download recovery copy', exact: true }).click();
  const text = await readFile(await (await downloading).path(), 'utf8');
  expect(readRecoveryExport(text).files.find(file => file.path === 'base.tokens.json')?.text).toBe(changed(12));
  const context = await browser.newContext(), fresh = await context.newPage();
  try {
    await fresh.goto('/');
    await fresh.locator('input[type=file][multiple]').setInputFiles({ name: 'recovery.json', mimeType: 'application/json', buffer: Buffer.from(text) });
    await expect(fresh.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('12');
  } finally { await context.close(); }
});

test('a stale tab cannot overwrite the newer browser copy and can download its own edits', async ({ page, context }) => {
  await openSources(page); await edit(page, 12);
  await expect.poll(() => savedSource(page)).toBe(changed(12));
  const second = await context.newPage(); await second.goto(page.url());
  await expect(second.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('12');
  await edit(page, 16); await expect.poll(() => savedSource(page)).toBe(changed(16));
  await edit(second, 20);
  await expect(second.getByRole('status').filter({ hasText: 'This recovery copy changed in another tab.' })).toBeVisible();
  expect(await savedSource(second)).toBe(changed(16));
  const downloading = second.waitForEvent('download');
  await second.getByRole('button', { name: 'Download recovery copy', exact: true }).click();
  const text = await readFile(await (await downloading).path(), 'utf8');
  expect(readRecoveryExport(text).files.find(file => file.path === 'base.tokens.json')?.text).toBe(changed(20));
});
