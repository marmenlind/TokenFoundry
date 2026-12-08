import { isBundle, isTokenProposal, sameSourceValue } from '../integrations/figma/contract.ts';
import { isAcknowledgement, isLocalValue, isPullConflict, type LocalValue, type PullChoice } from '../integrations/figma/merge.ts';
import { readBundle } from '../integrations/figma/projection.ts';
import type { ConflictDraft } from '../integrations/figma/recovery.ts';
import { identifySubmission, isOlderReceipt } from '../integrations/figma/submission.ts';
import { parseConnection, parseInviteCode } from '../integrations/figma/transport.ts';
import { isRecord, isUnknownArray } from '../lib/json.ts';
import { openWorkspace } from '../lib/workspace.ts';
import type { NativeBridge } from './native-bridge.ts';
import {
  cleanFoundryOrigin,
  pendingProposal,
  yieldUiSlice,
  type ParsedConnection,
  type PluginState,
} from './plugin-state.ts';
import { sourceTokens } from './source-editing.ts';
import { ObsoleteSync, StaleWorkspace } from './sync-order.ts';
import {
  ConnectionError,
  randomToken,
  remoteRequest,
  retryableConnectionError,
  reviewDrafts,
  workspaceIdentity,
  type PluginWorkspace,
  type ServerConflictReview,
} from './ui-types.ts';

export interface RemoteSessionDeps {
  state: PluginState;
  bridge: NativeBridge;
  render: () => void;
  flushRender?: () => void;
}

export interface RemoteSession {
  request: (target: ParsedConnection, method: string, body: unknown, generation: number) => Promise<unknown>;
  maybeAutoSync: (
    activeConnection: ParsedConnection | undefined,
    activeWorkspace: PluginWorkspace | undefined,
    options?: { switched?: boolean },
  ) => void;
  scheduleAutoSync: (
    activeConnection: ParsedConnection | undefined,
    activeWorkspace: PluginWorkspace | undefined,
    options?: { switched?: boolean },
  ) => void;
  requestProposal: (action: 'download' | 'send') => void;
  connectionFailure: (error: unknown) => void;
  connectionSucceeded: () => void;
  commitConnection: () => PluginState['connectionAttempt'];
  cancelReview: () => void;
  cancelSourceConnection: () => Promise<void>;
  retainReview: (next: ServerConflictReview) => void;
  acceptRemote: (
    data: unknown,
    target: ParsedConnection | undefined,
    generation: number,
    confirmed?: boolean,
    reviewSource?: boolean,
    background?: boolean,
  ) => Promise<void>;
  pullRemote: (code?: string, resume?: boolean, background?: boolean) => Promise<void>;
  pulse: () => void;
  startPairing: () => void;
  reviewSourceUpdates: () => void;
  saveServerDrafts: (drafts: ConflictDraft[]) => void;
  applyServerChoices: (choices: PullChoice[]) => void;
}

export function createRemoteSession({ state, bridge, render, flushRender }: RemoteSessionDeps): RemoteSession {
  let autoSyncTimer: ReturnType<typeof setTimeout> | undefined;

  function clearAutoSyncTimer() {
    if (autoSyncTimer !== undefined) {
      clearTimeout(autoSyncTimer);
      autoSyncTimer = undefined;
    }
  }

  async function request(target: ParsedConnection, method: string, body: unknown, generation: number) {
    state.syncOrder.assert(generation);
    let result: unknown;
    try {
      result = await remoteRequest(target, method, body);
    } catch (error) {
      state.syncOrder.assert(generation);
      throw error;
    }
    state.syncOrder.assert(generation);
    if (isRecord(result)) state.syncOrder.accept(generation, workspaceIdentity(result['workspace'], state.documentIdentity));
    return result;
  }

  function requestProposal(action: 'download' | 'send') {
    const serial = ++state.proposalSerial;
    state.proposalIntent = {
      serial,
      action,
      generation: state.syncOrder.current(),
      ...(state.connection ? { target: state.connection } : {}),
    };
    try {
      const native = state.nativeSnapshot;
      bridge.send({
        type: 'proposal',
        serial,
        ...(state.workspace ? { id: state.workspace.id } : {}),
        ...(native.sourceBase
          ? {
              sourceProposal: pendingProposal(native),
              revision: native.bundle?.revision,
              nativeValues: [...native.local].map(([path, localValue]) => ({ path, value: localValue })),
            }
          : {}),
      });
    } catch (error) {
      state.proposalIntent = undefined;
      state.syncing = false;
      bridge.setBusy(false);
      state.alertMessage = error instanceof Error ? error.message : String(error);
      render();
    }
  }

  function maybeAutoSync(
    activeConnection: ParsedConnection | undefined,
    activeWorkspace: PluginWorkspace | undefined,
    options?: { switched?: boolean },
  ) {
    const snap = state.nativeSnapshot;
    if (
      activeConnection &&
      activeWorkspace?.role === 'library' &&
      snap.changed > 0 &&
      !snap.issue &&
      !snap.recovery &&
      !state.syncing &&
      !state.nativeOperation &&
      !state.proposalIntent &&
      Date.now() >= state.retry.after &&
      !document.hidden &&
      !state.serverReview &&
      !state.pullReview &&
      !state.mappingReview &&
      !state.localAction &&
      !state.documentLock &&
      (options?.switched || !state.sourceConnection) &&
      !state.sourceReviewNeeded
    ) {
      state.syncing = true;
      requestProposal('send');
    }
  }

  function scheduleAutoSync(
    activeConnection: ParsedConnection | undefined,
    activeWorkspace: PluginWorkspace | undefined,
    options?: { switched?: boolean },
  ) {
    clearAutoSyncTimer();
    const generation = state.syncOrder.current();
    autoSyncTimer = setTimeout(() => {
      autoSyncTimer = undefined;
      if (!state.syncOrder.active(generation)) return;
      maybeAutoSync(activeConnection, activeWorkspace, options);
    }, 400);
  }

  function connectionFailure(error: unknown) {
    if (error instanceof ObsoleteSync) return;
    const text = error instanceof Error ? error.message : String(error);
    state.message = text;
    state.alertMessage = text;
    state.notice = '';
    if (retryableConnectionError(error)) {
      const failures = Math.min(5, state.retry.failures + 1);
      state.retry = { failures, after: Date.now() + Math.min(60_000, 3000 * 2 ** failures) };
      state.offline = true;
    }
    if (error instanceof ConnectionError && [401, 403, 410].includes(error.status)) {
      bridge.invalidateSync();
      state.connection = undefined;
      state.connectionProblem = 'Reconnect this device to resume syncing.';
    }
    if (
      error instanceof ConnectionError &&
      (error.code === 'source-baseline-unavailable' || [400, 422].includes(error.status))
    ) {
      state.sourceReviewNeeded = true;
    }
  }

  function connectionSucceeded() {
    state.retry = { failures: 0, after: 0 };
    state.offline = false;
    state.alertMessage = '';
  }

  function commitConnection() {
    const attempt = state.connectionAttempt;
    if (!attempt) return undefined;
    state.connectionAttempt = undefined;
    state.connection = attempt.target;
    state.workspace = attempt.workspace;
    state.savedConcept = attempt.workspace?.role === 'concept';
    state.savedConnection = attempt.name;
    state.connectionText = `${attempt.target.url}#${attempt.target.secret}`;
    state.foundryOrigin = new URL(attempt.target.url).origin;
    bridge.send({
      type: 'remember-connection',
      connection: `${attempt.target.url}#${attempt.target.secret}`,
      name: attempt.name,
      concept: attempt.workspace?.role === 'concept',
      ...(attempt.expires !== undefined ? { expires: attempt.expires } : {}),
    });
    return attempt;
  }

  async function cancelSourceConnection() {
    const target = state.sourceConnection?.target ?? state.connectionAttempt?.target;
    state.savingSwitch = undefined;
    state.completingSwitch = undefined;
    state.pendingSourceForm = undefined;
    state.switchConflicts = [];
    state.switchDrafts = [];
    state.syncOrder.begin();
    bridge.releaseNativeWaiters();
    state.retryConnection = undefined;
    bridge.setDocumentLock({
      action: 'cancel-switch',
      title: 'Cancelling source switch',
      reason: 'Editing is paused while restoring the previous connection.',
    });
    if (flushRender) flushRender();
    else render();
    try {
      if (target && (target.url !== state.connection?.url || target.secret !== state.connection.secret)) {
        try {
          await remoteRequest(target, 'POST', { action: 'disconnect' });
        } catch (error) {
          if (!(error instanceof ConnectionError) || ![401, 403, 410].includes(error.status)) throw error;
        }
      }
      state.connectionAttempt = undefined;
      bridge.invalidateSync();
      state.pullReview = undefined;
      state.conflicts = [];
      state.connectionText = state.connection ? `${state.connection.url}#${state.connection.secret}` : '';
      bridge.mutateNative({ type: 'cancel-pull' });
      state.message = 'Connection cancelled. Current source and Figma values kept.';
    } catch (error) {
      if (state.sourceConnection) {
        state.sourceConnection = { ...state.sourceConnection, generation: state.syncOrder.current() };
      }
      state.message = `Could not cancel pairing access. Try Cancel again. ${error instanceof Error ? error.message : ''}`;
      bridge.setBusy(false);
    }
    render();
  }

  function cancelReview() {
    if (state.sourceConnection || state.connectionAttempt) {
      void cancelSourceConnection();
      return;
    }
    state.pendingSourceForm = undefined;
    state.pullReview = undefined;
    state.conflicts = [];
    bridge.mutateNative({ type: 'cancel-pull' });
    render();
  }

  function retainReview(next: ServerConflictReview) {
    state.serverReview =
      state.serverReview && sameSourceValue(state.serverReview.proposal, next.proposal)
        ? { ...next, drafts: state.serverReview.drafts }
        : next;
  }

  async function acceptRemote(
    data: unknown,
    target: ParsedConnection | undefined,
    generation: number,
    confirmed = false,
    reviewSource = false,
    background = false,
  ) {
    await bridge.waitForNative(generation);
    if (!isRecord(data)) throw new Error('The workspace response was incomplete.');
    const identity = workspaceIdentity(data['workspace'], state.documentIdentity);
    const role = identity?.role ?? 'library';
    const differentProject = identity && (state.workspace?.id ?? state.restoredWorkspace) !== identity.id;
    const next = await readBundle(
      data,
      differentProject ? undefined : state.nativeSnapshot.bundle?.nativeOptions,
      { yieldSlice: yieldUiSlice },
    );
    await bridge.waitForNative(generation);
    state.syncOrder.accept(generation, identity);
    if (reviewSource) state.resumeRequired = false;
    else if (state.resumeRequired && target && identity?.role === 'library') {
      await pullRemote(`${target.url}#${target.secret}`, true, background);
      return;
    }
    if (
      identity &&
      identity.id === (state.workspace?.id ?? state.restoredWorkspace) &&
      isAcknowledgement(data['acknowledgement']) &&
      isOlderReceipt(data['acknowledgement'].id, state.nativeSnapshot.acknowledgedReceipt)
    ) {
      throw new StaleWorkspace('A newer source acknowledgement is already applied.');
    }
    connectionSucceeded();
    const native = state.nativeSnapshot;
    if (
      !confirmed &&
      target &&
      identity &&
      (state.workspace?.id ?? state.restoredWorkspace) !== identity.id &&
      native.bundle &&
      !sameSourceValue(native.bundle.files, next.files) &&
      role === 'library'
    ) {
      state.sourceConnection = {
        data,
        target,
        incoming: next,
        name: next.name,
        count: sourceTokens(openWorkspace(next.name, next.files)).length,
        generation,
      };
      state.view = 'changes';
      state.message = 'Review source change before connecting this file.';
      bridge.setBusy(false);
      state.syncing = false;
      render();
      return;
    }
    if (target) {
      state.connectionAttempt = {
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
      if (!state.serverReview) state.view = 'changes';
      retainReview(updated);
      state.message = 'Conflicting token edits need review.';
      bridge.setBusy(false);
      state.syncing = false;
      render();
      return;
    }
    if (role === 'library' && (native.recovery || native.units || native.issue)) {
      state.view = 'changes';
      state.message = native.issue ?? 'Finish recovery before syncing this workspace.';
      bridge.setBusy(false);
      state.syncing = false;
      render();
      return;
    }
    if (
      identity &&
      identity.id === (state.workspace?.id ?? state.restoredWorkspace) &&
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
      state.syncOrder.assert(generation);
      if (state.nativeOperation || native !== state.nativeSnapshot) {
        await acceptRemote(data, target, generation, confirmed, reviewSource, background);
        return;
      }
      if (proposal.changes.length) {
        state.syncing = true;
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
          state.view = 'changes';
          state.message = 'Choose which conflicting values to keep.';
          bridge.setBusy(false);
          state.syncing = false;
          render();
          return;
        }
        if (!isRecord(result) || result['accepted'] !== true) {
          throw new Error('The workspace did not accept these edits.');
        }
        await acceptRemote(result, target, generation, true, false, background);
        return;
      }
    }
    state.serverReview = undefined;
    if (isAcknowledgement(data['acknowledgement'])) state.receipt = data['acknowledgement'].id;
    if (role === 'concept') {
      state.sourceConnection = undefined;
      commitConnection();
      state.bundle = next;
      state.local = new Map(next.variables.map(row => [row.path, row.alias ? { alias: row.alias } : row.value]));
      state.changed = 0;
      state.message = 'Connected to shared library tokens.';
      render();
      if (target) await request(target, 'POST', { action: 'acknowledge', revision: next.revision }, generation);
      if (!background) bridge.setBusy(false);
      state.syncing = false;
      render();
      return;
    }
    if (!background) {
      bridge.setDocumentLock({
        action: state.activeAction ?? 'connect',
        title: `Syncing ${next.name}`,
        reason: 'Editing is paused while Figma variables update.',
        phase: `Applying ${next.variables.length} tokens…`,
      });
    }
    state.syncing = true;
    state.sourceConnection = state.savingSwitch;
    bridge.mutateNative(
      {
        type: 'pull',
        bundle: next,
        concept: false,
        ...(identity ? { workspace: identity.id } : {}),
        ...(isAcknowledgement(data['acknowledgement']) ? { acknowledgement: data['acknowledgement'] } : {}),
      },
      {
        background,
        ...(background
          ? {}
          : {
              lock: {
                action: state.activeAction ?? 'connect',
                title: `Syncing ${next.name}`,
                reason: 'Editing is paused while Figma variables update.',
                phase: `Applying ${next.variables.length} tokens…`,
              },
            }),
      },
    );
    render();
  }

  async function pullRemote(code = state.connectionText, resume = false, background = false) {
    clearAutoSyncTimer();
    const generation = state.syncOrder.begin();
    state.proposalIntent = undefined;
    bridge.releaseNativeWaiters();
    state.resumeRequired = false;
    if (!background) {
      bridge.setDocumentLock({
        action: 'connect',
        title: 'Connecting to Foundry',
        reason: 'Editing is paused while fetching project tokens.',
        phase: 'Fetching project snapshot…',
        cancellable: true,
      });
    }
    state.syncing = true;
    state.retryConnection = { code, resume };
    if (!background && flushRender) flushRender();
    else render();
    try {
      let resolvedCode = code;
      if (!resume && resolvedCode.includes('/invites/')) {
        const invite = parseInviteCode(resolvedCode);
        if (!state.fileContext.id) throw new Error('Waiting for Figma file details. Try again in a moment.');
        state.message = 'Redeeming pairing code…';
        render();
        const redeemed = await remoteRequest(invite, 'POST', {
          document: state.fileContext.id,
          name: state.fileContext.name || 'Figma file',
        });
        state.syncOrder.assert(generation);
        if (!isRecord(redeemed) || typeof redeemed['connection'] !== 'string') {
          throw new Error('The pairing response did not include a device connection.');
        }
        resolvedCode = redeemed['connection'];
        state.connectionText = resolvedCode;
      }
      const target = parseConnection(resolvedCode);
      const saved = state.nativeSnapshot.sourceBase ?? state.nativeSnapshot.bundle;
      const data =
        resume && saved
          ? await request(
              target,
              'POST',
              {
                action: 'resume',
                revision: saved.revision,
                ...(state.nativeSnapshot.acknowledgedReceipt
                  ? { acknowledgedReceipt: state.nativeSnapshot.acknowledgedReceipt }
                  : {}),
              },
              generation,
            )
          : await request(target, 'GET', undefined, generation);
      await acceptRemote(data, target, generation, false, false, background);
      state.syncOrder.assert(generation);
      state.retryConnection = undefined;
    } catch (error) {
      if (!state.syncOrder.active(generation) || error instanceof ObsoleteSync) return;
      if (error instanceof StaleWorkspace) {
        state.retryConnection = undefined;
        state.message = error.message;
        if (!background || state.activeAction === 'connect') bridge.setBusy(false);
        state.syncing = false;
        render();
        return;
      }
      const retryable = retryableConnectionError(error);
      if (!retryable) {
        state.retryConnection = undefined;
        if (!(error instanceof ConnectionError && error.code === 'source-baseline-unavailable')) {
          state.connection = undefined;
        }
      }
      connectionFailure(error);
      if (!background || state.activeAction === 'connect') bridge.setBusy(false);
      state.syncing = false;
    }
    render();
  }

  function pulse() {
    if (document.hidden || Date.now() < state.retry.after || state.polling || state.syncing || state.nativeOperation) {
      return;
    }
    if (
      state.resumeRequired &&
      state.connection &&
      !state.recovery &&
      !state.pullReview &&
      !state.sourceConnection &&
      !state.sourceReviewNeeded
    ) {
      void pullRemote(`${state.connection.url}#${state.connection.secret}`, true, true);
      return;
    }
    if (
      state.retryConnection &&
      !state.busy &&
      !state.recovery &&
      !state.sourceConnection &&
      !state.sourceReviewNeeded
    ) {
      void pullRemote(state.retryConnection.code, state.retryConnection.resume, true);
      return;
    }
    if (state.pairing) {
      const currentPairing = state.pairing;
      if (Date.now() - currentPairing.started > 10 * 60 * 1000) {
        state.pairing = undefined;
        state.message = 'Pairing timed out. Connect again to continue.';
        render();
        return;
      }
      state.syncing = true;
      const generation = state.syncOrder.current();
      void fetch(`${cleanFoundryOrigin(state)}/figma/pairing/${currentPairing.id}`, {
        headers: { Authorization: `Bearer ${currentPairing.secret}` },
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      })
        .then(async response => {
          if (!response.ok) throw new ConnectionError(response.status, 'The pairing check failed.');
          const result: unknown = await response.json();
          state.syncOrder.assert(generation);
          connectionSucceeded();
          if (isRecord(result) && typeof result['connection'] === 'string') {
            state.pairing = undefined;
            state.connectionText = result['connection'];
            await pullRemote(result['connection'], false, true);
          }
          return undefined;
        })
        .catch((error: unknown) => {
          if (state.syncOrder.active(generation)) {
            connectionFailure(error);
            render();
          }
        })
        .finally(() => {
          if (state.syncOrder.active(generation)) state.syncing = false;
        });
    } else if (
      state.connection &&
      state.workspace &&
      !state.documentLock &&
      !state.localAction &&
      !state.recovery &&
      !state.pullReview &&
      !state.unitConflicts.length &&
      !state.nativeSnapshot.issue &&
      !state.sourceConnection &&
      !state.sourceReviewNeeded
    ) {
      if (state.changed && state.workspace.role === 'library' && !state.serverReview) {
        state.syncing = true;
        requestProposal('send');
        render();
      } else {
        state.polling = true;
        const generation = state.syncOrder.current();
        const target = state.connection;
        const activeWorkspace = state.workspace;
        const queryTarget = {
          ...target,
          url: `${target.url}?since=${state.bundle?.revision ?? ''}&receipt=${state.receipt}`,
        };
        void request(queryTarget, 'GET', undefined, generation)
          .then(async result => {
            if (!isRecord(result) || result['unchanged'] !== true) {
              state.polling = false;
              state.syncing = true;
              render();
              await acceptRemote(result, target, generation, false, false, true);
            } else {
              const identity = workspaceIdentity(result['workspace'], state.documentIdentity);
              if (identity && identity.id !== activeWorkspace.id) {
                throw new Error('The project response belongs to another draft.');
              }
              const hadIssue = state.offline || Boolean(state.alertMessage);
              const workspaceChanged = Boolean(identity && !sameSourceValue(state.workspace, identity));
              if (workspaceChanged && identity) {
                state.workspace = identity;
              }
              connectionSucceeded();
              if (workspaceChanged || hadIssue) render();
            }
            return undefined;
          })
          .catch((error: unknown) => {
            if (error instanceof StaleWorkspace || error instanceof ObsoleteSync) return;
            if (state.syncOrder.active(generation)) {
              connectionFailure(error);
              render();
            }
          })
          .finally(() => {
            if (state.syncOrder.active(generation)) {
              state.polling = false;
              if (state.syncing && !state.nativeOperation) {
                state.syncing = false;
                render();
              }
            }
          });
      }
    }
  }

  function startPairing() {
    bridge.invalidateSync();
    const pair = { id: randomToken(), secret: randomToken(), started: Date.now() };
    state.pairing = pair;
    const cleanOrigin = cleanFoundryOrigin(state);
    const baseConnection = `${cleanOrigin}/#pair=${pair.id}&secret=${pair.secret}&document=${encodeURIComponent(state.fileContext.id)}&name=${encodeURIComponent(state.fileContext.name)}&role=${state.workspace?.role ?? (state.savedConcept ? 'concept' : 'library')}`;
    const currentBundle = state.bundle;
    if (currentBundle && !state.workspace) {
      state.syncing = true;
      state.message = 'Preparing pairing seed…';
      render();
      void fetch(`${cleanOrigin}/figma/pairing/${pair.id}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${pair.secret}`,
        },
        body: JSON.stringify({ name: currentBundle.name, files: currentBundle.files }),
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      })
        .then(async response => {
          if (state.pairing?.id !== pair.id) return undefined;
          if (!response.ok && response.status !== 404) {
            const text = await response.text().catch(() => '');
            let message = 'The pairing seed could not be uploaded.';
            try {
              const parsed: unknown = text ? JSON.parse(text) : undefined;
              if (isRecord(parsed) && typeof parsed['message'] === 'string') message = parsed['message'];
            } catch {
              /* Ignore non-JSON error body. */
            }
            throw new ConnectionError(response.status, message);
          }
          bridge.send({
            type: 'open-foundry',
            connection: response.ok ? `${baseConnection}&seed=1` : baseConnection,
          });
          state.message = 'Approve the pairing request in Foundry to finish connecting.';
          return undefined;
        })
        .catch((error: unknown) => {
          if (state.pairing?.id === pair.id) {
            state.pairing = undefined;
            connectionFailure(error);
          }
        })
        .finally(() => {
          state.syncing = false;
          render();
        });
      return;
    }
    bridge.send({
      type: 'open-foundry',
      connection: baseConnection,
    });
    render();
  }

  function reviewSourceUpdates() {
    if (!state.connection) return;
    const target = state.connection;
    const generation = state.syncOrder.begin();
    bridge.setDocumentLock({
      action: 'review-source',
      title: 'Reviewing source updates',
      reason: 'Editing is paused while fetching updated project tokens.',
      phase: 'Fetching source updates…',
      cancellable: true,
    });
    if (flushRender) flushRender();
    else render();
    void request(target, 'GET', undefined, generation)
      .then(data => acceptRemote(data, target, generation, true, true))
      .catch((error: unknown) => {
        if (!state.syncOrder.active(generation) || error instanceof ObsoleteSync) return;
        connectionFailure(error);
        bridge.setBusy(false);
        state.syncing = false;
        render();
      });
  }

  function saveServerDrafts(drafts: ConflictDraft[]) {
    if (!state.serverReview) return;
    const activeServer = state.serverReview;
    state.serverReview = sameSourceValue(activeServer.proposal, state.serverReview.proposal)
      ? { ...activeServer, drafts }
      : activeServer;
    const target = state.connection;
    const generation = state.syncOrder.current();
    if (target) {
      state.reviewWrites = state.reviewWrites
        .then(async () => {
          await request(target, 'POST', { action: 'review', revision: activeServer.current.revision, drafts }, generation);
          return undefined;
        })
        .catch((error: unknown) => {
          if (state.syncOrder.active(generation) && !(error instanceof ObsoleteSync)) {
            state.message = error instanceof Error ? error.message : String(error);
            render();
          }
        });
    }
  }

  function applyServerChoices(choices: PullChoice[]) {
    if (!state.connection || !state.serverReview) return;
    const activeServer = state.serverReview;
    bridge.setDocumentLock({
      action: 'apply-server-choices',
      title: 'Resolving conflicts',
      reason: 'Editing is paused while Figma variables update.',
      phase: 'Sending conflict choices…',
    });
    state.syncing = true;
    if (flushRender) flushRender();
    else render();
    const target = state.connection;
    const generation = state.syncOrder.current();
    void state.reviewWrites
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
        if (!state.syncOrder.active(generation) || error instanceof ObsoleteSync) return;
        state.message = error instanceof Error ? error.message : String(error);
        bridge.setBusy(false);
        state.syncing = false;
        render();
      });
  }

  return {
    request,
    maybeAutoSync,
    scheduleAutoSync,
    requestProposal,
    connectionFailure,
    connectionSucceeded,
    commitConnection,
    cancelReview,
    cancelSourceConnection,
    retainReview,
    acceptRemote,
    pullRemote,
    pulse,
    startPairing,
    reviewSourceUpdates,
    saveServerDrafts,
    applyServerChoices,
  };
}
