import '../brand/color-theme.css';
import './ui.css';
import {
  clear,
  createBadge,
  createIconButton,
  createList,
  createListItem,
  createNotificationHost,
  createProgressBar,
  el,
  figmaIcon,
  iconChevronRight,
  iconDesktopCloud,
  iconGitCompareArrows,
  iconRefreshCw,
  iconTokens,
} from './views/dom.ts';
import { createChangesView, type ChangesViewHandle } from './views/changes-view.ts';
import { createConflictReview, type ConflictReviewHandle } from './views/conflict-review.ts';
import { createConnectionView, type ConnectionViewHandle } from './views/connection-view.ts';
import { createMappingReviewView, type MappingReviewViewHandle } from './views/mapping-review.ts';
import { createMappingSettings, type MappingSettingsHandle } from './views/mapping-settings.ts';
import { createSourceTokensView, type SourceTokensHandle } from './views/source-tokens-view.ts';
import { renderSyncStatus } from './views/sync-status.ts';
import { renderTokensView } from './views/tokens-view.ts';
import referenceExample from '../examples/reference.tokens.json';
import systemExample from '../examples/system.tokens.json';
import componentExample from '../examples/component.tokens.json';
import { isBundle, isTokenProposal, sameLocalValue, sameSourceValue } from '../integrations/figma/contract.ts';
import type { FigmaBundle, TokenProposal } from '../integrations/figma/contract.ts';
import { isMappingReview, type MappingReview } from '../integrations/figma/mapping-review.ts';
import {
  changedValues,
  importedValue,
  isAcknowledgement,
  isLocalValue,
  isPullConflict,
  pullValues,
  type LocalValue,
  type PullChoice,
  type PullConflict,
} from '../integrations/figma/merge.ts';
import { isNativeCollections, type NativeCollectionInfo } from '../integrations/figma/native-mapping.ts';
import { figmaBundle, proposalReview, readBundle } from '../integrations/figma/projection.ts';
import type { ConflictDraft } from '../integrations/figma/recovery.ts';
import { sourceChanges, sourceChoices, sourceConflicts } from '../integrations/figma/source-changes.ts';
import { identifySubmission, isOlderReceipt } from '../integrations/figma/submission.ts';
import { parseConnection, parseInviteCode } from '../integrations/figma/transport.ts';
import { isRecord, isUnknownArray } from '../lib/json.ts';
import type { RepositoryConflict } from '../lib/repository-conflict.ts';
import { RepositoryConflicts } from '../lib/repository-merge.ts';
import { openWorkspace, type FileChange, type Review } from '../lib/workspace.ts';
import { isNativeUnitConflict, type NativeUnitConflict } from './native-values.ts';
import { sourceTokens, sourceWorkspace } from './source-editing.ts';
import { isSourceForms, type SourceForm } from './source-forms.ts';
import { authoredChanges, revertSourceChange, type SourceChange } from './source-review.ts';
import { carrySource, carrySourceForms, sourceSwitchPending } from './source-switch.ts';
import { ObsoleteSync, StaleWorkspace, SyncOrder } from './sync-order.ts';
import {
  ConnectionError,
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
} from './ui-types.ts';

const uiClient = randomToken();
const send = (message: Record<string, unknown>) =>
  parent.postMessage({ pluginMessage: { ...message, client: uiClient } }, '*');
const nextFrame = () =>
  new Promise<void>(resolve => {
    requestAnimationFrame(() => resolve());
  });
const openPublicEditor = () => {
  send({ type: 'open-public-editor' });
};

function pendingProposal(native: NativeSnapshot) {
  if (!native.bundle) throw new Error('Open a source first.');
  const values = new Map(
    [...native.local].flatMap(([path, localValue]) => (isLocalValue(localValue) ? [[path, localValue] as const] : [])),
  );
  return native.sourceBase
    ? sourceChanges(native.sourceBase, sourceWorkspace(native.bundle, values))
    : changedValues(native.bundle, values);
}

function mountApp(root: HTMLElement) {
  const syncOrder = new SyncOrder();
  let mappingOpen = false;
  let sourceBase: FigmaBundle | undefined;
  let sourceForms: SourceForm[] = [];
  let pendingSourceForm: SourceForm | undefined;
  let sourceFormsReady = false;
  let view: PluginView = 'tokens';
  let fileContext: FileContext = { id: '', name: '', fileKey: '', selection: [] };
  let workspace: PluginWorkspace | undefined;
  let savedConcept = false;
  let foundryOrigin = DEFAULT_FOUNDRY_ORIGIN;
  let sourceConnection: SourceConnectionPrompt | undefined;
  let switchConflicts: RepositoryConflict[] = [];
  let switchDrafts: ConflictDraft[] = [];
  let savingSwitch: SourceConnectionPrompt | undefined;
  let completingSwitch:
    | {
        revision: string;
        originals: SourceForm[];
        carried: SourceForm[];
        offline: boolean;
        previous: ReturnType<typeof parseConnection> | undefined;
      }
    | undefined;
  let documentIdentity = '';
  let restoredWorkspace: string | undefined;
  let pairing: { id: string; secret: string; started: number } | undefined;
  let serverReview: ServerConflictReview | undefined;
  let reviewWrites: Promise<void> = Promise.resolve();
  let syncing = false;
  let resumeRequired = false;
  let retry = { failures: 0, after: 0 };
  let retryConnection: { code: string; resume: boolean } | undefined;
  let offline = false;
  let receipt = '';
  let nativeSnapshot: NativeSnapshot = {
    local: new Map(),
    changed: 0,
    recovery: false,
    units: 0,
    acknowledgedReceipt: '',
  };
  let sourceReviewNeeded = false;
  let bundle: FigmaBundle | undefined;
  let local = new Map<string, unknown>();
  let changed = 0;
  let nativeIssue = '';
  let unmappedNative: { collection: string; modes: string[] }[] = [];
  let message = 'Connect to Foundry or open a snapshot to begin.';
  let alertMessage = '';
  let notice = '';
  let busy = false;
  let nativeBusy = false;
  let refreshing = false;
  let activeAction: string | undefined;
  let progressDetail: { message: string; value?: number } | undefined;
  let recovery = false;
  let unitConflicts: NativeUnitConflict[] = [];
  let connectionText = '';
  let connection: ReturnType<typeof parseConnection> | undefined;
  let connectionAttempt:
    | {
        target: ReturnType<typeof parseConnection>;
        workspace: PluginWorkspace | undefined;
        name: string;
        expires?: number;
      }
    | undefined;
  let nativeCollections: NativeCollectionInfo[] = [];
  let mappingReview: MappingReview | undefined;
  let savedConnection = '';
  let connectionProblem = '';
  let conflicts: PullConflict[] = [];
  let pullDrafts: ConflictDraft[] = [];
  let pullReview: PullReviewState | undefined;
  let exported: TokenProposal | undefined;
  let library = '';
  let libraryCompatible = false;
  let proposalSerial = 0;
  let nativeSerial = 0;
  let nativeOperation: { serial: number; generation: number; type: string } | undefined;
  let nativeWaiters: (() => void)[] = [];
  let proposalIntent:
    | {
        serial: number;
        action: 'download' | 'send';
        generation: number;
        target?: ReturnType<typeof parseConnection>;
      }
    | undefined;

  function setBusy(next: boolean, action?: string) {
    busy = next;
    if (next) {
      if (action !== undefined) activeAction = action;
    } else {
      activeAction = undefined;
      progressDetail = undefined;
    }
  }

  function releaseNativeWaiters() {
    const waiting = nativeWaiters;
    nativeWaiters = [];
    waiting.forEach(resolve => resolve());
  }

  async function waitForNative(generation: number): Promise<void> {
    syncOrder.assert(generation);
    if (nativeOperation) {
      await new Promise<void>(resolve => {
        nativeWaiters.push(resolve);
      });
      return waitForNative(generation);
    }
  }

  function mutateNative(payload: Record<string, unknown> & { type: string }) {
    const serial = ++nativeSerial;
    nativeOperation = { serial, generation: syncOrder.current(), type: payload.type };
    nativeBusy = true;
    setBusy(true);
    send({ ...payload, serial });
  }

  function settleNative(data: Record<string, unknown>) {
    const operation = nativeOperation;
    if (!operation) return data['serial'] === undefined;
    if (data['request'] !== undefined && data['request'] !== operation.type) return false;
    if (data['serial'] !== operation.serial) return false;
    nativeOperation = undefined;
    nativeBusy = false;
    queueMicrotask(releaseNativeWaiters);
    if (!syncOrder.active(operation.generation)) {
      if (!syncing) setBusy(false);
      return false;
    }
    return true;
  }

  function invalidateSync() {
    syncOrder.begin();
    releaseNativeWaiters();
    proposalIntent = undefined;
    retryConnection = undefined;
    resumeRequired = false;
    pendingSourceForm = undefined;
    sourceConnection = undefined;
    pairing = undefined;
    syncing = false;
    nativeBusy = false;
    if (!nativeOperation) setBusy(false);
  }

  async function request(
    target: ReturnType<typeof parseConnection>,
    method: string,
    body: unknown,
    generation: number,
  ) {
    syncOrder.assert(generation);
    let result: unknown;
    try {
      result = await remoteRequest(target, method, body);
    } catch (error) {
      syncOrder.assert(generation);
      throw error;
    }
    syncOrder.assert(generation);
    if (isRecord(result)) syncOrder.accept(generation, workspaceIdentity(result['workspace'], documentIdentity));
    return result;
  }

  function maybeAutoSync(
    activeConnection: ReturnType<typeof parseConnection> | undefined,
    activeWorkspace: PluginWorkspace | undefined,
    options?: { switched?: boolean },
  ) {
    const snap = nativeSnapshot;
    if (
      activeConnection &&
      activeWorkspace?.role === 'library' &&
      snap.changed > 0 &&
      !snap.issue &&
      !snap.recovery &&
      !syncing &&
      !nativeOperation &&
      !proposalIntent &&
      Date.now() >= retry.after &&
      !document.hidden &&
      !serverReview &&
      !pullReview &&
      !mappingReview &&
      (options?.switched || !sourceConnection) &&
      !sourceReviewNeeded
    ) {
      syncing = true;
      requestProposal('send');
    }
  }

  function requestProposal(action: 'download' | 'send') {
    const serial = ++proposalSerial;
    proposalIntent = {
      serial,
      action,
      generation: syncOrder.current(),
      ...(connection ? { target: connection } : {}),
    };
    try {
      const native = nativeSnapshot;
      send({
        type: 'proposal',
        serial,
        ...(workspace ? { id: workspace.id } : {}),
        ...(native.sourceBase
          ? {
              sourceProposal: pendingProposal(native),
              revision: native.bundle?.revision,
              nativeValues: [...native.local].map(([path, localValue]) => ({ path, value: localValue })),
            }
          : {}),
      });
    } catch (error) {
      proposalIntent = undefined;
      syncing = false;
      setBusy(false);
      alertMessage = error instanceof Error ? error.message : String(error);
      render();
    }
  }

  function connectionFailure(error: unknown) {
    if (error instanceof ObsoleteSync) return;
    const text = error instanceof Error ? error.message : String(error);
    message = text;
    alertMessage = text;
    notice = '';
    if (retryableConnectionError(error)) {
      const failures = Math.min(5, retry.failures + 1);
      retry = { failures, after: Date.now() + Math.min(60_000, 3000 * 2 ** failures) };
      offline = true;
    }
    if (error instanceof ConnectionError && [401, 403, 410].includes(error.status)) {
      invalidateSync();
      connection = undefined;
      connectionProblem = 'Reconnect this device to resume syncing.';
    }
    if (
      error instanceof ConnectionError &&
      (error.code === 'source-baseline-unavailable' || [400, 422].includes(error.status))
    ) {
      sourceReviewNeeded = true;
    }
  }

  function connectionSucceeded() {
    retry = { failures: 0, after: 0 };
    offline = false;
    alertMessage = '';
  }

  function commitConnection() {
    const attempt = connectionAttempt;
    if (!attempt) return undefined;
    connectionAttempt = undefined;
    connection = attempt.target;
    workspace = attempt.workspace;
    savedConcept = attempt.workspace?.role === 'concept';
    savedConnection = attempt.name;
    connectionText = `${attempt.target.url}#${attempt.target.secret}`;
    foundryOrigin = new URL(attempt.target.url).origin;
    send({
      type: 'remember-connection',
      connection: `${attempt.target.url}#${attempt.target.secret}`,
      name: attempt.name,
      concept: attempt.workspace?.role === 'concept',
      ...(attempt.expires !== undefined ? { expires: attempt.expires } : {}),
    });
    return attempt;
  }

  function cancelReview() {
    if (sourceConnection || connectionAttempt) {
      void cancelSourceConnection();
      return;
    }
    pendingSourceForm = undefined;
    pullReview = undefined;
    conflicts = [];
    mutateNative({ type: 'cancel-pull' });
    render();
  }

  async function cancelSourceConnection() {
    const target = sourceConnection?.target ?? connectionAttempt?.target;
    savingSwitch = undefined;
    completingSwitch = undefined;
    pendingSourceForm = undefined;
    switchConflicts = [];
    switchDrafts = [];
    syncOrder.begin();
    releaseNativeWaiters();
    retryConnection = undefined;
    setBusy(true);
    render();
    try {
      if (target && (target.url !== connection?.url || target.secret !== connection.secret)) {
        try {
          await remoteRequest(target, 'POST', { action: 'disconnect' });
        } catch (error) {
          if (!(error instanceof ConnectionError) || ![401, 403, 410].includes(error.status)) throw error;
        }
      }
      connectionAttempt = undefined;
      invalidateSync();
      pullReview = undefined;
      conflicts = [];
      connectionText = connection ? `${connection.url}#${connection.secret}` : '';
      mutateNative({ type: 'cancel-pull' });
      message = 'Connection cancelled. Current source and Figma values kept.';
    } catch (error) {
      if (sourceConnection) {
        sourceConnection = { ...sourceConnection, generation: syncOrder.current() };
      }
      message = `Could not cancel pairing access. Try Cancel again. ${error instanceof Error ? error.message : ''}`;
      setBusy(false);
    }
    render();
  }

  function retainReview(next: ServerConflictReview) {
    serverReview =
      serverReview && sameSourceValue(serverReview.proposal, next.proposal)
        ? { ...next, drafts: serverReview.drafts }
        : next;
  }

  async function acceptRemote(
    data: unknown,
    target: ReturnType<typeof parseConnection> | undefined,
    generation: number,
    confirmed = false,
    reviewSource = false,
  ) {
    await waitForNative(generation);
    if (!isRecord(data)) throw new Error('The workspace response was incomplete.');
    const identity = workspaceIdentity(data['workspace'], documentIdentity);
    const role = identity?.role ?? 'library';
    const differentProject = identity && (workspace?.id ?? restoredWorkspace) !== identity.id;
    const next = await readBundle(
      JSON.stringify(data),
      differentProject ? undefined : nativeSnapshot.bundle?.nativeOptions,
    );
    await waitForNative(generation);
    syncOrder.accept(generation, identity);
    if (reviewSource) resumeRequired = false;
    else if (resumeRequired && target && identity?.role === 'library') {
      await pullRemote(`${target.url}#${target.secret}`, true);
      return;
    }
    if (
      identity &&
      identity.id === (workspace?.id ?? restoredWorkspace) &&
      isAcknowledgement(data['acknowledgement']) &&
      isOlderReceipt(data['acknowledgement'].id, nativeSnapshot.acknowledgedReceipt)
    ) {
      throw new StaleWorkspace('A newer source acknowledgement is already applied.');
    }
    connectionSucceeded();
    const native = nativeSnapshot;
    if (
      !confirmed &&
      target &&
      identity &&
      (workspace?.id ?? restoredWorkspace) !== identity.id &&
      native.bundle &&
      !sameSourceValue(native.bundle.files, next.files) &&
      role === 'library'
    ) {
      sourceConnection = {
        data,
        target,
        incoming: next,
        name: next.name,
        count: sourceTokens(openWorkspace(next.name, next.files)).length,
        generation,
      };
      view = 'changes';
      message = 'Review source change before connecting this file.';
      setBusy(false);
      syncing = false;
      render();
      return;
    }
    if (target) {
      connectionAttempt = {
        target,
        workspace: identity,
        name: next.name,
        ...(typeof data['expires'] === 'number' ? { expires: data['expires'] } : {}),
      };
    }
    const pending = data['pending'];
    if (
      isRecord(pending) &&
      isTokenProposal(pending['proposal']) &&
      isBundle(pending['current']) &&
      isUnknownArray(pending['conflicts']) &&
      pending['conflicts'].every(isPullConflict)
    ) {
      const updated: ServerConflictReview = {
        proposal: pending['proposal'],
        current: pending['current'],
        conflicts: pending['conflicts'],
        drafts: reviewDrafts(pending['drafts']),
        updated: pending['reviewChanged'] === true,
      };
      if (!serverReview) view = 'changes';
      retainReview(updated);
      message = 'Conflicting token edits need review.';
      setBusy(false);
      syncing = false;
      render();
      return;
    }
    if (role === 'library' && (native.recovery || native.units || native.issue)) {
      view = 'changes';
      message = native.issue ?? 'Finish recovery before syncing this workspace.';
      setBusy(false);
      syncing = false;
      render();
      return;
    }
    if (
      identity &&
      identity.id === (workspace?.id ?? restoredWorkspace) &&
      target &&
      role === 'library' &&
      native.bundle &&
      native.changed > 0 &&
      data['accepted'] !== true &&
      !reviewSource
    ) {
      const values = new Map<string, LocalValue>();
      for (const [path, localValue] of native.local) {
        if (!isLocalValue(localValue)) throw new Error(`Review the unsupported value for ${path}.`);
        values.set(path, localValue);
      }
      const proposal = await identifySubmission(
        pendingProposal(native),
        native.acknowledgedReceipt,
        identity.id,
        native.intentId,
        native.intentSequence,
      );
      syncOrder.assert(generation);
      if (nativeOperation || native !== nativeSnapshot) {
        await acceptRemote(data, target, generation, confirmed, reviewSource);
        return;
      }
      if (proposal.changes.length) {
        syncing = true;
        const result = await request(target, 'POST', proposal, generation);
        if (
          isRecord(result) &&
          result['accepted'] === false &&
          isBundle(result['current']) &&
          isUnknownArray(result['conflicts']) &&
          result['conflicts'].every(isPullConflict)
        ) {
          retainReview({
            proposal,
            current: result['current'],
            conflicts: result['conflicts'],
            drafts: reviewDrafts(result['drafts']),
            updated: result['reviewChanged'] === true,
          });
          view = 'changes';
          message = 'Choose which conflicting values to keep.';
          setBusy(false);
          syncing = false;
          render();
          return;
        }
        if (!isRecord(result) || result['accepted'] !== true) {
          throw new Error('The workspace did not accept these edits.');
        }
        await acceptRemote(result, target, generation, true);
        return;
      }
    }
    serverReview = undefined;
    if (isAcknowledgement(data['acknowledgement'])) receipt = data['acknowledgement'].id;
    if (role === 'concept') {
      sourceConnection = undefined;
      commitConnection();
      bundle = next;
      local = new Map(next.variables.map(row => [row.path, row.alias ? { alias: row.alias } : row.value]));
      changed = 0;
      message = 'Connected to shared library tokens.';
      render();
      if (target) await request(target, 'POST', { action: 'acknowledge', revision: next.revision }, generation);
      setBusy(false);
      syncing = false;
      render();
      return;
    }
    setBusy(true);
    syncing = true;
    sourceConnection = savingSwitch;
    mutateNative({
      type: 'pull',
      bundle: next,
      concept: false,
      ...(identity ? { workspace: identity.id } : {}),
      ...(isAcknowledgement(data['acknowledgement']) ? { acknowledgement: data['acknowledgement'] } : {}),
    });
    render();
  }

  async function switchSource(mode: 'save' | 'carry' | 'discard', choices?: readonly PullChoice[]) {
    const prompt = sourceConnection;
    if (!prompt) return;
    const generation = prompt.generation;
    setBusy(true, 'switch-source');
    render();
    try {
      syncOrder.assert(generation);
      let native = nativeSnapshot;
      if (!native.bundle) throw new Error('The current source is unavailable. Reopen the plugin.');
      if (native.recovery || native.units) throw new Error('Finish recovery before switching sources.');
      if (mode === 'save' && sourceForms.length) {
        throw new Error('Finish or reset the unfinished source edits before saving.');
      }
      if (
        mode === 'save' &&
        sourceSwitchPending(
          native.bundle,
          native.sourceBase,
          new Map([...native.local].filter((item): item is [string, LocalValue] => isLocalValue(item[1]))),
        )
      ) {
        if (!connection || workspace?.role !== 'library') {
          throw new Error('Connect the current source to save it, or carry its edits into the destination.');
        }
        if (native.issue) throw new Error('Review the current Figma edits before saving.');
        savingSwitch = prompt;
        const target = connection;
        const proposal = await identifySubmission(
          pendingProposal(native),
          native.acknowledgedReceipt,
          workspace.id,
          native.intentId,
          native.intentSequence,
        );
        const result = await request(target, 'POST', proposal, generation);
        if (
          isRecord(result) &&
          result['accepted'] === false &&
          isBundle(result['current']) &&
          isUnknownArray(result['conflicts']) &&
          result['conflicts'].every(isPullConflict)
        ) {
          retainReview({
            proposal,
            current: result['current'],
            conflicts: result['conflicts'],
            drafts: reviewDrafts(result['drafts']),
            updated: result['reviewChanged'] === true,
          });
          setBusy(false);
          notice = 'Resolve the current project conflicts, then choose Save again.';
          render();
          return;
        }
        if (!isRecord(result) || result['accepted'] !== true) {
          throw new Error('The current project did not accept these edits.');
        }
        await acceptRemote(result, target, generation, true);
        await waitForNative(generation);
        native = nativeSnapshot;
        if (native.sourceBase || native.recovery || native.issue || !native.bundle) {
          sourceConnection = prompt;
          setBusy(false);
          render();
          return;
        }
      }
      if (!native.bundle) throw new Error('The current source changed. Review switching again.');
      const values = new Map([...native.local].filter((item): item is [string, LocalValue] => isLocalValue(item[1])));
      const prepared =
        mode === 'carry'
          ? await carrySource(
              native.bundle,
              native.sourceBase,
              values,
              prompt.incoming,
              choices ? sourceChoices(switchConflicts, choices) : [],
            )
          : { bundle: prompt.incoming };
      syncOrder.assert(generation);
      if (prompt.target && isRecord(prompt.data)) {
        connectionAttempt = {
          target: prompt.target,
          workspace: workspaceIdentity(prompt.data['workspace'], documentIdentity),
          name: prompt.name,
          ...(typeof prompt.data['expires'] === 'number' ? { expires: prompt.data['expires'] } : {}),
        };
      }
      completingSwitch = {
        revision: prepared.bundle.revision,
        originals: sourceForms,
        carried: mode === 'carry' ? carrySourceForms(sourceForms, native.bundle, prepared.bundle) : [],
        offline: !prompt.target,
        previous: connection,
      };
      savingSwitch = undefined;
      switchConflicts = [];
      switchDrafts = [];
      mutateNative({
        type: 'pull',
        bundle: prepared.bundle,
        ...('sourceBase' in prepared && prepared.sourceBase ? { sourceBase: prepared.sourceBase } : {}),
        workspace:
          prompt.target && isRecord(prompt.data)
            ? workspaceIdentity(prompt.data['workspace'], documentIdentity)?.id ?? ''
            : '',
        concept: false,
        switch: {
          revision: native.bundle.revision,
          ...(native.sourceBase ? { sourceRevision: native.sourceBase.revision } : {}),
          nativeValues: [...native.local].map(([path, value]) => ({ path, value })),
        },
      });
    } catch (error) {
      if (error instanceof ObsoleteSync) return;
      if (error instanceof RepositoryConflicts) {
        switchConflicts = error.conflicts;
        setBusy(false);
        render();
        return;
      }
      setBusy(false);
      alertMessage = error instanceof Error ? error.message : String(error);
    }
    render();
  }

  function openLocalSource(incoming: FigmaBundle, generation: number) {
    if (nativeSnapshot.bundle) {
      sourceConnection = {
        data: incoming,
        incoming,
        name: incoming.name,
        count: sourceTokens(openWorkspace(incoming.name, incoming.files)).length,
        generation,
      };
      view = 'changes';
      setBusy(false);
      render();
      return;
    }
    mutateNative({ type: 'pull', bundle: incoming });
    render();
  }

  function getAuthored() {
    if (!bundle) return {};
    const values = new Map(
      [...local].flatMap(([path, val]) => (isLocalValue(val) ? [[path, val] as const] : [])),
    );
    try {
      return { work: sourceWorkspace(bundle, values), values };
    } catch (error) {
      return {
        work: openWorkspace(bundle.name, bundle.files),
        issue: error instanceof Error ? error.message : String(error),
        values,
      };
    }
  }

  function downloadCurrentSource() {
    const { work } = getAuthored();
    if (!work) return;
    void figmaBundle(work, bundle?.nativeOptions)
      .then(snapshot => {
        const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }));
        const link = el('a', { href: url, download: 'figma-snapshot.json' });
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return undefined;
      })
      .catch((error: unknown) => {
        alertMessage = error instanceof Error ? error.message : String(error);
        render();
      });
  }

  const cleanFoundryOrigin = () => (foundryOrigin.trim() || DEFAULT_FOUNDRY_ORIGIN).replace(/\/+$/u, '');
  const openFoundryWorkspace = () => {
    if (workspace) send({ type: 'open-workspace', id: workspace.id, origin: cleanFoundryOrigin() });
  };

  function revertTokenByPath(path: string) {
    const native = nativeSnapshot;
    const value = native.local.get(path);
    if (!native.bundle || !isLocalValue(value)) return;
    mutateNative({ type: 'restore-preview', path, revision: native.bundle.revision, expected: value });
    render();
  }

  function applySource(review: Review, form?: SourceForm) {
    const native = nativeSnapshot;
    if (!native.bundle) return;
    if (review.validationErrors?.length) {
      alertMessage = review.validationErrors.join('\n');
      render();
      return;
    }
    const generation = syncOrder.current();
    pendingSourceForm = form;
    setBusy(true);
    render();
    void figmaBundle(review.next, native.bundle.nativeOptions)
      .then(next => {
        syncOrder.assert(generation);
        const current = nativeSnapshot;
        mutateNative({
          type: 'edit-source',
          bundle: next,
          revision: current.bundle?.revision,
          ...(current.sourceBase ? { sourceRevision: current.sourceBase.revision } : {}),
          nativeValues: [...current.local].map(([path, value]) => ({ path, value })),
        });
        render();
        return undefined;
      })
      .catch((error: unknown) => {
        pendingSourceForm = undefined;
        if (!syncing && !nativeOperation) setBusy(false);
        if (error instanceof ObsoleteSync) return;
        alertMessage = error instanceof Error ? error.message : String(error);
        render();
      });
  }

  function editSourceChange(change: SourceChange | FileChange) {
    sourceTokensHandle?.open(
      'parts' in change && change.target
        ? { target: change.target }
        : { file: 'file' in change ? change.file : change.path },
    );
    view = 'tokens';
    render();
  }

  function revertAuthored(change: SourceChange | FileChange) {
    const { work } = getAuthored();
    if (!bundle || !work) return;
    try {
      applySource(revertSourceChange(sourceBase ?? bundle, work, change));
    } catch (error) {
      alertMessage = error instanceof Error ? error.message : String(error);
      render();
    }
  }

  async function pullRemote(code = connectionText, resume = false) {
    const generation = syncOrder.begin();
    proposalIntent = undefined;
    releaseNativeWaiters();
    resumeRequired = false;
    setBusy(true, 'connect');
    syncing = true;
    retryConnection = { code, resume };
    render();
    try {
      let resolvedCode = code;
      if (!resume && resolvedCode.includes('/invites/')) {
        const invite = parseInviteCode(resolvedCode);
        if (!fileContext.id) throw new Error('Waiting for Figma file details. Try again in a moment.');
        message = 'Redeeming pairing code…';
        render();
        const redeemed = await remoteRequest(invite, 'POST', {
          document: fileContext.id,
          name: fileContext.name || 'Figma file',
        });
        syncOrder.assert(generation);
        if (!isRecord(redeemed) || typeof redeemed['connection'] !== 'string') {
          throw new Error('The pairing response did not include a device connection.');
        }
        resolvedCode = redeemed['connection'];
        connectionText = resolvedCode;
      }
      const target = parseConnection(resolvedCode);
      const saved = nativeSnapshot.sourceBase ?? nativeSnapshot.bundle;
      const data =
        resume && saved
          ? await request(
              target,
              'POST',
              {
                action: 'resume',
                revision: saved.revision,
                ...(nativeSnapshot.acknowledgedReceipt
                  ? { acknowledgedReceipt: nativeSnapshot.acknowledgedReceipt }
                  : {}),
              },
              generation,
            )
          : await request(target, 'GET', undefined, generation);
      await acceptRemote(data, target, generation);
      syncOrder.assert(generation);
      retryConnection = undefined;
    } catch (error) {
      if (!syncOrder.active(generation) || error instanceof ObsoleteSync) return;
      if (error instanceof StaleWorkspace) {
        retryConnection = undefined;
        message = error.message;
        setBusy(false);
        syncing = false;
        render();
        return;
      }
      const retryable = retryableConnectionError(error);
      if (!retryable) {
        retryConnection = undefined;
        if (!(error instanceof ConnectionError && error.code === 'source-baseline-unavailable')) {
          connection = undefined;
        }
      }
      connectionFailure(error);
      setBusy(false);
      syncing = false;
    }
    render();
  }

  function configureMapping(options: FigmaBundle['nativeOptions']) {
    const native = nativeSnapshot;
    const nativeBundle = native.bundle;
    if (!nativeBundle) return;
    const generation = syncOrder.current();
    setBusy(true);
    render();
    const values = new Map(
      [...local].flatMap(([path, val]) => (isLocalValue(val) ? [[path, val] as const] : [])),
    );
    void Promise.resolve()
      .then(() => figmaBundle(sourceWorkspace(nativeBundle, values), options))
      .then(next => {
        syncOrder.assert(generation);
        const current = nativeSnapshot;
        mutateNative({
          type: 'edit-source',
          bundle: next,
          revision: current.bundle?.revision,
          ...(current.sourceBase ? { sourceRevision: current.sourceBase.revision } : {}),
          nativeValues: [...current.local].map(([path, localValue]) => ({ path, value: localValue })),
        });
        render();
        return undefined;
      })
      .catch((error: unknown) => {
        if (!syncing && !nativeOperation) setBusy(false);
        if (error instanceof ObsoleteSync) return;
        alertMessage = error instanceof Error ? error.message : String(error);
        render();
      });
  }

  function loadExampleSnapshot() {
    if (savedConcept || workspace?.role === 'concept') {
      message = 'Concept files use shared library tokens. Edit tokens in the library file.';
      render();
      return;
    }
    if (nativeOperation) {
      message = 'Finish the current update before loading another snapshot.';
      render();
      return;
    }
    const generation = syncOrder.begin();
    proposalIntent = undefined;
    setBusy(true, 'load-example');
    message = 'Loading example tokens…';
    render();
    void nextFrame()
      .then(() =>
        figmaBundle(
          openWorkspace('Example', [
            { path: 'reference.tokens.json', text: `${JSON.stringify(referenceExample, null, 2)}\n` },
            { path: 'system.tokens.json', text: `${JSON.stringify(systemExample, null, 2)}\n` },
            { path: 'component.tokens.json', text: `${JSON.stringify(componentExample, null, 2)}\n` },
          ]),
        ),
      )
      .then(snapshot => {
        syncOrder.assert(generation);
        message = 'Importing example tokens into Figma…';
        view = 'tokens';
        openLocalSource(snapshot, generation);
        return undefined;
      })
      .catch((error: unknown) => {
        if (!syncOrder.active(generation) || error instanceof ObsoleteSync) return;
        message = error instanceof Error ? error.message : String(error);
        setBusy(false);
        render();
      });
  }

  function onMessage(event: MessageEvent<unknown>) {
    if (event.source && event.source !== parent && event.source !== window && event.source !== top) return;
    if (!isRecord(event.data) || !isRecord(event.data['pluginMessage'])) return;
    const data = event.data['pluginMessage'];
    if (data['client'] !== undefined && data['client'] !== uiClient) return;

    if (data['type'] === 'native-collections' && isNativeCollections(data['collections'])) {
      nativeCollections = data['collections'];
    } else if (data['type'] === 'source-forms' && isSourceForms(data['forms'])) {
      sourceForms = data['forms'];
      sourceFormsReady = true;
    } else if (data['type'] === 'source-forms-error' && typeof data['message'] === 'string') {
      alertMessage = data['message'];
    } else if (
      data['type'] === 'document' &&
      typeof data['document'] === 'string' &&
      typeof data['name'] === 'string'
    ) {
      documentIdentity = data['document'];
      fileContext = {
        id: data['document'],
        name: data['name'],
        fileKey: typeof data['fileKey'] === 'string' ? data['fileKey'] : '',
        selection: isUnknownArray(data['selection'])
          ? data['selection'].filter(isRecord).flatMap(node =>
              typeof node['id'] === 'string' &&
              typeof node['name'] === 'string' &&
              typeof node['type'] === 'string'
                ? [
                    {
                      id: node['id'],
                      name: node['name'],
                      type: node['type'],
                      tokens: isUnknownArray(node['tokens'])
                        ? node['tokens'].filter(isRecord).flatMap(token =>
                            typeof token['field'] === 'string' && typeof token['path'] === 'string'
                              ? [
                                  {
                                    field: token['field'],
                                    path: token['path'],
                                    remote: token['remote'] === true,
                                  },
                                ]
                              : [],
                          )
                        : [],
                    },
                  ]
                : [],
            )
          : [],
      };
    } else if (data['type'] === 'saved-connection' && typeof data['code'] === 'string') {
      if (typeof data['problem'] === 'string') {
        connectionProblem = data['problem'];
        message = data['problem'];
      }
      if (!data['code'] || connectionText) {
        render();
        return;
      }
      try {
        parseConnection(data['code']);
      } catch {
        render();
        return;
      }
      savedConcept = data['concept'] === true;
      restoredWorkspace = /\/figma\/workspaces\/([a-f0-9]{64})\/files\//u.exec(data['code'])?.[1];
      connectionText = data['code'];
      savedConnection = typeof data['name'] === 'string' ? data['name'] : 'Foundry';
      if (data['resume'] === true) {
        if (nativeSnapshot.recovery) {
          connection = parseConnection(data['code']);
          view = 'changes';
          message = 'Finish the interrupted update before syncing.';
        } else {
          void pullRemote(data['code'], true);
          return;
        }
      }
    } else if (data['type'] === 'connection-forgotten') {
      invalidateSync();
      retryConnection = undefined;
      connectionSucceeded();
      connectionText = '';
      connection = undefined;
      savedConnection = '';
      connectionProblem = '';
      setBusy(false);
      workspace = undefined;
      savedConcept = false;
      serverReview = undefined;
      syncing = false;
      notice = 'Connection forgotten on this device.';
      message = 'Connection forgotten on this device. Your Figma values stay intact.';
    } else if (data['type'] === 'connection-storage-error' && typeof data['message'] === 'string') {
      connectionProblem = data['message'];
    } else if (data['type'] === 'connection-saved') {
      connectionProblem = '';
    } else if (data['type'] === 'state') {
      refreshing = false;
      if (isUnknownArray(data['unmappedModes'])) {
        unmappedNative = data['unmappedModes']
          .filter(isRecord)
          .flatMap(item =>
            typeof item['collection'] === 'string' &&
            isUnknownArray(item['modes']) &&
            item['modes'].every(mode => typeof mode === 'string')
              ? [{ collection: item['collection'], modes: item['modes'] }]
              : [],
          );
      }
      const previousNative = nativeSnapshot;
      nativeSnapshot = {
        ...(isBundle(data['bundle']) ? { bundle: data['bundle'] } : {}),
        ...(isBundle(data['sourceBase']) ? { sourceBase: data['sourceBase'] } : {}),
        changed: Number(data['changed']),
        recovery: data['recovery'] === true,
        ...(typeof data['intentId'] === 'string' ? { intentId: data['intentId'] } : {}),
        ...(typeof data['intentSequence'] === 'number' ? { intentSequence: data['intentSequence'] } : {}),
        acknowledgedReceipt: typeof data['acknowledgedReceipt'] === 'string' ? data['acknowledgedReceipt'] : '',
        local: new Map(
          isUnknownArray(data['local'])
            ? data['local']
                .filter(isRecord)
                .flatMap(row => (typeof row['path'] === 'string' ? [[row['path'], row['value']] as const] : []))
            : [],
        ),
        units: isUnknownArray(data['unitConflicts']) ? data['unitConflicts'].filter(isNativeUnitConflict).length : 0,
        ...(typeof data['issue'] === 'string' ? { issue: data['issue'] } : {}),
      };
      nativeIssue = typeof data['issue'] === 'string' ? data['issue'] : '';
      if (workspace?.role === 'concept') {
        if (!syncing && !nativeOperation) setBusy(false);
        render();
        return;
      }
      const nextBundle = isBundle(data['bundle']) ? data['bundle'] : undefined;
      const nextSourceBase = isBundle(data['sourceBase']) ? data['sourceBase'] : undefined;
      if (
        !(
          bundle &&
          nextBundle &&
          bundle.revision === nextBundle.revision &&
          sameSourceValue(bundle.nativeOptions, nextBundle.nativeOptions) &&
          sameSourceValue(bundle.files, nextBundle.files)
        )
      ) {
        bundle = nextBundle;
      }
      if (
        !(
          sourceBase &&
          nextSourceBase &&
          sourceBase.revision === nextSourceBase.revision &&
          sameSourceValue(sourceBase.files, nextSourceBase.files)
        )
      ) {
        sourceBase = nextSourceBase;
      }
      changed = Number(data['changed']);
      recovery = data['recovery'] === true;
      const units = isUnknownArray(data['unitConflicts']) ? data['unitConflicts'].filter(isNativeUnitConflict) : [];
      unitConflicts = units;
      if (typeof data['issue'] === 'string') message = data['issue'];
      else if (data['recovery'] === true) {
        view = 'changes';
        message = 'Finish the interrupted snapshot update.';
      } else if (nextBundle) {
        const count = Number(data['changed']);
        message = count
          ? `${count} local ${count === 1 ? 'change' : 'changes'} waiting to sync.`
          : 'Figma values up to date.';
      } else {
        message = 'Connect a project or open a snapshot to begin.';
      }
      if (units.length) view = 'changes';
      if (isUnknownArray(data['local'])) {
        const nextLocal = new Map<string, unknown>(
          data['local']
            .filter(isRecord)
            .filter(row => typeof row['path'] === 'string')
            .map(row => [typeof row['path'] === 'string' ? row['path'] : '', row['value']]),
        );
        if (
          !(
            local.size === nextLocal.size &&
            [...nextLocal].every(([key, value]) => local.has(key) && sameSourceValue(local.get(key), value))
          )
        ) {
          local = nextLocal;
        }
      }
      if (!syncing && !nativeOperation && !proposalIntent) setBusy(false);
      if (
        connection &&
        workspace?.role === 'library' &&
        previousNative.bundle &&
        nativeSnapshot.bundle &&
        (previousNative.bundle.revision !== nativeSnapshot.bundle.revision ||
          previousNative.acknowledgedReceipt !== nativeSnapshot.acknowledgedReceipt) &&
        !nativeOperation &&
        !data['issue'] &&
        !data['recovery']
      ) {
        resumeRequired = true;
        if (!syncing && !pullReview && !mappingReview && !sourceConnection && !sourceReviewNeeded) {
          void pullRemote(`${connection.url}#${connection.secret}`, true);
          return;
        }
      }
      maybeAutoSync(connection, workspace);
    } else if (data['type'] === 'native-unit-resolved') {
      if (!settleNative(data)) return;
      setBusy(false);
    } else if (data['type'] === 'mapping-review' && isMappingReview(data['review'])) {
      if (!settleNative(data)) return;
      sourceTokensHandle?.closeReview();
      mappingReview = data['review'];
      view = 'changes';
      setBusy(false);
      syncing = false;
    } else if (data['type'] === 'source-edited' || (data['type'] === 'pulled' && data['request'] === 'edit-source')) {
      if (!settleNative(data)) return;
      const appliedForm = pendingSourceForm;
      pendingSourceForm = undefined;
      if (appliedForm) {
        const remaining = sourceForms.filter(form => form !== appliedForm && !sameSourceValue(form, appliedForm));
        sourceForms = remaining;
        send({ type: 'save-source-forms', sourceForms: remaining });
      }
      sourceTokensHandle?.clearReview();
      const completed = completingSwitch;
      if (completed && data['revision'] === completed.revision) {
        completingSwitch = undefined;
        sourceConnection = undefined;
        const remaining = sourceForms.filter(
          form => !completed.originals.some(original => sameSourceValue(original, form)),
        );
        const nextForms = [...completed.carried, ...remaining];
        sourceForms = nextForms;
        send({ type: 'save-source-forms', sourceForms: nextForms });
        if (
          completed.previous &&
          (!connectionAttempt ||
            completed.previous.url !== connectionAttempt.target.url ||
            completed.previous.secret !== connectionAttempt.target.secret)
        ) {
          void remoteRequest(completed.previous, 'POST', { action: 'disconnect' }).catch((error: unknown) => {
            if (!(error instanceof ConnectionError) || ![401, 403, 410].includes(error.status)) {
              alertMessage = 'Previous device access could not be revoked. Revoke it in Foundry.';
              render();
            }
          });
        }
        if (completed.offline) {
          send({ type: 'forget-connection' });
          connection = undefined;
          workspace = undefined;
          savedConnection = '';
          connectionText = '';
          mappingReview = undefined;
          pullDrafts = [];
          conflicts = [];
          pullReview = undefined;
          sourceReviewNeeded = false;
          setBusy(false);
          syncing = false;
          render();
          return;
        }
      }
      mappingReview = undefined;
      setBusy(false);
      syncing = false;
      message = 'Source edits saved in this Figma file.';
      maybeAutoSync(connection, workspace, { switched: Boolean(completed) });
    } else if (data['type'] === 'preview-restored') {
      if (!settleNative(data)) return;
      setBusy(false);
      notice = 'Figma preview restored.';
    } else if (data['type'] === 'pulled') {
      if (!settleNative(data)) return;
      sourceTokensHandle?.clearReview();
      const completed = completingSwitch;
      if (completed && data['revision'] === completed.revision) {
        completingSwitch = undefined;
        sourceConnection = undefined;
        const remaining = sourceForms.filter(
          form => !completed.originals.some(original => sameSourceValue(original, form)),
        );
        const nextForms = [...completed.carried, ...remaining];
        sourceForms = nextForms;
        send({ type: 'save-source-forms', sourceForms: nextForms });
        if (
          completed.previous &&
          (!connectionAttempt ||
            completed.previous.url !== connectionAttempt.target.url ||
            completed.previous.secret !== connectionAttempt.target.secret)
        ) {
          void remoteRequest(completed.previous, 'POST', { action: 'disconnect' }).catch((error: unknown) => {
            if (!(error instanceof ConnectionError) || ![401, 403, 410].includes(error.status)) {
              alertMessage = 'Previous device access could not be revoked. Revoke it in Foundry.';
              render();
            }
          });
        }
        if (completed.offline) {
          send({ type: 'forget-connection' });
          connection = undefined;
          workspace = undefined;
          savedConnection = '';
          connectionText = '';
          mappingReview = undefined;
          pullDrafts = [];
          conflicts = [];
          pullReview = undefined;
          sourceReviewNeeded = false;
          setBusy(false);
          syncing = false;
          render();
          return;
        }
      }
      const committed = commitConnection();
      const activeConnection = committed?.target ?? connection;
      const activeWorkspace = committed?.workspace ?? workspace;
      mappingReview = undefined;
      pullDrafts = [];
      message = activeWorkspace ? 'Saved to cloud.' : 'Source snapshot applied.';
      notice = activeWorkspace ? 'Project synced.' : 'Snapshot applied.';
      conflicts = [];
      pullReview = undefined;
      setBusy(false);
      syncing = false;
      sourceReviewNeeded = false;
      if (nativeSnapshot.sourceBase) {
        syncing = false;
        setBusy(false);
        maybeAutoSync(activeConnection, activeWorkspace, { switched: Boolean(completed) });
        render();
        return;
      }
      if (activeConnection && typeof data['revision'] === 'string') {
        const target = activeConnection;
        const generation = syncOrder.current();
        syncing = true;
        setBusy(true);
        void request(target, 'POST', { action: 'acknowledge', revision: data['revision'] }, generation)
          .then(async () => {
            connectionSucceeded();
            if (!activeWorkspace || resumeRequired) {
              await pullRemote(`${target.url}#${target.secret}`, resumeRequired);
            } else {
              syncing = false;
              setBusy(Boolean(nativeOperation));
              send({ type: 'inspect' });
              render();
            }
            return undefined;
          })
          .catch((error: unknown) => {
            if (!syncOrder.active(generation) || error instanceof ObsoleteSync) return;
            connectionFailure(error);
            syncing = false;
            setBusy(Boolean(nativeOperation));
            render();
          });
      }
    } else if (data['type'] === 'pull-cancelled') {
      if (!settleNative(data)) return;
      pendingSourceForm = undefined;
      conflicts = [];
      pullReview = undefined;
      mappingReview = undefined;
      message = recovery ? 'Review closed. Resume the interrupted update in Changes.' : 'Review cancelled.';
      setBusy(false);
      syncing = false;
    } else if (data['type'] === 'error' && typeof data['message'] === 'string') {
      if (data['request'] === 'open-foundry') pairing = undefined;
      if (data['request'] === 'proposal') {
        const intent = proposalIntent;
        if (!intent || data['serial'] !== intent.serial || !syncOrder.active(intent.generation)) return;
        proposalIntent = undefined;
      } else if (!settleNative(data)) return;
      pendingSourceForm = undefined;
      nativeIssue = data['message'];
      message = data['message'];
      alertMessage = data['message'];
      refreshing = false;
      setBusy(false);
      syncing = false;
    } else if (data['type'] === 'progress' && typeof data['message'] === 'string') {
      if (data['serial'] === undefined || data['serial'] === nativeOperation?.serial) {
        message = data['message'];
        const done = typeof data['done'] === 'number' ? data['done'] : undefined;
        const total = typeof data['total'] === 'number' ? data['total'] : undefined;
        const progressValue =
          done !== undefined && total && total > 0
            ? Math.max(0, Math.min(100, Math.round((done / total) * 100)))
            : undefined;
        progressDetail = {
          message: data['message'],
          ...(progressValue !== undefined ? { value: progressValue } : {}),
        };
      }
    } else if (data['type'] === 'library-available' && typeof data['name'] === 'string') {
      library = data['name'];
      libraryCompatible = data['compatible'] === true;
    } else if (data['type'] === 'library-built') {
      if (!settleNative(data)) return;
      const collectionCount = typeof data['collections'] === 'number' ? data['collections'] : undefined;
      const styleCount = typeof data['styles'] === 'number' ? data['styles'] : undefined;
      notice =
        collectionCount !== undefined || styleCount !== undefined || Number(data['components']) === 0
          ? `Foundations synced: ${collectionCount ?? 0} mode collections, ${styleCount ?? 0} styles.`
          : `UI kit updated: ${Number(data['components'])} component families, ${Number(data['variants'])} variants.`;
      if (!syncing) setBusy(false);
    } else if (
      data['type'] === 'conflicts' &&
      isUnknownArray(data['conflicts']) &&
      typeof data['id'] === 'string' &&
      isBundle(data['incoming'])
    ) {
      if (!settleNative(data)) return;
      syncing = false;
      conflicts = data['conflicts'].filter(isConflict);
      const effective = isUnknownArray(data['local'])
        ? new Map(
            data['local']
              .filter(isRecord)
              .flatMap(row =>
                typeof row['path'] === 'string' && isLocalValue(row['value'])
                  ? [[row['path'], row['value']] as const]
                  : [],
              ),
          )
        : new Map<string, LocalValue>();
      const desired = isUnknownArray(data['desired'])
        ? new Map(
            data['desired']
              .filter(isRecord)
              .flatMap(row =>
                typeof row['path'] === 'string' && isLocalValue(row['value'])
                  ? [[row['path'], row['value']] as const]
                  : [],
              ),
          )
        : undefined;
      pullReview = {
        id: data['id'],
        incoming: data['incoming'],
        local: effective,
        ...(desired ? { desired } : {}),
      };
      view = 'changes';
      message = 'The same tokens changed in Figma and Foundry. Choose which values to keep.';
      setBusy(false);
    } else if (data['type'] === 'proposal' && 'proposal' in data) {
      const intent = proposalIntent;
      if (!intent || data['serial'] !== intent.serial || !syncOrder.active(intent.generation)) return;
      proposalIntent = undefined;
      const generation = intent.generation;
      const proposal = data['proposal'];
      if (!isTokenProposal(proposal)) {
        message = 'The Figma change message was invalid.';
        setBusy(false);
        syncing = false;
        render();
        return;
      }
      if (!proposal.changes.length) {
        message = 'No local changes to send.';
        setBusy(false);
        syncing = false;
        render();
        return;
      }
      if (intent.action === 'send') {
        const target = intent.target;
        if (!target) {
          setBusy(false);
          syncing = false;
          render();
          return;
        }
        if (resumeRequired) {
          void pullRemote(`${target.url}#${target.secret}`, true);
          return;
        }
        void request(target, 'POST', proposal, generation)
          .then(async result => {
            if (workspace) {
              if (
                isRecord(result) &&
                result['accepted'] === false &&
                isBundle(result['current']) &&
                isUnknownArray(result['conflicts']) &&
                result['conflicts'].every(isPullConflict)
              ) {
                retainReview({
                  proposal,
                  current: result['current'],
                  conflicts: result['conflicts'],
                  drafts: reviewDrafts(result['drafts']),
                  updated: result['reviewChanged'] === true,
                });
                view = 'changes';
                message = 'Choose which conflicting values to keep.';
                setBusy(false);
                syncing = false;
              } else if (isRecord(result) && result['accepted'] === true) {
                await acceptRemote(result, target, generation);
              } else {
                throw new Error('The workspace did not acknowledge these edits.');
              }
            } else {
              message = 'Changes sent. Review the connection in Foundry.';
              setBusy(false);
              syncing = false;
            }
            render();
            return undefined;
          })
          .catch((error: unknown) => {
            if (!syncOrder.active(generation) || error instanceof ObsoleteSync) return;
            connectionFailure(error);
            setBusy(false);
            syncing = false;
            render();
          });
      } else {
        exported = proposal;
        const url = URL.createObjectURL(new Blob([JSON.stringify(proposal, null, 2)], { type: 'application/json' }));
        const anchor = el('a', { href: url, download: 'token-proposal.json' });
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        notice = 'Downloaded token-proposal.json.';
        message = 'Import token-proposal.json in Foundry to review and apply these changes.';
        setBusy(false);
      }
    }
    render();
  }

  function pulse() {
    if (document.hidden || Date.now() < retry.after || syncing || nativeOperation) return;
    if (resumeRequired && connection && !recovery && !pullReview && !sourceConnection && !sourceReviewNeeded) {
      void pullRemote(`${connection.url}#${connection.secret}`, true);
      return;
    }
    if (retryConnection && !busy && !recovery && !sourceConnection && !sourceReviewNeeded) {
      void pullRemote(retryConnection.code, retryConnection.resume);
      return;
    }
    if (pairing) {
      const currentPairing = pairing;
      if (Date.now() - currentPairing.started > 10 * 60 * 1000) {
        pairing = undefined;
        message = 'Pairing timed out. Connect again to continue.';
        render();
        return;
      }
      syncing = true;
      const generation = syncOrder.current();
      void fetch(`${cleanFoundryOrigin()}/figma/pairing/${currentPairing.id}`, {
        headers: { Authorization: `Bearer ${currentPairing.secret}` },
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      })
        .then(async response => {
          if (!response.ok) throw new ConnectionError(response.status, 'The pairing check failed.');
          const result: unknown = await response.json();
          syncOrder.assert(generation);
          connectionSucceeded();
          if (isRecord(result) && typeof result['connection'] === 'string') {
            pairing = undefined;
            connectionText = result['connection'];
            await pullRemote(result['connection']);
          }
          return undefined;
        })
        .catch((error: unknown) => {
          if (syncOrder.active(generation)) {
            connectionFailure(error);
            render();
          }
        })
        .finally(() => {
          if (syncOrder.active(generation)) syncing = false;
        });
    } else if (
      connection &&
      workspace &&
      !busy &&
      !recovery &&
      !pullReview &&
      !unitConflicts.length &&
      !nativeSnapshot.issue &&
      !sourceConnection &&
      !sourceReviewNeeded
    ) {
      if (changed && workspace.role === 'library' && !serverReview) {
        syncing = true;
        requestProposal('send');
      } else {
        syncing = true;
        const generation = syncOrder.current();
        const target = connection;
        const activeWorkspace = workspace;
        const queryTarget = {
          ...target,
          url: `${target.url}?since=${bundle?.revision ?? ''}&receipt=${receipt}`,
        };
        void request(queryTarget, 'GET', undefined, generation)
          .then(async result => {
            if (!isRecord(result) || result['unchanged'] !== true) {
              await acceptRemote(result, target, generation);
            } else {
              const identity = workspaceIdentity(result['workspace'], documentIdentity);
              if (identity && identity.id !== activeWorkspace.id) {
                throw new Error('The project response belongs to another draft.');
              }
              if (identity && !sameSourceValue(workspace, identity)) {
                workspace = identity;
                render();
              }
              connectionSucceeded();
            }
            return undefined;
          })
          .catch((error: unknown) => {
            if (error instanceof StaleWorkspace || error instanceof ObsoleteSync) return;
            if (syncOrder.active(generation)) {
              connectionFailure(error);
              render();
            }
          })
          .finally(() => {
            if (syncOrder.active(generation)) syncing = false;
          });
      }
    }
  }

  // Shell DOM construction
  const notificationHost = createNotificationHost();

  const titleEl = el('h1', { class: 'md-appbar-title' }, 'TokenFoundry');
  const subtitleEl = el('p', { class: 'md-appbar-subtitle copy-small tone-supporting' });
  const syncStatusSlot = el('span');
  const refreshBtnHost = el('span');
  const appBar = el(
    'header',
    { class: 'md-appbar plugin-appbar' },
    el(
      'div',
      { class: 'md-appbar-row' },
      el('div', { class: 'md-appbar-copy' }, titleEl, subtitleEl),
      el('div', { class: 'md-appbar-actions' }, syncStatusSlot, refreshBtnHost),
    ),
  );

  const progressSlot = el('div', { class: 'plugin-progress-slot' });
  const mainEl = el('main', { class: 'plugin-main', 'data-view': view, 'data-has-source': 'false' });
  const liveMessage = el('output', { class: 'sr-only', 'aria-live': 'polite' });
  const tokensEmptySlot = el('div', { class: 'plugin-stack' });
  const workspaceSlot = el('div', { class: 'plugin-section' });

  const upload = el('input', {
    hidden: true,
    type: 'file',
    accept: '.json',
    'aria-label': 'Foundry snapshot',
  });
  upload.addEventListener('change', () => {
    const file = upload.files?.[0];
    upload.value = '';
    if (!file) return;
    if (savedConcept || workspace?.role === 'concept') {
      message = 'Concept files use shared library tokens. Edit tokens in the library file.';
      render();
      return;
    }
    if (nativeOperation) {
      message = 'Finish the current update before opening another snapshot.';
      render();
      return;
    }
    const generation = syncOrder.begin();
    proposalIntent = undefined;
    setBusy(true, 'open-snapshot');
    message = 'Reading source snapshot…';
    render();
    void file
      .text()
      .then(async text => {
        await nextFrame();
        return readBundle(text);
      })
      .then(snapshot => {
        syncOrder.assert(generation);
        message = 'Importing snapshot into Figma…';
        openLocalSource(snapshot, generation);
        return undefined;
      })
      .catch((error: unknown) => {
        if (!syncOrder.active(generation) || error instanceof ObsoleteSync) return;
        message = error instanceof Error ? error.message : String(error);
        setBusy(false);
        render();
      });
  });

  mainEl.append(liveMessage, tokensEmptySlot, workspaceSlot, upload);

  const navTokensBadgeHost = el('span');
  const navChangesBadgeHost = el('span');
  const navWorkspaceBadgeHost = el('span');

  const navTokens = el(
    'button',
    { type: 'button', class: 'md-nav-item', 'aria-current': 'page' },
    el('span', { class: 'md-nav-icon-wrap' }, iconTokens(18), navTokensBadgeHost),
    el('span', undefined, 'Tokens'),
  );
  navTokens.addEventListener('click', () => {
    if (view === 'tokens') sourceTokensHandle?.resetBrowser();
    view = 'tokens';
    render();
  });

  const navChanges = el(
    'button',
    { type: 'button', class: 'md-nav-item' },
    el('span', { class: 'md-nav-icon-wrap' }, iconGitCompareArrows(18), navChangesBadgeHost),
    el('span', undefined, 'Changes'),
  );
  navChanges.addEventListener('click', () => {
    view = 'changes';
    render();
  });

  const navWorkspace = el(
    'button',
    { type: 'button', class: 'md-nav-item' },
    el('span', { class: 'md-nav-icon-wrap' }, iconDesktopCloud(18), navWorkspaceBadgeHost),
    el('span', undefined, 'Project'),
  );
  navWorkspace.addEventListener('click', () => {
    view = 'workspace';
    render();
  });

  const navBar = el(
    'nav',
    { class: 'md-navigation-bar plugin-nav', 'aria-label': 'Plugin views' },
    navTokens,
    navChanges,
    navWorkspace,
  );

  const shell = el(
    'div',
    { class: 'plugin-shell', 'data-component-assets': '' },
    notificationHost.element,
    appBar,
    progressSlot,
    mainEl,
    navBar,
  );

  clear(root);
  root.appendChild(shell);

  let sourceTokensHandle: SourceTokensHandle | undefined;
  let mappingReviewHandle: MappingReviewViewHandle | undefined;
  let mappingReviewId = '';
  let switchConflictHandle: ConflictReviewHandle | undefined;
  let switchConflictName = '';
  let changesHandle: ChangesViewHandle | undefined;
  let mappingSettingsHandle: MappingSettingsHandle | undefined;
  let mappingSettingsKey = '';
  let connectionHandle: ConnectionViewHandle | undefined;
  let workspaceSettingsListHost: HTMLUListElement | undefined;

  function render() {
    const authored = getAuthored();
    const sourceWork = authored.work;
    const sourceChangesReview =
      bundle && sourceWork ? authoredChanges(sourceBase ?? bundle, sourceWork) : undefined;
    const localChanges =
      bundle?.variables.flatMap(row => {
        const value = authored.values?.get(row.path);
        return (!row.editable || Boolean(authored.issue)) &&
          value !== undefined &&
          !sameLocalValue(value, importedValue(row))
          ? [{ path: row.path, before: importedValue(row), after: value }]
          : [];
      }) ?? [];
    const reviewNative = {
      rows: bundle?.variables ?? [],
      values: authored.values ?? new Map<string, LocalValue>(),
    };
    const canOpenSnapshot =
      !busy && !recovery && !unitConflicts.length && !savedConcept && workspace?.role !== 'concept';
    const hasAttention = Boolean(
      unitConflicts.length ||
        recovery ||
        nativeIssue ||
        sourceReviewNeeded ||
        serverReview ||
        conflicts.length ||
        mappingReview,
    );
    const nativeAttention = unitConflicts.length
      ? 'Unit review'
      : recovery
        ? 'Recovery needed'
        : nativeIssue
          ? 'Needs attention'
          : '';
    const tokenCount = sourceWork ? sourceTokens(sourceWork).length : 0;
    const subtitle = workspace
      ? `${workspace.role === 'library' ? 'Library' : 'Concept'}${bundle ? ` · ${tokenCount} source ${tokenCount === 1 ? 'token' : 'tokens'}` : ''}`
      : bundle
        ? `Local snapshot · ${tokenCount} source ${tokenCount === 1 ? 'token' : 'tokens'}`
        : fileContext.name || 'No file selected';

    const changesBadgeVariant: 'small' | 'labeled' | undefined = hasAttention
      ? 'small'
      : changed > 0 || sourceForms.length > 0
        ? 'labeled'
        : undefined;
    const changesBadgeText = changed > 0 ? changed : sourceForms.length > 0 ? sourceForms.length : undefined;

    notificationHost.update(connectionProblem || alertMessage || notice, () => {
      notice = '';
      alertMessage = '';
      connectionProblem = '';
      render();
    });

    titleEl.textContent = workspace?.name ?? bundle?.name ?? 'TokenFoundry';
    subtitleEl.textContent = subtitle;

    clear(syncStatusSlot);
    syncStatusSlot.appendChild(
      renderSyncStatus({
        hasFigma: Boolean(fileContext.id || bundle),
        hasSnapshot: Boolean(bundle),
        connected: Boolean(workspace && connection),
        offline,
        busy,
        changed,
        forms: sourceForms.length,
        projectionAttention: unmappedNative.length
          ? `Unmapped modes: ${unmappedNative.flatMap(item => item.modes.map(mode => `${item.collection}.${mode}`)).join(', ')}`
          : '',
        nativeAttention,
        sourceAttention: Boolean(sourceReviewNeeded || sourceConnection || serverReview || conflicts.length || mappingReview),
      }),
    );

    clear(refreshBtnHost);
    const refreshLabel = view === 'changes' && mappingReview ? 'Refresh mapping review' : 'Refresh Figma';
    refreshBtnHost.appendChild(
      createIconButton({
        size: 'small',
        label: refreshLabel,
        title: refreshLabel,
        loading: refreshing,
        disabled: busy,
        icon: iconRefreshCw(18),
        onClick: () => {
          if (view === 'changes' && mappingReview) {
            mutateNative({ type: 'refresh-mappings' });
            render();
          } else {
            refreshing = true;
            send({ type: 'inspect' });
            render();
          }
        },
      }),
    );

    clear(progressSlot);
    if (busy) {
      progressSlot.appendChild(createProgressBar(progressDetail?.value, progressDetail?.message || message || 'Working'));
      if (progressDetail?.message) {
        progressSlot.appendChild(
          el('p', { class: 'plugin-progress-caption copy-small tone-supporting', 'aria-hidden': 'true' }, progressDetail.message),
        );
      }
    }

    mainEl.setAttribute('data-view', view);
    mainEl.setAttribute('data-has-source', String(Boolean(bundle)));
    liveMessage.textContent = message;

    // Tokens view
    if (bundle) {
      const sourceProps = {
        hidden: view !== 'tokens',
        bundle,
        local: reviewNative.values,
        forms: sourceForms,
        ready: sourceFormsReady,
        busy: busy || recovery,
        readOnly: workspace?.role === 'concept' || savedConcept,
        saveForms: (next: SourceForm[]) => {
          sourceForms = next;
          send({ type: 'save-source-forms', sourceForms: next });
          render();
        },
        apply: applySource,
      };
      if (sourceTokensHandle) {
        sourceTokensHandle.update(sourceProps);
      } else {
        sourceTokensHandle = createSourceTokensView(sourceProps);
        mainEl.insertBefore(sourceTokensHandle.element, tokensEmptySlot);
      }
    } else if (sourceTokensHandle) {
      sourceTokensHandle.element.remove();
      sourceTokensHandle = undefined;
    }

    if (view === 'tokens' && !bundle) {
      tokensEmptySlot.hidden = false;
      clear(tokensEmptySlot);
      tokensEmptySlot.appendChild(
        renderTokensView({
          busy,
          activeAction,
          canOpenSnapshot,
          onGoToConnect: () => {
            view = 'workspace';
            render();
          },
          onLoadExample: loadExampleSnapshot,
          onOpenSnapshot: () => upload.click(),
        }),
      );
    } else {
      tokensEmptySlot.hidden = true;
      clear(tokensEmptySlot);
    }

    // Changes view
    if (view === 'changes') {
      if (mappingReview) {
        changesHandle?.destroy();
        changesHandle?.element.remove();
        changesHandle = undefined;
        switchConflictHandle?.element.remove();
        switchConflictHandle = undefined;
        switchConflictName = '';
        const mrProps = {
          review: mappingReview,
          busy,
          local,
          apply: (mappingChoices: Parameters<MappingReviewViewHandle['update']>[0]['apply'] extends (c: infer C) => void ? C : never) => {
            if (!mappingReview) return;
            mutateNative({ type: 'apply-mappings', id: mappingReview.id, mappingChoices });
            render();
          },
          cancel: cancelReview,
        };
        if (mappingReviewHandle && mappingReviewId === mappingReview.id) {
          mappingReviewHandle.update(mrProps);
        } else {
          mappingReviewHandle?.element.remove();
          mappingReviewId = mappingReview.id;
          mappingReviewHandle = createMappingReviewView(mrProps);
          mainEl.insertBefore(mappingReviewHandle.element, workspaceSlot);
        }
      } else if (switchConflicts.length && sourceConnection) {
        mappingReviewHandle?.element.remove();
        mappingReviewHandle = undefined;
        mappingReviewId = '';
        changesHandle?.destroy();
        changesHandle?.element.remove();
        changesHandle = undefined;
        const activePrompt = sourceConnection;
        const scProps = {
          conflicts: sourceConflicts(switchConflicts),
          rows: activePrompt.incoming.variables,
          localLabel: bundle?.name ?? 'Current',
          remoteLabel: activePrompt.name,
          busy,
          drafts: switchDrafts,
          onDraftsChange: (drafts: ConflictDraft[]) => {
            switchDrafts = drafts;
          },
          cancel: () => {
            switchConflicts = [];
            switchDrafts = [];
            render();
          },
          apply: (choices: PullChoice[]) => {
            void switchSource('carry', choices);
          },
        };
        if (switchConflictHandle && switchConflictName === activePrompt.name) {
          switchConflictHandle.update(scProps);
        } else {
          switchConflictHandle?.element.remove();
          switchConflictName = activePrompt.name;
          switchConflictHandle = createConflictReview(scProps);
          mainEl.insertBefore(switchConflictHandle.element, workspaceSlot);
        }
      } else {
        mappingReviewHandle?.element.remove();
        mappingReviewHandle = undefined;
        mappingReviewId = '';
        switchConflictHandle?.element.remove();
        switchConflictHandle = undefined;
        switchConflictName = '';
        const cvProps = {
          bundle,
          workspace,
          connected: Boolean(connection),
          busy,
          activeAction,
          offline,
          recovery,
          nativeIssue: nativeIssue || authored.issue || '',
          changed,
          localChanges,
          sourceChanges: sourceChangesReview,
          unfinished: sourceForms.length,
          local,
          onEditSource: editSourceChange,
          onRevertSource: revertAuthored,
          sourceReviewNeeded,
          sourceConnection,
          serverReview,
          pullReview,
          conflicts,
          pullDrafts,
          reviewNative,
          unitConflicts,
          exported,
          onDismissExported: () => {
            exported = undefined;
            render();
          },
          onOpenWorkspace: openFoundryWorkspace,
          onDownloadChanges: () => {
            setBusy(true);
            requestProposal('download');
            render();
          },
          onResumePull: () => {
            setBusy(true, 'resume-pull');
            mutateNative({ type: 'resume-pull' });
            render();
          },
          onResolveNativeUnit: (path: string, expectedNative: number, nextValue: number) => {
            setBusy(true);
            mutateNative({ type: 'resolve-native-unit', path, expectedNative, value: nextValue });
            render();
          },
          onConfirmSourceConnection: (mode: 'save' | 'carry' | 'discard') => {
            void switchSource(mode);
          },
          switchDirty: Boolean(
            sourceConnection &&
              bundle &&
              (Boolean(authored.issue) ||
                sourceSwitchPending(bundle, sourceBase, reviewNative.values) ||
                sourceForms.length > 0),
          ),
          canSaveSwitch: Boolean(connection && workspace?.role === 'library' && !sourceForms.length && !nativeIssue),
          onDownloadSource: downloadCurrentSource,
          onReviewForms: () => {
            const form = sourceForms[0];
            if (form) {
              sourceTokensHandle?.open({ form });
              view = 'tokens';
              render();
            }
          },
          onCancelSourceConnection: () => {
            void cancelSourceConnection();
          },
          onReviewSourceUpdates: () => {
            if (!connection) return;
            const target = connection;
            const generation = syncOrder.begin();
            setBusy(true, 'review-source');
            render();
            void request(target, 'GET', undefined, generation)
              .then(data => acceptRemote(data, target, generation, true, true))
              .catch((error: unknown) => {
                if (!syncOrder.active(generation) || error instanceof ObsoleteSync) return;
                connectionFailure(error);
                setBusy(false);
                syncing = false;
                render();
              });
          },
          onServerDraftsChange: (drafts: ConflictDraft[]) => {
            if (!serverReview) return;
            const activeServer = serverReview;
            serverReview = sameSourceValue(activeServer.proposal, serverReview.proposal)
              ? { ...activeServer, drafts }
              : activeServer;
            const target = connection;
            const generation = syncOrder.current();
            if (target) {
              reviewWrites = reviewWrites
                .then(async () => {
                  await request(target, 'POST', { action: 'review', revision: activeServer.current.revision, drafts }, generation);
                  return undefined;
                })
                .catch((error: unknown) => {
                  if (syncOrder.active(generation) && !(error instanceof ObsoleteSync)) {
                    message = error instanceof Error ? error.message : String(error);
                    render();
                  }
                });
            }
          },
          onApplyServerChoices: (choices: PullChoice[]) => {
            if (!connection || !serverReview) return;
            const activeServer = serverReview;
            setBusy(true, 'apply-server-choices');
            syncing = true;
            render();
            const target = connection;
            const generation = syncOrder.current();
            void reviewWrites
              .then(() =>
                request(
                  target,
                  'POST',
                  { proposal: activeServer.proposal, choices, revision: activeServer.current.revision },
                  generation,
                ),
              )
              .then(async result => {
                if (isRecord(result) && result['accepted'] === false) {
                  throw new Error('The project changed. Refresh its current values before applying choices.');
                }
                await acceptRemote(result, target, generation);
                render();
                return undefined;
              })
              .catch((error: unknown) => {
                if (!syncOrder.active(generation) || error instanceof ObsoleteSync) return;
                message = error instanceof Error ? error.message : String(error);
                setBusy(false);
                syncing = false;
                render();
              });
          },
          onCancelServerReview: () => {
            view = 'tokens';
            render();
          },
          onPullDraftsChange: (drafts: ConflictDraft[]) => {
            pullDrafts = drafts;
          },
          onApplyPullChoices: (choices: PullChoice[]) => {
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
                const checked = proposalReview(
                  openWorkspace(pullReview.incoming.name, pullReview.incoming.files),
                  pullReview.incoming,
                  proposal,
                );
                if (checked.validationErrors?.length) throw new Error(checked.validationErrors.join('\n'));
              }
              setBusy(true, 'apply-pull-choices');
              mutateNative({ type: 'resolve-pull', id: pullReview.id, choices });
              render();
            } catch (cause) {
              message = cause instanceof Error ? cause.message : String(cause);
              render();
            }
          },
          onCancelPullReview: cancelReview,
          onOpenToken: (path: string) => {
            const row = bundle?.variables.find(candidate => candidate.path === path);
            if (!row) return;
            view = 'tokens';
            sourceTokensHandle?.open({ native: path });
            render();
          },
          onRevertToken: revertTokenByPath,
        };
        if (changesHandle) {
          changesHandle.update(cvProps);
        } else {
          changesHandle = createChangesView(cvProps);
          mainEl.insertBefore(changesHandle.element, workspaceSlot);
        }
      }
    } else {
      mappingReviewHandle?.element.remove();
      mappingReviewHandle = undefined;
      mappingReviewId = '';
      switchConflictHandle?.element.remove();
      switchConflictHandle = undefined;
      switchConflictName = '';
      changesHandle?.destroy();
      changesHandle?.element.remove();
      changesHandle = undefined;
    }

    // Mapping settings
    if (mappingOpen && bundle && sourceWork) {
      const nextKey = JSON.stringify(bundle.nativeOptions);
      const msProps = {
        hidden: view !== 'workspace',
        close: () => {
          mappingOpen = false;
          render();
        },
        initial: bundle.nativeOptions,
        work: sourceWork,
        collections: nativeCollections,
        busy: busy || recovery,
        review: (options: FigmaBundle['nativeOptions']) => {
          mappingOpen = false;
          configureMapping(options);
        },
      };
      if (mappingSettingsHandle && mappingSettingsKey === nextKey) {
        mappingSettingsHandle.update(msProps);
      } else {
        mappingSettingsHandle?.element.remove();
        mappingSettingsKey = nextKey;
        mappingSettingsHandle = createMappingSettings(msProps);
        mainEl.insertBefore(mappingSettingsHandle.element, workspaceSlot);
      }
    } else {
      mappingSettingsHandle?.element.remove();
      mappingSettingsHandle = undefined;
      mappingSettingsKey = '';
    }

    // Workspace / Project view
    if (view === 'workspace' && !mappingOpen) {
      workspaceSlot.hidden = false;
      const cvProps = {
        fileContext,
        workspace,
        connected: Boolean(connection),
        savedConnection,
        connectionText,
        pairing: Boolean(pairing),
        foundryOrigin,
        onFoundryOriginChange: (origin: string) => {
          foundryOrigin = origin;
        },
        busy,
        activeAction,
        nativeBusy: nativeBusy || Boolean(sourceConnection),
        sourceConnectionPending: Boolean(sourceConnection),
        recovery,
        unitConflictCount: unitConflicts.length,
        savedConcept,
        hasBundle: Boolean(bundle),
        library,
        libraryCompatible,
        nativeIssue: nativeIssue || authored.issue || '',
        onStartPairing: () => {
          invalidateSync();
          const pair = { id: randomToken(), secret: randomToken(), started: Date.now() };
          pairing = pair;
          const cleanOrigin = cleanFoundryOrigin();
          send({
            type: 'open-foundry',
            connection: `${cleanOrigin}/#pair=${pair.id}&secret=${pair.secret}&document=${encodeURIComponent(fileContext.id)}&name=${encodeURIComponent(fileContext.name)}&role=${workspace?.role ?? (savedConcept ? 'concept' : 'library')}`,
          });
          render();
        },
        onCancelPairing: () => {
          invalidateSync();
          render();
        },
        onConnectionCodeChange: (nextCode: string) => {
          invalidateSync();
          connectionText = nextCode;
          render();
        },
        onPullRemote: () => {
          void pullRemote();
        },
        onForgetConnection: () => {
          invalidateSync();
          setBusy(true);
          send({ type: 'forget-connection' });
          render();
        },
        onOpenSnapshot: () => upload.click(),
        onLoadExample: loadExampleSnapshot,
        onOpenPublicEditor: openPublicEditor,
        onOpenWorkspace: openFoundryWorkspace,
        onGoToChanges: () => {
          view = 'changes';
          render();
        },
        onBuildLibrary: () => {
          notice = '';
          setBusy(true, 'build-library');
          message = `Syncing ${library} foundations…`;
          mutateNative({ type: 'build-library' });
          render();
        },
      };

      if (connectionHandle) {
        connectionHandle.update(cvProps);
      } else {
        connectionHandle = createConnectionView(cvProps);
        clear(workspaceSlot);
        workspaceSlot.appendChild(connectionHandle.element);
      }

      if (workspaceSettingsListHost) {
        workspaceSettingsListHost.remove();
        workspaceSettingsListHost = undefined;
      }
      if (bundle) {
        workspaceSettingsListHost = createList({
          variant: 'segmented',
          ariaLabel: 'Variable settings',
          items: [
            createListItem({
              content: 'Figma variables',
              leading: figmaIcon(),
              trailing: iconChevronRight(18),
              supporting: unmappedNative.length
                ? `${unmappedNative.flatMap(item => item.modes.map(mode => `${item.collection}.${mode}`)).join(', ')} · Not mapped`
                : 'Collections, modes, and preview units',
              onClick: () => {
                mappingOpen = true;
                render();
              },
            }),
          ],
        });
        workspaceSlot.appendChild(workspaceSettingsListHost);
      }
    } else {
      workspaceSlot.hidden = true;
    }

    // Bottom Navigation
    if (view === 'tokens') navTokens.setAttribute('aria-current', 'page');
    else navTokens.removeAttribute('aria-current');
    if (view === 'changes') navChanges.setAttribute('aria-current', 'page');
    else navChanges.removeAttribute('aria-current');
    if (view === 'workspace') navWorkspace.setAttribute('aria-current', 'page');
    else navWorkspace.removeAttribute('aria-current');

    clear(navTokensBadgeHost);
    clear(navChangesBadgeHost);
    if (changesBadgeVariant) {
      navChangesBadgeHost.appendChild(createBadge(changesBadgeText, changesBadgeVariant));
    }
    clear(navWorkspaceBadgeHost);
    if (!connection && pairing) {
      navWorkspaceBadgeHost.appendChild(createBadge(undefined, 'small'));
    }
  }

  window.addEventListener('message', onMessage);
  send({ type: 'inspect' });
  send({ type: 'restore-connection' });
  send({ type: 'restore-source-forms' });
  syncFigmaTheme();

  setInterval(() => pulse(), 3000);
  const wake = () => {
    if (!document.hidden) {
      retry = { failures: 0, after: 0 };
      pulse();
    }
  };
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('online', wake);

  render();
}

const root = document.getElementById('root');
if (!root) throw new Error('The plugin UI root is missing.');
mountApp(root);
