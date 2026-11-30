import { useState } from 'react';
import { Button, Disclosure, IconButton, List, Select, SelectOption } from '@token-catalog/forge-react';
import { ChevronLeft, ChevronRight, RefreshCw } from '../../editor/icons.tsx';
import type { MappingChoice, MappingReview } from '../../integrations/figma/mapping-review.ts';
export function MappingReviewView({ review, busy, apply, cancel, refresh }: {
  review: MappingReview; busy: boolean; apply: (choices: MappingChoice[]) => void; cancel: () => void; refresh: () => void;
}) {
  const [choices, setChoices] = useState<MappingChoice[]>(() => review.groups.map(group => ({ group: group.key, variable: group.selected })));
  const [page, setPage] = useState(0), size = 12;
  return <section className="plugin-section"><header className="plugin-back-row"><h2>Review Figma mappings</h2><IconButton label="Refresh mapping review" size="small" disabled={busy} onClick={refresh}><RefreshCw /></IconButton></header>
    <p className="copy-small tone-supporting">Compatible variables keep their IDs. Previous types stay available to existing bindings.</p>
    <List data-variant="segmented" aria-label="Native mappings">{review.groups.slice(page * size, (page + 1) * size).map(group => <li key={group.key} className="plugin-mapping-review-row">
      <h3>{group.token}</h3><p className="copy-small">{group.collection} · {group.modes.join(', ')} · {group.type}</p>
      <Select label="Native variable" value={choices.find(choice => choice.group === group.key)?.variable ?? ''} disabled={busy} onChange={event => setChoices(current => current.map(choice => choice.group === group.key ? { group: choice.group, variable: event.target.value } : choice))}>
        <SelectOption value="">Create a variable</SelectOption>{group.candidates.map(candidate => <SelectOption key={candidate.id} value={candidate.id}>{candidate.name} · {candidate.id}</SelectOption>)}
      </Select>
      <Disclosure label="Mode values"><dl className="plugin-mapping-values">{group.values.map(value => <div key={value.path}><dt>{value.mode}</dt><dd><span className="copy-small tone-supporting">Figma</span><code>{JSON.stringify(value.before)}</code><span className="copy-small tone-supporting">Source</span><code>{JSON.stringify(value.after)}</code>
        {value.before !== null && choices.find(choice => choice.group === group.key)?.variable === group.selected && group.selected && <Select label={value.mode + ' value'} disabled={busy} value={choices.find(choice => choice.group === group.key)?.keep?.includes(value.path) ? 'figma' : 'source'} onChange={event => setChoices(current => current.map(choice => choice.group === group.key ? { ...choice, keep: event.target.value === 'figma' ? [...choice.keep ?? [], value.path] : choice.keep?.filter(path => path !== value.path) ?? [] } : choice))}>
          <SelectOption value="source">Use source</SelectOption><SelectOption value="figma">Keep Figma</SelectOption>
        </Select>}
      </dd></div>)}</dl></Disclosure>
      {group.retained.map(variable => <p key={variable.id} className="copy-small">Previous {variable.type}: {variable.bindings} nodes and {variable.aliases} variable aliases keep this variable.</p>)}
    </li>)}</List>
    <div className="plugin-pagination"><span className="copy-small">{review.groups.length ? page * size + 1 : 0}–{Math.min((page + 1) * size, review.groups.length)} of {review.groups.length}</span><div className="plugin-actions">
      <IconButton label="Previous mappings" size="xsmall" disabled={!page || busy} onClick={() => setPage(page - 1)}><ChevronLeft /></IconButton><IconButton label="Next mappings" size="xsmall" disabled={(page + 1) * size >= review.groups.length || busy} onClick={() => setPage(page + 1)}><ChevronRight /></IconButton></div></div>
    <div className="plugin-actions"><Button variant="text" disabled={busy} onClick={cancel}>Cancel</Button><Button disabled={busy} onClick={() => apply(choices)}>Apply mappings</Button></div>
  </section>;
}
