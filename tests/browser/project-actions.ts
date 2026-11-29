import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

export async function createExampleProject(page: Page) {
  await page.getByRole('button', { name: 'Create project', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Create project', exact: true });
  await dialog.getByRole('textbox', { name: 'Project name', exact: true }).fill('Example');
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.locator('[data-workspace-name]')).toHaveText('Example');
}
export async function openExampleProject(page: Page) {
  await page.goto('/');
  await createExampleProject(page);
}
export async function closeProject(page: Page) {
  await page.getByRole('banner').getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Close project', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
}
export async function openProject(page: Page, kind: 'files' | 'folder' | 'github') {
  if (await page.locator('[data-workspace-name]').isVisible()) await closeProject(page);
  if (kind === 'github') { await page.getByRole('button', { name: 'Open GitHub repository', exact: true }).click(); return; }
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await page.getByRole('dialog', { name: 'Open project', exact: true }).getByRole('button', { name: kind === 'files' ? 'Choose files' : 'Choose folder', exact: true }).click();
}
export async function projectPage(page: Page) {
  await page.getByRole('navigation', { name: 'Foundry' }).getByRole('button', { name: 'Project', exact: true }).click();
}
export async function tokensPage(page: Page) {
  await page.getByRole('navigation', { name: 'Foundry' }).getByRole('button', { name: 'Tokens', exact: true }).click();
}
export async function folderAction(page: Page, action: 'Connect folder' | 'Reconnect' | 'Check for updates' | 'Save') {
  await projectPage(page);
  await page.getByRole('region', { name: 'Project folder', exact: true }).getByRole('button', { name: action, exact: true }).click();
}
