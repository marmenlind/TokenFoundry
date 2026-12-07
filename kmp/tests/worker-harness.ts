import type { Page } from '@playwright/test';
import { base64url, EncryptJWT } from 'jose';
import { worker } from '../../worker/index.ts';
import { createNamespace } from '../../scripts/workspace-dev.ts';
import { githubFixture } from './git-worker-harness.ts';

/** Real Worker handlers and stores with in-memory GitHub; no external writes. */
export async function installWorker(page: Page) {
  const fixture = githubFixture();
  const key = crypto.getRandomValues(new Uint8Array(32));
  const token = await new EncryptJWT({ gitToken: 'ghu_fixture', gitExp: Math.floor(Date.now() / 1000) + 3600, login: 'designer' })
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' }).setSubject('github:1').setAudience('token-foundry-session').setExpirationTime('1h').encrypt(key);
  const index = createNamespace(true), workspaces = createNamespace(false, index, fixture.transport);
  const api = worker(fixture.transport);
  const config = { EDITOR_ORIGIN: process.env.FOUNDRY_KMP_TEST_ORIGIN || 'http://127.0.0.1:8081', GITHUB_CLIENT_ID: 'fixture', GITHUB_CLIENT_SECRET: 'fixture', GIT_SESSION_KEY: base64url.encode(key), WORKSPACES: workspaces, WORKSPACE_INDEX: index };
  await page.route('**/git/**', async route => {
    const request = route.request();
    const result = await api.fetch(new Request(request.url(), { method: request.method(), headers: { ...request.headers(), Authorization: 'Bearer ' + token }, ...(request.postData() ? { body: request.postData() } : {}) }), config);
    await route.fulfill({ status: result.status, headers: Object.fromEntries(result.headers), body: Buffer.from(await result.arrayBuffer()) });
  });
  return {
    request: (url: string, method = 'GET', body?: unknown, secret?: string) => api.fetch(new Request(url, { method, headers: { ...(secret ? { Authorization: 'Bearer ' + secret } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), config),
  };
}
