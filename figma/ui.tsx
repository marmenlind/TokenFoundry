import { carrySource, carrySourceForms, sourceSwitchPending } from './source-switch.ts';
import { RepositoryConflicts } from '../lib/repository-merge.ts';
import { sourceChoices, sourceConflicts } from '../integrations/figma/source-changes.ts';
import { ConflictReview } from '../integrations/figma/conflict-review.tsx';
import type { RepositoryConflict } from '../lib/repository-conflict.ts';
import { authoredChanges, revertSourceChange } from './source-review.ts';
import type { SourceChange } from './source-review.ts';
import type { FileChange, Review } from '../lib/workspace.ts';
import { isNativeCollections } from '../integrations/figma/native-mapping.ts';
import type { NativeCollectionInfo } from '../integrations/figma/native-mapping.ts';
import { MappingReviewView } from './components/mapping-review.tsx';
import { isMappingReview } from '../integrations/figma/mapping-review.ts';
import type { MappingReview } from '../integrations/figma/mapping-review.ts';
import { FigmaIcon } from '../editor/service-icons.tsx';
import { ChevronRight } from '../editor/icons.tsx';
import { MappingSettings } from './components/mapping-settings.tsx';
import { CompactTokenNavigation } from '../editor/reference-picker.tsx';
import { sourceTokens } from './source-editing.ts';
import { SourceTokensView } from './components/source-tokens-view.tsx';
import type { SourceTokensHandle } from './components/source-tokens-view.tsx';
import { sourceWorkspace } from './source-editing.ts';
import { sourceChanges } from '../integrations/figma/source-changes.ts';
import { isSourceForms } from './source-forms.ts';
import type { SourceForm } from './source-forms.ts';
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AppBar, IconButton, List, ListItemButton, NavigationBar, NavigationItem, Progress } from '@token-catalog/forge-react';
import { Notification } from '../editor/components/ui/notification.tsx';
import { DesktopCloud, GitCompareArrows, RefreshCw, Tokens } from '../editor/icons.tsx';
import { isBundle, isTokenProposal, sameLocalValue, sameSourceValue } from '../integrations/figma/contract.ts';
import type { FigmaBundle, TokenProposal } from '../integrations/figma/contract.ts';
import { figmaBundle, proposalReview, readBundle } from '../integrations/figma/projection.ts';
import referenceExample from '../examples/reference.tokens.json';
import systemExample from '../examples/system.tokens.json';
import componentExample from '../examples/component.tokens.json';
import { changedValues, importedValue, isAcknowledgement, isLocalValue, isPullConflict, pullValues } from '../integrations/figma/merge.ts';
import type { LocalValue, PullConflict, PullChoice } from '../integrations/figma/merge.ts';
import { openWorkspace } from '../lib/workspace.ts';
import { isRecord, isUnknownArray } from '../lib/json.ts';
import { parseConnection, parseInviteCode } from '../integrations/figma/transport.ts';
import { isNativeUnitConflict, type NativeUnitConflict } from './native-values.ts';
import type { ConflictDraft } from '../integrations/figma/recovery.ts';
import { identifySubmission, isOlderReceipt } from '../integrations/figma/submission.ts';
import { ObsoleteSync, StaleWorkspace, SyncOrder } from './sync-order.ts';
import { ChangesView } from './components/changes-view.tsx';
import { ConnectionView } from './components/connection-view.tsx';
import { TokensView } from './components/tokens-view.tsx';
import { SyncStatus } from './components/sync-status.tsx';
import {
  DEFAULT_FOUNDRY_ORIGIN,
  isConflict,
  randomToken,
  remoteRequest,
  retryableConnectionError,
  reviewDrafts,
  syncFigmaTheme,
  workspaceIdentity,
  type FileContext,
  type NativeSnapshot,
  type PluginView,
  type PluginWorkspace,
  type PullReviewState,
  type ServerConflictReview,
  type SourceConnectionPrompt,
  ConnectionError,
} from './ui-types.ts';
import '@token-catalog/forge-react/styles.css';
import '../brand/color-theme.css';
import './ui.css';

const uiClient = randomToken();
const send = (message: Record<string, unknown>) => parent.postMessage({ pluginMessage: { ...message, client: uiClient } }, '*');
const nextFrame = () => new Promise<void>(resolve => { requestAnimationFrame(() => resolve()); });
const openPublicEditor = () => {
  send({ type: 'open-public-editor' });
};

  function pendingProposal(native: NativeSnapshot) {
    if (!native.bundle) throw new Error('Open a source first.');
    const values = new Map([...native.local].flatMap(([path, localValue]) => isLocalValue(localValue) ? [[path, localValue] as const] : []));
    return native.sourceBase ? sourceChanges(native.sourceBase, sourceWorkspace(native.bundle, values)) : changedValues(native.bundle, values);
  }


function App() {
  const syncOrder = useRef(new SyncOrder());
  const [mappingOpen, setMappingOpen] = useState(false);
  const sourceTokensRef = useRef<SourceTokensHandle>(null);
  const [sourceBase, setSourceBase] = useState<FigmaBundle>();
  const [sourceForms, setSourceForms] = useState<SourceForm[]>([]);
  const pendingSourceForm = useRef<SourceForm | undefined>(undefined);
  const [sourceFormsReady, setSourceFormsReady] = useState(false);
  const [view, setView] = useState<PluginView>('tokens');
  const [fileContext, setDocument] = useState<FileContext>({ id: '', name: '', fileKey: '', selection: [] });
  const [workspace, setWorkspace] = useState<PluginWorkspace>();
  const [savedConcept, setSavedConcept] = useState(false);
  const [foundryOrigin, setFoundryOrigin] = useState(DEFAULT_FOUNDRY_ORIGIN);
  const [sourceConnection, setSourceConnection] = useState<SourceConnectionPrompt>();
  const [switchConflicts, setSwitchConflicts] = useState<RepositoryConflict[]>([]);
  const [switchDrafts, setSwitchDrafts] = useState<ConflictDraft[]>([]);
  const savingSwitch = useRef<SourceConnectionPrompt | undefined>(undefined);
  const completingSwitch = useRef<{ revision: string; originals: SourceForm[]; carried: SourceForm[]; offline: boolean; previous: ReturnType<typeof parseConnection> | undefined } | undefined>(undefined);
  const documentIdentity = useRef('');
  const restoredWorkspace = useRef<string | undefined>(undefined);
  const [pairing, setPairing] = useState<{ id: string; secret: string; started: number }>();
  const [serverReview, setServerReview] = useState<ServerConflictReview>();
  const reviewWrites = useRef(Promise.resolve());
  const syncing = useRef(false);
  const resumeRequired = useRef(false);
  const retry = useRef({ failures: 0, after: 0 });
  const retryConnection = useRef<{ code: string; resume: boolean } | undefined>(undefined);
  const [offline, setOffline] = useState(false);
  const receipt = useRef('');
  const nativeSnapshot = useRef<NativeSnapshot>({ local: new Map(), changed: 0, recovery: false, units: 0, acknowledgedReceipt: '' });
  const [sourceReviewNeeded, setSourceReviewNeeded] = useState(false);
  const [bundle, setBundle] = useState<FigmaBundle>();
  const [local, setLocal] = useState(new Map<string, unknown>());
  const reviewNative = useMemo(
    () => ({
      rows: bundle?.variables ?? [],
      values: new Map([...local].flatMap(([path, val]) => (isLocalValue(val) ? [[path, val] as const] : []))),
    }),
    [bundle, local],
  );
  const [changed, setChanged] = useState(0);
  const [nativeIssue, setNativeIssue] = useState('');
  const [unmappedNative, setUnmappedNative] = useState<{ collection: string; modes: string[] }[]>([]);
  const [message, setMessage] = useState('Connect to Foundry or open a snapshot to begin.');
  const [alertMessage, setAlertMessage] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusyState] = useState(false);
  const [nativeBusy, setNativeBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [activeAction, setActiveAction] = useState<string>();
  const [progressDetail, setProgressDetail] = useState<{ message: string; value?: number }>();
  function setBusy(next: boolean, action?: string) {
    setBusyState(next);
    if (next) {
      if (action !== undefined) setActiveAction(action);
    } else {
      setActiveAction(undefined);
      setProgressDetail(undefined);
    }
  }
  const [recovery, setRecovery] = useState(false);
  const [unitConflicts, setUnitConflicts] = useState<NativeUnitConflict[]>([]);
  const [connectionText, setConnectionText] = useState('');
  const [connection, setConnection] = useState<ReturnType<typeof parseConnection>>();
  const connectionAttempt = useRef<{ target: ReturnType<typeof parseConnection>; workspace: PluginWorkspace | undefined; name: string; expires?: number } | undefined>(undefined);
  const [nativeCollections, setNativeCollections] = useState<NativeCollectionInfo[]>([]);
  const [mappingReview, setMappingReview] = useState<MappingReview>();
  const [savedConnection, setSavedConnection] = useState('');
  const [connectionProblem, setConnectionProblem] = useState('');
  const [conflicts, setConflicts] = useState<PullConflict[]>([]);
  const [pullDrafts, setPullDrafts] = useState<ConflictDraft[]>([]);
  const [pullReview, setPullReview] = useState<PullReviewState>();
  const [exported, setExported] = useState<TokenProposal>();
  const [library, setLibrary] = useState('');
  const [libraryCompatible, setLibraryCompatible] = useState(false);
  const upload = useRef<HTMLInputElement>(null);
  const proposalSerial = useRef(0);
  const nativeSerial = useRef(0);
  const nativeOperation = useRef<{ serial: number; generation: number; type: string } | undefined>(undefined);
  const nativeWaiters = useRef<(() => void)[]>([]);

  function releaseNativeWaiters() {
    const waiting = nativeWaiters.current;
    nativeWaiters.current = [];
    waiting.forEach(resolve => resolve());
  }

  async function waitForNative(generation: number) {
    syncOrder.current.assert(generation);
    if (nativeOperation.current) {
      await new Promise<void>(resolve => {
        nativeWaiters.current.push(resolve);
      });
      return waitForNative(generation);
    }
  }

  function mutateNative(payload: Record<string, unknown> & { type: string }) {
    const serial = ++nativeSerial.current;
    nativeOperation.current = { serial, generation: syncOrder.current.current(), type: payload.type };
    setNativeBusy(true);
    setBusy(true);
    send({ ...payload, serial });
  }

  function settleNative(data: Record<string, unknown>) {
    const operation = nativeOperation.current;
    if (!operation) return data['serial'] === undefined;
    if (data['request'] !== undefined && data['request'] !== operation.type) return false;
    if (data['serial'] !== operation.serial) return false;
    nativeOperation.current = undefined;
    setNativeBusy(false);
    queueMicrotask(releaseNativeWaiters);
    if (!syncOrder.current.active(operation.generation)) {
      if (!syncing.current) setBusy(false);
      return false;
    }
    return true;
  }

  const proposalIntent = useRef<{ serial: number; action: 'download' | 'send'; generation: number; target?: ReturnType<typeof parseConnection> } | undefined>(undefined);

  function invalidateSync() {
    syncOrder.current.begin();
    releaseNativeWaiters();
    proposalIntent.current = undefined;
    retryConnection.current = undefined;
    resumeRequired.current = false;
    pendingSourceForm.current = undefined;
    setSourceConnection(undefined);
    setPairing(undefined);
    syncing.current = false;
    setNativeBusy(false);
    if (!nativeOperation.current) setBusy(false);
  }

  async function request(target: ReturnType<typeof parseConnection>, method: string, body: unknown, generation: number) {
    syncOrder.current.assert(generation);
    let result: unknown;
    try {
      result = await remoteRequest(target, method, body);
    } catch (error) {
      syncOrder.current.assert(generation);
      throw error;
    }
    syncOrder.current.assert(generation);
    if (isRecord(result)) syncOrder.current.accept(generation, workspaceIdentity(result['workspace'], documentIdentity.current));
    return result;
  }

  function maybeAutoSync(
    activeConnection: ReturnType<typeof parseConnection> | undefined,
    activeWorkspace: PluginWorkspace | undefined,
    options?: { switched?: boolean },
  ) {
    const snap = nativeSnapshot.current;
    if (
      activeConnection &&
      activeWorkspace?.role === 'library' &&
      snap.changed > 0 &&
      !snap.issue &&
      !snap.recovery &&
      !syncing.current &&
      !nativeOperation.current &&
      !proposalIntent.current &&
      Date.now() >= retry.current.after &&
      !document.hidden &&
      !serverReview &&
      !pullReview &&
      !mappingReview &&
      (options?.switched || !sourceConnection) &&
      !sourceReviewNeeded
    ) {
      syncing.current = true;
      requestProposal('send');
    }
  }

  function requestProposal(action: 'download' | 'send') {
    const serial = ++proposalSerial.current;
    proposalIntent.current = { serial, action, generation: syncOrder.current.current(), ...(connection ? { target: connection } : {}) };
    try {
      const native = nativeSnapshot.current;
      send({ type: 'proposal', serial, ...(workspace ? { id: workspace.id } : {}), ...(native.sourceBase ? { sourceProposal: pendingProposal(native), revision: native.bundle?.revision, nativeValues: [...native.local].map(([path, localValue]) => ({ path, value: localValue })) } : {}) });
    } catch (error) { proposalIntent.current = undefined; syncing.current = false; setBusy(false); setAlertMessage(error instanceof Error ? error.message : String(error)); }
  }

  function connectionFailure(error: unknown) {
    if (error instanceof ObsoleteSync) return;
    const text = error instanceof Error ? error.message : String(error);
    setMessage(text);
    setAlertMessage(text);
    setNotice('');
    if (retryableConnectionError(error)) {
      const failures = Math.min(5, retry.current.failures + 1);
      retry.current = { failures, after: Date.now() + Math.min(60_000, 3000 * 2 ** failures) };
      setOffline(true);
    }
    if (error instanceof ConnectionError && [401, 403, 410].includes(error.status)) {
      invalidateSync();
      setConnection(undefined);
      setConnectionProblem('Reconnect this device to resume syncing.');
    }
    if (error instanceof ConnectionError && (error.code === 'source-baseline-unavailable' || [400, 422].includes(error.status))) {
      setSourceReviewNeeded(true);
    }
  }

  function connectionSucceeded() {
    retry.current = { failures: 0, after: 0 };
    setOffline(false);
    setAlertMessage('');
  }

  function commitConnection() {
    const attempt = connectionAttempt.current;
    if (!attempt) return undefined;
    connectionAttempt.current = undefined;
    setConnection(attempt.target); setWorkspace(attempt.workspace); setSavedConcept(attempt.workspace?.role === 'concept');
    setSavedConnection(attempt.name); setConnectionText(attempt.target.url + '#' + attempt.target.secret);
    setFoundryOrigin(new URL(attempt.target.url).origin);
    send({ type: 'remember-connection', connection: attempt.target.url + '#' + attempt.target.secret,
      name: attempt.name, concept: attempt.workspace?.role === 'concept', ...(attempt.expires !== undefined ? { expires: attempt.expires } : {}) });
    return attempt;
  }

  function cancelReview() {
    if (sourceConnection || connectionAttempt.current) {
      void cancelSourceConnection();
      return;
    }
    pendingSourceForm.current = undefined;
    setPullReview(undefined);
    setConflicts([]);
    mutateNative({ type: 'cancel-pull' });
  }

  async function cancelSourceConnection() {
    const target = sourceConnection?.target ?? connectionAttempt.current?.target;
    savingSwitch.current = undefined; completingSwitch.current = undefined; pendingSourceForm.current = undefined; setSwitchConflicts([]); setSwitchDrafts([]);
    syncOrder.current.begin(); releaseNativeWaiters(); retryConnection.current = undefined;
    setBusy(true);
    try {
      if (target && (target.url !== connection?.url || target.secret !== connection.secret)) {
        try { await remoteRequest(target, 'POST', { action: 'disconnect' }); }
        catch (error) { if (!(error instanceof ConnectionError) || ![401, 403, 410].includes(error.status)) throw error; }
      }
      connectionAttempt.current = undefined;
      invalidateSync(); setPullReview(undefined); setConflicts([]);
      setConnectionText(connection ? connection.url + '#' + connection.secret : '');
      mutateNative({ type: 'cancel-pull' });
      setMessage('Connection cancelled. Current source and Figma values kept.');
    } catch (error) {
      setSourceConnection(current => current ? { ...current, generation: syncOrder.current.current() } : current);
      setMessage('Could not cancel pairing access. Try Cancel again. ' + (error instanceof Error ? error.message : ''));
      setBusy(false);
    }
  }

  function retainReview(next: ServerConflictReview) {
    setServerReview(previous => previous && sameSourceValue(previous.proposal, next.proposal) ? { ...next, drafts: previous.drafts } : next);
  }

  async function acceptRemote(data: unknown, target: ReturnType<typeof parseConnection> | undefined, generation: number, confirmed = false, reviewSource = false) {
    await waitForNative(generation);
    if (!isRecord(data)) throw new Error('The workspace response was incomplete.');
    const identity = workspaceIdentity(data['workspace'], documentIdentity.current);
    const role = identity?.role ?? 'library';
    const differentProject = identity && (workspace?.id ?? restoredWorkspace.current) !== identity.id;
    const next = await readBundle(JSON.stringify(data), differentProject ? undefined : nativeSnapshot.current.bundle?.nativeOptions);
    await waitForNative(generation);
    syncOrder.current.accept(generation, identity);
    if (reviewSource) resumeRequired.current = false;
    else if (resumeRequired.current && target && identity?.role === 'library') {
      await pullRemote(target.url + '#' + target.secret, true);
      return;
    }
    if (
      identity &&
      identity.id === (workspace?.id ?? restoredWorkspace.current) &&
      isAcknowledgement(data['acknowledgement']) &&
      isOlderReceipt(data['acknowledgement'].id, nativeSnapshot.current.acknowledgedReceipt)
    ) {
      throw new StaleWorkspace('A newer source acknowledgement is already applied.');
    }
    connectionSucceeded();
    const native = nativeSnapshot.current;
    if (!confirmed && target && identity && (workspace?.id ?? restoredWorkspace.current) !== identity.id && native.bundle && !sameSourceValue(native.bundle.files, next.files) && role === 'library') {
      setSourceConnection({ data, target, incoming: next, name: next.name, count: sourceTokens(openWorkspace(next.name, next.files)).length, generation });
      setView('changes');
      setMessage('Review source change before connecting this file.');
      setBusy(false);
      syncing.current = false;
      return;
    }
    if (target) {
      connectionAttempt.current = { target, workspace: identity, name: next.name, ...(typeof data['expires'] === 'number' ? { expires: data['expires'] } : {}) };
    }
    const pending = data['pending'];
    if (isRecord(pending) && isTokenProposal(pending['proposal']) && isBundle(pending['current']) && isUnknownArray(pending['conflicts']) && pending['conflicts'].every(isPullConflict)) {
      const updated = {
        proposal: pending['proposal'],
        current: pending['current'],
        conflicts: pending['conflicts'],
        drafts: reviewDrafts(pending['drafts']),
        updated: pending['reviewChanged'] === true,
      };
      if (!serverReview) setView('changes');
      retainReview(updated);
      setMessage('Conflicting token edits need review.');
      setBusy(false);
      syncing.current = false;
      return;
    }
    if (role === 'library' && (native.recovery || native.units || native.issue)) {
      setView('changes');
      setMessage(native.issue ?? 'Finish recovery before syncing this workspace.');
      setBusy(false);
      syncing.current = false;
      return;
    }
    if (identity && identity.id === (workspace?.id ?? restoredWorkspace.current) && target && role === 'library' && native.bundle && native.changed > 0 && data['accepted'] !== true && !reviewSource) {
      const values = new Map<string, LocalValue>();
      for (const [path, localValue] of native.local) {
        if (!isLocalValue(localValue)) throw new Error('Review the unsupported value for ' + path + '.');
        values.set(path, localValue);
      }
      const proposal = await identifySubmission(pendingProposal(native), native.acknowledgedReceipt, identity.id, native.intentId, native.intentSequence);
      syncOrder.current.assert(generation);
      if (nativeOperation.current || native !== nativeSnapshot.current) {
        await acceptRemote(data, target, generation, confirmed, reviewSource);
        return;
      }
      if (proposal.changes.length) {
        syncing.current = true;
        const result = await request(target, 'POST', proposal, generation);
        if (isRecord(result) && result['accepted'] === false && isBundle(result['current']) && isUnknownArray(result['conflicts']) && result['conflicts'].every(isPullConflict)) {
          retainReview({
            proposal,
            current: result['current'],
            conflicts: result['conflicts'],
            drafts: reviewDrafts(result['drafts']),
            updated: result['reviewChanged'] === true,
          });
          setView('changes');
          setMessage('Choose which conflicting values to keep.');
          setBusy(false);
          syncing.current = false;
          return;
        }
        if (!isRecord(result) || result['accepted'] !== true) throw new Error('The workspace did not accept these edits.');
        await acceptRemote(result, target, generation, true);
        return;
      }
    }
    setServerReview(undefined);
    if (isAcknowledgement(data['acknowledgement'])) receipt.current = data['acknowledgement'].id;
    if (role === 'concept') {
      setSourceConnection(undefined);
      commitConnection();
      setBundle(next);
      setLocal(new Map(next.variables.map(row => [row.path, row.alias ? { alias: row.alias } : row.value])));
      setChanged(0);
      setMessage('Connected to shared library tokens.');
      if (target) await request(target, 'POST', { action: 'acknowledge', revision: next.revision }, generation);
      setBusy(false);
      syncing.current = false;
      return;
    }
    setBusy(true);
    syncing.current = true;
    setSourceConnection(savingSwitch.current);
    mutateNative({ type: 'pull', bundle: next, concept: false, ...(identity ? { workspace: identity.id } : {}), ...(isAcknowledgement(data['acknowledgement']) ? { acknowledgement: data['acknowledgement'] } : {}) });
  }

  async function switchSource(mode: 'save' | 'carry' | 'discard', choices?: readonly PullChoice[]) {
    const prompt = sourceConnection;
    if (!prompt) return;
    const generation = prompt.generation;
    setBusy(true, 'switch-source');
    try {
      syncOrder.current.assert(generation);
      let native = nativeSnapshot.current;
      if (!native.bundle) throw new Error('The current source is unavailable. Reopen the plugin.');
      if (native.recovery || native.units) throw new Error('Finish recovery before switching sources.');
      if (mode === 'save' && sourceForms.length) throw new Error('Finish or reset the unfinished source edits before saving.');
      if (mode === 'save' && sourceSwitchPending(native.bundle, native.sourceBase, new Map([...native.local].filter((item): item is [string, LocalValue] => isLocalValue(item[1]))))) {
        if (!connection || workspace?.role !== 'library') throw new Error('Connect the current source to save it, or carry its edits into the destination.');
        if (native.issue) throw new Error('Review the current Figma edits before saving.');
        savingSwitch.current = prompt;
        const target = connection;
        const proposal = await identifySubmission(pendingProposal(native), native.acknowledgedReceipt, workspace.id, native.intentId, native.intentSequence);
        const result = await request(target, 'POST', proposal, generation);
        if (isRecord(result) && result['accepted'] === false && isBundle(result['current']) && isUnknownArray(result['conflicts']) && result['conflicts'].every(isPullConflict)) {
          retainReview({ proposal, current: result['current'], conflicts: result['conflicts'], drafts: reviewDrafts(result['drafts']), updated: result['reviewChanged'] === true });
          setBusy(false); setNotice('Resolve the current project conflicts, then choose Save again.'); return;
        }
        if (!isRecord(result) || result['accepted'] !== true) throw new Error('The current project did not accept these edits.');
        await acceptRemote(result, target, generation, true); await waitForNative(generation);
        native = nativeSnapshot.current;
        if (native.sourceBase || native.recovery || native.issue || !native.bundle) { setSourceConnection(prompt); setBusy(false); return; }
      }
      if (!native.bundle) throw new Error('The current source changed. Review switching again.');
      const values = new Map([...native.local].filter((item): item is [string, LocalValue] => isLocalValue(item[1])));
      const prepared = mode === 'carry' ? await carrySource(native.bundle, native.sourceBase, values, prompt.incoming,
        choices ? sourceChoices(switchConflicts, choices) : []) : { bundle: prompt.incoming };
      syncOrder.current.assert(generation);
      if (prompt.target && isRecord(prompt.data)) connectionAttempt.current = { target: prompt.target,
        workspace: workspaceIdentity(prompt.data['workspace'], documentIdentity.current), name: prompt.name,
        ...(typeof prompt.data['expires'] === 'number' ? { expires: prompt.data['expires'] } : {}) };
      completingSwitch.current = { revision: prepared.bundle.revision, originals: sourceForms,
        carried: mode === 'carry' ? carrySourceForms(sourceForms, native.bundle, prepared.bundle) : [], offline: !prompt.target, previous: connection };
      savingSwitch.current = undefined; setSwitchConflicts([]); setSwitchDrafts([]);
      mutateNative({ type: 'pull', bundle: prepared.bundle, ...('sourceBase' in prepared && prepared.sourceBase ? { sourceBase: prepared.sourceBase } : {}),
        workspace: prompt.target && isRecord(prompt.data) ? workspaceIdentity(prompt.data['workspace'], documentIdentity.current)?.id ?? '' : '', concept: false,
        switch: { revision: native.bundle.revision, ...(native.sourceBase ? { sourceRevision: native.sourceBase.revision } : {}), nativeValues: [...native.local].map(([path, value]) => ({ path, value })) } });
    } catch (error) {
      if (error instanceof ObsoleteSync) return;
      if (error instanceof RepositoryConflicts) { setSwitchConflicts(error.conflicts); setBusy(false); return; }
      setBusy(false); setAlertMessage(error instanceof Error ? error.message : String(error));
    }
  }
  function openLocalSource(incoming: FigmaBundle, generation: number) {
    if (nativeSnapshot.current.bundle) {
      setSourceConnection({ data: incoming, incoming, name: incoming.name, count: sourceTokens(openWorkspace(incoming.name, incoming.files)).length, generation });
      setView('changes'); setBusy(false); return;
    }
    mutateNative({ type: 'pull', bundle: incoming });
  }
  function downloadCurrentSource() {
    if (!sourceWork) return;
    void figmaBundle(sourceWork, bundle?.nativeOptions).then(snapshot => {
      const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a'); link.href = url; link.download = 'figma-snapshot.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      return undefined;
    }).catch((error: unknown) => setAlertMessage(error instanceof Error ? error.message : String(error)));
  }

  const authored = useMemo(() => {
    if (!bundle) return {};
    try { return { work: sourceWorkspace(bundle, reviewNative.values) }; }
    catch (error) { return { work: openWorkspace(bundle.name, bundle.files), issue: error instanceof Error ? error.message : String(error) }; }
  }, [bundle, reviewNative.values]);
  const sourceWork = authored.work;
  const sourceChangesReview = useMemo(() => bundle && sourceWork ? authoredChanges(sourceBase ?? bundle, sourceWork) : undefined, [bundle, sourceBase, sourceWork]);
  const localChanges = useMemo(() => bundle?.variables.flatMap(row => {
    const value = reviewNative.values.get(row.path);
    return (!row.editable || !!authored.issue) && value !== undefined && !sameLocalValue(value, importedValue(row)) ? [{ path: row.path, before: importedValue(row), after: value }] : [];
  }) ?? [], [bundle, reviewNative.values, authored.issue]);

  const cleanFoundryOrigin = () => (foundryOrigin.trim() || DEFAULT_FOUNDRY_ORIGIN).replace(/\/+$/u, '');
  const openFoundryWorkspace = () => {
    if (workspace) send({ type: 'open-workspace', id: workspace.id, origin: cleanFoundryOrigin() });
  };

  function revertTokenByPath(path: string) {
    const native = nativeSnapshot.current, value = native.local.get(path);
    if (!native.bundle || !isLocalValue(value)) return;
    mutateNative({ type: 'restore-preview', path, revision: native.bundle.revision, expected: value });
  }
  function applySource(review: Review, form?: SourceForm) {
    const native = nativeSnapshot.current;
    if (!native.bundle) return;
    if (review.validationErrors?.length) { setAlertMessage(review.validationErrors.join('\n')); return; }
    const generation = syncOrder.current.current();
    pendingSourceForm.current = form; setBusy(true);
    void figmaBundle(review.next, native.bundle.nativeOptions).then(next => {
      syncOrder.current.assert(generation);
      const current = nativeSnapshot.current;
      mutateNative({ type: 'edit-source', bundle: next, revision: current.bundle?.revision, ...(current.sourceBase ? { sourceRevision: current.sourceBase.revision } : {}),
        nativeValues: [...current.local].map(([path, value]) => ({ path, value })) });
      return undefined;
    }).catch((error: unknown) => {
      pendingSourceForm.current = undefined;
      if (!syncing.current && !nativeOperation.current) setBusy(false);
      if (error instanceof ObsoleteSync) return;
      setAlertMessage(error instanceof Error ? error.message : String(error));
    });
  }
  function editSourceChange(change: SourceChange | FileChange) {
    sourceTokensRef.current?.open('parts' in change && change.target ? { target: change.target } : { file: 'file' in change ? change.file : change.path });
    setView('tokens');
  }
  function revertAuthored(change: SourceChange | FileChange) {
    if (!bundle || !sourceWork) return;
    try { applySource(revertSourceChange(sourceBase ?? bundle, sourceWork, change)); }
    catch (error) { setAlertMessage(error instanceof Error ? error.message : String(error)); }
  }

  async function pullRemote(code = connectionText, resume = false) {
    const generation = syncOrder.current.begin();
    proposalIntent.current = undefined;
    releaseNativeWaiters();
    resumeRequired.current = false;
    setBusy(true, 'connect');
    syncing.current = true;
    retryConnection.current = { code, resume };
    try {
      let resolvedCode = code;
      if (!resume && resolvedCode.includes('/invites/')) {
        const invite = parseInviteCode(resolvedCode);
        if (!fileContext.id) throw new Error('Waiting for Figma file details. Try again in a moment.');
        setMessage('Redeeming pairing code…');
        const redeemed = await remoteRequest(invite, 'POST', { document: fileContext.id, name: fileContext.name || 'Figma file' });
        syncOrder.current.assert(generation);
        if (!isRecord(redeemed) || typeof redeemed['connection'] !== 'string') throw new Error('The pairing response did not include a device connection.');
        resolvedCode = redeemed['connection'];
        setConnectionText(resolvedCode);
      }
      const target = parseConnection(resolvedCode);
      const saved = nativeSnapshot.current.sourceBase ?? nativeSnapshot.current.bundle;
      const data = resume && saved
        ? await request(target, 'POST', { action: 'resume', revision: saved.revision, ...(nativeSnapshot.current.acknowledgedReceipt ? { acknowledgedReceipt: nativeSnapshot.current.acknowledgedReceipt } : {}) }, generation)
        : await request(target, 'GET', undefined, generation);
      await acceptRemote(data, target, generation);
      syncOrder.current.assert(generation);
      retryConnection.current = undefined;
    } catch (error) {
      if (!syncOrder.current.active(generation) || error instanceof ObsoleteSync) return;
      if (error instanceof StaleWorkspace) {
        retryConnection.current = undefined;
        setMessage(error.message);
        setBusy(false);
        syncing.current = false;
        return;
      }
      const retryable = retryableConnectionError(error);
      if (!retryable) {
        retryConnection.current = undefined;
        if (!(error instanceof ConnectionError && error.code === 'source-baseline-unavailable')) setConnection(undefined);
      }
      connectionFailure(error);
      setBusy(false);
      syncing.current = false;
    }
  }

  const onMessage = useEffectEvent((event: MessageEvent<unknown>) => {
    if (event.source && event.source !== parent && event.source !== window && event.source !== top) return;
    if (!isRecord(event.data) || !isRecord(event.data['pluginMessage'])) return;
    const data = event.data['pluginMessage'];
    if (data['client'] !== undefined && data['client'] !== uiClient) return;

    if (data['type'] === 'native-collections' && isNativeCollections(data['collections'])) {
      setNativeCollections(data['collections']);
    } else if (data['type'] === 'source-forms' && isSourceForms(data['forms'])) {
      setSourceForms(data['forms']); setSourceFormsReady(true);
    } else if (data['type'] === 'source-forms-error' && typeof data['message'] === 'string') {
      setAlertMessage(data['message']);
    } else if (data['type'] === 'document' && typeof data['document'] === 'string' && typeof data['name'] === 'string') {
      documentIdentity.current = data['document'];
      setDocument({
        id: data['document'],
        name: data['name'],
        fileKey: typeof data['fileKey'] === 'string' ? data['fileKey'] : '',
        selection: isUnknownArray(data['selection'])
          ? data['selection'].filter(isRecord).flatMap(node =>
              typeof node['id'] === 'string' && typeof node['name'] === 'string' && typeof node['type'] === 'string'
                ? [{
                    id: node['id'],
                    name: node['name'],
                    type: node['type'],
                    tokens: isUnknownArray(node['tokens'])
                      ? node['tokens'].filter(isRecord).flatMap(token =>
                          typeof token['field'] === 'string' && typeof token['path'] === 'string'
                            ? [{ field: token['field'], path: token['path'], remote: token['remote'] === true }]
                            : [])
                      : [],
                  }]
                : [])
          : [],
      });
    } else if (data['type'] === 'saved-connection' && typeof data['code'] === 'string') {
      if (typeof data['problem'] === 'string') {
        setConnectionProblem(data['problem']);
        setMessage(data['problem']);
      }
      if (!data['code'] || connectionText) return;
      try {
        parseConnection(data['code']);
      } catch {
        return;
      }
      setSavedConcept(data['concept'] === true);
      restoredWorkspace.current = /\/figma\/workspaces\/([a-f0-9]{64})\/files\//u.exec(data['code'])?.[1];
      setConnectionText(data['code']);
      setSavedConnection(typeof data['name'] === 'string' ? data['name'] : 'Foundry');
      if (data['resume'] === true) {
        if (nativeSnapshot.current.recovery) {
          setConnection(parseConnection(data['code']));
          setView('changes');
          setMessage('Finish the interrupted update before syncing.');
        } else {
          void pullRemote(data['code'], true);
        }
      }
    } else if (data['type'] === 'connection-forgotten') {
      invalidateSync();
      retryConnection.current = undefined;
      connectionSucceeded();
      setConnectionText('');
      setConnection(undefined);
      setSavedConnection('');
      setConnectionProblem('');
      setBusy(false);
      setWorkspace(undefined);
      setSavedConcept(false);
      setServerReview(undefined);
      syncing.current = false;
      setNotice('Connection forgotten on this device.');
      setMessage('Connection forgotten on this device. Your Figma values stay intact.');
    } else if (data['type'] === 'connection-storage-error' && typeof data['message'] === 'string') {
      setConnectionProblem(data['message']);
    } else if (data['type'] === 'connection-saved') {
      setConnectionProblem('');
    } else if (data['type'] === 'state') {
      setRefreshing(false);
      if (isUnknownArray(data['unmappedModes'])) setUnmappedNative(data['unmappedModes'].filter(isRecord).flatMap(item => typeof item['collection'] === 'string' && isUnknownArray(item['modes']) && item['modes'].every(mode => typeof mode === 'string') ? [{ collection: item['collection'], modes: item['modes'] }] : []));
      const previousNative = nativeSnapshot.current;
      nativeSnapshot.current = {
        ...(isBundle(data['bundle']) ? { bundle: data['bundle'] } : {}),
        ...(isBundle(data['sourceBase']) ? { sourceBase: data['sourceBase'] } : {}),
        changed: Number(data['changed']),
        recovery: data['recovery'] === true,
        ...(typeof data['intentId'] === 'string' ? { intentId: data['intentId'] } : {}),
        ...(typeof data['intentSequence'] === 'number' ? { intentSequence: data['intentSequence'] } : {}),
        acknowledgedReceipt: typeof data['acknowledgedReceipt'] === 'string' ? data['acknowledgedReceipt'] : '',
        local: new Map(isUnknownArray(data['local']) ? data['local'].filter(isRecord).flatMap(row => typeof row['path'] === 'string' ? [[row['path'], row['value']] as const] : []) : []),
        units: isUnknownArray(data['unitConflicts']) ? data['unitConflicts'].filter(isNativeUnitConflict).length : 0,
        ...(typeof data['issue'] === 'string' ? { issue: data['issue'] } : {}),
      };
      setNativeIssue(typeof data['issue'] === 'string' ? data['issue'] : '');
      if (workspace?.role === 'concept') {
        if (!syncing.current && !nativeOperation.current) setBusy(false);
        return;
      }
      const nextBundle = isBundle(data['bundle']) ? data['bundle'] : undefined;
      const nextSourceBase = isBundle(data['sourceBase']) ? data['sourceBase'] : undefined;
      setBundle(previous => previous && nextBundle && previous.revision === nextBundle.revision && sameSourceValue(previous.nativeOptions, nextBundle.nativeOptions) && sameSourceValue(previous.files, nextBundle.files) ? previous : nextBundle);
      setSourceBase(previous => previous && nextSourceBase && previous.revision === nextSourceBase.revision && sameSourceValue(previous.files, nextSourceBase.files) ? previous : nextSourceBase);
      setChanged(Number(data['changed']));
      setRecovery(data['recovery'] === true);
      const units = isUnknownArray(data['unitConflicts']) ? data['unitConflicts'].filter(isNativeUnitConflict) : [];
      setUnitConflicts(units);
      if (typeof data['issue'] === 'string') setMessage(data['issue']);
      else if (data['recovery'] === true) {
        setView('changes');
        setMessage('Finish the interrupted snapshot update.');
      } else if (nextBundle) {
        const count = Number(data['changed']);
        setMessage(count ? `${count} local ${count === 1 ? 'change' : 'changes'} waiting to sync.` : 'Figma values up to date.');
      } else {
        setMessage('Connect a project or open a snapshot to begin.');
      }
      if (units.length) setView('changes');
      if (isUnknownArray(data['local'])) {
        const nextLocal = new Map<string, unknown>(data['local'].filter(isRecord).filter(row => typeof row['path'] === 'string').map(row => [typeof row['path'] === 'string' ? row['path'] : '', row['value']]));
        setLocal(previous => previous.size === nextLocal.size && [...nextLocal].every(([key, value]) => previous.has(key) && sameSourceValue(previous.get(key), value)) ? previous : nextLocal);
      }
      if (!syncing.current && !nativeOperation.current && !proposalIntent.current) setBusy(false);
      if (
        connection &&
        workspace?.role === 'library' &&
        previousNative.bundle &&
        nativeSnapshot.current.bundle &&
        (previousNative.bundle.revision !== nativeSnapshot.current.bundle.revision || previousNative.acknowledgedReceipt !== nativeSnapshot.current.acknowledgedReceipt) &&
        !nativeOperation.current &&
        !data['issue'] &&
        !data['recovery']
      ) {
        resumeRequired.current = true;
        if (!syncing.current && !pullReview && !mappingReview && !sourceConnection && !sourceReviewNeeded) {
          void pullRemote(connection.url + '#' + connection.secret, true);
          return;
        }
      }
      maybeAutoSync(connection, workspace);
    } else if (data['type'] === 'native-unit-resolved') {
      if (!settleNative(data)) return;
      setBusy(false);
    } else if (data['type'] === 'mapping-review' && isMappingReview(data['review'])) {
      if (!settleNative(data)) return;
      sourceTokensRef.current?.closeReview();
      setMappingReview(data['review']); setView('changes'); setBusy(false); syncing.current = false;
    } else if (data['type'] === 'source-edited' || data['type'] === 'pulled' && data['request'] === 'edit-source') {
      if (!settleNative(data)) return;
      const appliedForm = pendingSourceForm.current; pendingSourceForm.current = undefined;
      if (appliedForm) { const remaining = sourceForms.filter(form => form !== appliedForm && !sameSourceValue(form, appliedForm)); setSourceForms(remaining); send({ type: 'save-source-forms', sourceForms: remaining }); }
      sourceTokensRef.current?.clearReview();
      const completed = completingSwitch.current;
      if (completed && data['revision'] === completed.revision) {
        completingSwitch.current = undefined; setSourceConnection(undefined);
        const remaining = sourceForms.filter(form => !completed.originals.some(original => sameSourceValue(original, form)));
        const nextForms = [...completed.carried, ...remaining]; setSourceForms(nextForms); send({ type: 'save-source-forms', sourceForms: nextForms });
        if (completed.previous && (!connectionAttempt.current || completed.previous.url !== connectionAttempt.current.target.url || completed.previous.secret !== connectionAttempt.current.target.secret)) {
          void remoteRequest(completed.previous, 'POST', { action: 'disconnect' }).catch((error: unknown) => {
            if (!(error instanceof ConnectionError) || ![401, 403, 410].includes(error.status)) setAlertMessage('Previous device access could not be revoked. Revoke it in Foundry.');
          });
        }
        if (completed.offline) {
          send({ type: 'forget-connection' }); setConnection(undefined); setWorkspace(undefined); setSavedConnection(''); setConnectionText(''); setMappingReview(undefined); setPullDrafts([]); setConflicts([]); setPullReview(undefined); setSourceReviewNeeded(false); setBusy(false); syncing.current = false; return;
        }
      }
      setMappingReview(undefined);
      setBusy(false); syncing.current = false; setMessage('Source edits saved in this Figma file.');
      maybeAutoSync(connection, workspace, { switched: Boolean(completed) });
    } else if (data['type'] === 'preview-restored') {
      if (!settleNative(data)) return; setBusy(false); setNotice('Figma preview restored.');
    } else if (data['type'] === 'pulled') {
      if (!settleNative(data)) return;
      sourceTokensRef.current?.clearReview();
      const completed = completingSwitch.current;
      if (completed && data['revision'] === completed.revision) {
        completingSwitch.current = undefined; setSourceConnection(undefined);
        const remaining = sourceForms.filter(form => !completed.originals.some(original => sameSourceValue(original, form)));
        const nextForms = [...completed.carried, ...remaining]; setSourceForms(nextForms); send({ type: 'save-source-forms', sourceForms: nextForms });
        if (completed.previous && (!connectionAttempt.current || completed.previous.url !== connectionAttempt.current.target.url || completed.previous.secret !== connectionAttempt.current.target.secret)) {
          void remoteRequest(completed.previous, 'POST', { action: 'disconnect' }).catch((error: unknown) => {
            if (!(error instanceof ConnectionError) || ![401, 403, 410].includes(error.status)) setAlertMessage('Previous device access could not be revoked. Revoke it in Foundry.');
          });
        }
        if (completed.offline) {
          send({ type: 'forget-connection' }); setConnection(undefined); setWorkspace(undefined); setSavedConnection(''); setConnectionText(''); setMappingReview(undefined); setPullDrafts([]); setConflicts([]); setPullReview(undefined); setSourceReviewNeeded(false); setBusy(false); syncing.current = false; return;
        }
      }
      const committed = commitConnection();
      const activeConnection = committed?.target ?? connection;
      const activeWorkspace = committed?.workspace ?? workspace;
      setMappingReview(undefined);
      setPullDrafts([]);
      setMessage(activeWorkspace ? 'Saved to cloud.' : 'Source snapshot applied.');
      setNotice(activeWorkspace ? 'Project synced.' : 'Snapshot applied.');
      setConflicts([]);
      setPullReview(undefined);
      setBusy(false);
      syncing.current = false;
      setSourceReviewNeeded(false);
      if (nativeSnapshot.current.sourceBase) {
        syncing.current = false;
        setBusy(false);
        maybeAutoSync(activeConnection, activeWorkspace, { switched: Boolean(completed) });
        return;
      }
      if (activeConnection && typeof data['revision'] === 'string') {
        const target = activeConnection;
        const generation = syncOrder.current.current();
        syncing.current = true;
        setBusy(true);
        void request(target, 'POST', { action: 'acknowledge', revision: data['revision'] }, generation)
          .then(async () => {
            connectionSucceeded();
            if (!activeWorkspace || resumeRequired.current) await pullRemote(target.url + '#' + target.secret, resumeRequired.current);
            else {
              syncing.current = false;
              setBusy(!!nativeOperation.current);
              send({ type: 'inspect' });
            }
            return undefined;
          })
          .catch((error: unknown) => {
            if (!syncOrder.current.active(generation) || error instanceof ObsoleteSync) return;
            connectionFailure(error);
            syncing.current = false;
            setBusy(!!nativeOperation.current);
          });
      }
    } else if (data['type'] === 'pull-cancelled') {
      if (!settleNative(data)) return;
      pendingSourceForm.current = undefined;
      setConflicts([]);
      setPullReview(undefined);
      setMappingReview(undefined);
      setMessage(recovery ? 'Review closed. Resume the interrupted update in Changes.' : 'Review cancelled.');
      setBusy(false);
      syncing.current = false;
    } else if (data['type'] === 'error' && typeof data['message'] === 'string') {
      if (data['request'] === 'open-foundry') setPairing(undefined);
      if (data['request'] === 'proposal') {
        const intent = proposalIntent.current;
        if (!intent || data['serial'] !== intent.serial || !syncOrder.current.active(intent.generation)) return;
        proposalIntent.current = undefined;
      } else if (!settleNative(data)) return;
      pendingSourceForm.current = undefined;
      setNativeIssue(data['message']);
      setMessage(data['message']);
      setAlertMessage(data['message']);
      setRefreshing(false);
      setBusy(false);
      syncing.current = false;
    } else if (data['type'] === 'progress' && typeof data['message'] === 'string') {
      if (data['serial'] === undefined || data['serial'] === nativeOperation.current?.serial) {
        setMessage(data['message']);
        const done = typeof data['done'] === 'number' ? data['done'] : undefined;
        const total = typeof data['total'] === 'number' ? data['total'] : undefined;
        const progressValue = done !== undefined && total && total > 0 ? Math.max(0, Math.min(100, Math.round((done / total) * 100))) : undefined;
        setProgressDetail({ message: data['message'], ...(progressValue !== undefined ? { value: progressValue } : {}) });
      }
    } else if (data['type'] === 'library-available' && typeof data['name'] === 'string') {
      setLibrary(data['name']);
      setLibraryCompatible(data['compatible'] === true);
    } else if (data['type'] === 'library-built') {
      if (!settleNative(data)) return;
      const collectionCount = typeof data['collections'] === 'number' ? data['collections'] : undefined;
      const styleCount = typeof data['styles'] === 'number' ? data['styles'] : undefined;
      setNotice(
        collectionCount !== undefined || styleCount !== undefined || Number(data['components']) === 0
          ? `Foundations synced: ${collectionCount ?? 0} mode collections, ${styleCount ?? 0} styles.`
          : `UI kit updated: ${Number(data['components'])} component families, ${Number(data['variants'])} variants.`
      );
      if (!syncing.current) setBusy(false);
    } else if (data['type'] === 'conflicts' && isUnknownArray(data['conflicts']) && typeof data['id'] === 'string' && isBundle(data['incoming'])) {
      if (!settleNative(data)) return;
      syncing.current = false;
      setConflicts(data['conflicts'].filter(isConflict));
      const effective = isUnknownArray(data['local'])
        ? new Map(data['local'].filter(isRecord).flatMap(row => typeof row['path'] === 'string' && isLocalValue(row['value']) ? [[row['path'], row['value']] as const] : []))
        : new Map<string, LocalValue>();
      const desired = isUnknownArray(data['desired'])
        ? new Map(data['desired'].filter(isRecord).flatMap(row => typeof row['path'] === 'string' && isLocalValue(row['value']) ? [[row['path'], row['value']] as const] : []))
        : undefined;
      setPullReview({ id: data['id'], incoming: data['incoming'], local: effective, ...(desired ? { desired } : {}) });
      setView('changes');
      setMessage('The same tokens changed in Figma and Foundry. Choose which values to keep.');
      setBusy(false);
    } else if (data['type'] === 'proposal' && 'proposal' in data) {
      const intent = proposalIntent.current;
      if (!intent || data['serial'] !== intent.serial || !syncOrder.current.active(intent.generation)) return;
      proposalIntent.current = undefined;
      const generation = intent.generation;
      const proposal = data['proposal'];
      if (!isTokenProposal(proposal)) {
        setMessage('The Figma change message was invalid.');
        setBusy(false);
        syncing.current = false;
        return;
      }
      if (!proposal.changes.length) {
        setMessage('No local changes to send.');
        setBusy(false);
        syncing.current = false;
        return;
      }
      if (intent.action === 'send') {
        const target = intent.target;
        if (!target) { setBusy(false); syncing.current = false; return; }
        if (resumeRequired.current) {
          void pullRemote(target.url + '#' + target.secret, true);
          return;
        }
        void request(target, 'POST', proposal, generation)
          .then(async result => {
            if (workspace) {
              if (isRecord(result) && result['accepted'] === false && isBundle(result['current']) && isUnknownArray(result['conflicts']) && result['conflicts'].every(isPullConflict)) {
                retainReview({
                  proposal,
                  current: result['current'],
                  conflicts: result['conflicts'],
                  drafts: reviewDrafts(result['drafts']),
                  updated: result['reviewChanged'] === true,
                });
                setView('changes');
                setMessage('Choose which conflicting values to keep.');
                setBusy(false);
                syncing.current = false;
              } else if (isRecord(result) && result['accepted'] === true) {
                await acceptRemote(result, target, generation);
              } else {
                throw new Error('The workspace did not acknowledge these edits.');
              }
            } else {
              setMessage('Changes sent. Review the connection in Foundry.');
              setBusy(false);
              syncing.current = false;
            }
            return undefined;
          })
          .catch((error: unknown) => {
            if (!syncOrder.current.active(generation) || error instanceof ObsoleteSync) return;
            connectionFailure(error);
            setBusy(false);
            syncing.current = false;
          });
      } else {
        setExported(proposal);
        const url = URL.createObjectURL(new Blob([JSON.stringify(proposal, null, 2)], { type: 'application/json' }));
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'token-proposal.json';
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setNotice('Downloaded token-proposal.json.');
        setMessage('Import token-proposal.json in Foundry to review and apply these changes.');
        setBusy(false);
      }
    }
  });

  useEffect(() => {
    const receive = (event: MessageEvent<unknown>) => onMessage(event);
    window.addEventListener('message', receive);
    send({ type: 'inspect' });
    send({ type: 'restore-connection' });
    send({ type: 'restore-source-forms' });
    return () => window.removeEventListener('message', receive);
  }, []);

  useEffect(() => syncFigmaTheme(), []);

  const pulse = useEffectEvent(() => {
    if (document.hidden || Date.now() < retry.current.after || syncing.current || nativeOperation.current) return;
    if (resumeRequired.current && connection && !recovery && !pullReview && !sourceConnection && !sourceReviewNeeded) {
      void pullRemote(connection.url + '#' + connection.secret, true);
      return;
    }
    if (retryConnection.current && !busy && !recovery && !sourceConnection && !sourceReviewNeeded) {
      void pullRemote(retryConnection.current.code, retryConnection.current.resume);
      return;
    }
    if (pairing) {
      if (Date.now() - pairing.started > 10 * 60 * 1000) {
        setPairing(undefined);
        setMessage('Pairing timed out. Connect again to continue.');
        return;
      }
      syncing.current = true;
      const generation = syncOrder.current.current();
      void fetch(cleanFoundryOrigin() + '/figma/pairing/' + pairing.id, {
        headers: { Authorization: 'Bearer ' + pairing.secret },
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      })
        .then(async response => {
          if (!response.ok) throw new ConnectionError(response.status, 'The pairing check failed.');
          const result: unknown = await response.json();
          syncOrder.current.assert(generation);
          connectionSucceeded();
          if (isRecord(result) && typeof result['connection'] === 'string') {
            setPairing(undefined);
            setConnectionText(result['connection']);
            await pullRemote(result['connection']);
          }
          return undefined;
        })
        .catch((error: unknown) => {
          if (syncOrder.current.active(generation)) connectionFailure(error);
        })
        .finally(() => {
          if (syncOrder.current.active(generation)) syncing.current = false;
        });
    } else if (connection && workspace && !busy && !recovery && !pullReview && !unitConflicts.length && !nativeSnapshot.current.issue && !sourceConnection && !sourceReviewNeeded) {
      if (changed && workspace.role === 'library' && !serverReview) {
        syncing.current = true;
        requestProposal('send');
      } else {
        syncing.current = true;
        const generation = syncOrder.current.current();
        const target = connection;
        const queryTarget = { ...target, url: target.url + '?since=' + (bundle?.revision ?? '') + '&receipt=' + receipt.current };
        void request(queryTarget, 'GET', undefined, generation)
          .then(async result => {
            if (!isRecord(result) || result['unchanged'] !== true) await acceptRemote(result, target, generation);
            else {
              const identity = workspaceIdentity(result['workspace'], documentIdentity.current);
              if (identity && identity.id !== workspace.id) throw new Error('The project response belongs to another draft.');
              if (identity) setWorkspace(previous => sameSourceValue(previous, identity) ? previous : identity);
              connectionSucceeded();
            }
            return undefined;
          })
          .catch((error: unknown) => {
            if (error instanceof StaleWorkspace || error instanceof ObsoleteSync) return;
            if (syncOrder.current.active(generation)) connectionFailure(error);
          })
          .finally(() => {
            if (syncOrder.current.active(generation)) syncing.current = false;
          });
      }
    }
  });

  useEffect(() => {
    const timer = setInterval(() => pulse(), 3000);
    const wake = () => {
      if (!document.hidden) {
        retry.current = { failures: 0, after: 0 };
        pulse();
      }
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', wake);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', wake);
    };
  }, []);

  const canOpenSnapshot = !busy && !recovery && !unitConflicts.length && !savedConcept && workspace?.role !== 'concept';

  function loadExampleSnapshot() {
    if (savedConcept || workspace?.role === 'concept') {
      setMessage('Concept files use shared library tokens. Edit tokens in the library file.');
      return;
    }
    if (nativeOperation.current) {
      setMessage('Finish the current update before loading another snapshot.');
      return;
    }
    const generation = syncOrder.current.begin();
    proposalIntent.current = undefined;
    setBusy(true, 'load-example');
    setMessage('Loading example tokens…');
    void nextFrame()
      .then(() => figmaBundle(
        openWorkspace('Example', [
          { path: 'reference.tokens.json', text: JSON.stringify(referenceExample, null, 2) + '\n' },
          { path: 'system.tokens.json', text: JSON.stringify(systemExample, null, 2) + '\n' },
          { path: 'component.tokens.json', text: JSON.stringify(componentExample, null, 2) + '\n' },
        ]),
      ))
      .then(snapshot => {
        syncOrder.current.assert(generation);
        setMessage('Importing example tokens into Figma…');
        setView('tokens');

        openLocalSource(snapshot, generation);
        return undefined;
      })
      .catch((error: unknown) => {
        if (!syncOrder.current.active(generation) || error instanceof ObsoleteSync) return;
        setMessage(error instanceof Error ? error.message : String(error));
        setBusy(false);
      });
  }

  const hasAttention = Boolean(unitConflicts.length || recovery || nativeIssue || sourceReviewNeeded || serverReview || conflicts.length || mappingReview);
  const nativeAttention = unitConflicts.length ? 'Unit review' : recovery ? 'Recovery needed' : nativeIssue ? 'Needs attention' : '';

  const tokenCount = useMemo(() => sourceWork ? sourceTokens(sourceWork).length : 0, [sourceWork]);
  const subtitle = workspace
    ? `${workspace.role === 'library' ? 'Library' : 'Concept'}${bundle ? ` · ${tokenCount} source ${tokenCount === 1 ? 'token' : 'tokens'}` : ''}`
    : bundle
      ? `Local snapshot · ${tokenCount} source ${tokenCount === 1 ? 'token' : 'tokens'}`
      : fileContext.name || 'No file selected';

  const changesBadgeVariant = hasAttention ? 'small' as const : changed > 0 || sourceForms.length > 0 ? 'labeled' as const : undefined;
  const changesBadgeText = changed > 0 ? changed : sourceForms.length > 0 ? sourceForms.length : undefined;

  function configureMapping(options: FigmaBundle['nativeOptions']) {
    const native = nativeSnapshot.current;
    const nativeBundle = native.bundle;
    if (!nativeBundle) return;
    const generation = syncOrder.current.current();
    setBusy(true);
    void Promise.resolve()
      .then(() => figmaBundle(sourceWorkspace(nativeBundle, reviewNative.values), options))
      .then(next => {
        syncOrder.current.assert(generation);
        const current = nativeSnapshot.current;
        mutateNative({ type: 'edit-source', bundle: next, revision: current.bundle?.revision, ...(current.sourceBase ? { sourceRevision: current.sourceBase.revision } : {}), nativeValues: [...current.local].map(([path, localValue]) => ({ path, value: localValue })) });
        return undefined;
      })
      .catch((error: unknown) => {
        if (!syncing.current && !nativeOperation.current) setBusy(false);
        if (error instanceof ObsoleteSync) return;
        setAlertMessage(error instanceof Error ? error.message : String(error));
      });
  }

  return <div className="plugin-shell" data-component-assets="">
    <Notification message={connectionProblem || alertMessage || notice} onDismiss={() => { setNotice(''); setAlertMessage(''); setConnectionProblem(''); }} />

    <AppBar
      className="plugin-appbar"
      title={workspace?.name ?? bundle?.name ?? 'TokenFoundry'}
      subtitle={subtitle}
      actions={<>
        <SyncStatus hasFigma={!!fileContext.id || !!bundle} hasSnapshot={!!bundle} connected={!!workspace && !!connection}
          offline={offline} busy={busy} changed={changed} forms={sourceForms.length}
          projectionAttention={unmappedNative.length ? 'Unmapped modes: ' + unmappedNative.flatMap(item => item.modes.map(mode => item.collection + '.' + mode)).join(', ') : ''} nativeAttention={nativeAttention} sourceAttention={!!(sourceReviewNeeded || sourceConnection || serverReview || conflicts.length || mappingReview)} />
        <IconButton size="small" label={view === 'changes' && mappingReview ? 'Refresh mapping review' : 'Refresh Figma'} title={view === 'changes' && mappingReview ? 'Refresh mapping review' : 'Refresh Figma'} loading={refreshing} disabled={busy} onClick={() => { if (view === 'changes' && mappingReview) { mutateNative({ type: 'refresh-mappings' }); } else { setRefreshing(true); send({ type: 'inspect' }); } }}>
          <RefreshCw aria-hidden="true" />
        </IconButton>
      </>}
    />

    <div className="plugin-progress-slot">
      {busy && <Progress className="plugin-progress" {...(progressDetail?.value !== undefined ? { value: progressDetail.value } : {})} label={progressDetail?.message || message || 'Working'} />}
      {busy && progressDetail?.message && (
        <p className="plugin-progress-caption copy-small tone-supporting" aria-hidden="true">{progressDetail.message}</p>
      )}
    </div>

    <main className="plugin-main" data-view={view} data-has-source={!!bundle}>
      <output className="sr-only" aria-live="polite">{message}</output>

      {bundle && <SourceTokensView ref={sourceTokensRef} hidden={view !== 'tokens'} bundle={bundle} local={reviewNative.values} forms={sourceForms} ready={sourceFormsReady} busy={busy || recovery} readOnly={workspace?.role === 'concept' || savedConcept}
        saveForms={next => { setSourceForms(next); send({ type: 'save-source-forms', sourceForms: next }); }}
        apply={applySource} />}
      {view === 'tokens' && !bundle && <TokensView busy={busy} activeAction={activeAction} canOpenSnapshot={canOpenSnapshot}
        onGoToConnect={() => setView('workspace')} onLoadExample={loadExampleSnapshot} onOpenSnapshot={() => upload.current?.click()} />}

      {view === 'changes' && mappingReview && <MappingReviewView key={mappingReview.id} review={mappingReview} busy={busy} local={local} apply={mappingChoices => mutateNative({ type: 'apply-mappings', id: mappingReview.id, mappingChoices })} cancel={cancelReview} />}
      {view === 'changes' && !!switchConflicts.length && sourceConnection && <ConflictReview key={sourceConnection.name} conflicts={sourceConflicts(switchConflicts)} rows={sourceConnection.incoming.variables} localLabel={bundle?.name ?? 'Current'} remoteLabel={sourceConnection.name} busy={busy} drafts={switchDrafts} onDraftsChange={setSwitchDrafts} cancel={() => { setSwitchConflicts([]); setSwitchDrafts([]); }} apply={choices => { void switchSource('carry', choices); }} />}
      {view === 'changes' && !mappingReview && !switchConflicts.length && (
        <ChangesView
          bundle={bundle}
          workspace={workspace}
          connected={!!connection}
          busy={busy}
          activeAction={activeAction}
          offline={offline}
          recovery={recovery}
          nativeIssue={nativeIssue || authored.issue || ''}
          changed={changed}
          localChanges={localChanges}
          sourceChanges={sourceChangesReview} unfinished={sourceForms.length} local={local}
          onEditSource={editSourceChange} onRevertSource={revertAuthored}
          sourceReviewNeeded={sourceReviewNeeded}
          sourceConnection={sourceConnection}
          serverReview={serverReview}
          pullReview={pullReview}
          conflicts={conflicts}
          pullDrafts={pullDrafts}
          reviewNative={reviewNative}
          unitConflicts={unitConflicts}
          exported={exported}
          onDismissExported={() => setExported(undefined)}
          onOpenWorkspace={openFoundryWorkspace}
          onDownloadChanges={() => { setBusy(true); requestProposal('download'); }}
          onResumePull={() => { setBusy(true, 'resume-pull'); mutateNative({ type: 'resume-pull' }); }}
          onResolveNativeUnit={(path, expectedNative, nextValue) => {
            setBusy(true);
            mutateNative({ type: 'resolve-native-unit', path, expectedNative, value: nextValue });
          }}
          onConfirmSourceConnection={mode => { void switchSource(mode); }}
          switchDirty={!!sourceConnection && !!bundle && (!!authored.issue || sourceSwitchPending(bundle, sourceBase, reviewNative.values) || sourceForms.length > 0)}
          canSaveSwitch={!!connection && workspace?.role === 'library' && !sourceForms.length && !nativeIssue}
          onDownloadSource={downloadCurrentSource}
          onReviewForms={() => { const form = sourceForms[0]; if (form) { sourceTokensRef.current?.open({ form }); setView('tokens'); } }}
          onCancelSourceConnection={() => { void cancelSourceConnection(); }}
          onReviewSourceUpdates={() => {
            if (!connection) return;
            const target = connection;
            const generation = syncOrder.current.begin();
            setBusy(true, 'review-source');
            void request(target, 'GET', undefined, generation)
              .then(data => acceptRemote(data, target, generation, true, true))
              .catch((error: unknown) => {
                if (!syncOrder.current.active(generation) || error instanceof ObsoleteSync) return;
                connectionFailure(error);
                setBusy(false);
                syncing.current = false;
              });
          }}
          onServerDraftsChange={drafts => {
            if (!serverReview) return;
            setServerReview(previous => previous && sameSourceValue(previous.proposal, serverReview.proposal) ? { ...previous, drafts } : previous);
            const target = connection;
            const generation = syncOrder.current.current();
            if (target) {
              reviewWrites.current = reviewWrites.current
                .then(async () => {
                  await request(target, 'POST', { action: 'review', revision: serverReview.current.revision, drafts }, generation);
                  return undefined;
                })
                .catch((error: unknown) => {
                  if (syncOrder.current.active(generation) && !(error instanceof ObsoleteSync)) setMessage(error instanceof Error ? error.message : String(error));
                });
            }
          }}
          onApplyServerChoices={choices => {
            if (!connection || !serverReview) return;
            setBusy(true, 'apply-server-choices');
            syncing.current = true;
            const target = connection;
            const generation = syncOrder.current.current();
            void reviewWrites.current
              .then(() => request(target, 'POST', { proposal: serverReview.proposal, choices, revision: serverReview.current.revision }, generation))
              .then(async result => {
                if (isRecord(result) && result['accepted'] === false) throw new Error('The project changed. Refresh its current values before applying choices.');
                await acceptRemote(result, target, generation);
                return undefined;
              })
              .catch((error: unknown) => {
                if (!syncOrder.current.active(generation) || error instanceof ObsoleteSync) return;
                setMessage(error instanceof Error ? error.message : String(error));
                setBusy(false);
                syncing.current = false;
              });
          }}
          onCancelServerReview={() => setView('tokens')}
          onPullDraftsChange={drafts => {
            setPullDrafts(drafts);
          }}
          onApplyPullChoices={choices => {
            if (!pullReview) return;
            try {
              const desired = pullReview.desired
                ? new Map(pullReview.desired)
                : pullValues(bundle, pullReview.incoming, pullReview.local, choices);
              if (pullReview.desired) {
                for (const choice of choices) {
                  if (choice.value === null) throw new Error(`A value is required for ${choice.path}.`);
                  desired.set(choice.path, choice.value);
                }
              }
              pullValues(pullReview.incoming, pullReview.incoming, desired);
              const proposal = changedValues(pullReview.incoming, desired);
              if (proposal.changes.length) {
                const checked = proposalReview(openWorkspace(pullReview.incoming.name, pullReview.incoming.files), pullReview.incoming, proposal);
                if (checked.validationErrors?.length) throw new Error(checked.validationErrors.join('\n'));
              }
              setBusy(true, 'apply-pull-choices');
              mutateNative({ type: 'resolve-pull', id: pullReview.id, choices });
            } catch (cause) {
              setMessage(cause instanceof Error ? cause.message : String(cause));
            }
          }}
          onCancelPullReview={cancelReview}
          onOpenToken={path => {
            const row = bundle?.variables.find(candidate => candidate.path === path);
            if (!row) return;
            setView('tokens');
            sourceTokensRef.current?.open({ native: path });
          }}
          onRevertToken={revertTokenByPath}
        />
      )}

      {mappingOpen && bundle && sourceWork && <MappingSettings key={JSON.stringify(bundle.nativeOptions)} hidden={view !== 'workspace'} close={() => setMappingOpen(false)} initial={bundle.nativeOptions} work={sourceWork} collections={nativeCollections} busy={busy || recovery} review={options => { setMappingOpen(false); configureMapping(options); }} />}
      {view === 'workspace' && !mappingOpen && (
        <div className="plugin-section">
          <ConnectionView
            fileContext={fileContext}
            workspace={workspace}
            connected={!!connection}
            savedConnection={savedConnection}
            connectionText={connectionText}
            pairing={!!pairing}
            foundryOrigin={foundryOrigin}
            onFoundryOriginChange={setFoundryOrigin}
            busy={busy}
            activeAction={activeAction}
            nativeBusy={nativeBusy || !!sourceConnection}
            sourceConnectionPending={!!sourceConnection}
            recovery={recovery}
            unitConflictCount={unitConflicts.length}
            savedConcept={savedConcept}
            hasBundle={!!bundle}
            library={library}
            libraryCompatible={libraryCompatible}
            nativeIssue={nativeIssue || authored.issue || ''}
            onStartPairing={() => {
              invalidateSync();
              const pair = { id: randomToken(), secret: randomToken(), started: Date.now() };
              setPairing(pair);
              const cleanOrigin = cleanFoundryOrigin();
              send({
                type: 'open-foundry',
                connection: `${cleanOrigin}/#pair=${pair.id}&secret=${pair.secret}&document=${encodeURIComponent(fileContext.id)}&name=${encodeURIComponent(fileContext.name)}&role=${workspace?.role ?? (savedConcept ? 'concept' : 'library')}`,
              });
            }}
            onCancelPairing={invalidateSync}
            onConnectionCodeChange={nextCode => {
              invalidateSync();
              setConnectionText(nextCode);
            }}
            onPullRemote={() => { void pullRemote(); }}
            onForgetConnection={() => {
              invalidateSync();
              setBusy(true);
              send({ type: 'forget-connection' });
            }}
            onOpenSnapshot={() => upload.current?.click()}
            onLoadExample={loadExampleSnapshot}
            onOpenPublicEditor={openPublicEditor}
            onOpenWorkspace={openFoundryWorkspace}
            onGoToChanges={() => setView('changes')}
            onBuildLibrary={() => {
              setNotice('');
              setBusy(true, 'build-library');
              setMessage(`Syncing ${library} foundations…`);
              mutateNative({ type: 'build-library' });
            }}
          />
          {bundle && <List data-variant="segmented" aria-label="Variable settings"><li><ListItemButton leading={<FigmaIcon />} trailing={<ChevronRight />} supporting={unmappedNative.length ? unmappedNative.flatMap(item => item.modes.map(mode => item.collection + '.' + mode)).join(', ') + ' · Not mapped' : 'Collections, modes, and preview units'} onClick={() => setMappingOpen(true)}>Figma variables</ListItemButton></li></List>}
        </div>
      )}

      <input
        ref={upload}
        hidden
        type="file"
        accept=".json"
        aria-label="Foundry snapshot"
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          if (savedConcept || workspace?.role === 'concept') {
            setMessage('Concept files use shared library tokens. Edit tokens in the library file.');
            return;
          }
          if (nativeOperation.current) {
            setMessage('Finish the current update before opening another snapshot.');
            return;
          }
          const generation = syncOrder.current.begin();
          proposalIntent.current = undefined;
          setBusy(true, 'open-snapshot');
          setMessage('Reading source snapshot…');
          void file.text()
            .then(async text => {
              await nextFrame();
              return readBundle(text);
            })
            .then(snapshot => {
              syncOrder.current.assert(generation);
              setMessage('Importing snapshot into Figma…');

        openLocalSource(snapshot, generation);
              return undefined;
            })
            .catch((error: unknown) => {
              if (!syncOrder.current.active(generation) || error instanceof ObsoleteSync) return;
              setMessage(error instanceof Error ? error.message : String(error));
              setBusy(false);
            });
        }}
      />
    </main>

    <NavigationBar label="Plugin views" className="plugin-nav" variant="vertical">
      <NavigationItem
        label="Tokens"
        icon={<Tokens />}
        aria-current={view === 'tokens' ? 'page' : undefined}
        onClick={() => { if (view === 'tokens') sourceTokensRef.current?.resetBrowser(); setView('tokens'); }}
      />
      <NavigationItem
        label="Changes"
        icon={<GitCompareArrows />}
        {...(changesBadgeVariant ? { badge: changesBadgeVariant } : {})}
        {...(changesBadgeText !== undefined ? { badgeText: changesBadgeText } : {})}
        aria-current={view === 'changes' ? 'page' : undefined}
        onClick={() => setView('changes')}
      />
      <NavigationItem
        label="Project"
        icon={<DesktopCloud />}
        {...(!connection && pairing ? { badge: 'small' as const } : {})}
        aria-current={view === 'workspace' ? 'page' : undefined}
        onClick={() => setView('workspace')}
      />
    </NavigationBar>
  </div>;
}

const root = document.getElementById('root');
if (!root) throw new Error('The plugin UI root is missing.');
createRoot(root).render(<CompactTokenNavigation value><App /></CompactTokenNavigation>);
