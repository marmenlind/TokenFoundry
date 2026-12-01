import { figmaBundle } from '../../integrations/figma/projection.ts';
import { errorMessage, randomUuid } from '../../lib/json.ts';
import { useMemo, useState } from 'react';
import { Button, IconButton, List, ListItemButton, Select, SelectOption, TextField } from '@token-catalog/forge-react';
import { ArrowLeft, FileText, Plus, Trash2 } from '../../editor/icons.tsx';
import { compileResolver, isResolverFile } from '../../lib/resolver.ts';
import type { Workspace } from '../../lib/workspace.ts';
import type { NativeCollectionInfo, NativeMapping, NativeOptions } from '../../integrations/figma/native-mapping.ts';
export function MappingSettings({ close, initial, work, collections, busy, hidden = false, review }: {
  close: () => void; initial: NativeOptions | undefined; work: Workspace; collections: NativeCollectionInfo[];
  busy: boolean; hidden?: boolean; review: (options: NativeOptions) => void;
}) {
  const [mappings, setMappings] = useState(initial?.mappings ?? []), [root, setRoot] = useState(initial?.rootFontSize?.toString() ?? '');
  const [draft, setDraft] = useState<NativeMapping>(), [error, setError] = useState(''), [reviewing, setReviewing] = useState(false);
  const resolvers = useMemo(() => work.files.filter(isResolverFile).flatMap(file => {
    try { return [{ path: file.path, model: compileResolver(file, work.files) }]; }
    catch { return []; }
  }), [work]);
  const source = resolvers.find(item => item.path === draft?.resolver);
  const collection = collections.find(item => item.id === draft?.collection.id);
  function commitDraft() {
    if (!draft) return;
    setMappings(items => items.some(item => item.id === draft.id) ? items.map(item => item.id === draft.id ? draft : item) : [...items, draft]);
    setDraft(undefined);
    setError('');
  }
  return <section className="plugin-mapping-settings" hidden={hidden}><header className="plugin-mapping-header"><IconButton label={draft ? 'Back to variable settings' : 'Back to project'} size="small" disabled={busy || reviewing} onClick={draft ? () => { setDraft(undefined); setError(''); } : close}><ArrowLeft /></IconButton><h2>{draft ? 'Map a context' : 'Figma variables'}</h2></header>
    <div className="plugin-mapping-body">
    {draft ? <div className="plugin-disclosure-fields">
      <section className="plugin-group"><h3>Source</h3><Select label="Variant configuration" value={draft.resolver ?? ''} onChange={event => {
        const { resolver, resolverId, inputs, ...rest } = draft; void resolver; void resolverId; void inputs;
        setDraft(event.target.value ? { ...rest, resolver: event.target.value, inputs: {} } : rest);
      }}><SelectOption value="" disabled={resolvers.length > 0}>All source files</SelectOption>{resolvers.map(item => <SelectOption key={item.path} value={item.path}>{item.path}</SelectOption>)}</Select>
        {source && [...source.model.modifiers].map(([name, modifier]) => <Select key={name} label={name} value={typeof draft.inputs?.[name] === 'string' ? draft.inputs[name] : modifier.defaultContext ?? ''}
          onChange={event => setDraft({ ...draft, inputs: { ...draft.inputs, [name]: event.target.value } })}>
          <SelectOption value="" disabled>Choose a context</SelectOption>{[...modifier.contexts.keys()].map(context => <SelectOption key={context} value={context}>{context}</SelectOption>)}
        </Select>)}
      </section>
      <section className="plugin-group"><h3>Figma destination</h3><Select label="Collection" value={draft.collection.id ?? ''} onChange={event => {
        const item = collections.find(candidate => candidate.id === event.target.value);
        setDraft({ ...draft, collection: item ? { id: item.id, name: item.name } : { name: work.name + ' · Tokens' }, mode: { name: 'Source' } });
      }}><SelectOption value="">New collection</SelectOption>{collections.map(item => <SelectOption key={item.id} value={item.id}>{item.name}</SelectOption>)}</Select>
        {!draft.collection.id && <TextField label="Collection name" value={draft.collection.name} onChange={event => setDraft({ ...draft, collection: { name: event.target.value } })} />}
        {collection && <Select label="Mode" value={draft.mode.id ?? ''} onChange={event => {
          const mode = collection.modes.find(item => item.modeId === event.target.value);
          setDraft({ ...draft, mode: mode ? { id: mode.modeId, name: mode.name } : { name: 'Source' } });
        }}><SelectOption value="">New mode</SelectOption>{collection.modes.map(mode => <SelectOption key={mode.modeId} value={mode.modeId}>{mode.name}</SelectOption>)}</Select>}
        {!draft.mode.id && <TextField label="Mode name" value={draft.mode.name} onChange={event => setDraft({ ...draft, mode: { name: event.target.value } })} />}
      </section>
    </div> : <div className="plugin-section"><TextField label="Root font size (px)" inputMode="decimal" value={root} disabled={busy || reviewing} supporting="Previews rem as Figma pixels. Source values stay in rem." onChange={event => setRoot(event.target.value)} />
      {mappings.length > 0 && <List data-variant="segmented" data-actions-layout="inline" aria-label="Context mappings">{mappings.map(mapping => <li key={mapping.id}><ListItemButton leading={<FileText />} supporting={[mapping.resolver ?? 'All sources', ...Object.entries(mapping.inputs ?? {}).map(([name, value]) => name + ': ' + (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : JSON.stringify(value)))].join(' · ')}
        actions={<IconButton color="error" label={'Remove ' + mapping.mode.name + ' mapping'} size="xsmall" disabled={busy || reviewing} onClick={() => setMappings(items => items.filter(item => item.id !== mapping.id))}><Trash2 /></IconButton>}
        onClick={() => { setDraft(mapping); setError(''); }}>{mapping.collection.name} · {mapping.mode.name}</ListItemButton></li>)}</List>}
      <div><Button size="small" variant="outlined" disabled={busy || reviewing} onClick={() => { setDraft({ id: randomUuid(), collection: { name: work.name + ' · Tokens' }, mode: { name: 'Source' } }); setError(''); }}><Plus />Map a context</Button></div>
    </div>}
    {error && <output className="copy-small tone-error" role="alert">{error}</output>}
    </div>
    <footer className="plugin-source-footer" data-snackbar-avoid="">
    <Button variant="text" disabled={busy || reviewing} onClick={draft ? () => { setDraft(undefined); setError(''); } : close}>Cancel</Button>
    {draft ? <Button disabled={busy || !draft.collection.name.trim() || !draft.mode.name.trim()} onClick={commitDraft}>Done</Button> :
      <Button loading={reviewing} disabled={busy || reviewing} onClick={() => { const size = root.trim() ? Number(root) : undefined;
        if (size !== undefined && (!Number.isFinite(size) || size <= 0)) { setError('Enter a positive root font size in pixels.'); return; }
        const options = { ...(size ? { rootFontSize: size } : {}), ...(mappings.length ? { mappings } : {}) };
        setError('');
        setReviewing(true);
        void figmaBundle(work, options).then(() => { review(options); return undefined; }).catch((cause: unknown) => setError(errorMessage(cause))).finally(() => setReviewing(false));
      }}>Review</Button>}
  </footer>
  </section>;
}
