import { useMemo, useState } from 'react';
import { Badge, Button, Dialog, IconButton, List, ListItemButton, SearchBar, TextArea, TextField } from '@token-catalog/forge-react';
import { figmaBundle } from '../../integrations/figma/projection.ts';
import { sameSourceValue, sameLocalValue } from '../../integrations/figma/contract.ts';
import { importedValue } from '../../integrations/figma/merge.ts';
import type { FigmaBundle } from '../../integrations/figma/contract.ts';
import type { LocalValue } from '../../integrations/figma/merge.ts';
import { ArrowLeft, ChevronLeft, ChevronRight, FileCode, FileText, Link2, MoreHorizontal, Pencil, RefreshCw, Search, SlidersHorizontal, Trash2, X } from '../../editor/icons.tsx';
import { CommandMenu } from '../../editor/command-bar.tsx';
import type { SourceToken } from '../source-editing.ts';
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
  const [footer, setFooter] = useState<HTMLDivElement | null>(null);
  const [mappingOpen, setMappingOpen] = useState(false);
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

  function restore(entry: SourceToken) {
    try { const token = entry.token;
      const input: Draft = { create: false, path: entry.path, name: entry.path, mode: 'details', column: 'value', type: token.type,
        original: token.value, originalDescription: token.node.$description ?? '', description: token.node.$description ?? '', value: displayInput(token.type, token.value) };
      setReview(prepareSourceEdit(current, entry.target, input, 'restore')); setError('');
    } catch (cause) { setError(errorMessage(cause)); }
  }
  function fromNative(entry: SourceToken) {
    try { const native = local.get(entry.path); if (native === undefined) return;
      const candidate = nativeSourceCandidate(bundle, entry.path, native), token = entry.token;
      const action = referenceLabel(token.value) && !referenceLabel(candidate) ? 'replace' : token.inheritedFrom ? 'override' : 'edit';
      const draft: Draft = { create: false, mode: 'inspector', column: 'value', path: entry.path, name: entry.path, type: token.type, original: token.value,
        originalDescription: token.node.$description ?? '', description: token.node.$description ?? '', value: displayInput(token.type, candidate) };
      setSelection({ key: JSON.stringify([entry.target.id ?? token.file, entry.path, 'native']), target: entry.target, action, draft }); setError('');
    } catch (cause) { setError(errorMessage(cause)); }
  }
  function follow(run: () => void) { try { run(); } catch (cause) { setError(errorMessage(cause)); } }
  function actions(entry: SourceToken) {
    const native = bundle.variables.find(row => row.path === entry.path);
    return <CommandMenu label={'Actions for ' + entry.path} icon={<MoreHorizontal />} disabled={busy || readOnly} sections={[
      [{ label: entry.token.inheritedFrom ? 'Create override' : 'Edit token', icon: <Pencil />, run: () => select(entry.target, entry.token.inheritedFrom ? 'override' : 'edit') }],
      ...(entry.token.inheritedFrom ? [[{ label: 'Edit original', icon: <FileText />, run: () => follow(() => select(originalTarget(current, entry.target), 'edit')) }]] : []),
      ...(entry.token.overrides && !entry.token.inheritedFrom ? [[{ label: 'Restore inherited value', icon: <RefreshCw />, run: () => restore(entry) }]] : []),
      ...(referenceLabel(entry.token.value) ? [[{ label: 'Change reference', icon: <Link2 />, run: () => select(entry.target, 'reference') },
        { label: 'Edit referenced value', icon: <Pencil />, run: () => follow(() => select(referencedTarget(current, entry.target), 'edit')) },
        { label: 'Replace with value', icon: <FileCode />, run: () => select(entry.target, 'replace') }]] : []),
      ...(native && local.has(entry.path) && !sameLocalValue(local.get(entry.path), importedValue(native)) ? [[{ label: 'Review Figma edit', icon: <Pencil />, run: () => fromNative(entry) }]] : []),
    ]} />;
  }
  const changedMappings = mappingReview?.variables.filter(row => !sameSourceValue(row, bundle.variables.find(previous => previous.path === row.path))) ?? [];
  return <section className={'plugin-source-view ' + (selection ? 'is-editing' : 'is-browsing')}>
    {selection ? <>
      <header className="plugin-source-header">
        <IconButton label="Back to tokens" size="small" onClick={() => { setSelection(undefined); setError(''); }}><ArrowLeft /></IconButton>
        <div className="plugin-source-title"><p className="copy-small tone-supporting" title={selection.target.path}>{selection.target.path.split('.').slice(0, -1).join(' / ')}</p>
          <h2>{selection.target.path.split('.').at(-1) || selection.target.file}</h2>
          <p className="plugin-source-origin copy-small" title={selection.target.file}><FileText />{selection.target.file.split('/').at(-1)}<span className="plugin-source-type">{selection.target.type ?? 'Source'}</span></p></div>
        <CommandMenu label="Edit actions" icon={<MoreHorizontal />} disabled={busy} sections={[[{ label: 'Discard unfinished edit', icon: <Trash2 />, destructive: true, run: () => {
          saveForms(forms.filter(form => form.key !== selection.key)); setSelection(undefined);
        } }]]} />
      </header>
      <div className="plugin-source-editor plugin-source-scroll">
        {selection.action === 'override' && <p className="copy-small tone-supporting">Create an override in this source. The original definition stays linked.</p>}
        {selection.action === 'replace' && <p className="copy-small tone-supporting">Replace this reference with an authored value.</p>}
        {selection.action === 'file' ? <TextArea label="Source text" rows={16} value={selection.draft.value} disabled={busy || readOnly}
          onChange={event => retain({ ...selection, draft: { ...selection.draft, value: event.target.value } })} />
          : graph ? <TokenEditForm key={selection.key} initialDraft={selection.draft} graph={graph} definition inspectorActive metadataDisclosure compactActions footer={footer} valueOnly={!!selection.target.parts}
            referenceFile={selection.target.file} busy={busy || readOnly || !ready} error={error} onDraftChange={draft => retain({ ...selection, draft })} commit={prepare}
            cancel={() => { saveForms(forms.filter(form => form.key !== selection.key)); const token = sourceToken(current, selection.target);
              setSelection({ ...selection, draft: { ...selection.draft, type: token.type, value: displayInput(token.type, selection.target.parts ? selection.target.before : token.value), description: token.node.$description ?? '' } }); }} />
            : <><p>The source definition changed. Your input is retained.</p><TextArea label="Retained input" value={selection.draft.value} readOnly /></>}
      </div>
      <footer className="plugin-source-footer"><div className="plugin-actions" ref={setFooter}>{selection.action === 'file' && <Button disabled={busy || readOnly} onClick={() => { prepare(selection.draft); }}><Pencil />Review changes</Button>}</div></footer>
    </> : <>
      <div className="plugin-source-toolbar">
        <SearchBar label="Find token" leading={<Search />} value={query} onChange={event => { setQuery(event.target.value); setPage(0); }}
          action={query ? <IconButton label="Clear search" size="xsmall" onClick={() => { setQuery(''); setPage(0); }}><X /></IconButton> : undefined} />
        <IconButton label="Figma mappings" title="Figma mappings" size="small" disabled={busy || readOnly} onClick={() => setMappingOpen(true)}><SlidersHorizontal /></IconButton>
      </div>
      <div className="plugin-source-scroll plugin-source-browser">
        {forms.length > 0 && <section className="plugin-source-retained"><h3>Unfinished edits <Badge variant="labeled" content={forms.length} /></h3><List data-variant="segmented">{forms.map(form => <li key={JSON.stringify(form)}><ListItemButton
          leading={<Pencil />} supporting={form.target.file} onClick={() => { setSelection(form); setError(''); }}>{form.target.path || form.target.file}</ListItemButton></li>)}</List></section>}
        {current.files.filter(file => file.parseIssue).map(file => <List key={file.path}><li><ListItemButton leading={<FileCode />} supporting={file.parseIssue?.message} onClick={() => raw(file)}>{file.path}</ListItemButton></li></List>)}
        <List data-variant="segmented" data-actions-layout="inline" className="plugin-source-list" aria-label="Source tokens">
          {tokens.slice(activePage * 30, activePage * 30 + 30).map(entry => {
            const native = bundle.variables.find(row => row.path === entry.path);
            return <li key={entry.key} className="plugin-source-row"><ListItemButton disabled={busy}
              leading={referenceLabel(entry.token.value) ? <Link2 /> : <FileText />} actions={!readOnly ? actions(entry) : undefined}
              supporting={<span className="plugin-source-support"><code>{displayInput(entry.token.type, entry.token.value)}</code><span title={entry.token.file}>{entry.token.file.split('/').at(-1)} · {entry.token.type ?? 'Unknown type'}</span>
                {(!native || native.projection === 'approximate') && <span className="plugin-projection-label">{native ? 'Approximate Figma preview' : 'Source only'}</span>}</span>}
              onClick={() => select(entry.target, entry.token.inheritedFrom ? 'override' : 'edit')}><span title={entry.path}>{entry.path}</span></ListItemButton></li>;
          })}
        </List>
      </div>
      <footer className="plugin-source-footer plugin-pagination"><span className="copy-small">{tokens.length ? activePage * 30 + 1 : 0}–{Math.min((activePage + 1) * 30, tokens.length)} of {tokens.length}</span>
        <div className="plugin-actions"><IconButton label="Previous tokens" size="xsmall" disabled={!activePage} onClick={() => setPage(activePage - 1)}><ChevronLeft /></IconButton>
          <IconButton label="Next tokens" size="xsmall" disabled={activePage === last} onClick={() => setPage(activePage + 1)}><ChevronRight /></IconButton></div></footer>
    </>}
    {error && !selection && <output className="tone-error">{error}</output>}
    <Dialog open={mappingOpen} onOpenChange={setMappingOpen} title="Figma mappings" actions={<><Button variant="text" onClick={() => setMappingOpen(false)}>Cancel</Button><Button disabled={busy || readOnly}
      onClick={() => { const rootFontSize = Number(rootSize); if (rootSize.trim() && (!Number.isFinite(rootFontSize) || rootFontSize <= 0)) { setError('Enter a positive root font size in pixels.'); return; }
        void figmaBundle(current, rootSize.trim() ? { rootFontSize } : {}).then(projected => { setMappingReview(projected); setMappingPage(0); setMappingOpen(false); return undefined; }).catch((cause: unknown) => setError(errorMessage(cause))); }}>Review mappings</Button></>}>
      <TextField label="Root font size (px)" inputMode="decimal" value={rootSize} disabled={busy || readOnly} supporting="Used to preview rem as Figma pixels. Authored values stay in rem." onChange={event => setRootSize(event.target.value)} />
    </Dialog>
    <Dialog open={!!mappingReview} onOpenChange={open => { if (!open && !busy) setMappingReview(undefined); }} title="Review Figma mappings" actions={<>
      <Button variant="text" disabled={busy} onClick={() => setMappingReview(undefined)}>Cancel</Button><Button disabled={busy || readOnly} onClick={() => { if (mappingReview) configure(mappingReview.nativeOptions); setMappingReview(undefined); }}>Apply mappings</Button></>}>
      <p>{mappingReview?.variables.length} mapped values · {mappingReview?.unsupported.length} source-only values</p>
      <List data-variant="segmented">{changedMappings.slice(mappingPage * 30, (mappingPage + 1) * 30).map(row => <li key={row.path}><p>{row.path}</p><p>{row.type}{row.scale ? ' · scale ' + row.scale : ''} · {row.projection ?? 'exact'}</p></li>)}</List>
      <div className="plugin-pagination"><span>Page {mappingPage + 1}</span><IconButton label="Previous mappings" size="xsmall" disabled={!mappingPage} onClick={() => setMappingPage(mappingPage - 1)}><ChevronLeft /></IconButton>
        <IconButton label="Next mappings" size="xsmall" disabled={(mappingPage + 1) * 30 >= changedMappings.length} onClick={() => setMappingPage(mappingPage + 1)}><ChevronRight /></IconButton></div>
    </Dialog>
    <Dialog open={!!review} onOpenChange={open => { if (!open && !busy) setReview(undefined); }} title="Review source changes" actions={<>
      <Button variant="text" disabled={busy} onClick={() => setReview(undefined)}>Cancel</Button><Button disabled={busy || readOnly} onClick={() => { if (review) { apply(review, selection); setReview(undefined); } }}><Pencil />Apply</Button></>}>
      {review?.impact.map(change => <section key={change.path}><h3>{change.path}</h3><pre>{JSON.stringify(change.before, null, 2)}</pre><pre>{JSON.stringify(change.after, null, 2)}</pre></section>)}
      <pre>{review?.diff}</pre>
    </Dialog>
  </section>;
}
