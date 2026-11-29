import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { test } from './runtime-test.ts';
import { githubFixture, installGitWorker, liveGitTransport } from './git-worker-harness.ts';
import { execFileSync } from 'node:child_process';
import { requireValue } from '../../lib/json.ts';
import { recoveryCopies } from './recovery-helpers.ts';

const source = '{"gap":{"$type":"number","$value":8},"extra":{"$type":"number","$value":2}}\n';
async function edit(page: Page, before: number, after: number) {
  await page.getByRole('banner').getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Import token changes…', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose file…', exact: true }).click();
  await (await chooser).setFiles({ name: 'changes.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ schemaVersion: 1, changes: [{ path: 'gap', before, after }] })) });
  await page.getByRole('button', { name: 'Apply to workspace', exact: true }).click();
}
async function publish(page: Page, update: boolean, timeout = 5000) {
  await page.getByRole('banner').getByRole('button', { name: 'Review changes', exact: true }).click();
  await page.getByRole('button', { name: update ? 'Review and update merge request' : 'Review and create merge request', exact: true }).click();
  await page.getByRole('dialog', { name: 'Review changes', exact: true }).getByRole('button', { name: update ? 'Update merge request' : 'Create merge request', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Review changes', exact: true })).toBeHidden({ timeout });
  await expect(page.getByRole('banner').getByRole('link', { name: 'View merge request', exact: true })).toBeVisible({ timeout });
}
async function project(page: Page) {
  await page.getByRole('navigation', { name: 'Foundry' }).getByRole('button', { name: 'Project', exact: true }).click();
}

for (const merged of [true, false]) test(`${merged ? 'merged' : 'closed'} requests reconcile with Git and subsequent saves create a new request`, async ({ page }) => {
  const git = githubFixture();
  const initial = new Map(requireValue(git.commits.get(requireValue(git.refs.get('main'), 'main')), 'initial files'));
  initial.set('base.tokens.json', source); git.advance('main', initial);
  await installGitWorker(page, git.transport);
  await page.goto('/');
  await page.getByRole('button', { name: 'Open GitHub repository', exact: true }).click();
  await page.getByRole('button', { name: 'Open repository', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('8');
  await edit(page, 8, 12); await publish(page, false);
  const firstBranch = requireValue([...git.pulls.keys()][0], 'first request');
  await edit(page, 12, 14); await publish(page, true);
  expect(git.pulls.size).toBe(1);
  expect(git.commits.get(requireValue(git.refs.get(firstBranch), 'request revision'))?.get('base.tokens.json')).toContain('14');
  git.finish(firstBranch, merged);
  const external = new Map(requireValue(git.commits.get(requireValue(git.refs.get('main'), 'main')), 'main files'));
  external.set('base.tokens.json', requireValue(external.get('base.tokens.json'), 'main tokens').replace('"$value":2', '"$value":5'));
  git.advance('main', external);
  // Unpublished browser edits must also survive the checkpoint transition.
  await edit(page, 14, 17);
  await project(page);
  await page.getByRole('region', { name: 'GitHub', exact: true }).getByRole('button', { name: 'Check for updates', exact: true }).click();
  await expect(page.getByRole('region', { name: 'GitHub', exact: true })).toContainText(merged ? 'Merge request merged.' : 'Merge request closed.');
  await expect(page.getByRole('banner').getByRole('link', { name: 'View merge request' })).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Foundry' }).getByRole('button', { name: 'Tokens', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Value for gap', exact: true })).toHaveText('17');
  await expect(page.getByRole('button', { name: 'Value for extra', exact: true })).toHaveText('5');
  await expect.poll(async () => (await recoveryCopies(page)).find(copy => copy.github)?.github?.branch).toBeUndefined();
  await publish(page, false);
  expect(git.pulls.size).toBe(1);
  const secondBranch = requireValue([...git.pulls.keys()][0], 'second request');
  expect(secondBranch).not.toBe(firstBranch);
  expect([...git.pulls.values()]).toEqual([2]);
  const saved = requireValue(git.commits.get(requireValue(git.refs.get(secondBranch), 'new revision')), 'saved files');
  expect(saved.get('base.tokens.json')).toContain('17');
  expect(saved.get('base.tokens.json')).toContain('5');
  expect(saved.get('unrelated.txt')).toBe('Keep this file\n');
});

test('live private GitHub create, update, merge, close and republish use distinct requests', async ({ page }) => {
  test.skip(process.env['FOUNDRY_LIVE_GIT'] !== '1', 'Opt in to writes in the private test repository.');
  test.setTimeout(120_000);
  const repository = 'sojupie/foundry-test', root = 'lifecycle-e2e/' + crypto.randomUUID();
  await installGitWorker(page, liveGitTransport(repository));
  await page.goto('/');
  await page.locator('input[type=file][multiple]').setInputFiles({ name: 'base.tokens.json', mimeType: 'application/json', buffer: Buffer.from(source) });
  await edit(page, 8, 12);
  await project(page);
  await page.getByRole('button', { name: 'Connect repository', exact: true }).click();
  const destination = page.getByRole('dialog', { name: 'Connect repository', exact: true });
  await destination.getByRole('textbox', { name: 'Token folder', exact: true }).fill(root);
  await destination.getByRole('button', { name: 'Review destination', exact: true }).click();
  await page.getByRole('dialog', { name: 'Review changes', exact: true }).getByRole('button', { name: 'Create merge request', exact: true }).click();
  const link = page.getByRole('banner').getByRole('link', { name: 'View merge request', exact: true });
  await expect(link).toBeVisible({ timeout: 30_000 });
  const first = requireValue(await link.getAttribute('href') ?? undefined, 'first request');
  await edit(page, 12, 14); await publish(page, true, 30_000);
  execFileSync('gh', ['pr', 'merge', first, '--merge'], { stdio: 'pipe' });
  await edit(page, 14, 17); await project(page);
  const git = page.getByRole('region', { name: 'GitHub', exact: true });
  await git.getByRole('button', { name: 'Check for updates', exact: true }).click();
  await expect(git).toContainText('Merge request merged.', { timeout: 30_000 });
  await publish(page, false, 30_000);
  const second = requireValue(await link.getAttribute('href') ?? undefined, 'second request');
  expect(second).not.toBe(first);
  execFileSync('gh', ['pr', 'close', second], { stdio: 'pipe' });
  await project(page); await git.getByRole('button', { name: 'Check for updates', exact: true }).click();
  await expect(git).toContainText('Merge request closed.', { timeout: 30_000 });
  await publish(page, false, 30_000);
  const third = requireValue(await link.getAttribute('href') ?? undefined, 'third request');
  expect(third).not.toBe(second);
  execFileSync('gh', ['pr', 'close', third], { stdio: 'pipe' });
  console.log(JSON.stringify({ repository, root, first, second, third }));
});
