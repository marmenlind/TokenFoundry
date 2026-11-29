import { useState } from 'react';
import { Button, Card, Disclosure, Divider, TextField } from '@token-catalog/forge-react';
import type { FileContext, PluginWorkspace } from '../ui-types.ts';

export function ConnectionView({
  fileContext, workspace, connected, savedConnection, connectionText, pairing,
  foundryOrigin, onFoundryOriginChange,
  busy, activeAction, nativeBusy, recovery, unitConflictCount, savedConcept, formsReady, formCount,
  hasBundle, library, libraryCompatible, nativeIssue,
  onStartPairing, onCancelPairing, onConnectionCodeChange, onPullRemote, onForgetConnection,
  onOpenSnapshot, onLoadExample, onOpenPublicEditor, onOpenTokenForms, onDownloadForms, onOpenWorkspace, onBuildLibrary,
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
  recovery: boolean;
  unitConflictCount: number;
  savedConcept: boolean;
  formsReady: boolean;
  formCount: number;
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
  onOpenTokenForms: () => void;
  onDownloadForms: () => void;
  onOpenWorkspace: () => void;
  onBuildLibrary: () => void;
}) {
  const [originDraft, setOriginDraft] = useState(foundryOrigin);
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
          <Button variant="text" disabled={nativeBusy} onClick={onForgetConnection}>Forget this device</Button>
        )}
      </>}
    >
      {pairing && <p className="copy-small tone-supporting">Approve the pairing request in Foundry to finish connecting.</p>}
      {workspace?.expires !== undefined && connected && <p className="copy-small tone-supporting">Device access until {new Date(workspace.expires).toLocaleString()}.</p>}
      <p className="copy-small tone-supporting">Each device connects separately. Closing the plugin pauses sync; the linked file and project remain.</p>
      {workspace?.repository ? <p className="copy-small tone-supporting">Shared with writers to {workspace.repository} on GitHub.</p> :
        workspace?.access?.kind === 'account' ? <p className="copy-small tone-supporting">Private to the project owner and authorized Figma devices.</p> :
          workspace?.access?.kind === 'anonymous' ? <p className="copy-small tone-supporting">Anonymous cloud copy. Deleted after 30 days without activity; browser sign-in is required to retain access.</p> : null}
    </Card>

    <section className="plugin-group" aria-label="Manual link and files">
      <h3 className="plugin-section-heading">Manual link and files</h3>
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
              value={originDraft}
              onChange={event => {
                setOriginDraft(event.target.value);
                onFoundryOriginChange(event.target.value);
              }}
              supporting="Used when connecting to Foundry."
            />
            <div className="plugin-actions">
              <Button
                loading={nativeBusy && activeAction === 'connect'}
                disabled={nativeBusy || recovery || !!unitConflictCount || !connectionText}
                onClick={onPullRemote}
              >
                {connected ? 'Pull source changes' : savedConnection ? 'Reconnect' : 'Connect'}
              </Button>
            </div>
            <Divider />
            <p className="copy-small tone-supporting code-text">Document ID: {fileContext.id || 'Unavailable'}</p>
            {fileContext.fileKey && <p className="copy-small tone-supporting code-text">File key: {fileContext.fileKey}</p>}
          </div>
        </Disclosure>

        <Disclosure label="Offline Figma snapshots and edits">
          <div className="plugin-stack">
            <p className="copy-small tone-supporting">Load the built-in example set or export a Figma snapshot from foundry.lindstruct.com.</p>
            <div className="plugin-actions">
              <Button variant="tonal" loading={busy && activeAction === 'load-example'} disabled={!canOpenSnapshot} onClick={onLoadExample}>Load example tokens</Button>
              <Button variant="outlined" disabled={!canOpenSnapshot} onClick={onOpenSnapshot}>Open Figma snapshot…</Button>
              <Button variant="text" onClick={onOpenPublicEditor}>Open foundry.lindstruct.com</Button>
              <Button variant="text" disabled={!formsReady} onClick={onOpenTokenForms}>Open token edit copy…</Button>
              {formCount > 0 && <Button variant="text" onClick={onDownloadForms}>Download token edits</Button>}
            </div>
          </div>
        </Disclosure>
      </div>
    </section>

    {hasBundle && library && workspace?.role !== 'concept' && (
      <Disclosure label="Library maintenance">
        <div className="plugin-stack">
          <p className="copy-small tone-supporting">
            {libraryCompatible ? 'Syncs Brand and Tone modes, Elevation effect styles, and Roboto preview text styles without modifying components.' : `Open the ${library} snapshot to sync library foundations.`}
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
