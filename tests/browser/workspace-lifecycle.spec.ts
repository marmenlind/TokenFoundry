import { openExampleProject } from './project-actions.ts';
import { expect } from '@playwright/test';
import { test } from './runtime-test.ts';
import type { APIRequestContext } from '@playwright/test';
import { isWorkspaceView } from '../../integrations/workspace/model.ts';
import { editSource } from './recovery-helpers.ts';

async function create(request: APIRequestContext, name: string, value: number) {
  const files = [{ path: 'tokens/base.tokens.json', text: JSON.stringify({ gap: { $type: 'number', $value: value } }) }];
  const result: unknown = await (await request.post('/git/workspaces', { headers: { Origin: 'http://127.0.0.1:4319' }, data: {
    client: crypto.randomUUID(), snapshot: { name, files, baseline: files },
  } })).json();
  if (!isWorkspaceView(result)) throw new Error('Workspace fixture unavailable.');
  return result;
}

test('browser navigation and Back/Forward move cleanly between Foundry views without leaving the app', async ({ page, request }) => {
  const target = await create(request, 'Route nav ' + crypto.randomUUID(), 16);
  await page.goto('/?workspace=' + target.id);
  await expect(page.locator('[data-workspace-name]')).toHaveText(target.name);
  expect(new URL(page.url()).pathname).toBe('/');

  const nav = page.getByRole('navigation', { name: 'Foundry' });
  await nav.getByRole('button', { name: 'Project', exact: true }).click();
  await expect(page.getByRole('main', { name: 'Workspace management', exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/workspace');

  await nav.getByRole('button', { name: 'Changes', exact: true }).click();
  await expect(page.getByRole('main', { name: 'Changes', exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/changes');

  await page.reload();
  await expect(page.getByRole('main', { name: 'Changes', exact: true })).toBeVisible();
  await expect(page.locator('[data-workspace-name]')).toHaveText(target.name);
  expect(new URL(page.url()).pathname).toBe('/changes');
  expect(new URL(page.url()).searchParams.get('workspace')).toBe(target.id);

  await nav.getByRole('button', { name: 'Figma', exact: true }).click();
  await expect(page.getByRole('main', { name: 'Figma', exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/figma');

  await nav.getByRole('button', { name: 'Variants', exact: true }).click();
  await expect(page.getByRole('main', { name: 'Variants', exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/variants');

  await page.goBack();
  await expect(page.getByRole('main', { name: 'Figma', exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/figma');

  await page.goBack();
  await expect(page.getByRole('main', { name: 'Changes', exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/changes');

  await page.goBack();
  await expect(page.getByRole('main', { name: 'Workspace management', exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/workspace');

  await page.goBack();
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/');

  await page.goForward();
  await expect(page.getByRole('main', { name: 'Workspace management', exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/workspace');
});

test('Changes offers a complete project download and discards draft changes back to baseline', async ({ page }) => {
  await openExampleProject(page);
  await editSource(page, 8, 12);
  await page.getByRole('navigation', { name: 'Foundry' }).getByRole('button', { name: 'Changes', exact: true }).click();

  const changesMain = page.getByRole('main', { name: 'Changes', exact: true });
  await expect(changesMain).toContainText('Download the complete project');
  await expect(changesMain.getByRole('button', { name: 'Review and download', exact: true })).toBeEnabled();
  await expect(changesMain).toContainText('reference.tokens.json');

  await changesMain.getByRole('button', { name: 'Discard changes', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Discard changes', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(dialog).toBeHidden();

  await expect(changesMain).toContainText('No source changes');
  await expect(changesMain.getByRole('button', { name: 'Discard changes', exact: true })).toBeDisabled();

  await page.getByRole('navigation', { name: 'Foundry' }).getByRole('button', { name: 'Tokens', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Value for reference.space.small', exact: true })).toHaveText('8 px');
});

test('Changes supports reverting individual tokens and discarding individual source files', async ({ page }) => {
  await openExampleProject(page);
  await page.locator('input[type=file][multiple]').setInputFiles([
    {
      name: 'ref.tokens.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        space: {
          small: { $type: 'dimension', $value: { value: 8, unit: 'px' } },
          medium: { $type: 'dimension', $value: { value: 16, unit: 'px' } },
        },
      })),
    },
    {
      name: 'sys.tokens.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({
        card: {
          padding: { $type: 'dimension', $value: { value: 12, unit: 'px' } },
        },
      })),
    },
  ]);

  const editDimension = async (tokenPath: string, nextValue: string) => {
    await page.getByRole('button', { name: `Value for ${tokenPath}`, exact: true }).dblclick();
    const input = page.getByRole('textbox', { name: 'Token value', exact: true });
    await expect(input).toBeVisible();
    await input.fill(nextValue);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: `Value for ${tokenPath}`, exact: true })).toHaveText(nextValue);
  };

  await editDimension('space.small', '10 px');
  await editDimension('space.medium', '20 px');
  await editDimension('card.padding', '18 px');

  await page.getByRole('navigation', { name: 'Foundry' }).getByRole('button', { name: 'Changes', exact: true }).click();
  const changedTokens = page.getByRole('region', { name: 'Changed tokens', exact: true });
  const draftFiles = page.getByRole('region', { name: 'Draft changes', exact: true });

  await expect(changedTokens.getByRole('button', { name: 'Revert space.small', exact: true })).toBeVisible();
  await expect(changedTokens.getByRole('button', { name: 'Revert space.medium', exact: true })).toBeVisible();
  await expect(changedTokens.getByRole('button', { name: 'Revert card.padding', exact: true })).toBeVisible();

  await changedTokens.getByRole('button', { name: 'Revert space.small', exact: true }).click();
  await expect(changedTokens.getByRole('button', { name: 'Revert space.small', exact: true })).toHaveCount(0);
  await expect(changedTokens.getByRole('button', { name: 'Revert space.medium', exact: true })).toBeVisible();
  await expect(draftFiles).toContainText('ref.tokens.json');
  await expect(draftFiles).toContainText('sys.tokens.json');

  await draftFiles.getByRole('button', { name: 'Discard changes to ref.tokens.json', exact: true }).click();
  await expect(draftFiles).not.toContainText('ref.tokens.json');
  await expect(draftFiles).toContainText('sys.tokens.json');
  await expect(changedTokens.getByRole('button', { name: 'Revert space.medium', exact: true })).toHaveCount(0);
  await expect(changedTokens.getByRole('button', { name: 'Revert card.padding', exact: true })).toBeVisible();

  await page.getByRole('navigation', { name: 'Foundry' }).getByRole('button', { name: 'Tokens', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Value for space.small', exact: true })).toHaveText('8 px');
  await expect(page.getByRole('button', { name: 'Value for space.medium', exact: true })).toHaveText('16 px');
  await expect(page.getByRole('button', { name: 'Value for card.padding', exact: true })).toHaveText('18 px');

  await page.getByRole('button', { name: 'Value for card.padding', exact: true }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByRole('button', { name: 'Value for space.medium', exact: true })).toHaveText('20 px');
});
