import { figmaIcon, iconDesktopCloud } from './icons.ts';
import { el, type Child } from './primitives.ts';

function indicator(
  service: string,
  label: string,
  message: string,
  state: 'good' | 'pending' | 'bad',
  icon: Child,
): HTMLSpanElement {
  return el(
    'span',
    {
      class: 'plugin-sync-status',
      'data-service': service,
      'data-status': state,
      title: `${label}\n${message}`,
    },
    icon,
    el('span', { class: 'plugin-status-light', 'aria-hidden': 'true' }),
    el('span', { class: 'sr-only' }, `${label}. ${message}`),
  );
}

export interface SyncStatusProps {
  hasFigma: boolean;
  hasSnapshot: boolean;
  connected: boolean;
  offline: boolean;
  busy?: boolean;
  nativeBusy?: boolean;
  remoteBusy?: boolean;
  changed: number;
  forms: number;
  nativeAttention: string;
  sourceAttention: boolean;
  projectionAttention?: string;
}

export function renderSyncStatus(props: SyncStatusProps): HTMLOutputElement {
  const {
    hasFigma,
    hasSnapshot,
    connected,
    offline,
    busy = false,
    nativeBusy = busy,
    remoteBusy = busy,
    changed,
    forms,
    nativeAttention,
    sourceAttention,
    projectionAttention = '',
  } = props;
  const local = changed ? `${changed} local ${changed === 1 ? 'change' : 'changes'}` : forms ? 'Unfinished edits' : '';
  const nativeMessage = !hasFigma
    ? 'Waiting for Figma'
    : nativeAttention || projectionAttention || (nativeBusy ? 'Updating Figma…' : local || (hasSnapshot ? 'Up to date' : 'Connected'));
  const nativeState = !hasFigma ? 'bad' : nativeAttention || projectionAttention || nativeBusy || local ? 'pending' : 'good';
  const remoteMessage = offline
    ? 'Offline'
    : !connected
      ? remoteBusy
        ? 'Connecting…'
        : 'Not connected'
      : nativeAttention || sourceAttention
        ? 'Changes need review'
        : remoteBusy
          ? 'Syncing…'
          : local
            ? 'Changes waiting to sync'
            : 'Up to date';
  const remoteState = offline || !connected ? 'bad' : nativeAttention || sourceAttention || remoteBusy || local ? 'pending' : 'good';
  return el(
    'output',
    { class: 'plugin-sync-indicators', 'aria-live': 'polite' },
    indicator('figma', 'Figma', nativeMessage, nativeState, figmaIcon(true)),
    indicator('workspace', 'Cloud', remoteMessage, remoteState, iconDesktopCloud(18)),
  );
}
