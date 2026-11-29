import assert from 'node:assert/strict';
import { test } from 'node:test';
import { base64url } from 'jose';
import { isRecord, isUnknownArray } from '../lib/json.ts';
import { worker } from '../worker/index.ts';
import { baseChanged } from '../integrations/github/contract.ts';
import { sourceQuery } from './github-source-query.ts';

const origin = 'https://editor.example.test';
const repository = 'org/design-system';
const otherRepo = 'org/second';
const repo = '/repos/' + repository;
const path = 'tokens/system.tokens.json';
const before = '\uFEFF{"text":{"$type":"number","$value":1e0,"$description":"Färg","$extensions":{"se.example":{"$ref":"#/opaque"}}},"alias":{"$ref":"#/text/$value"}}\r\n';
const after = before.replace('1e0', '2');
const movedPath = 'tokens/nested/shared.tokens.json';
const manifestPath = 'tokens/theme.resolver.json';
const manifest = '{"version":"2025.10","resolutionOrder":[]}\n';
const base = '1'.repeat(40);
const changedBase = '2'.repeat(40);
const headCommit = '3'.repeat(40);
const rootTree = '4'.repeat(40);
const tokenTree = '5'.repeat(40);
const config = {
  EDITOR_ORIGIN: origin,
  GITHUB_CLIENT_ID: 'test-client',
  GITHUB_CLIENT_SECRET: 'test-secret',
  GITHUB_APP_SLUG: 'token-foundry',
  GIT_SESSION_KEY: base64url.encode(crypto.getRandomValues(new Uint8Array(32))),
};

await test('the Worker authenticates via GitHub OAuth or Bearer, discovers installed repos and safely retries a reviewed PR', async () => {
  let latest = base;
  let head = '';
  let headOid = '';
  let pullCreated = false;
  let operation: 'edit' | 'create' | 'move' = 'edit';
  let simulateFailure = true;
  let advanceBaseOnCommit = true;
  let oauthExchanges = 0;
  let commits = 0;
  let pullRequests = 0;
  let extraTokenFiles = 0;
  const fixture: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    assert.equal(init?.redirect, 'manual');
    if (url.origin === 'https://github.com' && url.pathname === '/login/oauth/access_token') {
      oauthExchanges++;
      assert(init?.body instanceof URLSearchParams && init.body.has('code_verifier'));
      assert.equal(init.body.get('code'), 'mock-code');
      return Response.json({ access_token: 'ghu_mock', expires_in: 28800 });
    }
    assert.equal(url.origin, 'https://api.github.com');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer ghu_mock');
    const pathname = decodeURIComponent(url.pathname);
    const method = init?.method;
    if (method === 'GET' && pathname === '/user') return Response.json({ id: 101, login: 'designer' });
    if (method === 'GET' && pathname === '/user/installations') return Response.json({
      installations: [{ id: 4, account: { login: 'Org' } }, { id: 5, account: { login: 'Elsewhere' } }],
    });
    if (method === 'GET' && pathname === '/user/installations/4/repositories') return Response.json({
      repositories: [{ full_name: repository }, { full_name: otherRepo }],
    });
    if (method === 'GET' && pathname === '/user/installations/5/repositories') return Response.json({ repositories: [] });
    if (method === 'GET' && pathname === repo) return Response.json({ default_branch: 'main' });
    if (method === 'GET' && pathname === repo + '/git/ref/heads/main') return Response.json({ object: { sha: latest } });
    if (method === 'GET' && pathname === repo + '/git/commits/' + latest) return Response.json({ tree: { sha: rootTree } });
    if (pathname === repo + '/git/trees/' + rootTree && url.searchParams.get('recursive') === '1') return Response.json({
      truncated: false, tree: [{ path: 'root.tokens.json', type: 'blob', mode: '100644', size: Buffer.byteLength(before) }],
    });
    if (pathname === repo + '/git/trees/' + rootTree) return Response.json({
      truncated: false, tree: [{ path: 'tokens', type: 'tree', sha: tokenTree }, { path: '.github', type: 'tree', sha: tokenTree }],
    });
    if (pathname === repo + '/git/trees/' + tokenTree && url.searchParams.get('recursive') === '1') return Response.json({
      truncated: false, tree: [
        { path: 'system.tokens.json', type: 'blob', mode: '100644', size: Buffer.byteLength(before) },
        ...Array.from({ length: extraTokenFiles }, (_, index) => ({
          path: 'components/' + index + '.tokens.json', type: 'blob', mode: '100644', size: Buffer.byteLength(before),
        })),
        { path: 'symlink.tokens.json', type: 'blob', mode: '120000' },
        { path: 'settings.json', type: 'blob', mode: '100644' },
      ],
    });
    if (pathname === repo + '/contents/root.tokens.json') return new Response(before);
    if (pathname === repo + '/contents/' + movedPath && url.searchParams.get('ref') === headCommit) return new Response(before);
    if (pathname === repo + '/contents/' + manifestPath && url.searchParams.get('ref') === headCommit) return new Response(manifest);
    if (pathname === repo + '/contents/' + path) return new Response(url.searchParams.get('ref') === headCommit ? after : before);
    if (pathname.startsWith(repo + '/contents/tokens/components/')) return new Response(before);
    if (method === 'GET' && pathname.startsWith(repo + '/git/ref/heads/token-editor/')) {
      return head && headOid ? Response.json({ object: { sha: headOid } }) : new Response(null, { status: 404 });
    }
    if (method === 'POST') {
      const text = init?.body;
      assert(typeof text === 'string');
      const body: unknown = JSON.parse(text);
      assert(isRecord(body));
      if (pathname === repo + '/git/refs') {
        assert(typeof body['ref'] === 'string' && body['ref'].startsWith('refs/heads/token-editor/'));
        assert.equal(body['sha'], base);
        head = body['ref'].slice('refs/heads/'.length);
        headOid = base;
        return Response.json({}, { status: 201 });
      }
      if (pathname === '/graphql') {
        const read = sourceQuery(body, (revision, name) => revision === headCommit ? name === manifestPath ? manifest : name === movedPath ? before : after : before);
        if (read) return read;
        commits++;
        const { variables } = body;
        assert(isRecord(variables) && isRecord(variables['input']));
        assert.deepEqual(variables['input']['branch'], { repositoryNameWithOwner: repository, branchName: head });
        assert.equal(variables['input']['expectedHeadOid'], base);
        assert.deepEqual(variables['input']['fileChanges'], operation === 'create'
          ? { additions: [{ path: manifestPath, contents: Buffer.from(manifest).toString('base64') }] }
          : operation === 'move' ? { additions: [{ path: movedPath, contents: Buffer.from(before).toString('base64') }], deletions: [{ path }] }
            : { additions: [{ path, contents: Buffer.from(after).toString('base64') }] });
        headOid = headCommit;
        if (advanceBaseOnCommit) latest = changedBase;
        return Response.json({ data: { createCommitOnBranch: { commit: { oid: headCommit } } } });
      }
      if (pathname === repo + '/pulls') {
        pullRequests++;
        assert.equal(body['head'], head);
        assert.equal(body['base'], 'main');
        if (simulateFailure) return new Response(null, { status: 503 });
        pullCreated = true;
        return Response.json({ number: 42 }, { status: 201 });
      }
    }
    if (pathname === repo + '/commits/' + headCommit) {
      return Response.json({ parents: [{ sha: base }], files: [operation === 'create' ? { filename: manifestPath, status: 'added' } :
        operation === 'move' ? { filename: movedPath, previous_filename: path, status: 'renamed' } : { filename: path, status: 'modified' }] });
    }
    if (method === 'GET' && pathname === repo + '/pulls') {
      assert.equal(url.searchParams.get('head'), 'org:' + head);
      return Response.json(pullCreated ? [{ number: 42 }] : []);
    }
    throw new Error('Unexpected fixture request ' + method + ' ' + url.href);
  };

  const app = worker(fixture);
  const request = (suffix: string, init?: RequestInit) => app.fetch(new Request(origin + suffix, init), config);
  assert.equal((await request('/git/session')).status, 401);
  assert.equal((await request('/git/sign-in?mode=native&redirect_uri=https://evil.example/cb')).status, 400);

  const anonRes = await request('/git/session/anonymous', { method: 'POST' });
  assert.equal(anonRes.status, 200);
  const anonBody: unknown = await anonRes.json();
  assert(isRecord(anonBody) && typeof anonBody['token'] === 'string' && typeof anonBody['subject'] === 'string');
  assert(anonBody['subject'].startsWith('anon:'));
  assert.equal((await request('/git/open', { method: 'POST', headers: { Authorization: 'Bearer ' + anonBody['token'], 'Content-Type': 'application/json' }, body: JSON.stringify({ repository }) })).status, 401);

  const start = await request('/git/sign-in');
  assert.equal(start.status, 303);
  const redirect = new URL(start.headers.get('Location') ?? '');
  assert.equal(redirect.searchParams.get('code_challenge_method'), 'S256');
  const oauthCookie = start.headers.getSetCookie()[0]?.split(';')[0] ?? '';
  const callback = '/git/callback?code=mock-code&state=' + redirect.searchParams.get('state');
  assert.equal((await request(callback)).status, 400);
  assert.equal((await request(callback + 'bad', { headers: { Cookie: oauthCookie } })).status, 400);
  assert.equal(oauthExchanges, 0);
  const session = await request(callback, { headers: { Cookie: oauthCookie } });
  assert.equal(session.status, 303);
  assert.equal(oauthExchanges, 1);
  const sessionCookie = session.headers.getSetCookie().find((value) => value.startsWith('__Secure-token-foundry-session='));
  assert(sessionCookie?.includes('HttpOnly') && sessionCookie.includes('Secure') && !sessionCookie.includes('ghu_mock'));

  const sessionHeaders = { Cookie: sessionCookie?.split(';')[0] ?? '' };
  assert.equal((await request('/git/session', { headers: { Authorization: 'Bearer invalid-token' } })).status, 401);
  const status = await request('/git/session', { headers: sessionHeaders });
  assert.equal(status.status, 200);
  assert.deepEqual(await status.json(), {
    login: 'designer',
    repositories: [repository, otherRepo],
    appInstallUrl: 'https://github.com/apps/token-foundry/installations/new',
  });
  const ready = await request('/git/ready', { headers: sessionHeaders });
  assert.match(await ready.text(), /src="\/git\/ready\.js"/u);

  const nativeStart = await request('/git/sign-in?mode=native&redirect_uri=' + encodeURIComponent('http://127.0.0.1:8765/callback'));
  assert.equal(nativeStart.status, 303);
  const nativeRedirectState = new URL(nativeStart.headers.get('Location') ?? '').searchParams.get('state');
  const nativeCookie = nativeStart.headers.getSetCookie()[0]?.split(';')[0] ?? '';
  const nativeDone = await request('/git/callback?code=mock-code&state=' + nativeRedirectState, { headers: { Cookie: nativeCookie } });
  assert.equal(nativeDone.status, 303);
  const nativeTarget = new URL(nativeDone.headers.get('Location') ?? '');
  assert.equal(nativeTarget.origin + nativeTarget.pathname, 'http://127.0.0.1:8765/callback');
  const nativeBearer = decodeURIComponent(nativeTarget.hash.slice('#token='.length));
  assert.equal((await request('/git/session', { headers: { Authorization: 'Bearer ' + nativeBearer } })).status, 200);
  const bearerOpen = await request('/git/open', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + nativeBearer, 'Content-Type': 'application/json' },
    body: JSON.stringify({ repository, root: 'tokens' }),
  });
  assert.equal(bearerOpen.status, 200);

  const post = (route: 'open' | 'propose', data: object, from = origin) => request('/git/' + route, {
    method: 'POST', headers: {
      Cookie: sessionCookie?.split(';')[0] ?? '', Origin: from, 'Content-Type': 'application/json',
    },
    body: JSON.stringify(data),
  });
  assert.equal((await post('open', { repository, root: 'tokens' }, 'https://elsewhere.test')).status, 403);
  const rootOpen = await post('open', { repository, root: '' });
  assert.equal(rootOpen.status, 200);
  assert.deepEqual(await rootOpen.json(), { repository, revision: base, root: '', files: [{ path: 'root.tokens.json', text: before }], excluded: [] });
  const snapshot = await post('open', { repository, root: 'tokens' });
  assert.equal(snapshot.status, 200);
  assert.deepEqual(await snapshot.json(), { repository, revision: base, root: 'tokens', files: [{ path, text: before }], excluded: ['tokens/settings.json'] });
  extraTokenFiles = 27;
  const expanded = await post('open', { repository, root: 'tokens' });
  assert.equal(expanded.status, 200);
  const expandedBody: unknown = await expanded.json();
  assert(isRecord(expandedBody) && isUnknownArray(expandedBody['files']));
  assert.equal(expandedBody['files'].length, 28);
  extraTokenFiles = 40;
  assert.equal((await post('open', { repository, root: 'tokens' })).status, 200);
  extraTokenFiles = 200;
  assert.equal((await post('open', { repository, root: 'tokens' })).status, 422);
  extraTokenFiles = 0;

  const proposal = { repository, root: 'tokens', revision: base, changes: [{ path, before, after }] };
  latest = changedBase;
  const stale = await post('propose', proposal);
  assert.equal(stale.status, 409);
  assert.deepEqual(await stale.json(), {
    code: baseChanged, message: 'The default branch changed. Review the latest revision before opening a pull request.',
  });
  latest = base;
  assert.equal((await post('propose', { ...proposal, changes: [{ path: '.github/workflows/deploy.yml', before, after }] })).status, 400);
  assert.equal((await post('propose', { ...proposal, changes: [{ path, before: '{}', after }] })).status, 409);
  const invalid = await post('propose', { ...proposal, changes: [{ path, before, after: '{"text":{"$type":"number","$value":"invalid"}}' }] });
  assert.equal(invalid.status, 422);
  assert.match(await invalid.text(), /Expected a finite number/u);
  const invalidResolver = await post('propose', { ...proposal, changes: [{ path: manifestPath, before: null, after: JSON.stringify({
    version: '2025.10',
    resolutionOrder: [{ type: 'set', name: 'Only', sources: [{ broken: { $type: 'number', $value: '{missing}' } }] }],
  }) }] });
  assert.equal(invalidResolver.status, 422);
  assert.match(await invalidResolver.text(), /missing/u);
  assert.equal(commits, 0);
  const duringCommit = await post('propose', proposal);
  assert.equal(duringCommit.status, 409);
  assert.deepEqual(await duringCommit.json(), {
    code: baseChanged, message: 'The default branch changed. Review the latest revision before opening a pull request.',
  });
  assert.equal(commits, 1);
  assert.equal(pullRequests, 0);
  latest = base;
  advanceBaseOnCommit = false;
  assert.equal((await post('propose', proposal)).status, 502);
  assert.equal(commits, 1);
  simulateFailure = false;
  const retried = await post('propose', proposal);
  assert.equal(retried.status, 200);
  assert.deepEqual(await retried.json(), { url: 'https://github.com/org/design-system/pull/42', branch: head, revision: headCommit });
  assert.equal((await post('propose', proposal)).status, 200);
  assert.equal(commits, 1);
  assert.equal(pullRequests, 2);
  head = '';
  headOid = '';
  pullCreated = false;
  operation = 'create';
  const addition = { ...proposal, changes: [{ path: manifestPath, before: null, after: manifest }] };
  assert.equal((await post('propose', { ...proposal, changes: [{ path, before: null, after: manifest }] })).status, 400);
  assert.equal((await post('propose', addition)).status, 200);
  assert.equal((await post('propose', addition)).status, 200);
  assert.equal(commits, 2);
  assert.equal(pullRequests, 3);
  head = '';
  headOid = '';
  pullCreated = false;
  operation = 'move';
  const move = { ...proposal, changes: [{ path, before, after: null }, { path: movedPath, before: null, after: before }] };
  assert.equal((await post('propose', move)).status, 200);
  assert.equal((await post('propose', move)).status, 200);
  assert.equal(commits, 3);
  assert.equal(pullRequests, 4);
});
