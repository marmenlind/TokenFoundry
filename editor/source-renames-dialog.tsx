import { useState } from 'react';
import { Button, Select, SelectOption } from '@token-catalog/forge-react';
import { ActionDialog } from './components/ui/dialog.tsx';
import type { SourceRename, SourceRenameChoice } from '../lib/source-renames.ts';

export function SourceRenamesDialog({ questions, choices, busy, close, apply, change }: {
  questions: readonly SourceRename[]; choices: readonly SourceRenameChoice[]; busy: boolean;
  close: () => void; apply: (choices: SourceRenameChoice[]) => void; change: (choices: SourceRenameChoice[]) => void;
}) {
  const [selected, setSelected] = useState(() => choices.filter(choice => questions.some(question => question.id === choice.id)));
  return <ActionDialog open busy={busy} title="Review source moves" description="Match moved files before merging their edits and updating references."
    onOpenChange={open => { if (!open && !busy) close(); }}>
    <div className="grid gap-space200">{questions.map(question => <Select key={question.id} label={question.from} disabled={busy}
      value={selected.find(choice => choice.id === question.id)?.to ?? '__choose__'} onChange={event => {
        const next = [...selected.filter(choice => choice.id !== question.id), { id: question.id, to: event.target.value }];
        setSelected(next); change(next);
      }}>
      <SelectOption value="__choose__" disabled>Choose a file</SelectOption>
      {question.separate && <SelectOption value="">Treat as deleted</SelectOption>}
      {question.candidates.map(path => <SelectOption key={path} value={path}>{path}</SelectOption>)}
    </Select>)}
      <div className="flex justify-end gap-space100"><Button variant="text" disabled={busy} onClick={close}>Cancel</Button>
        <Button disabled={busy || questions.some(question => !selected.some(choice => choice.id === question.id))} onClick={() => apply(selected)}>Review changes</Button></div>
    </div>
  </ActionDialog>;
}
