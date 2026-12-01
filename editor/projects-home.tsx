import { createPortal } from 'react-dom';
import { useEffect, useRef, useState } from 'react';
import type { ComponentType } from 'react';
import { Button, ButtonLink, Checkbox, IconButton, List, ListItemButton, Progress, SearchBar, Snackbar, TextField } from '@token-catalog/forge-react';
import { FigmaIcon } from './service-icons.tsx';
import { ActionDialog } from './components/ui/dialog.tsx';
import { CommandMenu } from './command-bar.tsx';
import { ChevronDown, ChevronLeft, ChevronRight, Database, DesktopCloud, Download, FileInput, FolderOpen, GitBranch, MoreHorizontal, Plus, Search, Trash2, X } from './icons.tsx';
import { listRecovery, recoveryExport, replaceRecoveryCopies, saveRecovery } from './lib/recovery.ts';
import { download } from './lib/sources.ts';
import type { RecoveryRecord } from './lib/recovery.ts';
import type { WorkspaceConnection, WorkspaceConnectorProps } from './lib/connector.ts';
import { deleteSharedWorkspace, SharedWorkspaceError, workspaceRequest } from '../integrations/workspace/client.ts';
import { errorMessage, isRecord, isUnknownArray } from '../lib/json.ts';
import { isIdentity } from '../integrations/workspace/model.ts';
import { sameSourceValue } from '../integrations/figma/contract.ts';
import { readPairing } from '../integrations/workspace/pairing.ts';
import { sameCopyFiles } from './lib/project-copies.ts';

interface HostedProject { id: string; name: string; repository?: string; updated?: number; documents?: number }
interface Project {
  id: string; name: string; updated: number; copies: RecoveryRecord[]; hosted?: HostedProject | undefined;
  folder?: RecoveryRecord['folderLocation'] | undefined; git?: string | undefined; figma: number; cloud: boolean; cloudPending: boolean; unfinished: boolean;
}
const isHosted = (value: unknown): value is HostedProject => isRecord(value) && isIdentity(value['id']) && typeof value['name'] === 'string' &&
  (value['repository'] === undefined || typeof value['repository'] === 'string') && (value['updated'] === undefined || typeof value['updated'] === 'number') && (value['documents'] === undefined || typeof value['documents'] === 'number');

// Only an explicit service link joins records. Portable IDs are intentionally not a grouping key.
function projects(copies: RecoveryRecord[], hosted: HostedProject[]): Project[] {
  const result = new Map<string, { id: string; name: string; updated: number; copies: RecoveryRecord[]; hosted?: HostedProject }>();
  for (const remote of hosted) result.set(remote.id, { id: remote.id, name: remote.name, updated: remote.updated ?? 0, copies: [], hosted: remote });
  for (const copy of copies) {
    const linked = copy.shared?.origin === window.location.origin ? copy.shared.id : undefined;
    const id = linked ?? copy.copyGroup?.id ?? copy.id;
    const entry = result.get(id) ?? { id, name: copy.name, updated: copy.updated, copies: [] };
    entry.copies.push(copy);
    entry.updated = Math.max(entry.updated, copy.updated);
    result.set(id, entry);
  }
  return [...result.values()].toSorted((a, b) => b.updated - a.updated).map(entry => ({
    id: entry.id,
    name: entry.name,
    updated: entry.updated,
    copies: entry.copies,
    hosted: entry.hosted,
    folder: entry.copies.find(copy => copy.folderLocation)?.folderLocation,
    git: entry.hosted?.repository ?? entry.copies.find(copy => copy.github)?.github?.repository,
    figma: entry.hosted?.documents ?? Math.max(0, ...entry.copies.map(copy => copy.figmaDocuments ?? 0)),
    cloud: Boolean(entry.hosted || entry.copies.some(copy => copy.shared)),
    cloudPending: entry.copies.some(copy => copy.shared && !sameSourceValue(copy.files, copy.shared.accepted.files)),
    unfinished: entry.copies.some(copy => copy.editor || copy.repositoryReview || !sameCopyFiles(copy.files, copy.shared?.accepted.files ?? copy.baseline)),
  }));
}

function Locations({ project }: { project: Project }) {
  const { folder, git, figma, cloud, cloudPending, unfinished } = project;
  return <span className="project-locations copy-small">
    {!!project.copies.length && <span title="Working copy in this browser" data-status={unfinished ? 'pending' : 'good'}><Database aria-hidden="true" />Browser{unfinished ? ' · Unfinished work' : ''}</span>}
    {folder && <span title="Saved folder" data-status="pending"><FolderOpen aria-hidden="true" />{folder.name}</span>}
    {cloud && <span data-status={!project.hosted ? 'bad' : cloudPending ? 'pending' : 'good'}><DesktopCloud aria-hidden="true" />Cloud{!project.hosted ? ' · Unavailable' : ''}</span>}
    {figma > 0 && <span title="Linked Figma files" data-status="pending"><FigmaIcon />Figma · {figma} {figma === 1 ? 'file' : 'files'}</span>}
    {git && <span title="Connected repository" data-status="pending"><GitBranch aria-hidden="true" />{git}</span>}
  </span>;
}

export function ProjectsHome({ busy, initialAction, create, openRecord, openCopy, openShared, openFiles, openFolder, connect, Connector }: {
  initialAction: 'create' | 'open' | undefined;
  busy: boolean; create: (name: string, example: boolean) => void; openRecord: (record: RecoveryRecord) => void;
  openCopy: (record: RecoveryRecord) => void;
  openShared: (id: string) => Promise<void>; openFiles: () => void; openFolder: () => void; connect: (connection: WorkspaceConnection) => void;
  Connector: ComponentType<WorkspaceConnectorProps> | null;
}) {
  const [entries, setEntries] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [problem, setProblem] = useState('');
  const [discovery, setDiscovery] = useState('');
  const [creating, setCreating] = useState(initialAction === 'create');
  const [openTrigger, setOpenTrigger] = useState<HTMLButtonElement | null>(null);
  const [repositoryTrigger, setRepositoryTrigger] = useState<HTMLLIElement | null>(null);
  const [opening, setOpening] = useState(initialAction === 'open');
  const [name, setName] = useState('');
  const [example, setExample] = useState(false);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState<string>();
  const [pendingDelete, setPendingDelete] = useState<{ project: string; name: string; copies: RecoveryRecord[]; cloud: boolean }>();
  const [working, setWorking] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const lastRefresh = useRef(0);
  useEffect(() => {
    const update = (event: Event) => {
      if (event.type === 'focus' && Date.now() - lastRefresh.current < 5000) return;
      lastRefresh.current = Date.now();
      setRefresh(value => value + 1);
    };
    const channel = new BroadcastChannel('token-foundry-github');
    channel.addEventListener('message', update);
    window.addEventListener('focus', update);
    return () => { channel.close(); window.removeEventListener('focus', update); };
  }, []);
  useEffect(() => {
    let active = true;
    lastRefresh.current = Date.now();
    void Promise.allSettled([listRecovery(), ...(Connector ? [workspaceRequest('?refresh=' + refresh)] : [])]).then(results => {
      let copies: RecoveryRecord[] = [], hosted: HostedProject[] = [], notice = '', issue = '';
      const local = results[0];
      if (local?.status === 'fulfilled' && Array.isArray(local.value)) copies = local.value;
      else if (local?.status === 'rejected') issue = errorMessage(local.reason);
      const remote = results[1];
      if (remote?.status === 'fulfilled' && isRecord(remote.value)) {
        const values = remote.value['workspaces'];
        if (isUnknownArray(values) && values.every(isHosted)) hosted = values;
        else issue = "Couldn't load cloud projects.";
        if (remote.value['repositoryDiscovery'] === 'sign-in') notice = 'Sign in to see shared GitHub projects.';
        if (remote.value['repositoryDiscovery'] === 'partial') notice = "Some GitHub projects aren't shown.";
      } else if (remote?.status === 'rejected') issue = errorMessage(remote.reason);
      if (active) { setEntries(projects(copies, hosted)); setProblem(issue); setDiscovery(notice); setLoading(false); }
      return undefined;
    });
    return () => { active = false; };
  }, [Connector, refresh]);
  const found = entries.filter(entry => (entry.name + ' ' + (entry.hosted?.repository ?? '')).toLowerCase().includes(query.toLowerCase()));
  const currentPage = Math.min(page, Math.max(0, Math.ceil(found.length / 6) - 1));
  const pairing = readPairing(window.location.hash);
  function run(operation: () => Promise<void>) {
    setWorking(true);
    void operation().catch((failure: unknown) => setProblem(errorMessage(failure))).finally(() => setWorking(false));
  }
  function open(entry: Project) {
    if (entry.copies[0]) openRecord(entry.copies[0]);
    else if (!entry.copies.length && entry.hosted) run(() => openShared(entry.hosted?.id ?? ''));
  }
  function entryActions(entry: Project) {
    if (entry.copies.length > 1 || entry.hosted && entry.copies.length) return <CommandMenu label={`Actions for ${entry.name}`} icon={<MoreHorizontal aria-hidden="true" />} disabled={busy || working} sections={[[
      ...(entry.copies.length > 1 ? [{ label: 'Combine browser copies', icon: <Database aria-hidden="true" />, run: () => open(entry) }] : []),
      { label: entry.copies.length > 1 ? 'Remove all browser copies' : 'Remove browser copy', icon: <Database aria-hidden="true" />, run: () => setPendingDelete({ project: entry.id, name: entry.name, copies: entry.copies, cloud: false }) },
      ...(entry.hosted ? [{ label: 'Delete cloud copy', icon: <DesktopCloud aria-hidden="true" />, destructive: true, run: () => setPendingDelete({ project: entry.id, name: entry.name, copies: entry.copies, cloud: true }) }] : []),
    ]]} />;
    return <IconButton size="xsmall"
      label={`${entry.copies.length ? 'Remove browser copy of' : 'Delete cloud copy of'} ${entry.name}`} disabled={busy || working}
      onClick={() => setPendingDelete({ project: entry.id, name: entry.name, copies: entry.copies, cloud: !entry.copies.length })}><Trash2 aria-hidden="true" /></IconButton>;
  }
  return <main data-component-assets className="projects-home" aria-label="Projects" aria-busy={loading || working}>
    <header className="projects-header">
      <h1>Projects</h1>
      <div className="flex flex-wrap gap-space100">
        <Button ref={setOpenTrigger} variant="outlined" disabled={busy || working} onClick={() => setOpening(true)}><FileInput aria-hidden="true" />Open</Button>
        <Button disabled={busy || working} onClick={() => { setName(''); setExample(false); setCreating(true); }}><Plus aria-hidden="true" />Create</Button>
      </div>
    </header>
    {pairing && <p className="copy-body">Choose a project for {pairing.name} in Figma.</p>}
    {(loading || working) && <Progress label={working ? 'Opening project' : 'Loading projects'} style={{ inlineSize: '100%' }} />}
    {!!entries.length && <SearchBar ref={search} label="Find project" leading={<Search aria-hidden="true" />} value={query}
      onChange={event => { setQuery(event.target.value); setPage(0); setPendingDelete(undefined); }}
      action={query ? <IconButton size="xsmall" label="Clear project search" onClick={() => { setQuery(''); setPage(0); setPendingDelete(undefined); }}><X aria-hidden="true" /></IconButton> : undefined} />}
    {found.length > 0 && <List data-variant="segmented" data-control="expand" data-actions-layout="inline" aria-label="Projects">
      {found.slice(currentPage * 6, currentPage * 6 + 6).map(entry => <li key={entry.id} data-list-row="" data-list-expanded={expanded === entry.id}>
        {entry.copies.length > 1 ? <>
          <ListItemButton id={`project-${entry.id}`} aria-label={entry.name} data-list-label={entry.name} disabled={busy || working}
            onClick={() => open(entry)}
            supporting={<span className="project-summary"><Locations project={entry} /><span>{entry.copies.length} browser copies</span></span>}
            actions={<><IconButton label={`Browser copies of ${entry.name}`} size="xsmall" disabled={busy || working}
              aria-expanded={expanded === entry.id} aria-controls={`copies-${entry.id}`} onClick={() => setExpanded(value => value === entry.id ? undefined : entry.id)}><ChevronDown aria-hidden="true" style={{ rotate: expanded === entry.id ? '180deg' : undefined }} /></IconButton>{entryActions(entry)}</>}>{entry.name}</ListItemButton>
          <section id={`copies-${entry.id}`} className="md-list-expand-content" aria-labelledby={`project-${entry.id}`} hidden={expanded !== entry.id}>
            <List data-variant="standard" aria-label={`Browser copies of ${entry.name}`}>
              {entry.copies.map((copy, index) => <li key={copy.id} data-list-row="">
                <ListItemButton aria-label={`Resume ${entry.name} from ${new Date(copy.updated).toLocaleString()}`}
                  disabled={busy || working} onClick={() => openCopy(copy)}
                  actions={<><IconButton size="xsmall" label={`Download browser copy from ${new Date(copy.updated).toLocaleString()}`} disabled={busy || working} onClick={() => download('foundry-recovery.json', recoveryExport(copy), 'application/json')}><Download aria-hidden="true" /></IconButton>
                    <IconButton size="xsmall" label={`Remove browser copy from ${new Date(copy.updated).toLocaleString()}`} disabled={busy || working} onClick={() => setPendingDelete({ project: entry.id, name: entry.name, copies: [copy], cloud: false })}><Trash2 aria-hidden="true" /></IconButton></>}
                  supporting={<span className="project-copy-summary"><time dateTime={new Date(copy.updated).toISOString()}>{new Date(copy.updated).toLocaleString()}</time><span>{copy.editor ? 'Unfinished draft' : copy.repositoryReview ? 'Repository review' : sameCopyFiles(copy.files, copy.shared?.accepted.files ?? copy.baseline) ? 'No source changes' : 'Source changes'}</span></span>}>
                  {index === 0 ? 'Latest browser copy' : 'Browser copy'}
                </ListItemButton>
              </li>)}
            </List>
          </section>
        </> : <ListItemButton aria-label={entry.name} disabled={busy || working} supporting={<Locations project={entry} />}
          actions={entryActions(entry)}
          onClick={() => open(entry)}>{entry.name}</ListItemButton>}
      </li>)}
    </List>}
    {!loading && !found.length && <p className="copy-body tone-supporting">{query ? 'No matching projects.' : 'Create a project or open existing sources.'}</p>}
    {!loading && <footer className="workspace-list-footer copy-small"><span>{found.length ? `${currentPage * 6 + 1}–${Math.min((currentPage + 1) * 6, found.length)} of ${found.length} ${found.length === 1 ? 'project' : 'projects'}` : '0 projects'}</span>
      {found.length > 6 && <nav className="workspace-pagination" aria-label="Project pages"><IconButton size="xsmall" label="Previous projects" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}><ChevronLeft aria-hidden="true" /></IconButton><span>Page {currentPage + 1} of {Math.ceil(found.length / 6)}</span><IconButton size="xsmall" label="Next projects" disabled={(currentPage + 1) * 6 >= found.length} onClick={() => setPage(currentPage + 1)}><ChevronRight aria-hidden="true" /></IconButton></nav>}
    </footer>}
    {discovery && <div className="flex items-center gap-space100"><p className="copy-small tone-supporting">{discovery}</p><ButtonLink variant="text" href="/git/sign-in" target="_blank" rel="noreferrer">Sign in</ButtonLink></div>}
    {!!problem && <Button variant="text" className="justify-self-start" onClick={() => { setLoading(true); setRefresh(value => value + 1); }}>Retry</Button>}
    <Snackbar open={!!problem} message={problem} onOpenChange={shown => { if (!shown) setProblem(''); }} />
    <ActionDialog open={!!pendingDelete} busy={working} title={pendingDelete?.cloud ? 'Delete cloud copy?' : (pendingDelete?.copies.length ?? 0) > 1 ? 'Remove all browser copies?' : 'Remove browser copy?'}
      onOpenChange={shown => { if (!shown && !working) setPendingDelete(undefined); }}
      actions={<><Button variant="text" data-initial-focus disabled={working} onClick={() => setPendingDelete(undefined)}>Cancel</Button>
        <Button color="error" disabled={working} onClick={() => run(async () => {
          if (!pendingDelete) return;
          if (!pendingDelete.cloud) await replaceRecoveryCopies(pendingDelete.copies);
          else {
            const current = (await listRecovery()).filter(record => record.shared?.origin === window.location.origin && record.shared.id === pendingDelete.project);
            if (current.length !== pendingDelete.copies.length || current.some(record => !pendingDelete.copies.some(copy => copy.id === record.id))) {
              setPendingDelete({ ...pendingDelete, copies: current });
              setProblem('Browser copies changed. Review what will remain before deleting.');
              return;
            }
            try { await deleteSharedWorkspace(pendingDelete.project); }
            catch (failure) { if (!(failure instanceof SharedWorkspaceError) || failure.status !== 404) throw failure; }
            await Promise.all((await listRecovery()).filter(record => record.shared?.origin === window.location.origin && record.shared.id === pendingDelete.project).map(({ id, revision, updated, shared, ...work }) => {
              void updated; return saveRecovery(id, revision, { ...work, copyGroup: { id: window.location.origin + '/cloud/' + pendingDelete.project, baseline: shared?.accepted.files ?? work.baseline } });
            }));
          }
          setPendingDelete(undefined); setRefresh(value => value + 1); search.current?.focus();
        })}>{pendingDelete?.cloud ? 'Delete' : 'Remove'}</Button></>}>
      <div className="stack-sm">
        <p className="copy-body copy-emphasis">{pendingDelete?.name}</p>
        <p className="copy-body">{pendingDelete?.cloud
          ? `The cloud project will be permanently deleted. ${pendingDelete.copies.length ? `${pendingDelete.copies.length} browser ${pendingDelete.copies.length === 1 ? 'copy' : 'copies'} will remain in this browser.` : 'No browser copy will remain.'}`
          : `The selected browser ${pendingDelete?.copies.length === 1 ? 'copy and its' : 'copies and their'} unfinished work will be removed.`}</p>
        {pendingDelete?.cloud && (entries.find(entry => entry.id === pendingDelete.project)?.hosted?.documents ?? 0) > 0 && <p className="copy-body">Linked Figma files will lose sync access.</p>}
        {pendingDelete && !pendingDelete.cloud && <ul className="list-disc pad-inline-space200 copy-small">{pendingDelete.copies.map(copy => <li key={copy.id}>{new Date(copy.updated).toLocaleString()}</li>)}</ul>}
      </div>
    </ActionDialog>
    <ActionDialog open={creating} title="Create project" onOpenChange={setCreating}
      actions={<><Button variant="text" data-dialog-close="">Cancel</Button><Button type="submit" form="create-project-form" disabled={!name.trim()}>Create</Button></>}>
      <form id="create-project-form" className="grid gap-space200" onSubmit={event => { event.preventDefault(); if (name.trim()) { create(name.trim(), example); setCreating(false); } }}>
        <TextField label="Project name" required maxLength={120} value={name} onChange={event => setName(event.target.value)} />
        <div className="flex items-center gap-space100">
          <Checkbox id="project-example" aria-labelledby="project-example-label" checked={example} onChange={event => setExample(event.target.checked)} />
          <label id="project-example-label" htmlFor="project-example" className="copy-body">Include example tokens</label>
        </div>
      </form>
    </ActionDialog>
    <ActionDialog open={opening} title="Open project" onOpenChange={setOpening}>
      <div className="grid gap-space150">
        <List data-variant="segmented" aria-label="Project location">
          <li><ListItemButton leading={<FileInput />} supporting="Token files or a project ZIP" onClick={() => { setOpening(false); openFiles(); }}>Files</ListItemButton></li>
          <li><ListItemButton leading={<FolderOpen />} supporting="A project directory on this computer" onClick={() => { setOpening(false); openFolder(); }}>Folder</ListItemButton></li>
          {Connector && <li ref={setRepositoryTrigger} />}
        </List>
      </div>
    </ActionDialog>
    {Connector && <Connector presentation="open" disabled={busy || working} canReplace={proceed => proceed()} connect={connect} onOpen={() => setOpening(false)} returnFocus={openTrigger}
      renderOpen={(openRepository, ref) => repositoryTrigger ? createPortal(<ListItemButton ref={ref} leading={<GitBranch />} supporting="A repository you can access" onClick={openRepository}>GitHub repository</ListItemButton>, repositoryTrigger) : null} />}
  </main>;
}
