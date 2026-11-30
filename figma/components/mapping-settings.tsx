import { figmaBundle } from '../../integrations/figma/projection.ts';
import { errorMessage } from '../../lib/json.ts';
import { useMemo, useState } from 'react';
import { Button, IconButton, List, ListItemButton, Select, SelectOption, TextField } from '@token-catalog/forge-react';
import { ArrowLeft, FileText, Plus, Trash2 } from '../../editor/icons.tsx';
import { compileResolver, isResolverFile } from '../../lib/resolver.ts';
import type { Workspace } from '../../lib/workspace.ts';
import type { NativeCollectionInfo, NativeMapping, NativeOptions } from '../../integrations/figma/native-mapping.ts';
export function MappingSettings({ close, initial, work, collections, busy, review }: {
  close: () => void; initial: NativeOptions | undefined; work: Workspace; collections: NativeCollectionInfo[];
  busy: boolean; review: (options: NativeOptions) => void;
}) {
  const [mappings, setMappings] = useState(initial?.mappings ?? []), [root, setRoot] = useState(initial?.rootFontSize?.toString() ?? '');
  const [editing, setEditing] = useState<string>(), [error, setError] = useState('');
  const resolvers = useMemo(() => work.files.filter(isResolverFile).map(file => ({ path: file.path, model: compileResolver(file, work.files) })), [work]);
  const selected = mappings.find(mapping => mapping.id === editing), source = resolvers.find(item => item.path === selected?.resolver);
  function update(mapping: NativeMapping) { setMappings(items => items.map(item => item.id === mapping.id ? mapping : item)); }
  const collection = collections.find(item => item.id === selected?.collection.id);
  return <section className="plugin-mapping-settings"><header className="plugin-mapping-header"><IconButton label="Back to project" size="small" disabled={busy} onClick={close}><ArrowLeft /></IconButton><h2>{selected ? 'Map a context' : 'Figma variables'}</h2></header>
    <div className="plugin-mapping-body">
    {selected ? <div className="plugin-disclosure-fields">
      <section className="plugin-group"><h3>Source</h3><Select label="Variant configuration" value={selected.resolver ?? ''} onChange={event => {
        const { resolver, resolverId, inputs, ...rest } = selected; void resolver; void resolverId; void inputs;
        update(event.target.value ? { ...rest, resolver: event.target.value, inputs: {} } : rest);
      }}><SelectOption value="" disabled={resolvers.length > 0}>All source files</SelectOption>{resolvers.map(item => <SelectOption key={item.path} value={item.path}>{item.path}</SelectOption>)}</Select>
        {source && [...source.model.modifiers].map(([name, modifier]) => <Select key={name} label={name} value={typeof selected.inputs?.[name] === 'string' ? selected.inputs[name] : modifier.defaultContext ?? ''}
          onChange={event => update({ ...selected, inputs: { ...selected.inputs, [name]: event.target.value } })}>
          <SelectOption value="" disabled>Choose a context</SelectOption>{[...modifier.contexts.keys()].map(context => <SelectOption key={context} value={context}>{context}</SelectOption>)}
        </Select>)}
      </section>
      <section className="plugin-group"><h3>Figma destination</h3><Select label="Collection" value={selected.collection.id ?? ''} onChange={event => {
        const item = collections.find(candidate => candidate.id === event.target.value);
        update({ ...selected, collection: item ? { id: item.id, name: item.name } : { name: work.name + ' · Tokens' }, mode: { name: 'Source' } });
      }}><SelectOption value="">New collection</SelectOption>{collections.map(item => <SelectOption key={item.id} value={item.id}>{item.name}</SelectOption>)}</Select>
        {!selected.collection.id && <TextField label="Collection name" value={selected.collection.name} onChange={event => update({ ...selected, collection: { name: event.target.value } })} />}
        {collection && <Select label="Mode" value={selected.mode.id ?? ''} onChange={event => {
          const mode = collection.modes.find(item => item.modeId === event.target.value);
          update({ ...selected, mode: mode ? { id: mode.modeId, name: mode.name } : { name: 'Source' } });
        }}><SelectOption value="">New mode</SelectOption>{collection.modes.map(mode => <SelectOption key={mode.modeId} value={mode.modeId}>{mode.name}</SelectOption>)}</Select>}
        {!selected.mode.id && <TextField label="Mode name" value={selected.mode.name} onChange={event => update({ ...selected, mode: { name: event.target.value } })} />}
      </section>
    </div> : <div className="plugin-section"><TextField label="Root font size (px)" inputMode="decimal" value={root} disabled={busy} supporting="Previews rem as Figma pixels. Source values stay in rem." onChange={event => setRoot(event.target.value)} />
      <List data-variant="segmented" data-actions-layout="inline" aria-label="Source context mappings">{mappings.map(mapping => <li key={mapping.id}><ListItemButton leading={<FileText />} supporting={[mapping.resolver ?? 'All sources', ...Object.entries(mapping.inputs ?? {}).map(([name, value]) => name + ': ' + JSON.stringify(value))].join(' · ')}
        actions={<IconButton label={'Remove ' + mapping.mode.name + ' mapping'} size="xsmall" disabled={busy} onClick={() => setMappings(items => items.filter(item => item.id !== mapping.id))}><Trash2 /></IconButton>}
        onClick={() => setEditing(mapping.id)}>{mapping.collection.name} · {mapping.mode.name}</ListItemButton></li>)}</List>
      <Button size="small" variant="outlined" disabled={busy} onClick={() => { const mapping: NativeMapping = { id: crypto.randomUUID(), collection: { name: work.name + ' · Tokens' }, mode: { name: 'Source' } }; setMappings(items => [...items, mapping]); setEditing(mapping.id); }}><Plus />Map a context</Button>
    </div>}
    {error && <output className="tone-error">{error}</output>}
    </div>
    <footer className="plugin-source-footer">
    <Button variant="text" disabled={busy} onClick={selected ? () => setEditing(undefined) : close}>{selected ? 'Back' : 'Cancel'}</Button>
    {selected ? <Button disabled={busy || !selected.collection.name.trim() || !selected.mode.name.trim()} onClick={() => setEditing(undefined)}>Done</Button> :
      <Button disabled={busy} onClick={() => { const size = root.trim() ? Number(root) : undefined;
        if (size !== undefined && (!Number.isFinite(size) || size <= 0)) { setError('Enter a positive root font size in pixels.'); return; }
        const options = { ...(size ? { rootFontSize: size } : {}), ...(mappings.length ? { mappings } : {}) };
        void figmaBundle(work, options).then(() => { review(options); return undefined; }).catch((cause: unknown) => setError(errorMessage(cause)));
      }}>Review</Button>}
  </footer>
  </section>;
}
