import { useState } from 'react';
import { Button, Card, Select, SelectOption } from '@token-catalog/forge-react';
import type { VariableAdoption, VariableReconciliation } from '../../integrations/figma/reconciliation.ts';
import { displayValue } from '../ui-types.ts';
import { sameLocalValue } from '../../integrations/figma/contract.ts';

export function VariableReconciliationView({ review, busy, apply, cancel, refresh }: {
  review: VariableReconciliation; busy: boolean;
  apply: (choices: VariableAdoption[]) => void; cancel: () => void; refresh: () => void;
}) {
  const [choices, setChoices] = useState<VariableAdoption[]>(() => review.rows.map(row => ({ path: row.path,
    variable: row.candidates.length === 1 ? row.candidates[0]?.id ?? '' : '', keep: 'source' })));
  const ready = choices.every(choice => review.rows.find(row => row.path === choice.path)?.candidates.some(candidate => candidate.id === choice.variable && candidate.value !== undefined));
  return <Card as="section" variant="outlined" headline="Use existing Figma variables" headlineAs="h3"
    supporting={`${review.collection} · ${review.rows.length} matching tokens. Variable IDs and existing bindings are preserved.`}
    actions={<>
      <Button variant="text" disabled={busy} onClick={cancel}>Cancel connection</Button>
      <Button variant="text" disabled={busy} onClick={refresh}>Refresh review</Button>
      <Button disabled={busy || !ready} loading={busy} onClick={() => apply(choices)}>Apply mappings</Button>
    </>}>
    {review.message && <p className="copy-small tone-supporting">{review.message}</p>}
    <div className="plugin-stack">
      {review.rows.map(row => {
        const choice = choices.find(item => item.path === row.path);
        const candidate = row.candidates.find(item => item.id === choice?.variable);
        const update = (next: Partial<VariableAdoption>) => setChoices(current => current.map(item => item.path === row.path ? { ...item, ...next } : item));
        return <div key={row.path} className="plugin-stack">
          <p className="copy-emphasis code-text">{row.path}</p>
          {row.candidates.length > 1 && <Select label={`Figma variable for ${row.path}`} value={choice?.variable ?? ''} disabled={busy}
            onChange={event => update({ variable: event.target.value, keep: 'source' })}>
            <SelectOption value="">Choose a variable</SelectOption>
            {row.candidates.map(item => <SelectOption key={item.id} value={item.id} disabled={item.value === undefined}>{item.name} · {displayValue(item.value)}</SelectOption>)}
          </Select>}
          {row.problem || candidate?.problem ? <p className="copy-small tone-supporting">{row.problem ?? candidate?.problem}</p> : null}
          {candidate?.value !== undefined && (sameLocalValue(candidate.value, row.source) ? <p className="copy-small tone-supporting">Existing variable and value match.</p> : <>
            <p className="copy-small">Figma: {displayValue(candidate.value)}</p>
            <p className="copy-small">Foundry: {displayValue(row.source)}</p>
            <Select label={`Value for ${row.path}`} value={choice?.keep ?? 'source'} disabled={busy}
              onChange={event => update({ keep: event.target.value === 'figma' ? 'figma' : 'source' })}>
              <SelectOption value="source">Use Foundry value</SelectOption>
              <SelectOption value="figma">Keep Figma value</SelectOption>
            </Select>
          </>)}
        </div>;
      })}
    </div>
  </Card>;
}
