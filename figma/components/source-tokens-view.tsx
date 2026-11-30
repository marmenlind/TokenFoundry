import { rebaseSourceForm } from '../source-switch.ts';
import { TokenBrowser } from '../../editor/token-browser.tsx';
import { useMemo, useState } from 'react';
import { Badge, Button, Dialog, IconButton, List, ListItemButton, TextArea } from '@token-catalog/forge-react';
import { sameLocalValue, sameSourceValue } from '../../integrations/figma/contract.ts';
import { importedValue } from '../../integrations/figma/merge.ts';
import type { FigmaBundle } from '../../integrations/figma/contract.ts';
import type { LocalValue } from '../../integrations/figma/merge.ts';
import { ArrowLeft, FileCode, FileText, Link2, MoreHorizontal, Pencil, RefreshCw } from '../../editor/icons.tsx';
import { CommandMenu } from '../../editor/command-bar.tsx';
import type { SourceToken } from '../source-editing.ts';
import { TokenEditForm } from '../../editor/token-edit-form.tsx';
import { displayInput, readInput } from '../../editor/lib/token-input.ts';
import { defaultValue } from '../../editor/lib/value-shape.ts';
import { referenceLabel } from '../../lib/document.ts';
import { errorMessage } from '../../lib/json.ts';
import type { Draft } from '../../editor/lib/draft.ts';
import type { Review, Workspace } from '../../lib/workspace.ts';
import type { SourceForm, SourceOpenRequest } from '../source-forms.ts';
import { nativeSourceCandidate, originalTarget, prepareSourceEdit, prepareSourceText, referencedTarget, scopedSource, sourceToken, sourceTokens, sourceNativeRows, sourceWorkspace } from '../source-editing.ts';
import type { SourceAction, SourceTarget } from '../source-editing.ts';

export function SourceTokensView({ bundle, local, forms, ready, busy, readOnly, saveForms, apply, openRequest }: {
  openRequest?: SourceOpenRequest | undefined;
  bundle: FigmaBundle; local: ReadonlyMap<string, LocalValue>; forms: SourceForm[]; ready: boolean; busy: boolean; readOnly: boolean;
  saveForms: (forms: SourceForm[]) => void; apply: (review: Review, form?: SourceForm) => void;
}) {
  const work = useMemo(() => { try { return { value: sourceWorkspace(bundle, local) }; } catch (error) { return { error: errorMessage(error) }; } }, [bundle, local]);
  const [footer, setFooter] = useState<HTMLDivElement | null>(null);
  const [selection, setSelection] = useState<SourceForm>();
  const [review, setReview] = useState<Review>();
  const [error, setError] = useState('');
  const [rebaseReview, setRebaseReview] = useState<SourceForm>();
  const [lastRequest, setLastRequest] = useState<SourceOpenRequest>();
  function openRequested(request: SourceOpenRequest) {
    if (!work.value) return;
    if (request.form) { setSelection(request.form); return; }
    if (request.target) { select(request.target, 'edit'); return; }
    if (request.file) { const file = work.value.files.find(item => item.path === request.file); if (file) raw(file); return; }
    const row = bundle.variables.find(item => item.path === request.native);
    const entry = sourceTokens(work.value).find(item => row && sourceNativeRows(bundle, item).some(candidate => candidate.path === row.path));
    if (entry && request.native) fromNative(entry, request.native);
  }
  if (work.value && openRequest && openRequest !== lastRequest) { setLastRequest(openRequest); openRequested(openRequest); }
  if (!work.value) return <output>{work.error}</output>;
  const current = work.value;
  const tokens = sourceTokens(current);
  function retain(next: SourceForm) {
    setSelection(next);
    let dirty = true;
    try {
      if (next.action === 'file') dirty = next.draft.value !== next.target.before;
      else {
        const token = sourceToken(current, next.target), original = next.target.parts && !next.target.definition ? next.target.before : token.value;
        dirty = !sameSourceValue(readInput(next.draft.value, next.draft.type, original), original) || next.draft.type !== token.type || next.draft.description !== (token.node.$description ?? '');
      }
    } catch { /* Partial input is retained. */ }
    saveForms([...(dirty ? [next] : []), ...forms.filter(form => form.key !== next.key)]);
  }
  function select(target: SourceTarget, action: SourceAction) {
    try {
      const token = sourceToken(current, target);
      const original = target.parts && !target.definition ? target.before : token.value;
      const value = action === 'replace' ? scopedSource(current, target).graph.resolved.get(target.path) ?? defaultValue(target.type ?? '') : original;
      const draft: Draft = { create: false, path: target.path, name: target.path, type: target.type, original, originalDescription: token.node.$description ?? '',
        description: token.node.$description ?? '', value: displayInput(target.type, value), mode: 'inspector', column: 'value' };
      const key = JSON.stringify([target.id ?? target.file, target.path, target.parts ?? [], action]);
      const existing = forms.filter(form => form.key === key);
      setSelection(existing.length === 1 ? existing[0] : { key, target, action, draft }); setError('');
    } catch (cause) { setError(errorMessage(cause)); }
  }
  function prepare(draft: Draft) {
    if (!selection) return false;
    try {
      const next = selection.action === 'file' ? prepareSourceText(current, selection.target.file, typeof selection.target.before === 'string' ? selection.target.before : '', draft.value)
        : prepareSourceEdit(current, selection.target, draft, selection.action);
      if (next.validationErrors?.length) throw new Error(next.validationErrors.join('\n'));
      retain({ ...selection, draft }); setReview(next); setError(''); return true;
    } catch (cause) { retain({ ...selection, draft }); setError(errorMessage(cause)); return false; }
  }
  function raw(file: Workspace['files'][number]) {
    const target: SourceTarget = { file: file.path, path: '', before: file.text };
    setSelection({ key: JSON.stringify([file.path, 'file']), target, action: 'file', draft: { create: false, mode: 'details', column: 'value', path: '', name: file.path,
      type: undefined, original: file.text, originalDescription: '', description: '', value: file.text } });
    setError('');
  }
  let graph: Workspace['graph'] | undefined;
  if (selection && selection.action !== 'file') { try { graph = scopedSource(current, selection.target).graph; } catch { /* Keep stale input available. */ } }

  let rebased: SourceForm | undefined;
  try { if (selection) rebased = rebaseSourceForm(current, selection); } catch { /* A removed definition stays available as retained input. */ }
  const stale = !!selection && (!rebased || !sameSourceValue(selection.target, rebased.target));

  function restore(entry: SourceToken) {
    try { const token = entry.token;
      const input: Draft = { create: false, path: entry.path, name: entry.path, mode: 'details', column: 'value', type: token.type,
        original: token.value, originalDescription: token.node.$description ?? '', description: token.node.$description ?? '', value: displayInput(token.type, token.value) };
      setReview(prepareSourceEdit(current, entry.target, input, 'restore')); setError('');
    } catch (cause) { setError(errorMessage(cause)); }
  }
  function nativeRows(entry: SourceToken) { return sourceNativeRows(bundle, entry); }
  function fromNative(entry: SourceToken, path: string) {
    try { const native = local.get(path); if (native === undefined) return;
      const candidate = nativeSourceCandidate(bundle, path, native), token = entry.token;
      const action = referenceLabel(token.value) && !referenceLabel(candidate) ? 'replace' : token.inheritedFrom ? 'override' : 'edit';
      const draft: Draft = { create: false, mode: 'inspector', column: 'value', path: entry.path, name: entry.path, type: token.type, original: token.value,
        originalDescription: token.node.$description ?? '', description: token.node.$description ?? '', value: displayInput(token.type, candidate) };
      setSelection({ key: JSON.stringify([entry.target.id ?? token.file, entry.path, entry.target.parts ?? [], action]), target: entry.target, action, draft }); setError('');
    } catch (cause) { setError(errorMessage(cause)); }
  }
  function follow(run: () => void) { try { run(); } catch (cause) { setError(errorMessage(cause)); } }
  function actions(entry: SourceToken) {
    const native = nativeRows(entry);
    return <CommandMenu label={'Actions for ' + entry.path} icon={<MoreHorizontal />} disabled={busy || readOnly} sections={[
      [{ label: entry.token.inheritedFrom ? 'Create override' : 'Edit token', icon: <Pencil />, run: () => select(entry.target, entry.token.inheritedFrom ? 'override' : 'edit') }],
      ...(entry.token.inheritedFrom ? [[{ label: 'Edit original', icon: <FileText />, run: () => follow(() => select(originalTarget(current, entry.target), 'edit')) }]] : []),
      ...(entry.token.overrides && !entry.token.inheritedFrom ? [[{ label: 'Restore inherited value', icon: <RefreshCw />, run: () => restore(entry) }]] : []),
      ...(referenceLabel(entry.token.value) ? [[{ label: 'Change reference', icon: <Link2 />, run: () => select(entry.target, 'reference') },
        { label: 'Edit referenced value', icon: <Pencil />, run: () => follow(() => select(referencedTarget(current, entry.target), 'edit')) },
        { label: 'Replace with value', icon: <FileCode />, run: () => select(entry.target, 'replace') }]] : []),
      ...native.filter(row => local.has(row.path) && !sameLocalValue(local.get(row.path), importedValue(row))).map(row => [{ label: 'Review Figma edit' + (row.target ? ' · ' + row.target.mode.name : ''), icon: <Pencil />, run: () => fromNative(entry, row.path) }]),
    ]} />;
  }
  return <section className={'plugin-source-view ' + (selection ? 'is-editing' : 'is-browsing')}>
    {selection && <>
      <header className="plugin-source-header">
        <IconButton label="Back to tokens" size="small" onClick={() => { setSelection(undefined); setError(''); }}><ArrowLeft /></IconButton>
        <div className="plugin-source-title"><p className="copy-small tone-supporting" title={selection.target.path}>{selection.target.path.split('.').slice(0, -1).join('.')}</p>
          <h2>{selection.target.path.split('.').at(-1) || selection.target.file}</h2>
</div>

      </header>
      <div className="plugin-source-editor plugin-source-scroll">
        {(() => { const entry = tokens.find(item => sameSourceValue(item.target, selection.target)); const rows = entry ? nativeRows(entry) : [];
          return entry && (!rows.length || rows.some(row => row.projection === 'approximate')) ? <p className="copy-small tone-supporting">{rows.length ? rows[0]?.projectionReason : 'Source only. This value has no native Figma variable.'}</p> : null; })()}
        {selection.action === 'override' && <p className="copy-small tone-supporting">Create an override in this source. The original definition stays linked.</p>}
        {selection.action === 'replace' && <p className="copy-small tone-supporting">Replace this reference with an authored value.</p>}
        {stale && <section className="plugin-stack"><p>The source definition changed. Your input is retained.</p>{rebased && <Button variant="outlined" onClick={() => setRebaseReview(rebased)}>Review current definition</Button>}</section>}
        {selection.action === 'file' ? <TextArea label="Source text" rows={16} value={selection.draft.value} disabled={busy || readOnly}
          onChange={event => retain({ ...selection, draft: { ...selection.draft, value: event.target.value } })} />
          : graph && !stale ? <TokenEditForm key={selection.key + JSON.stringify(selection.target.before)} initialDraft={selection.draft} graph={graph} definition inspectorActive compactActions footer={footer} valueOnly={!!selection.target.parts && !selection.target.definition}
            referenceFile={selection.target.file} busy={busy || readOnly || !ready || stale} error={error} onDraftChange={draft => retain({ ...selection, draft })} commit={prepare}
            cancel={() => { saveForms(forms.filter(form => form.key !== selection.key)); const token = sourceToken(current, selection.target);
              setSelection({ ...selection, draft: { ...selection.draft, type: token.type, value: displayInput(token.type, selection.target.parts && !selection.target.definition ? selection.target.before : token.value), description: token.node.$description ?? '' } }); }} />
            : <><p>The source definition changed. Your input is retained.</p><TextArea label="Retained input" value={selection.draft.value} readOnly /></>}
      </div>
      <footer className="plugin-source-footer"><div className="plugin-actions" ref={setFooter}>{stale && <Button variant="text" disabled={busy} onClick={() => { saveForms(forms.filter(form => form.key !== selection.key)); setSelection(undefined); }}>Reset</Button>}{selection.action === 'file' && <Button disabled={busy || readOnly || stale} onClick={() => { prepare(selection.draft); }}><Pencil />Review changes</Button>}</div></footer>
    </>}
    <div className="plugin-source-browser-pane" hidden={!!selection}><TokenBrowser items={tokens.map(entry => {
      const native = nativeRows(entry)[0];
      return { id: entry.key, path: entry.path, search: entry.token.file + ' ' + (entry.context ?? ''),
        leading: referenceLabel(entry.token.value) ? <Link2 /> : <FileText />, actions: !readOnly ? actions(entry) : undefined,
        supporting: <span className="plugin-source-support"><code>{displayInput(entry.token.type, entry.token.value)}</code><span>{entry.token.file.split('/').at(-1)}{entry.context ? ' · ' + entry.context : ''}</span>
          {(!native || native.projection === 'approximate') && <span className="plugin-projection-label">{native ? 'Approximate preview' : 'Source only'}</span>}</span>,
        select: () => select(entry.target, entry.token.inheritedFrom ? 'override' : 'edit') };
    })} disabled={busy} before={<>
      {forms.length > 0 && <section className="plugin-source-retained"><h3>Unfinished edits <Badge variant="labeled" content={forms.length} /></h3><List data-variant="segmented">{forms.map(form => <li key={JSON.stringify(form)}><ListItemButton
        leading={<Pencil />} supporting={form.target.file} onClick={() => { setSelection(form); setError(''); }}>{form.target.path || form.target.file}</ListItemButton></li>)}</List></section>}
      {current.files.filter(file => file.parseIssue).map(file => <List key={file.path}><li><ListItemButton leading={<FileCode />} supporting={file.parseIssue?.message} onClick={() => raw(file)}>{file.path}</ListItemButton></li></List>)}
    </>} /></div>

    {error && !selection && <output className="tone-error">{error}</output>}
    <Dialog open={!!rebaseReview} onOpenChange={open => { if (!open) setRebaseReview(undefined); }} title="Review current definition" actions={<><Button variant="text" onClick={() => setRebaseReview(undefined)}>Cancel</Button><Button onClick={() => { if (rebaseReview) retain(rebaseReview); setRebaseReview(undefined); }}>Continue editing</Button></>}>
      <h3>Previous definition</h3><pre>{JSON.stringify(selection?.target.before, null, 2)}</pre><h3>Current definition</h3><pre>{JSON.stringify(rebaseReview?.target.before, null, 2)}</pre><h3>Retained input</h3><pre>{selection?.draft.value}</pre>
    </Dialog>
    <Dialog open={!!review} onOpenChange={open => { if (!open && !busy) setReview(undefined); }} title="Review source changes" actions={<>
      <Button variant="text" disabled={busy} onClick={() => setReview(undefined)}>Cancel</Button><Button disabled={busy || readOnly} onClick={() => { if (review) { apply(review, selection); setReview(undefined); setSelection(undefined); } }}><Pencil />Apply</Button></>}>
      {review?.impact.map(change => <section key={change.path}><h3>{change.path}</h3><pre>{JSON.stringify(change.before, null, 2)}</pre><pre>{JSON.stringify(change.after, null, 2)}</pre></section>)}
      <pre>{review?.diff}</pre>
    </Dialog>
  </section>;
}
