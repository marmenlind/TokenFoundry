import { Button, Disclosure, IconButton, List, ListItemButton } from '@token-catalog/forge-react';
import { ArrowLeft, FileText, Undo2 } from '../../editor/icons.tsx';
import { TokenBrowser } from '../../editor/token-browser.tsx';
import { TokenValue } from '../../editor/token-value.tsx';
import type { SourceChange } from '../source-review.ts';
import { isJsonObject } from '../../lib/json.ts';
import { sameSourceValue } from '../../integrations/figma/contract.ts';
import { definitionValue } from '../source-review.ts';
import type { FileChange } from '../../lib/workspace.ts';
import { diffFile } from '../../lib/workspace.ts';
export function SourceChangesView({ changes, busy, readOnly, edit, revert, selected, select }: {
  selected: SourceChange | FileChange | undefined; select: (change: SourceChange | FileChange | undefined) => void;
  changes: { tokens: SourceChange[]; files: FileChange[] }; busy: boolean; readOnly: boolean;
  edit: (change: SourceChange | FileChange) => void; revert: (change: SourceChange | FileChange) => void;
}) {
  if (selected) return <section className="plugin-change-detail">
    <header className="plugin-source-header"><IconButton label="Back to changes" size="small" onClick={() => select(undefined)}><ArrowLeft /></IconButton>
      <div className="plugin-source-title"><h2>{selected.path}</h2>{'file' in selected && <p className="copy-small tone-supporting">{selected.file}{selected.context ? ' · ' + selected.context : ''}</p>}</div></header>
    <div className="plugin-source-scroll plugin-source-editor">{'parts' in selected ? <>
      {!sameSourceValue(definitionValue(selected.before), definitionValue(selected.after)) && <dl className="plugin-change-values"><div><dt>Before</dt><dd><TokenValue value={definitionValue(selected.before)} wrap /></dd></div><div><dt>After</dt><dd><TokenValue value={definitionValue(selected.after)} wrap /></dd></div></dl>}
      <div className="plugin-stack">{['$type', '$description', '$deprecated', '$extensions'].map(key => { const before = isJsonObject(selected.before) ? selected.before[key] : undefined, after = isJsonObject(selected.after) ? selected.after[key] : undefined;
        return sameSourceValue(before, after) ? null : <section key={key} className="plugin-stack"><h3>{key.slice(1)}</h3><dl className="plugin-change-values plugin-change-pair"><div><dt>Before</dt><dd><TokenValue value={before} wrap /></dd></div><div><dt>After</dt><dd><TokenValue value={after} wrap /></dd></div></dl></section>; })}</div>
      <Disclosure label="Definition"><pre>{JSON.stringify(selected.before, null, 2) ?? 'Not present'}</pre><pre>{JSON.stringify(selected.after, null, 2) ?? 'Removed'}</pre></Disclosure>
    </> : <pre>{diffFile(selected)}</pre>}</div>
    <footer className="plugin-source-footer"><Button variant="text" disabled={busy || readOnly} onClick={() => { revert(selected); select(undefined); }}><Undo2 />Revert</Button>
      {selected.after !== undefined && selected.after !== null && <Button disabled={busy || readOnly} onClick={() => edit(selected)}>Edit</Button>}</footer>
  </section>;
  return <TokenBrowser label="Source changes" items={changes.tokens.map(change => ({ id: change.id, path: change.path,
    search: change.file + ' ' + (change.context ?? ''), supporting: <span className="plugin-source-support"><span>{change.file}{change.context ? ' · ' + change.context : ''}</span><span>{change.before === undefined ? 'Added' : change.after === undefined ? 'Removed' : 'Modified'}</span></span>,
    select: () => select(change) }))} before={<Disclosure label={'Source files (' + changes.files.length + ')'}><List data-variant="segmented">{changes.files.map(change => <li key={change.path}>
      <ListItemButton leading={<FileText />} supporting={change.before === null ? 'Added' : change.after === null ? 'Removed' : 'Modified'} onClick={() => select(change)}>{change.path}</ListItemButton></li>)}</List></Disclosure>} />;
}
