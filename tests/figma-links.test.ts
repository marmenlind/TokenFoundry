import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SharedWorkspaceStore } from '../worker/workspace.ts';
import { fileLinkState, isWorkspaceView } from '../integrations/workspace/model.ts';
import { isRecord } from '../lib/json.ts';

const files = (gap = 8) => [{ path: 'tokens.json', text: '{"gap":{"$type":"number","$value":' + gap + '},"alias":{"$type":"number","$value":"{gap}"}}\n' }];
const snapshot = (gap = 8) => ({ name: 'Links', files: files(gap), baseline: files() });
async function fixture() {
  const values = new Map<string, unknown>();
  const store = new SharedWorkspaceStore({ storage: { get: key => Promise.resolve(structuredClone(values.get(key))),
    put: (key, value) => { values.set(key, structuredClone(value)); return Promise.resolve(); } }, blockConcurrencyWhile: action => action() });
  const api = (path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') => store.fetch(new Request('https://workspace/' + path, {
    method, headers: { 'X-Foundry-Subject': 'github:owner', 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
  assert.equal((await api('create', { id: 'a'.repeat(64), snapshot: snapshot() })).status, 200);
  const view = async () => { const result: unknown = await (await api('workspace')).json(); assert(isWorkspaceView(result)); return result; };
  const pair = (document: string, id: string) => api('documents', { document, name: document, role: 'library', id: id.repeat(64), secret: 'f'.repeat(64) });
  const native = (id: string, body?: unknown) => store.fetch(new Request('https://workspace/file/' + id.repeat(64), {
    method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + 'f'.repeat(64) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
  return { store, api, view, pair, native };
}

await test('last-device revocation and expiry remove clean links while preserving other devices and project sources', async () => {
  const app = await fixture();
  assert.equal((await app.pair('library', 'b')).status, 200);
  assert.equal((await app.pair('library', 'c')).status, 200);
  assert.equal((await app.api('revoke', { document: 'library', grant: 'b'.repeat(64) })).status, 200);
  assert.equal((await app.view()).documents.length, 1);
  assert.equal((await app.native('b')).status, 410); assert.equal((await app.native('c')).status, 200);
  assert.equal((await app.api('revoke', { document: 'library' })).status, 200);
  assert.equal((await app.view()).documents.length, 0); assert.deepEqual((await app.view()).draft.files, files());
  assert.equal((await app.pair('expiring-library', 'd')).status, 200);
  const now = Date.now;
  Date.now = () => now() + 9 * 60 * 60 * 1000;
  try { assert.equal((await app.view()).documents.length, 0); assert.equal((await app.native('d')).status, 410); }
  finally { Date.now = now; }
  assert.deepEqual((await app.view()).draft.files, files());
  await app.pair('active-removal', 'e');
  const beforePairing = fileLinkState(await app.view(), 'active-removal');
  await app.pair('active-removal', '9');
  assert.equal((await app.api('unlink', { document: 'active-removal', before: beforePairing })).status, 409);
  assert.equal((await app.native('9')).status, 200);
  assert.equal((await app.api('unlink', { document: 'active-removal', before: fileLinkState(await app.view(), 'active-removal') })).status, 200);
  assert.equal((await app.native('e')).status, 410); assert.equal((await app.native('9')).status, 410);
  assert.deepEqual((await app.view()).draft.files, files());
});

await test('revoked pending edits remain reviewable; scoped reconnect, stale-safe removal and final resolution preserve the project', async () => {
  const app = await fixture(); await app.pair('pending-library', 'b');
  const baseline = (await app.view()).draft.revision;
  await app.api('workspace', { before: baseline, snapshot: snapshot(12) }, 'PUT');
  const proposal = { schemaVersion: 1, sourceRevision: baseline, changes: [{ path: 'gap', before: 8, after: 14 }] };
  const submitted: unknown = await (await app.native('b', proposal)).json(); assert(isRecord(submitted) && submitted['accepted'] === false);
  await app.api('revoke', { document: 'pending-library' });
  const retained = await app.view(); assert.equal(retained.documents.length, 1); assert.equal(retained.incoming.length, 1);
  assert.deepEqual(retained.incoming[0]?.proposal, proposal); assert.equal((await app.native('b')).status, 410);
  assert.equal((await app.api('review?document=pending-library&replica=' + 'b'.repeat(64))).status, 200);
  assert.equal((await app.api('invites', { id: 'c'.repeat(64), secret: 'e'.repeat(64), role: 'library', document: 'pending-library' })).status, 200);
  const redeem = (document: string) => app.store.fetch(new Request('https://workspace/invite/' + 'c'.repeat(64), {
    method: 'POST', headers: { Authorization: 'Bearer ' + 'e'.repeat(64) }, body: JSON.stringify({ document, name: document, grant: 'd'.repeat(64), secret: 'f'.repeat(64) }) }));
  assert.equal((await redeem('wrong-file')).status, 403); assert.equal((await app.view()).incoming.length, 1);
  assert.equal((await redeem('pending-library')).status, 200); assert.equal((await app.native('d')).status, 200);
  assert.equal((await app.view()).documents.length, 1); assert.equal((await app.view()).incoming.length, 1);
  await app.api('revoke', { document: 'pending-library' });
  await app.api('invites', { id: '5'.repeat(64), secret: '4'.repeat(64), role: 'library', document: 'pending-library' });
  const current = await app.view();
  await app.api('review', { document: 'pending-library', replica: 'b'.repeat(64), revision: current.draft.revision, drafts: [{ path: 'gap', keep: 'custom', text: '13', inputKind: 'value' }] });
  assert.equal((await app.api('unlink', { document: 'pending-library', before: fileLinkState(current, 'pending-library') })).status, 409);
  assert.equal((await app.view()).incoming.length, 1);
  const reviewed = await app.view();
  await app.api('name', { before: reviewed.draft.revision, name: 'Renamed project' });
  assert.equal((await app.api('unlink', { document: 'pending-library', before: fileLinkState(reviewed, 'pending-library') })).status, 200);
  const removed = await app.view(); assert.equal(removed.documents.length, 0); assert.equal(removed.incoming.length, 0);
  assert.deepEqual(removed.draft.files, files(12)); assert.equal((await app.native('d')).status, 410);
  assert.equal((await app.store.fetch(new Request('https://workspace/invite/' + '5'.repeat(64), { method: 'POST', headers: { Authorization: 'Bearer ' + '4'.repeat(64) }, body: JSON.stringify({ document: 'pending-library', name: 'Old file', grant: '7'.repeat(64), secret: 'f'.repeat(64) }) }))).status, 410);

  await app.pair('resolve-library', '6');
  const before = (await app.view()).draft.revision;
  await app.api('workspace', { before, snapshot: snapshot(16) }, 'PUT');
  const pending = { schemaVersion: 1, sourceRevision: before, changes: [{ path: 'gap', before: 12, after: 14 }] };
  await app.native('6', pending); await app.api('revoke', { document: 'resolve-library' });
  assert.equal((await app.view()).documents.length, 1);
  const resolved: unknown = await (await app.api('resolve', { document: 'resolve-library', replica: '6'.repeat(64), proposal: pending, revision: (await app.view()).draft.revision, choices: [{ path: 'gap', value: 14 }] })).json();
  assert(isRecord(resolved) && resolved['accepted'] === true);
  assert.equal((await app.view()).documents.length, 0); assert.equal((await app.view()).incoming.length, 0);
  assert.deepEqual((await app.view()).draft.files, files(14));
});
