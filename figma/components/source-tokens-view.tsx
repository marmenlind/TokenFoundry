import { useMemo, useState } from 'react';
import { Button, Dialog, Disclosure, List, ListItemButton, TextArea, TextField } from '@token-catalog/forge-react';
import { figmaBundle } from '../../integrations/figma/projection.ts';
import { sameSourceValue, sameLocalValue } from '../../integrations/figma/contract.ts';
import { importedValue } from '../../integrations/figma/merge.ts';
import type { FigmaBundle } from '../../integrations/figma/contract.ts';
import type { LocalValue } from '../../integrations/figma/merge.ts';
import { TokenEditForm } from '../../editor/token-edit-form.tsx';
import { displayInput } from '../../editor/lib/token-input.ts';
import { defaultValue } from '../../editor/lib/value-shape.ts';
import { referenceLabel } from '../../lib/document.ts';
import { errorMessage } from '../../lib/json.ts';
import type { Draft } from '../../editor/lib/draft.ts';
import type { Review, Workspace } from '../../lib/workspace.ts';
import type { SourceForm } from '../source-forms.ts';
import { nativeSourceCandidate, originalTarget, prepareSourceEdit, prepareSourceText, referencedTarget, scopedSource, sourceToken, sourceTokens, sourceWorkspace } from '../source-editing.ts';
import type { SourceAction, SourceTarget } from '../source-editing.ts';

export function SourceTokensView({ bundle, local, forms, ready, busy, readOnly, saveForms, apply, configure }: {
  bundle: FigmaBundle; local: ReadonlyMap<string, LocalValue>; forms: SourceForm[]; ready: boolean; busy: boolean; readOnly: boolean;
  configure: (options: FigmaBundle['nativeOptions']) => void;
  saveForms: (forms: SourceForm[]) => void; apply: (review: Review, form?: SourceForm) => void;
}) {
  const work = useMemo(() => { try { return { value: sourceWorkspace(bundle, local) }; } catch (error) { return { error: errorMessage(error) }; } }, [bundle, local]);
  const [mappingReview, setMappingReview] = useState<FigmaBundle>();
  const [mappingPage, setMappingPage] = useState(0);
  const [rootSize, setRootSize] = useState(bundle.nativeOptions?.rootFontSize?.toString() ?? '');
  const [query, setQuery] = useState(''), [page, setPage] = useState(0);
  const [selection, setSelection] = useState<SourceForm>();
  const [review, setReview] = useState<Review>();
  const [error, setError] = useState('');
  if (!work.value) return <output>{work.error}</output>;
  const current = work.value;
  const tokens = sourceTokens(current).filter(entry => !query || (entry.path + ' ' + entry.token.file).toLowerCase().includes(query.toLowerCase()));
  const last = Math.max(0, Math.ceil(tokens.length / 30) - 1), activePage = Math.min(page, last);
  function retain(next: SourceForm) { setSelection(next); saveForms([next, ...forms.filter(form => form.key !== next.key)]); }
  function select(target: SourceTarget, action: SourceAction) {
    try {
      const token = sourceToken(current, target);
      const original = target.parts ? target.before : token.value;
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
  return <section className="plugin-section plugin-source-editor">
    {selection ? <>
      <Button variant="text" disabled={busy} onClick={() => { setSelection(undefined); setError(''); }}>Back</Button>
      <h2>{selection.target.path || selection.target.file}</h2><p className="copy-small">{selection.target.file}</p>
      {selection.action === 'file' ? <><TextArea label="Source text" rows={16} value={selection.draft.value} disabled={busy || readOnly}
        onChange={event => retain({ ...selection, draft: { ...selection.draft, value: event.target.value } })} />
        <Button disabled={busy || readOnly} onClick={() => { prepare(selection.draft); }}>Review changes</Button></>
        : graph ? <TokenEditForm key={selection.key} initialDraft={selection.draft} graph={graph} definition inspectorActive valueOnly={!!selection.target.parts}
          referenceFile={selection.target.file} busy={busy || readOnly || !ready} error={error}
          onDraftChange={draft => retain({ ...selection, draft })} commit={prepare} cancel={() => {
            saveForms(forms.filter(form => form.key !== selection.key)); setSelection(undefined);
          }} /> : <><p>The source definition changed. Your input is retained.</p><TextArea label="Retained input" value={selection.draft.value} readOnly /></>}
      <Button variant="text" disabled={busy || !ready} onClick={() => { saveForms(forms.filter(form => form.key !== selection.key)); setSelection(undefined); }}>Discard form</Button>
    </> : <>
      <TextField label="Find token" value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} />
      {forms.length > 0 && <section><h3>Unfinished edits</h3><List data-layout="segmented">{forms.map(form => <ListItemButton key={JSON.stringify(form)}
        onClick={() => { setSelection(form); setError(''); }}><span>{form.target.path || form.target.file}</span><span className="copy-small">{form.target.file}</span></ListItemButton>)}</List></section>}
      {current.files.filter(file => file.parseIssue).map(file => <p key={file.path}>{file.parseIssue?.message} <Button variant="text" onClick={() => raw(file)}>Edit {file.path}</Button></p>)}
      <List data-layout="segmented">{tokens.slice(activePage * 30, activePage * 30 + 30).map(entry => <li key={entry.key} className="plugin-source-row">
        <ListItemButton disabled={busy} onClick={() => select(entry.target, entry.token.inheritedFrom ? 'override' : 'edit')}>
          <span>{entry.path}</span><span className="copy-small">{entry.token.file} · {entry.token.type ?? 'Unknown type'}</span>
          <span className="copy-small">{displayInput(entry.token.type, entry.token.value)}</span>
          <span className="copy-small tone-supporting">{bundle.variables.find(row => row.path === entry.path)?.projection === 'approximate' ? 'Approximate Figma preview' : bundle.variables.some(row => row.path === entry.path) ? 'Exact Figma mapping' : 'Source only'}</span>
        </ListItemButton>
        {!readOnly && <div className="plugin-actions">
          {bundle.variables.some(row => row.path === entry.path && local.has(row.path) && !sameLocalValue(local.get(row.path), importedValue(row))) && <Button size="xsmall" variant="text" disabled={busy} onClick={() => {
            try { const value = local.get(entry.path); if (value === undefined) return; const candidate = nativeSourceCandidate(bundle, entry.path, value);
              const token = entry.token, action = referenceLabel(token.value) && !referenceLabel(candidate) ? 'replace' : token.inheritedFrom ? 'override' : 'edit';
              const draft: Draft = { create: false, mode: 'inspector', column: 'value', path: entry.path, name: entry.path, type: token.type, original: token.value,
                originalDescription: token.node.$description ?? '', description: token.node.$description ?? '', value: displayInput(token.type, candidate) };
              setSelection({ key: JSON.stringify([entry.target.id ?? token.file, entry.path, 'native']), target: entry.target, action, draft }); setError('');
            } catch (cause) { setError(errorMessage(cause)); }
          }}>{referenceLabel(entry.token.value) ? 'Review Figma reference change' : 'Review Figma edit'}</Button>}

          {entry.token.inheritedFrom && <><Button size="xsmall" variant="text" disabled={busy} onClick={() => select(entry.target, 'override')}>Create override</Button>
            <Button size="xsmall" variant="text" disabled={busy} onClick={() => { try { select(originalTarget(current, entry.target), 'edit'); } catch (cause) { setError(errorMessage(cause)); } }}>Edit original</Button></>}
          {entry.token.overrides && !entry.token.inheritedFrom && <Button size="xsmall" variant="text" disabled={busy} onClick={() => {
            try { const token = entry.token; const input: Draft = { create: false, path: entry.path, name: entry.path, mode: 'details', column: 'value', type: token.type,
              original: token.value, originalDescription: token.node.$description ?? '', description: token.node.$description ?? '', value: displayInput(token.type, token.value) };
              setReview(prepareSourceEdit(current, entry.target, input, 'restore')); setError(''); } catch (cause) { setError(errorMessage(cause)); }
          }}>Restore inherited value</Button>}
          {referenceLabel(entry.token.value) && <><Button size="xsmall" variant="text" disabled={busy} onClick={() => select(entry.target, 'reference')}>Change reference</Button>
            <Button size="xsmall" variant="text" disabled={busy} onClick={() => { try { select(referencedTarget(current, entry.target), 'edit'); } catch (cause) { setError(errorMessage(cause)); } }}>Edit referenced value</Button>
            <Button size="xsmall" variant="text" disabled={busy} onClick={() => select(entry.target, 'replace')}>Replace with value</Button></>}
        </div>}
      </li>)}</List>
      <div className="plugin-actions"><Button variant="text" size="xsmall" disabled={activePage === 0} onClick={() => setPage(activePage - 1)}>Previous</Button>
        <span>{tokens.length ? activePage * 30 + 1 : 0}–{Math.min((activePage + 1) * 30, tokens.length)} of {tokens.length}</span>
        <Button variant="text" size="xsmall" disabled={activePage === last} onClick={() => setPage(activePage + 1)}>Next</Button></div>
      <Disclosure label="Figma mappings"><p>Rem values need an explicit root font size for native pixel values.</p>
        <TextField label="Root font size (px)" inputMode="decimal" value={rootSize} disabled={busy || readOnly} onChange={event => setRootSize(event.target.value)} />
        <Button size="xsmall" disabled={busy || readOnly} onClick={() => { const rootFontSize = Number(rootSize);
          if (rootSize.trim() && (!Number.isFinite(rootFontSize) || rootFontSize <= 0)) { setError('Enter a positive root font size in pixels.'); return; }
          void figmaBundle(current, rootSize.trim() ? { rootFontSize } : {}).then(projected => { setMappingReview(projected); setMappingPage(0); return undefined; }).catch((cause: unknown) => setError(errorMessage(cause))); }}>Review mapping</Button>
      </Disclosure>
    </>}
    {error && !selection && <output className="tone-error">{error}</output>}
    <Dialog open={!!mappingReview} onOpenChange={open => { if (!open && !busy) setMappingReview(undefined); }} title="Review Figma mappings"
      actions={<><Button variant="text" disabled={busy} onClick={() => setMappingReview(undefined)}>Cancel</Button><Button disabled={busy || readOnly} onClick={() => {
        if (mappingReview) configure(mappingReview.nativeOptions); setMappingReview(undefined);
      }}>Apply mappings</Button></>}>
      <p>{mappingReview?.variables.length} mapped values · {mappingReview?.unsupported.length} source-only values</p>
      <List data-layout="segmented">{mappingReview?.variables.filter(row => !sameSourceValue(row, bundle.variables.find(previous => previous.path === row.path))).slice(mappingPage * 30, (mappingPage + 1) * 30).map(row =>
        <li key={row.path}><p>{row.path}</p><p>{row.type}{row.scale ? ' · scale ' + row.scale : ''} · {row.projection ?? 'exact'}</p></li>)}</List>
      <div className="plugin-actions"><Button size="xsmall" variant="text" disabled={!mappingPage} onClick={() => setMappingPage(mappingPage - 1)}>Previous</Button><span>Page {mappingPage + 1}</span>
        <Button size="xsmall" variant="text" disabled={!mappingReview || (mappingPage + 1) * 30 >= mappingReview.variables.filter(row => !sameSourceValue(row, bundle.variables.find(previous => previous.path === row.path))).length} onClick={() => setMappingPage(mappingPage + 1)}>Next</Button></div>
    </Dialog>
    <Dialog open={!!review} onOpenChange={open => { if (!open && !busy) setReview(undefined); }} title="Review source changes" actions={<>
      <Button variant="text" disabled={busy} onClick={() => setReview(undefined)}>Cancel</Button><Button disabled={busy || readOnly} onClick={() => { if (review) { apply(review, selection); setReview(undefined); } }}>Apply</Button></>}>
      {review?.impact.map(change => <section key={change.path}><h3>{change.path}</h3><pre>{JSON.stringify(change.before, null, 2)}</pre><pre>{JSON.stringify(change.after, null, 2)}</pre></section>)}
      <pre>{review?.diff}</pre>
    </Dialog>
  </section>;
}
