import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { githubFixture, installGitWorker } from './git-worker-harness.ts';
import { installWorker } from './worker-harness.ts';
import { changedValues } from '../../integrations/figma/merge.ts';

const tag = (page, id) => page.locator(`[id=${JSON.stringify(id)}]`);
const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
async function press(page, key) { await page.keyboard.press(key); await settle(page); }

// Compose's semantic DOM overlays its canvas. Physical clicks at semantic bounds
// exercise the rendered UI while bypassing Playwright's DOM hit-target check.
async function click(locator) {
  await expect(locator).toBeVisible();
  await expect(locator).toBeEnabled();
  const page = locator.page();
  const viewport = page.viewportSize() ?? { width: 1440, height: 1000 };
  let box = await locator.boundingBox();
  for (let step = 0; step < 6 && box && (box.y < 0 || box.y + box.height > viewport.height - 8); step++) {
    await page.mouse.move(viewport.width / 2, viewport.height / 2);
    await page.mouse.wheel(0, box.y < 0 ? -360 : 360);
    await settle(page);
    box = await locator.boundingBox();
  }
  let previous;
  let stable = 0;
  await expect.poll(async () => {
    await settle(page);
    box = await locator.boundingBox();
    const current = JSON.stringify(box);
    stable = current === previous ? stable + 1 : 0;
    previous = current;
    return stable;
  }, { intervals: [50, 50, 50] }).toBeGreaterThanOrEqual(2);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await settle(page);
}

async function field(page, id, text) {
  await click(tag(page, id));
  await press(page, 'ControlOrMeta+A');
  await page.keyboard.insertText(text);
  await settle(page);
  return text;
}

const fixtureSource = readFileSync(
  new URL('../core/model/src/commonMain/kotlin/com/lindstruct/foundry/model/Example.kt', import.meta.url),
  'utf8',
).split('"""')[1].trim().replaceAll("${'$'}", '$') + '\n';

async function openFilesMenu(page) {
  await click(page.getByRole('button', { name: 'Open', exact: true }));
  await click(page.getByRole('button', { name: /^Files/ }));
}

async function loadFixture(page) {
  await page.goto('/?test');
  const picker = page.waitForEvent('filechooser');
  await openFilesMenu(page);
  await (await picker).setFiles({ name: 'tokens.json', mimeType: 'application/json', buffer: Buffer.from(fixtureSource) });
  await expect(tag(page, 'cell-space.small-Value')).toBeVisible();
}

async function editValue(page, path, text, key = 'Enter') {
  await click(tag(page, `cell-${path}-Value`));
  await press(page, 'F2');
  await expect(tag(page, 'inline-editor')).toBeVisible();
  await press(page, 'ControlOrMeta+A');
  await page.keyboard.insertText(text);
  await press(page, key);
}

test('web assets serve the bundled text and code fonts without substitution', async ({ request }) => {
  for (const name of ['roboto', 'noto_sans_mono']) {
    const response = await request.get(`/composeResources/com.lindstruct.foundry.designsystem.resources/font/${name}.ttf`);
    expect(response.status()).toBe(200);
    expect(await response.body()).toEqual(
      readFileSync(new URL(`../core/designsystem/src/commonMain/composeResources/font/${name}.ttf`, import.meta.url)),
    );
  }
});

test('Wasm shell boots cleanly with Projects home and zero runtime errors', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto('/?test');
  await expect(page.locator('#loading')).toBeHidden();
  expect(await page.evaluate(() => typeof globalThis.FoundryEngine)).toBe('undefined');
  await expect(page.getByText('Projects', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Open', exact: true })).toBeEnabled();
  expect(pageErrors).toEqual([]);
});

test('Create uses the example tokens and begins at an unchanged checkpoint', async ({ page }) => {
  await page.goto('/?test');
  await click(page.getByRole('button', { name: 'Create', exact: true }));
  await expect(tag(page, 'dialog-confirm')).toBeDisabled();
  await field(page, 'form-name', 'Created project');
  await click(page.getByRole('checkbox').first());
  await click(tag(page, 'dialog-confirm'));
  await expect(page.getByRole('radio', { name: 'reference' })).toBeVisible();
  await expect(page.getByRole('grid', { name: 'Token grid' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Review changes', exact: true })).toBeDisabled();
});

test('file import preserves UTF-8 BOM, CRLF and metadata and rejects invalid encoding', async ({ page }) => {
  await page.goto('/?test');
  const original = '\uFEFF{\r\n\t"a": {"$type":"number", "$value":1, "$extensions":{"vendor.example":{"label":"å"}}}\r\n}\r\n';
  let picker = page.waitForEvent('filechooser');
  await openFilesMenu(page);
  await (await picker).setFiles({ name: 'tokens.json', mimeType: 'application/json', buffer: Buffer.from(original) });
  await expect(tag(page, 'cell-a-Value')).toBeVisible();
  await editValue(page, 'a', '2', 'Tab');
  await expect(tag(page, 'cell-a-Value')).toContainText('2');
  await expect.poll(async () => {
    const res = JSON.parse(await page.evaluate(async () => await globalThis.FoundryPlatform.call(JSON.stringify({ operation: 'loadRecovery' }))));
    const parsed = JSON.parse(res.value.payload);
    const project = (parsed.recovery ?? parsed).projects[0];
    return project.history.current.files.find(file => file.path === 'tokens.json')?.text;
  }).toBe(original.replace('"$value":1', '"$value":2'));
  await click(page.getByRole('button', { name: 'File', exact: true }));
  await click(page.getByText('Close project', { exact: true }));
  picker = page.waitForEvent('filechooser');
  await openFilesMenu(page);
  await (await picker).setFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from([0xff, 0xfe, 0x7b]) });
  await expect(page.getByText(/encoded data/i)).toBeVisible();
  await click(page.getByRole('list', { name: 'Projects', exact: true }).getByRole('button', { name: /^tokens / }));
  await click(page.getByRole('tab', { name: 'Tokens', exact: true }));
  await expect(tag(page, 'cell-a-Value')).toContainText('2');
});

test('Figma snapshot export downloads valid plugin contract JSON preserving project sources', async ({ page }) => {
  await loadFixture(page);
  await click(page.getByRole('tab', { name: 'Figma', exact: true }));
  const download = page.waitForEvent('download');
  await click(page.getByRole('button', { name: 'Download Figma snapshot', exact: true }));
  const snapshot = JSON.parse(readFileSync(await (await download).path(), 'utf8'));
  expect(snapshot.format).toBe('token-foundry/figma');
  expect(snapshot.version).toBe(1);
  expect(snapshot.files.some(file => file.path === 'tokens.json')).toBe(true);
  expect(snapshot.variables.length).toBeGreaterThan(0);
});

test('IndexedDB recovery persists source edits across page reload', async ({ page }) => {
  await loadFixture(page);
  await editValue(page, 'space.small', '15 px');
  await expect(tag(page, 'cell-space.small-Value')).toContainText('15 px');
  await expect.poll(async () => {
    const res = JSON.parse(await page.evaluate(async () => await globalThis.FoundryPlatform.call(JSON.stringify({ operation: 'loadRecovery' }))));
    const parsed = JSON.parse(res.value.payload);
    const project = (parsed.recovery ?? parsed).projects[0];
    const ref = project.history.current.files.find(file => file.path === 'tokens.json')?.text ?? '';
    return ref.startsWith('@blob:') ? parsed.blobs?.[ref] ?? '' : ref;
  }).toContain('"value": 15');
  await page.reload();
  await expect(page.locator('#loading')).toBeHidden();
  await expect(tag(page, 'cell-space.small-Value')).toContainText('15 px');
});

test('clipboard and keyboard JS bridge support inline edit, undo, and copy', async ({ page }) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await loadFixture(page);
  await editValue(page, 'space.small', '12 px');
  await expect(tag(page, 'cell-space.small-Value')).toContainText('12 px');
  await press(page, 'ControlOrMeta+z');
  await expect(tag(page, 'cell-space.small-Value')).toContainText('8 px');
  await click(tag(page, 'cell-space.small-Name'));
  await press(page, 'ControlOrMeta+c');
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('foundry.tokens');
});

test('GitHub Worker integration opens a repository and saves changes to a pull request', async ({ page }) => {
  const fixture = githubFixture();
  const original = '{"a":{"$type":"number","$value":1},"b":{"$type":"number","$value":2}}\n';
  fixture.advance('main', new Map([['tokens.json', original], ['unrelated.txt', 'Keep this file\n']]));
  await installGitWorker(page, fixture.transport);
  await page.goto('/?test');
  await click(page.getByRole('button', { name: 'Open', exact: true }));
  await click(page.getByRole('button', { name: /^GitHub repository/ }));
  await expect(tag(page, 'form-repository')).toBeVisible();
  await expect(tag(page, 'dialog-confirm')).toBeVisible();
  await click(tag(page, 'dialog-confirm'));
  await expect(tag(page, 'cell-a-Name')).toBeVisible();
  await editValue(page, 'a', '3');
  await press(page, 'ControlOrMeta+s');
  await expect(tag(page, 'dialog-confirm')).toBeVisible();
  await click(tag(page, 'dialog-confirm'));
  await expect(page.getByText('Pull request saved')).toBeVisible();
  expect(fixture.pulls.size).toBe(1);
  const branch = [...fixture.pulls.keys()][0];
  const saved = fixture.commits.get(fixture.refs.get(branch));
  expect(saved.get('tokens.json')).toContain('"$value":3');
  expect(saved.get('unrelated.txt')).toBe('Keep this file\n');
});

test('Figma cloud Worker integration pairs a document and syncs token edits', async ({ page }) => {
  const worker = await installWorker(page);
  await loadFixture(page);
  await click(page.getByRole('tab', { name: 'Figma', exact: true }));
  const response = page.waitForResponse(res => res.url().endsWith('/invites'));
  await click(page.getByRole('button', { name: 'Connect Figma', exact: true }));
  const invite = new URL((await (await response).json()).code);
  const secret = invite.hash.slice(1);
  invite.hash = '';
  const connected = await (await worker.request(invite.href, 'POST', { document: 'kmp-library', name: 'KMP library' }, secret)).json();
  expect(connected.connection).toBeTruthy();
  const connection = new URL(connected.connection);
  const capability = connection.hash.slice(1);
  connection.hash = '';
  await click(page.getByRole('tab', { name: 'Tokens', exact: true }));
  await editValue(page, 'space.small', '12 px');
  await expect.poll(async () => {
    const snapshot = await (await worker.request(connection.href, 'GET', undefined, capability)).json();
    return snapshot.variables.find(row => row.path === 'space.small')?.value;
  }).toBe(12);
  const current = await (await worker.request(connection.href, 'GET', undefined, capability)).json();
  const values = new Map(current.variables.map(row => [row.path, row.alias ? { alias: row.alias } : row.value]));
  values.set('space.small', 14);
  const accepted = await (await worker.request(connection.href, 'POST', changedValues(current, values), capability)).json();
  expect(accepted.accepted).toBe(true);
  await expect(tag(page, 'cell-space.small-Value')).toContainText('14 px');
});
