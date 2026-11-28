import { Button, Card, Disclosure, List, ListItemButton } from '@token-catalog/forge-react';
import { ConflictReview } from '../../integrations/figma/conflict-review.tsx';
import { type FigmaBundle, type TokenProposal } from '../../integrations/figma/contract.ts';
import type { LocalValue, PullChoice, PullConflict } from '../../integrations/figma/merge.ts';
import type { ConflictDraft } from '../../integrations/figma/recovery.ts';
import type { TokenForm } from '../forms.ts';
import type { NativeUnitConflict } from '../native-values.ts';
import { displayValue, formatColorSummary, formatResolvedPreview, parseColor, type PluginWorkspace, type PullReviewState, type ResolvedPreview, type ServerConflictReview, type SourceConnectionPrompt } from '../ui-types.ts';

type LocalChangeItem = TokenProposal['changes'][number];

function PreviewInline({ preview }: { preview: ResolvedPreview }) {
  return (
    <span className="token-value-inline">
      {preview.colorHex && <span className="token-swatch" style={{ backgroundColor: preview.colorHex }} aria-hidden="true" />}
      <span className="token-value">{preview.aliasTarget ? `→ ${preview.text}` : preview.text}</span>
    </span>
  );
}

function draftTargetPreview(form: TokenForm, local: ReadonlyMap<string, unknown>): ResolvedPreview {
  if (form.kind === 'alias') {
    return form.text
      ? formatResolvedPreview({ alias: form.text }, form.row.unit, local)
      : { text: 'Choose a reference' };
  }
  if (form.row.type === 'COLOR') {
    try {
      const parsed = parseColor(form.text);
      return { text: formatColorSummary(parsed), colorHex: form.text };
    } catch {
      return { text: form.text || 'Incomplete color' };
    }
  }
  if (form.row.type === 'FLOAT' || form.row.type === 'TIMING') {
    const trimmed = form.text.trim();
    const numeric = Number(trimmed);
    const suffix = form.row.unit && trimmed && Number.isFinite(numeric) ? ` ${form.row.unit}` : '';
    return { text: (trimmed || 'Empty') + suffix };
  }
  return { text: form.text || displayValue(form.before) };
}

export function ChangesView({
  bundle, workspace, connected, busy, activeAction, offline, recovery, nativeIssue, changed, localChanges,
  sourceReviewNeeded, sourceConnection, serverReview, pullReview, conflicts, pullDrafts,
  reviewNative, unitConflicts, forms, formPaths, local, exported,
  onOpenWorkspace, onDownloadChanges, onDismissExported, onResumePull,
  onResolveNativeUnit, onConfirmSourceConnection, onCancelSourceConnection, onReviewSourceUpdates,
  onServerDraftsChange, onApplyServerChoices, onCancelServerReview, onResumeEarlierInput,
  onPullDraftsChange, onApplyPullChoices, onCancelPullReview, onReviewUnfinishedEdits,
  onResumeForm, onDiscardForm, onOpenToken, onRevertToken,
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
  forms: readonly TokenForm[];
  formPaths: readonly string[];
  local: ReadonlyMap<string, unknown>;
  exported?: TokenProposal | undefined;
  onOpenWorkspace: () => void;
  onDownloadChanges: () => void;
  onDismissExported: () => void;
  onResumePull: () => void;
  onResolveNativeUnit: (path: string, expectedNative: number, value: number) => void;
  onConfirmSourceConnection: () => void;
  onCancelSourceConnection: () => void;
  onReviewSourceUpdates: () => void;
  onServerDraftsChange: (drafts: ConflictDraft[]) => void;
  onApplyServerChoices: (choices: PullChoice[]) => void;
  onCancelServerReview: () => void;
  onResumeEarlierInput: (draft: ConflictDraft) => (() => void) | undefined;
  onPullDraftsChange: (drafts: ConflictDraft[]) => void;
  onApplyPullChoices: (choices: PullChoice[]) => void;
  onCancelPullReview: () => void;
  onReviewUnfinishedEdits: () => void;
  onResumeForm: (form: TokenForm) => void;
  onDiscardForm: (path: string) => void;
  onOpenToken: (path: string) => void;
  onRevertToken: (path: string) => void;
}) {
  const uniqueDrafts: TokenForm[] = [];
  const seenDrafts = new Set<string>();
  for (const form of forms) {
    if (seenDrafts.has(form.row.path)) continue;
    seenDrafts.add(form.row.path);
    uniqueDrafts.push(form);
  }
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
                ? 'Local Figma snapshot. Connect a workspace to save and share edits.'
                : changed
                  ? `${changed} local ${changed === 1 ? 'change' : 'changes'} waiting to sync.`
                  : formPaths.length > 0
                    ? 'All local changes are saved to the workspace. Unfinished drafts stay in this plugin until applied.'
                    : 'All local changes are saved to the workspace.';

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
        supporting="The workspace source moved ahead. Review the updated baseline before syncing local edits."
        actions={<Button loading={busy && activeAction === 'review-source'} disabled={busy || !connected} onClick={onReviewSourceUpdates}>Review source updates</Button>}
      />
    )}

    {sourceConnection && (
      <Card
        as="section"
        variant="outlined"
        aria-label="Review source connection"
        headline="Switch source for this file?"
        supporting={`Current snapshot: ${bundle?.name ?? 'Local'} (${bundle?.variables.length ?? 0} tokens). New workspace: ${sourceConnection.name} (${sourceConnection.count} tokens).`}
        actions={<>
          <Button loading={busy && activeAction === 'confirm-source'} disabled={busy} onClick={onConfirmSourceConnection}>Connect this source</Button>
          <Button variant="text" onClick={onCancelSourceConnection}>Keep current source</Button>
        </>}
      />
    )}

    {serverReview && (
      <ConflictReview
        submitted
        native={reviewNative}
        resumeInput={onResumeEarlierInput}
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

    {!serverReview && !pullReview && !!formPaths.length && (
      <Card
        as="section"
        variant="outlined"
        aria-label="Unfinished token edits"
        headline={`Unfinished token edits (${uniqueDrafts.length || formPaths.length})`}
        supporting="Saved locally in this plugin. Apply each draft in Figma before it appears in Foundry."
        actions={<Button variant="outlined" disabled={busy} onClick={onReviewUnfinishedEdits}>Review unfinished edits</Button>}
      >
        {!!uniqueDrafts.length && (
          <List>
            {uniqueDrafts.map(form => (
              <li key={form.row.path}>
                <ListItemButton
                  disabled={busy}
                  supporting={
                    <span className="token-change-summary">
                      <PreviewInline preview={formatResolvedPreview(form.before, form.row.unit, local)} />
                      <span aria-hidden="true">{' → '}</span>
                      <PreviewInline preview={draftTargetPreview(form, local)} />
                    </span>
                  }
                  onClick={() => onResumeForm(form)}
                  actions={
                    <Button
                      variant="text"
                      size="xsmall"
                      disabled={busy}
                      onClick={event => {
                        event.stopPropagation();
                        onDiscardForm(form.row.path);
                      }}
                    >
                      Discard
                    </Button>
                  }
                >
                  <span className="code-text token-name">{form.row.path}</span>
                </ListItemButton>
              </li>
            ))}
          </List>
        )}
      </Card>
    )}

    {!serverReview && !pullReview && !!localChanges.length && (
      <Card
        as="section"
        variant="outlined"
        aria-label="Local changes"
        headline={`Local changes (${localChanges.length})`}
        supporting={connected && workspace ? 'Applied in Figma and queued to sync with Foundry.' : 'Modified locally against the current snapshot.'}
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
        {workspace && <Button variant="tonal" onClick={onOpenWorkspace}>Open workspace in Foundry</Button>}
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
