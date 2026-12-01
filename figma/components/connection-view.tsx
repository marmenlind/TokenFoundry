import { Button, Card, Disclosure, Divider, TextField } from '@token-catalog/forge-react';
import type { FileContext, PluginWorkspace } from '../ui-types.ts';

export function ConnectionView({
  fileContext, workspace, connected, savedConnection, connectionText, pairing,
  foundryOrigin, onFoundryOriginChange,
  busy, activeAction, nativeBusy, sourceConnectionPending, recovery, unitConflictCount, savedConcept,
  hasBundle, library, libraryCompatible, nativeIssue,
  onStartPairing, onCancelPairing, onConnectionCodeChange, onPullRemote, onForgetConnection,
  onOpenSnapshot, onLoadExample, onOpenPublicEditor, onOpenWorkspace, onGoToChanges, onBuildLibrary,
}: {
  fileContext: FileContext;
  workspace?: PluginWorkspace | undefined;
  connected: boolean;
  savedConnection: string;
  connectionText: string;
  pairing: boolean;
  foundryOrigin: string;
  onFoundryOriginChange: (origin: string) => void;
  busy: boolean;
  activeAction?: string | undefined;
  nativeBusy: boolean;
  sourceConnectionPending?: boolean;
  recovery: boolean;
  unitConflictCount: number;
  savedConcept: boolean;
  hasBundle: boolean;
  library: string;
  libraryCompatible: boolean;
  nativeIssue: string;
  onStartPairing: () => void;
  onCancelPairing: () => void;
  onConnectionCodeChange: (code: string) => void;
  onPullRemote: () => void;
  onForgetConnection: () => void;
  onOpenSnapshot: () => void;
  onLoadExample: () => void;
  onOpenPublicEditor: () => void;
  onOpenWorkspace: () => void;
  onGoToChanges: () => void;
  onBuildLibrary: () => void;
}) {
  const canOpenSnapshot = !busy && !recovery && !unitConflictCount && !savedConcept && workspace?.role !== 'concept';

  return <section className="plugin-section" aria-label="Project">
    <Card
      as="section"
      aria-label="Foundry connection"
      variant="outlined"
      headline={workspace ? 'Foundry project' : 'Connect to Foundry'}
      supporting={
        workspace
          ? `${workspace.name} · ${workspace.role === 'library' ? 'Library' : 'Concept'} · ${connected ? 'Connected' : 'Paused'}`
          : savedConnection
            ? `Saved link to ${savedConnection}. Reconnect to resume syncing.`
            : 'Link this Figma file to a Foundry project to sync token edits.'
      }
      actions={<>
        {!connected && (
          pairing
            ? <Button variant="text" onClick={onCancelPairing}>Cancel pairing</Button>
            : <Button disabled={!fileContext.id || nativeBusy} onClick={onStartPairing}>{savedConnection || workspace ? 'Reconnect' : 'Connect'}</Button>
        )}
        {workspace && <Button variant="outlined" onClick={onOpenWorkspace}>Open in Foundry</Button>}
        {savedConnection && (
          <Button variant="text" color="error" disabled={nativeBusy} onClick={onForgetConnection}>Forget this device</Button>
        )}
      </>}
    >
      {sourceConnectionPending && <div className="plugin-stack">
        <p className="copy-small tone-supporting">Finish or cancel the source switch in Changes before connecting another project.</p>
        <div><Button variant="text" size="small" onClick={onGoToChanges}>Open Changes</Button></div>
      </div>}
      {pairing && <p className="copy-small tone-supporting">Approve the pairing request in Foundry to finish connecting.</p>}
      {workspace?.expires !== undefined && connected && <p className="copy-small tone-supporting">Device access until {new Date(workspace.expires).toLocaleString()}.</p>}
      {workspace?.repository ? <p className="copy-small tone-supporting">Shared with write collaborators on {workspace.repository}.</p> :
        workspace?.access?.kind === 'account' ? <p className="copy-small tone-supporting">Private to the project owner and authorized Figma devices.</p> :
          workspace?.access?.kind === 'anonymous' ? <p className="copy-small tone-supporting">Anonymous cloud copy. Deleted after 30 days without activity; sign in to keep access.</p> : null}
    </Card>

    <div className="plugin-card-group">
      <Disclosure label="Connect with a code">
        <div className="plugin-disclosure-fields">
          <TextField
            label="Foundry connection code"
            disabled={nativeBusy}
            value={connectionText}
            onChange={event => onConnectionCodeChange(event.target.value)}
            supporting="Paste a code from Foundry → Figma."
          />
          <TextField
            label="Foundry URL"
            disabled={pairing || nativeBusy}
            value={foundryOrigin}
            onChange={event => onFoundryOriginChange(event.target.value)}
          />
          <div className="plugin-actions">
            <Button
              loading={nativeBusy && activeAction === 'connect'}
              disabled={nativeBusy || recovery || !!unitConflictCount || !connectionText}
              onClick={onPullRemote}
            >
              {!connected && savedConnection ? 'Reconnect' : 'Connect'}
            </Button>
          </div>
          <Divider />
          <p className="copy-small tone-supporting code-text">Document ID: {fileContext.id || 'Unavailable'}</p>
          {fileContext.fileKey && <p className="copy-small tone-supporting code-text">File key: {fileContext.fileKey}</p>}
        </div>
      </Disclosure>

      <Disclosure label="Offline snapshots">
        <div className="plugin-stack">
          <p className="copy-small tone-supporting">Load the built-in example set or open a Figma snapshot exported from foundry.lindstruct.com.</p>
          <div className="plugin-actions">
            <Button variant="tonal" loading={busy && activeAction === 'load-example'} disabled={!canOpenSnapshot} onClick={onLoadExample}>Load example tokens</Button>
            <Button variant="outlined" disabled={!canOpenSnapshot} onClick={onOpenSnapshot}>Open Figma snapshot…</Button>
            <Button variant="text" onClick={onOpenPublicEditor}>Open foundry.lindstruct.com</Button>
          </div>
        </div>
      </Disclosure>
    </div>

    {hasBundle && library && workspace?.role !== 'concept' && (
      <Disclosure label="Library foundations">
        <div className="plugin-stack">
          <p className="copy-small tone-supporting">
            {libraryCompatible ? 'Syncs Brand and Tone modes, Elevation effect styles, and Roboto preview text styles without changing components.' : `Open the ${library} snapshot to sync library foundations.`}
          </p>
          <div className="plugin-actions">
            <Button
              variant="outlined"
              loading={busy && activeAction === 'build-library'}
              disabled={busy || recovery || !!unitConflictCount || !libraryCompatible || !!nativeIssue}
              onClick={onBuildLibrary}
            >
              Sync foundations
            </Button>
          </div>
        </div>
      </Disclosure>
    )}
  </section>;
}
