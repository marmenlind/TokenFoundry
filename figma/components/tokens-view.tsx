import { Button, Card, List, ListItemButton, Loading } from '@token-catalog/forge-react';
import { FileInput, Tokens } from '../../editor/icons.tsx';
export function TokensView({ busy, activeAction, canOpenSnapshot, onGoToConnect, onLoadExample, onOpenSnapshot }: {
  busy: boolean; activeAction?: string | undefined; canOpenSnapshot: boolean;
  onGoToConnect: () => void; onLoadExample: () => void; onOpenSnapshot: () => void;
}) {
  return <section className="plugin-section" aria-label="Tokens">
    <Card variant="outlined" headline="Connect to Foundry" supporting="Sync this Figma file with a Foundry project."
      actions={<Button onClick={onGoToConnect}>Connect</Button>} />
    <section className="plugin-group" aria-label="Local options"><h3>Or start locally</h3><List data-variant="segmented">
      <li><ListItemButton leading={<Tokens />} trailing={busy && activeAction === 'load-example' ? <Loading scale={0.5} label="Loading example tokens" /> : undefined}
        supporting="Load sample color and spacing tokens into this file." disabled={!canOpenSnapshot} onClick={onLoadExample}>Load example tokens</ListItemButton></li>
      <li><ListItemButton leading={<FileInput />} supporting="Open a snapshot exported from Foundry for offline editing."
        disabled={!canOpenSnapshot} onClick={onOpenSnapshot}>Open Figma snapshot…</ListItemButton></li>
    </List></section>
  </section>;
}
