import referenceExample from '../examples/reference.tokens.json';
import systemExample from '../examples/system.tokens.json';
import componentExample from '../examples/component.tokens.json';
import { isBundle, type FigmaBundle } from '../integrations/figma/contract.ts';
import {
  importNativeVariables,
  type RawFigmaCollection,
  type RawFigmaVariable,
} from '../integrations/figma/import-native.ts';
import { isLocalValue, isPullConflict, type LocalValue, type PullChoice } from '../integrations/figma/merge.ts';
import { figmaBundle, readBundle } from '../integrations/figma/projection.ts';
import { sourceChoices } from '../integrations/figma/source-changes.ts';
import { identifySubmission } from '../integrations/figma/submission.ts';
import { isRecord, isUnknownArray } from '../lib/json.ts';
import { RepositoryConflicts } from '../lib/repository-merge.ts';
import { openWorkspace, type FileChange, type Review } from '../lib/workspace.ts';
import type { NativeBridge } from './native-bridge.ts';
import {
  getAuthored,
  paintFrame,
  pendingProposal,
  yieldUiSlice,
  type PluginState,
} from './plugin-state.ts';
import type { RemoteSession } from './remote-session.ts';
import { sourceTokens, sourceWorkspace } from './source-editing.ts';
import type { SourceForm, SourceOpenRequest } from './source-forms.ts';
import { revertSourceChange, type SourceChange } from './source-review.ts';
import { carrySource, carrySourceForms, sourceSwitchPending } from './source-switch.ts';
import { ObsoleteSync } from './sync-order.ts';
import { el } from './views/primitives.ts';
import { reviewDrafts, workspaceIdentity } from './ui-types.ts';

export interface SourceControllerDeps {
  state: PluginState;
  bridge: NativeBridge;
  remote: Pick<RemoteSession, 'request' | 'retainReview' | 'acceptRemote'>;
  render: () => void;
  flushRender?: () => void;
  onProgress?: () => void;
  flushSourceForms?: () => void;
  openInSourceView: (request: Omit<SourceOpenRequest, 'id'>) => void;
}

function isRawCollection(value: unknown): value is RawFigmaCollection {
  return (
    isRecord(value) &&
    typeof value['id'] === 'string' &&
    typeof value['name'] === 'string' &&
    typeof value['defaultModeId'] === 'string' &&
    isUnknownArray(value['modes']) &&
    value['modes'].every(
      mode => isRecord(mode) && typeof mode['modeId'] === 'string' && typeof mode['name'] === 'string',
    )
  );
}

function isRawVariable(value: unknown): value is RawFigmaVariable {
  return (
    isRecord(value) &&
    typeof value['id'] === 'string' &&
    typeof value['name'] === 'string' &&
    typeof value['resolvedType'] === 'string' &&
    typeof value['variableCollectionId'] === 'string' &&
    isRecord(value['valuesByMode']) &&
    (value['description'] === undefined || typeof value['description'] === 'string') &&
    (value['scopes'] === undefined ||
      (isUnknownArray(value['scopes']) && value['scopes'].every(scope => typeof scope === 'string')))
  );
}

export interface SourceController {
  switchSource: (mode: 'save' | 'carry' | 'discard', choices?: readonly PullChoice[]) => Promise<void>;
  openLocalSource: (incoming: FigmaBundle, generation: number) => void;
  openSnapshotFile: (file: File) => void;
  downloadCurrentSource: () => void;
  revertTokenByPath: (path: string) => void;
  applySource: (review: Review, form?: SourceForm) => void;
  editSourceChange: (change: SourceChange | FileChange) => void;
  revertAuthored: (change: SourceChange | FileChange) => void;
  configureMapping: (options: FigmaBundle['nativeOptions']) => void;
  loadExampleSnapshot: () => void;
  importFromFigma: () => void;
  handleNativeVariablesSnapshot: (data: Record<string, unknown>) => void;
}

export function createSourceController({
  state,
  bridge,
  remote,
  render,
  flushRender,
  onProgress,
  flushSourceForms,
  openInSourceView,
}: SourceControllerDeps): SourceController {
  const flush = () => (flushRender ? flushRender() : render());
  const reportProjectionProgress = (message: string) => (done: number, total: number) => {
    bridge.updateProgress(message, done, total);
    onProgress?.();
  };

  async function switchSource(mode: 'save' | 'carry' | 'discard', choices?: readonly PullChoice[]) {
    const prompt = state.sourceConnection;
    if (!prompt) return;
    flushSourceForms?.();
    const generation = prompt.generation;
    bridge.setDocumentLock({
      action: 'switch-source',
      title: 'Switching token source',
      reason: 'Editing is paused while Figma variables update.',
      phase: mode === 'save' ? 'Saving current project edits…' : 'Preparing source tokens…',
    });
    flush();
    try {
      await paintFrame();
      state.syncOrder.assert(generation);
      let native = state.nativeSnapshot;
      if (!native.bundle) throw new Error('The current source is unavailable. Reopen the plugin.');
      if (native.recovery || native.units) throw new Error('Finish recovery before switching sources.');
      if (mode === 'save' && state.sourceForms.length) {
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
        if (!state.connection || state.workspace?.role !== 'library') {
          throw new Error('Connect the current source to save it, or carry its edits into the destination.');
        }
        if (native.issue) throw new Error('Review the current Figma edits before saving.');
        state.savingSwitch = prompt;
        const target = state.connection;
        const proposal = await identifySubmission(
          pendingProposal(native),
          native.acknowledgedReceipt,
          state.workspace.id,
          native.intentId,
          native.intentSequence,
        );
        const result = await remote.request(target, 'POST', proposal, generation);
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
          bridge.setBusy(false);
          state.notice = 'Resolve the current project conflicts, then choose Save again.';
          render();
          return;
        }
        if (!isRecord(result) || result['accepted'] !== true) {
          throw new Error('The current project did not accept these edits.');
        }
        await remote.acceptRemote(result, target, generation, true);
        await bridge.waitForNative(generation);
        native = state.nativeSnapshot;
        if (native.sourceBase || native.recovery || native.issue || !native.bundle) {
          state.sourceConnection = prompt;
          bridge.setBusy(false);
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
              choices ? sourceChoices(state.switchConflicts, choices) : [],
            )
          : { bundle: prompt.incoming };
      state.syncOrder.assert(generation);
      if (prompt.target && isRecord(prompt.data)) {
        state.connectionAttempt = {
          target: prompt.target,
          workspace: workspaceIdentity(prompt.data['workspace'], state.documentIdentity),
          name: prompt.name,
          ...(typeof prompt.data['expires'] === 'number' ? { expires: prompt.data['expires'] } : {}),
        };
      }
      state.completingSwitch = {
        revision: prepared.bundle.revision,
        originals: state.sourceForms,
        carried: mode === 'carry' ? carrySourceForms(state.sourceForms, native.bundle, prepared.bundle) : [],
        offline: !prompt.target,
        previous: state.connection,
      };
      state.switchConflicts = [];
      state.switchDrafts = [];
      bridge.mutateNative(
        {
          type: 'pull',
          bundle: prepared.bundle,
          ...('sourceBase' in prepared && prepared.sourceBase ? { sourceBase: prepared.sourceBase } : {}),
          workspace:
            prompt.target && isRecord(prompt.data)
              ? workspaceIdentity(prompt.data['workspace'], state.documentIdentity)?.id ?? ''
              : '',
          concept: false,
          switch: {
            revision: native.bundle.revision,
            ...(native.sourceBase ? { sourceRevision: native.sourceBase.revision } : {}),
            nativeValues: [...native.local].map(([path, value]) => ({ path, value })),
          },
        },
        {
          lock: {
            action: 'switch-source',
            title: 'Switching token source',
            reason: 'Editing is paused while Figma variables update.',
            phase: `Applying ${prepared.bundle.variables.length} tokens…`,
          },
        },
      );
    } catch (error) {
      if (error instanceof ObsoleteSync) return;
      if (error instanceof RepositoryConflicts) {
        state.switchConflicts = error.conflicts;
        bridge.setBusy(false);
        render();
        return;
      }
      bridge.setBusy(false);
      state.alertMessage = error instanceof Error ? error.message : String(error);
    }
    render();
  }

  function openLocalSource(incoming: FigmaBundle, generation: number) {
    if (state.nativeSnapshot.bundle) {
      state.sourceConnection = {
        data: incoming,
        incoming,
        name: incoming.name,
        count: sourceTokens(openWorkspace(incoming.name, incoming.files)).length,
        generation,
      };
      state.view = 'changes';
      bridge.setBusy(false);
      render();
      return;
    }
    bridge.mutateNative(
      { type: 'pull', bundle: incoming },
      {
        lock: {
          action: state.activeAction ?? 'open-snapshot',
          title: `Loading ${incoming.name}`,
          reason: 'Editing is paused while Figma variables update.',
          phase: `Importing ${incoming.variables.length} tokens…`,
        },
      },
    );
    render();
  }

  function openSnapshotFile(file: File) {
    if (state.savedConcept || state.workspace?.role === 'concept') {
      state.message = 'Concept files use shared library tokens. Edit tokens in the library file.';
      render();
      return;
    }
    if (state.nativeOperation) {
      state.message = 'Finish the current update before opening another snapshot.';
      render();
      return;
    }
    flushSourceForms?.();
    const generation = state.syncOrder.begin();
    state.proposalIntent = undefined;
    bridge.setDocumentLock({
      action: 'open-snapshot',
      title: 'Opening snapshot',
      reason: 'Editing is paused while reading snapshot tokens.',
      phase: 'Reading source snapshot…',
    });
    state.message = 'Reading source snapshot…';
    flush();
    void file
      .text()
      .then(async text => {
        await paintFrame();
        return readBundle(text, undefined, {
          yieldSlice: yieldUiSlice,
          onProgress: reportProjectionProgress('Preparing source snapshot…'),
        });
      })
      .then(snapshot => {
        state.syncOrder.assert(generation);
        state.message = 'Importing snapshot into Figma…';
        openLocalSource(snapshot, generation);
        return undefined;
      })
      .catch((error: unknown) => {
        if (!state.syncOrder.active(generation) || error instanceof ObsoleteSync) return;
        state.message = error instanceof Error ? error.message : String(error);
        bridge.setBusy(false);
        render();
      });
  }

  function downloadCurrentSource() {
    const { work } = getAuthored(state);
    if (!work) return;
    void figmaBundle(work, state.bundle?.nativeOptions)
      .then(snapshot => {
        const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }));
        const link = el('a', { href: url, download: 'figma-snapshot.json' });
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return undefined;
      })
      .catch((error: unknown) => {
        state.alertMessage = error instanceof Error ? error.message : String(error);
        render();
      });
  }

  function revertTokenByPath(path: string) {
    const native = state.nativeSnapshot;
    const value = native.local.get(path);
    if (!native.bundle || !isLocalValue(value)) return;
    bridge.mutateNative(
      { type: 'restore-preview', path, revision: native.bundle.revision, expected: value },
      { local: true, action: 'restore-preview' },
    );
    render();
  }

  async function runApplySource(review: Review, form?: SourceForm) {
    const native = state.nativeSnapshot;
    if (!native.bundle) return;
    if (review.validationErrors?.length) {
      state.alertMessage = review.validationErrors.join('\n');
      render();
      return;
    }
    flushSourceForms?.();
    const generation = state.syncOrder.current();
    state.pendingSourceForm = form;
    bridge.setLocalAction({
      id: 'apply-source',
      label: 'Applying source changes',
      phase: 'Preparing source tokens…',
    });
    flush();
    try {
      await paintFrame();
      state.syncOrder.assert(generation);
      if (state.nativeOperation) {
        await bridge.waitForNative(generation);
      }
      const activeNative = state.nativeSnapshot;
      if (!activeNative.bundle) return;
      const next = await figmaBundle(review.next, activeNative.bundle.nativeOptions, {
        yieldSlice: yieldUiSlice,
        onProgress: reportProjectionProgress('Preparing source tokens…'),
      });
      state.syncOrder.assert(generation);
      const current = state.nativeSnapshot;
      bridge.mutateNative(
        {
          type: 'edit-source',
          bundle: next,
          revision: current.bundle?.revision,
          ...(current.sourceBase ? { sourceRevision: current.sourceBase.revision } : {}),
          nativeValues: [...current.local].map(([path, value]) => ({ path, value })),
        },
        { local: true, action: 'apply-source' },
      );
      render();
    } catch (error: unknown) {
      state.pendingSourceForm = undefined;
      if (!state.nativeOperation) bridge.setLocalAction(undefined);
      if (error instanceof ObsoleteSync) return;
      state.alertMessage = error instanceof Error ? error.message : String(error);
      render();
    }
  }

  function applySource(review: Review, form?: SourceForm) {
    void runApplySource(review, form);
  }

  function editSourceChange(change: SourceChange | FileChange) {
    openInSourceView(
      'parts' in change && change.target
        ? { target: change.target }
        : { file: 'file' in change ? change.file : change.path },
    );
    state.view = 'tokens';
    render();
  }

  function revertAuthored(change: SourceChange | FileChange) {
    const { work } = getAuthored(state);
    if (!state.bundle || !work) return;
    try {
      applySource(revertSourceChange(state.sourceBase ?? state.bundle, work, change));
    } catch (error) {
      state.alertMessage = error instanceof Error ? error.message : String(error);
      render();
    }
  }

  function configureMapping(options: FigmaBundle['nativeOptions']) {
    const native = state.nativeSnapshot;
    const nativeBundle = native.bundle ?? state.bundle;
    if (!nativeBundle) return;
    const generation = state.syncOrder.current();
    bridge.setDocumentLock({
      action: 'configure-mapping',
      title: 'Updating variable mappings',
      reason: 'Editing is paused while Figma variables update.',
      phase: 'Preparing mapped tokens…',
    });
    flush();
    const values = new Map(
      [...state.local].flatMap(([path, val]) => (isLocalValue(val) ? [[path, val] as const] : [])),
    );
    void paintFrame()
      .then(() =>
        figmaBundle(sourceWorkspace(nativeBundle, values), options, {
          yieldSlice: yieldUiSlice,
          onProgress: reportProjectionProgress('Preparing mapped tokens…'),
        }),
      )
      .then(next => {
        state.syncOrder.assert(generation);
        const current = state.nativeSnapshot;
        bridge.mutateNative(
          {
            type: 'edit-source',
            bundle: next,
            revision: current.bundle?.revision,
            ...(current.sourceBase ? { sourceRevision: current.sourceBase.revision } : {}),
            nativeValues: [...current.local].map(([path, localValue]) => ({ path, value: localValue })),
          },
          {
            lock: {
              action: 'configure-mapping',
              title: 'Updating variable mappings',
              reason: 'Editing is paused while Figma variables update.',
              phase: `Updating ${next.variables.length} mappings…`,
            },
          },
        );
        render();
        return undefined;
      })
      .catch((error: unknown) => {
        if (!state.syncing && !state.nativeOperation) bridge.setBusy(false);
        if (error instanceof ObsoleteSync) return;
        state.alertMessage = error instanceof Error ? error.message : String(error);
        render();
      });
  }

  function loadExampleSnapshot() {
    if (state.savedConcept || state.workspace?.role === 'concept') {
      state.message = 'Concept files use shared library tokens. Edit tokens in the library file.';
      render();
      return;
    }
    if (state.nativeOperation) {
      state.message = 'Finish the current update before loading another snapshot.';
      render();
      return;
    }
    flushSourceForms?.();
    const generation = state.syncOrder.begin();
    state.proposalIntent = undefined;
    bridge.setDocumentLock({
      action: 'load-example',
      title: 'Loading example tokens',
      reason: 'Editing is paused while Figma variables update.',
      phase: 'Loading example tokens…',
    });
    state.message = 'Loading example tokens…';
    flush();
    void paintFrame()
      .then(() =>
        figmaBundle(
          openWorkspace('Example', [
            { path: 'reference.tokens.json', text: `${JSON.stringify(referenceExample, null, 2)}\n` },
            { path: 'system.tokens.json', text: `${JSON.stringify(systemExample, null, 2)}\n` },
            { path: 'component.tokens.json', text: `${JSON.stringify(componentExample, null, 2)}\n` },
          ]),
          undefined,
          {
            yieldSlice: yieldUiSlice,
            onProgress: reportProjectionProgress('Preparing example tokens…'),
          },
        ),
      )
      .then(snapshot => {
        state.syncOrder.assert(generation);
        state.message = 'Importing example tokens into Figma…';
        state.view = 'tokens';
        openLocalSource(snapshot, generation);
        return undefined;
      })
      .catch((error: unknown) => {
        if (!state.syncOrder.active(generation) || error instanceof ObsoleteSync) return;
        state.message = error instanceof Error ? error.message : String(error);
        bridge.setBusy(false);
        render();
      });
  }

  function importFromFigma() {
    if (state.savedConcept || state.workspace?.role === 'concept') {
      state.message = 'Concept files use shared library tokens. Edit tokens in the library file.';
      render();
      return;
    }
    if (state.nativeOperation) {
      state.message = 'Finish the current update before importing Figma variables.';
      render();
      return;
    }
    flushSourceForms?.();
    state.syncOrder.begin();
    state.proposalIntent = undefined;
    state.message = 'Reading Figma variables…';
    bridge.mutateNative(
      { type: 'read-native-variables' },
      {
        action: 'import-figma',
        lock: {
          action: 'import-figma',
          title: 'Importing Figma variables',
          reason: 'Editing is paused while Figma variables are read and mapped.',
          phase: 'Reading Figma variables…',
        },
      },
    );
    flush();
  }

  async function processNativeVariablesSnapshot(data: Record<string, unknown>) {
    const generation = state.syncOrder.current();
    const rawCollections = isUnknownArray(data['collections']) ? data['collections'].filter(isRawCollection) : [];
    const rawVariables = isUnknownArray(data['variables']) ? data['variables'].filter(isRawVariable) : [];
    const projectName = typeof data['name'] === 'string' ? data['name'] : state.fileContext.name || 'Figma tokens';
    try {
      await paintFrame();
      state.syncOrder.assert(generation);
      const imported = importNativeVariables(projectName, rawCollections, rawVariables);
      const next = await figmaBundle(openWorkspace(imported.name, imported.files), imported.nativeOptions, {
        yieldSlice: yieldUiSlice,
        onProgress: reportProjectionProgress(`Preparing ${imported.importedCount} variables…`),
      });
      state.syncOrder.assert(generation);
      state.message = `Importing ${imported.importedCount} Figma variables…`;
      state.view = 'tokens';
      bridge.mutateNative(
        {
          type: 'adopt-native',
          bundle: next,
          variableByGroup: imported.variableByGroup,
          ...(imported.primaryCollectionId ? { primaryCollectionId: imported.primaryCollectionId } : {}),
        },
        {
          action: 'import-figma',
          lock: {
            action: 'import-figma',
            title: 'Importing Figma variables',
            reason: 'Editing is paused while adopting Figma variables.',
            phase: `Importing ${imported.importedCount} Figma variables…`,
          },
        },
      );
      if (imported.skippedCount > 0) {
        state.notice = `Imported ${imported.importedCount} variables (${imported.skippedCount} unsupported skipped).`;
      }
      render();
    } catch (error: unknown) {
      if (!state.syncOrder.active(generation) || error instanceof ObsoleteSync) return;
      state.message = error instanceof Error ? error.message : String(error);
      state.alertMessage = state.message;
      bridge.setBusy(false);
      render();
    }
  }

  function handleNativeVariablesSnapshot(data: Record<string, unknown>) {
    void processNativeVariablesSnapshot(data);
  }

  return {
    switchSource,
    openLocalSource,
    openSnapshotFile,
    downloadCurrentSource,
    revertTokenByPath,
    applySource,
    editSourceChange,
    revertAuthored,
    configureMapping,
    loadExampleSnapshot,
    importFromFigma,
    handleNativeVariablesSnapshot,
  };
}
