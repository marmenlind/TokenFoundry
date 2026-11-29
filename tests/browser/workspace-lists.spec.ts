import { expect } from '@playwright/test';
import { test } from './runtime-test.ts';
import { openExampleProject } from './project-actions.ts';

test('failed shared-project opening returns to Projects with a dismissible error', async ({ page }) => {
  await page.route('**/git/workspaces/' + 'a'.repeat(64), route => route.fulfill({ status: 503, json: { message: 'The shared workspace is unavailable. Your local draft is retained.' } }));
  await page.goto('/?workspace=' + 'a'.repeat(64));
  const notice = page.getByRole('status').filter({ hasText: 'The shared workspace is unavailable. Your local draft is retained.' });
  await expect(notice).toBeVisible();
  await notice.getByRole('button', { name: 'Dismiss notification', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
  await expect(page.getByRole('grid', { name: 'Tokens', exact: true })).toHaveCount(0);
  await expect(notice).toBeHidden();
});

test('global Review changes navigates to Changes without submitting', async ({ page }) => {
  let writes = 0;
  await page.route('**/git/propose', route => { writes++; return route.fulfill({ status: 500, json: {} }); });
  await openExampleProject(page);
  await page.getByRole('button', { name: 'Value for reference.space.small', exact: true }).dblclick();
  await page.getByRole('textbox', { name: 'Token value', exact: true }).fill('9 px');
  await page.keyboard.press('Enter');
  await page.getByRole('banner').getByRole('button', { name: 'Review changes', exact: true }).click();
  const changes = page.getByRole('main', { name: 'Changes', exact: true });
  await expect(changes).toBeFocused();
  await expect(changes).toContainText('1 changed token');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(writes).toBe(0);
});

test('Projects search and pagination retain access to every entry', async ({ page }) => {
  const entries = Array.from({ length: 13 }, (_, index) => ({ id: (index + 1).toString(16).padStart(64, '0'), name: `Project ${index + 1}` }));
  await page.route('**/git/workspaces?refresh=*', route => route.fulfill({ json: { workspaces: entries } }));
  await page.goto('/');
  const home = page.getByRole('main', { name: 'Projects', exact: true });
  await expect(home.locator('.workspace-list-footer')).toContainText('1–6 of 13 projects');
  await home.getByRole('button', { name: 'Next projects', exact: true }).click();
  await home.getByRole('button', { name: 'Next projects', exact: true }).click();
  await expect(home.locator('.workspace-list-footer')).toContainText('13–13 of 13 projects');
  await expect(home.getByRole('button', { name: 'Next projects', exact: true })).toBeDisabled();
  await home.getByRole('searchbox', { name: 'Find project', exact: true }).fill('Project 1');
  await expect(home.locator('.workspace-list-footer')).toContainText('1–5 of 5 projects');
  await expect(home.getByRole('navigation', { name: 'Project pages' })).toHaveCount(0);
  await home.getByRole('searchbox').fill('missing');
  await expect(home.locator('.workspace-list-footer')).toHaveText('0 projects');
});

test('cloud deletion confirms inline, can cancel, and retains its retry after failure', async ({ page }) => {
  let entries = [{ id: 'a'.repeat(64), name: 'Shared project' }], deletes = 0;
  await page.route('**/git/workspaces?refresh=*', route => route.fulfill({ json: { workspaces: entries } }));
  await page.route('**/git/workspaces/' + 'a'.repeat(64), route => {
    deletes++;
    if (deletes === 1) return route.fulfill({ status: 503, json: { message: 'Deletion failed. Try again.' } });
    entries = [];
    return route.fulfill({ json: { deleted: true } });
  });
  await page.goto('/');
  const remove = page.getByRole('button', { name: 'Delete cloud draft of Shared project', exact: true });
  await remove.click();
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(remove).toBeFocused();
  expect(deletes).toBe(0);
  await remove.click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  const notice = page.getByRole('status').filter({ hasText: 'Deletion failed. Try again.' });
  await expect(notice).toBeVisible();
  await notice.getByRole('button', { name: 'Dismiss notification', exact: true }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Shared project/u })).toHaveCount(0);
  expect(deletes).toBe(2);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
