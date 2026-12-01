import { CommandMenu } from '../../editor/command-bar.tsx';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider, useMutation, useQuery } from '@tanstack/react-query';
import { FolderOpen, GitBranch, GitPullRequest, MoreHorizontal, RefreshCw } from '../../editor/icons.tsx';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button, ButtonLink, IconButton, Loading, Select, SelectOption, TextField } from '@token-catalog/forge-react';
import { ProjectConnection } from '../../editor/project-connection.tsx';
import { ActionDialog } from '@/components/ui/dialog';
import type { WorkspaceConnection, WorkspaceConnectorProps } from '../../editor/lib/connector.ts';
import { errorMessage, isRecord, isUnknownArray } from '../../lib/json.ts';
import { openWorkspace } from '../../lib/workspace.ts';
import { baseChanged, commitOid, isSnapshot, proposalBranch, proposalUnavailable, repositoryName } from './contract.ts';
import type { RepositorySnapshot } from './contract.ts';
import { isWorkspaceView } from '../workspace/model.ts';
import { isProjectFile, parseProject, projectMembers } from '../../lib/project.ts';

const staleRevision = Symbol('stale revision');
const unavailableProposal = Symbol('unavailable proposal');
const sessionKey = ['github', 'session'] as const;

async function post(action: 'open' | 'propose' | 'initialize', data: object): Promise<unknown> {
  const response = await fetch('/git/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    redirect: 'manual',
  });
  if (response.type === 'opaqueredirect' || response.status === 401) throw new Error('Your GitHub session needs to be renewed.');
  if (!response.headers.get('Content-Type')?.includes('application/json')) throw new Error('The hosted Git service is unavailable. Your draft stays in this browser.');
  const payload: unknown = await response.json();
  if (!response.ok) {
    if (response.status === 409 && isRecord(payload) && payload['code'] === proposalUnavailable) return unavailableProposal;
    if (action === 'propose' && response.status === 409 && isRecord(payload) && payload['code'] === baseChanged) return staleRevision;
    throw new Error(isRecord(payload) && typeof payload['message'] === 'string' ? payload['message'] : 'The Git request failed.');
  }
  return payload;
}

async function openConnection(repository: string, root = '', branch?: string, destination = false, paths?: readonly string[], excluded?: readonly string[]): Promise<WorkspaceConnection> {
  const response = await post('open', { repository, ...(root ? { root } : {}), ...(branch ? { branch } : {}), ...(destination ? { destination: true, ...(paths ? { paths } : {}), ...(excluded ? { excluded } : {}) } : {}) });
  if (!isSnapshot(response) || response.repository !== repository) throw new Error("Couldn't read the repository snapshot.");
  return snapshotConnection(response);
}

export function snapshotConnection(response: RepositorySnapshot): WorkspaceConnection {
  if (response.destinationPaths && response.files.some(file => !response.destinationPaths?.includes(file.path))) {
    return snapshotConnection({ ...response, files: response.files.filter(file => response.destinationPaths?.includes(file.path)) });
  }
  const { repository } = response;
  const manifest = response.files.find(file => isProjectFile(file.path));
  return {
    workspace: openWorkspace(manifest ? parseProject(manifest.text).name : repository, response.files, false),
    root: response.root,
    snapshot: response,
    ...(response.branch ? { branch: response.branch } : {}),
    ...(response.pullRequest ? { pullRequest: response.pullRequest } : {}),
    refresh: async () => {
      const prefix = response.root ? response.root + '/' : '';
      const paths = (response.destinationPaths ?? response.files.map(file => file.path)).map(path => path.slice(prefix.length));
      const next = await openConnection(repository, response.root, response.branch, true, paths, response.excluded);
      return response.destinationPaths && next.snapshot ? snapshotConnection({ ...next.snapshot, destinationPaths: response.destinationPaths }) : next;
    },
    submit: async (changes, workspace) => {
      const result = await post('propose', {
        repository,
        ...(response.root ? { root: response.root } : {}),
        revision: response.revision,
        changes,
        ...(response.branch ? { branch: response.branch } : {}),
        ...(workspace ? { workspace } : {}),
      });
      if (result === staleRevision || result === unavailableProposal) return { status: 'stale' };
      if (!isRecord(result) || typeof result['url'] !== 'string') throw new Error('GitHub did not return a pull request.');
      const url = new URL(result['url']);
      const prefix = '/' + repository + '/pull/';
      if (url.origin !== 'https://github.com' || !url.pathname.startsWith(prefix) || !/^\d+$/u.test(url.pathname.slice(prefix.length))) {
        throw new Error('GitHub did not return a pull request.');
      }
      if (typeof result['branch'] !== 'string' || !proposalBranch.test(result['branch']) || typeof result['revision'] !== 'string' || !commitOid.test(result['revision'])) {
        return { status: 'submitted', url: url.href };
      }
      const files = new Map(response.files.map(file => [file.path, file.text]));
      for (const change of changes) {
        if (change.after === null) files.delete(change.path);
        else files.set(change.path, change.after);
      }
      if (result['workspace'] !== undefined && !isWorkspaceView(result['workspace'])) throw new Error('Invalid project state returned from GitHub. Retry this save.');
      const { destinationPaths, completedRequest, reconciliationBase, ...published } = response; void destinationPaths; void completedRequest; void reconciliationBase;
      return { status: 'submitted', url: url.href, ...(isWorkspaceView(result['workspace']) ? { shared: result['workspace'] } : {}), connection: snapshotConnection({ ...published, revision: result['revision'], branch: result['branch'], pullRequest: url.href,
        files: projectMembers([...files].map(([path, text]) => ({ path, text }))) }) };
    },
  };
}

export type GitHubSession = { state: 'signed-out' } |
  { state: 'connected'; login: string; repositories: string[]; appInstallUrl?: string } |
  { state: 'forbidden' };

async function getSession(signal: AbortSignal): Promise<GitHubSession> {
  const response = await fetch('/git/session', { redirect: 'manual', signal });
  if (response.type === 'opaqueredirect' || response.status === 401) return { state: 'signed-out' };
  if (response.status === 403) return { state: 'forbidden' };
  if (!response.ok || !response.headers.get('Content-Type')?.includes('application/json')) {
    throw new Error('The hosted Git service is unavailable. Your draft stays in this browser.');
  }
  const data: unknown = await response.json();
  if (!isRecord(data) || typeof data['login'] !== 'string' || !isUnknownArray(data['repositories'])) {
    throw new Error("Couldn't read the GitHub session.");
  }
  const repositories = data['repositories'].filter((name): name is string => typeof name === 'string' && repositoryName.test(name));
  const appInstallUrl = typeof data['appInstallUrl'] === 'string' && data['appInstallUrl'].startsWith('https://github.com/apps/') ? data['appInstallUrl'] : undefined;
  return { state: 'connected', login: data['login'], repositories, ...(appInstallUrl ? { appInstallUrl } : {}) };
}

export function GitHubProvider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  useEffect(() => {
    function refresh() {
      void queryClient.cancelQueries({ queryKey: sessionKey }).then(() => queryClient.invalidateQueries({ queryKey: sessionKey }));
    }
    const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('token-foundry-github');
    channel?.addEventListener('message', refresh);
    return () => { channel?.close(); };
  }, [queryClient]);
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

export function useGitHubSession(enabled = true) {
  return useQuery({ queryKey: sessionKey, queryFn: ({ signal }) => getSession(signal),
    enabled, refetchOnWindowFocus: false, refetchOnReconnect: false, refetchOnMount: false, retry: false, staleTime: Infinity });
}

export function OpenGitHub(props: WorkspaceConnectorProps) {
  return <GitHubConnector {...props} />;
}

function GitHubConnector({ disabled, connect, canReplace, attach, paths, connection, check, checking = false, publish, onOpen, renderOpen, returnFocus, presentation = 'menu' }: WorkspaceConnectorProps) {
  const [open, setOpen] = useState(false);
  const [preferredRepository, setPreferredRepository] = useState('');
  const [root, setRoot] = useState('');
  const [destination, setDestination] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [checkingSignIn, setCheckingSignIn] = useState(false);
  const signIn = useRef<Window | null>(null);
  const [opener, setOpener] = useState<HTMLButtonElement | null>(null);
  const { data: session, isPending, isFetching, error: sessionError, refetch } = useGitHubSession();
  const { mutate: connectRepository, reset: resetConnection, isPending: busy, error } = useMutation({
    mutationFn: async (target: { repository: string; root: string; initialize?: boolean }) => {
      if (target.initialize) {
        const response = await post('initialize', target);
        if (!isSnapshot(response)) throw new Error("Couldn't read the initialized repository.");
        return snapshotConnection(response);
      }
      return openConnection(target.repository, target.root, undefined, destination, paths);
    },
    networkMode: 'always',
  });

  useEffect(() => {
    function refresh(event: Event) {
      if (event.type === 'message' || signIn.current?.closed) {
        signIn.current = null;
        setCheckingSignIn(false);
      }
    }
    const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('token-foundry-github');
    channel?.addEventListener('message', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      channel?.close();
      window.removeEventListener('focus', refresh);
    };
  }, []);

  const connected = !sessionError && session?.state === 'connected' ? session : undefined;
  const repositories = connected?.repositories ?? [];
  const repository = repositories.includes(preferredRepository) ? preferredRepository : repositories[0] ?? '';
  function openRepository() {
    if (busy || !repository) return;
    const proceed = () => {
      connectRepository({ repository, root, ...(empty ? { initialize: true } : {}) }, { onSuccess: (openedConnection) => {
        if (openedConnection.snapshot?.empty) { setEmpty(true); return; }
        if (destination && attach) attach(openedConnection); else connect(openedConnection);
        setOpen(false);
      } });
    };
    if (destination) proceed(); else canReplace(proceed);
  }

  const unavailable = session?.state === 'forbidden' ? 'Your account does not have access to GitHub integration.' : undefined;
  return <>
    {presentation === 'open' ? renderOpen ? renderOpen(() => { resetConnection(); setDestination(false); onOpen?.(); setOpen(true); }, setOpener) : <Button variant="outlined" disabled={disabled} ref={setOpener} onClick={() => { resetConnection(); setDestination(false); onOpen?.(); setOpen(true); }}><GitBranch />Open GitHub repository</Button> : presentation === 'workspace' ? <ProjectConnection name="GitHub"
      summary={connection?.snapshot ? `${connection.snapshot.repository} · ${connection.root || 'Repository root'}` : isPending ? 'Checking account…' : connected ? 'Choose a repository' : sessionError ? errorMessage(sessionError) : 'Not connected'}
      actions={<>
        {connection && <>
          {connection.pullRequest && <ButtonLink variant="text" size="small" href={connection.pullRequest} target="_blank" rel="noreferrer">View</ButtonLink>}
          <IconButton size="small" label="Check for updates" title="Check GitHub updates" loading={checking} disabled={disabled || checking} onClick={() => { void check?.(); }}><RefreshCw /></IconButton>
          <Button size="small" disabled={disabled} onClick={publish}><GitPullRequest />{connection.branch ? 'Update' : 'Publish'}</Button>
        </>}
        {connection ? <CommandMenu label="Repository actions" icon={<MoreHorizontal />} disabled={disabled || Boolean(unavailable)} triggerRef={setOpener}
          sections={[[{ label: 'Change repository…', icon: <FolderOpen />, run: () => { resetConnection(); setDestination(true); setEmpty(false); setOpen(true); } }]]} /> :
          <Button variant="outlined" size="small" disabled={disabled || Boolean(unavailable)} ref={setOpener} onClick={() => { resetConnection(); setDestination(true); setEmpty(false); setOpen(true); }}><GitBranch />Connect</Button>}
      </>}
    >{connection && <p className="copy-small tone-supporting">{connection.branch ? 'Pull request open' : connection.snapshot?.completedRequest === 'merged' ? 'Pull request merged. Connected to the default branch.' : connection.snapshot?.completedRequest === 'closed' ? 'Pull request closed. Draft kept for a new pull request.' : 'Connected to the default branch.'}</p>}</ProjectConnection> : <CommandMenu label="Manage integrations" triggerRef={setOpener} status={connected ? 'GitHub connected as @' + connected.login : ''}
      sections={[[{ label: 'Open GitHub repository…', icon: <GitPullRequest aria-hidden="true" />, title: unavailable,
        disabled: disabled || Boolean(unavailable), run: () => { resetConnection(); setDestination(false); setEmpty(false); setOpen(true); } }]]} />}
    <ActionDialog open={open} busy={busy} opener={returnFocus ?? opener} onOpenChange={(next) => { if (!busy) setOpen(next); }}
      title={destination ? 'Connect repository' : 'Open GitHub repository'} description={connected ? 'Connected as @' + connected.login :
        'Sign in to see the repositories available to you.'}>
      <form className="grid gap-space200" onSubmit={(event) => { event.preventDefault(); openRepository(); }}>
        {isPending && <div className="workspace-loading-center"><Loading label="Checking GitHub session" /></div>}
        {sessionError && <Alert variant="destructive"><AlertDescription>{errorMessage(sessionError)}</AlertDescription></Alert>}
        {!connected && !isPending && <ButtonLink variant="outlined" className="justify-self-start" href="/git/sign-in" target="_blank" rel="noreferrer" onClick={(event) => {
            const popup = window.open('/git/sign-in', 'token-foundry-sign-in', 'popup,width=620,height=720');
            if (popup) {
              event.preventDefault();
              popup.opener = null;
              signIn.current = popup;
              setCheckingSignIn(true);
            }
          }}>{checkingSignIn ? 'Continue in GitHub' : 'Sign in to GitHub'}</ButtonLink>}
        {sessionError && <Button variant="text" className="justify-self-start" loading={isFetching} disabled={isFetching} onClick={() => { void refetch(); }}>Retry</Button>}
        {session?.state === 'forbidden' && unavailable && <Alert variant="destructive"><AlertDescription>{unavailable}</AlertDescription></Alert>}
        {connected && (repositories.length ? <>
          <p className="copy-small tone-supporting">{empty ? 'This repository is empty. Initialize its default branch with an empty .gitkeep file, then review the project files for a pull request.' : destination ? 'Review the current project against this destination before saving.' : 'Open the project files in this repository.'}</p>
          <Select id="git-repository" label="Repository" value={repository} onChange={(event) => { setPreferredRepository(event.target.value); setEmpty(false); }} disabled={busy}>
            {repositories.map((name) => <SelectOption key={name} value={name}>{name}</SelectOption>)}
          </Select>
          <TextField label="Token folder" placeholder="Optional, e.g. tokens" value={root} disabled={busy}
            onChange={(event) => { setRoot(event.target.value); setEmpty(false); }} supporting={destination ? 'Leave empty to use the repository root.' : 'Leave empty to scan the repository root.'} />
          {connected.appInstallUrl && <ButtonLink variant="text" size="small" className="justify-self-start" href={connected.appInstallUrl} target="_blank" rel="noreferrer">
            Manage repositories on GitHub
          </ButtonLink>}
        </> : <>
          <p className="copy-body tone-supporting">Install the TokenFoundry GitHub App on the repositories you want to edit.</p>
          {connected.appInstallUrl && <ButtonLink variant="outlined" className="justify-self-start" href={connected.appInstallUrl} target="_blank" rel="noreferrer">
            Configure repositories on GitHub
          </ButtonLink>}
        </>)}
        {error && <Alert variant="destructive"><AlertDescription>{errorMessage(error)}</AlertDescription></Alert>}
        {connected && repositories.length > 0 && <div className="flex justify-end">
          <Button type="submit" loading={busy} disabled={!repository}>{empty ? 'Initialize repository' : destination ? 'Review destination' : 'Open repository'}</Button>
        </div>}
      </form>
    </ActionDialog>
  </>;
}
