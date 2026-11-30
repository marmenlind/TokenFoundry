import { useState } from 'react';
import { sameSourceValue } from '../../integrations/figma/contract.ts';
import { SourceChangesView } from './source-changes-view.tsx';
import type { SourceChange } from '../source-review.ts';
import type { FileChange } from '../../lib/workspace.ts';
import { PreviewValue as PreviewInline } from './preview-value.tsx';
import { SourceSwitchView } from './source-switch-view.tsx';
import { Button, Card, Disclosure, List, ListItemButton } from '@token-catalog/forge-react';
import { ConflictReview } from '../../integrations/figma/conflict-review.tsx';
import { type FigmaBundle, type TokenProposal } from '../../integrations/figma/contract.ts';
import type { LocalValue, PullChoice, PullConflict } from '../../integrations/figma/merge.ts';
import type { ConflictDraft } from '../../integrations/figma/recovery.ts';
import type { NativeUnitConflict } from '../native-values.ts';
import { formatResolvedPreview, type PluginWorkspace, type PullReviewState, type ServerConflictReview, type SourceConnectionPrompt } from '../ui-types.ts';

type LocalChangeItem = { path: string; before: LocalValue; after: LocalValue };


export function ChangesView({
  bundle, workspace, connected, busy, activeAction, offline, recovery, nativeIssue, changed, localChanges,
  sourceReviewNeeded, sourceConnection, serverReview, pullReview, conflicts, pullDrafts,
  reviewNative, unitConflicts, local, exported, sourceChanges, unfinished,
  onOpenWorkspace, onDownloadChanges, onDismissExported, onResumePull,
  onResolveNativeUnit, onConfirmSourceConnection, onCancelSourceConnection, onReviewSourceUpdates, switchDirty, canSaveSwitch, onDownloadSource, onReviewForms,
  onServerDraftsChange, onApplyServerChoices, onCancelServerReview,
  onPullDraftsChange, onApplyPullChoices, onCancelPullReview, onOpenToken, onRevertToken, onEditSource, onRevertSource,
}: {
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
  switchDirty: boolean; canSaveSwitch: boolean; onDownloadSource: () => void; onReviewForms: () => void;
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
}) {
  const [selectedChange, selectChange] = useState<SourceChange | FileChange>();
  const currentSelection = selectedChange && sourceChanges && ('parts' in selectedChange ? sourceChanges.tokens.find(change => change.id === selectedChange.id) : sourceChanges.files.find(change => change.path === selectedChange.path));
  if (selectedChange && !sameSourceValue(currentSelection, selectedChange)) selectChange(undefined);
  if (currentSelection && sourceChanges && !sourceConnection && !serverReview && !pullReview) return <SourceChangesView changes={sourceChanges} selected={currentSelection || undefined} select={selectChange} busy={busy || recovery} readOnly={workspace?.role === 'concept'} edit={onEditSource} revert={onRevertSource} />;
  if (sourceConnection && !serverReview && !pullReview) return <SourceSwitchView key={sourceConnection.incoming.revision + (sourceConnection.target?.url ?? '')} current={bundle?.name ?? 'Local source'} destination={sourceConnection.name}
      dirty={switchDirty} unfinished={unfinished} canSave={canSaveSwitch} busy={busy} choose={onConfirmSourceConnection} cancel={onCancelSourceConnection} download={onDownloadSource} reviewForms={onReviewForms} />;
  const unitByPath = new Map(bundle?.variables.map(row => [row.path, row.unit] as const) ?? []);

  const statusCopy = serverReview
    ? 'The same tokens changed in Figma and Foundry. Choose which values to keep.'
    : recovery
      ? 'Finish the interrupted pull before syncing changes.'
      : nativeIssue
        ? `Sync paused: ${nativeIssue}`
        : sourceReviewNeeded
          ? 'Review source updates before syncing local changes.'
          : offline
            ? 'Offline. Changes will sync when reconnected.'
            : busy
              ? 'Syncing changes…'
              : !connected || !workspace
                ? 'Local Figma snapshot. Connect to Foundry to sync edits.'
                : changed
                  ? `${changed} local ${changed === 1 ? 'change' : 'changes'} waiting to sync.`
                  : unfinished > 0
                    ? 'All local changes are saved to cloud. Unfinished drafts stay in this plugin until applied.'
                    : 'All local changes are saved to cloud.';

  const repoLine = workspace?.repository
    ? `${workspace.repository} · ${
      workspace.dirty === true
        ? 'Uncommitted draft changes'
        : workspace.dirty === false
          ? 'Matches repository checkpoint'
          : 'Checkpoint pending'
    }${workspace.pullRequest ? ` · Merge request #${workspace.pullRequest.split('/').at(-1) ?? ''}` : ''}`
    : undefined;

  return <section className="plugin-section plugin-card-group" aria-label="Workspace changes">
    {recovery && (
      <Card
        as="section"
        variant="outlined"
        aria-label="Interrupted pull"
        headline="Finish interrupted pull"
        supporting="A previous snapshot update stopped mid-way. Resume it to apply the saved baseline; newer Figma edits stay safe for review."
        actions={
          <Button loading={busy && activeAction === 'resume-pull'} disabled={busy || !!pullReview || !!unitConflicts.length} onClick={onResumePull}>
            Resume interrupted pull
          </Button>
        }
      />
    )}

    {unitConflicts.map(conflict => (
      <Card
        as="section"
        key={conflict.path}
        variant="outlined"
        aria-label="Review native units"
        headline="Choose how to interpret this value"
        supporting={`${conflict.path} · Currently ${conflict.current} in Figma; previously ${conflict.before} in source units.`}
      >
        <List>
          {[
            { label: `Use ${conflict.current}% (Figma percentage)`, value: conflict.current / conflict.afterScale },
            { label: `Use ${conflict.current} (source ratio)`, value: conflict.current },
            { label: `Restore ${conflict.before} (previous value)`, value: conflict.before },
          ].map(choice => (
            <li key={choice.label}>
              <ListItemButton disabled={busy} onClick={() => onResolveNativeUnit(conflict.path, conflict.current, choice.value)}>
                {choice.label}
              </ListItemButton>
            </li>
          ))}
        </List>
      </Card>
    ))}

    {sourceReviewNeeded && (
      <Card
        as="section"
        variant="outlined"
        aria-label="Review current source"
        headline="Review source updates"
        supporting="The project source moved ahead. Review the updated baseline before syncing local edits."
        actions={<Button loading={busy && activeAction === 'review-source'} disabled={busy || !connected} onClick={onReviewSourceUpdates}>Review source updates</Button>}
      />
    )}



    {serverReview && (
      <ConflictReview
        submitted
        native={reviewNative}
        updated={serverReview.updated}
        drafts={serverReview.drafts}
        onDraftsChange={onServerDraftsChange}
        conflicts={serverReview.conflicts}
        rows={serverReview.current.variables}
        busy={busy}
        applying={busy && activeAction === 'apply-server-choices'}
        cancel={onCancelServerReview}
        apply={onApplyServerChoices}
      />
    )}

    {!!conflicts.length && pullReview && (
      <ConflictReview
        key={pullReview.id}
        drafts={pullDrafts}
        onDraftsChange={onPullDraftsChange}
        conflicts={conflicts}
        rows={pullReview.incoming.variables}
        busy={busy}
        applying={busy && activeAction === 'apply-pull-choices'}
        cancel={onCancelPullReview}
        apply={onApplyPullChoices}
      />
    )}

    {!serverReview && !pullReview && sourceChanges && sourceChanges.files.length > 0 && <section className="plugin-source-change-browser" aria-label="Authored changes"><h2>Source changes</h2>
      <SourceChangesView changes={sourceChanges} selected={currentSelection || undefined} select={selectChange} busy={busy || recovery} readOnly={workspace?.role === 'concept'} edit={onEditSource} revert={onRevertSource} />
    </section>}

    {!serverReview && !pullReview && !!localChanges.length && (
      <Card
        as="section"
        variant="outlined"
        aria-label="Local changes"
        headline={`Figma edits (${localChanges.length})`}
        supporting="Review Figma preview edits in the source editor."
      >
        <List>
          {localChanges.slice(0, 40).map(change => {
            const unit = unitByPath.get(change.path);
            return (
              <li key={change.path}>
                <ListItemButton
                  disabled={busy}
                  supporting={
                    <span className="token-change-summary">
                      <PreviewInline preview={formatResolvedPreview(change.before, unit, local)} />
                      <span aria-hidden="true">{' → '}</span>
                      <PreviewInline preview={formatResolvedPreview(change.after, unit, local)} />
                    </span>
                  }
                  onClick={() => onOpenToken(change.path)}
                  actions={workspace?.role !== 'concept' ? (
                    <Button
                      variant="text"
                      size="xsmall"
                      disabled={busy || recovery || !!unitConflicts.length}
                      onClick={event => {
                        event.stopPropagation();
                        onRevertToken(change.path);
                      }}
                    >
                      Revert
                    </Button>
                  ) : undefined}
                >
                  <span className="code-text token-name">{change.path}</span>
                </ListItemButton>
              </li>
            );
          })}
        </List>
        {localChanges.length > 40 && (
          <p className="copy-small tone-supporting">Showing 40 of {localChanges.length} local changes.</p>
        )}
      </Card>
    )}

    <Card
      as="section"
      variant="outlined"
      headline="Sync status"
      supporting={statusCopy}
      actions={<>
        {workspace && <Button variant="tonal" onClick={onOpenWorkspace}>Open in Foundry</Button>}
        {bundle && (
          <Button
            variant="text"
            disabled={busy || recovery || !!pullReview || !changed || !!nativeIssue || workspace?.role === 'concept'}
            onClick={onDownloadChanges}
          >
            Download changes
          </Button>
        )}
      </>}
    >
      {repoLine && <p className="copy-small tone-supporting">{repoLine}</p>}
    </Card>

    {exported && (
      <Disclosure label={`Last downloaded proposal (${exported.changes.length})`}>
        <div className="plugin-export-actions">
          <span className="copy-small tone-supporting">Saved as token-proposal.json for offline import in Foundry.</span>
          <Button variant="text" size="xsmall" onClick={onDismissExported}>Dismiss</Button>
        </div>
        <pre className="code-text copy-small">{JSON.stringify(exported, null, 2)}</pre>
      </Disclosure>
    )}
  </section>;
}
