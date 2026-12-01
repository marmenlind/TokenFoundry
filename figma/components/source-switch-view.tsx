import { useState } from 'react';
import { Button, Card, IconButton, List, ListItemButton } from '@token-catalog/forge-react';
import { ActionDialog } from '../../editor/components/ui/dialog.tsx';
import { ArrowRightLeft, Download, Pencil, DesktopCloud, Trash2 } from '../../editor/icons.tsx';
export function SourceSwitchView({ current, destination, dirty, unfinished, canSave, busy, choose, cancel, download, reviewForms }: {
  current: string; destination: string; dirty: boolean; unfinished: number; canSave: boolean; busy: boolean;
  choose: (mode: 'save' | 'carry' | 'discard') => void; cancel: () => void; download: () => void; reviewForms: () => void;
}) {
  const [choice, setChoice] = useState<'save' | 'carry' | 'discard'>(), [confirmDiscard, setConfirmDiscard] = useState(false);
  function proceed() { if (choice === 'discard' && dirty) setConfirmDiscard(true); else choose(choice ?? 'discard'); }
  return <>
    <Card as="section" variant="outlined" aria-label="Review source connection" headline={'Switch to ' + destination} supporting={'Current source: ' + current}
      actions={<><IconButton label="Download current source" size="small" disabled={busy || !!unfinished} onClick={download}><Download /></IconButton><Button variant="text" disabled={busy} onClick={cancel}>Cancel</Button><Button disabled={busy || dirty && !choice} onClick={proceed}>Switch</Button></>}>
      {dirty && <List data-variant="segmented" aria-label="Pending edits">
        <li><ListItemButton leading={<DesktopCloud />} disabled={busy || !canSave} aria-pressed={choice === 'save'} data-selected={choice === 'save'} supporting={canSave ? 'Save applied edits to ' + current + ', then switch.' : unfinished ? 'Finish the unfinished edits first.' : 'The current source needs a writable Foundry connection.'} onClick={() => setChoice('save')}>Save</ListItemButton></li>
        <li><ListItemButton leading={<ArrowRightLeft />} disabled={busy} aria-pressed={choice === 'carry'} data-selected={choice === 'carry'} supporting={'Carry applied edits and unfinished drafts into ' + destination + '. Review conflicting definitions first.'} onClick={() => setChoice('carry')}>Carry edits</ListItemButton></li>
        <li><ListItemButton leading={<Trash2 />} disabled={busy} aria-pressed={choice === 'discard'} data-selected={choice === 'discard'} supporting={'Discard applied edits and unfinished drafts in this file. Load ' + destination + '.'} onClick={() => setChoice('discard')}>Discard</ListItemButton></li>
      </List>}
      {!!unfinished && <List data-variant="segmented"><li><ListItemButton leading={<Pencil />} supporting="Finish or reset these drafts before saving or downloading." onClick={reviewForms}>{unfinished} {unfinished === 1 ? 'unfinished edit' : 'unfinished edits'}</ListItemButton></li></List>}
    </Card>
    <ActionDialog open={confirmDiscard} title="Discard edits and switch?" onOpenChange={setConfirmDiscard} description={'Applied source edits and unfinished drafts in this file will be discarded. ' + destination + ' will be loaded.'} actions={<><Button variant="text" onClick={() => setConfirmDiscard(false)}>Cancel</Button><Button color="error" onClick={() => { setConfirmDiscard(false); choose('discard'); }}>Discard and switch</Button></>} />
  </>;
}
