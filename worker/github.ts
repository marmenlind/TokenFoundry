import { base64url } from 'jose';
import { baseChanged, commitOid, proposalBranch, proposalUnavailable, repositoryName } from '../integrations/github/contract.ts';
import type { PullRequestProposal, RepositorySnapshot } from '../integrations/github/contract.ts';
import { compileResolver, isResolverFile } from '../lib/resolver.ts';
import { parseTokenFile } from '../lib/parse-token-file.ts';
import type { TokenFile } from '../lib/token-types.ts';
import { errorMessage, isRecord, isUnknownArray } from '../lib/json.ts';
import { reviewRepositorySources } from '../lib/workspace.ts';
import { fail, limitedText } from './http.ts';
import { parseProject, projectFile, projectMembers, validProjectPath } from '../lib/project.ts';

export const maximumFileBytes = 512 * 1024;
export const maximumWorkspaceBytes = 2 * 1024 * 1024;
// Opening a workspace fetches each file plus authentication and Git metadata.
const maximumFiles = 40;
const maximumChanges = 16;
const apiOrigin = 'https://api.github.com';
const tokenFile = /(?:^|\/)(?:tokens\.json|[^/]+\.tokens(?:\.json)?)$/iu;
const resolverFile = /\.resolver\.json$/iu;
const encoder = new TextEncoder();

function staleBase(): never {
  return fail(409, 'The default branch changed. Review the latest revision before opening a pull request.', baseChanged);
}

function safePath(path: string): boolean {
  return validProjectPath(path);
}

export function normalizeRoot(value: unknown): string {
  if (value === undefined || value === '' || value === '/' || value === '.') return '';
  if (typeof value !== 'string') fail(400, 'Enter a valid token folder path.');
  const trimmed = value.replace(/^\/+|\/+$/gu, '');
  if (!trimmed) return '';
  if (!safePath(trimmed) || trimmed.split('/').length > 5) fail(400, 'Enter a valid token folder path.');
  return trimmed;
}

export interface GitProvider {
  login(): Promise<string>;
  availableRepositories(): Promise<string[]>;
  canEdit(): Promise<boolean>;
  open(repository: string, root: string, branch?: string, destination?: boolean): Promise<RepositorySnapshot>;
  propose(root: string, proposal: PullRequestProposal, beforeWrite?: () => Promise<void>): Promise<{ url: string; branch: string; revision: string }>;
  recoverProposal(proposal: PullRequestProposal): Promise<{ url: string; branch: string; revision: string } | undefined>;
}

export async function githubSession(token: string, transport: typeof fetch, appSlug?: string) {
  const client = new GitHub('', token, transport);
  const [login, repositories] = await Promise.all([client.login(), client.availableRepositories()]);
  return {
    login,
    repositories,
    ...(appSlug ? { appInstallUrl: 'https://github.com/apps/' + encodeURIComponent(appSlug) + '/installations/new' } : {}),
  };
}

function oid(value: unknown): string {
  if (typeof value !== 'string' || !commitOid.test(value)) fail(502, 'GitHub returned an invalid commit or tree.');
  return value;
}

function object(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) fail(502, 'GitHub returned an unexpected response.');
  return value;
}

function base64(text: string): string {
  const value = base64url.encode(encoder.encode(text)).replaceAll('-', '+').replaceAll('_', '/');
  return value.padEnd(Math.ceil(value.length / 4) * 4, '=');
}

function apiError(response: Response): never {
  if (response.status === 401) fail(401, 'Your GitHub session has expired. Sign in again.');
  if (response.status === 429 || response.headers.get('X-RateLimit-Remaining') === '0') fail(429, 'GitHub rate limited this request. Try again later.');
  if (response.status === 403 || response.status === 404) fail(403, 'Check your repository access and the GitHub App installation.');
  return fail(502, 'GitHub could not complete the request. Try again.');
}

interface Project {
  branch: string;
  baseBranch: string;
  pullRequest?: string;
  revision: string;
  files: string[];
  size: number;
  documents: Map<string, string>;
  entries: Map<string, unknown>;
}

export class GitHub implements GitProvider {
  readonly #repository: string;
  readonly #prefix: string;
  readonly #headers: Record<string, string>;
  readonly #transport: typeof fetch;

  constructor(repository: string, token: string, transport: typeof fetch) {
    this.#repository = repository;
    this.#prefix = '/repos/' + repository;
    this.#headers = { Authorization: 'Bearer ' + token, 'User-Agent': 'TokenFoundry', 'X-GitHub-Api-Version': '2022-11-28' };
    this.#transport = transport;
  }

  async #request(path: string, body?: Record<string, unknown>, accept = 'application/vnd.github+json') {
    return this.#transport(new URL(path, apiOrigin), {
      method: body ? 'POST' : 'GET',
      headers: { ...this.#headers, Accept: accept, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : null,
      redirect: 'manual',
    });
  }

  async #json(path: string, body?: Record<string, unknown>): Promise<unknown> {
    const response = await this.#request(path, body);
    if (!response.ok) apiError(response);
    const value: unknown = JSON.parse(await limitedText(response, maximumWorkspaceBytes, 502));
    return value;
  }

  async login(): Promise<string> {
    const profile = object(await this.#json('/user'));
    if (typeof profile['login'] !== 'string' || !profile['login']) fail(502, 'GitHub did not return an account name.');
    return profile['login'];
  }

  async #list(path: string, key: string, page = 1): Promise<Record<string, unknown>[]> {
    const payload = object(await this.#json(path + '?per_page=100&page=' + page));
    const entries = payload[key];
    if (!isUnknownArray(entries)) fail(502, 'GitHub did not return a repository list.');
    const batch = entries.map(object);
    return entries.length === 100 ? batch.concat(await this.#list(path, key, page + 1)) : batch;
  }

  async availableRepositories(): Promise<string[]> {
    const installations = await this.#list('/user/installations', 'installations');
    const eligible = installations.flatMap(({ id }) =>
      typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? [id] : []);
    if (!eligible.length) return [];
    const repositories = await Promise.all(eligible.map((id) => this.#list('/user/installations/' + id + '/repositories', 'repositories')));
    const seen = new Set<string>();
    const available: string[] = [];
    for (const entry of repositories.flat()) {
      const name = entry['full_name'];
      if (typeof name === 'string' && repositoryName.test(name)) {
        const lower = name.toLowerCase();
        if (!seen.has(lower)) {
          seen.add(lower);
          available.push(name);
        }
      }
    }
    return available.toSorted((left, right) => left.localeCompare(right, 'en'));
  }

  async #tree(tree: string, recursive = false) {
    const response = object(await this.#json(this.#prefix + '/git/trees/' + tree + (recursive ? '?recursive=1' : '')));
    if (response['truncated'] !== false || !isUnknownArray(response['tree'])) fail(422, 'The repository tree is too large or could not be read.');
    return response['tree'].map(object);
  }

  async #directoryTree(tree: string, [directory, ...rest]: string[], create = false): Promise<string | undefined> {
    if (!directory) return tree;
    const entries = await this.#tree(tree);
    const next = entries.find((item) => item['path'] === directory && item['type'] === 'tree');
    if (!next) {
      if (entries.some(item => item['path'] === directory)) fail(422, 'A file blocks the destination folder.');
      if (create) return undefined;
      fail(422, 'The token folder does not exist on the default branch.');
    }
    return this.#directoryTree(oid(next['sha']), rest, create);
  }

  async #project(root: string, requestedBranch?: string, destination = false, requested: readonly string[] = []): Promise<Project> {
    const metadata = object(await this.#json(this.#prefix));
    const baseBranch = metadata['default_branch'];
    if (typeof baseBranch !== 'string' || !baseBranch) fail(422, 'The repository has no default branch.');
    let pullRequest: string | undefined;
    if (requestedBranch) {
      if (!proposalBranch.test(requestedBranch)) fail(400, 'Open a proposal created in Foundry.');
      pullRequest = await this.#findPull(this.#repository, requestedBranch, baseBranch);
      if (!pullRequest) fail(409, 'This proposal was merged or closed. Review the latest repository version to continue your draft.', proposalUnavailable);
    }
    const branch = requestedBranch ?? baseBranch;
    const revision = await this.#ref(branch, destination && !requestedBranch);
    if (!revision && destination && !requestedBranch) return { branch, baseBranch, revision: '0'.repeat(40), files: [], size: 0, documents: new Map(), entries: new Map() };
    if (!revision) fail(409, 'This proposal branch is unavailable. Review the latest repository version to continue your draft.', requestedBranch ? proposalUnavailable : baseChanged);
    const commit = object(await this.#json(this.#prefix + '/git/commits/' + revision));
    const rootTree = oid(object(commit['tree'])['sha']);
    const tree = root ? await this.#directoryTree(rootTree, root.split('/'), destination) : rootTree;
    const entries = tree ? await this.#tree(tree, true) : [];
    const prefix = root ? root + '/' : '';
    const occupied = new Map(entries.flatMap(({ path, type }) =>
      typeof path === 'string' ? [[prefix + path, type] as const] : []));
    const candidates = new Map(entries.flatMap(({ path, type, mode, size: bytes }) =>
      type === 'blob' && mode === '100644' && typeof path === 'string' && safePath(path) ?
        [[prefix + path, bytes] as const] : []));
    const files = new Set<string>();
    const documents = new Map<string, string>();
    let size = 0;
    function include(path: string) {
      if (files.has(path) || !candidates.has(path)) return;
      const bytes = candidates.get(path);
      if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 0 || bytes > maximumFileBytes) {
        fail(422, 'A token or Resolver source exceeds the size limit or could not be read.');
      }
      size += bytes;
      files.add(path);
      if (files.size > maximumFiles || size > maximumWorkspaceBytes) fail(422, 'The token workspace exceeds the size limit.');
    }
    const portableManifest = prefix + projectFile;
    if (candidates.has(portableManifest)) {
      include(portableManifest);
      const text = await this.#file(portableManifest, revision);
      documents.set(portableManifest, text);
      let declaration;
      try { declaration = parseProject(text); }
      catch (failure) { fail(422, errorMessage(failure)); }
      for (const relative of declaration.files) {
        const path = prefix + relative;
        if (!candidates.has(path)) fail(422, 'Project source missing: ' + relative + '.');
        include(path);
      }
    } else for (const path of candidates.keys()) {
      if (tokenFile.test(path) || resolverFile.test(path)) include(path);
    }
    for (const relative of requested) {
      if (!safePath(relative)) fail(400, 'Invalid project source path.');
      include(prefix + relative);
    }
    if (!files.size && !destination) fail(422, 'The token folder contains no token files or Resolver documents.');

    if ([...files].some(path => resolverFile.test(path))) {
      const expandSources = async (): Promise<void> => {
        const pending = [...files].filter(path => !documents.has(path));
        if (!pending.length) return;
        const texts = await Promise.all(pending.map(async path => [path, await this.#file(path, revision)] as const));
        for (const [path, text] of texts) documents.set(path, text);
        const parsed = [...documents].flatMap(([path, text]): TokenFile[] => {
          try { return [{ path, tree: parseTokenFile(text, path) }]; }
          catch { return []; }
        });
        for (const document of parsed.filter(isResolverFile)) {
          for (const path of compileResolver(document, parsed).sourceFiles) {
            include(path);
          }
        }
        await expandSources();
      };
      await expandSources();
    }
    return { branch, baseBranch, ...(pullRequest ? { pullRequest } : {}), revision, files: [...files].toSorted(), size, documents, entries: occupied };
  }

  async #file(path: string, revision: string): Promise<string> {
    const response = await this.#request(this.#prefix + '/contents/' + path.split('/').map(encodeURIComponent).join('/') + '?ref=' + revision, undefined, 'application/vnd.github.raw+json');
    if (!response.ok) apiError(response);
    return limitedText(response, maximumFileBytes, 422, true);
  }

  async open(repository: string, root: string, branch?: string, destination = false, paths: readonly string[] = []): Promise<RepositorySnapshot> {
    const { revision, files, documents, pullRequest } = await this.#project(root, branch, destination, paths);
    const sources = await Promise.all(files.map(async (path) => ({ path, text: documents.get(path) ?? await this.#file(path, revision) })));
    return { repository, revision, root, files: sources, ...(revision === '0'.repeat(40) ? { empty: true } : {}), ...(branch ? { branch } : {}), ...(pullRequest ? { pullRequest } : {}) };
  }

  async initialize(repository: string, root: string): Promise<RepositorySnapshot> {
    const current = await this.open(repository, root, undefined, true);
    if (!current.empty) return current;
    const response = await this.#transport(new URL(this.#prefix + '/contents/.gitkeep', apiOrigin), {
      method: 'PUT', headers: { ...this.#headers, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' }, redirect: 'manual',
      body: JSON.stringify({ message: 'Initialize repository', content: '' }),
    });
    if (!response.ok && response.status !== 422) apiError(response);
    const initialized = await this.open(repository, root, undefined, true);
    if (initialized.empty) fail(409, 'Repository initialization did not complete. Retry initialization.');
    return initialized;
  }

  async #findPull(repository: string, head: string, base: string): Promise<string | undefined> {
    const query = new URLSearchParams({ head: repository.split('/')[0] + ':' + head, base, state: 'open' });
    const pulls = await this.#json(this.#prefix + '/pulls?' + query.toString());
    if (!isUnknownArray(pulls)) fail(502, 'GitHub returned an unexpected pull request list.');
    return pulls.length ? this.#pullUrl(repository, object(pulls[0])) : undefined;
  }

  async canEdit(): Promise<boolean> {
    const repository = object(await this.#json(this.#prefix));
    return isRecord(repository['permissions']) && repository['permissions']['push'] === true;
  }

  #pullUrl(repository: string, result: Record<string, unknown>): string {
    const number = result['number'];
    if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) fail(502, 'GitHub did not return a pull request number.');
    return 'https://github.com/' + repository + '/pull/' + number;
  }

  async #ref(head: string, empty = false): Promise<string | undefined> {
    const response = await this.#request(this.#prefix + '/git/ref/heads/' + encodeURIComponent(head));
    if (response.status === 404) return undefined;
    if (response.status === 409 && empty) {
      const error: unknown = await response.json();
      if (isRecord(error) && error['message'] === 'Git Repository is empty.') return undefined;
    }
    if (!response.ok) apiError(response);
    const result: unknown = await response.json();
    return oid(object(object(result)['object'])['sha']);
  }

  async #commit(repository: string, revision: string, head: string, changes: PullRequestProposal['changes']) {
    const response = object(await this.#json('/graphql', {
      query: 'mutation($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }',
      variables: { input: {
        branch: { repositoryNameWithOwner: repository, branchName: head },
        expectedHeadOid: revision,
        message: { headline: 'Update design tokens' },
        fileChanges: {
          additions: changes.flatMap(({ path, after }) => after === null ? [] : [{ path, contents: base64(after) }]),
          ...(changes.some(({ after }) => after === null) ? { deletions: changes.flatMap(({ path, after }) => after === null ? [{ path }] : []) } : {}),
        },
      } },
    }));
    if (!isRecord(response['data']) || !isRecord(response['data']['createCommitOnBranch'])) {
      fail(409, 'The proposal branch could not be committed. Retry or check repository branch rules.');
    }
    return oid(object(response['data']['createCommitOnBranch']['commit'])['oid']);
  }

  async #verifyCommit(revision: string, headOid: string, changes: PullRequestProposal['changes']) {
    const comparison = object(await this.#json(this.#prefix + '/compare/' + revision + '...' + headOid));
    const changed = comparison['files'];
    const expected = new Map(changes.map(({ path, before, after }) => [path, before === null ? 'added' : after === null ? 'removed' : 'modified']));
    function accepts(path: unknown, status: unknown) {
      return typeof path === 'string' && expected.get(path) === status && expected.delete(path);
    }
    if (comparison['status'] !== 'ahead' || comparison['ahead_by'] !== 1 || comparison['behind_by'] !== 0 || comparison['total_commits'] !== 1 || !isUnknownArray(changed) ||
      !changed.every(value => isRecord(value) && (value['status'] === 'renamed'
        ? accepts(value['previous_filename'], 'removed') && accepts(value['filename'], 'added')
        : accepts(value['filename'], value['status']))) || expected.size) {
      fail(409, 'The proposal branch contains different changes.');
    }
    const matches = await Promise.all(changes.map(async ({ path, after }) => after === null || await this.#file(path, headOid) === after));
    if (matches.includes(false)) fail(409, 'The proposal branch contains different file contents.');
  }

  async recoverProposal({ repository, revision, changes, branch }: PullRequestProposal): Promise<{ url: string; branch: string; revision: string } | undefined> {
    const ordered = changes.toSorted((left, right) => left.path.localeCompare(right.path, 'en'));
    const digest = base64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify([revision, ordered.map(({ path, after }) => [path, after])])))));
    const head = branch ?? 'token-editor/' + digest;
    const committed = await this.#ref(head);
    if (!committed || committed === revision) return undefined;
    // Only the exact single commit and exact reviewed file bytes prove a lost
    // response succeeded. A newer author's commit requires another review.
    await this.#verifyCommit(revision, committed, ordered);
    const repositoryInfo = object(await this.#json(this.#prefix));
    const base = repositoryInfo['default_branch'];
    if (typeof base !== 'string') fail(502, 'GitHub did not return the default branch.');
    const existing = await this.#findPull(repository, head, base);
    if (existing) return { url: existing, branch: head, revision: committed };
    // propose() can recover an unreported first commit and create its PR,
    // provided the default branch still matches the reviewed checkpoint.
    if (branch) fail(409, 'The proposal was merged or closed. Review the latest repository before saving.');
    return undefined;
  }

  async propose(root: string, { repository, revision, changes, branch }: PullRequestProposal, beforeWrite?: () => Promise<void>): Promise<{ url: string; branch: string; revision: string }> {
    if (changes.length > maximumChanges) fail(422, 'Review at most ' + maximumChanges + ' changed files at once.');
    const prefix = root ? root + '/' : '';
    const project = await this.#project(root, branch, true, changes.map(change => change.path.slice(prefix.length)));
    if (project.revision === '0'.repeat(40)) fail(422, 'Initialize the empty repository before creating a merge request.');
    if (revision !== project.revision) staleBase();
    const paths = new Set(project.files);
    const seen = new Set<string>();
    const prospective = new Map(project.documents);
    const additions = new Set<string>();
    let size = project.size;
    let count = paths.size;
    const rootDepth = root ? root.split('/').length : 0;
    for (const { path, before, after } of changes) {
      if (seen.has(path) || !safePath(path) || (prefix && !path.startsWith(prefix))) {
        fail(400, 'A proposed file is duplicated or outside the configured token workspace.');
      }
      seen.add(path);
      if (before === null) {
        const parts = path.split('/');
        if (project.entries.has(path) ||
          parts.slice(rootDepth, -1).some((_, index) => {
            const type = project.entries.get(parts.slice(0, rootDepth + index + 1).join('/'));
            return type !== undefined && type !== 'tree';
          })) {
          fail(400, 'A new file would overwrite a repository entry or has an unsupported name.');
        }
        additions.add(path);
        count++;
      } else if (!paths.has(path)) fail(400, 'The proposed file is outside the opened token workspace.');
      if (after === null) count--;
      const bytes = after === null ? 0 : encoder.encode(after).byteLength;
      if (after === before || bytes > maximumFileBytes) fail(400, 'A changed file is unchanged or too large.');
      size += bytes - (before === null ? 0 : encoder.encode(before).byteLength);
      if (after === null) {
        prospective.delete(path);
        continue;
      }
      prospective.set(path, after);
      let value: unknown;
      try { value = JSON.parse(after.replace(/^\uFEFF/u, '')); } catch { fail(422, path + ' is not valid JSON.'); }
      if (!isRecord(value)) fail(422, path + ' must contain a token document.');
    }
    if ([...additions].some(path => [...additions].some(other => path !== other && path.startsWith(other + '/')))) {
      fail(400, 'A proposed destination conflicts with another new file.');
    }
    const dependentAdditions = [...additions].filter(path => !tokenFile.test(path) && !resolverFile.test(path));
    if (dependentAdditions.length) {
      const parsed = [...prospective].flatMap(([path, text]): TokenFile[] => {
        try { return [{ path, tree: parseTokenFile(text, path) }]; }
        catch { return []; }
      });
      const referenced = new Set<string>();
      const projectText = prospective.get(prefix + projectFile);
      if (projectText) {
        try {
          const declaration = parseProject(projectText);
          referenced.add(prefix + projectFile);
          for (const path of declaration.files) referenced.add(prefix + path);
        } catch (failure) { fail(422, errorMessage(failure)); }
      }
      for (const file of parsed.filter(isResolverFile)) {
        for (const path of compileResolver(file, parsed).sourceFiles) referenced.add(path);
      }
      if (dependentAdditions.some(path => !referenced.has(path))) {
        fail(400, 'A new JSON file must be referenced by a Resolver or use a token file name.');
      }
    }
    if (size > maximumWorkspaceBytes || count > maximumFiles) fail(422, 'The proposed token workspace exceeds the size limit.');
    const sources = await Promise.all(project.files.map(async path => ({
      path, text: project.documents.get(path) ?? await this.#file(path, revision),
    })));
    const original = new Map(sources.map(({ path, text }) => [path, text]));
    for (const { path, before } of changes) {
      if ((original.get(path) ?? null) !== before) fail(409, 'The proposal no longer matches the original file contents.');
    }
    const proposed = new Map(original);
    for (const { path, after } of changes) {
      if (after === null) proposed.delete(path);
      else proposed.set(path, after);
    }
    let validation: ReturnType<typeof reviewRepositorySources>;
    try {
      const members = projectMembers([...proposed].map(([path, text]) => ({ path, text })));
      if (changes.some(change => change.after !== null && !members.some(file => file.path === change.path))) fail(422, 'List every changed source in the project manifest.');
      validation = reviewRepositorySources(repository, sources, members);
    } catch (failure) {
      fail(422, errorMessage(failure));
    }
    if (validation.validationErrors?.length) fail(422, validation.validationErrors.join('\n'));

    const ordered = changes.toSorted((left, right) => left.path.localeCompare(right.path, 'en'));
    await beforeWrite?.();
    if (branch) {
      const nextRevision = await this.#commit(repository, revision, branch, ordered);
      if (!project.pullRequest) fail(409, 'The proposal is no longer open.');
      return { url: project.pullRequest, branch, revision: nextRevision };
    }
    const digest = base64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify([revision, ordered.map(({ path, after }) => [path, after])])))));
    const head = 'token-editor/' + digest;
    let headOid = await this.#ref(head);
    if (!headOid) {
      const response = await this.#request(this.#prefix + '/git/refs', { ref: 'refs/heads/' + head, sha: revision });
      if (!response.ok && response.status !== 422) apiError(response);
      headOid = response.ok ? revision : await this.#ref(head);
      if (!headOid) fail(409, 'The proposal branch could not be created. Check repository branch rules.');
    }
    if (headOid === revision) headOid = await this.#commit(repository, revision, head, ordered);
    else {
      await this.#verifyCommit(revision, headOid, ordered);
      const existing = await this.#findPull(repository, head, project.branch);
      if (existing) return { url: existing, branch: head, revision: headOid };
    }
    if (await this.#ref(project.branch) !== revision) staleBase();
    const response = await this.#request(this.#prefix + '/pulls', {
      title: 'Update design tokens', head, base: project.branch, body: 'Proposed from TokenFoundry.',
    });
    if (response.status === 422) {
      const existing = await this.#findPull(repository, head, project.branch);
      if (existing) return { url: existing, branch: head, revision: headOid };
      fail(409, 'GitHub could not open the pull request. The proposal branch is available for retry.');
    }
    if (!response.ok) apiError(response);
    const result: unknown = await response.json();
    return { url: this.#pullUrl(repository, object(result)), branch: head, revision: headOid };
  }
}
