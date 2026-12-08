import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gzipSync, gunzipSync } from 'node:zlib';
import { base64url } from 'jose';
import { worker } from '../worker/index.ts';
import { createAnonymousSession } from '../worker/auth.ts';
import { anonymousWorkspaceTtlMs, SharedWorkspaceStore, WorkspaceRegistry } from '../worker/workspace.ts';
import { figmaRelayOrigin, parseConnection, parseInviteCode } from '../integrations/figma/transport.ts';
import { workspaceGrantCapability, workspaceInviteCapability } from '../worker/workspace-routes.ts';
import { isRecord } from '../lib/json.ts';
import { maximumProjectPayloadBytes } from '../lib/project.ts';

const origin = 'https://foundry.lindstruct.com';
const workspaceId = 'a'.repeat(64);
const grantId = 'b'.repeat(64);
const url = origin + '/figma/workspaces/' + workspaceId + '/files/' + grantId;
const settings = {
  EDITOR_ORIGIN: origin,
  GITHUB_CLIENT_ID: '',
  GITHUB_CLIENT_SECRET: '',
  GIT_SESSION_KEY: base64url.encode(crypto.getRandomValues(new Uint8Array(32))),
};

await test('public plugin endpoints verify capabilities at the edge and strip spoofed browser identity', async () => {
  let lookups = 0; let forwarded: Request | undefined;
  const connectionKey = '1'.repeat(64);
  const config = { ...settings, FIGMA_CONNECTION_KEY: connectionKey, WORKSPACES: { idFromName: (name: string) => { lookups++; return name; },
    get: () => ({ fetch: (request: Request) => { forwarded = request; return Promise.resolve(Response.json({ ok: true })); } }) } };
  const handler = worker();
  const preflight = await handler.fetch(new Request(url, { method: 'OPTIONS', headers: { Origin: 'null', 'Access-Control-Request-Headers': 'authorization,content-type' } }), config);
  assert.equal(preflight.status, 204); assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), 'null'); assert.equal(lookups, 0);
  const denied = await handler.fetch(new Request(url, { method: 'POST', headers: { Origin: 'null', Authorization: 'Bearer ' + 'c'.repeat(64) }, body: '{}' }), config);
  assert.equal(denied.status, 401); assert.equal(lookups, 0); assert.equal(denied.headers.get('Access-Control-Allow-Origin'), 'null');
  const capability = await workspaceGrantCapability(workspaceId, grantId, connectionKey);
  const response = await handler.fetch(new Request(url, { method: 'POST', headers: {
    Origin: 'null', Authorization: 'Bearer ' + capability, 'X-Foundry-Subject': 'spoofed-user', 'Content-Type': 'application/json',
  }, body: '{}' }), config);
  assert.equal(response.status, 200); assert(forwarded); assert.equal(lookups, 1);
  assert.equal(forwarded.headers.get('X-Foundry-Subject'), null);
  assert.equal(forwarded.headers.get('Authorization'), 'Bearer ' + capability);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'null');
});

await test('plugin relay retains CORS and useful status codes for oversized requests and failed service calls', async () => {
  const config = { ...settings, WORKSPACES: { idFromName: (name: string) => name,
    get: () => ({ fetch: () => Promise.reject(new Error('Injected service failure')) }) } };
  const handler = worker();
  const large = await handler.fetch(new Request(url, { method: 'POST', headers: { Origin: 'null', 'Content-Length': String(maximumProjectPayloadBytes + 1) }, body: '{}' }), config);
  assert.equal(large.status, 413); assert.equal(large.headers.get('Access-Control-Allow-Origin'), 'null');
  assert.match(await large.text(), /size limit/u);
  const unavailable = await handler.fetch(new Request(url, { headers: { Origin: 'null' } }), config);
  assert.equal(unavailable.status, 503); assert.equal(unavailable.headers.get('Access-Control-Allow-Origin'), 'null');
  assert.match(await unavailable.text(), /unavailable/u);
});

await test('an anonymous browser session creates a scoped capability without exposing browser identity', async () => {
  const handler = worker();
  const session = await createAnonymousSession(settings);
  let subject = ''; let grant = ''; let capability = ''; let lookups = 0;
  const config = { ...settings, FIGMA_PLUGIN_ORIGIN: figmaRelayOrigin, FIGMA_CONNECTION_KEY: '1'.repeat(64),
    WORKSPACE_INDEX: { idFromName: (name: string) => name, get: () => ({ fetch: () => Promise.resolve(Response.json({ ok: true })) }) },
    WORKSPACES: {
      idFromName: (name: string) => { lookups++; return name; }, get: () => ({ fetch: async (request: Request) => {
        if (new URL(request.url).pathname === '/access-policy') return Response.json({ owner: true });
        subject = request.headers.get('X-Foundry-Subject') ?? ''; const body: unknown = await request.json();
        assert(isRecord(body) && typeof body['id'] === 'string' && typeof body['secret'] === 'string');
        grant = body['id']; capability = body['secret'];
        return Response.json({ ok: true });
      } }),
    } };
  const request = () => new Request(origin + '/git/workspaces/' + workspaceId + '/documents', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.token },
    body: JSON.stringify({ document: 'doc-1', name: 'Design', role: 'library' }),
  });
  const response = await handler.fetch(request(), config); assert.equal(response.status, 200);
  const data: unknown = await response.json(); assert(isRecord(data) && typeof data['connection'] === 'string');
  const connection = parseConnection(data['connection']);
  assert.equal(new URL(connection.url).origin, figmaRelayOrigin); assert.equal(subject, session.subject);
  assert.equal(connection.secret, await workspaceGrantCapability(workspaceId, grant, config.FIGMA_CONNECTION_KEY)); assert.equal(connection.secret, capability);
  const invalid = await handler.fetch(request(), { ...config, FIGMA_PLUGIN_ORIGIN: 'https://attacker.example' });
  assert.equal(invalid.status, 503); assert.equal(lookups, 2);
});

await test('manual pairing invites are created by Foundry, redeemed once by the plugin, and reject reuse or wrong secrets', async () => {
  const session = await createAnonymousSession(settings);
  const storageMap = new Map<string, unknown>();
  const store = new SharedWorkspaceStore({
    storage: { get: key => Promise.resolve(structuredClone(storageMap.get(key))), put: (key, val) => { storageMap.set(key, structuredClone(val)); return Promise.resolve(); } },
    blockConcurrencyWhile: fn => fn(),
  });
  const baseFiles = [{ path: 'tokens.json', text: JSON.stringify({ space: { $type: 'number', $value: 8 } }) }];
  assert.equal((await store.fetch(new Request('https://workspace/create', {
    method: 'POST', headers: { 'X-Foundry-Subject': session.subject },
    body: JSON.stringify({ id: workspaceId, snapshot: { name: 'Invite test', files: baseFiles, baseline: baseFiles } }),
  }))).status, 200);
  const handler = worker();
  const config = {
    ...settings,
    FIGMA_PLUGIN_ORIGIN: figmaRelayOrigin,
    FIGMA_CONNECTION_KEY: '1'.repeat(64),
    WORKSPACE_INDEX: { idFromName: (name: string) => name, get: () => ({ fetch: () => Promise.resolve(Response.json({ ok: true })) }) },
    WORKSPACES: { idFromName: () => workspaceId, get: () => store },
  };
  const created = await handler.fetch(new Request(origin + '/git/workspaces/' + workspaceId + '/invites', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.token },
    body: JSON.stringify({ role: 'concept' }),
  }), config);
  assert.equal(created.status, 200);
  const inviteData: unknown = await created.json();
  assert(isRecord(inviteData) && typeof inviteData['code'] === 'string');
  const invite = parseInviteCode(inviteData['code']);
  const inviteId = invite.url.split('/').at(-1) ?? '';
  assert.equal(invite.secret, await workspaceInviteCapability(workspaceId, inviteId, config.FIGMA_CONNECTION_KEY));
  const wrongSecret = await store.fetch(new Request('https://workspace/invite/' + inviteId, {
    method: 'POST', headers: { Authorization: 'Bearer ' + '0'.repeat(64), 'Content-Type': 'application/json' },
    body: JSON.stringify({ document: 'doc-1', name: 'Concept', grant: grantId, secret: 'd'.repeat(64) }),
  }));
  assert.equal(wrongSecret.status, 403);
  const redeemed = await store.fetch(new Request('https://workspace/invite/' + inviteId, {
    method: 'POST', headers: { Authorization: 'Bearer ' + invite.secret, 'Content-Type': 'application/json' },
    body: JSON.stringify({ document: 'doc-1', name: 'Concept file', grant: grantId, secret: 'd'.repeat(64) }),
  }));
  assert.equal(redeemed.status, 200);
  const redeemedBody: unknown = await redeemed.json();
  assert(isRecord(redeemedBody) && redeemedBody['role'] === 'concept');
  const replay = await store.fetch(new Request('https://workspace/invite/' + inviteId, {
    method: 'POST', headers: { Authorization: 'Bearer ' + invite.secret, 'Content-Type': 'application/json' },
    body: JSON.stringify({ document: 'doc-1', name: 'Concept file', grant: 'e'.repeat(64), secret: 'f'.repeat(64) }),
  }));
  assert.equal(replay.status, 410);
  const otherGrant = 'e'.repeat(64), otherSecret = 'f'.repeat(64);
  const additional = await store.fetch(new Request('https://workspace/documents', { method: 'POST', headers: { 'X-Foundry-Subject': session.subject },
    body: JSON.stringify({ document: 'doc-1', name: 'Concept file', role: 'concept', id: otherGrant, secret: otherSecret }) }));
  assert.equal(additional.status, 200);
  const cancelled = await store.fetch(new Request('https://workspace/file/' + grantId, { method: 'POST', headers: { Authorization: 'Bearer ' + 'd'.repeat(64) }, body: JSON.stringify({ action: 'disconnect', grant: otherGrant }) }));
  assert.equal(cancelled.status, 200);
  assert.equal((await store.fetch(new Request('https://workspace/file/' + grantId, { headers: { Authorization: 'Bearer ' + 'd'.repeat(64) } }))).status, 410);
  assert.equal((await store.fetch(new Request('https://workspace/file/' + otherGrant, { headers: { Authorization: 'Bearer ' + otherSecret } }))).status, 200);
  const retained: unknown = await (await store.fetch(new Request('https://workspace/workspace', { headers: { 'X-Foundry-Subject': session.subject } }))).json();
  assert(isRecord(retained) && isRecord(retained['draft'])); assert.deepEqual(retained['draft']['files'], baseFiles);
});

await test('anonymous sessions enforce workspace caps and alarm eviction expires stale anonymous drafts only', async () => {
  const registries = new Map<string, WorkspaceRegistry>();
  const registryNamespace = {
    idFromName: (name: string) => name,
    get: (name: unknown) => {
      const key = String(name);
      let entry = registries.get(key);
      if (!entry) {
        const values = new Map<string, unknown>();
        entry = new WorkspaceRegistry({
          storage: {
            get: item => Promise.resolve(structuredClone(values.get(item))),
            put: (item, value) => { values.set(item, structuredClone(value)); return Promise.resolve(); },
          },
          blockConcurrencyWhile: fn => fn(),
        });
        registries.set(key, entry);
      }
      return entry;
    },
  };
  const stores = new Map<string, { store: SharedWorkspaceStore; values: Map<string, unknown>; alarms: number[] }>();
  const workspaceNamespace = {
    idFromName: (name: string) => name,
    get: (name: unknown) => {
      const key = String(name);
      let entry = stores.get(key);
      if (!entry) {
        const values = new Map<string, unknown>();
        const alarms: number[] = [];
        const store = new SharedWorkspaceStore({
          storage: {
            get: item => Promise.resolve(structuredClone(values.get(item))),
            put: (item, value) => { values.set(item, structuredClone(value)); return Promise.resolve(); },
            delete: item => Promise.resolve(values.delete(item)),
            deleteAll: () => { values.clear(); return Promise.resolve(); },
            setAlarm: when => { alarms.push(when); return Promise.resolve(); },
          },
          blockConcurrencyWhile: fn => fn(),
        }, { WORKSPACE_INDEX: registryNamespace });
        entry = { store, values, alarms };
        stores.set(key, entry);
      }
      return entry.store;
    },
  };
  const handler = worker();
  const session = await createAnonymousSession(settings);
  const config = { ...settings, WORKSPACES: workspaceNamespace, WORKSPACE_INDEX: registryNamespace };
  const baseFiles = [{ path: 'tokens.json', text: JSON.stringify({ space: { $type: 'number', $value: 8 } }) }];
  const create = (client: string) => handler.fetch(new Request(origin + '/git/workspaces', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.token },
    body: JSON.stringify({ client, snapshot: { name: 'Draft ' + client, files: baseFiles, baseline: baseFiles } }),
  }), config);
  await Array.from({ length: 10 }, (_, index) => index).reduce(async (previous, index) => {
    await previous;
    assert.equal((await create('client-' + index)).status, 200);
  }, Promise.resolve());
  assert.equal((await create('client-10')).status, 409);

  const firstEntry = [...stores.values()][0];
  assert(firstEntry && firstEntry.alarms.length > 0);
  const rawStored = await firstEntry.store.fetch(new Request('https://workspace/workspace', { headers: { 'X-Foundry-Subject': session.subject } }));
  assert.equal(rawStored.status, 200);
  const cloud: unknown = await rawStored.json();
  assert(isRecord(cloud) && isRecord(cloud['access']));
  assert.equal(cloud['access']['kind'], 'anonymous');
  assert(typeof cloud['access']['expiresAt'] === 'number' && cloud['access']['expiresAt'] > Date.now());
  // Simulate an old activity timestamp beyond the 30-day TTL and trigger alarm().
  const bank = firstEntry.values.get('workspace-head');
  const count = Number(firstEntry.values.get('workspace:' + String(bank) + ':count'));
  const parts = Array.from({ length: count }, (_, idx) => firstEntry.values.get('workspace:' + String(bank) + ':' + idx));
  assert(parts.every((part): part is Uint8Array => part instanceof Uint8Array));
  const parsed: unknown = JSON.parse(gunzipSync(Buffer.concat(parts)).toString('utf8'));
  assert(isRecord(parsed) && isRecord(parsed['workspace']) && Array.isArray(parsed['workspace']['activity']) && isRecord(parsed['workspace']['activity'][0]));
  parsed['workspace']['activity'][0]['at'] = Date.now() - anonymousWorkspaceTtlMs - 1000;
  firstEntry.values.set('workspace:' + String(bank) + ':count', 1);
  firstEntry.values.set('workspace:' + String(bank) + ':0', gzipSync(JSON.stringify(parsed)));
  await firstEntry.store.alarm();
  assert.equal(firstEntry.values.size, 0);
});

await test('pairing seed uploads snapshot for new workspace creation and clears after approval', async () => {
  const registries = new Map<string, WorkspaceRegistry>();
  const stores = new Map<string, SharedWorkspaceStore>();
  const registryNamespace = {
    idFromName: (name: string) => name,
    get: (key: string) => {
      let reg = registries.get(key);
      if (!reg) {
        const values = new Map<string, unknown>();
        reg = new WorkspaceRegistry({
          storage: {
            get: item => Promise.resolve(structuredClone(values.get(item))),
            put: (item, value) => { values.set(item, structuredClone(value)); return Promise.resolve(); },
          },
          blockConcurrencyWhile: fn => fn(),
        });
        registries.set(key, reg);
      }
      return reg;
    },
  };
  const workspaceNamespace = {
    idFromName: (name: string) => name,
    get: (key: string) => {
      let store = stores.get(key);
      if (!store) {
        const values = new Map<string, unknown>();
        store = new SharedWorkspaceStore({
          storage: {
            get: item => Promise.resolve(structuredClone(values.get(item))),
            put: (item, value) => { values.set(item, structuredClone(value)); return Promise.resolve(); },
          },
          blockConcurrencyWhile: fn => fn(),
        }, { WORKSPACE_INDEX: registryNamespace });
        stores.set(key, store);
      }
      return store;
    },
  };
  const handler = worker();
  const session = await createAnonymousSession(settings);
  const config = { ...settings, FIGMA_PLUGIN_ORIGIN: figmaRelayOrigin, WORKSPACES: workspaceNamespace, WORKSPACE_INDEX: registryNamespace };
  const pairId = 'e'.repeat(64);
  const pairSecret = 'f'.repeat(64);
  const seedFiles = [{ path: 'tokens.tokens.json', text: JSON.stringify({ ocean: { $type: 'number', $value: 12 } }) }];

  const seedRes = await handler.fetch(new Request(origin + '/figma/pairing/' + pairId, {
    method: 'POST',
    headers: { Origin: 'null', 'Content-Type': 'application/json', Authorization: 'Bearer ' + pairSecret },
    body: JSON.stringify({ name: 'Figma Brand', files: seedFiles }),
  }), config);
  assert.equal(seedRes.status, 200);
  assert.equal(seedRes.headers.get('Access-Control-Allow-Origin'), 'null');

  const wrongSecret = await handler.fetch(new Request(origin + '/git/workspaces/pairing-seed', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.token },
    body: JSON.stringify({ pair: pairId, secret: '0'.repeat(64) }),
  }), config);
  assert.equal(wrongSecret.status, 403);

  const readSeed = await handler.fetch(new Request(origin + '/git/workspaces/pairing-seed', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.token },
    body: JSON.stringify({ pair: pairId, secret: pairSecret }),
  }), config);
  assert.equal(readSeed.status, 200);
  const seedData: unknown = await readSeed.json();
  assert(isRecord(seedData) && seedData['hasSeed'] === true && seedData['name'] === 'Figma Brand');

  const created = await handler.fetch(new Request(origin + '/git/workspaces', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.token },
    body: JSON.stringify({ client: 'from-figma-1', snapshot: { name: 'Figma Brand', files: seedFiles, baseline: seedFiles } }),
  }), config);
  assert.equal(created.status, 200);
  const ws: unknown = await created.json();
  assert(isRecord(ws) && typeof ws['id'] === 'string');

  const approved = await handler.fetch(new Request(origin + '/git/workspaces/' + ws['id'] + '/pair', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.token },
    body: JSON.stringify({ pair: pairId, secret: pairSecret, document: 'doc-figma-1', name: 'Brand File', role: 'library' }),
  }), config);
  assert.equal(approved.status, 200);

  const poll = await handler.fetch(new Request(origin + '/figma/pairing/' + pairId, {
    headers: { Origin: 'null', Authorization: 'Bearer ' + pairSecret },
  }), config);
  assert.equal(poll.status, 200);
  const polled: unknown = await poll.json();
  assert(isRecord(polled) && typeof polled['connection'] === 'string');

  const readAfter = await handler.fetch(new Request(origin + '/git/workspaces/pairing-seed', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.token },
    body: JSON.stringify({ pair: pairId, secret: pairSecret }),
  }), config);
  const afterData: unknown = await readAfter.json();
  assert(isRecord(afterData) && afterData['hasSeed'] === false);
});
