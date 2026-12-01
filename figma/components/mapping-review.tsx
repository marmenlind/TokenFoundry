import { useState } from 'react';
import { Button, Disclosure, IconButton, List, Select, SelectOption } from '@token-catalog/forge-react';
import { ArrowLeft, Check } from '../../editor/icons.tsx';
import { TokenBrowser } from '../../editor/token-browser.tsx';
import { TokenValue } from '../../editor/token-value.tsx';
import { PreviewValue } from './preview-value.tsx';
import { formatResolvedPreview } from '../ui-types.ts';
import type { MappingChoice, MappingReview } from '../../integrations/figma/mapping-review.ts';
export function MappingReviewView({ review, busy, local, apply, cancel }: {
  review: MappingReview; busy: boolean; local: ReadonlyMap<string, unknown>; apply: (choices: MappingChoice[]) => void; cancel: () => void;
}) {
  const [choices, setChoices] = useState<MappingChoice[]>(() => review.groups.map(group => ({ group: group.key, variable: group.selected })));
  const [selected, setSelected] = useState<string>();
  const group = review.groups.find(item => item.key === selected), choice = choices.find(item => item.group === selected);
  const selectedIds = new Set(choices.map(item => item.variable).filter(Boolean));
  const invalid = choices.filter(item => item.keep?.some(path => { const value = review.groups.find(entry => entry.key === item.group)?.candidates.find(candidate => candidate.id === item.variable)?.values.find(entry => entry.path === path); return !value || value.value === null || value.aliasId && !selectedIds.has(value.aliasId); }));
  const candidate = group?.candidates.find(item => item.id === choice?.variable);
  const count = review.groups.length;
  const duplicateNames = new Set((group?.candidates ?? []).filter((item, index, list) => list.some((other, otherIndex) => otherIndex !== index && other.name === item.name)).map(item => item.name));
  return <section className="plugin-mapping-review">
    <header className="plugin-source-header">{group && <IconButton label="Back to mappings" size="small" onClick={() => setSelected(undefined)}><ArrowLeft /></IconButton>}
      <div className="plugin-source-title"><h2>{group ? group.token : 'Review mappings'}</h2><p className="copy-small tone-supporting">{group ? group.collection + ' · ' + group.type.toLowerCase() : `${count} ${count === 1 ? 'variable' : 'variables'}`}</p></div>
    </header>
    <div className="plugin-mapping-review-content" hidden={!!group}><TokenBrowser label="Figma mappings" items={review.groups.map(item => ({ id: item.key, path: item.token,
      search: item.collection + ' ' + item.modes.join(' '), supporting: item.collection + ' · ' + item.modes.join(', ') + (invalid.some(entry => entry.group === item.key) ? ' · Review reference' : ''), select: () => setSelected(item.key) }))}
      before={review.unmapped.length > 0 ? <Disclosure label="Unmapped modes"><List data-variant="segmented">{review.unmapped.map(item => <li key={item.collection}><div className="plugin-unmapped-row"><strong className="copy-small copy-emphasis">{item.collection} · {item.modes.join(', ')}</strong><p className="copy-small tone-supporting">Preserved without source sync</p></div></li>)}</List></Disclosure> : undefined} /></div>
    {group && choice && <div className="plugin-source-editor plugin-source-scroll">
      <Select label="Figma variable" disabled={busy} value={choice.variable} onChange={event => setChoices(current => current.map(item => item.group === group.key ? { group: item.group, variable: event.target.value } : item))}>
        <SelectOption value="">Create a variable</SelectOption>{group.candidates.map(item => <SelectOption key={item.id} value={item.id}>{item.name.replaceAll('/', '.')}{duplicateNames.has(item.name) ? ' · ' + item.id : ''}</SelectOption>)}
      </Select>
      <List data-variant="segmented">{group.values.map(value => {
        const current = candidate?.values.find(item => item.path === value.path), keepable = !!current && current.value !== null && (!current.aliasId || selectedIds.has(current.aliasId));
        return <li key={value.path} className="plugin-mapping-value"><h3>Mode: {value.mode}</h3><dl className="plugin-change-values">
          <div><dt>Current in Figma</dt><dd>{current ? <PreviewValue preview={formatResolvedPreview(current.value, value.nativeUnit, local)} /> : 'New variable'}</dd></div>
          <div><dt>From source</dt><dd><TokenValue value={value.after} wrap /></dd></div></dl>
          {candidate && <Select label="Resolution" disabled={busy} value={choice.keep?.includes(value.path) ? 'figma' : 'source'} onChange={event => setChoices(previous => previous.map(item => item.group === group.key ? { ...item, keep: event.target.value === 'figma' ? [...new Set([...item.keep ?? [], value.path])] : item.keep?.filter(path => path !== value.path) ?? [] } : item))}>
            <SelectOption value="source">Use source</SelectOption><SelectOption value="figma" disabled={!keepable}>Keep Figma</SelectOption>
          </Select>}
          {current?.aliasId && !keepable && <p className="copy-small tone-supporting">Map the referenced variable to keep its Figma value.</p>}
        </li>;
      })}</List>
      {group.retained.map(variable => <p key={variable.id} className="copy-small tone-supporting">The previous {variable.type.toLowerCase()} variable keeps its ID, {variable.bindings} {variable.bindings === 1 ? 'node binding' : 'node bindings'} and {variable.aliases} {variable.aliases === 1 ? 'alias' : 'aliases'}.</p>)}
    </div>}
    <footer className="plugin-source-footer" data-snackbar-avoid=""><Button variant="text" disabled={busy} onClick={cancel}>Cancel</Button><Button disabled={busy || invalid.length > 0} onClick={() => apply(choices)}><Check />Apply</Button></footer>
  </section>;
}
