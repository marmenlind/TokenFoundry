import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { test } from './runtime-test.ts';
import { recoveryCopies } from './recovery-helpers.ts';
import { githubFixture, installGitWorker, liveGitTransport } from './git-worker-harness.ts';
import { isRecord, requireValue } from '../../lib/json.ts';
import { parseProject, projectSources, readProject } from '../../lib/project.ts';
import { chooseOption } from './select-field.ts';
import { checkoutFolder, forgetCheckoutHandle } from './checkout-folder.ts';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const original = '\uFEFF{\r\n "gap":{"$type":"number","$value":8}\r\n}\r\n';
async function command(page: Page, label: string) {
  await page.getByRole('banner').getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: label, exact: true }).click();
}
async function saveFolder(page: Page) {
  await command(page, 'Save as…');
  await page.getByRole('dialog', { name: 'Save as', exact: true }).getByRole('button', { name: 'Folder', exact: true }).click();
}
async function load(page: Page) {
  await page.goto('/');
  await page.locator('input[type=file][multiple]').setInputFiles({ name: 'base.tokens.json', mimeType: 'application/json', buffer: Buffer.from(original) });
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('8');
}
async function edit(page: Page, before: number, after: number) {
  await command(page, 'Import token changes…');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose file…', exact: true }).click();
  await (await chooser).setFiles({ name: 'change.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ schemaVersion: 1, changes: [{ path: 'gap', before, after }] })) });
  await page.getByRole('button', { name: 'Apply to workspace', exact: true }).click();
}
async function chooseGit(page: Page, root: string, empty: boolean) {
  await page.getByRole('navigation', { name: 'Foundry' }).getByRole('button', { name: 'Workspace', exact: true }).click();
  await page.getByRole('button', { name: 'Save project to GitHub', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Save project to GitHub', exact: true });
  await dialog.getByRole('textbox', { name: 'Token folder', exact: true }).fill(root);
  await dialog.getByRole('button', { name: 'Review destination', exact: true }).click();
  if (empty) await dialog.getByRole('button', { name: 'Initialize repository', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Review changes', exact: true })).toBeVisible();
}

test('an external rename plus rewrite can be matched and merged with the browser draft', async ({ page }) => {
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => Object.assign(await (await navigator.storage.getDirectory()).getDirectoryHandle('moves', { create: true }), {
      requestPermission: () => Promise.resolve('granted' as const),
    });
  });
  await load(page); await saveFolder(page);
  await page.getByRole('button', { name: 'Save to folder', exact: true }).click();
  await expect(page.locator('[data-service=folder] .workspace-status-light')).toHaveAttribute('data-status', 'good');
  const before = await page.evaluate(async () => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('moves');
    return (await (await directory.getFileHandle('foundry.project.json')).getFile()).text();
  });
  await edit(page, 8, 12);
  await page.evaluate(async () => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('moves');
    const stream = await (await directory.getFileHandle('theme.tokens.json', { create: true })).createWritable();
    await stream.write('{"gap":{"$type":"number","$value":8},"extra":{"$type":"number","$value":5}}'); await stream.close();
    await directory.removeEntry('base.tokens.json');
  });
  await command(page, 'Refresh folder');
  const moves = page.getByRole('dialog', { name: 'Review source moves', exact: true });
  await chooseOption(moves.getByRole('combobox'), { label: 'theme.tokens.json' });
  await moves.getByRole('button', { name: 'Review changes', exact: true }).click();
  await expect(moves).toBeHidden();
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('12');
  await expect(page.getByRole('button', { name: 'Value for extra', exact: true })).toHaveText('5');
  await command(page, 'Save to folder'); await page.getByRole('button', { name: 'Save to folder', exact: true }).click();
  await expect(page.locator('[data-service=folder] .workspace-status-light')).toHaveAttribute('data-status', 'good');
  const after = await page.evaluate(async () => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('moves');
    return (await (await directory.getFileHandle('foundry.project.json')).getFile()).text();
  });
  expect(parseProject(after).sourceIds['theme.tokens.json']).toBe(parseProject(before).sourceIds['base.tokens.json']);
});

for (const empty of [false, true]) test('save current project to ' + (empty ? 'an initialized empty Git repository' : 'a new Git subfolder') + ' and update its existing merge request', async ({ page }) => {
  const git = githubFixture(empty); await installGitWorker(page, git.transport);
  await load(page); await edit(page, 8, 12);
  await chooseGit(page, 'design/tokens', empty);
  await page.getByRole('dialog', { name: 'Review changes', exact: true }).getByRole('button', { name: 'Create merge request', exact: true }).click();
  await expect(page.getByRole('link', { name: 'View merge request', exact: true })).toBeVisible();
  expect(git.pulls.size).toBe(1);
  const branch = requireValue([...git.pulls.keys()][0], 'proposal branch');
  const first = requireValue(git.commits.get(requireValue(git.refs.get(branch), 'commit')), 'sources');
  expect(first.get('design/tokens/base.tokens.json')).toBe(original.replace('8', '12'));
  const manifest = first.get('design/tokens/foundry.project.json'); expect(manifest).toBeTruthy();
  const before = readProject([...first].filter(([path]) => path.startsWith('design/tokens/')).map(([path, text]) => ({ path, text })))?.projectId;
  expect(first.get(empty ? '.gitkeep' : 'unrelated.txt')).toBe(empty ? '' : 'Keep this file\n');
  await edit(page, 12, 14);
  await page.getByRole('banner').getByRole('button', { name: 'Review changes', exact: true }).click();
  await page.getByRole('button', { name: 'Review and update merge request', exact: true }).click();
  await page.getByRole('dialog', { name: 'Review changes', exact: true }).getByRole('button', { name: 'Update merge request', exact: true }).click();
  await expect(page.getByRole('link', { name: 'View merge request', exact: true })).toBeVisible();
  expect(git.pulls.size).toBe(1);
  const after = requireValue(git.commits.get(requireValue(git.refs.get(branch), 'updated commit')), 'sources');
  expect(after.get('design/tokens/base.tokens.json')).toBe(original.replace('8', '14'));
  expect(after.get('design/tokens/foundry.project.json')).toBe(manifest);
  expect(before).toBeTruthy(); expect(git.initializations()).toBe(empty ? 1 : 0);
});

test('save current project to a folder, keep unrelated files, reconcile external membership and resume after reload', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Writable handles require Chromium.');
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => {
      const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('destination', { create: true });
      try { await directory.getFileHandle('.seeded'); } catch {
        await Promise.all([['.seeded', ''], ['unrelated.tokens.json', '{"other":{"$type":"number","$value":99}}']].map(async entry => {
          const [name, text] = entry; if (name === undefined || text === undefined) throw new Error('Invalid fixture.');
          const stream = await (await directory.getFileHandle(name, { create: true })).createWritable(); await stream.write(text); await stream.close();
        }));
      }
      return Object.assign(directory, { requestPermission: () => Promise.resolve('granted' as const) });
    };
  });
  await load(page); await edit(page, 8, 12);
  const id = readProject(requireValue((await recoveryCopies(page)).find(record => record.files.some(file => file.path === 'base.tokens.json')), 'recovery').files)?.projectId;
  await saveFolder(page);
  await page.getByRole('dialog', { name: 'Review changes', exact: true }).getByRole('button', { name: 'Save to folder', exact: true }).click();
  await expect(page.locator('[data-service=folder] .workspace-status-light')).toHaveAttribute('data-status', 'good');
  await edit(page, 12, 13);
  await page.evaluate(async () => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('destination');
    const content = await (await directory.getFileHandle('base.tokens.json')).getFile();
    const moved = await (await directory.getFileHandle('renamed.tokens.json', { create: true })).createWritable();
    await moved.write(await content.arrayBuffer()); await moved.close(); await directory.removeEntry('base.tokens.json');
    const added = await (await directory.getFileHandle('added.tokens.json', { create: true })).createWritable();
    await added.write('{"new":{"$type":"number","$value":3}}'); await added.close();
  });
  await command(page, 'Refresh folder');
  await command(page, 'Save to folder');
  await page.getByRole('dialog', { name: 'Review changes', exact: true }).getByRole('button', { name: 'Save to folder', exact: true }).click();
  await expect(page.locator('[data-service=folder] .workspace-status-light')).toHaveAttribute('data-status', 'good');
  await edit(page, 13, 14);
  await expect.poll(async () => (await recoveryCopies(page)).some(record => record.folderLocation && record.files.some(file => file.text.includes(':14')))).toBe(true);
  await page.reload();
  const recover = page.getByRole('dialog', { name: 'Recover local work', exact: true });
  await recover.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Review changes', exact: true })).toBeVisible();
  await page.getByRole('dialog', { name: 'Review changes', exact: true }).getByRole('button', { name: 'Save to folder', exact: true }).click();
  await expect(page.locator('[data-service=folder] .workspace-status-light')).toHaveAttribute('data-status', 'good');
  const files = await page.evaluate(async () => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('destination');
    return Promise.all(['foundry.project.json', 'renamed.tokens.json', 'added.tokens.json', 'unrelated.tokens.json'].map(async path => ({ path,
      text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(await (await (await directory.getFileHandle(path)).getFile()).arrayBuffer()) })));
  });
  expect(readProject(files.filter(file => file.path !== 'unrelated.tokens.json'))?.projectId).toBe(id);
  expect(files.find(file => file.path === 'renamed.tokens.json')?.text).toBe(original.replace('8', '14'));
  expect(files.find(file => file.path === 'unrelated.tokens.json')?.text).toContain('99');
});

test('an untracked Git source move preserves browser edits and its mapping survives reload', async ({ page }) => {
  const git = githubFixture(); await installGitWorker(page, git.transport);
  await load(page); await chooseGit(page, 'design/tokens', false);
  await page.getByRole('button', { name: 'Create merge request', exact: true }).click();
  await expect(page.getByRole('link', { name: 'View merge request', exact: true })).toBeVisible();
  const branch = requireValue([...git.pulls.keys()][0], 'proposal branch');
  const first = requireValue(git.commits.get(requireValue(git.refs.get(branch), 'commit')), 'sources');
  const identity = parseProject(requireValue(first.get('design/tokens/foundry.project.json'), 'manifest')).sourceIds['base.tokens.json'];
  await edit(page, 8, 12);
  const external = new Map(first);
  external.delete('design/tokens/base.tokens.json');
  external.set('design/tokens/theme.tokens.json', '{"gap":{"$type":"number","$value":8},"extra":{"$type":"number","$value":5}}');
  git.advance(branch, external);
  await page.getByRole('banner').getByRole('button', { name: 'Review changes', exact: true }).click();
  await page.getByRole('button', { name: 'Review and update merge request', exact: true }).click();
  await page.getByRole('button', { name: 'Update merge request', exact: true }).click();
  await page.getByRole('button', { name: 'Review latest revision', exact: true }).click();
  const moves = page.getByRole('dialog', { name: 'Review source moves', exact: true });
  await chooseOption(moves.getByRole('combobox'), { label: 'design/tokens/theme.tokens.json' });
  await expect.poll(async () => (await recoveryCopies(page)).some(record => record.repositoryReview?.renames?.some(choice => choice.to === 'design/tokens/theme.tokens.json'))).toBe(true);
  await page.reload();
  await page.getByRole('dialog', { name: 'Recover local work', exact: true }).getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(moves.getByRole('combobox')).toHaveValue('design/tokens/theme.tokens.json');
  await moves.getByRole('button', { name: 'Review changes', exact: true }).click();
  await page.getByRole('button', { name: 'Update merge request', exact: true }).click();
  await expect(page.locator('[data-service=github] .workspace-status-light')).toHaveAttribute('data-status', 'good');
  const saved = requireValue(git.commits.get(requireValue(git.refs.get(branch), 'new commit')), 'saved sources');
  const text = requireValue(saved.get('design/tokens/theme.tokens.json'), 'moved source');
  expect(JSON.parse(text)).toEqual({ gap: { $type: 'number', $value: 12 }, extra: { $type: 'number', $value: 5 } });
  expect(saved.has('design/tokens/base.tokens.json')).toBe(false);
  expect(parseProject(requireValue(saved.get('design/tokens/foundry.project.json'), 'saved manifest')).sourceIds['theme.tokens.json']).toBe(identity);
  expect(git.pulls.size).toBe(1);
});

test('live GitHub saves the project twice to one private test merge request through frontend and Worker', async ({ page }) => {
  test.skip(process.env['FOUNDRY_LIVE_GIT'] !== '1', 'Explicit opt-in for the private GitHub test repository.');
  test.setTimeout(90_000);
  const repository = 'marmenlind/foundry-test';
  const transport = liveGitTransport(repository); await installGitWorker(page, transport);
  // Opaque source metadata exercises payload capacity without inflating the rendered token table.
  const additions = Array.from({ length: 198 }, (_, index) => ({ name: `extra${index}.tokens.json`, mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ['extra' + index]: { $type: 'number', $value: index },
      $extensions: { 'test.capacity': { payload: 'x'.repeat(index === 0 ? 600 * 1024 : 32 * 1024) } } })) }));
  await page.goto('/');
  await page.locator('input[type=file][multiple]').setInputFiles([{ name: 'base.tokens.json', mimeType: 'application/json', buffer: Buffer.from(original) }, ...additions]);
  await edit(page, 8, 12);
  const root = 'destination-e2e/' + crypto.randomUUID();
  await chooseGit(page, root, false);
  await page.getByRole('dialog', { name: 'Review changes', exact: true }).getByRole('button', { name: 'Create merge request', exact: true }).click();
  const link = page.getByRole('link', { name: 'View merge request', exact: true });
  await expect(link).toBeVisible({ timeout: 30_000 }); const url = await link.getAttribute('href');
  await edit(page, 12, 14);
  await page.getByRole('banner').getByRole('button', { name: 'Review changes', exact: true }).click();
  await page.getByRole('button', { name: 'Review and update merge request', exact: true }).click();
  await page.getByRole('button', { name: 'Update merge request', exact: true }).click();
  await expect(link).toBeVisible({ timeout: 30_000 }); await expect(link).toHaveAttribute('href', requireValue(url ?? undefined, 'merge request'));
  const number = url?.split('/').at(-1);
  const response: unknown = await (await transport('https://api.github.com/repos/' + repository + '/pulls/' + number)).json();
  if (!isRecord(response) || !isRecord(response['head']) || typeof response['head']['ref'] !== 'string') throw new Error('Live proposal unavailable.');
  const branch = response['head']['ref'];
  const saved = await transport(`https://api.github.com/repos/${repository}/contents/${root}/base.tokens.json?ref=${encodeURIComponent(branch)}`, { headers: { Accept: 'application/vnd.github.raw+json' } });
  expect(new TextDecoder('utf-8', { ignoreBOM: true }).decode(await saved.arrayBuffer())).toBe(original.replace('8', '14'));
  const client = new (await import('../../worker/github.ts')).GitHub(repository, 'fixture', transport);
  const reopened = await client.open(repository, root, branch);
  expect(reopened.files).toHaveLength(200);
  for (const file of additions) expect(reopened.files.find(source => source.path === root + '/' + file.name)?.text === file.buffer.toString('utf8')).toBe(true);
  console.log(JSON.stringify({ repository, root, url, branch, value: 14 }));
});

for (const gitFirst of [false, true]) test('folder and Git saves keep independent checkpoints with ' + (gitFirst ? 'Git' : 'folder') + ' attached first', async ({ page }) => {
  const git = githubFixture(); await installGitWorker(page, git.transport);
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => Object.assign(await (await navigator.storage.getDirectory()).getDirectoryHandle('dual', { create: true }), {
      requestPermission: () => Promise.resolve('granted' as const),
    });
  });
  await load(page); await edit(page, 8, 12);
  if (gitFirst) {
    await chooseGit(page, 'design/tokens', false);
    await page.getByRole('button', { name: 'Create merge request', exact: true }).click();
    await expect(page.locator('[data-service=github] .workspace-status-light')).toHaveAttribute('data-status', 'good');
  }
  await saveFolder(page);
  await page.getByRole('dialog', { name: 'Review changes', exact: true }).getByRole('button', { name: 'Save to folder', exact: true }).click();
  const folder = page.locator('[data-service=folder] .workspace-status-light');
  const github = page.locator('[data-service=github] .workspace-status-light');
  await expect(folder).toHaveAttribute('data-status', 'good');
  if (!gitFirst) {
    await chooseGit(page, 'design/tokens', false);
    await expect(folder).toHaveAttribute('data-status', 'good');
    await page.getByRole('button', { name: 'Create merge request', exact: true }).click();
  }
  await expect(github).toHaveAttribute('data-status', 'good');
  await page.getByRole('banner').getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Undo', exact: true }).click();
  await expect(folder).toHaveAttribute('data-status', 'pending');
  await expect(github).toHaveAttribute('data-status', 'pending');
  await page.getByRole('banner').getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Redo', exact: true }).click();
  await expect(folder).toHaveAttribute('data-status', 'good');
  await expect(github).toHaveAttribute('data-status', 'good');
  await edit(page, 12, 14);
  await expect(folder).toHaveAttribute('data-status', 'pending');
  await expect(github).toHaveAttribute('data-status', 'pending');
  await command(page, 'Save to folder');
  await page.getByRole('dialog', { name: 'Review changes', exact: true }).getByRole('button', { name: 'Save to folder', exact: true }).click();
  await expect(folder).toHaveAttribute('data-status', 'good');
  await expect(github).toHaveAttribute('data-status', 'pending');
  await page.getByRole('banner').getByRole('button', { name: 'Review changes', exact: true }).click();
  await page.getByRole('button', { name: 'Review and update merge request', exact: true }).click();
  await page.getByRole('button', { name: 'Update merge request', exact: true }).click();
  await expect(github).toHaveAttribute('data-status', 'good');
  await expect(folder).toHaveAttribute('data-status', 'good');
  const local = await page.evaluate(async () => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('dual');
    return (await (await directory.getFileHandle('foundry.project.json')).getFile()).text();
  });
  const branch = requireValue([...git.pulls.keys()][0], 'branch');
  const remote = requireValue(git.commits.get(requireValue(git.refs.get(branch), 'head')), 'files');
  expect(remote.get('design/tokens/foundry.project.json')).toBe(local);
  expect(remote.get('design/tokens/base.tokens.json')).toBe(original.replace('8', '14'));
});

test('real shell branch switches, resets, member removal and browser saves reconcile without committing', async ({ page }, info) => {
  const checkout = info.outputPath('checkout'); await mkdir(checkout, { recursive: true });
  const git = (...args: string[]) => execFileSync('git', args, { cwd: checkout, encoding: 'utf8' }).trim();
  git('init', '-b', 'main'); git('config', 'user.email', 'test@example.invalid'); git('config', 'user.name', 'Foundry test');
  await writeFile(join(checkout, 'base.tokens.json'), original);
  await writeFile(join(checkout, 'unrelated.txt'), 'Keep me\n');
  git('add', '.'); git('commit', '-m', 'Initial tokens');
  await checkoutFolder(page, checkout);
  await page.goto('/'); await command(page, 'Open folder…');
  await command(page, 'Save to folder');
  await page.getByRole('button', { name: 'Save to folder', exact: true }).click();
  await expect(page.locator('[data-service=folder] .workspace-status-light')).toHaveAttribute('data-status', 'good');
  git('add', '.'); git('commit', '-m', 'Portable project');
  const manifestPath = join(checkout, 'foundry.project.json');
  const manifestText = await readFile(manifestPath, 'utf8');
  git('switch', '-c', 'alternate');
  await writeFile(join(checkout, 'base.tokens.json'), original.replace('8', '16'));
  git('add', '.'); git('commit', '-m', 'Alternative value'); git('switch', 'main');
  await edit(page, 8, 12);
  git('switch', 'alternate'); const head = git('rev-parse', 'HEAD');
  await command(page, 'Refresh folder');
  const conflict = page.getByRole('dialog', { name: 'Reconcile folder changes', exact: true });
  await chooseOption(conflict.getByRole('combobox'), { label: 'Keep your draft' });
  await conflict.getByRole('button', { name: 'Review merged changes', exact: true }).click();
  await command(page, 'Save to folder');
  await page.getByRole('button', { name: 'Save to folder', exact: true }).click();
  await expect(page.locator('[data-service=folder] .workspace-status-light')).toHaveAttribute('data-status', 'good');
  expect(await readFile(join(checkout, 'base.tokens.json'), 'utf8')).toBe(original.replace('8', '12'));
  expect(git('rev-parse', 'HEAD')).toBe(head);
  expect(git('show', 'HEAD:base.tokens.json')).toContain('16');
  git('reset', '--hard', 'HEAD'); await command(page, 'Refresh folder');
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('16');
  // Removing membership leaves the physical source untouched and must not re-import it.
  const manifest = readProject([{ path: 'foundry.project.json', text: manifestText }, { path: 'base.tokens.json', text: original }]);
  await writeFile(manifestPath, JSON.stringify({ ...manifest, files: [] }, null, 2) + '\n');
  await command(page, 'Refresh folder'); await command(page, 'Refresh folder');
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveCount(0);
  await expect.poll(async () => (await recoveryCopies(page)).some(record => record.folderLocation?.excluded.includes('base.tokens.json'))).toBe(true);
  await forgetCheckoutHandle(page);
  await page.reload();
  await page.getByRole('dialog', { name: 'Recover local work', exact: true }).getByRole('button', { name: 'Resume', exact: true }).click();
  await command(page, 'Reconnect folder…');
  await page.getByRole('dialog', { name: 'Review changes', exact: true }).getByRole('button', { name: 'Save to folder', exact: true }).click();
  await command(page, 'Refresh folder');
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveCount(0);
  expect(await readFile(join(checkout, 'base.tokens.json'), 'utf8')).toBe(original.replace('8', '16'));
  expect(await readFile(join(checkout, 'unrelated.txt'), 'utf8')).toBe('Keep me\n');
  expect(git('branch', '--show-current')).toBe('alternate');
  git('reset', '--hard', 'HEAD'); await command(page, 'Refresh folder');
  await edit(page, 16, 20); await unlink(join(checkout, 'base.tokens.json'));
  await command(page, 'Refresh folder');
  await chooseOption(conflict.getByRole('combobox'), { label: 'Keep your draft' });
  await expect.poll(async () => (await recoveryCopies(page)).some(record => record.folderLocation?.choices?.some(choice => choice.keep === 'draft'))).toBe(true);
  await forgetCheckoutHandle(page);
  await page.reload();
  await page.getByRole('dialog', { name: 'Recover local work', exact: true }).getByRole('button', { name: 'Resume', exact: true }).click();
  await command(page, 'Reconnect folder…');
  await expect(conflict.getByRole('combobox')).toHaveValue('Keep your draft');
  // A different disk definition invalidates the restored choice before any write.
  await writeFile(join(checkout, 'base.tokens.json'), original.replace('8', '24'));
  await conflict.getByRole('button', { name: 'Review merged changes', exact: true }).click();
  await expect(conflict.getByRole('button', { name: 'Review merged changes', exact: true })).toBeDisabled();
  await expect(conflict.getByText('Earlier input', { exact: true })).toBeVisible();
  await conflict.getByRole('button', { name: 'Discard earlier input', exact: true }).click();
  await chooseOption(conflict.getByRole('combobox'), { label: 'Keep your draft' });
  await conflict.getByRole('button', { name: 'Review merged changes', exact: true }).click();
  await command(page, 'Save to folder'); await page.getByRole('button', { name: 'Save to folder', exact: true }).click();
  await expect(page.locator('[data-service=folder] .workspace-status-light')).toHaveAttribute('data-status', 'good');
  expect(await readFile(join(checkout, 'base.tokens.json'), 'utf8')).toBe(original.replace('8', '20'));
  expect(git('rev-parse', 'HEAD')).toBe(head);
  await unlink(join(checkout, 'base.tokens.json'));
  await command(page, 'Refresh folder');
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveCount(0);
  await command(page, 'Save to folder'); await page.getByRole('button', { name: 'Save to folder', exact: true }).click();
  await expect(page.locator('[data-service=folder] .workspace-status-light')).toHaveAttribute('data-status', 'good');
  expect(parseProject(await readFile(manifestPath, 'utf8'))).toMatchObject({ projectId: manifest?.projectId, files: [] });
});

for (const foreign of [false, true]) test('Git destination collisions preserve unrelated sources ' + (foreign ? 'after a foreign manifest and stale-revision review' : 'at repository root'), async ({ page }) => {
  const git = githubFixture();
  const existing = requireValue(git.commits.get(requireValue(git.refs.get('main'), 'main')), 'files');
  const path = 'theme 20% å.json';
  existing.set(path, original.replace('8', '16'));
  existing.set('unlisted.tokens.json', '{"other":{"$type":"number","$value":99}}');
  if (foreign) {
    const files = projectSources('Existing project', [...existing].filter(([name]) => name.endsWith('.json')).map(([sourcePath, text]) => ({ path: sourcePath, text })));
    existing.set('foundry.project.json', requireValue(files.find(file => file.path === 'foundry.project.json'), 'manifest').text);
  }
  await installGitWorker(page, git.transport);
  await page.goto('/');
  await page.locator('input[type=file][multiple]').setInputFiles({ name: path, mimeType: 'application/json', buffer: Buffer.from(original) });
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('8');
  await page.getByRole('navigation', { name: 'Foundry' }).getByRole('button', { name: 'Workspace', exact: true }).click();
  await page.getByRole('button', { name: 'Save project to GitHub', exact: true }).click();
  await page.getByRole('dialog', { name: 'Save project to GitHub', exact: true }).getByRole('button', { name: 'Review destination', exact: true }).click();
  const conflict = page.getByRole('dialog', { name: 'Review destination files', exact: true });
  await expect(conflict).toBeVisible(); expect(git.pulls.size).toBe(0);
  await (await conflict.getByRole('combobox').all()).reduce(async (before, field) => { await before; await chooseOption(field, { label: 'Keep your draft' }); }, Promise.resolve());
  await conflict.getByRole('button', { name: 'Review merged changes', exact: true }).click();
  if (foreign) {
    const newer = 'a'.repeat(40); git.commits.set(newer, new Map(existing)); git.refs.set('main', newer);
  }
  await page.getByRole('button', { name: 'Create merge request', exact: true }).click();
  if (foreign) {
    await page.getByRole('button', { name: 'Review latest revision', exact: true }).click();
    await page.getByRole('button', { name: 'Create merge request', exact: true }).click();
  }
  await expect(page.getByRole('link', { name: 'View merge request', exact: true })).toBeVisible();
  const saved = requireValue(git.commits.get(requireValue(git.refs.get(requireValue([...git.pulls.keys()][0], 'branch')), 'head')), 'commit');
  expect(saved.get(path)).toBe(original);
  expect(saved.get('unlisted.tokens.json')).toBe(existing.get('unlisted.tokens.json'));
  expect(readProject([...saved].filter(([name]) => name === path || name === 'foundry.project.json').map(([sourcePath, text]) => ({ path: sourcePath, text })))?.files).toEqual([path]);
});

test('a folder destination with another manifest retains its unrelated physical files without importing them', async ({ page }) => {
  const git = githubFixture(); await installGitWorker(page, git.transport);
  const existing = projectSources('Existing project', [
    { path: 'base.tokens.json', text: original.replace('8', '16') },
    { path: 'unrelated.tokens.json', text: '{"other":{"$type":"number","$value":99}}' },
  ]);
  await page.addInitScript(files => {
    window.showDirectoryPicker = async () => {
      const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('foreign', { create: true });
      await Promise.all(files.map(async file => {
        const stream = await (await directory.getFileHandle(file.path, { create: true })).createWritable(); await stream.write(file.text); await stream.close();
      }));
      return Object.assign(directory, { requestPermission: () => Promise.resolve('granted' as const) });
    };
  }, existing);
  await load(page);
  await chooseGit(page, 'design/tokens', false);
  await page.getByRole('button', { name: 'Create merge request', exact: true }).click();
  await expect(page.locator('[data-service=github] .workspace-status-light')).toHaveAttribute('data-status', 'good');
  await saveFolder(page);
  const conflict = page.getByRole('dialog', { name: 'Review destination files', exact: true });
  await expect(conflict).toBeVisible();
  await (await conflict.getByRole('combobox').all()).reduce(async (before, field) => {
    await before; await chooseOption(field, { label: (await field.getAttribute('aria-label'))?.includes('base.tokens.json') ? 'Use destination definition' : 'Keep your draft' });
  }, Promise.resolve());
  await conflict.getByRole('button', { name: 'Review merged changes', exact: true }).click();
  await page.getByRole('button', { name: 'Save to folder', exact: true }).click();
  await expect(page.locator('[data-service=folder] .workspace-status-light')).toHaveAttribute('data-status', 'good');
  await expect(page.locator('[data-service=github] .workspace-status-light')).toHaveAttribute('data-status', 'pending');
  await expect(page.getByRole('banner').getByRole('button', { name: 'Review changes', exact: true })).toBeEnabled();
  const saved = await page.evaluate(async () => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('foreign');
    return Promise.all(['foundry.project.json', 'unrelated.tokens.json'].map(async path => ({ path, text: await (await (await directory.getFileHandle(path)).getFile()).text() })));
  });
  expect(parseProject(requireValue(saved.find(file => file.path === 'foundry.project.json'), 'manifest').text).files).toEqual(['base.tokens.json']);
  expect(saved.find(file => file.path === 'unrelated.tokens.json')?.text).toBe(existing.find(file => file.path === 'unrelated.tokens.json')?.text);
  await expect.poll(async () => (await recoveryCopies(page)).some(record => record.folderLocation && record.files.length === 2)).toBe(true);
});

test('declined folder permission and unavailable recovery storage block writes and allow a safe retry', async ({ page }) => {
  await page.addInitScript(() => {
    const originalPut: unknown = Reflect.get(IDBObjectStore.prototype, 'put');
    if (typeof originalPut !== 'function') throw new Error('IndexedDB put is unavailable.');
    Object.defineProperty(IDBObjectStore.prototype, 'put', { value: function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
      if (localStorage.getItem('deny-recovery') === 'yes') throw new DOMException('Storage unavailable', 'QuotaExceededError');
      const result: unknown = Reflect.apply(originalPut, this, args);
      if (!(result instanceof IDBRequest)) throw new Error('IndexedDB put did not return a request.');
      return result;
    } });
    window.showDirectoryPicker = async () => Object.assign(await (await navigator.storage.getDirectory()).getDirectoryHandle('permission', { create: true }), {
      requestPermission: () => Promise.resolve(localStorage.getItem('deny-write') === 'yes' ? 'denied' as const : 'granted' as const),
    });
  });
  await load(page); await edit(page, 8, 12);
  await saveFolder(page);
  const review = page.getByRole('dialog', { name: 'Review changes', exact: true });
  await page.evaluate(() => localStorage.setItem('deny-write', 'yes'));
  await review.getByRole('button', { name: 'Save to folder', exact: true }).click();
  await expect(review.getByText(/Write access was declined/u)).toBeVisible();
  await expect(page.locator('[data-service=folder] .workspace-status-light')).toHaveAttribute('data-status', 'bad');
  expect(await page.evaluate(async () => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('permission');
    const names: string[] = []; for await (const name of directory.keys()) names.push(name); return names;
  })).toEqual([]);
  await page.evaluate(() => localStorage.removeItem('deny-write'));
  await page.evaluate(() => localStorage.setItem('deny-recovery', 'yes'));
  await review.getByRole('button', { name: 'Save to folder', exact: true }).click();
  await expect(review.getByText(/save recovery record could not be stored/u)).toBeVisible();
  expect(await page.evaluate(async () => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('permission');
    const names: string[] = []; for await (const name of directory.keys()) names.push(name); return names;
  })).toEqual([]);
  await page.evaluate(() => localStorage.removeItem('deny-recovery'));
  await review.getByRole('button', { name: 'Save to folder', exact: true }).click();
  await expect(review).toBeHidden();
  await expect(page.locator('[data-service=folder] .workspace-status-light')).toHaveAttribute('data-status', 'good');
  expect(await page.evaluate(async () => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('permission');
    return new TextDecoder('utf-8', { ignoreBOM: true }).decode(await (await (await directory.getFileHandle('base.tokens.json')).getFile()).arrayBuffer());
  })).toBe(original.replace('8', '12'));
});
