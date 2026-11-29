import { useState } from 'react';
import { Button, Card, Select, SelectOption, TextField } from '@token-catalog/forge-react';
import { ActionDialog } from './components/ui/dialog.tsx';
import type { Workspace, SourceImportChoice } from '../lib/workspace.ts';
import { projectFile, projectRoot } from '../lib/project.ts';

type Choice = SourceImportChoice;
export function AddSourcesDialog({ current, incoming, close, apply }: {
  current: Workspace; incoming: Workspace; close: () => void; apply: (choices: ReadonlyMap<string, Choice>) => void;
}) {
  const [choices, setChoices] = useState(new Map<string, Choice>());
  const files = incoming.files.filter(file => file.path !== projectFile);
  const collisions = files.filter(file => current.files.some(source => source.path === file.path && source.text !== file.text));
  function remember(path: string, choice: Choice) {
    setChoices(previous => new Map(previous).set(path, choice));
  }
  return <ActionDialog open title="Add token sources" onOpenChange={open => { if (!open) close(); }}
    description="Keep source files separate. Equivalent token definitions share one logical view and retain their source files.">
    <div className="grid gap-space150">
      {files.map(file => {
        const existing = current.files.find(source => source.path === file.path);
        const choice = choices.get(file.path);
        const renamed = typeof choice === 'object';
        return <Card key={file.path} variant="outlined" as="section" headline={file.path} headlineAs="h3"
          supporting={existing?.text === file.text ? 'Identical file — skipped' : existing ? 'A different file already uses this path.' : 'New source file'}>
          {existing && existing.text !== file.text && <Select label={'Import ' + file.path} value={renamed ? 'rename' : choice ?? ''} onChange={event => {
            const value = event.target.value;
            if (value === 'merge' || value === 'skip') remember(file.path, value);
            else if (value === 'rename') {
              const prefix = projectRoot(current.files);
              remember(file.path, { path: prefix + 'imported/' + file.path.slice(prefix.length) });
            }
          }}>
            <SelectOption value="" disabled>Choose an action</SelectOption>
            <SelectOption value="skip">Skip</SelectOption><SelectOption value="merge">Merge tokens</SelectOption><SelectOption value="rename">Use another path</SelectOption>
          </Select>}
          {renamed && <TextField label={'New path for ' + file.path} value={choice.path} onChange={event => remember(file.path, { path: event.target.value })} />}
        </Card>;
      })}
      <div className="flex justify-end gap-space100"><Button variant="text" onClick={close}>Cancel</Button>
        <Button disabled={collisions.some(file => !choices.has(file.path))} onClick={() => apply(choices)}>Review import</Button></div>
    </div>
  </ActionDialog>;
}
