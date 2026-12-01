import { rebaseSourceForm } from '../source-switch.ts';
import { TokenBrowser } from '../../editor/token-browser.tsx';
import { useEffect, useImperativeHandle, useMemo, useState } from 'react';
import type { Ref } from 'react';
import { Badge, Button, IconButton, List, ListItemButton, TextArea } from '@token-catalog/forge-react';
import { ActionDialog } from '../../editor/components/ui/dialog.tsx';
import { RenderData } from '../../editor/lib/render-data.ts';
import { ReferenceDetails } from '../../editor/reference-details.tsx';
import { sameLocalValue, sameSourceValue } from '../../integrations/figma/contract.ts';
import { importedValue } from '../../integrations/figma/merge.ts';
import type { FigmaBundle } from '../../integrations/figma/contract.ts';
import type { LocalValue } from '../../integrations/figma/merge.ts';
import { ArrowLeft, Check, Copy, FileCode, FileText, Link2, MoreHorizontal, Pencil, RefreshCw } from '../../editor/icons.tsx';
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

export interface SourceTokensHandle {
  open: (request: Omit<SourceOpenRequest, 'id'>) => void;
  resetBrowser: () => void;
  closeReview: () => void;
  clearReview: () => void;
}

export function SourceTokensView({ ref, bundle, local, forms, ready, busy, readOnly, hidden = false, saveForms, apply }: {
  ref?: Ref<SourceTokensHandle>;
  bundle: FigmaBundle; local: ReadonlyMap<string, LocalValue>; forms: SourceForm[]; ready: boolean; busy: boolean; readOnly: boolean; hidden?: boolean;
  saveForms: (forms: SourceForm[]) => void; apply: (review: Review, form?: SourceForm) => void;
}) {
  const work = useMemo(() => { try { return { value: sourceWorkspace(bundle, local) }; } catch (error) { return { error: errorMessage(error) }; } }, [bundle, local]);
  const [footer, setFooter] = useState<HTMLDivElement | null>(null);
  const [selection, setSelection] = useState<SourceForm>();
  const [review, setReview] = useState<Review>();
  const [error, setError] = useState('');
  const [copiedPath, setCopiedPath] = useState('');
  const [rebaseReview, setRebaseReview] = useState<SourceForm>();

  useEffect(() => {
    if (!copiedPath) return undefined;
    const timer = window.setTimeout(() => setCopiedPath(''), 1600);
    return () => window.clearTimeout(timer);
  }, [copiedPath]);

  async function copyFullPath(text: string) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopiedPath(text);
        return;
      }
    } catch { /* Fallback handles restricted plugin iframe clipboards. */ }
    const field = document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.append(field);
    field.select();
    try {
      if (document.execCommand('copy')) setCopiedPath(text);
    } finally {
      field.remove();
    }
  }

  const current = work.value;
  const tokens = useMemo(() => current ? sourceTokens(current) : [], [current]);
  const nativeByKey = useMemo(() => new Map(tokens.map(entry => [entry.key, sourceNativeRows(bundle, entry)])), [bundle, tokens]);

  function retain(next: SourceForm) {
    setSelection(next);
    let dirty = true;
    if (current) {
      try {
        if (next.action === 'file') dirty = next.draft.value !== next.target.before;
        else {
          const token = sourceToken(current, next.target), original = next.target.parts && !next.target.definition ? next.target.before : token.value;
          dirty = !sameSourceValue(readInput(next.draft.value, next.draft.type, original), original) || next.draft.type !== token.type || next.draft.description !== (token.node.$description ?? '');
        }
      } catch { /* Partial input is kept. */ }
    }
    const previousKey = selection?.key;
    saveForms([...(dirty ? [next] : []), ...forms.filter(form => form !== selection && form.key !== next.key && form.key !== previousKey)]);
  }
  function select(target: SourceTarget, action: SourceAction) {
    if (!current) return;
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
    if (!selection || !current) return false;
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
  function fromNative(entry: SourceToken, path: string) {
    try { const native = local.get(path); if (native === undefined) return;
      const candidate = nativeSourceCandidate(bundle, path, native), token = entry.token;
      const action = referenceLabel(token.value) && !referenceLabel(candidate) ? 'replace' : token.inheritedFrom ? 'override' : 'edit';
      const draft: Draft = { create: false, mode: 'inspector', column: 'value', path: entry.path, name: entry.path, type: token.type, original: token.value,
        originalDescription: token.node.$description ?? '', description: token.node.$description ?? '', value: displayInput(token.type, candidate) };
      setSelection({ key: JSON.stringify([entry.target.id ?? token.file, entry.path, entry.target.parts ?? [], action]), target: entry.target, action, draft }); setError('');
    } catch (cause) { setError(errorMessage(cause)); }
  }

  let graph: Workspace['graph'] | undefined;
  if (current && selection && selection.action !== 'file') { try { graph = scopedSource(current, selection.target).graph; } catch { /* Keep stale draft available. */ } }
  const graphData = useMemo(() => graph ? new RenderData(graph) : undefined, [graph]);

  useImperativeHandle(ref, () => ({
    open(request) {
      if (!current) return;
      if (request.form) { setSelection(request.form); setError(''); return; }
      if (request.target) { select(request.target, 'edit'); return; }
      if (request.file) { const file = current.files.find(item => item.path === request.file); if (file) raw(file); return; }
      const row = bundle.variables.find(item => item.path === request.native);
      const entry = tokens.find(item => row && (nativeByKey.get(item.key) ?? []).some(candidate => candidate.path === row.path));
      if (entry && request.native) fromNative(entry, request.native);
    },
    resetBrowser() { setSelection(undefined); setReview(undefined); setError(''); },
    closeReview() { setReview(undefined); },
    clearReview() { setReview(undefined); setSelection(undefined); setError(''); },
  }));

  if (!current) return <section className="plugin-source-editor" hidden={hidden}><output className="tone-error" role="alert">{work.error}</output></section>;

  let rebased: SourceForm | undefined;
  try { if (selection) rebased = rebaseSourceForm(current, selection); } catch { /* A removed definition stays available as a draft. */ }
  const stale = !!selection && (!rebased || !sameSourceValue(selection.target, rebased.target));

  function jumpToToken(path: string) {
    const candidates = tokens.filter(entry => entry.path === path);
    const entry = candidates.find(item => item.target.file === selection?.target.file) ?? candidates[0];
    if (entry) select(entry.target, entry.token.inheritedFrom ? 'override' : 'edit');
  }

  function restore(entry: SourceToken) {
    if (!current) return;
    try { const token = entry.token;
      const input: Draft = { create: false, path: entry.path, name: entry.path, mode: 'details', column: 'value', type: token.type,
        original: token.value, originalDescription: token.node.$description ?? '', description: token.node.$description ?? '', value: displayInput(token.type, token.value) };
      setReview(prepareSourceEdit(current, entry.target, input, 'restore')); setError('');
    } catch (cause) { setError(errorMessage(cause)); }
  }
  function nativeRows(entry: SourceToken) { return nativeByKey.get(entry.key) ?? []; }
  function follow(run: () => void) { try { run(); } catch (cause) { setError(errorMessage(cause)); } }
  function actions(entry: SourceToken) {
    if (!current) return undefined;
    const native = nativeRows(entry);
    return <CommandMenu label={'Actions for ' + entry.path} icon={<MoreHorizontal />} disabled={busy || readOnly} sections={[
      [{ label: entry.token.inheritedFrom ? 'Create override' : 'Edit token', icon: <Pencil />, run: () => select(entry.target, entry.token.inheritedFrom ? 'override' : 'edit') }],
      ...(entry.token.inheritedFrom ? [[{ label: 'Edit original', icon: <FileText />, run: () => follow(() => select(originalTarget(current, entry.target), 'edit')) }]] : []),
      ...(entry.token.overrides && !entry.token.inheritedFrom ? [[{ label: 'Restore inherited value', icon: <RefreshCw />, run: () => restore(entry) }]] : []),
      ...(referenceLabel(entry.token.value) ? [[{ label: 'Link token', icon: <Link2 />, run: () => select(entry.target, 'reference') },
        { label: 'Edit referenced value', icon: <Pencil />, run: () => follow(() => select(referencedTarget(current, entry.target), 'edit')) },
        { label: 'Enter value', icon: <FileCode />, run: () => select(entry.target, 'replace') }]] : []),
      ...native.filter(row => local.has(row.path) && !sameLocalValue(local.get(row.path), importedValue(row))).map(row => [{ label: 'Review Figma edit' + (row.target ? ' · ' + row.target.mode.name : ''), icon: <Pencil />, run: () => fromNative(entry, row.path) }]),
    ]} />;
  }
  const selectedEntry = selection ? tokens.find(item => sameSourceValue(item.target, selection.target)) : undefined;
  const selectedNative = selectedEntry ? nativeRows(selectedEntry) : [];
  const fullPath = selection?.target.path || selection?.target.file || '';
  const parentGroup = selection ? selection.target.path.split('.').slice(0, -1).join('.') : '';

  return <section className={'plugin-source-view ' + (selection ? 'is-editing' : 'is-browsing')} hidden={hidden}>
    {selection && <>
      <header className="plugin-source-header">
        <IconButton label="Back to tokens" size="small" onClick={() => { setSelection(undefined); setError(''); }}><ArrowLeft /></IconButton>
        <div className="plugin-source-title">{parentGroup && <p className="copy-small tone-supporting" title={selection.target.path}>{parentGroup}</p>}
          <h2>{selection.target.path.split('.').at(-1) || selection.target.file}</h2>
        </div>
        {fullPath && <IconButton size="small" label={copiedPath === fullPath ? 'Copied path' : 'Copy token path'} title={'Copy ' + fullPath}
          onClick={() => { void copyFullPath(fullPath); }}>
          {copiedPath === fullPath ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        </IconButton>}
      </header>
      <div className="plugin-source-editor plugin-source-scroll">
        {selectedEntry && (!selectedNative.length || selectedNative.some(row => row.projection === 'approximate')) && <p className="copy-small tone-supporting">{selectedNative.length ? selectedNative[0]?.projectionReason : 'Source only. This token has no Figma variable.'}</p>}
        {selection.action === 'override' && <p className="copy-small tone-supporting">Create an override in this source. The original definition stays linked.</p>}
        {selection.action === 'replace' && <p className="copy-small tone-supporting">Replace this reference with an authored value.</p>}
        {stale && <section className="plugin-stack"><p className="copy-small">This token changed. Your draft was kept.</p>{rebased && <Button variant="outlined" className="justify-self-start" onClick={() => setRebaseReview(rebased)}>Review current definition</Button>}</section>}
        {selection.action === 'file' ? <TextArea label="Source text" rows={16} value={selection.draft.value} disabled={busy || readOnly}
          onChange={event => retain({ ...selection, draft: { ...selection.draft, value: event.target.value } })} />
          : graph && !stale ? <>
            <TokenEditForm key={selection.key + JSON.stringify(selection.target.before)} initialDraft={selection.draft} graph={graph} definition inspectorActive compactActions footer={footer} valueOnly={!!selection.target.parts && !selection.target.definition}
              referenceFile={selection.target.file} busy={busy || readOnly || !ready || stale} error={error} onDraftChange={draft => retain({ ...selection, draft })} commit={prepare}
              cancel={() => {
                saveForms(forms.filter(form => form.key !== selection.key));
                try {
                  const token = sourceToken(current, selection.target);
                  setSelection({ ...selection, draft: { ...selection.draft, type: token.type, value: displayInput(token.type, selection.target.parts && !selection.target.definition ? selection.target.before : token.value), description: token.node.$description ?? '' } });
                } catch {
                  setSelection(undefined);
                }
              }} />
            {graphData && selection.target.path && <ReferenceDetails path={selection.target.path} data={graphData} disabled={busy} jump={jumpToToken} />}
          </>
            : <TextArea label="Your draft" value={selection.draft.value} readOnly />}
      </div>
      <footer className="plugin-source-footer" data-snackbar-avoid=""><div className="plugin-actions" ref={setFooter}>{stale && <Button variant="text" disabled={busy} onClick={() => { saveForms(forms.filter(form => form.key !== selection.key)); setSelection(undefined); }}>Reset</Button>}{selection.action === 'file' && <Button disabled={busy || readOnly || stale} onClick={() => { prepare(selection.draft); }}><Pencil />Review changes</Button>}</div></footer>
    </>}
    <div className="plugin-source-browser-pane" hidden={!!selection}><TokenBrowser items={tokens.map(entry => {
      const native = nativeRows(entry)[0];
      return { id: entry.key, path: entry.path, search: entry.token.file + ' ' + (entry.context ?? ''),
        leading: referenceLabel(entry.token.value) ? <Link2 /> : <FileText />, actions: !readOnly ? actions(entry) : undefined,
        supporting: <span className="plugin-source-support"><code>{displayInput(entry.token.type, entry.token.value)}</code><span>{entry.token.file.split('/').at(-1)}{entry.context ? ' · ' + entry.context : ''}</span>
          {(!native || native.projection === 'approximate') && <span className="plugin-projection-label">{native ? 'Approximate preview' : 'Source only'}</span>}</span>,
        select: () => select(entry.target, entry.token.inheritedFrom ? 'override' : 'edit') };
    })} disabled={busy} before={<>
      {error && !selection && <output className="copy-small tone-error" role="alert">{error}</output>}
      {forms.length > 0 && <section className="plugin-source-retained"><h3>Unfinished edits <Badge variant="labeled" content={forms.length} /></h3><List data-variant="segmented">{forms.map(form => <li key={JSON.stringify(form)}><ListItemButton
        leading={<Pencil />} supporting={form.target.file} onClick={() => { setSelection(form); setError(''); }}>{form.target.path || form.target.file}</ListItemButton></li>)}</List></section>}
      {current.files.filter(file => file.parseIssue).map(file => <List key={file.path} data-variant="segmented"><li><ListItemButton leading={<FileCode />} supporting={file.parseIssue?.message} onClick={() => raw(file)}>{file.path}</ListItemButton></li></List>)}
    </>} /></div>

    <ActionDialog open={!!rebaseReview} onOpenChange={open => { if (!open) setRebaseReview(undefined); }} title="Review current definition" actions={<><Button variant="text" onClick={() => setRebaseReview(undefined)}>Cancel</Button><Button onClick={() => { if (rebaseReview) retain(rebaseReview); setRebaseReview(undefined); }}>Continue editing</Button></>}>
      <div className="plugin-stack">
        <div className="plugin-stack"><h3 className="copy-small copy-emphasis">Previous definition</h3><pre className="code-text copy-small">{JSON.stringify(selection?.target.before, null, 2)}</pre></div>
        <div className="plugin-stack"><h3 className="copy-small copy-emphasis">Current definition</h3><pre className="code-text copy-small">{JSON.stringify(rebaseReview?.target.before, null, 2)}</pre></div>
        <div className="plugin-stack"><h3 className="copy-small copy-emphasis">Your draft</h3><pre className="code-text copy-small">{selection?.draft.value}</pre></div>
      </div>
    </ActionDialog>
    <ActionDialog open={!!review} busy={busy} onOpenChange={open => { if (!open && !busy) setReview(undefined); }} title="Review source changes" actions={<>
      <Button variant="text" disabled={busy} onClick={() => setReview(undefined)}>Cancel</Button><Button loading={busy} disabled={busy || readOnly} onClick={() => { if (review) apply(review, selection); }}><Pencil />Apply</Button></>}>
      <div className="plugin-stack">
        {review?.impact.map(change => <section key={change.path} className="plugin-stack">
          <h3 className="copy-small copy-emphasis">{change.path}</h3>
          <dl className="plugin-change-values">
            <div><dt>Before</dt><dd><pre className="code-text copy-small">{JSON.stringify(change.before, null, 2) ?? 'Not set'}</pre></dd></div>
            <div><dt>After</dt><dd><pre className="code-text copy-small">{JSON.stringify(change.after, null, 2) ?? 'Removed'}</pre></dd></div>
          </dl>
        </section>)}
        {review?.diff && <div className="plugin-stack"><h3 className="copy-small copy-emphasis">File diff</h3><pre className="code-text copy-small">{review.diff}</pre></div>}
      </div>
    </ActionDialog>
  </section>;
}
