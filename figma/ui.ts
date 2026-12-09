import '@token-catalog/forge/base';
import '@token-catalog/forge/appbar';
import '@token-catalog/forge/badge';
import '@token-catalog/forge/button-group';
import '@token-catalog/forge/card';
import '@token-catalog/forge/checkbox';
import '@token-catalog/forge/dialog';
import '@token-catalog/forge/divider';
import '@token-catalog/forge/field';
import '@token-catalog/forge/list';
import '@token-catalog/forge/loading';
import '@token-catalog/forge/menu';
import '@token-catalog/forge/messages';
import '@token-catalog/forge/navigation';
import '@token-catalog/forge/progress';
import '../brand/color-theme.css';
import './ui.css';
import { createNativeBridge } from './native-bridge.ts';
import { createMessageHandler } from './native-messages.ts';
import {
  EMPTY_LOCAL_VALUES,
  createPluginState,
  getAuthored,
  getSourceChanges,
  getSourceTokens,
} from './plugin-state.ts';
import { createRemoteSession } from './remote-session.ts';
import { createSourceController } from './source-controller.ts';
import { sameLocalValue, type FigmaBundle } from '../integrations/figma/contract.ts';
import { changedValues, importedValue, pullValues, type PullChoice } from '../integrations/figma/merge.ts';
import { proposalReview } from '../integrations/figma/projection.ts';
import type { ConflictDraft } from '../integrations/figma/recovery.ts';
import { sourceConflicts } from '../integrations/figma/source-changes.ts';
import { openWorkspace } from '../lib/workspace.ts';
import { isProjectFile } from '../lib/project.ts';
import { isResolverFile } from '../lib/resolver.ts';
import { isJsonObject, parseJson } from '../lib/json.ts';
import type { SourceForm } from './source-forms.ts';
import { sourceSwitchPending } from './source-switch.ts';
import { syncFigmaTheme } from './ui-types.ts';
import { createChangesView, type ChangesViewHandle, type ChangesViewProps } from './views/changes-view.ts';
import { createConflictReview, type ConflictReviewHandle } from './views/conflict-review.ts';
import { createConnectionView, type ConnectionViewHandle } from './views/connection-view.ts';
import {
  figmaIcon,
  iconChevronRight,
  iconDesktopCloud,
  iconGitCompareArrows,
  iconRefreshCw,
  iconTokens,
} from './views/icons.ts';
import { createMappingReviewView, type MappingReviewViewHandle } from './views/mapping-review.ts';
import { createMappingSettings, type MappingSettingsHandle } from './views/mapping-settings.ts';
import { createNotificationHost } from './views/overlays.ts';
import {
  clear,
  createBadge,
  createIconButton,
  createList,
  createListItem,
  createOperationBanner,
  el,
} from './views/primitives.ts';
import { createSourceTokensView, type SourceTokensHandle, type SourceTokensViewProps } from './views/source-tokens-view.ts';
import { renderSyncStatus } from './views/sync-status.ts';
import { renderTokensView } from './views/tokens-view.ts';

function navItem(
  label: string,
  icon: SVGElement,
  currentPage = false,
): { button: HTMLButtonElement; iconHost: HTMLSpanElement } {
  const iconHost = el('span', { class: 'md-nav-icon', 'aria-hidden': 'true' }, icon);
  const button = el(
    'button',
    {
      type: 'button',
      class: 'md-nav-item',
      'data-navigation-item': '',
      ...(currentPage ? { 'aria-current': 'page' } : {}),
    },
    el(
      'span',
      { class: 'md-nav-indicator' },
      iconHost,
      el('span', { class: 'md-nav-label', 'data-navigation-label': label }, el('span', undefined, label)),
    ),
  );
  return { button, iconHost };
}

function setNavBadge(iconHost: HTMLSpanElement, badge?: HTMLSpanElement) {
  for (const existing of iconHost.querySelectorAll(':scope > .md-badge')) {
    existing.remove();
  }
  if (badge) iconHost.appendChild(badge);
}

function mountApp(root: HTMLElement) {
  const state = createPluginState();
  const bridge = createNativeBridge(state);

  const notificationHost = createNotificationHost();
  const titleEl = el('h1', { class: 'md-appbar-title' }, 'TokenFoundry');
  const subtitleEl = el('p', { class: 'md-appbar-subtitle copy-small tone-supporting' });
  const syncStatusSlot = el('span');
  const refreshBtnHost = el('span');
  const appBar = el(
    'header',
    {
      class: 'md-app-bar plugin-appbar',
      'data-variant': 'small',
      'data-orientation': 'horizontal',
      'data-size': 'small',
      'data-modern': '',
      'data-control': 'subtitle',
    },
    el(
      'div',
      { class: 'md-appbar-row' },
      el('div', { class: 'md-appbar-copy' }, titleEl, subtitleEl),
      el('div', { class: 'md-appbar-actions' }, syncStatusSlot, refreshBtnHost),
    ),
  );

  const progressSlot = el('div', { class: 'plugin-progress-slot' });
  const operationBanner = createOperationBanner();
  progressSlot.appendChild(operationBanner.element);
  const mainEl = el('main', { class: 'plugin-main', 'data-view': state.view, 'data-has-source': 'false' });
  const liveMessage = el('output', { class: 'sr-only', 'aria-live': 'polite' });
  const tokensEmptySlot = el('div', { class: 'plugin-stack' });
  const workspaceSlot = el('div', { class: 'plugin-section' });

  const upload = el('input', {
    hidden: true,
    type: 'file',
    accept: '.json',
    'aria-label': 'Foundry snapshot',
  });
  mainEl.append(liveMessage, tokensEmptySlot, workspaceSlot, upload);

  const navTokensItem = navItem('Tokens', iconTokens(20), true);
  const navChangesItem = navItem('Changes', iconGitCompareArrows(18));
  const navWorkspaceItem = navItem('Project', iconDesktopCloud(18));
  const navTokens = navTokensItem.button;
  const navChanges = navChangesItem.button;
  const navWorkspace = navWorkspaceItem.button;

  navTokens.addEventListener('click', () => {
    if (state.view === 'tokens') sourceTokensHandle?.resetBrowser();
    state.view = 'tokens';
    flushRender();
  });
  navChanges.addEventListener('click', () => {
    state.view = 'changes';
    flushRender();
  });
  navWorkspace.addEventListener('click', () => {
    state.view = 'workspace';
    flushRender();
  });

  const navBar = el(
    'nav',
    {
      class: 'md-navigation md-navigation-bar plugin-nav',
      'aria-label': 'Plugin views',
      'data-variant': 'vertical',
      'data-orientation': 'vertical',
      'data-alignment': 'center',
      'data-navigation-group': '',
      'data-layout': 'standard',
      'data-indicator': 'fill',
      'data-size': 'default',
    },
    el('div', { class: 'md-nav-items' }, navTokens, navChanges, navWorkspace),
  );

  const shell = el(
    'div',
    { class: 'plugin-shell', 'data-component-assets': '' },
    appBar,
    progressSlot,
    mainEl,
    navBar,
  );
  clear(root);
  root.appendChild(shell);
  root.appendChild(notificationHost.element);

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
  let lastRefreshKey = '';
  let lastSettingsKey = '';
  let lastSyncStatusKey = '';
  let renderFrame = 0;
  let pendingFormsTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingFormsPayload: SourceForm[] | undefined;

  function scheduleRender() {
    if (renderFrame) return;
    renderFrame = requestAnimationFrame(() => {
      renderFrame = 0;
      render();
    });
  }

  function flushRender() {
    if (renderFrame) {
      cancelAnimationFrame(renderFrame);
      renderFrame = 0;
    }
    render();
  }

  function flushSourceForms() {
    if (pendingFormsTimer !== undefined) {
      clearTimeout(pendingFormsTimer);
      pendingFormsTimer = undefined;
    }
    if (pendingFormsPayload !== undefined) {
      const payload = pendingFormsPayload;
      pendingFormsPayload = undefined;
      bridge.send({ type: 'save-source-forms', sourceForms: payload });
    }
  }

  function queueSaveForms(next: SourceForm[]) {
    state.sourceForms = next;
    pendingFormsPayload = next;
    if (pendingFormsTimer !== undefined) clearTimeout(pendingFormsTimer);
    pendingFormsTimer = setTimeout(() => {
      pendingFormsTimer = undefined;
      flushSourceForms();
    }, 250);
    scheduleRender();
  }

  function handleProgress() {
    const detail = state.progressDetail;
    if (!detail) return;
    liveMessage.textContent = detail.message;
    if (state.localAction?.id === 'apply-source') {
      sourceTokensHandle?.updateApplyProgress(
        state.localAction.phase ?? detail.message,
        state.localAction.done,
        state.localAction.total,
      );
    }
    if (state.documentLock) {
      operationBanner.setProgress(
        state.documentLock.phase ?? detail.message,
        state.documentLock.done,
        state.documentLock.total,
      );
    }
  }

  const remote = createRemoteSession({ state, bridge, render: scheduleRender, flushRender });
  const source = createSourceController({
    state,
    bridge,
    remote,
    render: scheduleRender,
    flushRender,
    onProgress: handleProgress,
    flushSourceForms,
    openInSourceView: request => sourceTokensHandle?.open(request),
  });
  const onMessage = createMessageHandler({
    state,
    bridge,
    remote,
    render: scheduleRender,
    onProgress: handleProgress,
    closeSourceReview: () => sourceTokensHandle?.closeReview(),
    clearSourceViewReview: () => sourceTokensHandle?.clearReview(),
    onNativeVariablesSnapshot: source.handleNativeVariablesSnapshot,
  });

  upload.addEventListener('change', () => {
    const file = upload.files?.[0];
    upload.value = '';
    if (file) source.openSnapshotFile(file);
  });

  function render() {
    const authored = getAuthored(state);
    const sourceWork = authored.work;
    const tokens = getSourceTokens(state, sourceWork);
    const sourceChangesReview =
      state.view === 'changes' || state.sourceBase
        ? getSourceChanges(state, state.sourceBase ?? state.bundle, sourceWork)
        : undefined;
    const localChanges =
      state.view === 'changes'
        ? state.bundle?.variables.flatMap(row => {
            const value = authored.values?.get(row.path);
            return (!row.editable || Boolean(authored.issue)) &&
              value !== undefined &&
              !sameLocalValue(value, importedValue(row))
              ? [{ path: row.path, before: importedValue(row), after: value }]
              : [];
          }) ?? []
        : [];
    const reviewNative = {
      rows: state.bundle?.variables ?? [],
      values: authored.values ?? EMPTY_LOCAL_VALUES,
    };
    const isLocked = Boolean(state.documentLock);
    const canOpenSnapshot =
      !isLocked &&
      !state.localAction &&
      !state.recovery &&
      !state.unitConflicts.length &&
      !state.savedConcept &&
      state.workspace?.role !== 'concept';
    const hasAttention = Boolean(
      state.unitConflicts.length ||
        state.recovery ||
        state.nativeIssue ||
        state.sourceReviewNeeded ||
        state.serverReview ||
        state.conflicts.length ||
        state.mappingReview,
    );
    const nativeAttention = state.unitConflicts.length
      ? 'Unit review'
      : state.recovery
        ? 'Recovery needed'
        : state.nativeIssue
          ? 'Needs attention'
          : '';
    const tokenCount = tokens.length;
    const subtitle = state.workspace
      ? `${state.workspace.role === 'library' ? 'Library' : 'Concept'}${state.bundle ? ` · ${tokenCount} source ${tokenCount === 1 ? 'token' : 'tokens'}` : ''}`
      : state.bundle
        ? `Local snapshot · ${tokenCount} source ${tokenCount === 1 ? 'token' : 'tokens'}`
        : state.fileContext.name || 'No file selected';

    const totalChanges = state.changed + state.sourceForms.length;
    const changesBadgeVariant: 'small' | 'labeled' | undefined = hasAttention
      ? 'small'
      : totalChanges > 0
        ? 'labeled'
        : undefined;
    const changesBadgeText = totalChanges > 0 ? totalChanges : undefined;

    notificationHost.update(state.connectionProblem || state.alertMessage || state.notice, () => {
      state.notice = '';
      state.alertMessage = '';
      state.connectionProblem = '';
      render();
    });

    titleEl.textContent = state.workspace?.name ?? state.bundle?.name ?? 'TokenFoundry';
    subtitleEl.textContent = subtitle;

    const projectionAttention = state.unmappedNative.length
      ? `Unmapped modes: ${state.unmappedNative.flatMap(item => item.modes.map(mode => `${item.collection}.${mode}`)).join(', ')}`
      : '';
    const nativeBusyStatus = Boolean(state.documentLock || state.localAction);
    const remoteBusyStatus = Boolean(state.syncing || state.documentLock);
    const sourceAttention = Boolean(
      state.sourceReviewNeeded ||
        state.sourceConnection ||
        state.serverReview ||
        state.conflicts.length ||
        state.mappingReview,
    );
    const nextSyncStatusKey = [
      Boolean(state.fileContext.id || state.bundle),
      Boolean(state.bundle),
      Boolean(state.workspace && state.connection),
      state.offline,
      nativeBusyStatus,
      remoteBusyStatus,
      state.changed,
      state.sourceForms.length,
      projectionAttention,
      nativeAttention,
      sourceAttention,
    ].join('|');
    if (nextSyncStatusKey !== lastSyncStatusKey) {
      lastSyncStatusKey = nextSyncStatusKey;
      clear(syncStatusSlot);
      syncStatusSlot.appendChild(
        renderSyncStatus({
          hasFigma: Boolean(state.fileContext.id || state.bundle),
          hasSnapshot: Boolean(state.bundle),
          connected: Boolean(state.workspace && state.connection),
          offline: state.offline,
          nativeBusy: nativeBusyStatus,
          remoteBusy: remoteBusyStatus,
          changed: state.changed,
          forms: state.sourceForms.length,
          projectionAttention,
          nativeAttention,
          sourceAttention,
        }),
      );
    }

    const refreshLabel = state.view === 'changes' && state.mappingReview ? 'Refresh mapping review' : 'Refresh Figma';
    const refreshDisabled = isLocked || state.localAction?.id === 'apply-source';
    const nextRefreshKey = `${refreshLabel}:${state.refreshing}:${refreshDisabled}`;
    if (nextRefreshKey !== lastRefreshKey) {
      lastRefreshKey = nextRefreshKey;
      clear(refreshBtnHost);
      refreshBtnHost.appendChild(
        createIconButton({
          size: 'small',
          label: refreshLabel,
          title: refreshLabel,
          loading: state.refreshing,
          disabled: refreshDisabled,
          icon: iconRefreshCw(18),
          onClick: () => {
            if (state.view === 'changes' && state.mappingReview) {
              bridge.mutateNative({ type: 'refresh-mappings' });
              render();
            } else {
              state.refreshing = true;
              bridge.send({ type: 'inspect' });
              render();
            }
          },
        }),
      );
    }

    const modalOpen = Boolean(document.querySelector('dialog[open]'));
    operationBanner.update(!modalOpen ? state.documentLock : undefined, () => {
      bridge.invalidateSync();
      flushRender();
    });

    mainEl.setAttribute('data-view', state.view);
    mainEl.setAttribute('data-has-source', String(Boolean(state.bundle)));
    liveMessage.textContent = state.message;

    // Tokens view
    if (state.bundle) {
      const sourceProps: SourceTokensViewProps = {
        hidden: state.view !== 'tokens',
        bundle: state.bundle,
        work: sourceWork,
        ...(authored.issue ? { workError: authored.issue } : {}),
        tokens,
        local: reviewNative.values,
        forms: state.sourceForms,
        selection: state.fileContext.selection,
        ready: state.sourceFormsReady,
        busy: state.recovery,
        locked: isLocked,
        applying: state.localAction?.id === 'apply-source',
        applyPhase: state.localAction?.id === 'apply-source' ? state.localAction.phase : undefined,
        readOnly: state.workspace?.role === 'concept' || state.savedConcept,
        saveForms: queueSaveForms,
        apply: source.applySource,
        onRefreshSelection: () => {
          state.refreshing = true;
          bridge.send({ type: 'inspect' });
          scheduleRender();
        },
        onApplyToken: request => {
          bridge.send({
            type: 'apply-token',
            tokenPath: request.path,
            tokenType: request.tokenType,
            property: request.property,
            ...(request.tokenValue !== undefined ? { tokenValue: request.tokenValue } : {}),
            includeDescendants: request.includeDescendants,
          });
        },
        onSwapToken: request => {
          bridge.send({
            type: 'swap-token',
            fromPath: request.fromPath,
            ...(request.fromId ? { fromId: request.fromId } : {}),
            toPath: request.toPath,
            bindingKind: request.kind,
            ...(request.styleType ? { styleType: request.styleType } : {}),
            scope: request.scope,
            ...(request.field ? { field: request.field } : {}),
          });
        },
        onDetachBinding: request => {
          bridge.send({
            type: 'detach-binding',
            path: request.path,
            ...(request.id ? { id: request.id } : {}),
            bindingKind: request.kind,
            scope: request.scope,
            ...(request.field ? { field: request.field } : {}),
          });
        },
        onSelectTokenLayers: request => {
          bridge.send({
            type: 'select-token-layers',
            path: request.path,
            ...(request.id ? { id: request.id } : {}),
            bindingKind: request.kind,
            scope: request.scope,
          });
        },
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

    if (state.view === 'tokens' && !state.bundle) {
      tokensEmptySlot.hidden = false;
      clear(tokensEmptySlot);
      tokensEmptySlot.appendChild(
        renderTokensView({
          busy: state.busy,
          activeAction: state.activeAction,
          canOpenSnapshot,
          nativeCollections: state.nativeCollections,
          onGoToConnect: () => {
            state.view = 'workspace';
            render();
          },
          onImportFromFigma: source.importFromFigma,
          onLoadExample: source.loadExampleSnapshot,
          onOpenSnapshot: () => upload.click(),
        }),
      );
    } else {
      tokensEmptySlot.hidden = true;
      clear(tokensEmptySlot);
    }

    // Changes view
    if (state.view === 'changes') {
      if (state.mappingReview) {
        const activeReview = state.mappingReview;
        changesHandle?.destroy();
        changesHandle?.element.remove();
        changesHandle = undefined;
        switchConflictHandle?.element.remove();
        switchConflictHandle = undefined;
        switchConflictName = '';
        const mrProps = {
          review: activeReview,
          busy: state.busy,
          local: state.local,
          apply: (
            mappingChoices: Parameters<MappingReviewViewHandle['update']>[0]['apply'] extends (c: infer C) => void
              ? C
              : never,
          ) => {
            bridge.mutateNative(
              { type: 'apply-mappings', id: activeReview.id, mappingChoices },
              {
                action: 'apply-mappings',
                lock: {
                  action: 'apply-mappings',
                  title: 'Applying variable mappings',
                  reason: 'Editing is paused while Figma variables update.',
                  phase: `Applying ${mappingChoices.length} mappings…`,
                },
              },
            );
            flushRender();
          },
          cancel: remote.cancelReview,
        };
        if (mappingReviewHandle && mappingReviewId === activeReview.id) {
          mappingReviewHandle.update(mrProps);
        } else {
          mappingReviewHandle?.element.remove();
          mappingReviewId = activeReview.id;
          mappingReviewHandle = createMappingReviewView(mrProps);
          mainEl.insertBefore(mappingReviewHandle.element, workspaceSlot);
        }
      } else if (state.switchConflicts.length && state.sourceConnection) {
        mappingReviewHandle?.element.remove();
        mappingReviewHandle = undefined;
        mappingReviewId = '';
        changesHandle?.destroy();
        changesHandle?.element.remove();
        changesHandle = undefined;
        const activePrompt = state.sourceConnection;
        const scProps = {
          conflicts: sourceConflicts(state.switchConflicts),
          rows: activePrompt.incoming.variables,
          localLabel: state.bundle?.name ?? 'Current',
          remoteLabel: activePrompt.name,
          busy: state.busy,
          drafts: state.switchDrafts,
          onDraftsChange: (drafts: ConflictDraft[]) => {
            state.switchDrafts = drafts;
          },
          cancel: () => {
            state.switchConflicts = [];
            state.switchDrafts = [];
            render();
          },
          apply: (choices: PullChoice[]) => {
            void source.switchSource('carry', choices);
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
        const targetFiles = (state.bundle?.files ?? [])
          .filter(file => {
            if (isProjectFile(file.path)) return false;
            try {
              const parsed = parseJson(file.text);
              return !isJsonObject(parsed) || !isResolverFile({ path: file.path, tree: parsed });
            } catch {
              return true;
            }
          })
          .map(file => file.path);
        const cvProps: ChangesViewProps = {
          bundle: state.bundle,
          workspace: state.workspace,
          connected: Boolean(state.connection),
          busy: isLocked || Boolean(state.localAction),
          syncing: state.syncing,
          activeAction: state.activeAction,
          offline: state.offline,
          recovery: state.recovery,
          nativeIssue: state.nativeIssue || authored.issue || '',
          changed: state.changed,
          localChanges,
          sourceChanges: sourceChangesReview,
          unfinished: state.sourceForms.length,
          unfinishedForms: state.sourceForms,
          local: state.local,
          onOpenForm: (form: SourceForm) => {
            sourceTokensHandle?.open({ form });
            state.view = 'tokens';
            render();
          },
          onDiscardForm: (form: SourceForm) => {
            queueSaveForms(state.sourceForms.filter(item => item.key !== form.key));
            sourceTokensHandle?.discardForm(form.key);
            flushSourceForms();
            flushRender();
          },
          onEditSource: source.editSourceChange,
          onRevertSource: source.revertAuthored,
          sourceReviewNeeded: state.sourceReviewNeeded,
          sourceConnection: state.sourceConnection,
          serverReview: state.serverReview,
          pullReview: state.pullReview,
          conflicts: state.conflicts,
          pullDrafts: state.pullDrafts,
          reviewNative,
          unitConflicts: state.unitConflicts,
          exported: state.exported,
          onDismissExported: () => {
            state.exported = undefined;
            render();
          },
          onOpenWorkspace: bridge.openFoundryWorkspace,
          onDownloadChanges: () => {
            bridge.setLocalAction({ id: 'download-proposal', label: 'Preparing changes download' });
            remote.requestProposal('download');
            flushRender();
          },
          onResumePull: () => {
            bridge.mutateNative(
              { type: 'resume-pull' },
              {
                action: 'resume-pull',
                lock: {
                  action: 'resume-pull',
                  title: 'Resuming interrupted pull',
                  reason: 'Editing is paused while Figma variables update.',
                  phase: 'Resuming pull…',
                },
              },
            );
            flushRender();
          },
          onResolveNativeUnit: (path: string, expectedNative: number, nextValue: number) => {
            bridge.mutateNative(
              { type: 'resolve-native-unit', path, expectedNative, value: nextValue },
              { local: true, action: 'resolve-native-unit' },
            );
            flushRender();
          },
          onConfirmSourceConnection: (mode: 'save' | 'carry' | 'discard') => {
            void source.switchSource(mode);
          },
          switchDirty: Boolean(
            state.sourceConnection &&
              state.bundle &&
              (Boolean(authored.issue) ||
                sourceSwitchPending(state.bundle, state.sourceBase, reviewNative.values) ||
                state.sourceForms.length > 0),
          ),
          canSaveSwitch: Boolean(
            state.connection && state.workspace?.role === 'library' && !state.sourceForms.length && !state.nativeIssue,
          ),
          onDownloadSource: source.downloadCurrentSource,
          onReviewForms: () => {
            const form = state.sourceForms[0];
            if (form) {
              sourceTokensHandle?.open({ form });
              state.view = 'tokens';
              render();
            }
          },
          onCancelSourceConnection: () => {
            void remote.cancelSourceConnection();
          },
          onReviewSourceUpdates: remote.reviewSourceUpdates,
          onServerDraftsChange: remote.saveServerDrafts,
          onApplyServerChoices: remote.applyServerChoices,
          onCancelServerReview: () => {
            state.view = 'tokens';
            render();
          },
          onPullDraftsChange: (drafts: ConflictDraft[]) => {
            state.pullDrafts = drafts;
          },
          onApplyPullChoices: (choices: PullChoice[]) => {
            if (!state.pullReview) return;
            try {
              const desired = state.pullReview.desired
                ? new Map(state.pullReview.desired)
                : pullValues(state.bundle, state.pullReview.incoming, state.pullReview.local, choices);
              if (state.pullReview.desired) {
                for (const choice of choices) {
                  if (choice.value === null) throw new Error(`A value is required for ${choice.path}.`);
                  desired.set(choice.path, choice.value);
                }
              }
              pullValues(state.pullReview.incoming, state.pullReview.incoming, desired);
              const proposal = changedValues(state.pullReview.incoming, desired);
              if (proposal.changes.length) {
                const checked = proposalReview(
                  openWorkspace(state.pullReview.incoming.name, state.pullReview.incoming.files),
                  state.pullReview.incoming,
                  proposal,
                );
                if (checked.validationErrors?.length) throw new Error(checked.validationErrors.join('\n'));
              }
              bridge.mutateNative(
                { type: 'resolve-pull', id: state.pullReview.id, choices },
                {
                  action: 'apply-pull-choices',
                  lock: {
                    action: 'apply-pull-choices',
                    title: 'Applying conflict resolutions',
                    reason: 'Editing is paused while Figma variables update.',
                    phase: 'Applying conflict choices…',
                  },
                },
              );
              flushRender();
            } catch (cause) {
              state.message = cause instanceof Error ? cause.message : String(cause);
              render();
            }
          },
          onCancelPullReview: remote.cancelReview,
          onOpenToken: (path: string) => {
            const row = state.bundle?.variables.find(candidate => candidate.path === path);
            if (!row) return;
            state.view = 'tokens';
            sourceTokensHandle?.open({ native: path });
            render();
          },
          onRevertToken: source.revertTokenByPath,
          readOnly: state.workspace?.role === 'concept' || state.savedConcept,
          unmappedVariables: state.unmappedVariables,
          unmappedCollections: state.unmappedCollections,
          targetFiles,
          onAdoptVariables: source.adoptNativeVariables,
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
    if (state.mappingOpen && state.bundle && sourceWork) {
      const nextKey = JSON.stringify(state.bundle.nativeOptions);
      const msProps = {
        hidden: state.view !== 'workspace',
        close: () => {
          state.mappingOpen = false;
          render();
        },
        initial: state.bundle.nativeOptions,
        work: sourceWork,
        collections: state.nativeCollections,
        busy: state.busy || state.recovery,
        review: (options: FigmaBundle['nativeOptions']) => {
          state.mappingOpen = false;
          source.configureMapping(options);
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
    if (state.view === 'workspace' && !state.mappingOpen) {
      workspaceSlot.hidden = false;
      const cvProps = {
        fileContext: state.fileContext,
        workspace: state.workspace,
        connected: Boolean(state.connection),
        savedConnection: state.savedConnection,
        connectionText: state.connectionText,
        pairing: Boolean(state.pairing),
        foundryOrigin: state.foundryOrigin,
        onFoundryOriginChange: (origin: string) => {
          state.foundryOrigin = origin;
        },
        busy: isLocked,
        locked: isLocked,
        activeAction: state.activeAction,
        nativeBusy: state.nativeBusy || Boolean(state.sourceConnection),
        sourceConnectionPending: Boolean(state.sourceConnection),
        recovery: state.recovery,
        unitConflictCount: state.unitConflicts.length,
        savedConcept: state.savedConcept,
        hasBundle: Boolean(state.bundle),
        nativeCollections: state.nativeCollections,
        library: state.library,
        libraryCompatible: state.libraryCompatible,
        nativeIssue: state.nativeIssue || authored.issue || '',
        onStartPairing: remote.startPairing,
        onCancelPairing: () => {
          bridge.invalidateSync();
          render();
        },
        onConnectionCodeChange: (nextCode: string) => {
          bridge.invalidateSync();
          state.connectionText = nextCode;
          render();
        },
        onPullRemote: () => {
          void remote.pullRemote();
        },
        onForgetConnection: () => {
          bridge.invalidateSync();
          bridge.setBusy(true);
          bridge.send({ type: 'forget-connection' });
          flushRender();
        },
        onImportFromFigma: source.importFromFigma,
        onOpenSnapshot: () => upload.click(),
        onLoadExample: source.loadExampleSnapshot,
        onOpenPublicEditor: bridge.openPublicEditor,
        onOpenWorkspace: bridge.openFoundryWorkspace,
        onGoToChanges: () => {
          state.view = 'changes';
          flushRender();
        },
        onBuildLibrary: () => {
          state.notice = '';
          state.message = `Syncing ${state.library} foundations…`;
          bridge.mutateNative(
            { type: 'build-library' },
            {
              action: 'build-library',
              lock: {
                action: 'build-library',
                title: `Syncing ${state.library} foundations`,
                reason: 'Editing is paused while styles and modes update.',
                phase: `Syncing ${state.library} foundations…`,
              },
            },
          );
          flushRender();
        },
      };

      if (connectionHandle) {
        connectionHandle.update(cvProps);
      } else {
        connectionHandle = createConnectionView(cvProps);
        clear(workspaceSlot);
        workspaceSlot.appendChild(connectionHandle.element);
      }

      const nextSettingsKey = `${Boolean(state.bundle)}:${JSON.stringify(state.unmappedNative)}`;
      if (nextSettingsKey !== lastSettingsKey || (state.bundle && !workspaceSettingsListHost?.isConnected)) {
        lastSettingsKey = nextSettingsKey;
        if (workspaceSettingsListHost) {
          workspaceSettingsListHost.remove();
          workspaceSettingsListHost = undefined;
        }
        if (state.bundle) {
          workspaceSettingsListHost = createList({
            variant: 'segmented',
            ariaLabel: 'Variable settings',
            items: [
              createListItem({
                content: 'Figma variables',
                leading: figmaIcon(),
                trailing: iconChevronRight(18),
                supporting: state.unmappedNative.length
                  ? `${state.unmappedNative.flatMap(item => item.modes.map(mode => `${item.collection}.${mode}`)).join(', ')} · Not mapped`
                  : 'Collections, modes, and preview units',
                onClick: () => {
                  state.mappingOpen = true;
                  render();
                },
              }),
            ],
          });
          workspaceSlot.appendChild(workspaceSettingsListHost);
        }
      }
    } else {
      workspaceSlot.hidden = true;
    }

    // Bottom Navigation
    if (state.view === 'tokens') navTokens.setAttribute('aria-current', 'page');
    else navTokens.removeAttribute('aria-current');
    if (state.view === 'changes') navChanges.setAttribute('aria-current', 'page');
    else navChanges.removeAttribute('aria-current');
    if (state.view === 'workspace') navWorkspace.setAttribute('aria-current', 'page');
    else navWorkspace.removeAttribute('aria-current');

    setNavBadge(navTokensItem.iconHost);
    setNavBadge(
      navChangesItem.iconHost,
      changesBadgeVariant ? createBadge(changesBadgeText, changesBadgeVariant, 'md-nav-badge') : undefined,
    );
    setNavBadge(
      navWorkspaceItem.iconHost,
      !state.connection && state.pairing ? createBadge(undefined, 'small', 'md-nav-badge') : undefined,
    );
  }

  window.addEventListener('message', onMessage);
  bridge.send({ type: 'inspect' });
  bridge.send({ type: 'restore-connection' });
  bridge.send({ type: 'restore-source-forms' });
  syncFigmaTheme();

  setInterval(() => remote.pulse(), 3000);
  const wake = () => {
    if (!document.hidden) {
      state.retry = { failures: 0, after: 0 };
      remote.pulse();
    }
  };
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('online', wake);

  render();
}

const root = document.getElementById('root');
if (!root) throw new Error('The plugin UI root is missing.');
mountApp(root);
