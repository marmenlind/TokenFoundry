import { useEffect, useEffectEvent, useRef, useState } from 'react';
import {
  Button,
  Card,
  Disclosure,
  IconButton,
  List,
  ListItemButton,
  Loading,
  SearchBar,
  Select,
  SelectOption,
  TextArea,
  TextField,
} from '@token-catalog/forge-react';
import { ChevronLeft, ChevronRight, DesktopCloud, Download, FileText, MoreHorizontal, Pencil, Plus, RefreshCw, Search, Trash2, X } from './icons.tsx';
import { ProjectConnection } from './project-connection.tsx';
import { download } from './lib/sources.ts';
import { isProjectFile } from '../lib/project.ts';
import { CommandMenu } from './command-bar.tsx';
import { ActionDialog } from './components/ui/dialog.tsx';
import { Notification } from './components/ui/notification.tsx';
import { Alert, AlertDescription } from '@/components/ui/alert';
import type { FileChange, TokenBaselineChange, Workspace } from '../lib/workspace.ts';
import type { SourceFileAction } from './source-file-dialog.tsx';
import type { useSharedWorkspace } from './lib/shared-workspace.ts';
import { workspaceRequest } from '../integrations/workspace/client.ts';
import { isBundle, isTokenProposal, sameSourceValue } from '../integrations/figma/contract.ts';
import { isPullConflict } from '../integrations/figma/merge.ts';
import type { FigmaBundle, TokenProposal } from '../integrations/figma/contract.ts';
import type { PullChoice, PullConflict } from '../integrations/figma/merge.ts';
import { ConflictReview } from '../integrations/figma/conflict-review.tsx';
import { errorMessage, isUnknownArray } from '../lib/json.ts';
import { readPairing } from '../integrations/workspace/pairing.ts';
import { conflictInputKind, isConflictDraft } from '../integrations/figma/recovery.ts';
import type { ConflictDraft } from '../integrations/figma/recovery.ts';
import type { WorkspaceView } from '../integrations/workspace/model.ts';
import { fileLinkState, isWorkspaceView } from '../integrations/workspace/model.ts';
import { describeTokenValue } from './token-value.tsx';
import { sameIncomingReview } from './lib/figma-review.ts';
import type { IncomingReviewRecovery, PreparedIncomingInput } from './lib/figma-review.ts';

interface IncomingRecoveryProps {
  retained: IncomingReviewRecovery[];
  remember: (entry: IncomingReviewRecovery) => void;
  forget: (entry: IncomingReviewRecovery) => void;
  prepareInput: (entry: IncomingReviewRecovery, draft: ConflictDraft) => (() => Promise<PreparedIncomingInput>) | undefined;
}

type Shared = ReturnType<typeof useSharedWorkspace>;
export type WorkspaceSaveMode = 'pull-request' | 'pull-request-update' | 'folder' | 'patch';

function fileStatus(file: WorkspaceView['documents'][number], revision: string, pending: boolean) {
  if (!file.expires || file.expires <= Date.now()) return pending ? 'Disconnected · edits need review' : 'Disconnected';
  const connections = file.connections;
  if (!connections?.length) return file.acknowledged && file.baseline === revision ? 'Up to date' : 'Waiting for device sync';
  const current = connections.filter(item => item.acknowledged && item.baseline === revision).length;
  return current === connections.length
    ? `Up to date · ${connections.length} device ${connections.length === 1 ? 'connection' : 'connections'}`
    : `${current} of ${connections.length} device connections up to date`;
}

export function SourceBrowser({ data, disabled, open, action }: {
  data: Workspace;
  disabled: boolean;
  open: (file: string) => void;
  action: (action: SourceFileAction) => void;
}) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const files = data.files
    .filter(file => file.path.toLowerCase().includes(query.toLowerCase()))
    .toSorted((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' }));
  const last = Math.max(0, Math.ceil(files.length / 8) - 1);
  const current = Math.min(page, last);

  return <Card
    variant="outlined"
    as="section"
    aria-label="Source files"
  >
    <div className="stack-md">
      <header className="source-browser-header"><h3>Source files <span className="copy-small tone-supporting">{data.files.length}</span></h3>
        <IconButton size="small" label="New source file" title="New source file" disabled={disabled} data-new-source data-key-tip="N" onClick={() => action({ kind: 'create' })}><Plus /></IconButton>
      </header>
      <SearchBar
        type="search"
        label="Find source file"
        leading={<Search aria-hidden="true" />}
        action={query ? (
          <IconButton size="xsmall" label="Clear source search" onClick={() => { setQuery(''); setPage(0); }}>
            <X aria-hidden="true" />
          </IconButton>
        ) : undefined}
        value={query}
        onChange={event => { setQuery(event.target.value); setPage(0); }}
      />
      {files.length > 0 && <List data-variant="segmented" data-actions-layout="inline">
        {files.slice(current * 8, current * 8 + 8).map(file => (
          <li key={file.path}>
            <ListItemButton
              disabled={disabled}
              leading={<FileText />}
              data-source-file={file.path}
              onClick={() => open(file.path)}
              actions={
                <CommandMenu
                  label={`Actions for ${file.path}`}
                  icon={<MoreHorizontal />}
                  disabled={disabled}
                  sections={[
                      [{ label: 'Download', icon: <Download />, run: () => download(file.path.split('/').at(-1) ?? file.path, file.text, 'application/json') }],
                      [{ label: 'Rename or move…', icon: <Pencil />, disabled: isProjectFile(file.path), run: () => action({ kind: 'relocate', file: file.path }) }],
                      [{ label: 'Remove file…', icon: <Trash2 />, destructive: true, disabled: isProjectFile(file.path) || data.files.filter(source => !isProjectFile(source.path)).length < 2, run: () => action({ kind: 'remove', file: file.path }) }],
                  ]}
                />
              }
            >
              <code className="truncate" title={file.path}>{file.path}</code>
            </ListItemButton>
          </li>
        ))}
      </List>}
      {!files.length && <p className="copy-body tone-supporting">No matching source files.</p>}
      {last > 0 && (
        <div className="flex items-center justify-end gap-space100 copy-small">
          <IconButton size="xsmall" label="Previous files" disabled={!current} onClick={() => setPage(current - 1)}><ChevronLeft /></IconButton>
          <span>{current * 8 + 1}–{Math.min(current * 8 + 8, files.length)} of {files.length}</span>
          <IconButton size="xsmall" label="Next files" disabled={current === last} onClick={() => setPage(current + 1)}><ChevronRight /></IconButton>
        </div>
      )}
    </div>
  </Card>;
}

export function WorkspaceStatus({ shared, start, disabled }: {
  shared: Shared; start: () => void; disabled: boolean;
}) {
  const [checking, setChecking] = useState(false);
  const summary = shared.view ? shared.phase === 'saved' ? 'Saved to cloud' :
    shared.phase === 'saving' ? 'Saving to cloud…' : shared.phase === 'offline' ? 'Offline · browser copy active' : 'Updates need review' :
    'Not connected';
  return <ProjectConnection name="Cloud" label="Cloud storage" summary={summary} actions={
    shared.view ? <IconButton size="small" label="Check for updates" title="Check cloud updates" loading={checking} disabled={disabled || !shared.hosted || shared.phase === 'saving'} onClick={() => {
      setChecking(true); void shared.sync().finally(() => setChecking(false));
    }}><RefreshCw /></IconButton> : <Button size="small" variant="outlined" loading={shared.phase === 'saving'} disabled={disabled || !shared.hosted || shared.phase === 'saving'} onClick={start}><DesktopCloud />Connect</Button>
  }>
    {shared.view?.repository ? <p className="copy-small tone-supporting">Shared with write collaborators on {shared.view.repository.repository}.</p> :
      shared.view?.access?.kind === 'account' ? <p className="copy-small tone-supporting">Private to your account and linked Figma devices.</p> :
        <p className="copy-small tone-supporting">{shared.view ? 'Anonymous cloud copy. Deleted after 30 days without activity; sign in to keep access.' : 'Signed-in copies belong to your account. Anonymous copies expire after 30 days without activity.'}</p>}
    {shared.view?.access?.kind === 'anonymous' && shared.view.access.expiresAt !== undefined && <p className="copy-small tone-supporting">Kept until {new Date(shared.view.access.expiresAt).toLocaleDateString()} without activity.</p>}
    {!shared.hosted && <p className="copy-small tone-supporting">Available in the hosted editor.</p>}
  </ProjectConnection>;
}

export function FigmaWorkspace({ shared, ensureShared, disabled, changes, removed, downloadSnapshot }: {
  shared: Shared;
  ensureShared: () => Promise<WorkspaceView>;
  disabled: boolean;
  changes: (document?: string) => void;
  removed: (document: string) => void;
  downloadSnapshot: () => Promise<void>;
}) {
  const lifetime = useRef({ active: true });
  const [role, setRole] = useState<string>(() => readPairing(window.location.hash)?.role ?? 'library');
  const [code, setCode] = useState('');
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [reconnecting, setReconnecting] = useState<string>();
  const [removing, setRemoving] = useState<{ id: string; name: string; before: ReturnType<typeof fileLinkState>; pending: number }>();
  const [action, setAction] = useState<'approve' | 'invite' | 'snapshot' | 'revoke' | 'remove'>();
  const [pairing, setPairing] = useState(() => readPairing(window.location.hash));
  const [approved, setApproved] = useState(false);
  const [now, setNow] = useState(Date.now);
  const expiries = shared.view?.documents.flatMap(file => file.expires ? [file.expires] : []) ?? [];
  const nextExpiry = Math.min(...expiries.filter(expiry => expiry > now));
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return undefined;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, nextExpiry - Date.now() + 1));
    return () => clearTimeout(timer);
  }, [nextExpiry]);
  const activeReconnecting = reconnecting && !((shared.view?.documents.find(file => file.id === reconnecting)?.expires ?? 0) > now) ? reconnecting : undefined;

  useEffect(() => {
    lifetime.current = { active: true };
    const hide = () => { lifetime.current.active = false; };
    const show = (event: PageTransitionEvent) => {
      if (event.persisted) {
        lifetime.current = { active: true };
        setBusy(false);
      }
    };
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', show);
    return () => {
      lifetime.current.active = false;
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', show);
    };
  }, []);

  const pairedRole = shared.view?.documents.find(file => file.id === pairing?.document)?.role;
  useEffect(() => {
    const update = () => {
      if (!lifetime.current.active) return;
      lifetime.current.active = false;
      lifetime.current = { active: true };
      setBusy(false);
      setProblem('');
      setCode('');
      setCopied(false);
      const request = readPairing(window.location.hash);
      setPairing(request); setRole(request?.role ?? 'library'); setReconnecting(undefined);
      setApproved(false);
    };
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);

  async function approve() {
    if (!pairing) return;
    const operation = lifetime.current;
    const active = () => operation === lifetime.current && operation.active;
    setAction('approve');
    setBusy(true);
    setProblem('');
    try {
      const target = shared.view ?? await ensureShared();
      const targetRole = target.documents.find(file => file.id === pairing.document)?.role ?? role;
      await workspaceRequest(`/${target.id}/pair`, 'POST', { ...pairing, role: targetRole });
      if (!active()) return;
      setApproved(true);
      history.replaceState(null, '', window.location.pathname + window.location.search);
      await shared.sync();
    } catch (error) {
      if (active()) setProblem(errorMessage(error));
    } finally {
      if (active()) { setBusy(false); setAction(undefined); }
    }
  }

  async function createInvite(file?: WorkspaceView['documents'][number]) {
    const operation = lifetime.current;
    const active = () => operation === lifetime.current && operation.active;
    setAction('invite');
    setBusy(true);
    setProblem('');
    setCode('');
    setCopied(false);
    setReconnecting(file?.id);
    if (file) setConnecting(false);
    try {
      const target = shared.view ?? await ensureShared();
      const result = await workspaceRequest(`/${target.id}/invites`, 'POST', { role: file?.role ?? role, ...(file ? { document: file.id } : {}) });
      if (!active()) return;
      if (typeof result['code'] !== 'string') throw new Error('The pairing code could not be created.');
      setCode(result['code']);
    } catch (error) {
      if (active()) setProblem(errorMessage(error));
    } finally {
      if (active()) { setBusy(false); setAction(undefined); }
    }
  }

  async function revoke(documentId: string, grant?: string) {
    if (!shared.view) return;
    const operation = lifetime.current;
    const active = () => operation === lifetime.current && operation.active;
    setAction('revoke');
    setBusy(true);
    setProblem('');
    try {
      await workspaceRequest(`/${shared.view.id}/revoke`, 'POST', { document: documentId, ...(grant ? { grant } : {}) });
      if (active()) { setCode(''); setReconnecting(undefined); setCopied(false); await shared.sync(); }
    } catch (error) {
      if (active()) setProblem(errorMessage(error));
    } finally {
      if (active()) { setBusy(false); setAction(undefined); }
    }
  }

  async function confirmRemoval(document: string) {
    if (!shared.view) return;
    const operation = lifetime.current;
    setBusy(true); setProblem('');
    try {
      const fresh = await workspaceRequest(`/${shared.view.id}`);
      if (operation !== lifetime.current || !operation.active) return;
      if (!isWorkspaceView(fresh)) throw new Error('The file links could not be checked. Try again.');
      const file = fresh.documents.find(item => item.id === document);
      if (!file) { await shared.sync(); return; }
      setRemoving({ id: file.id, name: file.name, before: fileLinkState(fresh, document), pending: fresh.incoming.filter(item => item.document === document).reduce((count, item) => count + item.proposal.changes.length, 0) });
    } catch (error) {
      if (operation === lifetime.current && operation.active) setProblem(errorMessage(error));
    } finally { if (operation === lifetime.current && operation.active) setBusy(false); }
  }

  async function removeLink() {
    if (!shared.view || !removing) return;
    const operation = lifetime.current;
    setAction('remove'); setBusy(true); setProblem('');
    try {
      await workspaceRequest(`/${shared.view.id}/unlink`, 'POST', { document: removing.id, before: removing.before });
      if (operation !== lifetime.current || !operation.active) return;
      removed(removing.id);
      setRemoving(undefined); setReconnecting(undefined); setCode('');
      await shared.sync();
    } catch (error) {
      if (operation === lifetime.current && operation.active) setProblem(errorMessage(error));
    } finally {
      if (operation === lifetime.current && operation.active) { setBusy(false); setAction(undefined); }
    }
  }

  const hasLinkedFiles = !!shared.view?.documents.length;
  const pairingCode = code && (!reconnecting || activeReconnecting) && <div className="grid gap-space100 margin-top-space100">
    <TextArea label="One-time pairing code" value={code} readOnly rows={3}
      supporting={activeReconnecting ? 'In this Figma file, open TokenFoundry → Project → Connect with a code and paste this code. Expires in 10 minutes.' : 'Paste into the plugin under Project → Connect with a code. Expires in 10 minutes.'} />
    <div className="flex flex-wrap gap-space100"><Button type="button" variant="text" size="small" onClick={() => {
      void navigator.clipboard.writeText(code).then(() => setCopied(true), () => setProblem('Select and copy the pairing code.'));
    }}>{copied ? 'Copied pairing code' : 'Copy pairing code'}</Button>
    {activeReconnecting && <Button variant="text" size="small" onClick={() => { setCode(''); setReconnecting(undefined); }}>Close</Button>}</div>
  </div>;
  const connectionForm = (
            <form className="margin-top-space150 grid gap-space150" onSubmit={event => { event.preventDefault(); void createInvite(); }}>
              <Select id="figma-file-role" label="File role" value={role} onChange={event => setRole(event.target.value)}>
                <SelectOption value="library">Library — edit shared tokens</SelectOption>
                <SelectOption value="concept">Concept — use shared tokens</SelectOption>
              </Select>
              <div>
                <Button type="submit" loading={busy && action === 'invite'} disabled={!shared.hosted || busy || disabled}>{hasLinkedFiles ? 'Create pairing code' : 'Connect Figma'}</Button>
              </div>
              {!reconnecting && pairingCode}
            </form>
  );

  return <main id="workspace-figma" tabIndex={-1} className="workspace-management" aria-label="Figma" aria-busy={busy}>
    <div className="workspace-management-content">
      <header className="workspace-management-header">
        <div>
          <h2>Figma</h2>
          <p className="copy-body tone-supporting">Link your token library file and any concept files that consume its shared tokens.</p>
        </div>
      </header>

      <div className="card-group">
      {pairing && !approved && (
        <Card
          variant="outlined"
          as="section"
          aria-label="Approve Figma connection"
          headline={`Connect ${pairing.name}`}
          headlineAs="h3"
          supporting={shared.view
            ? `Allow access to ${shared.view.name} and pick how this file uses shared tokens.`
            : shared.hosted
              ? 'Enables cloud sync for this project and authorizes this Figma device.'
              : 'Live Figma pairing is available in the hosted editor.'}
          actions={
            <Button loading={busy && action === 'approve'} disabled={!shared.hosted || busy || disabled} onClick={() => { void approve(); }}>
              Connect
            </Button>
          }
        >
          <Select id="pairing-role" label="File role" value={pairedRole ?? role} disabled={!!pairedRole || busy} onChange={event => setRole(event.target.value)}>
            <SelectOption value="library">Library — edit shared tokens</SelectOption>
            <SelectOption value="concept">Concept — use shared tokens</SelectOption>
          </Select>
        </Card>
      )}

      <Notification message={approved ? 'Connected. Return to Figma to continue.' : ''} onDismiss={() => setApproved(false)} />
      <Notification message={problem} onDismiss={() => setProblem('')} />

      {shared.view && (hasLinkedFiles || shared.view.incoming.length > 0) && <>
        <Card
          variant="outlined"
          as="section"
          aria-label="Linked Figma files"
          headline="Linked files"
          headlineAs="h3"
          actions={<>
            {shared.view.incoming.length > 0 && <Button variant="text" size="small" onClick={() => changes()}>
              Review changes ({shared.view.incoming.length})
            </Button>}
            {hasLinkedFiles && <Button variant="text" size="small" disabled={busy} onClick={() => { setConnecting(value => !value); setReconnecting(undefined); setCode(''); setCopied(false); }}>
              {connecting ? 'Close connection form' : 'Connect another file'}
            </Button>}
          </>}
        >
          {!!shared.view.documents.length && (
            <div className="grid gap-space150">
              {shared.view.documents.map(file => {
                const active = Boolean(file.expires && file.expires > now);
                return (
                <section key={file.id} aria-label={file.name} className="grid gap-space100">
                  <div className="flex flex-wrap items-center justify-between gap-space100">
                    <div>
                      <p className="copy-emphasis">{file.name}</p>
                      <p className="copy-small tone-supporting">
                        {file.role === 'library' ? 'Library · edits shared tokens' : 'Concept · uses shared tokens'} · {fileStatus(file, shared.view?.draft.revision ?? '', !!shared.view?.incoming.some(item => item.document === file.id))}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-space100">
                      {shared.view?.incoming.some(item => item.document === file.id) && <Button variant="text" size="small" disabled={busy} onClick={() => changes(file.id)}>Review changes</Button>}
                      {active ? <Button variant="text" size="small" disabled={busy} onClick={() => { void revoke(file.id); }}>Revoke all device access</Button>
                        : <Button variant="outlined" size="small" loading={busy && action === 'invite' && reconnecting === file.id} disabled={busy || disabled} onClick={() => { void createInvite(file); }}>Reconnect</Button>}
                      <Button variant="text" color="error" size="small" disabled={busy || disabled} onClick={() => { void confirmRemoval(file.id); }}>Remove link</Button>
                    </div>
                  </div>
                  {activeReconnecting === file.id && !active && pairingCode}
                  {!!file.connections?.length && (
                    <Disclosure compact label={`Manage connections (${file.connections.length})`}>
                      <ul className="grid gap-space50">
                        {file.connections.map(connection => (
                          <li key={connection.id} className="flex flex-wrap items-center justify-between gap-space100 pad-block-space50">
                            <div className="min-w-0">
                              <p className="copy-body">{connection.created ? `Connected ${new Date(connection.created).toLocaleString()}` : 'Existing connection'}</p>
                              <p className="copy-small tone-supporting">Device access until {new Date(connection.expires).toLocaleString()}</p>
                            </div>
                            <Button variant="text" size="xsmall" disabled={busy} onClick={() => { void revoke(file.id, connection.id); }}>
                              Revoke connection
                            </Button>
                          </li>
                        ))}
                      </ul>
                    </Disclosure>
                  )}
                </section>
              );})}
            </div>
          )}
          {connecting && !pairing && connectionForm}
        </Card>
      </>}

      {!pairing && !hasLinkedFiles && <Card
          variant="outlined"
          as="section"
          aria-label="Connect Figma file"
          headline="Connect Figma"
          headlineAs="h3"
          supporting={shared.hosted ? 'Open TokenFoundry in Figma and choose Connect, or create a code below. Connecting enables cloud sync for this project.' : 'Live sync requires the hosted editor. Offline snapshots remain available.'}
        >
          {connectionForm}
          <p className="copy-small tone-supporting">Device access lasts eight hours. Reconnect in the plugin to resume syncing. Pending edits remain available for review.</p>
          {!shared.view && <p className="copy-small tone-supporting">Cloud copies use your account when signed in. Anonymous copies use this browser's sign-in and expire after 30 days without activity.</p>}
        </Card>}

      <Card
        variant="outlined"
        as="section"
        aria-label="Figma snapshot"
        headline="Figma snapshot"
        headlineAs="h3"
        supporting="Transfer a copy into Figma without cloud sync."
        actions={
          <Button
            variant="outlined"
            size="small"
            loading={busy && action === 'snapshot'}
            disabled={busy || disabled}
            onClick={() => {
              const operation = lifetime.current;
              const active = () => operation === lifetime.current && operation.active;
              setAction('snapshot');
              setBusy(true);
              setProblem('');
              void downloadSnapshot()
                .catch((error: unknown) => { if (active()) setProblem(errorMessage(error)); })
                .finally(() => { if (active()) { setBusy(false); setAction(undefined); } });
            }}
          >
            Download Figma snapshot
          </Button>
        }
      />
      </div>
      <ActionDialog open={!!removing} title="Remove Figma file link?" busy={busy} onOpenChange={open => { if (!open && !busy) setRemoving(undefined); }}>
        <p className="copy-body">{removing?.name}</p>
        {!!removing?.pending && <p className="copy-body">{removing.pending} pending token {removing.pending === 1 ? 'edit' : 'edits'} will be discarded.</p>}
        <p className="copy-body">Device access for this file will be revoked. The Figma file and tokens saved in this project will stay unchanged.</p>
        <div className="flex justify-end gap-space100"><Button variant="text" data-initial-focus disabled={busy} onClick={() => setRemoving(undefined)}>Cancel</Button>
          <Button color="error" loading={busy && action === 'remove'} disabled={busy} onClick={() => { void removeLink(); }}>Remove link</Button></div>
      </ActionDialog>
    </div>
  </main>;
}

export function WorkspaceName({ shared, currentName, renameLocal, disabled }: {
  shared: Shared; currentName?: string; renameLocal?: (name: string) => void; disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [before, setBefore] = useState('');
  const [name, setName] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const activeName = shared.view?.name ?? currentName ?? '';
  if (!shared.view && !renameLocal) return null;
  return <>
    <IconButton label="Rename project" size="small" disabled={disabled} onClick={() => { setBefore(activeName); setName(activeName); setProblem(''); setOpen(true); }}><Pencil /></IconButton>
    <ActionDialog title="Rename project" open={open} busy={busy} onOpenChange={next => { if (!busy) setOpen(next); }}>
      <form className="grid gap-space150" onSubmit={event => {
        event.preventDefault();
        if (busy) return;
        const trimmed = name.trim();
        if (!trimmed) return;
        if (!shared.view) {
          renameLocal?.(trimmed);
          setOpen(false);
          return;
        }
        setBusy(true);
        setProblem('');
        void workspaceRequest(`/${shared.view.id}/name`, 'POST', { before, name: trimmed })
          .then(async () => { await shared.sync(); setOpen(false); return undefined; })
          .catch((error: unknown) => setProblem(errorMessage(error)))
          .finally(() => setBusy(false));
      }}>
        <TextField label="Project name" value={name} maxLength={120} required disabled={busy} onChange={event => setName(event.target.value)} supporting="Use a distinct name for each branch or experiment." />
        {problem && <Alert variant="destructive"><AlertDescription>{problem}</AlertDescription></Alert>}
        <div className="flex justify-end gap-space100">
          <Button variant="text" disabled={busy} data-dialog-close="">Cancel</Button>
          <Button type="submit" loading={busy} disabled={!name.trim()}>Save name</Button>
        </div>
      </form>
    </ActionDialog>
  </>;
}

function IncomingReview({ workspace, document, replica, revision, done, retained, remember, forget, prepareInput }: IncomingRecoveryProps & {
  workspace: string;
  document: string;
  replica?: string | undefined;
  revision: string;
  done: () => void;
}) {
  const working = useRef(false);
  const [review, setReview] = useState<{ proposal: TokenProposal; current: FigmaBundle; conflicts: PullConflict[]; updated: boolean }>();
  const loaded = useRef<TokenProposal | undefined>(undefined);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState<ConflictDraft[]>([]);
  const writes = useRef(Promise.resolve());
  const entry = (proposal: TokenProposal, choices = drafts): IncomingReviewRecovery => ({
    workspace,
    document,
    ...(replica ? { replica } : {}),
    proposal,
    drafts: choices,
  });
  const localDrafts = useEffectEvent((proposal: TokenProposal) => retained.find(saved => sameIncomingReview(saved, entry(proposal))));

  useEffect(() => {
    let active = true;
    void workspaceRequest(`/${workspace}/review?document=${encodeURIComponent(document)}${replica ? '&replica=' + encodeURIComponent(replica) : ''}`)
      .then(result => {
        if (!isTokenProposal(result['proposal']) || !isBundle(result['current']) || !isUnknownArray(result['conflicts']) || !result['conflicts'].every(isPullConflict)) {
          throw new Error('The conflict review is incomplete.');
        }
        if (active) {
          const first = !loaded.current || !sameSourceValue(loaded.current, result['proposal']);
          loaded.current = result['proposal'];
          setReview({
            proposal: result['proposal'],
            current: result['current'],
            conflicts: result['conflicts'],
            updated: result['reviewChanged'] === true || !first || result['current'].revision !== revision,
          });
          if (isUnknownArray(result['drafts']) && result['drafts'].every(isConflictDraft)) {
            const received = result['drafts'];
            const saved = localDrafts(result['proposal']);
            setDrafts(previous => (first ? saved?.drafts ?? received : previous));
          }
        }
        return undefined;
      })
      .catch((error: unknown) => {
        if (active) setProblem(errorMessage(error));
      });
    return () => { active = false; };
  }, [workspace, document, replica, revision]);

  async function apply(choices: PullChoice[]) {
    if (!review) return;
    setBusy(true);
    setProblem('');
    try {
      const result = await workspaceRequest(`/${workspace}/resolve`, 'POST', {
        document,
        ...(replica ? { replica } : {}),
        proposal: review.proposal,
        revision: review.current.revision,
        choices,
      });
      if (result['accepted'] !== true) throw new Error('The workspace changed. Reopen this review to choose current values.');
      forget(entry(review.proposal));
      done();
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function applyChoices(choices: PullChoice[]) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    void writes.current.then(() => apply(choices)).finally(() => { working.current = false; setBusy(false); });
  }

  function resumeInput(input: ConflictDraft): (() => void) | undefined {
    if (!review) return undefined;
    const current = review;
    const prepare = prepareInput(entry(current.proposal), input);
    if (!prepare) return undefined;
    return () => {
      if (working.current) return;
      working.current = true;
      setBusy(true);
      setProblem('');
      let prepared: PreparedIncomingInput | undefined;
      void (async () => {
        await writes.current;
        prepared = await prepare();
        const next = drafts.filter(draft => draft.path !== input.path);
        await workspaceRequest(`/${workspace}/review`, 'POST', { document, ...(replica ? { replica } : {}), revision: current.current.revision, drafts: next });
        if (!current.conflicts.length && !next.length) {
          const result = await workspaceRequest(`/${workspace}/resolve`, 'POST', { document, ...(replica ? { replica } : {}), proposal: current.proposal, revision: current.current.revision, choices: [] });
          if (result['accepted'] !== true) throw new Error('The workspace changed. Input remains saved in your recovery copy.');
        }
        prepared.complete();
        done();
      })()
        .catch((error: unknown) => setProblem(errorMessage(error)))
        .finally(() => {
          prepared?.release();
          working.current = false;
          setBusy(false);
        });
    };
  }

  return <div className="grid gap-space150 pad-top-space100">
    {review ? (
      <ConflictReview
        submitted
        updated={review.updated}
        drafts={drafts}
        onDraftsChange={next => {
          setDrafts(next);
          remember(entry(review.proposal, next));
          writes.current = writes.current
            .then(async () => {
              await workspaceRequest(`/${workspace}/review`, 'POST', { document, ...(replica ? { replica } : {}), revision: review.current.revision, drafts: next });
              return undefined;
            })
            .catch((error: unknown) => setProblem(errorMessage(error)));
        }}
        conflicts={review.conflicts}
        rows={review.current.variables}
        busy={busy}
        resumeInput={resumeInput}
        apply={applyChoices}
        cancel={done}
      />
    ) : <div className="workspace-loading-center"><Loading label="Loading conflicting changes" /></div>}
    {problem && <Alert variant="destructive"><AlertDescription>{problem}</AlertDescription></Alert>}
  </div>;
}

function EarlierIncomingInput({ entry, remember, forget, prepareInput }: Omit<IncomingRecoveryProps, 'retained'> & { entry: IncomingReviewRecovery }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  return <Card variant="outlined" as="section" aria-label="Unfinished Figma input" headline="Unfinished Figma input" headlineAs="h3" supporting="Saved locally in this browser.">
    {entry.drafts.map(input => {
      const prepare = prepareInput(entry, input);
      return <div key={input.path} className="grid gap-space100">
        <h4 className="copy-emphasis">{input.path}</h4>
        {input.text && <TextField label={`Earlier input for ${input.path}`} value={input.text} readOnly />}
        {!!input.text && !conflictInputKind(input) && (
          <Select label="Input type" aria-label={`Input type for ${input.path}`} value="" disabled={busy} onChange={event => {
            const inputKind = event.target.value;
            if (inputKind === 'value' || inputKind === 'alias') {
              remember({ ...entry, drafts: entry.drafts.map(draft => draft.path === input.path ? { ...draft, inputKind } : draft) });
            }
          }}>
            <SelectOption value="">Choose input type…</SelectOption>
            <SelectOption value="value">Value</SelectOption>
            <SelectOption value="alias">Reference</SelectOption>
          </Select>
        )}
        <div className="flex flex-wrap gap-space100">
          {prepare && (
            <Button variant="outlined" loading={busy} onClick={() => {
              setBusy(true);
              setProblem('');
              void (async () => {
                const prepared = await prepare();
                try { prepared.complete(); } finally { prepared.release(); }
              })().catch((error: unknown) => setProblem(errorMessage(error))).finally(() => setBusy(false));
            }}>Resume token edit</Button>
          )}
          <Button variant="text" disabled={busy} onClick={() => {
            const drafts = entry.drafts.filter(draft => draft.path !== input.path);
            if (drafts.length) remember({ ...entry, drafts });
            else forget(entry);
          }}>Discard earlier input</Button>
        </div>
      </div>;
    })}
    {problem && <Alert variant="destructive"><AlertDescription>{problem}</AlertDescription></Alert>}
  </Card>;
}

const changesCopy: Record<WorkspaceSaveMode, { subtitle: (repo?: string) => string; button: string }> = {
  'pull-request': {
    subtitle: repo => `Review draft changes against ${repo ?? 'the repository'} before creating a pull request.`,
    button: 'Review and create pull request',
  },
  'pull-request-update': {
    subtitle: repo => `Review draft changes against ${repo ?? 'the repository'} before updating the pull request.`,
    button: 'Review and update pull request',
  },
  folder: {
    subtitle: () => 'Review draft changes before saving to your local folder.',
    button: 'Review and save to folder',
  },
  patch: {
    subtitle: () => 'Download the complete project to keep an independent editable copy.',
    button: 'Review and download',
  },
};

export function WorkspaceChanges({ shared, saveMode, repositoryName, files, tokens, totalFiles, review, discard, discardFile, discardToken, disabled, reconcile, resumeSave, hasReview = false, incoming, setIncoming, retained, remember, forget, prepareInput }: IncomingRecoveryProps & {
  shared: Shared;
  saveMode: WorkspaceSaveMode;
  repositoryName?: string | undefined;
  files: FileChange[];
  tokens: TokenBaselineChange[];
  totalFiles: number;
  review: () => void | Promise<void>;
  discard: () => void;
  discardFile: (file: string) => void;
  discardToken: (file: string, path: string) => void;
  disabled: boolean;
  reconcile: () => void;
  resumeSave: () => void | Promise<void>;
  hasReview?: boolean;
  incoming: string;
  setIncoming: (id: string) => void;
}) {
  const [saveProblem, setSaveProblem] = useState('');
  const [discardOpen, setDiscardOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<'review' | 'resume' | 'cancel'>();
  const [tokenPage, setTokenPage] = useState(0);
  const copy = changesCopy[saveMode];
  const tokenPageSize = 25;
  const lastTokenPage = Math.max(0, Math.ceil(tokens.length / tokenPageSize) - 1);
  const currentTokenPage = Math.min(tokenPage, lastTokenPage);
  const incomingEntries = retained.filter(
    entry => entry.workspace === shared.view?.id && !shared.view.incoming.some(item => item.document === entry.document && item.replica === entry.replica && sameSourceValue(item.proposal, entry.proposal)),
  );

  return <><main id="workspace-changes" tabIndex={-1} className="workspace-management" aria-label="Changes">
    <div className="workspace-management-content">
      <header className="workspace-management-header">
        <div>
          <h2>Changes</h2>
          <p className="copy-body tone-supporting">{copy.subtitle(repositoryName)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-space100">
          <Button variant="outlined" size="small" disabled={disabled || !files.length} onClick={() => setDiscardOpen(true)}>
            Discard changes
          </Button>
          <Button
            size="small"
            loading={pendingAction === 'review'}
            disabled={disabled || !!pendingAction || hasReview || !files.length || shared.phase === 'conflict' || shared.phase === 'invalid'}
            onClick={() => {
              setPendingAction('review');
              void Promise.resolve(review()).finally(() => setPendingAction(undefined));
            }}
          >
            {copy.button}
          </Button>
        </div>
      </header>

      <div className="card-group">

      {shared.phase === 'invalid' && (
        <Card variant="outlined" as="section" headline="Combined changes need attention" headlineAs="h3" supporting="Your local draft stays intact. Repair affected definitions in Tokens, then check for updates.">
          <p className="copy-body tone-error whitespace-pre-wrap">{shared.problem}</p>
        </Card>
      )}

      {shared.view?.repositorySave && !shared.view.repositorySave.result && (
        <Card
          variant="outlined"
          as="section"
          aria-label="Interrupted repository save"
          headline="Confirm interrupted GitHub save"
          headlineAs="h3"
          supporting="Check whether GitHub accepted the save and update your project checkpoint."
          actions={<>
            <Button
              loading={pendingAction === 'resume'}
              disabled={disabled || !!pendingAction}
              onClick={() => {
                setPendingAction('resume');
                void Promise.resolve(resumeSave()).finally(() => setPendingAction(undefined));
              }}
            >
              Resume GitHub save
            </Button>
            {!shared.view.repositorySave.started && (
              <Button variant="text" loading={pendingAction === 'cancel'} disabled={disabled || !!pendingAction} onClick={() => {
                const view = shared.view;
                if (!view?.repositorySave) return;
                setSaveProblem('');
                setPendingAction('cancel');
                void workspaceRequest(`/${view.id}/cancel-save`, 'POST', { id: view.repositorySave.id })
                  .then(() => shared.sync())
                  .catch((failure: unknown) => setSaveProblem(errorMessage(failure)))
                  .finally(() => setPendingAction(undefined));
              }}>Cancel pending save</Button>
            )}
          </>}
        >
          {saveProblem && <Alert variant="destructive"><AlertDescription>{saveProblem}</AlertDescription></Alert>}
        </Card>
      )}

      {(shared.phase === 'conflict' || hasReview) && (
        <Card
          variant="outlined"
          as="section"
          headline={shared.phase === 'conflict' ? 'Conflicting browser edits' : 'Unfinished conflict review'}
          headlineAs="h3"
          supporting={shared.phase === 'conflict' ? 'Another client edited the same definitions. Pick which values to keep.' : 'Resume your saved conflict choices.'}
          actions={
            <Button onClick={reconcile}>
              {shared.phase === 'conflict' ? 'Resolve conflicting definitions' : 'Continue conflict review'}
            </Button>
          }
        />
      )}

      {!!shared.view?.incoming.length && (
        <Card variant="outlined" as="section" aria-label="Figma changes needing review" headline="Figma changes needing review" headlineAs="h3">
          <List>
            {shared.view.incoming.map(item => (
              <li key={item.id}>
                <ListItemButton
                  onClick={() => setIncoming(item.id)}
                  supporting={item.proposal.changes.slice(0, 2).map(change => `${change.path}: ${describeTokenValue(change.before)} → ${describeTokenValue(change.after)}`).join(' · ')}
                >
                  {shared.view?.documents.find(file => file.id === item.document)?.name ?? 'Figma file'} · {item.proposal.changes.length} token {item.proposal.changes.length === 1 ? 'change' : 'changes'}
                </ListItemButton>
                {incoming === item.id && (
                  <IncomingReview
                    workspace={shared.view?.id ?? ''}
                    document={item.document}
                    replica={item.replica}
                    revision={shared.view?.draft.revision ?? ''}
                    {...{ retained, remember, forget, prepareInput }}
                    done={() => { setIncoming(''); void shared.sync(); }}
                  />
                )}
              </li>
            ))}
          </List>
        </Card>
      )}

      {incomingEntries.map(entry => (
        <EarlierIncomingInput
          key={`${entry.workspace}:${entry.document}:${entry.replica ?? 'default'}:${entry.proposal.changes.map(change => change.path).join(',')}`}
          {...{ entry, remember, forget, prepareInput }}
        />
      ))}

      {!!tokens.length && (
        <Card
          variant="outlined"
          as="section"
          aria-label="Changed tokens"
          headline={`${tokens.length} changed ${tokens.length === 1 ? 'token' : 'tokens'}`}
          headlineAs="h3"
          supporting="Revert individual tokens back to the last checkpoint."
        >
          <ul>
            {tokens.slice(currentTokenPage * tokenPageSize, (currentTokenPage + 1) * tokenPageSize).map(token => (
              <li key={`${token.file}\0${token.path}`} className="flex flex-wrap items-center justify-between gap-space100 pad-block-space50 copy-body">
                <div className="min-w-0">
                  <code className="wrap-anywhere">{token.path}</code>
                  <p className="copy-small tone-supporting wrap-anywhere">
                    {token.kind === 'added'
                      ? `Added · ${describeTokenValue(token.after)}`
                      : token.kind === 'removed'
                        ? `Removed · ${describeTokenValue(token.before)}`
                        : `${describeTokenValue(token.before)} → ${describeTokenValue(token.after)}`} · <code>{token.file}</code>
                  </p>
                </div>
                <Button
                  variant="text"
                  size="xsmall"
                  disabled={disabled}
                  aria-label={`Revert ${token.path}`}
                  onClick={() => discardToken(token.file, token.path)}
                >
                  Revert
                </Button>
              </li>
            ))}
          </ul>
          {lastTokenPage > 0 && (
            <div className="flex items-center justify-end gap-space100 copy-small">
              <Button variant="text" size="xsmall" disabled={!currentTokenPage} onClick={() => setTokenPage(currentTokenPage - 1)}>Previous tokens</Button>
              <span>{currentTokenPage * tokenPageSize + 1}–{Math.min((currentTokenPage + 1) * tokenPageSize, tokens.length)} of {tokens.length}</span>
              <Button variant="text" size="xsmall" disabled={currentTokenPage === lastTokenPage} onClick={() => setTokenPage(currentTokenPage + 1)}>Next tokens</Button>
            </div>
          )}
        </Card>
      )}

      <Card
        variant="outlined"
        as="section"
        aria-label="Draft changes"
        headline={files.length ? `${files.length} changed source ${files.length === 1 ? 'file' : 'files'}` : 'No source changes'}
        headlineAs="h3"
      >
        {files.length ? (
          <ul>
            {files.map(file => (
              <li key={file.path} className="flex flex-wrap items-center justify-between gap-space100 copy-body wrap-anywhere pad-block-space50">
                <div>
                  <code>{file.path}</code>
                  <span className="tone-supporting"> · {file.before === null ? 'Added' : file.after === null ? 'Removed' : 'Modified'}</span>
                </div>
                <Button
                  variant="text"
                  size="xsmall"
                  disabled={disabled || file.before === null && totalFiles <= 1}
                  aria-label={`Discard changes to ${file.path}`}
                  onClick={() => discardFile(file.path)}
                >
                  Discard
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="copy-small tone-supporting">Token edits and synced Figma changes appear here.</p>
        )}
      </Card>
      </div>
    </div>
  </main>
  <ActionDialog
    title="Discard changes"
    open={discardOpen}
    onOpenChange={setDiscardOpen}
    description={`Reset ${files.length} changed source ${files.length === 1 ? 'file' : 'files'} back to the last checkpoint? You can undo this during this session.`}
    actions={<>
      <Button variant="text" data-dialog-close="">Cancel</Button>
      <Button color="error" onClick={() => { setDiscardOpen(false); discard(); }}>Discard changes</Button>
    </>}
  /></>;
}
