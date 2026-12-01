import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Select, SelectOption } from '@token-catalog/forge-react';
import { ActionDialog } from './components/ui/dialog.tsx';
import { reconcileProjectCopies } from './lib/project-copies.ts';
import type { CopyChoices, CopyField } from './lib/project-copies.ts';
import type { RecoveryRecord } from './lib/recovery.ts';
import { replaceRecoveryCopies } from './lib/recovery.ts';
import { savedDestinations } from './lib/saved-destinations.ts';
import { RepositoryConflictReview } from './repository-conflicts.tsx';
import { SourceRenamesDialog } from './source-renames-dialog.tsx';
import type { RepositoryChoiceDraft } from '../lib/repository-merge.ts';
import { errorMessage } from '../lib/json.ts';
import { openWorkspace } from '../lib/workspace.ts';
import { isResolverFile } from '../lib/resolver.ts';

const labels: Record<CopyField, string> = { editor: 'Unfinished drafts', github: 'GitHub destination', folderLocation: 'Folder destination', repositoryReview: 'Unfinished repository review' };
function fieldPreview(copy: RecoveryRecord | undefined, field: CopyField) {
  if (field === 'folderLocation') return copy?.folderLocation && [copy.folderLocation.name,
    copy.folderLocation.write ? 'Interrupted folder save' : copy.folderLocation.choices?.length || copy.folderLocation.renames?.length ? 'Folder changes awaiting review' : 'Folder connection'].join('\n');
  if (field === 'github') return copy?.github && [copy.github.repository, copy.github.root || 'Repository root', copy.github.pullRequest].filter(Boolean).join('\n');
  const editor = copy?.editor;
  const draft = editor?.draft ?? editor?.variant?.draft ?? editor?.stagedFigmaDraft;
  const value = field === 'repositoryReview' ? copy?.repositoryReview?.choices : editor?.source ? editor.source.location.file + '\n' + editor.source.text : draft ? { token: draft.path, name: draft.name, type: draft.type, value: draft.value, description: draft.description } : editor?.bulk?.form ?? editor?.figmaReviews ?? editor?.workspaceReview;
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

export function ProjectCopiesReview({ copies, complete, cancel, refresh }: { copies: RecoveryRecord[]; complete: (record: RecoveryRecord) => void; cancel: () => void; refresh: () => Promise<void> }) {
  const [choices, setChoices] = useState<CopyChoices>({});
  const [folders, setFolders] = useState<Map<string, string>>();
  const [fieldsDone, setFieldsDone] = useState(false);
  const [drafts, setDrafts] = useState<RepositoryChoiceDraft[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const committing = useRef(false);
  useEffect(() => {
    let active = true;
    void (async () => {
      const destinations = await Promise.all(copies.filter(record => record.folderLocation).map(async copy => Object.assign({ copy }, await savedDestinations(copy.id))));
      const identities = await Promise.all(destinations.map(async (destination, index) => {
        const matches = await Promise.all(destinations.slice(0, index).map(async other => ({ id: other.copy.id, same: !!destination.folder && !!other.folder && await destination.folder.isSameEntry(other.folder) })));
        return [destination.copy.id, matches.find(match => match.same)?.id ?? destination.copy.id] as const;
      }));
      if (active) setFolders(new Map(identities.filter(([id]) => destinations.some(destination => destination.copy.id === id && destination.folder))));
    })().catch((failure: unknown) => { if (active) setError(errorMessage(failure)); });
    return () => { active = false; };
  }, [copies]);
  const result = useMemo(() => {
    try { return { plan: reconcileProjectCopies(copies, choices, folders) }; }
    catch (failure) { return { error: errorMessage(failure) }; }
  }, [copies, choices, folders]);
  const plan = result.plan;
  const needsFields = !!plan?.fields.length && !fieldsDone;
  useEffect(() => {
    if (!folders || !plan || needsFields || plan.conflict || plan.moves || committing.current || error) return;
    committing.current = true; setBusy(true);
    void Promise.resolve().then(async () => {
      const editor = plan.record.editor;
      const missing = editor?.source && !plan.record.files.some(file => file.path === editor.source?.location.file);
      if (missing) throw new Error('The unfinished source draft edits a removed file. Open that browser copy to finish or cancel it first.');
      if (editor?.bulk) {
        const workspace = openWorkspace(plan.record.name, plan.record.files);
        if (!workspace.files.some(isResolverFile) && editor.bulk.paths.some(path => !workspace.graph.tokens.has(path))) throw new Error('The unfinished bulk edit includes removed tokens. Open that browser copy to finish or cancel it first.');
      }
      const record = await replaceRecoveryCopies(copies, plan.record);
      if (record) complete(record);
      else committing.current = false;
      return undefined;
    })
      .catch((failure: unknown) => { committing.current = false; setError(errorMessage(failure)); })
      .finally(() => setBusy(false));
  }, [complete, copies, folders, plan, needsFields, error]);
  if (plan && folders && !needsFields && !error && plan.moves) return <SourceRenamesDialog key={plan.moves.copy.id} questions={plan.moves.questions} choices={choices.renames?.[plan.moves.copy.id] ?? []}
    busy={busy} close={cancel} change={() => {}} apply={renames => {
      const id = plan.moves?.copy.id; if (id) setChoices(value => ({ ...value, renames: { ...value.renames, [id]: renames } }));
    }} />;
  if (plan && folders && !needsFields && !error && plan.conflict) return <RepositoryConflictReview key={plan.conflict.copy.id} title="Combine browser copies" draftLabel="Other browser copy" remoteLabel="Combined project"
    description="Independent edits combine automatically. Choose which values to keep where the browser copies differ."
    applyLabel="Combine copies" conflicts={plan.conflict.conflicts} drafts={drafts} busy={busy} error="" close={cancel}
    discardDraft={draft => setDrafts(value => value.filter(item => item.id !== draft.id))}
    saveDraft={draft => setDrafts(value => [...value.filter(item => item.id !== draft.id), draft])}
    apply={sources => { const id = plan.conflict?.copy.id; if (id) { setChoices(value => ({ ...value, sources: { ...value.sources, [id]: sources } })); setDrafts([]); } }} />;
  return <ActionDialog open title="Combine browser copies" busy={busy} onOpenChange={open => { if (!open && !busy) cancel(); }}>
    <div className="grid gap-space200">
      {needsFields && <p className="copy-body">Choose the unfinished work and destinations to keep. Other versions are removed when the copies are combined.</p>}
      {needsFields && plan?.fields.map(({ field, copies: alternatives }) => <section key={field} className="grid gap-space100">
        <Select label={labels[field]} value={choices.fields?.[field] ?? ''} onChange={event => setChoices(value => ({ ...value, fields: { ...value.fields, [field]: event.target.value } }))}>
          <SelectOption value="" disabled>Choose a browser copy</SelectOption>
          {alternatives.map(copy => <SelectOption key={copy.id} value={copy.id}>{new Date(copy.updated).toLocaleString()}{field === 'folderLocation' ? ' · ' + copy.folderLocation?.name : field === 'github' ? ' · ' + copy.github?.repository : ''}</SelectOption>)}
        </Select>
        {choices.fields?.[field] && <pre className="copy-small scroll-list-xl overflow-auto whitespace-pre-wrap wrap-anywhere">{fieldPreview(alternatives.find(copy => copy.id === choices.fields?.[field]), field)}</pre>}
      </section>)}
      {(error || result.error) && <p className="copy-body tone-error" role="alert">{error || result.error}</p>}
      {!needsFields && !error && !result.error && <p className="copy-body">Combining browser copies…</p>}
      <div className="flex justify-end gap-space100"><Button variant="text" disabled={busy} onClick={cancel}>Cancel</Button>
        {(error || result.error) && <Button disabled={busy} onClick={() => { committing.current = false; setError(''); void refresh().catch((failure: unknown) => setError(errorMessage(failure))); }}>Refresh review</Button>}
        {needsFields && <Button disabled={!folders || plan?.fields.some(item => !choices.fields?.[item.field])} onClick={() => setFieldsDone(true)}>Continue</Button>}
      </div>
    </div>
  </ActionDialog>;
}
