import { isProposal, proposalBranch, repositoryName } from '../integrations/github/contract.ts';
import { isRecord } from '../lib/json.ts';
import { createAnonymousSession, finishSignIn, requireGitToken, resolveSession, signIn, signOut } from './auth.ts';
import type { AuthConfig } from './auth.ts';
import { verifyFigmaCapability } from './figma-capability.ts';
import { pluginCors, pairingPoll, workspaceInviteRedeem, workspacePlugin } from './figma-relay.ts';
import { GitHub, githubSession, normalizeRoot } from './github.ts';
import { fail, HttpError, json, limitedText, withCookies } from './http.ts';
import { workspaceBrowser, workspaceHeaders } from './workspace-routes.ts';
import { digest } from './workspace.ts';
import type { WorkspaceNamespace } from './workspace.ts';
import { isIdentity } from '../integrations/workspace/model.ts';
import { maximumProjectPayloadBytes } from '../lib/project.ts';

export { SharedWorkspaceStore, WorkspaceRegistry } from './workspace.ts';

interface Config extends AuthConfig {
  FIGMA_PLUGIN_ORIGIN?: string;
  FIGMA_CONNECTION_KEY?: string;
  WORKSPACES?: WorkspaceNamespace;
  WORKSPACE_INDEX?: WorkspaceNamespace;
}

const maxRequestBytes = maximumProjectPayloadBytes;

async function requestJson(request: Request, origin: string, transport: 'cookie' | 'bearer'): Promise<unknown> {
  if ((transport === 'cookie' && request.headers.get('Origin') !== origin) ||
    request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') {
    fail(403, 'Use the editor to submit a Git request.');
  }
  const text = await limitedText(request, maxRequestBytes);
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch {
    return fail(400, 'The request does not contain valid JSON.');
  }
}

export function worker(transport: typeof fetch = (input, init) => fetch(input, init)) {
  const repositoryPermissions = new Map<string, { allowed: boolean; expires: number }>();
  return {
    async fetch(request: Request, config: Config): Promise<Response> {
      const url = new URL(request.url);
      const pairingPath = /^\/figma\/pairing\/([a-f0-9]{64})$/u.exec(url.pathname);
      if (pairingPath?.[1] && url.origin === config.EDITOR_ORIGIN) return pairingPoll(request, config.WORKSPACE_INDEX, pairingPath[1]);
      const filePath = /^\/figma\/workspaces\/([a-f0-9]{64})\/files\/([a-f0-9]{64})$/u.exec(url.pathname);
      if (filePath && url.origin === config.EDITOR_ORIGIN) {
        if (request.method !== 'OPTIONS' && config.FIGMA_CONNECTION_KEY &&
          !await verifyFigmaCapability(request, 'workspace/' + (filePath[1] ?? '') + '/' + (filePath[2] ?? ''), config.FIGMA_CONNECTION_KEY)) {
          return pluginCors(json({ message: 'The Figma connection code is invalid.' }, 401), request.headers.get('Origin'));
        }
        return workspacePlugin(request, config.WORKSPACES, filePath[1] ?? '', filePath[2] ?? '');
      }
      const invitePath = /^\/figma\/workspaces\/([a-f0-9]{64})\/invites\/([a-f0-9]{64})$/u.exec(url.pathname);
      if (invitePath && url.origin === config.EDITOR_ORIGIN) {
        if (request.method !== 'OPTIONS' && config.FIGMA_CONNECTION_KEY &&
          !await verifyFigmaCapability(request, 'invite/' + (invitePath[1] ?? '') + '/' + (invitePath[2] ?? ''), config.FIGMA_CONNECTION_KEY)) {
          return pluginCors(json({ message: 'The pairing code is invalid.' }, 401), request.headers.get('Origin'));
        }
        return workspaceInviteRedeem(
          request,
          config.WORKSPACES,
          invitePath[1] ?? '',
          invitePath[2] ?? '',
          config.FIGMA_PLUGIN_ORIGIN ?? config.EDITOR_ORIGIN,
          config.FIGMA_CONNECTION_KEY,
        );
      }
      if (!url.pathname.startsWith('/git/') || url.origin !== config.EDITOR_ORIGIN) return json({ message: 'Route not found.' }, 404);
      try {
        if (request.method === 'POST' && url.pathname === '/git/session/anonymous') {
          const requestOrigin = request.headers.get('Origin');
          if (requestOrigin !== null && requestOrigin !== config.EDITOR_ORIGIN) {
            fail(403, 'Use the editor to create a Foundry session.');
          }
          const created = await createAnonymousSession(config);
          return withCookies(json({ token: created.token, subject: created.subject, expiresAt: created.expiresAt }), [created.setCookie]);
        }
        if (request.method === 'GET') {
          if (url.pathname === '/git/sign-in') return await signIn(request, config);
          if (url.pathname === '/git/callback') return await finishSignIn(request, config, transport);
          if (url.pathname === '/git/ready.js') {
            return new Response("if ('BroadcastChannel' in window) { const channel = new BroadcastChannel('token-foundry-github'); channel.postMessage('ready'); channel.close(); } window.close();", {
              headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/javascript; charset=utf-8', 'X-Content-Type-Options': 'nosniff' },
            });
          }
        }
        if (request.method === 'POST' && url.pathname === '/git/sign-out') return signOut();

        const isWorkspaceRoute = url.pathname === '/git/workspaces' || url.pathname.startsWith('/git/workspaces/');
        const session = await resolveSession(request, config, { createAnonymous: isWorkspaceRoute });
        const requireGit = () => {
          if (!session) fail(401, 'Sign in to GitHub to continue.');
          return { session, token: requireGitToken(session) };
        };
        const repositoryAccess = async (repository: string, root?: string): Promise<boolean> => {
          if (!repositoryName.test(repository)) return false;
          if (root !== undefined) normalizeRoot(root);
          const { session: active, token } = requireGit();
          const key = await digest(active.subject + '\0' + token + '\0' + repository.toLowerCase());
          const cached = repositoryPermissions.get(key);
          if (cached && cached.expires > Date.now()) return cached.allowed;
          const allowed = await new GitHub(repository, token, transport).canEdit();
          if (repositoryPermissions.size >= 128) repositoryPermissions.clear();
          repositoryPermissions.set(key, { allowed, expires: Date.now() + 60_000 });
          return allowed;
        };
        const listRepositories = async (): Promise<string[]> => {
          const { token } = requireGit();
          return new GitHub('', token, transport).availableRepositories();
        };
        if (isWorkspaceRoute && session) {
          const shared = await workspaceBrowser(request, config, session, repositoryAccess, listRepositories);
          if (shared) return session.setCookie && shared.ok ? withCookies(shared, [session.setCookie]) : shared;
        }
        if (request.method === 'GET') {
          if (url.pathname === '/git/session') {
            const { token } = requireGit();
            return json(await githubSession(token, transport, config.GITHUB_APP_SLUG));
          }
          if (url.pathname === '/git/ready') {
            requireGit();
            return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><title>GitHub connected</title>' +
              '<p>GitHub connected. <a href="/">Return to the editor</a>.</p>' +
              '<script src="/git/ready.js"></script></html>', {
              headers: {
                'Cache-Control': 'no-store', 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff',
                'Content-Security-Policy': "default-src 'none'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'",
              },
            });
          }
        }
        if (request.method === 'POST' && ['/git/open', '/git/propose', '/git/initialize'].includes(url.pathname)) {
          const { session: active, token } = requireGit();
          const input = await requestJson(request, url.origin, active.transport);
          if (!isRecord(input) || typeof input['repository'] !== 'string' || !repositoryName.test(input['repository'])) {
            fail(400, 'Enter a GitHub repository as owner/name.');
          }
          const repository = input['repository'];
          const root = normalizeRoot(input['root']);
          const github = new GitHub(repository, token, transport);
          if (url.pathname === '/git/open' || url.pathname === '/git/initialize') {
            if ((input['destination'] === true || url.pathname === '/git/initialize') && !await github.canEdit()) fail(403, 'Repository write access is required.');
            if (url.pathname === '/git/initialize') return json(await github.initialize(repository, root));
            const branch = input['branch'];
            if (branch !== undefined && (typeof branch !== 'string' || !proposalBranch.test(branch))) fail(400, 'Open a proposal created in Foundry.');
            const paths = input['paths'];
            if (paths !== undefined && (!Array.isArray(paths) || paths.length > 200 || !paths.every((path): path is string => typeof path === 'string'))) fail(400, 'Invalid project source paths.');
            const excluded = input['excluded'];
            if (excluded !== undefined && (!Array.isArray(excluded) || excluded.length > 100_000 || !excluded.every((path): path is string => typeof path === 'string'))) fail(400, 'Invalid source boundary.');
            return json(await github.open(repository, root, branch, input['destination'] === true, paths, excluded));
          }
          if (!isProposal(input)) fail(400, 'The reviewed proposal is incomplete.');
          if (input['workspace'] !== undefined) {
            if (!isIdentity(input['workspace']) || !config.WORKSPACES) fail(400, 'The shared workspace is unavailable. Retain the reviewed changes.');
            const store = config.WORKSPACES.get(config.WORKSPACES.idFromName('workspace:' + input['workspace']));
            const headers = await workspaceHeaders(store, active.subject, repositoryAccess, active.legacySubject);
            return store.fetch(new Request('https://workspace/proposal', {
              method: 'POST', headers: { ...headers, 'X-Foundry-Git-Token': token },
              body: JSON.stringify({ root, proposal: input }),
            }));
          }
          return json(await github.propose(root, input));
        }
        return json({ message: 'Route not found.' }, 404);
      } catch (error) {
        if (error instanceof HttpError) return json({ message: error.message, code: error.code }, error.status);
        return json({ message: 'Git could not complete the request. Try again.' }, 502);
      }
    },
  };
}

export default worker();
