import { startTransition, StrictMode, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ClipboardEvent, ComponentType } from 'react';
import { errorMessage, isJsonObject, isRecord, randomUuid, requireValue } from '../lib/json.ts';
import type { JsonObject } from '../lib/json.ts';
import { diagnosticKey } from '../lib/document-diagnostics.ts';
import type { DocumentGraph } from '../lib/document.ts';
import type { TokenNode } from '../lib/token-types.ts';
import { authoredResolverValue, compileResolver, isResolverFile, resolverInputs, resolverLayer, resolverValueAt, winningOrigins } from '../lib/resolver.ts';
import type { ResolverOrigin } from '../lib/resolver.ts';
import type { MoveDestination } from '../lib/workspace.ts';
import { serializeTokenPointer } from '../lib/token-path.ts';
import { copyEntries, decodeClipboard, encodeClipboard } from '../lib/structure.ts';
import type { ClipboardEntry } from '../lib/structure.ts';
import { PasteDialog } from './paste-dialog.tsx';
import { ContextInputs, ResolverPane, VariantComparison, downloadEditableSources, downloadVariant, labelOrigin, originName, variantLabel } from './resolver-pane.tsx';
import type { Inputs } from './resolver-pane.tsx';
import { openWorkspace, revertFileChange, revertTokenChange, reviewAgainstLatest, reviewCreateSource, reviewDelete, reviewDuplicate, reviewEdit, reviewMove, reviewMoves, reviewRenameWithEdit, reviewMetadataChanges, reviewWorkspace, workspaceChanges, workspaceTokenChanges } from '../lib/workspace.ts';
import type { ResolverEditScope, Review, Workspace } from '../lib/workspace.ts';
import { countTokenIssues, queryTokenRows, tokenRowIndex } from './lib/token-rows.ts';
import { createGridSelection } from './lib/grid-selection.ts';
import { useVariantResolution } from './lib/variant-resolution.ts';
import { runWorkspaceReview } from './lib/workspace-review.ts';
import type { ResolverEdit } from './lib/workspace-review.ts';
import type { CellPosition, Draft, EditableColumn, GridColumn } from './lib/draft.ts';
import type { WorkspaceConnection, WorkspaceConnectorProps } from './lib/connector.ts';
import { GitHubProvider, OpenGitHub, snapshotConnection } from '../integrations/github/connect.tsx';
import type { RepositoryOperation } from './lib/footer-status.ts';
import type { RepositorySnapshot } from '../integrations/github/contract.ts';
import type { ConflictDraft } from '../integrations/figma/recovery.ts';
import { conflictInputKind } from '../integrations/figma/recovery.ts';
import { sameSourceValue } from '../integrations/figma/contract.ts';
import { figmaBundle } from '../integrations/figma/projection.ts';
import { changedValues, importedValue } from '../integrations/figma/merge.ts';
import { parseVariableValue } from '../integrations/figma/conflict-review.tsx';
import { sameIncomingReview } from './lib/figma-review.ts';
import type { IncomingReviewRecovery, PreparedIncomingInput } from './lib/figma-review.ts';
import { WorkspaceRecovery } from './workspace-recovery.tsx';
import { WorkspaceFooterStatus } from './workspace-footer-status.tsx';
import { FigmaIcon } from './service-icons.tsx';
import type { RecoveryHandle, RecoveryStatus } from './workspace-recovery.tsx';
import { ReloadEditor } from './field-boundary.tsx';
import { newBulkDraft } from './lib/bulk-draft.ts';
import { useSharedWorkspace } from './lib/shared-workspace.ts';
import { activeRecovery, clearActiveRecovery, navigateLocation, routeView, routeWorkspace, workspaceLocation } from './lib/workspace-location.ts';
import type { WorkspaceDestination } from './lib/workspace-location.ts';
import { FigmaWorkspace, SourceBrowser, WorkspaceChanges, WorkspaceName, WorkspaceStatus } from './workspace-pages.tsx';
import { createSharedWorkspace, loadSharedWorkspace } from '../integrations/workspace/client.ts';
import { isIdentity } from '../integrations/workspace/model.ts';
import type { SharedRecovery, WorkspaceInput, WorkspaceView } from '../integrations/workspace/model.ts';
import { listRecovery, readRecoveryExport } from './lib/recovery.ts';
import type { RecoveryWork } from './lib/recovery.ts';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import type { Root } from 'react-dom/client';
import { AlertCircle, Archive, ArrowLeft, ArrowRightLeft, ArrowUpRight, ChevronLeft, ChevronRight, CirclePlus, ClipboardPaste, Command, Copy, DesktopCloud, Download, FileDiff, FileInput, FileText, FolderOpen, FolderPlus, GitCompareArrows, Keyboard, Moon, MoreHorizontal, PanelLeftClose, PanelLeftOpen, PanelRight, PanelRightClose, Pencil, Plus, Redo2, RefreshCw, Search, Shapes, SlidersHorizontal, Sun, TextCursorInput, Tokens, Trash2, Undo2, X } from './icons.tsx';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Card, ChipSelect, Disclosure, Button, ButtonLink, IconButton, Loading, NavigationBar, NavigationRail, NavigationItem, Progress, SideSheet, Select, SelectOption, TextField } from '@token-catalog/forge-react';
import { BulkEditDialog, selectionEditLabels } from './bulk-edit-dialog.tsx';
import { ReviewChanges } from './review-dialog.tsx';
import { RepositoryConflictReview } from './repository-conflicts.tsx';
import { RepositoryConflicts, repositoryChoiceKey, repositoryChoiceTarget } from '../lib/repository-merge.ts';
import type { RepositoryChoice, RepositoryChoiceDraft, RepositoryConflict } from '../lib/repository-merge.ts';
import type { SelectionEdit } from './bulk-edit-dialog.tsx';
import { DiagnosticsDialog } from './diagnostics-dialog.tsx';
import { VariantSetupDialog } from './variant-setup-dialog.tsx';
import { SourceFileDialog } from './source-file-dialog.tsx';
import { AddSourcesDialog } from './add-sources-dialog.tsx';
import type { SourceFileAction } from './source-file-dialog.tsx';
import { SourceDialog } from './source-dialog.tsx';
import type { SourceLocation } from './source-dialog.tsx';
import { MoveDialog } from './move-dialog.tsx';
import type { MoveOperation } from './move-dialog.tsx';
import { FolderTree } from './folder-tree';
import type { FolderTreeHandle } from './folder-tree.tsx';
import { WorkspacePanes } from './pane-resize.tsx';
import type { GridData } from './token-grid';
import { RenderData, useRenderData } from './lib/render-data.ts';
import { TokenGrid } from './token-grid';
import { CommandBar, CommandMenu } from './command-bar.tsx';
import { KeyTips } from './key-tips.tsx';
import { useWorkspaceRovingButtons } from './roving-buttons.ts';
import type { KeyTipsHandle } from './key-tips.tsx';
import type { Menu } from './command-bar.tsx';
import { MetadataDialog } from './metadata-dialog.tsx';
import type { MetadataLocation } from './metadata-dialog.tsx';
import { GroupActions } from './group-actions.tsx';
import { ReferenceDetails } from './reference-details.tsx';
import { tokenDisplayName } from './lib/value-shape.ts';
import { TokenValue } from './token-value.tsx';
import { TokenEditForm } from './token-edit-form.tsx';
import { ActionDialog } from '@/components/ui/dialog';
import { displayInput, inputFormat, readInput, validateInputValue } from './lib/token-input';
import { canEditType, defaultValue } from './lib/value-shape.ts';
import { referenceProblems, leafName, parentPath, referenceLabel } from '../lib/document.ts';
import { download, downloadPatch, downloadProject, openExample, openFiles } from './lib/sources.ts';
import { isProjectFile, projectRoot, projectSources } from '../lib/project.ts';
import { discardWorkspaceChanges, NoChanges, portableWorkspace, reviewAddSources } from '../lib/workspace.ts';
import type { SourceImportChoice } from '../lib/workspace.ts';
import { exportJsonChanges, reviewChangeFile } from '../lib/change-files.ts';
import { openLocalFolder } from './lib/local-folder.ts';
import { attachDestination, destinationSources } from '../lib/destination.ts';
import type { FolderRecovery } from './lib/recovery.ts';
import { disconnectFolder, handleAccess, rememberDestination, savedDestinations } from './lib/saved-destinations.ts';
import { ProjectConnection } from './project-connection.tsx';
import { ProjectsHome } from './projects-home.tsx';
import { SourceRenames } from '../lib/source-renames.ts';
import type { SourceRenameChoice } from '../lib/source-renames.ts';
import { SourceRenamesDialog } from './source-renames-dialog.tsx';
import '@token-catalog/forge-react/styles.css';
import '../brand/color-theme.css';
import './workspace.css';

const pageSize = 100;
const defaultVariantInputs: Inputs = {};

function nearestGroup(graph: DocumentGraph, path: string): string {
  while (path && !graph.groups.has(path)) path = parentPath(path);
  return path;
}
const systemDark = matchMedia('(prefers-color-scheme: dark)');
document.documentElement.dataset['contrast'] = 'default';
const themeKey = 'foundry-theme';
type Theme = 'light' | 'dark';
function savedTheme(): Theme | null {
  const theme = localStorage.getItem(themeKey);
  return theme === 'light' || theme === 'dark' ? theme : null;
}

function applyTheme(preference: Theme | null) {
  document.documentElement.dataset['theme'] = preference ?? (systemDark.matches ? 'dark' : 'light');
}

applyTheme(savedTheme());
const prefersDark = () => systemDark.matches;
function subscribeTheme(onChange: () => void) {
  systemDark.addEventListener('change', onChange);
  return () => systemDark.removeEventListener('change', onChange);
}

const desktopViewport = matchMedia('(min-width: 48rem)');
function subscribeViewport(onChange: () => void) {
  desktopViewport.addEventListener('change', onChange);
  return () => desktopViewport.removeEventListener('change', onChange);
}
const isDesktopViewport = () => desktopViewport.matches;

type Snapshot = Workspace['baseline'];
interface History { past: readonly Snapshot[]; future: readonly Snapshot[] }
const emptyHistory: History = { past: [], future: [] };

function snapshot(workspace: Workspace): Snapshot {
  return workspace.files.map(({ path, text }) => ({ path, text }));
}

function sameSources(left: Snapshot, right: Snapshot): boolean {
  return left.length === right.length && left.every(file => right.some(other => other.path === file.path && other.text === file.text));
}

type SaveTarget = { kind: 'folder'; handle: FileSystemDirectoryHandle; location: FolderRecovery; save: (workspace: Workspace) => Promise<void>; refresh: (workspace: Workspace, choices?: readonly RepositoryChoice[], renames?: readonly SourceRenameChoice[]) => Promise<Workspace & { folderExcluded: string[] }> } |
  { kind: 'pull-request'; connection: WorkspaceConnection };

const viewTitles: Record<WorkspaceDestination, string> = {
  tokens: 'Tokens',
  variants: 'Variants',
  workspace: 'Project',
  changes: 'Changes',
  figma: 'Figma',
};

const nextFrame = () => new Promise<void>(resolve => { requestAnimationFrame(() => resolve()); });

function repositoryBasis(work: Workspace, connection: WorkspaceConnection): Workspace {
    return connection.snapshot?.completedRequest === 'closed' && connection.snapshot.reconciliationBase ?
      { ...work, baseline: connection.snapshot.reconciliationBase } : work;
  }
const repositoryKey = (connection: WorkspaceConnection) => JSON.stringify([connection.snapshot?.repository, connection.root, connection.snapshot?.revision, connection.branch, connection.pullRequest]);
interface RepositoryUpdate { opened: number; key: string; connection: WorkspaceConnection; operation: RepositoryOperation }
function Editor({ Connector, proposalLink }: { Connector: ComponentType<WorkspaceConnectorProps> | null; proposalLink: string }) {
  const recoveryHandle = useRef<RecoveryHandle>(null);
  const reloadEditor = useCallback(async () => {
    if (!await recoveryHandle.current?.flush()) return false;
    window.location.reload();
    return true;
  }, []);
  const [workspace, setData] = useState(() => openWorkspace('Untitled', projectSources('Untitled', [])));
  const [projectOpened, setProjectOpened] = useState(false);
  const [closeFailed, setCloseFailed] = useState(false);
  const [homeAction, setHomeAction] = useState<'create' | 'open'>();
  const [workspaceId, setWorkspaceId] = useState<string>(() => randomUuid());
  const [copyGroup, setCopyGroup] = useState<RecoveryWork['copyGroup']>();
  const [initialWorkspace] = useState(() => { const id = new URLSearchParams(window.location.search).get('workspace'); return import.meta.env.MODE !== 'static' && isIdentity(id) ? id : undefined; });
  const [startupRecord] = useState(activeRecovery);
  const [startupReady, setStartupReady] = useState(!initialWorkspace);
  const [loadingLinked, setLoadingLinked] = useState(!!initialWorkspace);
  const initialNavigationHandled = useRef(false);
  const workspaceOpen = useRef(0);
  const startup = useMemo(() => initialWorkspace ? { workspace: initialWorkspace, record: startupRecord,
    valid: () => !initialNavigationHandled.current, done: () => setStartupReady(true),
    cancel: () => { initialNavigationHandled.current = true; workspaceLocation(); setStartupReady(true); setLoadingLinked(false); } } : undefined, [initialWorkspace, startupRecord]);
  const [localSaves, setLocalSaves] = useState(new Map<string, RecoveryStatus>());
  const setLocalSave = useCallback((saved: RecoveryStatus) => setLocalSaves(current => new Map(current).set(saved.id, saved)), []);
  const localSave = localSaves.get(workspaceId);
  const [sharedRecovery, setSharedRecovery] = useState<{ client: string; value?: SharedRecovery }>(() => ({ client: workspaceId }));
  const [sharedWanted, setSharedWanted] = useState(new Set<string>());
  useEffect(() => {
    if (projectOpened && import.meta.env.MODE !== 'static' && sharedRecovery.client === workspaceId && sharedRecovery.value?.origin === window.location.origin) workspaceLocation(sharedRecovery.value.id);
  }, [projectOpened, sharedRecovery, workspaceId]);
  const rememberShared = useCallback((value: SharedRecovery) => {
    setSharedRecovery(previous => previous.client === workspaceId && !sameSourceValue(previous.value, value) ? { client: workspaceId, value } : previous);
  }, [workspaceId]);
  const [initiallyExpanded, setInitiallyExpanded] = useState<string>();
  const [history, setHistory] = useState(emptyHistory);
  const [group, setGroup] = useState('');
  const [query, setQuery] = useState('');
  const [onlyUnresolved, setOnlyUnresolved] = useState(false);
  const [gridSelection] = useState(createGridSelection);
  const { selected, activeColumn, checked } = useSyncExternalStore(gridSelection.subscribe, gridSelection.getSnapshot);
  const { setSelected, setActiveColumn, setChecked } = gridSelection;
  const [paste, setPaste] = useState<{ entries: ClipboardEntry[]; group: string } | null>(null);
  const pastedGroupFocus = useRef(false);
  const groupsTree = useRef<FolderTreeHandle>(null);
  const clipboard = useRef({ text: '', tabOnly: false });
  const [bulkEdit, setBulkEdit] = useState<{ paths: readonly string[]; action: SelectionEdit } | null>(null);
  const [bulkDraft, setBulkDraft] = useState(newBulkDraft);
  const bulkTrigger = useRef<HTMLButtonElement>(null);
  const bulkFocusAfterReview = useRef(false);
  const [page, setPage] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [preparedIncoming, setPreparedIncoming] = useState<Draft>();
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [theme, setTheme] = useState(savedTheme);
  const systemPrefersDark = useSyncExternalStore(subscribeTheme, prefersDark);
  const dark = theme ? theme === 'dark' : systemPrefersDark;
  useLayoutEffect(() => applyTheme(dark ? 'dark' : 'light'), [dark]);

  function toggleTheme() {
    const next = dark ? 'light' : 'dark';
    localStorage.setItem(themeKey, next);
    setTheme(next);
  }
  const [view, setViewState] = useState<WorkspaceDestination>(() => routeView(window.location));
  const navigation = useRef({ version: 0, view });
  const setView = useCallback((next: WorkspaceDestination, historyMode: 'push' | 'replace' | 'none' = 'push') => {
    const changed = next !== navigation.current.view;
    navigation.current = { version: navigation.current.version + 1, view: next };
    setViewState(next);
    if (historyMode !== 'none') navigateLocation(next, undefined, changed ? historyMode : 'replace');
  }, []);
  useEffect(() => {
    if (!initialWorkspace && !new URLSearchParams(window.location.search).has('project')) {
      const url = new URL(window.location.href); url.pathname = '/';
      window.history.replaceState(window.history.state, '', url);
    } else navigateLocation(navigation.current.view, undefined, 'replace');
  }, [initialWorkspace]);
  const [sharedConflictOpen, setSharedConflictOpen] = useState(false);
  const [sharedChoices, setSharedChoices] = useState<RepositoryChoiceDraft[]>([]);
  const [incomingReview, setIncomingReview] = useState('');
  const [incomingDrafts, setIncomingDrafts] = useState<IncomingReviewRecovery[]>([]);
  const [relocate, setRelocate] = useState<{ paths: string[]; operation: MoveOperation } | null>(null);
  const [showTree, setShowTree] = useState(true);
  const desktop = useSyncExternalStore(subscribeViewport, isDesktopViewport);
  const [mobileTree, setMobileTree] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const resolverFocusAfterApply = useRef<HTMLElement | null>(null);
  const afterReviewApplied = useRef<(() => void) | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [finalReview, setFinalReview] = useState<Review | null>(null);
  const [saveTarget, setSaveTarget] = useState<SaveTarget | null>(null);
  const repositoryTarget = useRef<string | undefined>(undefined);
  useLayoutEffect(() => { repositoryTarget.current = saveTarget?.kind === 'pull-request' ? repositoryKey(saveTarget.connection) : undefined; }, [saveTarget]);
  const [folderTarget, setFolderTarget] = useState<Extract<SaveTarget, { kind: 'folder' }> | null>(null);
  const [folderLocation, setFolderLocation] = useState<FolderRecovery>();
  const folderLocationRef = useRef(folderLocation);
  useLayoutEffect(() => { folderLocationRef.current = folderLocation; }, [folderLocation]);
  const [destinationReview, setDestinationReview] = useState<{ observed: Snapshot; root: string; target: SaveTarget; conflicts: RepositoryConflict[]; choices: RepositoryChoiceDraft[] }>();
  const [reviewDestination, setReviewDestination] = useState<'primary' | 'folder'>('primary');
  const [restoreLocations, setRestoreLocations] = useState<string>();
  const rememberedLocations = useRef<Awaited<ReturnType<typeof savedDestinations>>>({});
  const [folderState, setFolderState] = useState<'verified' | 'checking' | 'pending' | 'failed'>('pending');
  const [folderReview, setFolderReview] = useState<{ conflicts: RepositoryConflict[]; choices: RepositoryChoiceDraft[] }>();
  const [sourceMoveReview, setSourceMoveReview] = useState<{ kind: 'folder' | 'repository'; questions: SourceRenames['renames']; choices: SourceRenameChoice[] }>();
  const [revisionReview, setRevisionReview] = useState<'current' | 'stale' | 'refreshed'>('current');
  const [repositoryOperation, setRepositoryOperation] = useState<RepositoryOperation>();
  const [repositoryUpdate, setRepositoryUpdate] = useState<RepositoryUpdate>();
  const repositoryRead = useRef<RepositoryUpdate | undefined>(undefined);
  const [repositoryReview, setRepositoryReview] = useState<{ draft: Review; connection: WorkspaceConnection; conflicts: RepositoryConflict[]; choices: RepositoryChoiceDraft[]; renames?: SourceRenameChoice[] }>();
  const [submittedUrl, setSubmittedUrl] = useState('');
  const [linkedProposal, setLinkedProposal] = useState(proposalLink);
  const [importChanges, setImportChanges] = useState(false);
  const [recoveredFolder, setRecoveredFolder] = useState(false);
  const [offlineGit, setOfflineGit] = useState<RepositorySnapshot>();
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [replacePrompt, setReplacePrompt] = useState<{ proceed: () => void; cancel?: (() => void) | undefined }>();
  const keyTips = useRef<KeyTipsHandle>(null);
  const [metadataLocation, setMetadataLocation] = useState<MetadataLocation | null>(null);
  const variantsHeading = useRef<HTMLHeadingElement>(null);
  const sourceManagement = useRef<HTMLElement>(null);
  const sourceFocusAfterReview = useRef<string | null>(null);
  const [sourceFileAction, setSourceFileAction] = useState<SourceFileAction | null>(null);
  const [sourceLocation, setSourceLocation] = useState<SourceLocation | null>(null);
  const [sourceDraft, setSourceDraft] = useState<{ file: string; text: string }>();
  const [primary, setPrimary] = useState<Inputs>({});
  const [secondary, setSecondary] = useState<Inputs>({});
  const [comparing, setComparing] = useState(false);
  const [editingSet, setEditingSet] = useState<string>();
  const [variantDirty, setVariantDirty] = useState(false);
  const [variantDraft, setVariantDraft] = useState<Draft>();
  const [variantEdit, setVariantEdit] = useState<{ path: string; origin: ResolverOrigin; insert?: true }>();
  const [resolverFile, setResolverFile] = useState('');
  const [newResolver, setNewResolver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const fileIntent = useRef<'open' | 'add'>('open');
  const [addingSources, setAddingSources] = useState<Workspace>();
  const [fileReview, setFileReview] = useState<({ kind: 'sources'; incoming: Workspace; paths: ReadonlyMap<string, SourceImportChoice> } | { kind: 'changes'; text: string; format: 'json' | 'patch' }) & { conflicts: RepositoryConflict[]; drafts: RepositoryChoiceDraft[] }>();
  const folderInput = useRef<HTMLInputElement>(null);
  const changesInput = useRef<HTMLInputElement>(null);
  const workspacePane = useRef<HTMLElement>(null);
  const workspaceFooter = useRef<HTMLElement>(null);
  const detailsButton = useRef<HTMLButtonElement>(null);
  const [inspectorFooter, setInspectorFooter] = useState<HTMLDivElement | null>(null);
  const inspectorCloseButton = useRef<HTMLButtonElement>(null);
  const inspectorOpener = useRef<HTMLElement | null>(null);
  const tokenSearch = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const pendingRename = useRef<{ after: CellPosition | null | undefined } | null>(null);
  const refocusAfterReview = useRef(false);
  const [focusRequest, setFocusRequest] = useState<CellPosition | null>(null);
  const resolvers = useMemo(() => workspace.files.filter(isResolverFile), [workspace.files]);
  const librarySources = useMemo(() => workspace.files.filter(file => !file.parseIssue && !isResolverFile(file) && !isProjectFile(file.path)), [workspace.files]);
  const activeResolver = resolvers.find(file => file.path === resolverFile) ?? resolvers[0];
  const model = useMemo(() => activeResolver && compileResolver(activeResolver, workspace.files.filter(file => !file.parseIssue)), [activeResolver, workspace.files]);
  const largeWorkspace = useMemo(() => workspace.files.reduce((sum, file) => sum + file.text.length, 0) >= 64_000, [workspace.files]);
  const activeVariant = useVariantResolution(model, primary, largeWorkspace);
  const resolution = activeVariant.value;
  const defaultEditingSet = useMemo(() => model && resolverInputs(model, defaultVariantInputs).errors.length ?
    (model.order.find(entry => entry.kind === 'set')?.name ?? model.sets.keys().next().value) : undefined, [model]);
  const editChoices = useMemo(() => {
    if (!model) return [];
    return [...model.modifiers.values()].map(modifier => ({ modifier, options:
      [...modifier.contexts].filter(([, sources]) => sources.length).map(([name]) => ({
        name, value: JSON.stringify([modifier.name, name]),
      })),
    })).filter(({ options }) => options.length);
  }, [model]);
  const scopeKey = editingSet ?? defaultEditingSet ?? '';
  const editChoice = useMemo(() => editChoices.flatMap(({ modifier, options }) => options.map(option => ({ modifier, ...option })))
    .find(option => option.value === scopeKey && !model?.sets.has(scopeKey)), [editChoices, model, scopeKey]);
  const setName = model?.sets.has(scopeKey) ? scopeKey : undefined;
  const editingLabel = setName ?? editChoice?.name;
  const editModel = useMemo(() => model ? resolverLayer(model,
    setName !== undefined ? { set: setName } : editChoice ? { option: { modifier: editChoice.modifier.name, context: editChoice.name } } : {}) : undefined,
    [model, setName, editChoice]);
  const setResolution = useVariantResolution(editModel, defaultVariantInputs, largeWorkspace);
  const current = editModel ? setResolution.value : resolution;
  const data = workspace;
  const openingLinked = loadingLinked && startupReady;
  const projectLabel = loadingLinked ? openingLinked ? 'Opening workspace…' : 'TokenFoundry' : data.name;
  const currentData = useRef(data);
  useLayoutEffect(() => { currentData.current = data; }, [data]);
  const editingGeneration = useRef(0);
  const filesByPath = useMemo(() => new Map(data.files.map(file => [file.path, file])), [data.files]);
  const comparisonVariant = useVariantResolution(comparing ? model : undefined, secondary, largeWorkspace);
  const alternative = comparisonVariant.value;
  const resolvingVariant = activeVariant.pending || comparisonVariant.pending || setResolution.pending;
  const graph = current?.graph ?? data.graph;
  const preview = resolution && !resolution.errors.length ? resolution : undefined;
  const activeValueGraph = editModel ? preview?.graph : undefined;
  const previewLabel = preview ? variantLabel(preview) : undefined;
  const resolvedHeading = previewLabel && model?.modifiers.size ? 'Resolved in ' + previewLabel :
    editModel ? 'Resolved in this set' : 'Resolved value';
  const displayedGroup = nearestGroup(graph, group);
  const variantScope: ResolverEditScope | undefined = model && resolution ? { file: model.file, contexts: [
    { label: variantLabel(resolution), inputs: primary },
    ...(alternative && [...alternative.contexts].some(([name, value]) => resolution.contexts.get(name) !== value)
      ? [{ label: variantLabel(alternative), inputs: secondary }] : []),
  ] } : undefined;
  const diagnosticBase = model ? preview?.graph ?? data.graph : graph;
  const diagnosticGraph = useMemo(() => diagnosticBase === data.graph ? data.graph : {
    ...diagnosticBase,
    documentDiagnostics: [...new Map([...diagnosticBase.documentDiagnostics, ...data.graph.documentDiagnostics]
      .map(issue => [diagnosticKey(issue), issue])).values()],
  }, [diagnosticBase, data.graph]);
  const diagnosticsCount = useMemo(() => {
    let count = diagnosticGraph.documentDiagnostics.length;
    for (const [path, issue] of diagnosticGraph.issues) count += referenceProblems(diagnosticGraph, path, issue).length;
    for (const issues of diagnosticGraph.validation.values()) count += issues.length;
    return count;
  }, [diagnosticGraph]);
  const inspected = graph.tokens.get(selected);
  const readingDefinition = !!selected && (inspectorOpen || !!draft && !draft.create);
  const origins = current && readingDefinition ? winningOrigins(current, selected) : [];
  const winner = origins.at(-1);
  const previewOrigin = preview && readingDefinition ? winningOrigins(preview, selected).at(-1) : undefined;
  const needsDefinitionContext = !!(editModel && preview && readingDefinition &&
    (winner?.file !== previewOrigin?.file || winner?.parts.length !== previewOrigin?.parts.length ||
      winner?.parts.some((part, index) => part !== previewOrigin?.parts[index]) ||
      editChoice && preview.contexts.get(editChoice.modifier.name) !== editChoice.name));
  const definitionModel = useMemo(() => model && editModel
    ? { ...model, order: [...model.order.filter(entry => !editChoice || entry.name !== editChoice.modifier.name), ...editModel.order] }
    : undefined, [editChoice, editModel, model]);
  const definitionInputs = useMemo(() => editChoice ? { ...primary, [editChoice.modifier.name]: editChoice.name } : primary,
    [editChoice, primary]);
  const definitionResolution = useVariantResolution(needsDefinitionContext ? definitionModel : undefined, definitionInputs, largeWorkspace);
  const definitionContext = !needsDefinitionContext ? preview : definitionResolution.pending ? undefined : definitionResolution.value;
  const referenceGraph = editModel ? definitionContext?.graph : graph;
  const sharedOrigin = origins.findLast(origin => !origin.modifier);
  const groupOrigins = useMemo(() => {
    const originsForGroup = new Map<string, ResolverOrigin>();
    for (const origin of current?.origins.get(displayedGroup) ?? []) {
      if (!origin.modifier || editChoice) originsForGroup.set(JSON.stringify([origin.file, origin.parts]), origin);
    }
    return originsForGroup;
  }, [current, displayedGroup, editChoice]);
  const sourceChoices = useMemo(() => new Map([...groupOrigins].map(([key, origin]) => [key, labelOrigin(origin)])), [groupOrigins]);
  const overrideTargets = inspectorOpen && !editModel && current && model && inspected?.type ? [...model.modifiers.values()].flatMap(modifier => {
    const option = current.contexts.get(modifier.name);
    const site = option === undefined ? undefined : modifier.contextSites.get(option);
    const tree = site ? filesByPath.get(site.file)?.tree : undefined;
    const list = site && resolverValueAt(tree, site.parts);
    return site && option !== undefined && Array.isArray(list) && (winner?.modifier !== modifier.name || winner.context !== option) ?
      [{ file: site.file, parts: [...site.parts, String(list.length)], modifier: modifier.name, context: option }] : [];
  }) : [];
  const definitionEdit = useMemo(() => variantEdit?.path === selected ? variantEdit :
    editModel && winner && !inspected?.inheritedFrom ? { path: selected, origin: winner, insert: undefined } : undefined,
  [editModel, inspected?.inheritedFrom, selected, variantEdit, winner]);
  const variantOriginal = definitionEdit && (definitionEdit.insert ? current?.graph.resolved.get(definitionEdit.path) :
    resolverValueAt(filesByPath.get(definitionEdit.origin.file)?.tree, definitionEdit.origin.parts));
  const authoredVariant = isJsonObject(variantOriginal) ? variantOriginal : undefined;
  const variantValue = definitionEdit?.insert ? variantOriginal :
    authoredVariant && (Object.hasOwn(authoredVariant, '$value') ? authoredVariant['$value'] : { $ref: authoredVariant['$ref'] });
  const declaredType = typeof authoredVariant?.['$type'] === 'string' ? authoredVariant['$type'] : undefined;
  const variantType = definitionEdit?.insert ? inspected?.type : declaredType ?? inspected?.type;
  const definitionDescription = typeof authoredVariant?.['$description'] === 'string' ? authoredVariant['$description'] : '';
  const inspectorDraft = draft && !draft.create && draft.mode === 'inspector' ? draft : null;
  const inspectorInitial: Draft | null = inspected && inspectorOpen ? {
    create: false, mode: 'inspector', column: 'value', path: selected, name: leafName(selected),
    type: inspected.node.$type, original: inspected.value, value: displayInput(inspected.type, inspected.value),
    originalDescription: inspected.node.$description ?? '', description: inspected.node.$description ?? '',
  } : null;
  const folder = requireValue(graph.groups.get(displayedGroup), 'current group');
  const search = query.trim().toLowerCase();
  const unresolvedPaths = diagnosticBase.issues;
  const unresolvedCount = useMemo(() => countTokenIssues(graph, unresolvedPaths, folder.start, folder.end),
    [graph, unresolvedPaths, folder]);
  const showOnlyUnresolved = onlyUnresolved && unresolvedCount > 0;
  const filtered = useMemo(() => search || showOnlyUnresolved
    ? queryTokenRows(graph, folder.start, folder.end, search, showOnlyUnresolved ? unresolvedPaths : undefined)
    : undefined, [graph, folder, search, showOnlyUnresolved, unresolvedPaths]);
  const rowCount = filtered?.length ?? folder.end - folder.start;
  const pages = Math.max(1, Math.ceil(rowCount / pageSize));
  const shownPage = Math.min(page, pages - 1);
  const rows = useMemo(() => {
    const offset = shownPage * pageSize;
    return filtered ? filtered.slice(offset, offset + pageSize) :
      graph.rows.slice(folder.start + offset, Math.min(folder.start + offset + pageSize, folder.end));
  }, [filtered, folder, graph, shownPage]);
  const gridData = useMemo(() => new RenderData<GridData>({
    rows, graph, activeValueGraph, resolution: preview, definition: editModel ? current : undefined,
  }), [rows, graph, activeValueGraph, preview, editModel, current]);
  const workspaceData = useRenderData(data);
  const reviewData = useRenderData(review);
  const finalReviewData = useRenderData(finalReview);
  const modelData = useMemo(() => model ? new RenderData(model) : undefined, [model]);
  const resolutionData = useMemo(() => resolution ? new RenderData(resolution) : undefined, [resolution]);
  const alternativeData = useMemo(() => alternative ? new RenderData(alternative) : undefined, [alternative]);
  const referenceData = useRenderData(referenceGraph ?? graph);
  const selectionCount = checked.size.toLocaleString('en');
  const selectedTokenLabel = selectionCount + (checked.size === 1 ? ' token' : ' tokens');
  const hiddenChecked = checked.size - rows.filter(([path]) => checked.has(path)).length;
  const fileChanges = useMemo(() => workspaceChanges(data), [data]);
  const hasChanges = fileChanges.length > 0;
  const destinationFiles = useMemo(() => destinationSources(data.files), [data.files]);
  const folderDirty = useMemo(() => !sameSources(destinationFiles, folderLocation?.baseline ?? []), [destinationFiles, folderLocation?.baseline]);
  const sourceDirty = !!sourceLocation && sourceDraft?.file === sourceLocation.file && sourceDraft.text !== data.files.find(file => file.path === sourceLocation.file)?.text;
  useLayoutEffect(() => { editingGeneration.current++; }, [data, draft, bulkEdit, variantDirty, sourceDirty, review, finalReview, repositoryReview, sharedConflictOpen]);
  const sharedInput = useMemo<WorkspaceInput>(() => {
    const repository = saveTarget?.kind === 'pull-request' ? saveTarget.connection.snapshot : offlineGit;
    return { name: data.name, files: snapshot(data).map(({ path, text }) => ({ path, text })),
      baseline: (repository ? data.baseline : sharedRecovery.value?.checkpoint?.files ?? data.baseline).map(({ path, text }) => ({ path, text })),
      ...(repository ? { repository: { repository: repository.repository, root: repository.root, revision: repository.revision,
        ...(repository.branch ? { branch: repository.branch } : {}), ...(repository.pullRequest ? { pullRequest: repository.pullRequest } : {}) } } : {}) };
  }, [data, offlineGit, saveTarget, sharedRecovery]);
  function replaceShared(remote: WorkspaceView) {
    const baseline = saveTarget?.kind === 'folder' && !remote.repository ? data.baseline : remote.baseline.files;
    const next = portableWorkspace({ ...openWorkspace(remote.name, remote.draft.files), baseline }, remote.repository?.root);
    setData(next); setDirty(workspaceChanges(next).length > 0);
    if (remote.repository && Connector) setSaveTarget({ kind: 'pull-request', connection: snapshotConnection({ ...remote.repository, files: remote.baseline.files }) });
  }
  const shared = useSharedWorkspace({ client: workspaceId, snapshot: sharedInput, recovery: sharedRecovery.value,
    enabled: projectOpened && (!!sharedRecovery.value || sharedWanted.has(workspaceId) || saveTarget?.kind === 'pull-request'),
    canApplyRemote: !busy && !addingSources && !fileReview && !sourceMoveReview && !folderReview && !destinationReview && !draft && !preparedIncoming && !bulkEdit && !relocate && !paste && !sourceFileAction && !variantDirty && !sourceDirty && !review && !finalReview && !repositoryReview && !sharedConflictOpen && !sharedChoices.length,
    replace: replaceShared, remember: rememberShared });
  const ensureShared = useCallback(async () => {
    if (shared.view) return shared.view;
    const created = await createSharedWorkspace(workspaceId, sharedInput);
    setSharedWanted(wanted => new Set(wanted).add(workspaceId));
    shared.adopt(created);
    return created;
  }, [shared, sharedInput, workspaceId]);
  function restoreShared(remote: WorkspaceView, _openedAt = navigation.current.version, historyMode: 'push' | 'replace' | 'none' = 'push') {
    confirmReplace(() => {
      const destination = window.location.hash.includes('pair=') ? 'figma' : navigation.current.view;
      const client = 'cloud-' + remote.id;
      const next = portableWorkspace({ ...openWorkspace(remote.name, remote.draft.files), baseline: remote.baseline.files }, remote.repository?.root);
      activate(next, remote.repository && Connector ? { kind: 'pull-request', connection: snapshotConnection({ ...remote.repository, files: remote.baseline.files }) } : null, undefined, client,
        { view: destination, sharedId: remote.id, historyMode });
      setDirty(workspaceChanges(next).length > 0);
      setSharedRecovery({ client, value: { id: remote.id, origin: window.location.origin, accepted: remote.draft, checkpoint: remote.baseline, ...(remote.repository ? { repository: remote.repository } : {}) } });
    }, () => workspaceLocation(shared.current().view?.id ?? sharedRecovery.value?.id));
  }
  async function resumeShared(id: string, historyMode: 'push' | 'replace' | 'none' = 'push') {
    initialNavigationHandled.current = true;
    const request = ++workspaceOpen.current; const openedAt = navigation.current.version;
    if (await recoveryHandle.current?.openShared(id)) return;
    const remote = await loadSharedWorkspace(id);
    if (request === workspaceOpen.current) restoreShared(remote, openedAt, historyMode);
  }
  function openRepository(connection: WorkspaceConnection) {
    void (async () => {
      if (projectOpened && !await recoveryHandle.current?.flush()) return;
      const destination = connection.snapshot;
      const existing = destination && (await listRecovery()).find(record => {
        const pinned = record.github ?? record.shared?.repository;
        return pinned?.repository === destination.repository && pinned.root === destination.root;
      });
      if (existing) recoveryHandle.current?.open(existing, true);
      else activate(connection.workspace, { kind: 'pull-request', connection });
    })().catch((failure: unknown) => setError(errorMessage(failure)));
  }
  const openLinkedWorkspace = useEffectEvent((remote: WorkspaceView, openedAt: number) => restoreShared(remote, openedAt, 'replace'));
  useEffect(() => {
    if (!initialWorkspace || !startupReady || initialNavigationHandled.current) return undefined;
    let active = true;
    void loadSharedWorkspace(initialWorkspace).then(remote => { if (active && !initialNavigationHandled.current) openLinkedWorkspace(remote, 0); return undefined; }).catch((cause: unknown) => {
      if (active && !initialNavigationHandled.current) { initialNavigationHandled.current = true; setLoadingLinked(false); setError(errorMessage(cause)); }
    });
    return () => { active = false; };
  }, [initialWorkspace, startupReady]);
  const recoveryEditor = useMemo<RecoveryWork['editor']>(() => incomingDrafts.length || sharedConflictOpen || sharedChoices.length || bulkEdit || draft || preparedIncoming || variantDirty && variantDraft && definitionEdit || sourceDirty && sourceLocation && sourceDraft ? {
    group, selected, column: activeColumn, inspector: inspectorOpen, resolverFile, primary: { ...primary }, secondary: { ...secondary }, comparing,
    ...(editingSet ? { editingSet } : {}), ...(draft ? { draft } : {}), ...(preparedIncoming ? { stagedFigmaDraft: preparedIncoming } : {}),
    ...(variantDirty && variantDraft && definitionEdit ? { variant: { draft: variantDraft, target: { path: definitionEdit.path, origin: definitionEdit.origin, ...(definitionEdit.insert ? { insert: true as const } : {}) } } } : {}),
    ...(sourceDirty && sourceLocation && sourceDraft ? { source: { location: sourceLocation, text: sourceDraft.text } } : {}),
    ...(bulkEdit ? { bulk: { ...bulkEdit, form: bulkDraft } } : {}),
    ...(sharedConflictOpen || sharedChoices.length ? { workspaceReview: { open: sharedConflictOpen, choices: sharedChoices } } : {}),
    ...(incomingDrafts.length ? { figmaReviews: { open: incomingReview, entries: incomingDrafts } } : {}),
  } : undefined, [activeColumn, bulkDraft, bulkEdit, comparing, definitionEdit, draft, editingSet, group, incomingDrafts, incomingReview, inspectorOpen, preparedIncoming, primary, resolverFile, secondary, selected, sharedChoices, sharedConflictOpen, sourceDirty, sourceDraft, sourceLocation, variantDirty, variantDraft]);
  const recoveryWork = useMemo<RecoveryWork>(() => ({ name: data.name, files: snapshot(data).map(({ path, text }) => ({ path, text })),
    ...(copyGroup ? { copyGroup } : {}),
    baseline: data.baseline.map(({ path, text }) => ({ path, text })),
    ...(shared.view?.documents.length ? { figmaDocuments: shared.view.documents.length } : {}), folder: !!folderTarget || recoveredFolder,
    ...(folderLocation ? { folderLocation } : {}),
    ...(saveTarget?.kind === 'pull-request' && saveTarget.connection.snapshot ? { github: saveTarget.connection.snapshot } : offlineGit ? { github: offlineGit } : {}),
    ...(recoveryEditor ? { editor: recoveryEditor } : {}),
    ...(repositoryReview?.connection.snapshot ? { repositoryReview: { snapshot: repositoryReview.connection.snapshot, choices: repositoryReview.choices, ...(repositoryReview.renames ? { renames: repositoryReview.renames } : {}) } } : {}),
    ...(sharedRecovery.value ? { shared: sharedRecovery.value } : {}),
  }), [copyGroup, data, offlineGit, recoveredFolder, recoveryEditor, repositoryReview, saveTarget, sharedRecovery, folderLocation, folderTarget, shared.view?.documents.length]);

  function activate(
    next: Workspace,
    target: SaveTarget | null = null,
    initialBranch?: string,
    recoveryId?: string,
    routing?: { view?: WorkspaceDestination; sharedId?: string | null; historyMode?: 'push' | 'replace' | 'none' },
  ) {
    next = portableWorkspace(next, target?.kind === 'pull-request' ? target.connection.root : undefined);
    setProjectOpened(true);
    const nextId = recoveryId ?? randomUuid();
    const nextView = routing?.view ?? (window.location.hash.includes('pair=') ? 'figma' : 'tokens');
    const sharedId = routing?.sharedId === undefined ? null : routing.sharedId;
    const historyMode = routing?.historyMode ?? 'push';
    initialNavigationHandled.current = true; workspaceOpen.current++;
    setLoadingLinked(false);
    setWorkspaceId(nextId);
    repositoryRead.current = undefined;
    setRepositoryUpdate(undefined);
    setRepositoryOperation(undefined);
    setFileReview(undefined); setAddingSources(undefined);
    setCopyGroup(undefined);
    setSharedWanted(new Set());
    setSharedRecovery(previous => previous.client === nextId ? previous : { client: nextId });
    setRecoveredFolder(false);
    setOfflineGit(undefined);
    setSourceLocation(null); setSourceDraft(undefined); setVariantDraft(undefined);
    setBulkEdit(null); setBulkDraft(newBulkDraft());
    setSharedChoices([]); setSharedConflictOpen(false);
    setIncomingDrafts([]); setIncomingReview('');
    setPreparedIncoming(undefined);
    setView(nextView, 'none');
    if (historyMode !== 'none') navigateLocation(nextView, sharedId, historyMode, nextId);
    setData(next);
    setInitiallyExpanded(initialBranch);
    setResolverFile('');
    setPrimary({});
    setSecondary({});
    setEditingSet(undefined);
    setComparing(false);
    setVariantEdit(undefined);
    setVariantDirty(false);
    setHistory(emptyHistory);
    setGroup('');
    setDirty(workspaceChanges(next).length > 0);
    setReview(null);
    setFinalReview(null);
    setRepositoryReview(undefined);
    setSaveTarget(target);
    setFolderTarget(target?.kind === 'folder' ? target : null);
    setFolderLocation(target?.kind === 'folder' ? target.location : undefined);
    setReviewDestination('primary'); setDestinationReview(undefined);
    rememberedLocations.current = {}; setRestoreLocations(undefined);
    setFolderState(target?.kind === 'folder' ? 'verified' : 'pending');
    setFolderReview(undefined);
    setSourceMoveReview(undefined);
    setRevisionReview('current');
    setSubmittedUrl(target?.kind === 'pull-request' ? target.connection.pullRequest ?? '' : '');
    clearSelection();
    setStatus('');
    setError('');
  }

  async function pickFolder() {
    if (!window.showDirectoryPicker) return;
    setError('');
    let directory: FileSystemDirectoryHandle;
    try {
      directory = await window.showDirectoryPicker({ id: 'token-workspace', mode: 'read' });
    } catch (failure) {
      if (!(failure instanceof DOMException && failure.name === 'AbortError')) setError(errorMessage(failure));
      return;
    }
    setBusy(true);
    try {
      const existing = await Promise.all((await listRecovery()).filter(record => record.folderLocation).map(async record => {
        const remembered = await savedDestinations(record.id);
        return { record, same: !!remembered.folder && await directory.isSameEntry(remembered.folder) };
      }));
      const match = existing.find(candidate => candidate.same);
      if (match) { recoveryHandle.current?.open(match.record); return; }
      const raw = await openLocalFolder(directory, { journal: persistFolderLocation });
      const location: FolderRecovery = { name: directory.name, baseline: [...raw.workspace.baseline], excluded: [...raw.excluded] };
      const localId = randomUuid();
      activate(raw.workspace, folderConnection(raw, location), undefined, localId);
      await rememberDestination(localId, 'folder', directory).catch(() => setStatus("Folder opened. This browser couldn't remember the destination."));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function persistFolderLocation(location: FolderRecovery) {
    flushSync(() => setFolderLocation(location));
    if (!await recoveryHandle.current?.flush()) throw new Error("Couldn't store save recovery state. Your source files were not changed further.");
  }

  function folderConnection(raw: Awaited<ReturnType<typeof openLocalFolder>>, location: FolderRecovery): Extract<SaveTarget, { kind: 'folder' }> {
    const local = (work: Workspace) => {
      const baseline = folderLocationRef.current?.baseline ?? location.baseline;
      const scoped = destinationSources(work.files);
      return sameSources(scoped, work.files) ? { ...work, baseline } : { ...openWorkspace(work.name, scoped), baseline };
    };
    return { kind: 'folder', handle: raw.handle, location,
      save: work => raw.save(local(work)),
      refresh: async (work, choices, renames) => {
        const refreshed = await raw.refresh(local(work), choices, renames ?? folderLocationRef.current?.renames);
        const root = projectRoot(work.files).replace(/\/$/u, '');
        if (!root) return { ...refreshed, baseline: destinationSources(refreshed.baseline, root), folderExcluded: [...raw.excluded] };
        return { ...openWorkspace(refreshed.name, destinationSources(refreshed.files, root)), baseline: destinationSources(refreshed.baseline, root), folderExcluded: [...raw.excluded] };
      },
    };
  }

  function attachPrepared(target: SaveTarget, observed: Snapshot, root: string, choices: readonly RepositoryChoice[] = []) {
    if (data !== currentData.current) { setError('The project changed while choosing a destination. Review the destination again.'); return; }
    try {
      const next = attachDestination(data, observed, root, choices);
      setDestinationReview(undefined);
      if (!sameSources(destinationSources(data.files), destinationSources(next.files))) setHistory(previous => ({ past: [...previous.past.slice(-49), snapshot(data)], future: [] }));
      if (target.kind === 'folder') {
        setFolderTarget(target); setFolderLocation(target.location); setRecoveredFolder(false); setFolderState('verified');
        const attached = saveTarget?.kind === 'pull-request' ? { ...openWorkspace(next.name, destinationSources(next.files, projectRoot(data.files).replace(/\/$/u, ''))), baseline: data.baseline } : next;
        if (saveTarget?.kind !== 'pull-request') setSaveTarget(target);
        setData(attached); setDirty(workspaceChanges(attached).length > 0);
        void rememberDestination(workspaceId, 'folder', target.handle).catch(() => setStatus("This browser couldn't remember the folder."));
        setReviewDestination('folder');
        void runWorkspaceReview({ kind: 'save', workspace: next }).then(setFinalReview).catch((failure: unknown) => setError(errorMessage(failure)));
      } else {
        const connection = target.connection.snapshot ? snapshotConnection({ ...target.connection.snapshot, destinationPaths: next.files.map(file => file.path) }) : target.connection;
        setSaveTarget({ kind: 'pull-request', connection }); setData(next); setDirty(workspaceChanges(next).length > 0); setOfflineGit(undefined); setSubmittedUrl('');
        setReviewDestination('primary');
        void runWorkspaceReview({ kind: 'save', workspace: next }).then(setFinalReview).catch((failure: unknown) => setError(errorMessage(failure)));
      }
    } catch (failure) {
      if (failure instanceof RepositoryConflicts) setDestinationReview({ target, observed, root, conflicts: failure.conflicts, choices: destinationReview?.choices ?? [] });
      else setError(errorMessage(failure));
    }
  }

  async function chooseFolderDestination(reconnect = false, remembered?: FileSystemDirectoryHandle) {
    if (!window.showDirectoryPicker || busy) return;
    setError('');
    let directory: FileSystemDirectoryHandle;
    try {
      directory = remembered ?? await window.showDirectoryPicker({ id: 'token-workspace', mode: 'read' });
    } catch (failure) {
      if (!(failure instanceof DOMException && failure.name === 'AbortError')) setError(errorMessage(failure));
      return;
    }
    setBusy(true);
    try {
      if (remembered && await handleAccess(directory, true) !== 'granted') { setRecoveredFolder(true); setStatus('Folder access is needed.'); return; }
      const recovery = reconnect ? folderLocation : undefined;
      const raw = await openLocalFolder(directory, { destination: true, paths: destinationFiles.map(file => file.path),
        ...(recovery ? { recovery } : {}), journal: persistFolderLocation });
      const desired = new Set(destinationFiles.map(file => file.path));
      const location: FolderRecovery = recovery ?? { name: directory.name, baseline: raw.observed.filter(file => desired.has(file.path)),
        excluded: [...raw.excluded] };
      const target = folderConnection(raw, location);
      if (reconnect) {
        flushSync(() => { setFolderTarget(target); setFolderLocation(location); if (saveTarget?.kind !== 'pull-request') setSaveTarget(target); });
        const restored = { ...openWorkspace(data.name, data.files), baseline: destinationSources(location.baseline, projectRoot(data.files).replace(/\/$/u, '')) };
        const next = await target.refresh(restored);
        setFolderTarget(target); setFolderLocation({ ...location, baseline: destinationSources(next.baseline), excluded: next.folderExcluded }); setRecoveredFolder(false); setFolderState('verified');
        if (saveTarget?.kind !== 'pull-request') setSaveTarget(target);
        setData({ ...next, baseline: saveTarget?.kind === 'pull-request' ? data.baseline : next.baseline });
        setDirty(workspaceChanges({ ...next, baseline: saveTarget?.kind === 'pull-request' ? data.baseline : next.baseline }).length > 0);
        if (workspaceChanges(next).length) { setReviewDestination('folder'); setFinalReview(await runWorkspaceReview({ kind: 'save', workspace: next })); }
        await rememberDestination(workspaceId, 'folder', directory).catch(() => setStatus("This browser couldn't remember the folder."));
      } else attachPrepared(target, raw.observed, '');
    } catch (failure) {
      if (failure instanceof SourceRenames) { setSourceMoveReview({ kind: 'folder', questions: failure.renames, choices: folderLocation?.renames ?? [] }); setFolderState('pending'); }
      else if (failure instanceof RepositoryConflicts) { setFolderReview({ conflicts: failure.conflicts, choices: folderLocation?.choices ?? [] }); setFolderState('pending'); }
      else if (!(failure instanceof DOMException && failure.name === 'AbortError')) setError(errorMessage(failure));
    } finally { setBusy(false); }
  }

  function loadFolder() {
    if (!window.showDirectoryPicker) {
      folderInput.current?.setAttribute('webkitdirectory', '');
      folderInput.current?.click();
      return;
    }
    confirmReplace(() => { void pickFolder(); });
  }

  async function removeFolder() {
    setBusy(true); setError('');
    try {
      await disconnectFolder(workspaceId);
      flushSync(() => {
        setFolderTarget(null); setFolderLocation(undefined); setRecoveredFolder(false); setRestoreLocations(undefined);
        rememberedLocations.current = {};
        setFolderReview(undefined); setFolderState('pending'); setReviewDestination('primary');
        setSourceMoveReview(previous => previous?.kind === 'folder' ? undefined : previous);
        setSaveTarget(previous => previous?.kind === 'folder' ? null : previous);
      });
      if (!await recoveryHandle.current?.flush()) throw new Error('Folder disconnected. Keep this project open: the browser could not save the connection change.');
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  async function openSelectedFiles(files: File[], isFolder: boolean) {
    setBusy(true);
    setError('');
    try {
      await nextFrame();
      if (!isFolder && files.length === 1 && files[0]?.name.endsWith('.json')) {
        const text = await files[0].text();
        let value: unknown;
        try { value = JSON.parse(text.replace(/^\uFEFF/u, '')); } catch { /* Token parsing reports malformed source text. */ }
        if (isRecord(value) && value['format'] === 'token-foundry/recovery') {
          const record = readRecoveryExport(text);
          recoveryHandle.current?.open({ ...record, id: randomUuid(), revision: 0, updated: Date.now() });
          return;
        }
      }
      activate(await openFiles(files, isFolder));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  function load(files: File[], isFolder: boolean) {
    if (!files.length) return;
    confirmReplace(() => { void openSelectedFiles(files, isFolder); });
  }

  async function addFiles(files: File[]) {
    if (!files.length || busy) return;
    setBusy(true); setError('');
    try {
      const incoming = await openFiles(files, false);
      const prefix = projectRoot(data.files);
      const sourceRoot = projectRoot(incoming.files);
      setAddingSources(openWorkspace(incoming.name, incoming.files.filter(file => !isProjectFile(file.path))
        .map(file => ({ path: prefix + file.path.slice(sourceRoot.length), text: file.text }))));
    }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  async function loadChangeFile(file: File) {
    if (draft || review || busy) return;
    setBusy(true);
    setError('');
    let text = '';
    const format = /\.patch$/iu.test(file.name) ? 'patch' : 'json';
    try {
      text = await file.text();
      setReview(reviewChangeFile(data, text, format));
      setImportChanges(false);
    } catch (failure) {
      if (failure instanceof RepositoryConflicts) {
        setImportChanges(false); setFileReview({ kind: 'changes', text, format, conflicts: failure.conflicts, drafts: [] });
      } else if (failure instanceof NoChanges) { setImportChanges(false); setStatus(failure.message); }
      else setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  const restoreFolderDestination = useEffectEvent((handle: FileSystemDirectoryHandle) => chooseFolderDestination(true, handle));
  const restoreDestinations = useEffectEvent(async (handles: Awaited<ReturnType<typeof savedDestinations>>, active: () => boolean) => {
    try {
      if (!active()) return;
      rememberedLocations.current = handles;
      if (handles.folder && recoveredFolder && await handleAccess(handles.folder) === 'granted') {
        await restoreFolderDestination(handles.folder); await nextFrame();
      }
      if (!active()) return;
    } catch (failure) { if (active()) setStatus('Reconnect the saved destination. ' + errorMessage(failure)); }
  });
  useEffect(() => {
    if (!restoreLocations) return undefined;
    let active = true;
    void savedDestinations(restoreLocations).then(handles => restoreDestinations(handles, () => active)).catch(() => undefined);
    return () => { active = false; };
  }, [restoreLocations]);

  function saveCurrentProject() {
    if (busy) return;
    if (folderTarget) {
      setReviewDestination('folder');
      const work = { ...data, baseline: destinationSources(folderLocation?.baseline ?? [], projectRoot(data.files).replace(/\/$/u, '')) };
      void runWorkspaceReview({ kind: 'save', workspace: work }).then(setFinalReview).catch((failure: unknown) => setError(errorMessage(failure)));
      return;
    }
    if (recoveredFolder) { void chooseFolderDestination(true, rememberedLocations.current.folder); return; }
    if (saveTarget?.kind === 'pull-request') { void reviewForSave(); return; }
    setView('workspace');
    if (shared.view) void shared.sync();
  }

  async function reviewLinkedProposal() {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      setReview(reviewChangeFile(data, linkedProposal, 'json'));
      setLinkedProposal('');
    } catch (failure) {
      if (failure instanceof RepositoryConflicts) {
        setFileReview({ kind: 'changes', text: linkedProposal, format: 'json', conflicts: failure.conflicts, drafts: [] }); setLinkedProposal('');
      } else if (failure instanceof NoChanges) { setLinkedProposal(''); setStatus(failure.message); }
      else setError(errorMessage(failure));
    }
    finally { setBusy(false); }
  }

  useLayoutEffect(() => {
    if (!focusRequest) return undefined;
    // Wait for the next grid layout before restoring focus after an edit or jump.
    const frame = requestAnimationFrame(() => {
      const control = grid.current?.querySelector<HTMLButtonElement>(
        '[data-token-row="' + CSS.escape(focusRequest.path) + '"] [data-edit-column="' + focusRequest.column + '"]',
      );
      const cell = control?.closest<HTMLElement>('td, th');
      cell?.focus({ preventScroll: true });
      control?.focus({ preventScroll: true });
      cell?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusRequest]);

  const hasUnsavedWork = projectOpened && (dirty && !shared.draftSaved || !!draft || variantDirty || sourceDirty || !!review || !!finalReview || !!repositoryReview || sharedConflictOpen || !!sharedChoices.length || !!incomingDrafts.length || !!bulkEdit || !!relocate || !!paste);
  useEffect(() => {
    if (!hasUnsavedWork) return undefined;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasUnsavedWork]);

  const clearTokenSearch = useCallback(() => {
    if (tokenSearch.current) tokenSearch.current.value = '';
    setQuery('');
  }, []);

  const clearSelection = useCallback((preserveSearch = false) => {
    setFocusRequest(null);
    setDraft(null);
    setVariantEdit(undefined);
    setSelected('');
    setChecked(previous => previous.size ? new Set() : previous);
    setPage(0);
    if (!preserveSearch) clearTokenSearch();
    setOnlyUnresolved(false);
  }, [clearTokenSearch, setChecked, setSelected]);

  const resetScroll = useCallback(() => {
    grid.current?.querySelector('[data-slot="table-container"]')?.scrollTo(0, 0);
  }, []);

  function searchTokens(value: string) {
    // The input owns its text. Updating the results can wait until the browser can paint it.
    startTransition(() => {
      setQuery(value);
      setPage(0);
      select('');
    });
    resetScroll();
  }

  const selectGroup = useCallback((path: string) => {
    if (variantDirty) return;
    if (path === displayedGroup) { setMobileTree(false); return; }
    setGroup(path);
    setMobileTree(false);
    setError('');
    clearSelection();
    resetScroll();
  }, [variantDirty, displayedGroup, clearSelection, resetScroll]);

  function select(path: string, column?: GridColumn) {
    if (variantDirty && selected !== path) return;
    setSelected(path);
    if (column) setActiveColumn(column);
    if (variantEdit?.path !== path) setVariantEdit(undefined);
    setError('');
  }

  function clearCheckedSelection() {
    const stop = grid.current?.querySelector<HTMLElement>('[data-token-row][tabindex="0"], [data-token-row] [tabindex="0"]');
    stop?.focus({ preventScroll: true });
    setChecked(new Set());
  }

  function copyTokenPath(path: string) {
    if (!navigator.clipboard) return;
    void navigator.clipboard.writeText(path).then(() => setStatus('Token path copied.'), () => setError('Could not copy the token path.'));
  }

  function copyPaths(paths: readonly string[], event?: ClipboardEvent<HTMLElement>) {
    try {
      const entries = copyEntries(data, paths);
      const text = encodeClipboard(entries);
      const copy = { text, tabOnly: !event };
      clipboard.current = copy;
      if (event) {
        event.clipboardData.setData('text/plain', text);
        event.preventDefault();
      } else void navigator.clipboard?.writeText(text).then(() => Object.assign(copy, { tabOnly: false })).catch(() => undefined);
      setError('');
      setStatus(entries.length + (entries.length === 1 ? ' entry copied' : ' entries copied'));
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  function copySelection(event: ClipboardEvent<HTMLElement>, fromGroups = false) {
    if (current) return;
    if (busy || draft || window.getSelection()?.toString() || !(event.target instanceof HTMLElement) ||
      event.target.closest('input:not([type=checkbox]), textarea, select, [contenteditable]')) return;
    const focused = fromGroups ? event.target.closest<HTMLElement>('[data-group-path]')?.dataset['groupPath'] ?? group :
      event.target.closest<HTMLElement>('[data-token-row]')?.dataset['tokenRow'] ?? selected;
    const paths = !fromGroups && checked.size ? [...checked] : focused ? [focused] : [];
    if (paths.length) copyPaths(paths, event);
  }

  function openPaste(text: string, destination: string) {
    try {
      setPaste({ entries: decodeClipboard(text), group: destination });
      setError('');
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  async function pasteIntoGroup(destination: string) {
    const local = clipboard.current;
    let text = local.text;
    if (!local.tabOnly) {
      try { text = await navigator.clipboard?.readText() ?? text; }
      catch { /* The tab retains the copy when system clipboard access is unavailable. */ }
    }
    if (!text) { setError('Copy tokens or a group before pasting.'); return; }
    openPaste(text, destination);
  }

  function pasteSelection(event: ClipboardEvent<HTMLElement>) {
    if (current) return;
    if (busy || draft || event.target instanceof HTMLElement &&
      event.target.closest('input:not([type=checkbox]), textarea, select, [contenteditable]')) return;
    const text = event.clipboardData.getData('text/plain');
    if (!/"format"\s*:\s*"foundry\.tokens"/u.test(text)) return;
    event.preventDefault();
    openPaste(text, group);
  }

  const handleGridShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (!event.defaultPrevented && !event.isComposing && !event.altKey && (event.ctrlKey || event.metaKey) &&
      event.target instanceof HTMLElement && !event.target.closest('input, textarea, select, [contenteditable]')) {
      const key = event.key.toLowerCase();
      if (key === 'z' || key === 'y') {
        event.preventDefault();
        stepHistory(key === 'y' || event.shiftKey ? 'redo' : 'undo');
        return;
      }
    }
    if (event.key !== 'Escape' || event.defaultPrevented || draft || (!selected && !checked.size) ||
      !(event.target instanceof Element) || !event.target.closest('#token-grid')) return;
    event.preventDefault();
    setChecked(new Set());
    select('');
  });
  const saveShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (!projectOpened) return;
    if (event.defaultPrevented || event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') return;
    event.preventDefault();
    if (menuDisabled || draft || sourceDirty || variantDirty || review || finalReview || importChanges || folderReview || sourceMoveReview || destinationReview || replacePrompt) return;
    if (event.shiftKey) setView('workspace'); else saveCurrentProject();
  });
  const enterGridFromPage = useEffectEvent((event: KeyboardEvent) => {
    if (view !== 'tokens' || event.defaultPrevented || menuDisabled || event.altKey || event.ctrlKey ||
      event.metaKey || event.shiftKey || event.isComposing || document.querySelector('dialog:modal')) return;
    const tokenGrid = document.getElementById('token-grid');
    if (!tokenGrid) return;
    const target = event.target;
    // Leave the initial Tab to the skip links. An arrow from the page
    // itself starts keyboard navigation in the grid.
    const fromPage = target === document.body && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key);
    const fromControls = event.key === 'Escape' && target instanceof Element &&
      (target === document.body || rovingButtons.ref.current?.contains(target)) &&
      !target.closest('#token-grid, .workspace-inspector, [role="menu"], [role="listbox"], input, select, textarea, [contenteditable]');
    if (fromPage || fromControls) {
      event.preventDefault();
      if (!desktop && mobileTree) focusTokenArea('token-grid');
      else tokenGrid.focus();
    }
  });
  const retainGridFocusOnBlankClick = useEffectEvent((event: MouseEvent) => {
    const target = event.target;
    if (view !== 'tokens' || menuDisabled || !(target instanceof Element) ||
      target.closest('button, a, input, textarea, select, label, summary, [contenteditable], [role="separator"], [role="listbox"]') ||
      document.querySelector('dialog:modal') || window.getSelection()?.isCollapsed === false) return;
    const cell = workspacePane.current?.querySelector<HTMLElement>('#token-grid [data-token-row] [tabindex="0"]');
    cell?.focus({ preventScroll: true });
  });
  useEffect(() => {
    if (!projectOpened) return undefined;
    const pane = workspacePane.current;
    const footer = workspaceFooter.current;
    const onKeyDown = (event: KeyboardEvent) => handleGridShortcut(event);
    // Scope workspace shortcuts to the token pane alongside React Aria's grid shortcuts.
    const onPageKeyDown = (event: KeyboardEvent) => enterGridFromPage(event);
    const onSaveKeyDown = (event: KeyboardEvent) => saveShortcut(event);
    const onPaneClick = (event: MouseEvent) => retainGridFocusOnBlankClick(event);
    pane?.addEventListener('keydown', onKeyDown);
    pane?.addEventListener('click', onPaneClick);
    footer?.addEventListener('click', onPaneClick);
    window.addEventListener('keydown', onPageKeyDown);
    window.addEventListener('keydown', onSaveKeyDown, true);
    return () => {
      pane?.removeEventListener('keydown', onKeyDown);
      pane?.removeEventListener('click', onPaneClick);
      footer?.removeEventListener('click', onPaneClick);
      window.removeEventListener('keydown', onPageKeyDown);
      window.removeEventListener('keydown', onSaveKeyDown, true);
    };
  }, [projectOpened]);

  function jump(path: string) {
    const parent = parentPath(path);
    const targetGraph = graph.tokens.has(path) ? graph : preview?.graph;
    const target = targetGraph?.groups.get(parent);
    if (!targetGraph?.tokens.has(path) || !target) return;
    if (targetGraph !== graph) setEditingSet('');
    const start = target.start;
    setGroup(parent);
    groupsTree.current?.reveal(parent);
    clearTokenSearch();
    setOnlyUnresolved(false);
    setPage(Math.floor((tokenRowIndex(targetGraph, path) - start) / pageSize));
    setFocusRequest({ path, column: 'name' });
    select(path);
  }

  function edit(path: string, column: EditableColumn, link = false) {
    if (busy || draft || variantDirty) return;
    if (current && column === 'name' && canStructure(path)) {
      setRelocate({ paths: [path], operation: 'rename' });
      return;
    }
    if (current && (!editModel || column === 'name' || !winningOrigins(current, path).length || graph.tokens.get(path)?.inheritedFrom)) {
      openInspector(path);
      return;
    }
    const token = graph.tokens.get(path);
    if (!token) return;
    if (token.inheritedFrom && column === 'name') { openInspector(path); return; }
    select(path);
    const mode = column === 'value' && (link || referenceLabel(token.value)) ? 'link' :
      column === 'value' && token.value !== null && typeof token.value === 'object' &&
        inputFormat(token.type, token.value) === 'json' ? 'details' : 'inline';
    setDraft({ path, name: leafName(path), column, mode, type: column === 'type' || mode === 'link' ? token.node.$type : token.type, original: token.value,
      value: displayInput(token.type, token.value), originalDescription: token.node.$description ?? '',
      description: token.node.$description ?? '', create: false });
  }
  async function resolveWorkspaceChoices(choices: RepositoryChoice[]) {
    if (busy) return;
    const operation = workspaceOpen.current;
    setBusy(true);
    try {
      await shared.sync(choices);
      if (workspaceOpen.current !== operation) return;
      if (shared.current().phase === 'saved') { setSharedConflictOpen(false); setSharedChoices([]); }
    } finally { if (workspaceOpen.current === operation) setBusy(false); }
  }
  function earlierWorkspaceInput(choice: RepositoryChoiceDraft): (() => void) | undefined {
    const target = repositoryChoiceTarget(choice.id);
    if (current || choice.keep !== 'custom' || target?.kind !== 'value' || target.parts.at(-1) !== '$value') return undefined;
    const parent = target.parts.slice(0, -1).join('.');
    const path = [parent || '$root', parent ? parent + '.$root' : '$root'].find(candidate => {
      const token = graph.tokens.get(candidate); return token?.file === target.file && !token.inheritedFrom;
    });
    const token = path && graph.tokens.get(path); if (!path || !token) return undefined;
    const value = (token.type === 'dimension' || token.type === 'duration') && isJsonObject(token.value) && typeof token.value['value'] === 'number' && typeof token.value['unit'] === 'string' &&
      choice.text.trim() && Number.isFinite(Number(choice.text)) ? JSON.stringify({ ...token.value, value: Number(choice.text) }) : choice.text;
    return () => {
      setView('tokens'); setSharedConflictOpen(false);
      setSharedChoices(savedChoices => savedChoices.filter(saved => repositoryChoiceKey(saved.id) !== repositoryChoiceKey(choice.id)));
      jump(path); setFocusRequest(null); select(path, 'value');
      setDraft({ path, name: leafName(path), column: 'value', mode: 'details', type: token.type, original: token.value, value,
        originalDescription: token.node.$description ?? '', description: token.node.$description ?? '', create: false });
    };
  }

  function rememberIncoming(entry: IncomingReviewRecovery) {
    setIncomingDrafts(previous => [...previous.filter(saved => !sameIncomingReview(saved, entry)), ...(entry.drafts.length ? [entry] : [])]);
  }
  function forgetIncoming(entry: IncomingReviewRecovery) {
    setIncomingDrafts(previous => previous.filter(saved => !sameIncomingReview(saved, entry)));
  }
  function prepareIncomingInput(entry: IncomingReviewRecovery, input: ConflictDraft): (() => Promise<PreparedIncomingInput>) | undefined {
    const inputKind = conflictInputKind(input);
    const token = graph.tokens.get(input.path);
    if (current || !token || token.inheritedFrom || !inputKind) return undefined;
    return async () => {
      if (busy || draft || bulkEdit || variantDirty || sourceDirty || review || finalReview || repositoryReview || sharedConflictOpen) throw new Error('Finish the current edit before resuming this input.');
      if (entry.workspace !== shared.view?.id) throw new Error('Open the matching workspace before resuming this input.');
      const operation = workspaceOpen.current;
      const generation = editingGeneration.current;
      const source = await figmaBundle(data); const row = source.variables.find(item => item.path === input.path);
      if (!row?.editable || row.file !== token.file) throw new Error('The current source mapping cannot resume this input. Your original input is retained.');
      let value = input.text;
      if (inputKind === 'alias') value = '{' + input.text.trim() + '}';
      else if (input.review && input.review.beforeUnit !== row.unit) {
        // Retain the entered quantity when the source mapping changes units.
        // The ordinary editor validates it against the current definition.
        value = input.text + (input.review.beforeUnit && input.text.trim() && Number.isFinite(Number(input.text)) ? ' ' + input.review.beforeUnit : '');
      }
      else {
        try {
          const values = new Map(source.variables.map(item => [item.path, importedValue(item)])); values.set(input.path, parseVariableValue(row, input.text));
          const after = changedValues(source, values).changes.find(item => item.path === input.path)?.after ?? row.before;
          value = row.type === 'COLOR' ? JSON.stringify(after) : displayInput(token.type, after);
        } catch { /* Keep invalid text available in the ordinary source editor. */ }
      }
      const resumed: Draft = { path: input.path, name: leafName(input.path), column: 'value', mode: 'details', type: token.type, original: token.value,
        value, originalDescription: token.node.$description ?? '', description: token.node.$description ?? '', create: false };
      const release = () => setPreparedIncoming(previous => previous === resumed ? undefined : previous);
      // The staged form belongs to the rendered recovery state, so a later
      // autosave cannot replace the confirmed copy with an older work object.
      flushSync(() => { rememberIncoming(entry); setPreparedIncoming(resumed); });
      try {
        if (!await recoveryHandle.current?.flush()) throw new Error('The recovery copy could not be saved. Your input is retained in Changes.');
        if (workspaceOpen.current !== operation || editingGeneration.current !== generation) throw new Error('The editing context changed. Your input remains in its recovery copy.');
      } catch (failure) { release(); throw failure; }
      return { release, complete: () => {
        if (workspaceOpen.current !== operation || editingGeneration.current !== generation) throw new Error('The editing context changed. Your input remains in its recovery copy.');
        setIncomingDrafts(previous => previous.flatMap(saved => !sameIncomingReview(saved, entry) ? [saved] : saved.drafts.some(item => item.path !== input.path) ? [{ ...saved, drafts: saved.drafts.filter(item => item.path !== input.path) }] : []));
        setIncomingReview(''); setView('tokens'); jump(input.path); setFocusRequest(null); select(input.path, 'value'); setDraft(resumed);
        release();
      } };
    };
  }

  function create(groupOnly: boolean, name = '') {
    const destinations = [...(current ? sourceChoices.keys() : folder.files.keys())];
    if (!destinations.length) return;
    setError('');
    if (showOnlyUnresolved) {
      setOnlyUnresolved(false);
      setPage(0);
    }
    const type = folder.type ?? 'color';
    const value = !groupOnly && canEditType(type) ? JSON.stringify(defaultValue(type)) : '';
    setDraft({ create: true, groupOnly, path: displayedGroup, name, type: current ? type : folder.type ? '' : 'color', value, description: '',
      file: destinations.length === 1 ? destinations[0] ?? '' : '' });
  }

  function cancel(restore = true) {
    if (busy) return;
    setError('');
    if (restore && draft && !draft.create && draft.mode !== 'inspector') setFocusRequest({ path: draft.path, column: draft.column });
    setDraft(null);
  }

  function applyWorkspace(next: Workspace) {
    setHistory({ past: [...history.past.slice(-49), snapshot(data)], future: [] });
    setData(next);
    setDirty(true);
  }

  function stepHistory(direction: 'undo' | 'redo') {
    if (busy || draft || variantDirty || review || finalReview || relocate || paste || bulkEdit) return;
    const historySources = direction === 'undo' ? history.past.at(-1) : history.future.at(-1);
    if (!historySources) return;
    const restored = { ...openWorkspace(data.name, destinationSources(historySources, projectRoot(data.files).replace(/\/$/u, ''))), baseline: data.baseline };
    const previousSnapshot = snapshot(data);
    setHistory(direction === 'undo'
      ? { past: history.past.slice(0, -1), future: [...history.future, previousSnapshot] }
      : { past: [...history.past, previousSnapshot], future: history.future.slice(0, -1) });
    setData(restored);
    setDirty(workspaceChanges(restored).length > 0);
    selectGroup(current ? group : nearestGroup(restored.graph, group));
    setStatus('');
  }

  function finishChange(next: Workspace, path: string, applied: Draft, after?: CellPosition | null) {
    applyWorkspace(next);
    setStatus('');
    if (applied.groupOnly) selectGroup(path);
    else if (applied.create) {
      clearTokenSearch();
      const index = tokenRowIndex(next.graph, path);
      setPage(Math.floor((index - requireValue(next.graph.groups.get(group), 'current group').start) / pageSize));
      setSelected(path);
    }
    if (showOnlyUnresolved && !next.graph.issues.has(path)) {
      setPage(0);
      select('');
      resetScroll();
    } else {
      const nextPath = !applied.create && after && after.path !== applied.path ? after.path : path;
      if (!applied.groupOnly && after !== null && (applied.create || applied.mode !== 'inspector')) {
        setFocusRequest({ path: nextPath, column: after?.column ?? (applied.create ? 'name' : applied.column) });
      }
      if (!applied.create) {
        setSelected(nextPath);
        if (applied.path !== path) {
          setChecked((previous) => {
            const selection = new Set(previous);
            if (selection.delete(applied.path)) selection.add(path);
            return selection;
          });
          const index = tokenRowIndex(next.graph, nextPath);
          if (!search && index >= 0) setPage(Math.floor((index - requireValue(next.graph.groups.get(group), 'current group').start) / pageSize));
        }
      }
    }
    setDraft(null);
  }

  function closeReview() {
    afterReviewApplied.current = null;
    pendingRename.current = null;
    setReview(null);
    setError('');
  }

  function saveReview() {
    if (!review || review.validationErrors?.length) return;
    afterReviewApplied.current?.();
    afterReviewApplied.current = null;
    if (sourceLocation) setSourceLocation(null);
    if (metadataLocation) setMetadataLocation(null);
    if (draft && current) {
      applyWorkspace(review.next);
      if (draft.create) {
        if (draft.groupOnly) selectGroup(review.path);
        else setSelected(review.path);
      }
      setDraft(null);
    } else if (draft) {
      refocusAfterReview.current = true;
      finishChange(review.next, review.path, draft, pendingRename.current?.after);
    }
    else {
      applyWorkspace(review.next);
      if (review.pasteGroup !== undefined) {
        selectGroup(review.pasteGroup);
        groupsTree.current?.reveal(review.pasteGroup);
      } else if (review.path && !current) {
        if (review.next.graph.groups.has(review.path)) selectGroup(review.path);
        else if (graph.tokens.has(review.path) && review.next.graph.tokens.has(review.path)) {
          refocusAfterReview.current = true;
          setSelected(review.path);
          setFocusRequest({ path: review.path, column: 'name' });
        } else selectGroup(parentPath(review.path));
      }
      else if (bulkEdit?.action === 'rename' && review.structure) {
        const renamed = new Map(review.structure.paths.map(({ from, to }) => [from, to]));
        setChecked(new Set([...checked].map(path => renamed.get(path) ?? path)));
        setSelected(renamed.get(selected) ?? selected);
      }
      else if (!review.bulk && !current) {
        setChecked(new Set());
        setSelected('');
        setPage(0);
        if (!review.next.graph.groups.has(group)) setGroup(nearestGroup(review.next.graph, group));
      }
      setStatus('');
    }
    closeReview();
  }

  async function checkVariantEdit(payload: ResolverEdit, path: string, applied?: () => void) {
    if (!variantScope) return;
    setBusy(true);
    try {
      const next = await runWorkspaceReview({ kind: 'resolver-edit', workspace: data, ...payload, scope: variantScope });
      afterReviewApplied.current = applied ?? null;
      next.path = path;
      setReview(next);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally { setBusy(false); }
  }

  function commitVariant(change: Draft, target = definitionEdit, after?: CellPosition | null): boolean {
    if (!model || !current || !target || busy) return false;
    const { path, origin, insert } = target;
    const token = graph.tokens.get(path);
    const actual = resolverValueAt(filesByPath.get(origin.file)?.tree, origin.parts);
    const node: JsonObject = { ...(insert ? token?.authoredNode : isJsonObject(actual) ? actual : undefined) };
    const sourceType = typeof node['$type'] === 'string' ? node['$type'] : undefined;
    const editingValue = !change.create && change.column === 'value' && change.mode !== 'inspector' && change.mode !== 'link';
    const type = editModel ? (editingValue ? token?.type : change.type || graph.groups.get(parentPath(path))?.type || token?.referenceType) : variantType;
    try {
      const valueChanged = insert || change.value !== displayInput(sourceType ?? token?.type, change.original);
      const typeChanged = !!editModel && !editingValue &&
        (change.create || change.mode === 'inspector' || change.mode === 'link' || change.column === 'type') &&
        (change.type || undefined) !== sourceType;
      const description = change.description.trim() || undefined;
      const descriptionChanged = !!editModel && description !== (node['$description'] || undefined);
      if (!valueChanged && !typeChanged && !descriptionChanged) {
        if (draft) {
          cancel(after === undefined);
          if (after) { setSelected(after.path); setFocusRequest(after); }
        }
        return true;
      }
      if (insert || typeChanged) node['$type'] = insert ? type : change.type || undefined;
      if (descriptionChanged) node['$description'] = description;
      if (valueChanged || typeChanged) {
        const value = valueChanged ? readInput(change.value, type, change.original) : change.original;
        validateInputValue(type, value);
        if (valueChanged) {
          node['$value'] = authoredResolverValue(definitionContext ?? current, model.file, origin.file,
            requireValue(value, 'token value'), token?.authoredNode['$value'], node['$value']);
          delete node['$ref'];
        }
      }
      const content = insert ? path.split('.').reduceRight<JsonObject>((child, key) => ({ [key]: child }), node) : node;
      setError('');
      void checkVariantEdit({ file: origin.file, parts: origin.parts, value: content, insert }, path, () => {
        setVariantEdit(undefined); setVariantDirty(false);
        if (draft && !change.create && after !== null) {
          refocusAfterReview.current = true;
          if (after) setSelected(after.path);
          setFocusRequest(after ?? { path, column: change.column });
        }
      });
      return true;
    } catch (failure) { setError(errorMessage(failure)); return false; }
  }

  function commit(change: Draft, after?: CellPosition | null): boolean {
    if (review || pendingRename.current) return true;
    if (busy) return false;
    function closeUnchanged() {
      cancel(after === undefined);
      if (after) {
        setSelected(after.path);
        setFocusRequest(after);
      }
      return true;
    }
    setError('');
    try {
      const name = change.name.trim();
      if (!name || /[.{}]/u.test(name) || (name.startsWith('$') && (name !== '$root' || change.groupOnly))) {
        throw new Error('Enter a name without periods or braces. Only root tokens may use $root.');
      }
      if (change.create && current && model) {
        const path = [displayedGroup, name].filter(Boolean).join('.');
        if (graph.tokens.has(path) || graph.groups.has(path)) throw new Error('That name already exists in this group.');
        const origin = requireValue(groupOrigins.get(change.file), 'source for this group');
        const type = change.type || folder.type;
        const raw = change.groupOnly ? undefined : readInput(change.value, type, undefined);
        const node: JsonObject = raw === undefined ? {} : { $type: type, $value: authoredResolverValue(current, model.file, origin.file, raw),
          ...(change.description.trim() ? { $description: change.description.trim() } : {}) };
        if ('$value' in node) validateInputValue(type, node['$value']);
        void checkVariantEdit({ file: origin.file, parts: [...origin.parts, name], value: node }, path);
        return true;
      }
      if (!change.create && editModel && current) {
        const origin = requireValue(winningOrigins(current, change.path).at(-1), 'token definition');
        return commitVariant(change, { path: change.path, origin }, after);
      }
      if (!change.create && change.column === 'name') {
        if (leafName(change.path) === name) return closeUnchanged();
        const path = [parentPath(change.path), name].filter(Boolean).join('.');
        const file = requireValue(graph.tokens.get(change.path), 'token').file;
        const renamed = reviewMove(data, { path: change.path, to: path, file }, true);
        if (renamed.structure?.referencesUpdated || renamed.inheritanceImpact.length || renamed.validationErrors?.length) {
          pendingRename.current = { after };
          setReview(renamed);
        } else finishChange(renamed.next, path, change, after);
        return true;
      }
      const path = change.create ? [group, name].filter(Boolean).join('.') : change.path;
      const token = change.create ? undefined : requireValue(graph.tokens.get(path), 'token');
      const file = change.create ? change.file : token?.file;
      if (!file) throw new Error('Choose a source file for this edit.');
      const node: TokenNode = {};
      const description = change.description.trim();
      if (description !== (change.originalDescription ?? '')) node.$description = description;
      const inspector = !change.create && change.mode === 'inspector';
      const typeChanged = !change.create && (inspector || change.mode === 'link' || change.column === 'type') && (change.type || undefined) !== token?.node.$type;
      const inheritType = typeChanged && !change.type;
      if (!change.groupOnly) {
        if ((change.create || typeChanged) && change.type) node.$type = change.type;
        const inherited = graph.groups.get(parentPath(path))?.definitions.get(file)?.type;
        const editingValue = !change.create && change.column === 'value' && !typeChanged;
        const type = editingValue ? token?.type ?? inherited : change.type || inherited;
        const valueChanged = change.create || change.value !== displayInput(token?.type, change.original);
        if (valueChanged) node.$value = readInput(change.value, type, change.original);
        if (valueChanged || typeChanged) {
          const value = node.$value === undefined ? change.original : node.$value;
          if (!referenceLabel(value)) {
            if (!type && (change.create || typeChanged)) throw new Error('Choose a type for this value, such as Color or Number.');
            if (editingValue && !token?.node.$type && type && type !== inherited) node.$type = type;
          }
          validateInputValue(type, value);
        }
      }
      const hasEdits = Object.keys(node).length > 0 || inheritType;
      const tokenChange = { path, node, create: change.create, inheritType };
      if (inspector && name !== leafName(path)) {
        const renamedPath = [parentPath(path), name].filter(Boolean).join('.');
        const move = { path, to: renamedPath, file };
        const renamed = hasEdits ? reviewRenameWithEdit(data, move, tokenChange) : reviewMove(data, move, true);
        if (renamed.structure?.referencesUpdated || renamed.inheritanceImpact.length || renamed.validationErrors?.length) {
          pendingRename.current = { after };
          setReview(renamed);
        } else finishChange(renamed.next, renamedPath, change, after);
        return true;
      }
      if (!change.create && !hasEdits) return closeUnchanged();
      const finish = (updated: Review) => {
        if (change.create || token?.inheritedFrom || updated.contextImpact?.length || updated.validationErrors?.length) setReview(updated);
        else finishChange(updated.next, path, change, after);
      };
      if (graph.rows.length >= 1000 && (change.create || change.mode !== 'link')) {
        setBusy(true);
        void runWorkspaceReview({ kind: 'edit', workspace: data, file, change: tokenChange }).then(finish)
          .catch((failure: unknown) => setError(errorMessage(failure))).finally(() => setBusy(false));
      } else finish(reviewEdit(data, file, tokenChange));
      return true;
    } catch (failure) {
      setError(errorMessage(failure));
      return false;
    }
  }

  async function restoreInherited(path: string) {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      setReview(await runWorkspaceReview({ kind: 'restore-inherited', workspace: data, path }));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally { setBusy(false); }
  }

  function canStructure(path: string) {
    return !current || !!graph.tokens.get(path) && !graph.tokens.get(path)?.inheritedFrom && !!winningOrigins(current, path).length;
  }

  function prepareStructure(operation: 'move' | 'rename' | 'duplicate' | 'delete', changes: readonly { path: string; to?: string }[], target?: MoveDestination) {
    if (!current || !variantScope) throw new Error('Open an authored token definition first.');
    return runWorkspaceReview({ kind: 'resolver-structure', workspace: data, operation, changes, ...(target ? { target } : {}),
      scope: { review: variantScope, resolution: current } });
  }

  async function deleteDefinitions(paths: readonly string[]) {
    setBusy(true);
    try {
      const next = await prepareStructure('delete', paths.map(path => ({ path })));
      afterReviewApplied.current = () => clearSelection(true);
      setReview(next);
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  function deletePaths(paths: string[]) {
    setError('');
    if (current) { void deleteDefinitions(paths); return; }
    if (graph.rows.length >= 1000) {
      setBusy(true);
      void runWorkspaceReview({ kind: 'delete', workspace: data, paths }).then(setReview)
        .catch((failure: unknown) => setError(errorMessage(failure))).finally(() => setBusy(false));
      return;
    }
    try { setReview(reviewDelete(data, paths)); }
    catch (failure) { setError(errorMessage(failure)); }
  }

  function confirmReplace(proceed: () => void, onCancel?: () => void) {
    if (!projectOpened || !hasUnsavedWork) { proceed(); return; }
    setReplacePrompt({ proceed, cancel: onCancel });
  }

  async function reviewForSave() {
    if (busy) return;
    if (shared.phase === 'invalid') { setView('changes'); return; }
    if (sharedConflictOpen || sharedChoices.length) { setView('changes'); setSharedConflictOpen(true); return; }
    setBusy(true);
    setError('');
    setReviewDestination('primary');
    try {
      const work = data;
      setFinalReview(await runWorkspaceReview({ kind: 'save', workspace: work }));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function saveFinalReview() {
    const target = reviewDestination === 'folder' ? folderTarget : saveTarget;
    if (!finalReview || busy || finalReview.validationErrors?.length) return;
    if (!target) {
      downloadProject(finalReview.next);
      setFinalReview(null);
      return;
    }
    setBusy(true);
    setError('');
    if (target.kind === 'pull-request') setRepositoryOperation({ client: workspaceId, phase: revisionReview === 'stale' ? 'checking' : 'saving' });
    try {
      const { next } = finalReview;
      if (target.kind === 'folder') {
        setFolderState('checking');
        const refreshed = await target.refresh(next);
        if (!sameSources(next.files, refreshed.files) || !sameSources(next.baseline, refreshed.baseline)) {
          const updated = { ...refreshed, baseline: saveTarget?.kind === 'pull-request' ? data.baseline : refreshed.baseline };
          setFolderLocation(previous => previous ? { ...previous, baseline: destinationSources(refreshed.baseline), excluded: refreshed.folderExcluded } : previous);
          setData(updated); setDirty(workspaceChanges(updated).length > 0);
          setFinalReview(workspaceChanges(refreshed).length ? await runWorkspaceReview({ kind: 'save', workspace: refreshed }) : null);
          setFolderState('verified'); setStatus('Folder changes loaded. Review the updated files before saving.');
          return;
        }
        await target.save(next);
        const updated = { ...openWorkspace(next.name, destinationSources(next.files, projectRoot(data.files).replace(/\/$/u, ''))),
          baseline: saveTarget?.kind === 'pull-request' ? data.baseline : next.files };
        setData(updated); setDirty(workspaceChanges(updated).length > 0);
        setFolderState('verified');
        setStatus('Saved to folder.');
      } else {
        if (revisionReview === 'stale') {
          const connection = await target.connection.refresh();
          let refreshed: Review | null;
          const basis = repositoryBasis(next, connection);
          try { refreshed = reviewAgainstLatest(basis, connection.workspace); }
          catch (failure) {
            if (failure instanceof SourceRenames) {
              setRepositoryReview({ draft: reviewWorkspace(basis), connection, conflicts: [], choices: [] });
              setSourceMoveReview({ kind: 'repository', questions: failure.renames, choices: [] }); setFinalReview(null); return;
            }
            if (!(failure instanceof RepositoryConflicts)) throw failure;
            setRepositoryReview({ draft: reviewWorkspace(basis), connection, conflicts: failure.conflicts, choices: [] });
            setFinalReview(null);
            return;
          }
          applyRepositoryCheckpoint(refreshed?.next ?? connection.workspace, connection);
          setFinalReview(refreshed);
          if (refreshed) {
            setDirty(true);
            setRevisionReview('refreshed');
          } else setStatus('The latest revision already contains your changes.');
          return;
        }
        if (shared.hosted) {
          await shared.sync();
          if (shared.current().phase !== 'saved' && shared.current().phase !== 'updates') throw new Error('Save the cloud draft before creating the pull request. Your review stays open.');
        }
        const result = await target.connection.submit(workspaceChanges(next), shared.current().view?.id);
        if (result.status === 'stale') {
          setRevisionReview('stale');
          return;
        }
        setSubmittedUrl(result.url);
        if (result.shared) {
          shared.adopt(result.shared);
          setDirty(result.shared.draft.revision !== result.shared.baseline.revision);
          setFinalReview(null); setRevisionReview('current');
          setStatus('Reviewed changes saved to the pull request.');
          return;
        }
        if (result.connection) {
          setSaveTarget({ kind: 'pull-request', connection: result.connection });
          setData({ ...next, baseline: next.files });
        }
        setStatus(target.connection.branch ? 'Changes saved to the open pull request.' : 'Pull request opened. The published branch stays unchanged.');
      }
      setFinalReview(null);
      if (target.kind !== 'folder') setDirty(false);
      setRevisionReview('current');
    } catch (failure) {
      if (target.kind === 'folder' && failure instanceof SourceRenames) {
        setSourceMoveReview({ kind: 'folder', questions: failure.renames, choices: folderLocation?.renames ?? [] }); setFolderState('pending'); setFinalReview(null); return;
      }
      if (target.kind === 'folder' && failure instanceof RepositoryConflicts) {
        setFolderReview({ conflicts: failure.conflicts, choices: folderLocation?.choices ?? [] }); setFolderState('pending'); setFinalReview(null);
        return;
      }
      const message = errorMessage(failure);
      setError(message);
      if (target.kind === 'folder') setFolderState('failed');
      if (target.kind === 'pull-request') setRepositoryOperation({ client: workspaceId, phase: 'failed', problem: message });
    } finally {
      setRepositoryOperation(currentOperation => currentOperation?.client === workspaceId && currentOperation.phase !== 'failed' ? undefined : currentOperation);
      setBusy(false);
    }
  }

  function applyRepositoryCheckpoint(work: Workspace, connection: WorkspaceConnection) {
    if (!sameSources(data.files, work.files)) setHistory(previous => ({ past: [...previous.past, snapshot(data)], future: [] }));
    setData(work); setDirty(workspaceChanges(work).length > 0);
    if (Connector) setSaveTarget({ kind: 'pull-request', connection });
    else { setOfflineGit(connection.snapshot); setSaveTarget(previous => previous?.kind === 'folder' ? previous : null); }
    setSubmittedUrl(Connector ? connection.pullRequest ?? '' : ''); setRevisionReview('current');
  }
  async function checkRepository() {
    if (saveTarget?.kind !== 'pull-request' || busy || repositoryReview || review || finalReview || destinationReview || sourceMoveReview) return;
    const connection = saveTarget.connection;
    const opened = workspaceOpen.current, key = repositoryKey(connection);
    if (repositoryRead.current?.opened === opened && repositoryRead.current.key === key || repositoryUpdate?.opened === opened && repositoryUpdate.key === key) return;
    const operation: RepositoryOperation = { client: workspaceId, phase: 'checking' };
    const request: RepositoryUpdate = { opened, key, connection, operation };
    repositoryRead.current = request;
    setError(''); setRepositoryOperation(operation);
    try {
      const latest = await connection.refresh();
      if (repositoryRead.current !== request || workspaceOpen.current !== opened || repositoryTarget.current !== key) return;
      setRepositoryUpdate({ ...request, connection: latest });
      setRepositoryOperation(previous => previous === operation ? { client: workspaceId, phase: 'waiting' } : previous);
    } catch (failure) {
      if (repositoryRead.current !== request || workspaceOpen.current !== opened || repositoryTarget.current !== key) return;
      setError(errorMessage(failure));
      setRepositoryOperation(previous => previous === operation ? undefined : previous);
    } finally {
      if (repositoryRead.current === request) repositoryRead.current = undefined;
      setRepositoryOperation(previous => previous === operation ? undefined : previous);
    }
  }
  const repositoryApplyBlocked = busy || variantDirty || !!(draft || preparedIncoming || bulkEdit || sourceLocation || variantEdit || metadataLocation || sourceFileAction || addingSources || fileReview || relocate || paste || review || finalReview || repositoryReview || destinationReview || sourceMoveReview || folderReview || replacePrompt || importChanges || newResolver || sharedConflictOpen || sharedChoices.length || incomingReview);
  const applyRepositoryUpdate = useEffectEvent(() => {
    const pending = repositoryUpdate;
    if (!pending) return;
    if (workspaceOpen.current !== pending.opened || saveTarget?.kind !== 'pull-request' || repositoryKey(saveTarget.connection) !== pending.key) {
      setRepositoryUpdate(undefined);
      setRepositoryOperation(previous => previous?.phase === 'waiting' && previous.client === pending.operation.client ? undefined : previous);
      return;
    }
    if (repositoryApplyBlocked) return;
    setRepositoryUpdate(undefined);
    const latest = pending.connection;
    try {
      const basis = repositoryBasis(currentData.current, latest);
      let updated: Review | null;
      try { updated = reviewAgainstLatest(basis, latest.workspace); }
      catch (failure) {
        if (failure instanceof SourceRenames) {
          setRepositoryReview({ draft: reviewWorkspace(basis), connection: latest, conflicts: [], choices: [] });
          setSourceMoveReview({ kind: 'repository', questions: failure.renames, choices: [] });
        } else if (failure instanceof RepositoryConflicts) setRepositoryReview({ draft: reviewWorkspace(basis), connection: latest, conflicts: failure.conflicts, choices: [] });
        else throw failure;
        setRevisionReview('stale'); return;
      }
      applyRepositoryCheckpoint(updated?.next ?? latest.workspace, latest);
      setStatus(latest.snapshot?.completedRequest === 'merged' ? 'Pull request merged. Project updated from GitHub.' : latest.snapshot?.completedRequest === 'closed' ? 'Pull request closed. Your draft stays ready for a new pull request.' : 'GitHub is up to date.');
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setRepositoryOperation(previous => previous?.phase === 'waiting' && previous.client === pending.operation.client ? undefined : previous); }
  });
  useEffect(() => {
    if (!repositoryUpdate || repositoryApplyBlocked) return undefined;
    const timer = setTimeout(() => applyRepositoryUpdate(), 0);
    return () => clearTimeout(timer);
  }, [repositoryUpdate, repositoryApplyBlocked, saveTarget]);
  async function resumeRepositorySave() {
    const remote = shared.current().view; const operation = remote?.repositorySave;
    if (!remote || !operation || operation.result || !remote.repository || busy) return;
    setBusy(true); setError('');
    setRepositoryOperation({ client: workspaceId, phase: 'saving' });
    try {
      const connection = snapshotConnection({ ...remote.repository, files: remote.baseline.files });
      const result = await connection.submit(operation.request.changes, remote.id);
      if (result.status === 'stale') throw new Error('The repository changed while this save was interrupted. Review the latest revision to save again.');
      if (!result.shared) throw new Error('GitHub updated without returning a project checkpoint. Retry resuming this save.');
      shared.adopt(result.shared); setDirty(result.shared.draft.revision !== result.shared.baseline.revision); setSubmittedUrl(result.url);
      setStatus('Reviewed changes saved to the pull request.');
    } catch (failure) {
      const message = errorMessage(failure); setError(message);
      setRepositoryOperation({ client: workspaceId, phase: 'failed', problem: message });
    } finally {
      setRepositoryOperation(currentOperation => currentOperation?.client === workspaceId && currentOperation.phase !== 'failed' ? undefined : currentOperation);
      setBusy(false);
    }
  }

  function reconcileRepository(choices: RepositoryChoice[], renames = repositoryReview?.renames ?? []) {
    if (!repositoryReview) return;
    try {
      const { draft: pending, connection } = repositoryReview;
      const refreshed = reviewAgainstLatest(repositoryBasis(pending.next, connection), connection.workspace, choices, renames);
      applyRepositoryCheckpoint(refreshed?.next ?? connection.workspace, connection);
      setRepositoryReview(undefined); setSourceMoveReview(undefined);
      if (refreshed) { setDirty(true); setFinalReview(refreshed); setRevisionReview('refreshed'); }
      else setStatus('The repository already contains the chosen definitions.');
    } catch (failure) {
      if (failure instanceof SourceRenames) setSourceMoveReview({ kind: 'repository', questions: failure.renames, choices: renames });
      else if (failure instanceof RepositoryConflicts) setRepositoryReview(previous => previous ? { ...previous, conflicts: failure.conflicts, renames } : previous);
      else setError(errorMessage(failure));
    }
  }

  function applySelectiveRevert(restored: Workspace, message: string, preserveSelection = false) {
    setHistory({ past: [...history.past.slice(-49), snapshot(data)], future: [] });
    setData(restored);
    setDirty(workspaceChanges(restored).length > 0);
    setReview(null);
    setFinalReview(null);
    setRepositoryReview(undefined);
    setSharedChoices([]);
    setSharedConflictOpen(false);
    selectGroup(current ? group : nearestGroup(restored.graph, group));
    if (!preserveSelection || selected && !restored.graph.tokens.has(selected)) clearSelection();
    setError('');
    setStatus(message);
  }

  async function discardAllChanges() {
    if (editingBlocked) return;
    setBusy(true);
    try {
      await nextFrame();
      applySelectiveRevert(discardWorkspaceChanges(data), 'Changes discarded.');
    } finally {
      setBusy(false);
    }
  }

  function discardFile(filePath: string) {
    if (editingBlocked) return;
    try { applySelectiveRevert(revertFileChange(data, filePath), 'File changes discarded.', true); }
    catch (failure) { setError(errorMessage(failure)); }
  }

  function discardToken(filePath: string, tokenPath: string) {
    if (editingBlocked) return;
    try { applySelectiveRevert(revertTokenChange(data, filePath, tokenPath), 'Token change reverted.', true); }
    catch (failure) { setError(errorMessage(failure)); }
  }

  const suggestedEdit: SelectionEdit = activeColumn === 'name' ? 'rename' : activeColumn === 'resolved' ? 'value' : activeColumn;
  const bulkable = useMemo(() => !current || [...checked].every(path => {
    const token = graph.tokens.get(path);
    return token && !token.inheritedFrom && winningOrigins(current, path).length > 0;
  }), [checked, current, graph]);
  const editActions = ([
    ['rename', 'Rename', TextCursorInput],
    ['value', 'Value', SlidersHorizontal],
    ['type', 'Type', Shapes],
    ['description', 'Description', FileText],
  ] as const).map(([action, caption, Icon]) => ({
    action, caption, icon: <Icon aria-hidden="true" />, label: selectionEditLabels[action],
    run: () => { setBulkDraft(newBulkDraft()); setBulkEdit({ paths: [...checked], action }); },
  }));
  const structureActions = [
    { caption: 'Move', label: 'Move selected tokens', icon: <ArrowRightLeft aria-hidden="true" />,
      run: () => setRelocate({ paths: [...checked], operation: 'move' }) },
    { caption: 'Duplicate', label: 'Duplicate selected tokens', icon: <Copy aria-hidden="true" />,
      run: () => setRelocate({ paths: [...checked], operation: 'duplicate' }) },
    { caption: 'Delete', label: 'Delete selected tokens', icon: <Trash2 aria-hidden="true" />, destructive: true,
      run: () => deletePaths([...checked]) },
  ];
  const editingBlocked = busy || !!draft || variantDirty || !!fileReview;
  const navigationDisabled = editingBlocked;
  const menuDisabled = editingBlocked || resolvingVariant || loadingLinked;
  async function refreshFolder(choices?: readonly RepositoryChoice[], renames?: readonly SourceRenameChoice[], background = false) {
    if (!folderTarget || menuDisabled || sourceDirty || review || finalReview || folderReview && !choices) return;
    const generation = editingGeneration.current;
    if (!background) setBusy(true);
    setError(''); setFolderState('checking');
    try {
      const refreshed = await folderTarget.refresh(data, choices, renames);
      const next = { ...refreshed, baseline: saveTarget?.kind === 'pull-request' ? data.baseline : refreshed.baseline };
      if (generation !== editingGeneration.current) { setFolderState('pending'); return; }
      setFolderLocation(previous => previous ? { ...previous, baseline: destinationSources(refreshed.baseline), excluded: refreshed.folderExcluded, choices: [] } : previous);
      if (!sameSources(next.files, data.files) || !sameSources(next.baseline, data.baseline)) {
        setHistory(previous => ({ past: [...previous.past.slice(-49), snapshot(data)], future: [] }));
        setData(next); setDirty(workspaceChanges(next).length > 0);
      }
      setSourceMoveReview(undefined); setFolderReview(undefined); setRecoveredFolder(false); setFolderState('verified');
      if (choices) setStatus('Folder changes combined. Review your remaining changes before saving.');
    } catch (failure) {
      if (failure instanceof SourceRenames) {
        setSourceMoveReview({ kind: 'folder', questions: failure.renames, choices: folderLocation?.renames ?? [] }); setFolderState('pending');
      } else if (failure instanceof RepositoryConflicts) {
        setFolderReview(previous => ({ conflicts: failure.conflicts, choices: previous?.choices ?? folderLocation?.choices ?? [] }));
        setFolderState('pending');
      } else { setError(errorMessage(failure)); setFolderState('failed'); }
    } finally { if (!background) setBusy(false); }
  }
  const checkFolderOnFocus = useEffectEvent(async () => {
    if (menuDisabled || sourceDirty || review || finalReview) { setFolderState('pending'); return; }
    await refreshFolder(undefined, undefined, true);
  });
  const checkingFolder = useRef(false);
  const checkFolderOnReturn = useEffectEvent(async () => {
    if (!projectOpened || document.hidden || checkingFolder.current) return;
    checkingFolder.current = true;
    try { await checkFolderOnFocus(); }
    finally { checkingFolder.current = false; }
  });
  useEffect(() => {
    if (!folderTarget) return undefined;
    const check = () => { void checkFolderOnReturn(); };
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, [folderTarget]);
  const changedTokens = useMemo(() => hasChanges ? workspaceTokenChanges(data) : [], [data, hasChanges]);
  const saveMode = saveTarget?.kind === 'pull-request' ? (saveTarget.connection.branch ? 'pull-request-update' : 'pull-request')
    : saveTarget?.kind === 'folder' ? 'folder' : 'patch';
  useEffect(() => {
    document.title = !projectOpened && !loadingLinked ? 'Projects · TokenFoundry' : loadingLinked ? openingLinked ? 'Opening project · TokenFoundry' : 'TokenFoundry' : `${viewTitles[view]} · ${data.name} · TokenFoundry`;
  }, [data.name, loadingLinked, openingLinked, projectOpened, view]);
  const handlePopState = useEffectEvent(() => {
    const nextProject = new URLSearchParams(window.location.search).get('project');
    const nextShared = routeWorkspace(window.location);
    if (!nextProject && !nextShared) { void closeProject('none'); return; }
    if (nextProject && nextProject !== workspaceId || nextProject && !projectOpened) {
      void (async () => {
        if (projectOpened && !await recoveryHandle.current?.flush()) return;
        const record = (await listRecovery()).find(copy => copy.id === nextProject);
        if (record) recoveryHandle.current?.open(record);
        else setError('This browser copy is unavailable.');
      })().catch((cause: unknown) => setError(errorMessage(cause)));
      return;
    }
    const currentSharedId = shared.current().view?.id ?? sharedRecovery.value?.id;
    if (navigationDisabled) {
      navigateLocation(view, currentSharedId ?? null, 'replace');
      return;
    }
    const nextView = routeView(window.location);
    const nextWorkspace = routeWorkspace(window.location);
    setView(nextView, 'none');
    if (nextView === 'variants') requestAnimationFrame(() => variantsHeading.current?.focus());
    if (shared.hosted && nextWorkspace && nextWorkspace !== currentSharedId) {
      void resumeShared(nextWorkspace, 'none').catch((cause: unknown) => {
        setError(errorMessage(cause));
        workspaceLocation(currentSharedId);
      });
    } else if (!nextWorkspace && currentSharedId) {
      workspaceLocation(currentSharedId);
    }
  });
  useEffect(() => {
    const listener = () => handlePopState();
    window.addEventListener('popstate', listener);
    return () => window.removeEventListener('popstate', listener);
  }, []);
  const treeVisible = desktop ? showTree : mobileTree;
  const treeLabel = treeVisible ? 'Hide groups sidebar' : 'Show groups sidebar';
  const inspectorLabel = inspectorOpen ? 'Hide token details' : 'Show token details';
  const treeIcon = treeVisible ? <PanelLeftClose aria-hidden="true" /> : <PanelLeftOpen aria-hidden="true" />;
  const themeLabel = dark ? 'Switch to light mode' : 'Switch to dark mode';
  function toggleTree() {
    if (desktop) setShowTree(!showTree);
    else {
      setMobileTree(!mobileTree);
      if (!mobileTree) setInspectorOpen(false);
    }
  }
  const canCreate = !menuDisabled && (current ? sourceChoices.size > 0 : folder.files.size > 0);
  const rovingButtons = useWorkspaceRovingButtons(projectOpened ? view : 'home', menuDisabled, !!checked.size && bulkable, canCreate, desktop);
  const canAddGroupValue = canCreate && !!displayedGroup && !graph.tokens.has(displayedGroup + '.$root');
  const canCompare = !!model?.modifiers.size && !!resolution;
  function setUpVariants() {
    setNewResolver(true);
  }
  function manageVariants() {
    setView('variants');
    requestAnimationFrame(() => variantsHeading.current?.focus());
  }
  function manageChanges() {
    setView('changes');
    requestAnimationFrame(() => document.getElementById('workspace-changes')?.focus());
  }
  function toggleComparison() {
    manageVariants();
    setComparing(true);
  }
  const menus: Menu[] = [
    { label: 'File', sections: [
      [
        { label: 'New project…', icon: <Plus aria-hidden="true" />, disabled: busy, run: () => { void closeProject('push', false, 'create'); } },
        { label: 'Open project…', icon: <FolderOpen aria-hidden="true" />, disabled: busy, run: () => { void closeProject('push', false, 'open'); } },
        { label: 'Close project', icon: <X aria-hidden="true" />, disabled: busy, run: () => { void closeProject(); } },
      ],
      [
        { label: 'Add tokens…', icon: <FileInput aria-hidden="true" />, disabled: menuDisabled,
          run: () => { fileIntent.current = 'add'; fileInput.current?.click(); } },
        { label: 'Import token changes…', icon: <FileInput aria-hidden="true" />,
          run: () => { setError(''); setImportChanges(true); }, disabled: menuDisabled },
      ],
      [
        { label: 'Save', icon: <Archive aria-hidden="true" />, disabled: menuDisabled, run: saveCurrentProject },
        { label: 'Download project…', icon: <Download aria-hidden="true" />, disabled: menuDisabled,
          run: () => downloadProject(data) },
        { label: 'Review changes', icon: <GitCompareArrows aria-hidden="true" />,
          disabled: menuDisabled || !dirty || !hasChanges, run: manageChanges },
        {
          label: 'Export JSON changes (.json)', icon: <FileDiff aria-hidden="true" />, disabled: menuDisabled || !hasChanges,
          title: 'Authored changes with their original values or source text.',
          run: () => { void exportJsonChanges(data).then(proposal => download('token-proposal.json', JSON.stringify(proposal, null, 2), 'application/json')).catch((failure: unknown) => setError(errorMessage(failure))); },
        },
        {
          label: 'Export patch (.patch)', icon: <FileDiff aria-hidden="true" />, disabled: menuDisabled || !hasChanges,
          title: 'Import in Foundry or apply in your repository with git apply.',
          run: () => { downloadPatch(data); },
        },
        {
          label: 'Export token JSON', icon: <Download aria-hidden="true" />, disabled: menuDisabled || data.files.filter(file => !isProjectFile(file.path)).length !== 1,
          title: data.files.filter(file => !isProjectFile(file.path)).length === 1 ? undefined : 'Download individual files from Project → Source files.',
          run: () => {
            const file = requireValue(data.files.find(source => !isProjectFile(source.path)), 'open file');
            download(file.path, file.text, 'application/json');
          },
        },
      ],
      model ? [
        { label: 'Export sources (.zip)', icon: <Archive aria-hidden="true" />, disabled: menuDisabled,
          run: () => { void downloadEditableSources(data, model).catch((failure: unknown) => setError(errorMessage(failure))); } },
        { label: resolution ? 'Export resolved JSON · ' + variantLabel(resolution) : 'Export resolved JSON', icon: <Download aria-hidden="true" />,
          disabled: menuDisabled || !resolution || !!resolution.errors.length || model.issues.some(issue => issue.severity === 'error'),
          run: () => { if (resolution) try { downloadVariant(resolution); } catch (failure) { setError(errorMessage(failure)); } } },
      ] : [],
    ] },
    { label: 'Edit', sections: [
      [
        { label: 'Undo', icon: <Undo2 aria-hidden="true" />, disabled: menuDisabled || !history.past.length,
          run: () => stepHistory('undo') },
        { label: 'Redo', icon: <Redo2 aria-hidden="true" />, disabled: menuDisabled || !history.future.length,
          run: () => stepHistory('redo') },
      ],
      [
        { label: 'New token', icon: <Plus aria-hidden="true" />, disabled: !canCreate || view !== 'tokens', run: () => create(false) },
        { label: 'New group', icon: <FolderPlus aria-hidden="true" />, disabled: !canCreate || view !== 'tokens', run: () => create(true) },
        { label: 'Add group value', icon: <CirclePlus aria-hidden="true" />, disabled: !canAddGroupValue || view !== 'tokens', run: () => create(false, '$root') },
      ],
      [
        { label: 'Edit token', icon: <Pencil aria-hidden="true" />, disabled: !inspected || menuDisabled || view !== 'tokens', run: showInspector },
        ...structureActions.map(command => ({
          label: command.label + '…', icon: command.icon, run: command.run,
          disabled: !bulkable || !checked.size || menuDisabled || view !== 'tokens',
          destructive: 'destructive' in command && command.destructive,
        })),
      ],
      [
        { label: 'Copy tokens', icon: <Copy aria-hidden="true" />,
          disabled: !!activeResolver || view !== 'tokens' || menuDisabled || !checked.size && !selected,
          run: () => copyPaths(checked.size ? [...checked] : [selected]) },
        { label: 'Paste into group…', icon: <ClipboardPaste aria-hidden="true" />,
          disabled: !!activeResolver || view !== 'tokens' || menuDisabled || !folder.files.size,
          run: () => { void pasteIntoGroup(group); } },
      ],
    ] },
    { label: 'View', sections: [
      [
        { label: treeLabel, icon: treeIcon, disabled: view !== 'tokens' || menuDisabled, run: toggleTree },
        { label: inspectorLabel, icon: inspectorOpen ? <PanelRightClose aria-hidden="true" /> : <PanelRight aria-hidden="true" />, disabled: view !== 'tokens' || menuDisabled, run: toggleInspector },
      ],
      [
        { label: 'Compare variants', icon: <GitCompareArrows aria-hidden="true" />,
          disabled: !canCompare || menuDisabled, run: toggleComparison },
        { label: 'Workspace issues', icon: <AlertCircle aria-hidden="true" />,
          disabled: menuDisabled || diagnosticsCount === 0, run: () => setDiagnosticsOpen(true) },
      ],
      [
        { label: themeLabel, icon: dark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />, run: toggleTheme },
      ],
    ] },
    { label: 'Help', sections: [[
      { label: 'Keyboard shortcuts', icon: <Keyboard aria-hidden="true" />, run: () => setShortcutsOpen(true) },
      { label: 'Show key tips', icon: <Command aria-hidden="true" />, disabled: menuDisabled, run: () => keyTips.current?.show() },
    ]] },
  ];

  function openInspector(path: string) {
    select(path);
    showInspector();
  }

  function showInspector() {
    const active = document.activeElement;
    if (!inspectorOpen) {
      inspectorOpener.current = active instanceof HTMLElement &&
        (active === detailsButton.current || active.matches('[data-edit-column]') && grid.current?.contains(active)) ? active : null;
    }
    setInspectorOpen(true);
    if (!desktop) setMobileTree(false);
    requestAnimationFrame(() => { inspectorCloseButton.current?.focus({ preventScroll: true }); });
  }

  function closeInspector() {
    if (busy) return;
    setVariantEdit(undefined);
    setVariantDirty(false);
    if (draft && !draft.create && draft.mode === 'inspector') cancel(false);
    setInspectorOpen(false);
    const previous = inspectorOpener.current;
    inspectorOpener.current = null;
    const opener = previous?.isConnected ? previous :
      grid.current?.querySelector<HTMLElement>('[data-token-row] [tabindex="0"]') ?? detailsButton.current;
    opener?.focus({ preventScroll: true });
  }

  function toggleInspector() {
    if (inspectorOpen) closeInspector();
    else showInspector();
  }

  const latestGridActions = useRef({ select, edit, cancel, commit, canStructure, restoreInherited, openInspector, copyPaths, deletePaths, jump, selectGroup });
  useLayoutEffect(() => {
    latestGridActions.current = { select, edit, cancel, commit, canStructure, restoreInherited, openInspector, copyPaths, deletePaths, jump, selectGroup };
  });
  const gridActions = useMemo(() => ({
    select: (path: string, column?: GridColumn) => latestGridActions.current.select(path, column),
    edit: (path: string, column: EditableColumn, link?: boolean) => latestGridActions.current.edit(path, column, link),
    cancel: (restore?: boolean) => latestGridActions.current.cancel(restore),
    commit: (change: Draft, after?: CellPosition | null) => latestGridActions.current.commit(change, after),
    canStructure: (path: string) => latestGridActions.current.canStructure(path),
    restoreInherited: (path: string) => { void latestGridActions.current.restoreInherited(path); },
    inspect: (path: string) => latestGridActions.current.openInspector(path),
    copy: (path: string) => latestGridActions.current.copyPaths([path]),
    remove: (path: string) => latestGridActions.current.deletePaths([path]),
    rename: (path: string) => setRelocate({ paths: [path], operation: 'rename' }),
    move: (path: string) => setRelocate({ paths: [path], operation: 'move' }),
    duplicate: (path: string) => setRelocate({ paths: [path], operation: 'duplicate' }),
    metadata: (path: string) => setMetadataLocation({ kind: 'token', path }),
  }), []);
  const jumpToToken = useCallback((path: string) => latestGridActions.current.jump(path), []);
  const goToGroup = useCallback((path: string) => latestGridActions.current.selectGroup(path), []);

  function focusTokenArea(id: 'token-grid' | 'token-controls') {
    setView('tokens');
    if (!desktop) { setMobileTree(false); setInspectorOpen(false); }
    requestAnimationFrame(() => (document.getElementById(id) ?? workspacePane.current)?.focus());
  }

  function jumpByKeyTip(key: string) {
    if (key === 'S') {
      tokenSearch.current?.focus();
    } else if (key === 'C' && view === 'tokens') {
      focusTokenArea('token-controls');
    } else if (key === 'G') {
      if (!treeVisible) toggleTree();
      requestAnimationFrame(() => {
        const groups = document.getElementById('groups');
        (groups?.querySelector<HTMLElement>('.folder-tree [aria-current="page"]') ?? groups)?.focus();
      });
    } else if (key === 'D') {
      showInspector();
    } else {
      return false;
    }
    return true;
  }

  const changeAlert = shared.phase === 'conflict' || shared.phase === 'invalid' || !!sharedChoices.length || !!(shared.view?.incoming.length);
  const pendingChangesCount = changedTokens.length || fileChanges.length;
  const navigationItems = <>
      <NavigationItem data-key-tip="T" label="Tokens" icon={<Tokens />} aria-current={view === 'tokens' ? 'page' : undefined}
        disabled={navigationDisabled} onClick={() => focusTokenArea('token-grid')} />
      <NavigationItem data-key-tip="V" label="Variants" icon={<SlidersHorizontal />} aria-current={view === 'variants' ? 'page' : undefined}
        disabled={navigationDisabled} onClick={manageVariants} />
      <NavigationItem data-key-tip="W" label="Project" icon={<DesktopCloud />} aria-current={view === 'workspace' ? 'page' : undefined}
        disabled={navigationDisabled} onClick={() => {
          setView('workspace');
          requestAnimationFrame(() => document.getElementById('workspace-management')?.focus());
        }} />
      <NavigationItem data-key-tip="4" label="Changes" icon={<GitCompareArrows />} aria-current={view === 'changes' ? 'page' : undefined}
        {...(changeAlert ? { badge: 'small' as const } : pendingChangesCount > 0 ? { badge: 'labeled' as const, badgeText: pendingChangesCount } : {})}
        disabled={navigationDisabled} onClick={manageChanges} />
      <NavigationItem data-key-tip="5" label="Figma" icon={<FigmaIcon />} aria-current={view === 'figma' ? 'page' : undefined}
        disabled={navigationDisabled} onClick={() => {
          setView('figma');
          requestAnimationFrame(() => document.getElementById('workspace-figma')?.focus());
        }} />
  </>;

  const managementSkip = view === 'variants'
    ? { href: '#workspace-variants', label: 'Skip to variants' }
    : view === 'changes'
      ? { href: '#workspace-changes', label: 'Skip to changes' }
      : view === 'figma'
        ? { href: '#workspace-figma', label: 'Skip to Figma' }
        : { href: '#workspace-management', label: 'Skip to project' };

  async function closeProject(historyMode: 'push' | 'none' = 'push', discard = false, action?: 'create' | 'open') {
    if (busy) return;
    flushSync(() => setBusy(true));
    if (projectOpened && !discard && !await recoveryHandle.current?.flush()) {
      setBusy(false); setCloseFailed(true);
      if (historyMode === 'none') navigateLocation(view, shared.current().view?.id ?? null, 'replace', workspaceId);
      return;
    }
    recoveryHandle.current?.release();
    shared.release();
    activate(openWorkspace('Untitled', projectSources('Untitled', [])), null, undefined, undefined, { historyMode: 'none' });
    setLoadingLinked(false); setProjectOpened(false); setCloseFailed(false); setHomeAction(action); setBusy(false); clearActiveRecovery();
    if (historyMode !== 'none') window.history.pushState({}, '', '/' + (window.location.hash.includes('pair=') ? window.location.hash : ''));
  }
  const persistence = (
      <WorkspaceRecovery ref={recoveryHandle} id={workspaceId} startup={startup} work={recoveryWork} enabled={projectOpened} reportStatus={setLocalSave} statusNotice={status} errorNotice={!draft && !review && !finalReview && !importChanges && !folderReview && !repositoryReview ? error || shared.problem || '' : ''} clearStatusNotice={() => setStatus('')}
        canReplace={confirmReplace} resume={record => {
          const restored = { ...openWorkspace(record.name, record.files), baseline: record.baseline };
          const connection = record.github && Connector ? snapshotConnection(record.github) : undefined;
          if (record.editor?.source && !restored.files.some(file => file.path === record.editor?.source?.location.file)) throw new Error('The saved source draft references a missing file. Download this copy before repairing it.');
          if (record.editor?.bulk && !restored.files.some(isResolverFile) && record.editor.bulk.paths.some(path => !restored.graph.tokens.has(path))) throw new Error('The saved bulk edit includes removed tokens. Download this copy before repairing it.');
          let pendingRepository: typeof repositoryReview;
          let pendingMoves: typeof sourceMoveReview;
          if (record.repositoryReview) {
            const latestConnection = snapshotConnection(record.repositoryReview.snapshot);
            try { reviewAgainstLatest(repositoryBasis(restored, latestConnection), latestConnection.workspace); }
            catch (failure) {
              if (failure instanceof SourceRenames) {
                pendingMoves = { kind: 'repository', questions: failure.renames, choices: record.repositoryReview.renames ?? [] };
                pendingRepository = { draft: reviewWorkspace(restored), connection: latestConnection, conflicts: [], choices: record.repositoryReview.choices, renames: record.repositoryReview.renames ?? [] };
              } else {
                if (!(failure instanceof RepositoryConflicts)) throw failure;
                pendingRepository = { draft: reviewWorkspace(restored), connection: latestConnection, conflicts: failure.conflicts, choices: record.repositoryReview.choices, renames: record.repositoryReview.renames ?? [] };
              }
            }
          }
          const resumeView: WorkspaceDestination = record.editor?.workspaceReview || record.editor?.figmaReviews && !record.editor.draft ? 'changes' : record.editor?.draft ? 'tokens' : navigation.current.view;
          activate(restored, connection ? { kind: 'pull-request', connection } : null, undefined, record.id,
            { view: resumeView, sharedId: record.shared?.id ?? null, historyMode: new URLSearchParams(window.location.search).get('project') === record.id ? 'replace' : 'push' });
          setCopyGroup(record.copyGroup);
          setSharedRecovery({ client: record.id, ...(record.shared ? { value: record.shared } : {}) });
          setRecoveredFolder(record.folder);
          setFolderLocation(record.folderLocation ?? (record.folder ? { name: record.name, baseline: destinationSources(record.baseline), excluded: [] } : undefined));
          setRestoreLocations(record.id);
          setOfflineGit(Connector ? undefined : record.github);
          if (record.editor) {
            const saved = record.editor;
            setGroup(saved.group); setSelected(saved.selected); setActiveColumn(saved.column); setInspectorOpen(saved.inspector);
            setResolverFile(saved.resolverFile); setPrimary(saved.primary); setSecondary(saved.secondary); setComparing(saved.comparing); setEditingSet(saved.editingSet);
            setDraft(saved.draft ?? null); setVariantDraft(saved.variant?.draft); setVariantEdit(saved.variant?.target); setVariantDirty(!!saved.variant);
            setSourceLocation(saved.source?.location ?? null); setSourceDraft(saved.source ? { file: saved.source.location.file, text: saved.source.text } : undefined);
            setBulkEdit(saved.bulk ? { paths: saved.bulk.paths, action: saved.bulk.action } : null); setBulkDraft(saved.bulk?.form ?? newBulkDraft());
            setSharedChoices(saved.workspaceReview?.choices ?? []); setSharedConflictOpen(saved.workspaceReview?.open === true);
            setIncomingDrafts(saved.figmaReviews?.entries ?? []); setIncomingReview(saved.figmaReviews?.open ?? '');
          }
          setDirty(workspaceChanges(restored).length > 0);
          if (pendingRepository) { setRepositoryReview(pendingRepository); setRevisionReview('stale'); }
          if (pendingMoves) setSourceMoveReview(pendingMoves);
          setStatus('');
        }} />
  );
  const inputs = <>        <input ref={fileInput} type="file" accept=".zip,.json,.tokens,application/zip,application/json" hidden multiple onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          if (fileIntent.current === 'add') void addFiles(files);
          else load(files, false);
          fileIntent.current = 'open';
          event.target.value = '';
        }} />
        <input ref={folderInput} type="file" hidden onChange={(event) => {
          load(Array.from(event.target.files ?? []), true);
          event.target.value = '';
        }} />
</>;
  if (!projectOpened && !loadingLinked) return <ReloadEditor value={reloadEditor}>
    {persistence}{inputs}
    <ProjectsHome busy={busy} initialAction={homeAction} create={(name, example) => {
      const sources = example ? openExample().files : [];
      activate(openWorkspace(name, projectSources(name, sources)));
    }} openRecord={record => recoveryHandle.current?.open(record)} openCopy={record => recoveryHandle.current?.openCopy(record)} openShared={resumeShared}
      openFiles={() => { fileIntent.current = 'open'; fileInput.current?.click(); }} openFolder={loadFolder}
      connect={openRepository}
      Connector={Connector} />
  </ReloadEditor>;
  return <ReloadEditor value={reloadEditor}>{persistence}{inputs}<div data-component-assets className="workspace" {...rovingButtons}>
    <ActionDialog open={closeFailed} onOpenChange={setCloseFailed} title="Close without saving?"
      description="Couldn't update the browser copy. Your latest work will be lost if you close."
      actions={<><Button variant="text" onClick={() => setCloseFailed(false)}>Keep editing</Button><Button color="error" onClick={() => { void closeProject('push', true); }}>Close without saving</Button></>} />
    <KeyTips ref={keyTips} blocked={menuDisabled} jump={jumpByKeyTip} />
    <div className="workspace-progress-slot" hidden={!(busy || resolvingVariant || openingLinked)}>
      {(busy || resolvingVariant || openingLinked) && <Progress style={{ inlineSize: '100%' }} label={openingLinked ? 'Opening project' : resolvingVariant ? 'Resolving variants' : 'Working'} />}
    </div>
    <div className="workspace-top">
      <nav aria-label="Skip links" className="workspace-skip-links sr-only focus-within:not-sr-only">
        <ButtonLink size="small" href="#token-grid" onClick={event => {
          event.preventDefault();
          focusTokenArea('token-grid');
        }}>Skip to token grid</ButtonLink>
        {view === 'tokens' ? <>
          {treeVisible && <ButtonLink size="small" href="#groups">Skip to groups</ButtonLink>}
          {inspectorOpen && <ButtonLink size="small" href="#token-inspector">Skip to token details</ButtonLink>}
        </> : <ButtonLink size="small" href={managementSkip.href}>
          {managementSkip.label}
        </ButtonLink>}
      </nav>
      <header className="workspace-header">
        <CommandBar menus={menus} />
        <input ref={changesInput} type="file" accept=".json,.patch,application/json,text/plain" hidden onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void loadChangeFile(file);
          event.target.value = '';
        }} />
        <div className="workspace-review">
          {submittedUrl && !dirty ? <ButtonLink size="xsmall" variant="filled" color="tertiary" href={submittedUrl} target="_blank" rel="noreferrer"
            aria-label="View pull request">View pull request</ButtonLink> :
            <Button size="xsmall" variant="filled" color="tertiary" disabled={menuDisabled || (!changeAlert && (!dirty || !hasChanges))} onClick={manageChanges}
              data-key-tip="R">Review changes</Button>}
        </div>
      </header>

      {linkedProposal && <div className="workspace-proposal">
        <p className="me-auto">Linked changes apply to matching tokens in this project.</p>
        <Button variant="text" disabled={busy} onClick={() => setLinkedProposal('')}>Dismiss</Button>
        <Button size="small" disabled={busy || !!draft} onClick={() => { void reviewLinkedProposal(); }}>Review linked changes</Button>
      </div>}
    </div>
    {desktop ? <NavigationRail label="Foundry" className="workspace-rail" width="default"
      footer={<IconButton label={themeLabel} title={themeLabel} onClick={toggleTheme}>
        {dark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
      </IconButton>}>{navigationItems}</NavigationRail> :
      <NavigationBar label="Foundry" className="workspace-rail">{navigationItems}</NavigationBar>}
    {loadingLinked && view !== 'workspace' && <main aria-label={openingLinked ? 'Opening project' : 'Project'} aria-busy={openingLinked} className="workspace-management" />}
    {view === 'workspace' && <main id="workspace-management" tabIndex={-1} className="workspace-management" aria-label="Project settings">
      <div className="workspace-management-content">
        <header className="workspace-management-header">
          <div className="project-title-group"><IconButton label="Back to projects" title="Back to projects" size="small" onClick={() => { void closeProject(); }}><ArrowLeft /></IconButton>
            <h2>{projectLabel}</h2><WorkspaceName shared={shared} currentName={data.name} renameLocal={name => {
              const updated = { ...openWorkspace(name, projectSources(name, data.files)), baseline: data.baseline };
              setHistory(previous => ({ past: [...previous.past.slice(-49), snapshot(data)], future: [] }));
              setData(updated);
              setDirty(workspaceChanges(updated).length > 0);
            }} disabled={menuDisabled} />
          </div>
        </header>
        <div className="card-group">
          <div className="project-destinations">
          {loadingLinked ? null : <WorkspaceStatus shared={shared} disabled={menuDisabled} start={() => setSharedWanted(wanted => new Set(wanted).add(workspaceId))} />}
          <ProjectConnection name="Folder" label="Project folder"
            summary={folderTarget ? `${folderTarget.handle.name} · ${folderState === 'verified' ? 'Verified on disk' : folderState === 'checking' ? 'Checking…' : folderState === 'failed' ? "Couldn't check folder" : 'Needs review'}` : recoveredFolder ? `${folderLocation?.name ?? 'Saved folder'} · Access needed` : 'Not connected'}
            actions={window.showDirectoryPicker ? <>
              {folderTarget && <><IconButton size="small" label="Check for updates" title="Check folder updates" loading={folderState === 'checking'} disabled={menuDisabled || folderState === 'checking'} onClick={() => { void refreshFolder(); }}><RefreshCw /></IconButton><Button size="small" disabled={menuDisabled} onClick={saveCurrentProject}><Download />Save</Button></>}
              {!folderTarget && recoveredFolder && <Button variant="outlined" size="small" disabled={menuDisabled} onClick={() => { void chooseFolderDestination(true, rememberedLocations.current.folder); }}>Reconnect</Button>}
              {folderTarget || recoveredFolder ? <CommandMenu label="Folder actions" icon={<MoreHorizontal />} disabled={menuDisabled} sections={[
                [{ label: recoveredFolder ? 'Choose folder…' : 'Change folder…', icon: <FolderOpen />, run: () => { void chooseFolderDestination(recoveredFolder, undefined); } }],
                [{ label: 'Disconnect folder', icon: <X />, run: () => { void removeFolder(); } }],
              ]} /> : <Button variant="outlined" size="small" disabled={menuDisabled} onClick={() => { void chooseFolderDestination(false); }}><FolderPlus />Connect</Button>}
            </> : <Button variant="text" size="small" disabled={menuDisabled} onClick={() => downloadProject(data)}>Download project</Button>}>
            <p className="copy-small tone-supporting">Reads and writes project files directly.</p>
            {!window.showDirectoryPicker && <p className="copy-small tone-supporting">This browser can open folder copies, but writing to a folder requires File System Access.</p>}
          </ProjectConnection>
          {Connector
            ? <Connector presentation="workspace" disabled={menuDisabled} canReplace={confirmReplace} connect={openRepository}
              checking={repositoryOperation?.client === workspaceId && repositoryOperation.phase === 'checking'}
              paths={destinationFiles.map(file => file.path)} connection={saveTarget?.kind === 'pull-request' ? saveTarget.connection : undefined} check={checkRepository} publish={() => { void reviewForSave(); }}
              attach={connection => attachPrepared({ kind: 'pull-request', connection }, connection.workspace.files, connection.root)} />
            : <Card variant="outlined" as="section" headline="GitHub" headlineAs="h3" supporting="Available in the hosted editor." />}
          </div>
          {!loadingLinked && <section ref={sourceManagement}><SourceBrowser data={data} disabled={menuDisabled} open={file => setSourceLocation({ file, path: [] })} action={setSourceFileAction} /></section>}
        </div>
      </div>
    </main>}
    {view === 'figma' && !loadingLinked && <FigmaWorkspace key={'figma:' + workspaceId} shared={shared} disabled={menuDisabled} ensureShared={ensureShared}
      changes={document => { setIncomingReview(document ? shared.view?.incoming.find(item => item.document === document)?.id ?? '' : ''); setView('changes'); }}
      removed={document => { setIncomingDrafts(entries => entries.filter(entry => entry.workspace !== shared.view?.id || entry.document !== document)); if (shared.view?.incoming.some(item => item.document === document && item.id === incomingReview)) setIncomingReview(''); }} downloadSnapshot={async () => {
        await nextFrame();
        const bundle = await figmaBundle(data);
        download('foundry-figma.json', JSON.stringify(bundle, null, 2), 'application/json');
        setStatus('Open foundry-figma.json in the Figma plugin.');
    }} />}
    {view === 'changes' && !loadingLinked && <WorkspaceChanges key={'changes:' + workspaceId} shared={shared} saveMode={saveMode} repositoryName={sharedInput.repository?.repository} hasReview={!!sharedChoices.length} files={fileChanges} tokens={changedTokens} totalFiles={data.files.length} disabled={menuDisabled} review={reviewForSave} discard={() => { void discardAllChanges(); }} discardFile={discardFile} discardToken={discardToken} reconcile={() => setSharedConflictOpen(true)} resumeSave={resumeRepositorySave}
      incoming={incomingReview} setIncoming={setIncomingReview} retained={incomingDrafts} remember={rememberIncoming} forget={forgetIncoming} prepareInput={prepareIncomingInput} />}
    {sharedConflictOpen && shared.view && <RepositoryConflictReview busy={busy || shared.phase === 'saving'} conflicts={shared.conflicts ?? []} drafts={sharedChoices}
      saveDraft={choice => setSharedChoices(savedChoices => [...savedChoices.filter(item => repositoryChoiceKey(item.id) !== repositoryChoiceKey(choice.id)), choice])}
      discardDraft={choice => setSharedChoices(savedChoices => savedChoices.filter(item => repositoryChoiceKey(item.id) !== repositoryChoiceKey(choice.id)))}
      resumeInput={earlierWorkspaceInput} error={shared.problem ?? ''} close={() => setSharedConflictOpen(false)} apply={choices => { void resolveWorkspaceChoices(choices); }} title="Resolve workspace changes" remoteLabel="Workspace" />}
    {view === 'variants' && !loadingLinked && <main id="workspace-variants" tabIndex={-1} className="workspace-management" aria-labelledby="workspace-variants-title">
      <div className="workspace-variant-management">
        <header className="workspace-management-header">
          <h2 id="workspace-variants-title" tabIndex={-1} ref={variantsHeading}>Variants</h2>
          <Button size="xsmall" variant="text" disabled={menuDisabled} onClick={() => {
            setView('tokens');
            requestAnimationFrame(() => workspacePane.current?.querySelector<HTMLElement>('[data-workspace-group-title]')?.focus());
          }}>Back to tokens</Button>
        </header>
        {!activeResolver && <section className="grid justify-items-start gap-space150">
          <p className="copy-body tone-supporting">Set up variants to resolve different values for the same tokens, such as light and dark.</p>
          <Button size="small" data-key-tip="C" disabled={menuDisabled} onClick={setUpVariants}>Set up variants</Button>
        </section>}
        {activeResolver && resolvers.length > 1 && <Select label="Variant configuration" disabled={editingBlocked} value={activeResolver.path} onChange={event => { setResolverFile(event.target.value); setPrimary({}); setSecondary({}); setEditingSet(undefined); setComparing(false); setVariantEdit(undefined); clearSelection(); }}>
          {resolvers.map(resolver => <SelectOption key={resolver.path} value={resolver.path}>{resolver.path}</SelectOption>)}
        </Select>}
        {!resolution && activeVariant.pending && <div className="workspace-loading-center"><Loading label="Loading variant configuration" /></div>}
        {!resolution && activeVariant.error && <Alert variant="destructive"><AlertDescription>{activeVariant.error}</AlertDescription></Alert>}
        {model && resolution && resolutionData && !!model.modifiers.size && <section aria-label="Compare variants" className="resolver-section">
          <div className="flex flex-wrap items-center justify-between gap-space100">
            <h3>Variant comparison</h3>
            <Button size="xsmall" variant="text" data-key-tip="C" disabled={menuDisabled} onClick={() => setComparing(!comparing)}>
              {comparing ? 'Close comparison' : 'Compare variants'}
            </Button>
          </div>
          {comparing && <>
            <div className="flex flex-wrap gap-space200">
              <ContextInputs model={model} disabled={editingBlocked} label="Preview" inputs={primary} update={setPrimary} />
              <ContextInputs model={model} disabled={editingBlocked} label="Compare with" inputs={secondary} update={setSecondary} />
            </div>
            {alternativeData ? <VariantComparison current={resolutionData} alternative={alternativeData} inspect={path => {
              setEditingSet('');
              setGroup(parentPath(path));
              clearTokenSearch();
              setOnlyUnresolved(false);
              const start = resolution.graph.groups.get(parentPath(path))?.start ?? 0;
              setPage(Math.max(0, Math.floor((tokenRowIndex(resolution.graph, path) - start) / pageSize)));
              resetScroll();
              setView('tokens');
              openInspector(path);
            }} /> : <div className="workspace-loading-center"><Loading label="Preparing comparison" /></div>}
          </>}
        </section>}
        {activeResolver && modelData && resolutionData && variantScope && <ResolverPane key={activeResolver.path} workspace={workspaceData} file={activeResolver.path} disabled={menuDisabled} current={resolutionData} model={modelData} alternative={alternativeData}
          scope={variantScope}
          prepareReview={async (pending, scope) => {
            setBusy(true);
            try {
              return await runWorkspaceReview({ kind: 'resolver', workspace: data, draft: pending, scope });
            } finally {
              setBusy(false);
            }
          }} editSource={setSourceLocation} reviewing={!!review} review={(next, onApply, focusAfterApply) => {
            afterReviewApplied.current = () => {
              onApply?.();
              resolverFocusAfterApply.current = focusAfterApply ?? null;
            };
            setError('');
            setReview(next);
          }} />}
      </div>
    </main>}
    <WorkspacePanes hidden={view !== 'tokens' || loadingLinked} groupsOpen={treeVisible} inspectorOpen={inspectorOpen} grid={grid} groups={
      <aside id="groups" tabIndex={-1} aria-label="Groups" hidden={!treeVisible} className="workspace-sidebar" onCopy={event => copySelection(event, true)} onPaste={pasteSelection}>
        <div className="workspace-sidebar-heading">
          <h2 className="me-auto min-w-0 truncate copy-body copy-emphasis" title="Token groups"><span data-key-tip="G">Groups</span></h2>
          <GroupActions path={displayedGroup} disabled={menuDisabled || !folder.definitions.size} variant={!!current}
            authored={canCreate} addGroupValue={canAddGroupValue ? () => create(false, '$root') : undefined}
            metadata={() => setMetadataLocation({ kind: 'group', path: group })} create={() => create(true)}
            rename={() => setRelocate({ paths: [group], operation: 'rename' })}
            move={() => setRelocate({ paths: [group], operation: 'move' })}
            duplicate={() => setRelocate({ paths: [group], operation: 'duplicate' })}
            copy={() => copyPaths([group])} paste={() => { void pasteIntoGroup(group); }}
            remove={() => deletePaths([group])} />
        </div>
        <fieldset disabled={!!draft || busy || variantDirty}>
          <FolderTree key={data.name} ref={groupsTree} rootLabel={editingLabel ? 'All in ' + editingLabel : 'All tokens'} groups={graph.groups} current={displayedGroup} select={goToGroup} independentExpansion initiallyExpanded={initiallyExpanded} />
        </fieldset>
      </aside>
    } inspector={
      <SideSheet id="token-inspector" tabIndex={-1} hidden={!inspectorOpen} variant="detached" className="workspace-inspector"
        title="Token details" onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) closeInspector(); }}
        footer={inspectorOpen && inspectorInitial && <div ref={setInspectorFooter} />}
        headerAction={<IconButton ref={inspectorCloseButton} size="xsmall" label="Close inspector" disabled={busy} onClick={closeInspector}><X aria-hidden="true" /></IconButton>}>
        {inspectorOpen && resolution && alternative && selected && <section aria-label="Compared values" className="margin-bottom-space200 grid min-w-0 gap-space100">
          <h3 className="copy-body copy-emphasis">Compared values</h3>
          {[{ label: variantLabel(resolution), result: resolution, side: 'Active' },
            { label: variantLabel(alternative), result: alternative, side: 'Compared' }].map(({ label, result, side }) => {
            const origin = winningOrigins(result, selected).at(-1);
            return <div key={side} className="grid min-w-0 gap-space50 rounded-md border pad-space100 copy-body">
              <span>{side} · {label}</span>
              {result.graph.tokens.has(selected) ? <TokenValue value={result.graph.resolved.get(selected)} swatch wrap /> : <span>Not in this variant</span>}
              {origin && <span className="wrap-anywhere copy-small tone-supporting">{labelOrigin(origin)}</span>}
            </div>;
          })}
          {alternative.graph.tokens.has(selected) && <Button size="xsmall" variant="text" disabled={menuDisabled} onClick={() => {
            setPrimary(secondary); setSecondary(primary); setVariantEdit(undefined);
          }}>{editModel ? 'Make compared variant active' : 'Edit compared variant'}</Button>}
        </section>}
        {inspectorOpen && (inspectorInitial ? <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-space200" key={selected}>
          <div className="flex min-w-0 items-center justify-between gap-space100">
            <code title={selected} className="wrap-anywhere">{tokenDisplayName(selected)}</code>
            <IconButton size="xsmall" label="Copy token path" title="Copy token path" onClick={() => copyTokenPath(selected)}><Copy aria-hidden="true" /></IconButton>
          </div>
          {current && (definitionEdit?.origin ?? winner) && <p className="copy-body copy-emphasis">
            {definitionEdit?.insert ? 'Adding override for ' : 'Editing '}{variantEdit ? originName(variantEdit.origin) : editingLabel ?? originName(requireValue(winner, 'token definition'))}
          </p>}
          {inspected?.inheritedFrom && <div className="grid gap-space50 copy-small tone-supporting">
            <p className="wrap-anywhere">Inherited from {inspected.inheritedFrom.path} · {inspected.inheritedFrom.file}</p>
            <Button variant="text" size="xsmall" className="justify-self-start" disabled={menuDisabled}
              onClick={() => { if (inspected.inheritedFrom) jump(inspected.inheritedFrom.path); }}>Go to source token</Button>
          </div>}
          {!inspected?.inheritedFrom && inspected?.overrides && <p className="wrap-anywhere copy-small tone-supporting">
            Overrides {inspected.overrides.path} · {inspected.overrides.file}
          </p>}
          {inspected?.deprecated && <p className="wrap-anywhere copy-small">Deprecated{typeof inspected.deprecated === 'string' ? ' · ' + inspected.deprecated : ''}</p>}
          {current ? <>
            <div className="grid gap-space50 copy-body">
              {!editModel && <>
                <p className="copy-emphasis">{winner?.modifier ? winner.context + ' override' : 'Shared value'}</p>
                <TokenValue value={graph.resolved.get(selected)} swatch={inspected?.type === 'color'} wrap />
              </>}
              {activeValueGraph?.tokens.has(selected) && <div>
                <p className="copy-emphasis">{resolvedHeading}</p>
                <TokenValue value={activeValueGraph.resolved.get(selected)} swatch wrap />
              </div>}
            </div>
            {editModel && winner && !definitionEdit && <p className="wrap-anywhere copy-small tone-supporting">Defined in {originName(winner)}</p>}
            <div className="flex flex-wrap gap-space50">
              {sharedOrigin && (!editModel || !!inspected?.inheritedFrom) && <Button size="xsmall" variant="tonal" disabled={menuDisabled}
                onClick={() => { setError(''); setVariantEdit({ path: selected, origin: sharedOrigin }); }}>{editModel ? 'Edit definition' : 'Edit shared value'}</Button>}
              {!editModel && winner?.modifier && <Button size="xsmall" variant="tonal" disabled={menuDisabled}
                onClick={() => { setError(''); setVariantEdit({ path: selected, origin: winner }); }}>Edit {winner.context} override</Button>}
              {overrideTargets.map(origin => <Button key={origin.modifier} size="xsmall" variant="text" disabled={menuDisabled}
                onClick={() => { setError(''); setVariantEdit({ path: selected, origin, insert: true }); }}>Override for {origin.context}</Button>)}
            </div>
            {definitionEdit && variantValue !== undefined && <>
              <Disclosure label="Definition details" className="copy-small" aria-label="Editing definition">
                <span className="wrap-anywhere">{labelOrigin(definitionEdit.origin)}</span>
                <code className="wrap-anywhere">{serializeTokenPointer(definitionEdit.origin.file, definitionEdit.origin.file, definitionEdit.origin.parts)}</code>
              </Disclosure>
              <TokenEditForm footer={inspectorFooter} key={JSON.stringify(definitionEdit)} valueOnly={!editModel} definition={!!editModel}
                initialDraft={variantDirty && variantDraft ? variantDraft : { ...inspectorInitial, type: editModel ? declaredType : variantType,
                  original: variantValue, value: displayInput(variantType, variantValue),
                  originalDescription: definitionDescription, description: definitionDescription }}
              graph={referenceGraph ?? graph} inspectorActive={variantDirty} busy={busy || resolvingVariant || definitionResolution.pending} onEdit={() => setVariantDirty(true)} onDraftChange={setVariantDraft}
              cancel={() => { setVariantEdit(undefined); setVariantDirty(false); setError(''); }} error={error} commit={commitVariant} /></>}
            {!!origins.length && <Disclosure label="Where this value comes from" className="copy-small">
              <ul className="margin-top-space50 grid gap-space50">{origins.toReversed().map((origin, index) => {
                const label = (index === 0 ? 'Current value' : 'Earlier value') + ' · ' + labelOrigin(origin);
                return <li key={JSON.stringify([origin, index])} className="flex min-w-0 items-center justify-between gap-space50">
                  <span className="min-w-0 wrap-anywhere">{label}</span>
                  <IconButton size="xsmall" label={'Open source for ' + label} title="Open source" disabled={busy} className="shrink-0"
                    onClick={() => setSourceLocation({ file: origin.file, path: origin.parts, ...(variantScope ? { resolver: variantScope } : {}) })}>
                    <ArrowUpRight aria-hidden="true" />
                  </IconButton>
                </li>;
              })}</ul>
            </Disclosure>}
          </> : <>
            {inspected && <div className="wrap-anywhere copy-small">
              <p>{(graph.definitions.get(selected)?.length ?? 1) > 1 ? graph.issues.has(selected) ? 'Choose a source definition:' : 'Updates all source definitions:' : 'Definition in'}</p>
              {(graph.definitions.get(selected) ?? [inspected]).map(token => <p key={token.file}>
                <Button variant="text" size="xsmall" onClick={() => setSourceLocation({ file: token.file, path: [] })}>{token.file}</Button>
              </p>)}
            </div>}
            <TokenEditForm footer={inspectorFooter} initialDraft={inspectorDraft ?? inspectorInitial} graph={graph} busy={busy || resolvingVariant || !!draft && !inspectorDraft} onDraftChange={setDraft}
            inspectorActive={!!inspectorDraft} onEdit={() => setDraft(inspectorInitial)} cancel={() => cancel(false)} error={inspectorDraft ? error : ''}
            commit={commit} />
          </>}
          {referenceGraph && <ReferenceDetails path={selected} data={referenceData} jump={jumpToToken} disabled={menuDisabled} />}
        </div> : !selected || !alternative ? <p className="workspace-inspector-empty">Select a token to see its details.</p> : null)}
      </SideSheet>
    }>
      <main ref={workspacePane} id="token-library" tabIndex={-1} aria-label="Token library" className="workspace-main @container/grid" onCopy={copySelection} onPaste={pasteSelection}>
        <section aria-label="Token commands" className="workspace-tools">
          {resolvingVariant && <output className="block pad-inline-space150 pad-block-space50 copy-body tone-supporting">Resolving variant…</output>}
          {(activeVariant.error || comparisonVariant.error || setResolution.error) && <Alert variant="destructive"><AlertDescription>
            {activeVariant.error || comparisonVariant.error || setResolution.error}
          </AlertDescription></Alert>}

          <section id="token-controls" tabIndex={-1} aria-label="Token controls" className="workspace-heading">
            <IconButton size="xsmall" label={treeLabel} title={treeLabel} data-key-tip={treeVisible ? undefined : "G"} data-key-tip-label="Show Groups" aria-controls="groups" aria-expanded={treeVisible}
              disabled={menuDisabled} onClick={toggleTree}>{treeIcon}</IconButton>
            <div className="workspace-path flex min-w-0 items-center gap-space50">
              <h2 data-workspace-group-title data-key-tip="C" data-key-tip-label="Token controls" tabIndex={-1} title={displayedGroup || 'All tokens'}>
                {parentPath(displayedGroup) && <span className="workspace-ancestors">{parentPath(displayedGroup).split('.').join(' / ')} / </span>}
                <span className="workspace-group-name">{leafName(displayedGroup) || editingLabel || 'All tokens'}</span>
              </h2>
              {!activeResolver && <Button className="shrink-0" size="xsmall" variant="text"
                disabled={menuDisabled} onClick={setUpVariants}>Set up variants</Button>}
            </div>
            <TextField
              ref={tokenSearch}
              type="search"
              data-key-tip="S"
              label="Search tokens"
              aria-label="Search tokens in group"
              leading={<Search aria-hidden="true" />}
              containerClassName="workspace-search"
              title={group ? 'Search in ' + group : 'Search all tokens'}
              trailing={query ? (
                <IconButton size="xsmall" label="Clear token search" disabled={menuDisabled}
                  onClick={() => {
                    if (tokenSearch.current) tokenSearch.current.value = '';
                    searchTokens('');
                    tokenSearch.current?.focus();
                  }}><X aria-hidden="true" /></IconButton>
              ) : undefined}
              disabled={menuDisabled}
              onChange={event => searchTokens(event.currentTarget.value)}
            />
            {model && <div className="workspace-variant-controls">
              <ChipSelect label="Editing set" selectedLabel={'Edit set · ' + (editingLabel || 'All tokens')}
                value={setName ?? editChoice?.value ?? ''} disabled={editingBlocked} onChange={event => {
                  setEditingSet(event.target.value); setGroup(''); clearSelection(); resetScroll();
                }}>
                <SelectOption value="">All tokens</SelectOption>
                {[...model.sets.keys()].map(name => <SelectOption key={name} value={name}>{name}</SelectOption>)}
                {editChoices.map(({ modifier, options }) => <optgroup key={modifier.name} label={modifier.name}>
                  {options.map(({ value, name }) => <SelectOption key={value} value={value}>{name}</SelectOption>)}
                </optgroup>)}
              </ChipSelect>
              {model.modifiers.size ? <ContextInputs model={model} disabled={editModel ? busy : editingBlocked} label="Preview"
                inputs={primary} update={value => {
                  setPrimary(value);
                  if (!editModel) clearSelection(true);
                }} /> : <Button size="xsmall" variant="text" disabled={menuDisabled} onClick={manageVariants}>Add variant options</Button>}
              {!!(resolution?.errors.length || model.issues.length || alternative?.errors.length) &&
                <Button size="xsmall" variant="text" disabled={menuDisabled} onClick={manageVariants}>Variant issues</Button>}
            </div>}
          </section>
          <div className="workspace-command-row">
            <div className="workspace-filters flex min-w-0 gap-space50">
              {diagnosticsCount > 0 && <Button size="xsmall" variant="text" className="numeric-text"
                disabled={menuDisabled} onClick={() => setDiagnosticsOpen(true)}>
                <AlertCircle aria-hidden="true" /> Issues ({diagnosticsCount})
              </Button>}
              {unresolvedCount > 0 && <Button size="xsmall" className="numeric-text" variant={showOnlyUnresolved ? 'tonal' : 'outlined'}
                pressed={showOnlyUnresolved} disabled={menuDisabled} onClick={() => {
                  setOnlyUnresolved(!showOnlyUnresolved);
                  setPage(0);
                  select('');
                  resetScroll();
                }}><AlertCircle aria-hidden="true" /> Unresolved ({unresolvedCount})</Button>}
              {!!current && checked.size > 0 && !bulkable && <span className="copy-small tone-supporting">Select editable definitions for bulk changes.</span>}
            </div>
            <fieldset className="workspace-actions" aria-label="Edit selected tokens">
              <div className="workspace-command-set" role="toolbar" aria-label="Edit selected token fields"
                data-roving-buttons="bulk" data-key-tip="B" data-key-tip-label="Bulk edit">
                {editActions.map(({ action, caption, icon, label, run }) => <Button key={action} size="xsmall"
                  data-toolbar-tip={action === 'type' ? 'T' : caption.charAt(0)}
                  variant={checked.size && suggestedEdit === action ? 'tonal' : 'text'} aria-label={label} title={checked.size ? label + ' · ' + selectedTokenLabel : label}
                  disabled={menuDisabled || !checked.size || !bulkable}
                  onClick={event => { bulkTrigger.current = event.currentTarget; run(); }}>
                  {icon} {caption}
                </Button>)}
              </div>
              <div className="workspace-command-set" role="toolbar" aria-label="Move, duplicate or delete selected tokens"
                data-roving-buttons="bulk" data-key-tip="M" data-key-tip-label="Move, duplicate or delete">
                {structureActions.map(({ caption, icon, label, run }) => <Button key={caption} size="xsmall" variant="text"
                  data-toolbar-tip={caption === 'Duplicate' ? 'U' : caption === 'Delete' ? 'X' : 'M'}
                  disabled={menuDisabled || !checked.size || !bulkable} title={label} onClick={run}>
                  {icon} {caption}
                </Button>)}
              </div>
            </fieldset>
            <div className="workspace-token-actions" role="toolbar" aria-label="Token actions" data-roving-buttons>
              <Button size="xsmall" variant="text" ref={detailsButton} data-key-tip="D" data-key-tip-label="Edit token" aria-label="Edit token" title="Edit token"
                aria-controls="token-inspector" aria-expanded={inspectorOpen} disabled={menuDisabled}
                onClick={showInspector}><Pencil aria-hidden="true" /><span className="workspace-edit-label">Edit token</span></Button>
              <Button size="xsmall" variant="filled" data-key-tip="N" disabled={menuDisabled || !(current ? sourceChoices.size : folder.files.size)} onClick={() => create(false)}>
                <Plus aria-hidden="true" /> New token
              </Button>
            </div>
          </div>
        </section>
        <div ref={grid} aria-busy={busy || resolvingVariant} className="min-h-0 flex-1 [&>[data-slot=table-container]]:h-full [&>[data-slot=table-container]]:overflow-auto">
          {!librarySources.length && !resolvers.length && <section className="project-empty grid gap-space150" aria-label="Start project">
            <h2 className="copy-body copy-emphasis">Add tokens to {data.name}</h2>
            <div className="flex flex-wrap gap-space100">
              <Button size="small" disabled={menuDisabled} onClick={() => { fileIntent.current = 'add'; fileInput.current?.click(); }}>Import files</Button>
              <Button variant="outlined" size="small" disabled={menuDisabled} onClick={() => setSourceFileAction({ kind: 'create' })}>New source file</Button>
            </div>
          </section>}
          {editModel && !current ? (setResolution.error ? <output className="block pad-space200 copy-body">{setResolution.error}</output> : <div className="workspace-loading-center"><Loading label="Loading token definitions" /></div>) :
          <TokenGrid narrow={!desktop} variant={!!current} data={gridData}
            {...{ previewLabel, resolvedHeading }} group={displayedGroup}
            {...{ gridSelection, draft, setDraft, error }} {...gridActions} busy={busy || resolvingVariant} />}
        </div>
        <footer className="workspace-table-footer" data-snackbar-avoid="">
          <span>{rowCount.toLocaleString('en')} {rowCount === 1 ? 'token' : 'tokens'}</span>
          {draft && !draft.create && draft.mode === 'inline' && error ?
            <output id="inline-edit-error" role="alert" className="tone-error">{error}</output> :
            <output>{busy ? 'Working…' : dirty ? shared.draftSaved ? 'Draft changes' : 'Unsaved changes' : ''}</output>}
          {!loadingLinked && (
            <div className="workspace-footer-end">
              {pages > 1 && !alternative && <div className="workspace-pagination">
                <IconButton size="xsmall" label="Previous page" disabled={shownPage === 0 || !!draft}
                  onClick={() => { setPage(shownPage - 1); select(''); resetScroll(); }}><ChevronLeft aria-hidden="true" /></IconButton>
                <span>Page {shownPage + 1} of {pages}</span>
                <IconButton size="xsmall" label="Next page" disabled={shownPage + 1 === pages || !!draft}
                  onClick={() => { setPage(shownPage + 1); select(''); resetScroll(); }}><ChevronRight aria-hidden="true" /></IconButton>
              </div>}
              <div className="workspace-selection-count">
                <span aria-live="polite" className="numeric-text">
                  {checked.size > 0 && <>{selectionCount} selected{hiddenChecked > 0 && ` · ${hiddenChecked} not shown`}</>}
                </span>
                <span className="workspace-clear-selection" data-empty={checked.size === 0 || undefined}>
                  <IconButton size="xsmall" label="Clear selection" title="Clear selection" disabled={menuDisabled || checked.size === 0}
                    onClick={clearCheckedSelection}><X aria-hidden="true" /></IconButton>
                </span>
              </div>
            </div>
          )}
        </footer>
      </main>
    </WorkspacePanes>
    <footer ref={workspaceFooter} className="workspace-footer" data-snackbar-avoid="">
      <div className="workspace-footer-identity">
        <Button
          variant="text"
          size="xsmall"
          className="workspace-document"
          data-workspace-name
          title={projectLabel}
          disabled={menuDisabled}
          onClick={() => {
            setView('workspace');
          }}
        >
          {projectLabel}
        </Button>
        <span aria-hidden="true">·</span>
        <WorkspaceFooterStatus phase={shared.phase} connected={!!shared.view} loading={openingLinked} localState={localSave?.state}
          view={shared.view} gitEnabled={!!Connector} repository={sharedInput.repository} dirty={hasChanges}
          stale={revisionReview === 'stale' || !!repositoryReview}
          operation={repositoryOperation?.client === workspaceId ? repositoryOperation : undefined}
          folderState={folderState}
          folderDirty={folderDirty}
          folder={folderTarget ? 'opened' : recoveredFolder ? 'reconnect' : undefined} />
      </div>
    </footer>
    {newResolver && <VariantSetupDialog workspace={data} files={librarySources.map(file => file.path)}
      root={saveTarget?.kind === 'pull-request' ? saveTarget.connection.root : undefined}
      reviewing={!!review} close={() => setNewResolver(false)} create={(file, text) => {
        const next = reviewCreateSource(data, file, text);
        afterReviewApplied.current = () => {
          setNewResolver(false); setView('tokens'); setResolverFile(file); setEditingSet(undefined);
        };
        setReview(next);
      }} />}
    <ActionDialog open={importChanges} busy={busy} title="Import token changes" onOpenChange={(open) => {
      if (!busy && !open) { setImportChanges(false); setError(''); }
    }} description="Choose JSON changes or a .patch file. Review the changes before applying them."
      actions={<Button disabled={busy} onClick={() => changesInput.current?.click()}>Choose file…</Button>}>
      {importChanges && error && <Alert variant="destructive"><AlertDescription className="scroll-list-md overflow-auto whitespace-pre-wrap">{error}</AlertDescription></Alert>}
    </ActionDialog>
    <ActionDialog open={!!replacePrompt} title="Leave this project?"
      description="You have unfinished edits in this project. Save or download a recovery copy before continuing."
      onOpenChange={open => { if (!open && replacePrompt) { const cancelFn = replacePrompt.cancel; setReplacePrompt(undefined); cancelFn?.(); } }}
      actions={<>
        <Button variant="text" onClick={() => { const cancelFn = replacePrompt?.cancel; setReplacePrompt(undefined); cancelFn?.(); }}>Keep editing</Button>
        <Button onClick={() => { const proceed = replacePrompt?.proceed; setReplacePrompt(undefined); proceed?.(); }}>Discard changes</Button>
      </>}
    />
    <ActionDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} title="Keyboard shortcuts"
      description="Tap Alt, then press the letters shown on screen. Use Command in place of Ctrl on macOS.">
      <div className="grid gap-space200 copy-body">
        <section className="grid gap-space100">
          <h3 className="token-editor-section-title">Project</h3>
          <dl className="shortcut-list grid gap-space100">
            <div><dt className="copy-emphasis">Alt, then T / V / W / 4 / 5</dt><dd>Open Tokens, Variants, Project, Changes, or Figma.</dd></div>
            <div><dt className="copy-emphasis">Alt, then C / G / S</dt><dd>Focus token controls, groups, or token search from Tokens.</dd></div>
            <div><dt className="copy-emphasis">Alt, then F / E / I / K</dt><dd>Open File, Edit, View, or Help.</dd></div>
            <div><dt className="copy-emphasis">Alt, then B / M / D / N / R / H</dt><dd>Show bulk edit or move and delete commands, edit or create a token, review changes, or open group actions. Available keys follow the current view.</dd></div>
          </dl>
        </section>
        <section className="grid gap-space100">
          <h3 className="token-editor-section-title">Menus and toolbars</h3>
          <dl className="shortcut-list grid gap-space100">
            <div><dt className="copy-emphasis">Tab / Shift + Tab</dt><dd>Move to the next or previous control group.</dd></div>
            <div><dt className="copy-emphasis">Left / Right</dt><dd>Move across a toolbar or the top menus.</dd></div>
            <div><dt className="copy-emphasis">Up / Down</dt><dd>Move through menu items or the navigation rail. Down also opens a focused top menu.</dd></div>
            <div><dt className="copy-emphasis">Home / End</dt><dd>Go to the first or last item in a menu or toolbar.</dd></div>
            <div><dt className="copy-emphasis">Enter / Space or a displayed letter</dt><dd>Activate a menu item. Escape closes the menu.</dd></div>
            <div><dt className="copy-emphasis">Escape from Tokens controls</dt><dd>Return to the last focused grid cell.</dd></div>
          </dl>
        </section>
        <section className="grid gap-space100">
          <h3 className="token-editor-section-title">Token grid</h3>
          <dl className="shortcut-list grid gap-space100">
            <div><dt className="copy-emphasis">Arrows / Ctrl + Arrows</dt><dd>Move between cells or jump to an edge of the visible grid.</dd></div>
            <div><dt className="copy-emphasis">Home / End</dt><dd>Jump to the first or last column. Add Ctrl to jump to the first or last cell on the page.</dd></div>
            <div><dt className="copy-emphasis">Space / Ctrl + Space / Shift + Space</dt><dd>Toggle the row with Space or Ctrl + Space. Shift + Space checks just that row.</dd></div>
            <div><dt className="copy-emphasis">Shift + Up / Down</dt><dd>Extend the checked range. Add Ctrl to extend to the first or last visible row.</dd></div>
            <div><dt className="copy-emphasis">Ctrl + A / Escape</dt><dd>Check all rows on the current page or clear the selection.</dd></div>
            <div><dt className="copy-emphasis">Enter / F2</dt><dd>Edit the focused cell. Enter or Tab applies an inline edit and moves forward. Shift reverses direction. Escape cancels.</dd></div>
            <div><dt className="copy-emphasis">Alt + Shift + Left / Right</dt><dd>Resize the focused column.</dd></div>
            <div><dt className="copy-emphasis">Alt + Down or Shift + F10</dt><dd>Open the focused row’s actions. The Context Menu key also works.</dd></div>
            <div><dt className="copy-emphasis">Ctrl + C / V</dt><dd>Copy or paste tokens in a source workspace.</dd></div>
            <div><dt className="copy-emphasis">Ctrl + Z / Y</dt><dd>Undo or redo. Ctrl + Shift + Z also redoes.</dd></div>
          </dl>
        </section>
        <section className="grid gap-space100">
          <h3 className="token-editor-section-title">Link picker and panes</h3>
          <dl className="shortcut-list grid gap-space100">
            <div><dt className="copy-emphasis">Up / Down</dt><dd>Move between the link picker’s search field and results.</dd></div>
            <div><dt className="copy-emphasis">Enter / Ctrl + Enter</dt><dd>Choose the first matching result from search or apply the selected link.</dd></div>
            <div><dt className="copy-emphasis">Left / Right or Home / End</dt><dd>Adjust a focused pane divider or set it to its minimum or maximum.</dd></div>
          </dl>
        </section>
      </div>
    </ActionDialog>
    {diagnosticsOpen && <DiagnosticsDialog graph={diagnosticGraph} close={() => setDiagnosticsOpen(false)} editSource={setSourceLocation}
      repair={(path, link) => { setView('tokens'); jump(path); if (link && !current) edit(path, 'value', true); else openInspector(path); }}
      sourceFor={(issue, location) => {
        if (!preview || location.file !== model?.file || issue.target.kind === 'source' || issue.offset !== undefined) return location;
        const source = winningOrigins(preview, issue.path).at(-1);
        return source ? { ...location, file: source.file, path: [...source.parts, ...location.path.slice(issue.path.split('.').length)],
          ...(variantScope ? { resolver: variantScope } : {}) } : location;
      }}
      jump={({ kind, path }) => { setView('tokens'); if (kind === 'token') jump(path); else selectGroup(path); }} />}
    {metadataLocation && <MetadataDialog workspace={data} location={metadataLocation} reviewing={!!review}
      close={() => setMetadataLocation(null)} prepare={changes => reviewMetadataChanges(data, metadataLocation.path, changes)}
      review={next => { setError(''); setReview(next); }} />}
    {paste && <PasteDialog workspace={data} entries={paste.entries} group={paste.group}
      reviewing={!!review} close={() => setPaste(null)} review={next => {
        afterReviewApplied.current = () => {
          setPaste(null);
          pastedGroupFocus.current = true;
        };
        setError('');
        setReview(next);
      }} />}
    {bulkEdit && (!model || current) && <BulkEditDialog workspace={data} {...bulkEdit} draft={bulkDraft} setDraft={setBulkDraft} prepareRename={current ? moves => prepareStructure('rename', moves) : undefined}
      {...(variantScope && current ? { scope: { review: variantScope, resolution: current },
        definitions: editingLabel ? [editingLabel] : [...new Set(bulkEdit.paths.flatMap(path => {
          const origin = winningOrigins(current, path).at(-1);
          return origin ? [originName(origin)] : [];
        }))] } : {})}
      reviewing={!!review} close={() => setBulkEdit(null)} review={next => {
        afterReviewApplied.current = () => {
          bulkFocusAfterReview.current = true;
          setBulkEdit(null);
        };
        setError('');
        setReview(next);
      }} />}
    {sourceFileAction && <SourceFileDialog action={sourceFileAction} workspace={data}
      root={saveTarget?.kind === 'pull-request' ? saveTarget.connection.root : ''}
      reviewing={!!review} close={() => setSourceFileAction(null)} review={next => {
        afterReviewApplied.current = () => {
          const destination = next.structure?.paths[0]?.to;
          if (sourceFileAction.kind === 'relocate' && sourceFileAction.file === activeResolver?.path && destination) {
            setResolverFile(destination);
          }
          sourceFocusAfterReview.current = destination ?? (sourceFileAction.kind === 'create'
            ? next.next.files.find(file => !data.files.some(existing => existing.path === file.path))?.path ?? ''
            : '');
          setSourceFileAction(null);
        };
        setError('');
        setReview(next);
      }} />}
    {sourceLocation && <SourceDialog location={sourceLocation} reviewing={!!review} close={() => { setSourceLocation(null); setSourceDraft(undefined); }}
      initialText={sourceDraft?.file === sourceLocation.file ? sourceDraft.text : undefined} onDraftChange={text => setSourceDraft({ file: sourceLocation.file, text })}
      original={requireValue(data.files.find(file => file.path === sourceLocation.file), 'source file').text}
      prepare={(text, signal) => runWorkspaceReview({
        kind: 'source', workspace: data, file: sourceLocation.file, scope: sourceLocation.resolver, text,
      }, signal)} review={next => { setError(''); setReview(next); }} />}
    {relocate && <MoveDialog {...relocate} graph={graph} model={current ? model : undefined} files={data.files} offThread={largeWorkspace} scopeLabel={current ? editingLabel ?? 'All tokens' : undefined} reviewing={!!review} close={() => setRelocate(null)}
      prepare={(moves, target) => current ? prepareStructure(relocate.operation, moves, target) : graph.rows.length >= 1000 ?
        runWorkspaceReview({ kind: 'move', workspace: data, moves, operation: relocate.operation }) :
        relocate.operation === 'duplicate' ? reviewDuplicate(data, moves) : reviewMoves(data, moves, relocate.operation === 'rename')}
      review={pending => {
        afterReviewApplied.current = () => {
          setRelocate(null);
          if (current) {
            const destination = pending.structure?.destination;
            clearSelection(!destination);
            if (destination) {
              const option = destination.layer.option;
              setEditingSet(destination.layer.set ?? (option ? JSON.stringify([option.modifier, option.context]) : ''));
              setGroup(destination.group);
              resetScroll();
            }
          }
        };
        setError('');
        if (pending.structure) pending.structure.title = 'Review ' + pending.structure.title.toLowerCase();
        setReview(pending);
      }} />}
    {draft?.create && <ActionDialog open={!review} busy={busy} title={draft.groupOnly ? 'New group' : draft.name === '$root' ? 'Add group value' : 'New token'}
      description={displayedGroup || 'All tokens'} onOpenChange={(open) => { if (!open && !busy) cancel(); }}>
      <TokenEditForm initialDraft={draft} onDraftChange={setDraft} {...{ graph, busy, cancel, error, commit }} {...(current && model ? { sourceChoices, referenceFile: model.file } : {})} />
    </ActionDialog>}
    <ReviewChanges data={reviewData} {...{ busy, error }} close={closeReview} save={saveReview} onClosed={() => {
      resolverFocusAfterApply.current?.focus();
      resolverFocusAfterApply.current = null;
      const sourcePath = sourceFocusAfterReview.current;
      if (sourcePath !== null) {
        sourceFocusAfterReview.current = null;
        const files = sourceManagement.current?.querySelectorAll<HTMLButtonElement>('[data-source-file]');
        const destination = files && [...files].find(button => button.dataset['sourceFile'] === sourcePath);
        (destination ?? sourceManagement.current?.querySelector<HTMLButtonElement>('[data-new-source]'))?.focus();
      }
      if (pastedGroupFocus.current) {
        pastedGroupFocus.current = false;
        workspacePane.current?.querySelector<HTMLElement>('[data-workspace-group-title]')?.focus();
      }
      if (bulkFocusAfterReview.current) {
        bulkFocusAfterReview.current = false;
        bulkTrigger.current?.focus();
      }
      if (!refocusAfterReview.current) return;
      refocusAfterReview.current = false;
      setFocusRequest(request => request && { ...request });
    }} />
    {repositoryReview && !sourceMoveReview && <RepositoryConflictReview busy={busy} key={repositoryReview.connection.snapshot?.revision ?? 'repository-review'} conflicts={repositoryReview.conflicts} drafts={repositoryReview.choices}
      saveDraft={choice => setRepositoryReview(pending => pending ? { ...pending, choices: [...pending.choices.filter(saved => repositoryChoiceKey(saved.id) !== repositoryChoiceKey(choice.id)), choice] } : pending)}
      discardDraft={choice => setRepositoryReview(pending => pending ? { ...pending, choices: pending.choices.filter(saved => repositoryChoiceKey(saved.id) !== repositoryChoiceKey(choice.id)) } : pending)} error={error}
      close={() => { setFinalReview(repositoryReview.draft); setRepositoryReview(undefined); setError(''); }} apply={reconcileRepository} />}
    {addingSources && <AddSourcesDialog current={data} incoming={addingSources} close={() => setAddingSources(undefined)} apply={choices => {
      try {
        const pending = reviewAddSources(data, addingSources.files, choices);
        setAddingSources(undefined); setReview(pending);
      } catch (failure) {
        if (failure instanceof RepositoryConflicts) {
          setAddingSources(undefined); setFileReview({ kind: 'sources', incoming: addingSources, paths: choices, conflicts: failure.conflicts, drafts: [] });
        } else if (failure instanceof NoChanges) { setAddingSources(undefined); setStatus(failure.message); }
        else setError(errorMessage(failure));
      }
    }} />}
    {fileReview && <RepositoryConflictReview title={fileReview.kind === 'sources' ? 'Reconcile imported tokens' : 'Reconcile imported changes'} remoteLabel="Import" draftLabel="Current" showBaseline={fileReview.kind !== 'sources'}
      description={fileReview.kind === 'sources' ? 'Choose which definitions to keep. Tokens absent from the import remain unchanged.' : 'Both versions changed. Choose which definitions to keep before reviewing the import.'}
      conflicts={fileReview.conflicts} drafts={fileReview.drafts} busy={busy} error={error}
      saveDraft={choice => setFileReview(previous => previous ? { ...previous, drafts: [...previous.drafts.filter(saved => repositoryChoiceKey(saved.id) !== repositoryChoiceKey(choice.id)), choice] } : previous)}
      discardDraft={choice => setFileReview(previous => previous ? { ...previous, drafts: previous.drafts.filter(saved => saved.id !== choice.id) } : previous)}
      close={() => { setFileReview(undefined); setError(''); }} apply={choices => {
        try {
          const pending = fileReview.kind === 'sources' ? reviewAddSources(data, fileReview.incoming.files, fileReview.paths, choices) : reviewChangeFile(data, fileReview.text, fileReview.format, choices);
          setFileReview(undefined); setReview(pending); setError('');
        } catch (failure) {
          if (failure instanceof RepositoryConflicts) setFileReview({ ...fileReview, conflicts: failure.conflicts });
          else if (failure instanceof NoChanges) { setFileReview(undefined); setStatus(failure.message); }
          else setError(errorMessage(failure));
        }
      }} />}
    {sourceMoveReview && <SourceRenamesDialog key={sourceMoveReview.questions.map(question => question.id).join('|')} questions={sourceMoveReview.questions} choices={sourceMoveReview.choices} busy={busy}
      close={() => { if (sourceMoveReview.kind === 'repository' && repositoryReview) { setFinalReview(repositoryReview.draft); setRepositoryReview(undefined); } setSourceMoveReview(undefined); }} change={choices => {
        setSourceMoveReview({ ...sourceMoveReview, choices });
        if (sourceMoveReview.kind === 'folder') setFolderLocation(previous => previous ? { ...previous, renames: choices } : previous);
        else setRepositoryReview(previous => previous ? { ...previous, renames: choices } : previous);
      }} apply={choices => { const kind = sourceMoveReview.kind; setSourceMoveReview(undefined); if (kind === 'folder') void refreshFolder(undefined, choices); else reconcileRepository([], choices); }} />}
    {folderReview && <RepositoryConflictReview title="Reconcile folder changes" remoteLabel="Folder" busy={busy} conflicts={folderReview.conflicts} drafts={folderReview.choices}
      saveDraft={choice => {
        const choices = [...folderReview.choices.filter(saved => repositoryChoiceKey(saved.id) !== repositoryChoiceKey(choice.id)), choice];
        setFolderReview({ ...folderReview, choices }); setFolderLocation(previous => previous ? { ...previous, choices } : previous);
      }}
      discardDraft={choice => {
        const choices = folderReview.choices.filter(saved => saved.id !== choice.id);
        setFolderReview({ ...folderReview, choices }); setFolderLocation(previous => previous ? { ...previous, choices } : previous);
      }}
      error={error} close={() => { setFolderReview(undefined); setFolderState('pending'); }} apply={choices => { void refreshFolder(choices); }} />}
    {destinationReview && <RepositoryConflictReview title="Review destination files" remoteLabel="Destination" busy={busy} conflicts={destinationReview.conflicts} drafts={destinationReview.choices}
      saveDraft={choice => setDestinationReview(previous => previous ? { ...previous, choices: [...previous.choices.filter(saved => saved.id !== choice.id), choice] } : previous)}
      discardDraft={choice => setDestinationReview(previous => previous ? { ...previous, choices: previous.choices.filter(saved => saved.id !== choice.id) } : previous)}
      error={error} close={() => setDestinationReview(undefined)} apply={choices => attachPrepared(destinationReview.target, destinationReview.observed, destinationReview.root, choices)} />}
    <ReviewChanges data={finalReviewData} busy={busy} error={error}
      secondaryAction={!saveTarget && finalReview && <Button variant="text" disabled={busy} onClick={() => { downloadPatch(finalReview.next); setFinalReview(null); }}>Export patch</Button>}
      notice={revisionReview === 'stale' ? 'The repository changed. Review its latest revision before saving.' :
        revisionReview === 'refreshed' ? 'This diff and its resolved values use the latest revision.' : ''}
      confirm={reviewDestination === 'folder' ? 'Save to folder' : revisionReview === 'stale' ? 'Review latest revision' : saveTarget?.kind === 'folder' ? 'Save to folder' : saveTarget?.kind === 'pull-request' ? saveTarget.connection.branch ? 'Update pull request' : 'Create pull request' : 'Download project'}
      close={() => { setFinalReview(null); setError(''); }} save={() => { void saveFinalReview(); }} />
  </div></ReloadEditor>;
}

const app = document.getElementById('app');
if (!app) throw new Error('Missing editor root.');
const fragment = location.hash;
const proposalLink = fragment.startsWith('#proposal=') && fragment.length <= 8010 ? new URLSearchParams(fragment.slice(1)).get('proposal') ?? '' : '';
if (fragment.startsWith('#proposal=')) window.history.replaceState(window.history.state, '', location.pathname + location.search);
const rootCache: unknown = import.meta.hot?.data;
const cachedRoot = isRecord(rootCache) ? rootCache['root'] : undefined;
const isReactRoot = (value: unknown): value is Root => isRecord(value) && typeof value['render'] === 'function' && typeof value['unmount'] === 'function';
const editorRoot = isReactRoot(cachedRoot) ? cachedRoot : createRoot(app);
if (isRecord(rootCache)) rootCache['root'] = editorRoot;
editorRoot.render(<StrictMode>
  <GitHubProvider>
  <Editor Connector={import.meta.env.MODE !== 'static' ? OpenGitHub : null} proposalLink={proposalLink} />
  </GitHubProvider>
</StrictMode>);
