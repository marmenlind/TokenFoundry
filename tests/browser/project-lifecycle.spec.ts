import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { test } from './runtime-test.ts';
import { recoveryCopies, editSource } from './recovery-helpers.ts';
import { readProject } from '../../lib/project.ts';
import { closeProject, tokensPage } from './project-actions.ts';

async function command(page: Page, label: string) {
  await page.getByRole('banner').getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: label, exact: true }).click();
}
async function create(page: Page, name: string, example = false) {
  await page.getByRole('button', { name: 'Create project', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Create project', exact: true });
  await dialog.getByRole('textbox', { name: 'Project name' }).fill(name);
  if (example) await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.locator('[data-workspace-name]')).toHaveText(name);
}
test.beforeEach(async ({ page }) => {
  await page.route('**/git/workspaces?**', route => route.fulfill({ json: { workspaces: [] } }));
  await page.route('**/git/session', route => route.fulfill({ status: 401, json: {} }));
});

test('create empty, close and resume a named project without opening an example or recovery dialog', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await create(page, 'Button playground');
  await expect(page.locator('.workspace-table-footer')).toContainText('0 tokens');
  await expect.poll(async () => (await recoveryCopies(page)).length).toBe(1);
  const identity = readProject((await recoveryCopies(page))[0]?.files ?? [])?.projectId;
  await command(page, 'Close project');
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^Button playground/u }).click();
  await expect(page.locator('[data-workspace-name]')).toHaveText('Button playground');
  expect(readProject((await recoveryCopies(page))[0]?.files ?? [])?.projectId).toBe(identity);
  await page.reload();
  await expect(page.locator('[data-workspace-name]')).toHaveText('Button playground');
  await expect(page.getByRole('dialog', { name: 'Recover local work' })).toHaveCount(0);
});

test('edited sources survive close/resume and Back/Forward returns to the same project', async ({ page }) => {
  await page.goto('/');
  await create(page, 'Spacing', true);
  await editSource(page, 8, 19);
  await command(page, 'Close project');
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
  await expect(page.getByText('Browser · Unfinished work', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^Spacing/u }).click();
  await expect(page.getByRole('button', { name: 'Value for reference.space.small', exact: true })).toContainText('19');
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('button', { name: 'Value for reference.space.small', exact: true })).toContainText('19');
});

test('exported projects open as independent browser copies and do not inherit connections', async ({ page }) => {
  await page.goto('/');
  await create(page, 'Portable', true);
  const downloading = page.waitForEvent('download');
  await command(page, 'Download project…');
  const download = await downloading;
  const bytes = await readFile(await download.path());
  await command(page, 'Close project');
  await page.locator('input[type=file][multiple]').setInputFiles({ name: download.suggestedFilename(), mimeType: 'application/zip', buffer: bytes });
  await expect(page.locator('[data-workspace-name]')).toHaveText('Portable');
  await expect.poll(async () => (await recoveryCopies(page)).length).toBe(2);
  const copies = await recoveryCopies(page);
  expect(readProject(copies[0]?.files ?? [])?.projectId).toBe(readProject(copies[1]?.files ?? [])?.projectId);
  expect(copies[0]?.id).not.toBe(copies[1]?.id);
  expect(copies.every(copy => !copy.github && !copy.shared && !copy.folder)).toBe(true);
});

test('an empty project imports sources and editor shortcuts still work after closing and resuming', async ({ page }) => {
  await page.goto('/'); await create(page, 'New kit');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import files', exact: true }).click();
  await (await chooser).setFiles({ name: 'base.tokens.json', mimeType: 'application/json', buffer: Buffer.from('{"gap":{"$type":"number","$value":8}}') });
  const adding = page.getByRole('dialog', { name: 'Add token sources', exact: true });
  await adding.getByRole('button', { name: 'Review import', exact: true }).click();
  await adding.getByRole('button', { name: 'Apply to workspace', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('8');
  await closeProject(page);
  await page.getByRole('button', { name: 'New kit', exact: true }).click();
  await page.getByRole('button', { name: 'Value for gap', exact: true }).dblclick();
  await page.getByRole('textbox', { name: 'Token value', exact: true }).fill('13');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+z');
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('8');
});

test('Projects combines cloud and browser locations while retaining distinct unfinished working copies', async ({ page, context }) => {
  const name = 'Shared kit ' + crypto.randomUUID();
  await page.unroute('**/git/workspaces?**');
  await page.goto('/'); await create(page, name, true);
  await page.getByRole('navigation', { name: 'Foundry' }).getByRole('button', { name: 'Project', exact: true }).click();
  await page.getByRole('button', { name: 'Start shared workspace', exact: true }).click();
  await expect(page.locator('.workspace-save-state')).toHaveText('Saved to workspace');
  const id = new URL(page.url()).searchParams.get('workspace'); expect(id).toBeTruthy();
  await closeProject(page);
  const entry = page.getByRole('button', { name: name, exact: true });
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText('Browser'); await expect(entry).toContainText('Cloud');
  const other = await context.newPage();
  await other.goto('/?workspace=' + id);
  await expect(other.locator('[data-workspace-name]')).toHaveText(name);
  await tokensPage(other); await editSource(other, 8, 19);
  await closeProject(other);
  await expect(other.getByRole('main', { name: 'Projects', exact: true })).toContainText('2 browser copies');
  await expect(other.getByRole('button', { name: name, exact: true })).toHaveCount(0);
  const before = (await recoveryCopies(other)).map(copy => ({ id: copy.id, files: copy.files }));
  await other.getByRole('button', { name: `Actions for ${name}`, exact: true }).click();
  await other.getByRole('menuitem', { name: 'Delete cloud draft', exact: true }).click();
  await other.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect.poll(async () => (await recoveryCopies(other)).every(copy => !copy.shared)).toBe(true);
  expect((await recoveryCopies(other)).map(copy => ({ id: copy.id, files: copy.files }))).toEqual(before);
  expect((await other.request.get('/git/workspaces/' + id)).status()).toBe(404);
  await other.close();
});
