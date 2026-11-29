import type { Page } from '@playwright/test';
import { base64url, EncryptJWT } from 'jose';
import { worker } from '../../worker/index.ts';
import { createNamespace } from '../../scripts/workspace-dev.ts';
import { isRecord, requireValue } from '../../lib/json.ts';
import { execFileSync } from 'node:child_process';
import { sourceQuery } from '../github-source-query.ts';

export function githubFixture(empty = false) {
  let sequence = 1;
  const oid = () => (sequence++).toString(16).padStart(40, '0');
  const commits = new Map<string, Map<string, string>>();
  const refs = new Map<string, string>();
  const pulls = new Map<string, number>();
  const closedPulls = new Map<string, { number: number; state: 'closed'; merged_at: string | null; head: { ref: string; sha: string } }>();
  let nextPull = 1;
  const parents = new Map<string, string>();
  const commitFiles = new Map<string, { filename: string; status: string }[]>();
  if (!empty) { const first = oid(); commits.set(first, new Map([['unrelated.txt', 'Keep this file\n']])); refs.set('main', first); }
  const trees = new Map<string, { files: Map<string, string>; prefix: string }>();
  let initializations = 0;
  const transport: typeof fetch = async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const path = decodeURIComponent(url.pathname), method = options?.method ?? 'GET';
    if (path === '/user') return Response.json({ id: 1, login: 'designer' });
    if (path === '/user/installations') return Response.json({ installations: [{ id: 1 }] });
    if (path === '/user/installations/1/repositories') return Response.json({ repositories: [{ full_name: 'example/tokens' }] });
    if (path === '/repos/example/tokens') return Response.json({ default_branch: 'main', permissions: { push: true } });
    if (path.includes('/git/ref/heads/')) {
      const revision = refs.get(path.split('/git/ref/heads/')[1] ?? '');
      return revision ? Response.json({ object: { sha: revision } }) : new Response(null, { status: 404 });
    }
    if (path.includes('/compare/')) {
      const [base, head] = (path.split('/compare/')[1] ?? '').split('...');
      const ancestors = new Set<string>();
      let cursor = head;
      while (cursor) { ancestors.add(cursor); cursor = parents.get(cursor); }
      cursor = base;
      while (cursor && !ancestors.has(cursor)) cursor = parents.get(cursor);
      return Response.json({ merge_base_commit: { sha: requireValue(cursor, 'common ancestor') } });
    }
    if (path.includes('/git/commits/')) {
      const revision = path.split('/git/commits/')[1] ?? '';
      const files = requireValue(commits.get(revision), 'fixture commit');
      const tree = 'f' + revision.slice(1); trees.set(tree, { files, prefix: '' });
      return Response.json({ tree: { sha: tree } });
    }
    if (path.includes('/commits/') && !path.includes('/git/commits/')) {
      const revision = path.split('/commits/')[1] ?? '', page = Number(url.searchParams.get('page') ?? 1);
      return Response.json({ parents: [{ sha: requireValue(parents.get(revision), 'commit parent') }], files: (commitFiles.get(revision) ?? []).slice((page - 1) * 100, page * 100) });
    }
    if (path.includes('/git/trees/')) {
      const tree = requireValue(trees.get(path.split('/git/trees/')[1] ?? ''), 'fixture tree');
      const entries = new Map<string, object>();
      for (const [name, text] of tree.files) {
        if (!name.startsWith(tree.prefix)) continue;
        const relative = name.slice(tree.prefix.length), directory = relative.indexOf('/');
        if (directory < 0 || url.searchParams.has('recursive')) entries.set(relative, { path: relative, type: 'blob', mode: '100644', size: Buffer.byteLength(text) });
        else {
          const folder = relative.slice(0, directory), sha = oid();
          trees.set(sha, { files: tree.files, prefix: tree.prefix + folder + '/' }); entries.set(folder, { path: folder, type: 'tree', sha });
        }
      }
      return Response.json({ truncated: false, tree: [...entries.values()] });
    }
    if (path.includes('/contents/') && method === 'GET') {
      const files = commits.get(url.searchParams.get('ref') ?? refs.get('main') ?? '');
      const text = files?.get(path.split('/contents/')[1] ?? '');
      return text === undefined ? new Response(null, { status: 404 }) : new Response(text);
    }
    const data: unknown = typeof options?.body === 'string' ? JSON.parse(options.body) : {};
    if (!isRecord(data)) throw new Error('Invalid fixture mutation.');
    if (path.endsWith('/contents/.gitkeep') && method === 'PUT') {
      if (refs.size) throw new Error('Initialization must not overwrite a populated repository.');
      const revision = oid(); commits.set(revision, new Map([['.gitkeep', '']])); refs.set('main', revision); initializations++;
      return Response.json({ commit: { sha: revision } });
    }
    if (path.endsWith('/git/refs')) {
      if (typeof data['ref'] !== 'string' || typeof data['sha'] !== 'string') throw new Error('Invalid ref.');
      refs.set(data['ref'].slice(11), data['sha']); return Response.json({});
    }
    if (path === '/graphql') {
      const read = sourceQuery(data, (revision, name) => commits.get(revision)?.get(name)); if (read) return read;
      const variables = data['variables']; const payload = isRecord(variables) ? variables['input'] : undefined;
      if (!isRecord(payload) || !isRecord(payload['branch']) || !isRecord(payload['fileChanges'])) throw new Error('Invalid commit.');
      const branch = payload['branch']['branchName'];
      if (typeof branch !== 'string' || payload['expectedHeadOid'] !== refs.get(branch)) throw new Error('Stale commit.');
      const files = new Map(requireValue(commits.get(requireValue(refs.get(branch), 'branch')), 'commit'));
      const parent = requireValue(refs.get(branch), 'parent');
      const changed: { filename: string; status: string }[] = [];
      const changes = payload['fileChanges'];
      if (Array.isArray(changes['additions'])) for (const item of changes['additions']) {
        if (!isRecord(item) || typeof item['path'] !== 'string' || typeof item['contents'] !== 'string') throw new Error('Invalid addition.');
        changed.push({ filename: item['path'], status: files.has(item['path']) ? 'modified' : 'added' });
        files.set(item['path'], Buffer.from(item['contents'], 'base64').toString('utf8'));
      }
      if (Array.isArray(changes['deletions'])) for (const item of changes['deletions']) { if (isRecord(item) && typeof item['path'] === 'string') { files.delete(item['path']); changed.push({ filename: item['path'], status: 'removed' }); } }
      const revision = oid(); commits.set(revision, files); refs.set(branch, revision);
      parents.set(revision, parent); commitFiles.set(revision, changed);
      return Response.json({ data: { createCommitOnBranch: { commit: { oid: revision } } } });
    }
    if (path.endsWith('/pulls')) {
      if (method === 'GET') {
        const head = (url.searchParams.get('head') ?? '').split(':')[1] ?? '';
        if (url.searchParams.get('state') === 'closed') { const closed = closedPulls.get(head); return Response.json(closed ? [closed] : []); }
        const number = pulls.get(head); return Response.json(number ? [{ number }] : []);
      }
      if (typeof data['head'] !== 'string') throw new Error('Missing proposal branch.');
      const number = pulls.get(data['head']) ?? nextPull++; pulls.set(data['head'], number); return Response.json({ number });
    }
    throw new Error('Unexpected fixture request ' + method + ' ' + path);
  };
  return { transport, pulls, refs, commits, finish: (branch: string, merged: boolean) => {
    const sha = requireValue(refs.get(branch), 'proposal head');
    closedPulls.set(branch, { number: requireValue(pulls.get(branch), 'request number'), state: 'closed', merged_at: merged ? new Date().toISOString() : null, head: { ref: branch, sha } });
    pulls.delete(branch);
    if (merged) refs.set('main', sha);
  }, initializations: () => initializations, advance: (branch: string, files: Map<string, string>) => {
    const parent = requireValue(refs.get(branch), 'external commit parent'), before = requireValue(commits.get(parent), 'external baseline'), revision = oid();
    const changes = [...new Set([...before.keys(), ...files.keys()])].filter(path => before.get(path) !== files.get(path)).map(filename => ({ filename,
      status: !files.has(filename) ? 'removed' : !before.has(filename) ? 'added' : 'modified' }));
    commits.set(revision, files); refs.set(branch, revision); parents.set(revision, parent); commitFiles.set(revision, changes);
  } };
}

export async function installGitWorker(page: Page, transport: typeof fetch) {
  const key = crypto.getRandomValues(new Uint8Array(32));
  const token = await new EncryptJWT({ gitToken: 'ghu_fixture', gitExp: Math.floor(Date.now() / 1000) + 3600, login: 'designer' })
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' }).setSubject('github:1').setAudience('token-foundry-session').setExpirationTime('1h').encrypt(key);
  const index = createNamespace(true), workspaces = createNamespace(false, index, transport);
  const api = worker(transport);
  await page.route('**/git/**', async route => {
    const original = route.request(), origin = new URL(original.url()).origin;
    const response = await api.fetch(new Request(original.url(), { method: original.method(), headers: { ...original.headers(), Authorization: 'Bearer ' + token },
      ...(original.postData() ? { body: original.postData() } : {}) }), {
      EDITOR_ORIGIN: origin, GITHUB_CLIENT_ID: 'fixture', GITHUB_CLIENT_SECRET: 'fixture', GIT_SESSION_KEY: base64url.encode(key),
      WORKSPACES: workspaces, WORKSPACE_INDEX: index,
    });
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
  });
}

export function liveGitTransport(repository: string): typeof fetch {
  const credential = execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
  return async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname === '/user/installations') return Response.json({ installations: [{ id: 1 }] });
    if (url.pathname === '/user/installations/1/repositories') return Response.json({ repositories: [{ full_name: repository }] });
    const headers = new Headers(options?.headers); headers.set('Authorization', 'Bearer ' + credential);
    return fetch(input, { ...options, headers });
  };
}
