import type { NativeCollectionInfo } from '../../integrations/figma/native-mapping.ts';
import { createTextField } from './fields.ts';
import {
  clear,
  createButton,
  createCard,
  createDisclosure,
  createDivider,
  el,
} from './primitives.ts';
import type { FileContext, PluginWorkspace } from '../ui-types.ts';

export interface ConnectionViewProps {
  fileContext: FileContext;
  workspace?: PluginWorkspace | undefined;
  connected: boolean;
  savedConnection: string;
  connectionText: string;
  pairing: boolean;
  foundryOrigin: string;
  onFoundryOriginChange: (origin: string) => void;
  busy: boolean;
  locked?: boolean;
  activeAction?: string | undefined;
  nativeBusy: boolean;
  sourceConnectionPending?: boolean;
  recovery: boolean;
  unitConflictCount: number;
  savedConcept: boolean;
  hasBundle: boolean;
  nativeCollections: readonly NativeCollectionInfo[];
  library: string;
  libraryCompatible: boolean;
  nativeIssue: string;
  onStartPairing: () => void;
  onCancelPairing: () => void;
  onConnectionCodeChange: (code: string) => void;
  onPullRemote: () => void;
  onForgetConnection: () => void;
  onImportFromFigma: () => void;
  onOpenSnapshot: () => void;
  onLoadExample: () => void;
  onOpenPublicEditor: () => void;
  onOpenWorkspace: () => void;
  onGoToChanges: () => void;
  onBuildLibrary: () => void;
}

export interface ConnectionViewHandle {
  element: HTMLElement;
  update: (props: ConnectionViewProps) => void;
}

export function createConnectionView(initial: ConnectionViewProps): ConnectionViewHandle {
  let latest = initial;

  const root = el('section', { class: 'plugin-section', 'aria-label': 'Project' });
  const cardSlot = el('div', { class: 'plugin-stack' });
  const codeFields = el('div', { class: 'plugin-disclosure-fields' });

  const codeField = createTextField({
    label: 'Foundry connection code',
    disabled: initial.locked === true || initial.nativeBusy,
    value: initial.connectionText,
    supporting: 'Paste a code from Foundry → Figma.',
    onChange: value => latest.onConnectionCodeChange(value),
  });
  const originField = createTextField({
    label: 'Foundry URL',
    disabled: initial.pairing || initial.locked === true || initial.nativeBusy,
    value: initial.foundryOrigin,
    onChange: value => latest.onFoundryOriginChange(value),
  });
  const codeActions = el('div', { class: 'plugin-actions' });
  const docIdEl = el('p', { class: 'copy-small tone-supporting code-text' });
  const fileKeyEl = el('p', { class: 'copy-small tone-supporting code-text' });

  codeFields.append(
    codeField.root,
    originField.root,
    codeActions,
    createDivider(),
    docIdEl,
    fileKeyEl,
  );
  const codeDisclosure = createDisclosure({
    label: 'Connect with a code',
    content: [codeFields],
  });

  const snapshotActions = el('div', { class: 'plugin-actions' });
  const snapshotDisclosure = createDisclosure({
    label: 'Offline snapshots',
    content: [
      el(
        'div',
        { class: 'plugin-stack' },
        el(
          'p',
          { class: 'copy-small tone-supporting' },
          'Load the built-in example set or open a Figma snapshot exported from foundry.lindstruct.com.',
        ),
        snapshotActions,
      ),
    ],
  });

  const libraryText = el('p', { class: 'copy-small tone-supporting' });
  const libraryActions = el('div', { class: 'plugin-actions' });
  const libraryDisclosure = createDisclosure({
    label: 'Library foundations',
    content: [el('div', { class: 'plugin-stack' }, libraryText, libraryActions)],
  });

  root.append(
    cardSlot,
    el('div', { class: 'plugin-card-group' }, codeDisclosure, snapshotDisclosure),
    libraryDisclosure,
  );

  function update(props: ConnectionViewProps) {
    latest = props;
    const isLocked = props.locked === true || props.busy;
    const canOpenSnapshot =
      !isLocked &&
      !props.recovery &&
      !props.unitConflictCount &&
      !props.savedConcept &&
      props.workspace?.role !== 'concept';

    const cardContent = [
      props.sourceConnectionPending
        ? el(
            'div',
            { class: 'plugin-stack' },
            el(
              'p',
              { class: 'copy-small tone-supporting' },
              'Finish or cancel the source switch in Changes before connecting another project.',
            ),
            el(
              'div',
              undefined,
              createButton({
                variant: 'text',
                size: 'small',
                label: 'Open Changes',
                onClick: () => latest.onGoToChanges(),
              }),
            ),
          )
        : undefined,
      props.pairing
        ? el(
            'p',
            { class: 'copy-small tone-supporting' },
            'Approve the pairing request in Foundry to finish connecting.',
          )
        : undefined,
      props.workspace?.expires !== undefined && props.connected
        ? el(
            'p',
            { class: 'copy-small tone-supporting' },
            `Device access until ${new Date(props.workspace.expires).toLocaleString()}.`,
          )
        : undefined,
      props.workspace?.repository
        ? el(
            'p',
            { class: 'copy-small tone-supporting' },
            `Shared with write collaborators on ${props.workspace.repository}.`,
          )
        : props.workspace?.access?.kind === 'account'
          ? el(
              'p',
              { class: 'copy-small tone-supporting' },
              'Private to the project owner and authorized Figma devices.',
            )
          : props.workspace?.access?.kind === 'anonymous'
            ? el(
                'p',
                { class: 'copy-small tone-supporting' },
                'Anonymous cloud copy. Deleted after 30 days without activity; sign in to keep access.',
              )
            : undefined,
    ];

    const cardActions = [
      !props.connected
        ? props.pairing
          ? createButton({
              variant: 'text',
              label: 'Cancel pairing',
              onClick: () => latest.onCancelPairing(),
            })
          : createButton({
              label: props.savedConnection || props.workspace ? 'Reconnect' : 'Connect',
              disabled: !props.fileContext.id || isLocked,
              onClick: () => latest.onStartPairing(),
            })
        : undefined,
      props.workspace
        ? createButton({
            variant: 'outlined',
            label: 'Open in Foundry',
            onClick: () => latest.onOpenWorkspace(),
          })
        : undefined,
      props.savedConnection
        ? createButton({
            variant: 'text',
            color: 'error',
            label: 'Forget this device',
            disabled: isLocked,
            onClick: () => latest.onForgetConnection(),
          })
        : undefined,
    ];

    clear(cardSlot);
    cardSlot.appendChild(
      createCard({
        as: 'section',
        ariaLabel: 'Foundry connection',
        variant: 'outlined',
        headline: props.workspace ? 'Foundry project' : 'Connect to Foundry',
        supporting: props.workspace
          ? `${props.workspace.name} · ${props.workspace.role === 'library' ? 'Library' : 'Concept'} · ${props.connected ? 'Connected' : 'Paused'}`
          : props.savedConnection
            ? `Saved link to ${props.savedConnection}. Reconnect to resume syncing.`
            : props.hasBundle
              ? 'Create a new Foundry project from this file, or link an existing Foundry project.'
              : 'Link this Figma file to a Foundry project to sync token edits.',
        content: cardContent,
        actions: cardActions,
      }),
    );

    if (codeField.input.value !== props.connectionText) {
      codeField.input.value = props.connectionText;
    }
    codeField.input.disabled = isLocked;
    if (isLocked) codeField.root.setAttribute('data-disabled', '');
    else codeField.root.removeAttribute('data-disabled');

    if (originField.input.value !== props.foundryOrigin) {
      originField.input.value = props.foundryOrigin;
    }
    const originDisabled = props.pairing || isLocked;
    originField.input.disabled = originDisabled;
    if (originDisabled) originField.root.setAttribute('data-disabled', '');
    else originField.root.removeAttribute('data-disabled');

    clear(codeActions);
    codeActions.appendChild(
      createButton({
        label: !props.connected && props.savedConnection ? 'Reconnect' : 'Connect',
        loading: isLocked && props.activeAction === 'connect',
        disabled:
          isLocked ||
          props.recovery ||
          Boolean(props.unitConflictCount) ||
          !props.connectionText,
        onClick: () => latest.onPullRemote(),
      }),
    );

    docIdEl.textContent = `Document ID: ${props.fileContext.id || 'Unavailable'}`;
    if (props.fileContext.fileKey) {
      fileKeyEl.textContent = `File key: ${props.fileContext.fileKey}`;
      fileKeyEl.hidden = false;
    } else {
      fileKeyEl.textContent = '';
      fileKeyEl.hidden = true;
    }

    const totalNativeVariables = props.nativeCollections.reduce((sum, col) => sum + (col.variableCount ?? 0), 0);
    clear(snapshotActions);
    snapshotActions.append(
      ...(!props.hasBundle && totalNativeVariables > 0
        ? [
            createButton({
              variant: 'filled',
              label: 'Start from Figma variables',
              loading: props.busy && props.activeAction === 'import-figma',
              disabled: !canOpenSnapshot,
              onClick: () => latest.onImportFromFigma(),
            }),
          ]
        : []),
      createButton({
        variant: 'tonal',
        label: 'Load example tokens',
        loading: props.busy && props.activeAction === 'load-example',
        disabled: !canOpenSnapshot,
        onClick: () => latest.onLoadExample(),
      }),
      createButton({
        variant: 'outlined',
        label: 'Open Figma snapshot…',
        disabled: !canOpenSnapshot,
        onClick: () => latest.onOpenSnapshot(),
      }),
      createButton({
        variant: 'text',
        label: 'Open foundry.lindstruct.com',
        onClick: () => latest.onOpenPublicEditor(),
      }),
    );

    const showLibrary = Boolean(props.hasBundle && props.library && props.workspace?.role !== 'concept');
    libraryDisclosure.hidden = !showLibrary;
    if (showLibrary) {
      libraryText.textContent = props.libraryCompatible
        ? 'Syncs Brand and Tone modes, Elevation effect styles, and Roboto preview text styles without changing components.'
        : `Open the ${props.library} snapshot to sync library foundations.`;
      clear(libraryActions);
      libraryActions.appendChild(
        createButton({
          variant: 'outlined',
          label: 'Sync foundations',
          loading: props.busy && props.activeAction === 'build-library',
          disabled:
            props.busy ||
            props.recovery ||
            Boolean(props.unitConflictCount) ||
            !props.libraryCompatible ||
            Boolean(props.nativeIssue),
          onClick: () => latest.onBuildLibrary(),
        }),
      );
    }
  }

  update(initial);
  return { element: root, update };
}
