import {
  clear,
  createButton,
  createCard,
  createDisclosure,
  createList,
  createListItem,
  el,
  type Child,
} from './dom.ts';
import { createConflictReview, type ConflictReviewHandle } from './conflict-review.ts';
import { renderPreviewValue } from './preview-value.ts';
import { createSourceChangesView, type SourceChangesViewHandle } from './source-changes-view.ts';
import { createSourceSwitchView, type SourceSwitchViewHandle } from './source-switch-view.ts';
import type { FigmaBundle, TokenProposal } from '../../integrations/figma/contract.ts';
import type { LocalValue, PullChoice, PullConflict } from '../../integrations/figma/merge.ts';
import type { ConflictDraft } from '../../integrations/figma/recovery.ts';
import type { FileChange } from '../../lib/workspace.ts';
import type { NativeUnitConflict } from '../native-values.ts';
import type { SourceChange } from '../source-review.ts';
import {
  formatResolvedPreview,
  type PluginWorkspace,
  type PullReviewState,
  type ServerConflictReview,
  type SourceConnectionPrompt,
} from '../ui-types.ts';

export type LocalChangeItem = { path: string; before: LocalValue; after: LocalValue };

export interface ChangesViewProps {
  bundle?: FigmaBundle | undefined;
  workspace?: PluginWorkspace | undefined;
  connected: boolean;
  busy: boolean;
  activeAction?: string | undefined;
  offline: boolean;
  recovery: boolean;
  nativeIssue: string;
  changed: number;
  localChanges: readonly LocalChangeItem[];
  sourceReviewNeeded: boolean;
  sourceConnection?: SourceConnectionPrompt | undefined;
  serverReview?: ServerConflictReview | undefined;
  pullReview?: PullReviewState | undefined;
  conflicts: readonly PullConflict[];
  pullDrafts: readonly ConflictDraft[];
  reviewNative: { rows: FigmaBundle['variables']; values: ReadonlyMap<string, LocalValue> };
  unitConflicts: readonly NativeUnitConflict[];
  local: ReadonlyMap<string, unknown>;
  exported?: TokenProposal | undefined;
  onOpenWorkspace: () => void;
  onDownloadChanges: () => void;
  onDismissExported: () => void;
  onResumePull: () => void;
  onResolveNativeUnit: (path: string, expectedNative: number, value: number) => void;
  onConfirmSourceConnection: (mode: 'save' | 'carry' | 'discard') => void;
  switchDirty: boolean;
  canSaveSwitch: boolean;
  onDownloadSource: () => void;
  onReviewForms: () => void;
  onCancelSourceConnection: () => void;
  onReviewSourceUpdates: () => void;
  onServerDraftsChange: (drafts: ConflictDraft[]) => void;
  onApplyServerChoices: (choices: PullChoice[]) => void;
  onCancelServerReview: () => void;
  onPullDraftsChange: (drafts: ConflictDraft[]) => void;
  onApplyPullChoices: (choices: PullChoice[]) => void;
  onCancelPullReview: () => void;
  sourceChanges?: { tokens: SourceChange[]; files: FileChange[] } | undefined;
  unfinished: number;
  onEditSource: (change: SourceChange | FileChange) => void;
  onRevertSource: (change: SourceChange | FileChange) => void;
  onOpenToken: (path: string) => void;
  onRevertToken: (path: string) => void;
}

export interface ChangesViewHandle {
  element: HTMLElement;
  update: (props: ChangesViewProps) => void;
  destroy: () => void;
}

export function createChangesView(initial: ChangesViewProps): ChangesViewHandle {
  let latest = initial;
  let selectedChange: SourceChange | FileChange | undefined;

  const host = el('div', { class: 'plugin-stack' });
  let sourceChangesHandle: SourceChangesViewHandle | undefined;
  let detailHandle: SourceChangesViewHandle | undefined;
  let switchHandle: SourceSwitchViewHandle | undefined;
  let switchKey = '';
  let serverConflictHandle: ConflictReviewHandle | undefined;
  let pullConflictHandle: ConflictReviewHandle | undefined;
  let pullConflictKey = '';

  function selectChange(next: SourceChange | FileChange | undefined) {
    selectedChange = next;
    render();
  }

  function render() {
    const props = latest;
    const picked = selectedChange;
    const currentSelection =
      picked && props.sourceChanges
        ? 'parts' in picked
          ? props.sourceChanges.tokens.find(change => change.id === picked.id)
          : props.sourceChanges.files.find(change => change.path === picked.path)
        : undefined;

    if (currentSelection && props.sourceChanges && !props.sourceConnection && !props.serverReview && !props.pullReview) {
      host.className = 'plugin-change-detail';
      switchHandle?.destroy();
      switchHandle = undefined;
      serverConflictHandle = undefined;
      pullConflictHandle = undefined;
      sourceChangesHandle = undefined;
      const detailProps = {
        changes: props.sourceChanges,
        selected: currentSelection,
        select: selectChange,
        busy: props.busy || props.recovery,
        readOnly: props.workspace?.role === 'concept',
        edit: props.onEditSource,
        revert: props.onRevertSource,
      };
      if (detailHandle) {
        detailHandle.update(detailProps);
      } else {
        detailHandle = createSourceChangesView(detailProps);
        clear(host);
        host.appendChild(detailHandle.element);
      }
      return;
    }

    detailHandle = undefined;

    if (props.sourceConnection && !props.serverReview && !props.pullReview) {
      host.className = 'plugin-stack';
      sourceChangesHandle = undefined;
      serverConflictHandle = undefined;
      pullConflictHandle = undefined;
      const nextSwitchKey = props.sourceConnection.incoming.revision + (props.sourceConnection.target?.url ?? '');
      const switchProps = {
        current: props.bundle?.name ?? 'Local source',
        destination: props.sourceConnection.name,
        dirty: props.switchDirty,
        unfinished: props.unfinished,
        canSave: props.canSaveSwitch,
        busy: props.busy,
        choose: props.onConfirmSourceConnection,
        cancel: props.onCancelSourceConnection,
        download: props.onDownloadSource,
        reviewForms: props.onReviewForms,
      };
      if (switchHandle && switchKey === nextSwitchKey) {
        switchHandle.update(switchProps);
      } else {
        switchHandle?.destroy();
        switchKey = nextSwitchKey;
        switchHandle = createSourceSwitchView(switchProps);
        clear(host);
        host.appendChild(switchHandle.element);
      }
      return;
    }

    switchHandle?.destroy();
    switchHandle = undefined;
    switchKey = '';
    host.className = 'plugin-section';
    host.setAttribute('aria-label', 'Project changes');

    const sectionNodes: Child[] = [];
    const unitByPath = new Map(props.bundle?.variables.map(row => [row.path, row.unit] as const) ?? []);

    const statusCopy = props.serverReview
      ? 'The same tokens changed in Figma and Foundry. Choose which values to keep.'
      : props.recovery
        ? 'Finish the interrupted pull before syncing changes.'
        : props.nativeIssue
          ? `Sync paused: ${props.nativeIssue}`
          : props.sourceReviewNeeded
            ? 'Review source updates before syncing local changes.'
            : props.offline
              ? 'Offline. Changes will sync when reconnected.'
              : props.busy
                ? 'Syncing changes…'
                : !props.connected || !props.workspace
                  ? 'Local Figma snapshot. Connect to Foundry to sync edits.'
                  : props.changed
                    ? `${props.changed} local ${props.changed === 1 ? 'change' : 'changes'} waiting to sync.`
                    : props.unfinished > 0
                      ? 'All local changes are saved to the cloud. Unfinished drafts stay in this plugin until applied.'
                      : 'All local changes are saved to the cloud.';

    const repoLine = props.workspace?.repository
      ? `${props.workspace.repository} · ${
          props.workspace.dirty === true
            ? 'Uncommitted draft changes'
            : props.workspace.dirty === false
              ? 'Matches repository checkpoint'
              : 'Checkpoint pending'
        }${props.workspace.pullRequest ? ` · Pull request #${props.workspace.pullRequest.split('/').at(-1) ?? ''}` : ''}`
      : undefined;

    if (props.recovery) {
      sectionNodes.push(
        createCard({
          as: 'section',
          variant: 'outlined',
          ariaLabel: 'Interrupted pull',
          headline: 'Finish interrupted pull',
          supporting:
            'A previous snapshot update stopped mid-way. Resume it to apply the saved baseline; newer Figma edits stay safe for review.',
          actions: [
            createButton({
              label: 'Resume interrupted pull',
              loading: props.busy && props.activeAction === 'resume-pull',
              disabled: props.busy || Boolean(props.pullReview) || props.unitConflicts.length > 0,
              onClick: () => latest.onResumePull(),
            }),
          ],
        }),
      );
    }

    for (const conflict of props.unitConflicts) {
      const choices = [
        {
          label: `Use ${conflict.current}% (Figma percentage)`,
          value: conflict.current / conflict.afterScale,
        },
        { label: `Use ${conflict.current} (source ratio)`, value: conflict.current },
        { label: `Restore ${conflict.before} (previous value)`, value: conflict.before },
      ];
      sectionNodes.push(
        createCard({
          as: 'section',
          variant: 'outlined',
          ariaLabel: 'Review native units',
          headline: 'Choose how to interpret this value',
          supporting: `${conflict.path} · Currently ${conflict.current} in Figma; previously ${conflict.before} in source units.`,
          content: [
            createList({
              items: choices.map(choice =>
                createListItem({
                  content: choice.label,
                  disabled: props.busy,
                  onClick: () => latest.onResolveNativeUnit(conflict.path, conflict.current, choice.value),
                }),
              ),
            }),
          ],
        }),
      );
    }

    if (props.sourceReviewNeeded) {
      sectionNodes.push(
        createCard({
          as: 'section',
          variant: 'outlined',
          ariaLabel: 'Review current source',
          headline: 'Review source updates',
          supporting: 'The project source moved ahead. Review the updated baseline before syncing local edits.',
          actions: [
            createButton({
              label: 'Review source updates',
              loading: props.busy && props.activeAction === 'review-source',
              disabled: props.busy || !props.connected,
              onClick: () => latest.onReviewSourceUpdates(),
            }),
          ],
        }),
      );
    }

    if (props.serverReview) {
      const reviewProps = {
        submitted: true,
        native: props.reviewNative,
        updated: props.serverReview.updated,
        drafts: props.serverReview.drafts,
        onDraftsChange: props.onServerDraftsChange,
        conflicts: props.serverReview.conflicts,
        rows: props.serverReview.current.variables,
        busy: props.busy,
        applying: props.busy && props.activeAction === 'apply-server-choices',
        cancel: props.onCancelServerReview,
        apply: props.onApplyServerChoices,
      };
      if (serverConflictHandle) {
        serverConflictHandle.update(reviewProps);
      } else {
        serverConflictHandle = createConflictReview(reviewProps);
      }
      sectionNodes.push(serverConflictHandle.element);
    } else {
      serverConflictHandle = undefined;
    }

    if (props.conflicts.length && props.pullReview) {
      const reviewProps = {
        drafts: props.pullDrafts,
        onDraftsChange: props.onPullDraftsChange,
        conflicts: props.conflicts,
        rows: props.pullReview.incoming.variables,
        busy: props.busy,
        applying: props.busy && props.activeAction === 'apply-pull-choices',
        cancel: props.onCancelPullReview,
        apply: props.onApplyPullChoices,
      };
      if (pullConflictHandle && pullConflictKey === props.pullReview.id) {
        pullConflictHandle.update(reviewProps);
      } else {
        pullConflictKey = props.pullReview.id;
        pullConflictHandle = createConflictReview(reviewProps);
      }
      sectionNodes.push(pullConflictHandle.element);
    } else {
      pullConflictHandle = undefined;
      pullConflictKey = '';
    }

    if (!props.serverReview && !props.pullReview && props.sourceChanges && props.sourceChanges.files.length > 0) {
      const scProps = {
        changes: props.sourceChanges,
        selected: currentSelection,
        select: selectChange,
        busy: props.busy || props.recovery,
        readOnly: props.workspace?.role === 'concept',
        edit: props.onEditSource,
        revert: props.onRevertSource,
      };
      if (sourceChangesHandle) {
        sourceChangesHandle.update(scProps);
      } else {
        sourceChangesHandle = createSourceChangesView(scProps);
      }
      sectionNodes.push(
        el('section', { class: 'plugin-source-change-browser', 'aria-label': 'Authored changes' }, sourceChangesHandle.element),
      );
    } else {
      sourceChangesHandle = undefined;
    }

    if (!props.serverReview && !props.pullReview && props.localChanges.length > 0) {
      sectionNodes.push(
        createCard({
          as: 'section',
          variant: 'outlined',
          ariaLabel: 'Local changes',
          headline: `Figma edits (${props.localChanges.length})`,
          supporting: 'Review Figma preview edits in the source editor.',
          content: [
            createList({
              items: props.localChanges.slice(0, 40).map(change => {
                const unit = unitByPath.get(change.path);
                return createListItem({
                  content: el('span', { class: 'code-text token-name' }, change.path),
                  disabled: props.busy,
                  supporting: el(
                    'span',
                    { class: 'token-change-summary' },
                    renderPreviewValue(formatResolvedPreview(change.before, unit, props.local)),
                    el('span', { 'aria-hidden': 'true' }, ' → '),
                    renderPreviewValue(formatResolvedPreview(change.after, unit, props.local)),
                  ),
                  onClick: () => latest.onOpenToken(change.path),
                  actions:
                    props.workspace?.role !== 'concept'
                      ? createButton({
                          variant: 'text',
                          size: 'xsmall',
                          label: 'Revert',
                          disabled: props.busy || props.recovery || props.unitConflicts.length > 0,
                          onClick: event => {
                            event.stopPropagation();
                            latest.onRevertToken(change.path);
                          },
                        })
                      : undefined,
                });
              }),
            }),
            props.localChanges.length > 40
              ? el('p', { class: 'copy-small tone-supporting' }, `Showing 40 of ${props.localChanges.length} local changes.`)
              : undefined,
          ],
        }),
      );
    }

    sectionNodes.push(
      createCard({
        as: 'section',
        variant: 'outlined',
        headline: 'Sync status',
        supporting: statusCopy,
        content: repoLine ? [el('p', { class: 'copy-small tone-supporting' }, repoLine)] : [],
        actions: [
          props.workspace
            ? createButton({
                variant: 'tonal',
                label: 'Open in Foundry',
                onClick: () => latest.onOpenWorkspace(),
              })
            : undefined,
          props.bundle
            ? createButton({
                variant: 'text',
                label: 'Download changes',
                disabled:
                  props.busy ||
                  props.recovery ||
                  Boolean(props.pullReview) ||
                  !props.changed ||
                  Boolean(props.nativeIssue) ||
                  props.workspace?.role === 'concept',
                onClick: () => latest.onDownloadChanges(),
              })
            : undefined,
        ],
      }),
    );

    if (props.exported) {
      sectionNodes.push(
        createDisclosure({
          label: `Last downloaded proposal (${props.exported.changes.length})`,
          content: [
            el(
              'div',
              { class: 'plugin-export-actions' },
              el('span', { class: 'copy-small tone-supporting' }, 'Saved as token-proposal.json for offline import in Foundry.'),
              createButton({
                variant: 'text',
                size: 'xsmall',
                label: 'Dismiss',
                onClick: () => latest.onDismissExported(),
              }),
            ),
            el('pre', { class: 'code-text copy-small' }, JSON.stringify(props.exported, null, 2)),
          ],
        }),
      );
    }

    clear(host);
    for (const node of sectionNodes) {
      if (node && typeof node !== 'boolean') {
        host.appendChild(typeof node === 'string' || typeof node === 'number' ? document.createTextNode(String(node)) : node);
      }
    }
  }

  render();

  return {
    element: host,
    update(props: ChangesViewProps) {
      latest = props;
      render();
    },
    destroy() {
      switchHandle?.destroy();
    },
  };
}
