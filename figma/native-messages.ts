import {
  isBundle,
  isTokenProposal,
  sameSourceValue,
  type FigmaBundle,
} from '../integrations/figma/contract.ts';
import { isRawCollection, isRawVariable } from '../integrations/figma/import-native.ts';
import { isMappingReview } from '../integrations/figma/mapping-review.ts';
import { isLocalValue, isPullConflict, type LocalValue } from '../integrations/figma/merge.ts';
import { isNativeCollections } from '../integrations/figma/native-mapping.ts';
import { parseConnection } from '../integrations/figma/transport.ts';
import { isRecord, isUnknownArray } from '../lib/json.ts';
import type { NativeBridge } from './native-bridge.ts';
import { isNativeUnitConflict } from './native-values.ts';
import type { PluginState } from './plugin-state.ts';
import type { RemoteSession } from './remote-session.ts';
import { isSourceForms } from './source-forms.ts';
import { ObsoleteSync } from './sync-order.ts';
import { ConnectionError, isConflict, remoteRequest, reviewDrafts } from './ui-types.ts';
import { el } from './views/primitives.ts';

export interface MessageHandlerDeps {
  state: PluginState;
  bridge: NativeBridge;
  remote: RemoteSession;
  render: () => void;
  onProgress?: () => void;
  closeSourceReview: () => void;
  clearSourceViewReview: () => void;
  onNativeVariablesSnapshot: (data: Record<string, unknown>) => void;
}

function parseLocalRowMap(raw: unknown): Map<string, LocalValue> {
  return new Map(
    isUnknownArray(raw)
      ? raw
          .filter(isRecord)
          .flatMap(row =>
            typeof row['path'] === 'string' && isLocalValue(row['value'])
              ? [[row['path'], row['value']] as const]
              : [],
          )
      : [],
  );
}

export function createMessageHandler({
  state,
  bridge,
  remote,
  render,
  onProgress,
  closeSourceReview,
  clearSourceViewReview,
  onNativeVariablesSnapshot,
}: MessageHandlerDeps): (event: MessageEvent<unknown>) => void {

  function completeSourceSwitch(revision: unknown): boolean {
    const completed = state.completingSwitch;
    if (!completed || revision !== completed.revision) return false;
    state.completingSwitch = undefined;
    state.sourceConnection = undefined;
    const remaining = state.sourceForms.filter(
      form => !completed.originals.some(original => sameSourceValue(original, form)),
    );
    const nextForms = [...completed.carried, ...remaining];
    state.sourceForms = nextForms;
    bridge.send({ type: 'save-source-forms', sourceForms: nextForms });
    if (
      completed.previous &&
      (!state.connectionAttempt ||
        completed.previous.url !== state.connectionAttempt.target.url ||
        completed.previous.secret !== state.connectionAttempt.target.secret)
    ) {
      void remoteRequest(completed.previous, 'POST', { action: 'disconnect' }).catch((error: unknown) => {
        if (!(error instanceof ConnectionError) || ![401, 403, 410].includes(error.status)) {
          state.alertMessage = 'Previous device access could not be revoked. Revoke it in Foundry.';
          render();
        }
      });
    }
    if (completed.offline) {
      bridge.send({ type: 'forget-connection' });
      state.connection = undefined;
      state.workspace = undefined;
      state.savedConnection = '';
      state.connectionText = '';
      state.mappingReview = undefined;
      state.pullDrafts = [];
      state.conflicts = [];
      state.pullReview = undefined;
      state.sourceReviewNeeded = false;
      bridge.setBusy(false);
      state.syncing = false;
      render();
      return true;
    }
    return false;
  }

  function handleDocument(data: Record<string, unknown>) {
    if (typeof data['document'] !== 'string' || typeof data['name'] !== 'string') return;
    state.documentIdentity = data['document'];
    state.fileContext = {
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
                    ...(typeof node['canFill'] === 'boolean' ? { canFill: node['canFill'] } : {}),
                    ...(typeof node['canStroke'] === 'boolean' ? { canStroke: node['canStroke'] } : {}),
                    ...(typeof node['canText'] === 'boolean' ? { canText: node['canText'] } : {}),
                    ...(typeof node['canAutoLayout'] === 'boolean' ? { canAutoLayout: node['canAutoLayout'] } : {}),
                    ...(typeof node['canCornerRadius'] === 'boolean' ? { canCornerRadius: node['canCornerRadius'] } : {}),
                    ...(typeof node['canEffects'] === 'boolean' ? { canEffects: node['canEffects'] } : {}),
                    tokens: isUnknownArray(node['tokens'])
                      ? node['tokens'].filter(isRecord).flatMap(token =>
                          typeof token['field'] === 'string' && typeof token['path'] === 'string'
                            ? [
                                {
                                  kind: token['kind'] === 'style' ? 'style' : 'variable',
                                  field: token['field'],
                                  path: token['path'],
                                  id: typeof token['id'] === 'string' ? token['id'] : '',
                                  remote: token['remote'] === true,
                                  ...(token['styleType'] === 'TEXT' || token['styleType'] === 'EFFECT' || token['styleType'] === 'PAINT'
                                    ? { styleType: token['styleType'] }
                                    : {}),
                                  ...(token['variableType'] === 'COLOR' ||
                                  token['variableType'] === 'FLOAT' ||
                                  token['variableType'] === 'STRING' ||
                                  token['variableType'] === 'BOOLEAN' ||
                                  token['variableType'] === 'TIMING' ||
                                  token['variableType'] === 'EASING'
                                    ? { variableType: token['variableType'] }
                                    : {}),
                                  ...(token['broken'] === true ? { broken: true } : {}),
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
  }

  function handleSavedConnection(data: Record<string, unknown>): boolean {
    if (typeof data['code'] !== 'string') return false;
    if (typeof data['problem'] === 'string') {
      state.connectionProblem = data['problem'];
      state.message = data['problem'];
    }
    if (!data['code'] || state.connectionText) {
      render();
      return true;
    }
    try {
      parseConnection(data['code']);
    } catch {
      render();
      return true;
    }
    state.savedConcept = data['concept'] === true;
    state.restoredWorkspace = /\/figma\/workspaces\/([a-f0-9]{64})\/files\//u.exec(data['code'])?.[1];
    state.connectionText = data['code'];
    state.savedConnection = typeof data['name'] === 'string' ? data['name'] : 'Foundry';
    if (data['resume'] === true) {
      if (state.nativeSnapshot.recovery) {
        state.connection = parseConnection(data['code']);
        state.view = 'changes';
        state.message = 'Finish the interrupted update before syncing.';
      } else {
        void remote.pullRemote(data['code'], true, true);
        return true;
      }
    }
    return false;
  }

  function handleState(data: Record<string, unknown>): boolean {
    state.refreshing = false;
    if (isUnknownArray(data['unmappedModes'])) {
      state.unmappedNative = data['unmappedModes']
        .filter(isRecord)
        .flatMap(item =>
          typeof item['collection'] === 'string' &&
          isUnknownArray(item['modes']) &&
          item['modes'].every(mode => typeof mode === 'string')
            ? [{ collection: item['collection'], modes: item['modes'] }]
            : [],
        );
    }
    state.unmappedVariables = isUnknownArray(data['unmappedVariables'])
      ? data['unmappedVariables'].filter(isRawVariable)
      : [];
    state.unmappedCollections = isUnknownArray(data['unmappedCollections'])
      ? data['unmappedCollections'].filter(isRawCollection)
      : [];
    state.mappedVariablePaths = new Map(
      isUnknownArray(data['mappedVariablePaths'])
        ? data['mappedVariablePaths']
            .filter(isRecord)
            .flatMap(item =>
              typeof item['id'] === 'string' && typeof item['path'] === 'string'
                ? [[item['id'], item['path']] as const]
                : [],
            )
        : [],
    );
    const nextBundle: FigmaBundle | undefined =
      data['bundleUnchanged'] === true
        ? state.bundle
        : isBundle(data['bundle'])
          ? data['bundle']
          : undefined;
    const nextSourceBase: FigmaBundle | undefined =
      data['sourceBaseUnchanged'] === true
        ? state.sourceBase
        : isBundle(data['sourceBase'])
          ? data['sourceBase']
          : undefined;
    const previousNative = state.nativeSnapshot;
    state.nativeSnapshot = {
      ...(nextBundle ? { bundle: nextBundle } : {}),
      ...(nextSourceBase ? { sourceBase: nextSourceBase } : {}),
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
    state.nativeIssue = typeof data['issue'] === 'string' ? data['issue'] : '';
    if (state.workspace?.role === 'concept') {
      if (!state.syncing && !state.nativeOperation && !state.localAction && !state.documentLock) bridge.setBusy(false);
      render();
      return true;
    }
    if (
      !(
        state.bundle &&
        nextBundle &&
        (nextBundle === state.bundle ||
          (state.bundle.revision === nextBundle.revision &&
            sameSourceValue(state.bundle.nativeOptions, nextBundle.nativeOptions) &&
            sameSourceValue(state.bundle.files, nextBundle.files)))
      )
    ) {
      state.bundle = nextBundle;
    }
    if (
      !(
        state.sourceBase &&
        nextSourceBase &&
        (nextSourceBase === state.sourceBase ||
          (state.sourceBase.revision === nextSourceBase.revision &&
            sameSourceValue(state.sourceBase.files, nextSourceBase.files)))
      )
    ) {
      state.sourceBase = nextSourceBase;
    }
    state.changed = Number(data['changed']);
    state.recovery = data['recovery'] === true;
    const units = isUnknownArray(data['unitConflicts']) ? data['unitConflicts'].filter(isNativeUnitConflict) : [];
    state.unitConflicts = units;
    if (typeof data['issue'] === 'string') {
      state.message = data['issue'];
    } else if (data['recovery'] === true) {
      state.view = 'changes';
      state.message = 'Finish the interrupted snapshot update.';
    } else if (nextBundle) {
      const count = Number(data['changed']);
      state.message = count ? `${count} local ${count === 1 ? 'change' : 'changes'} waiting to sync.` : 'Figma values up to date.';
    } else {
      state.message = 'Connect a project or open a snapshot to begin.';
    }
    if (units.length) state.view = 'changes';
    if (isUnknownArray(data['local'])) {
      const nextLocal = new Map<string, unknown>(
        data['local']
          .filter(isRecord)
          .filter(row => typeof row['path'] === 'string')
          .map(row => [typeof row['path'] === 'string' ? row['path'] : '', row['value']]),
      );
      if (
        !(
          state.local.size === nextLocal.size &&
          [...nextLocal].every(([key, value]) => state.local.has(key) && sameSourceValue(state.local.get(key), value))
        )
      ) {
        state.local = nextLocal;
      }
    }
    if (!state.nativeOperation && !state.proposalIntent && !state.localAction && !state.documentLock) {
      bridge.setBusy(false);
    }
    if (
      state.connection &&
      state.workspace?.role === 'library' &&
      previousNative.bundle &&
      state.nativeSnapshot.bundle &&
      (previousNative.bundle.revision !== state.nativeSnapshot.bundle.revision ||
        previousNative.acknowledgedReceipt !== state.nativeSnapshot.acknowledgedReceipt) &&
      !state.nativeOperation &&
      !data['issue'] &&
      !data['recovery']
    ) {
      state.resumeRequired = true;
      if (!state.syncing && !state.pullReview && !state.mappingReview && !state.sourceConnection && !state.sourceReviewNeeded) {
        void remote.pullRemote(`${state.connection.url}#${state.connection.secret}`, true, true);
        return true;
      }
    }
    remote.maybeAutoSync(state.connection, state.workspace);
    return false;
  }

  function handleSourceEdited(data: Record<string, unknown>): boolean {
    if (!bridge.settleNative(data)) return true;
    const appliedForm = state.pendingSourceForm;
    state.pendingSourceForm = undefined;
    if (appliedForm) {
      const remaining = state.sourceForms.filter(form => form !== appliedForm && !sameSourceValue(form, appliedForm));
      state.sourceForms = remaining;
      bridge.send({ type: 'save-source-forms', sourceForms: remaining });
    }
    bridge.setBusy(false);
    clearSourceViewReview();
    const hadSwitch = Boolean(state.completingSwitch && data['revision'] === state.completingSwitch.revision);
    if (completeSourceSwitch(data['revision'])) return true;
    state.mappingReview = undefined;
    state.syncing = false;
    state.message = 'Source edits saved in this Figma file.';
    remote.scheduleAutoSync(state.connection, state.workspace, { switched: hadSwitch });
    return false;
  }

  function handlePulled(data: Record<string, unknown>): boolean {
    if (!bridge.settleNative(data)) return true;
    clearSourceViewReview();
    const hadSwitch = Boolean(state.completingSwitch && data['revision'] === state.completingSwitch.revision);
    if (completeSourceSwitch(data['revision'])) return true;
    const committed = remote.commitConnection();
    const activeConnection = committed?.target ?? state.connection;
    const activeWorkspace = committed?.workspace ?? state.workspace;
    state.mappingReview = undefined;
    state.pullDrafts = [];
    state.message = activeWorkspace ? 'Saved to cloud.' : 'Source snapshot applied.';
    state.notice = activeWorkspace ? 'Project synced.' : 'Snapshot applied.';
    state.conflicts = [];
    state.pullReview = undefined;
    bridge.setBusy(false);
    state.syncing = false;
    state.sourceReviewNeeded = false;
    if (state.nativeSnapshot.sourceBase) {
      remote.scheduleAutoSync(activeConnection, activeWorkspace, { switched: hadSwitch });
      render();
      return true;
    }
    if (activeConnection && typeof data['revision'] === 'string') {
      const target = activeConnection;
      const generation = state.syncOrder.current();
      state.syncing = true;
      void remote
        .request(target, 'POST', { action: 'acknowledge', revision: data['revision'] }, generation)
        .then(async () => {
          remote.connectionSucceeded();
          if (!activeWorkspace || state.resumeRequired) {
            await remote.pullRemote(`${target.url}#${target.secret}`, state.resumeRequired, true);
          } else {
            state.syncing = false;
            if (!state.nativeOperation && !state.localAction && !state.documentLock) bridge.setBusy(false);
            render();
          }
          return undefined;
        })
        .catch((error: unknown) => {
          if (!state.syncOrder.active(generation) || error instanceof ObsoleteSync) return;
          remote.connectionFailure(error);
          state.syncing = false;
          if (!state.nativeOperation && !state.localAction && !state.documentLock) bridge.setBusy(false);
          render();
        });
    }
    return false;
  }

  function handleProposal(data: Record<string, unknown>): boolean {
    const intent = state.proposalIntent;
    if (!intent || data['serial'] !== intent.serial || !state.syncOrder.active(intent.generation)) return true;
    state.proposalIntent = undefined;
    const generation = intent.generation;
    const proposal = data['proposal'];
    if (!isTokenProposal(proposal)) {
      state.message = 'The Figma change message was invalid.';
      if (intent.action === 'download' || state.activeAction !== 'apply-source') bridge.setBusy(false);
      state.syncing = false;
      render();
      return true;
    }
    if (!proposal.changes.length) {
      state.message = 'No local changes to send.';
      if (intent.action === 'download' || state.activeAction !== 'apply-source') bridge.setBusy(false);
      state.syncing = false;
      render();
      return true;
    }
    if (intent.action === 'send') {
      const target = intent.target;
      if (!target) {
        if (state.activeAction !== 'apply-source') bridge.setBusy(false);
        state.syncing = false;
        render();
        return true;
      }
      if (state.resumeRequired) {
        void remote.pullRemote(`${target.url}#${target.secret}`, true, true);
        return true;
      }
      void remote
        .request(target, 'POST', proposal, generation)
        .then(async result => {
          if (state.workspace) {
            if (
              isRecord(result) &&
              result['accepted'] === false &&
              isBundle(result['current']) &&
              isUnknownArray(result['conflicts']) &&
              result['conflicts'].every(isPullConflict)
            ) {
              remote.retainReview({
                proposal,
                current: result['current'],
                conflicts: result['conflicts'],
                drafts: reviewDrafts(result['drafts']),
                updated: result['reviewChanged'] === true,
              });
              state.view = 'changes';
              state.message = 'Choose which conflicting values to keep.';
              if (state.activeAction !== 'apply-source') bridge.setBusy(false);
              state.syncing = false;
            } else if (isRecord(result) && result['accepted'] === true) {
              await remote.acceptRemote(result, target, generation, false, false, true);
            } else {
              throw new Error('The workspace did not acknowledge these edits.');
            }
          } else {
            state.message = 'Changes sent. Review the connection in Foundry.';
            if (state.activeAction !== 'apply-source') bridge.setBusy(false);
            state.syncing = false;
          }
          render();
          return undefined;
        })
        .catch((error: unknown) => {
          if (!state.syncOrder.active(generation) || error instanceof ObsoleteSync) return;
          remote.connectionFailure(error);
          if (state.activeAction !== 'apply-source') bridge.setBusy(false);
          state.syncing = false;
          render();
        });
      return false;
    }
    state.exported = proposal;
    const url = URL.createObjectURL(new Blob([JSON.stringify(proposal, null, 2)], { type: 'application/json' }));
    const anchor = el('a', { href: url, download: 'token-proposal.json' });
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    state.notice = 'Downloaded token-proposal.json.';
    state.message = 'Import token-proposal.json in Foundry to review and apply these changes.';
    bridge.setBusy(false);
    return false;
  }

  return function onMessage(event: MessageEvent<unknown>) {
    if (event.source && event.source !== parent && event.source !== window && event.source !== top) return;
    if (!isRecord(event.data) || !isRecord(event.data['pluginMessage'])) return;
    const data = event.data['pluginMessage'];
    if (data['client'] !== undefined && data['client'] !== bridge.uiClient) return;

    if (data['type'] === 'native-collections' && isNativeCollections(data['collections'])) {
      state.nativeCollections = data['collections'];
    } else if (data['type'] === 'native-variables-snapshot') {
      if (!bridge.settleNative(data)) return;
      onNativeVariablesSnapshot(data);
      return;
    } else if (data['type'] === 'source-forms' && isSourceForms(data['forms'])) {
      state.sourceForms = data['forms'];
      state.sourceFormsReady = true;
    } else if (data['type'] === 'source-forms-error' && typeof data['message'] === 'string') {
      state.alertMessage = data['message'];
    } else if (data['type'] === 'document') {
      handleDocument(data);
    } else if (data['type'] === 'saved-connection') {
      if (handleSavedConnection(data)) return;
    } else if (data['type'] === 'connection-forgotten') {
      bridge.invalidateSync();
      state.retryConnection = undefined;
      remote.connectionSucceeded();
      state.connectionText = '';
      state.connection = undefined;
      state.savedConnection = '';
      state.connectionProblem = '';
      bridge.setBusy(false);
      state.workspace = undefined;
      state.savedConcept = false;
      state.serverReview = undefined;
      state.syncing = false;
      state.notice = 'Connection forgotten on this device.';
      state.message = 'Connection forgotten on this device. Your Figma values stay intact.';
    } else if (data['type'] === 'connection-storage-error' && typeof data['message'] === 'string') {
      state.connectionProblem = data['message'];
    } else if (data['type'] === 'connection-saved') {
      state.connectionProblem = '';
    } else if (data['type'] === 'state') {
      if (handleState(data)) return;
    } else if (data['type'] === 'native-unit-resolved') {
      if (!bridge.settleNative(data)) return;
      bridge.setBusy(false);
    } else if (data['type'] === 'mapping-review' && isMappingReview(data['review'])) {
      if (!bridge.settleNative(data)) return;
      closeSourceReview();
      state.mappingReview = data['review'];
      state.view = 'changes';
      bridge.setBusy(false);
      state.syncing = false;
    } else if (data['type'] === 'source-edited' || (data['type'] === 'pulled' && data['request'] === 'edit-source')) {
      if (handleSourceEdited(data)) return;
    } else if (data['type'] === 'preview-restored') {
      if (!bridge.settleNative(data)) return;
      bridge.setBusy(false);
      state.notice = 'Figma preview restored.';
    } else if (data['type'] === 'pulled') {
      if (handlePulled(data)) return;
    } else if (data['type'] === 'pull-cancelled') {
      if (!bridge.settleNative(data)) return;
      state.pendingSourceForm = undefined;
      state.conflicts = [];
      state.pullReview = undefined;
      state.mappingReview = undefined;
      state.message = state.recovery ? 'Review closed. Resume the interrupted update in Changes.' : 'Review cancelled.';
      bridge.setBusy(false);
      state.syncing = false;
    } else if (data['type'] === 'error' && typeof data['message'] === 'string') {
      if (data['request'] === 'open-foundry') state.pairing = undefined;
      if (data['request'] === 'proposal') {
        const intent = state.proposalIntent;
        if (!intent || data['serial'] !== intent.serial || !state.syncOrder.active(intent.generation)) return;
        state.proposalIntent = undefined;
      } else if (!bridge.settleNative(data)) return;
      state.pendingSourceForm = undefined;
      state.nativeIssue = data['message'];
      state.message = data['message'];
      state.alertMessage = data['message'];
      state.refreshing = false;
      bridge.setBusy(false);
      state.syncing = false;
    } else if (data['type'] === 'progress' && typeof data['message'] === 'string') {
      if (data['serial'] === undefined || data['serial'] === state.nativeOperation?.serial) {
        const done = typeof data['done'] === 'number' ? data['done'] : undefined;
        const total = typeof data['total'] === 'number' ? data['total'] : undefined;
        bridge.updateProgress(data['message'], done, total);
        onProgress?.();
      }
      return;
    } else if (data['type'] === 'library-available' && typeof data['name'] === 'string') {
      state.library = data['name'];
      state.libraryCompatible = data['compatible'] === true;
    } else if (data['type'] === 'library-built') {
      if (!bridge.settleNative(data)) return;
      const collectionCount = typeof data['collections'] === 'number' ? data['collections'] : undefined;
      const styleCount = typeof data['styles'] === 'number' ? data['styles'] : undefined;
      state.notice =
        collectionCount !== undefined || styleCount !== undefined || Number(data['components']) === 0
          ? `Foundations synced: ${collectionCount ?? 0} mode collections, ${styleCount ?? 0} styles.`
          : `UI kit updated: ${Number(data['components'])} component families, ${Number(data['variants'])} variants.`;
      if (!state.syncing) bridge.setBusy(false);
    } else if (
      data['type'] === 'conflicts' &&
      isUnknownArray(data['conflicts']) &&
      typeof data['id'] === 'string' &&
      isBundle(data['incoming'])
    ) {
      if (!bridge.settleNative(data)) return;
      state.syncing = false;
      state.conflicts = data['conflicts'].filter(isConflict);
      const effective = parseLocalRowMap(data['local']);
      const desired = isUnknownArray(data['desired']) ? parseLocalRowMap(data['desired']) : undefined;
      state.pullReview = {
        id: data['id'],
        incoming: data['incoming'],
        local: effective,
        ...(desired ? { desired } : {}),
      };
      state.view = 'changes';
      state.message = 'The same tokens changed in Figma and Foundry. Choose which values to keep.';
      bridge.setBusy(false);
    } else if (data['type'] === 'canvas-result' && typeof data['message'] === 'string') {
      state.message = data['message'];
      if (data['ok'] === true) state.notice = data['message'];
      else state.alertMessage = data['message'];
    } else if (data['type'] === 'proposal' && 'proposal' in data) {
      if (handleProposal(data)) return;
    }
    render();
  };
}
