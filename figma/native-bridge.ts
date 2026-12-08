import { cleanFoundryOrigin, type PluginState } from './plugin-state.ts';
import { randomToken } from './ui-types.ts';

export interface NativeBridge {
  uiClient: string;
  send: (message: Record<string, unknown>) => void;
  openPublicEditor: () => void;
  openFoundryWorkspace: () => void;
  setBusy: (next: boolean, action?: string) => void;
  releaseNativeWaiters: () => void;
  waitForNative: (generation: number) => Promise<void>;
  mutateNative: (
    payload: Record<string, unknown> & { type: string },
    options?: { background?: boolean; action?: string },
  ) => void;
  settleNative: (data: Record<string, unknown>) => boolean;
  invalidateSync: () => void;
}

export function createNativeBridge(state: PluginState): NativeBridge {
  const uiClient = randomToken();

  function send(message: Record<string, unknown>) {
    parent.postMessage({ pluginMessage: { ...message, client: uiClient } }, '*');
  }

  function setBusy(next: boolean, action?: string) {
    state.busy = next;
    if (next) {
      if (action !== undefined) state.activeAction = action;
    } else {
      state.activeAction = undefined;
      state.progressDetail = undefined;
    }
  }

  function releaseNativeWaiters() {
    const waiting = state.nativeWaiters;
    state.nativeWaiters = [];
    waiting.forEach(resolve => resolve());
  }

  async function waitForNative(generation: number): Promise<void> {
    state.syncOrder.assert(generation);
    if (state.nativeOperation) {
      await new Promise<void>(resolve => {
        state.nativeWaiters.push(resolve);
      });
      return waitForNative(generation);
    }
  }

  function mutateNative(
    payload: Record<string, unknown> & { type: string },
    options?: { background?: boolean; action?: string },
  ) {
    const serial = ++state.nativeSerial;
    state.nativeOperation = { serial, generation: state.syncOrder.current(), type: payload.type };
    state.nativeBusy = true;
    if (!options?.background) setBusy(true, options?.action);
    send({ ...payload, serial });
  }

  function settleNative(data: Record<string, unknown>): boolean {
    const operation = state.nativeOperation;
    if (!operation) return data['serial'] === undefined;
    if (data['request'] !== undefined && data['request'] !== operation.type) return false;
    if (data['serial'] !== operation.serial) return false;
    state.nativeOperation = undefined;
    state.nativeBusy = false;
    queueMicrotask(releaseNativeWaiters);
    if (!state.syncOrder.active(operation.generation)) {
      if (state.busy && !state.syncing) setBusy(false);
      return false;
    }
    return true;
  }

  function invalidateSync() {
    state.syncOrder.begin();
    releaseNativeWaiters();
    state.proposalIntent = undefined;
    state.retryConnection = undefined;
    state.resumeRequired = false;
    state.pendingSourceForm = undefined;
    state.sourceConnection = undefined;
    state.pairing = undefined;
    state.syncing = false;
    state.nativeBusy = false;
    if (!state.nativeOperation) setBusy(false);
  }

  return {
    uiClient,
    send,
    openPublicEditor: () => {
      send({ type: 'open-public-editor' });
    },
    openFoundryWorkspace: () => {
      if (state.workspace) {
        send({ type: 'open-workspace', id: state.workspace.id, origin: cleanFoundryOrigin(state) });
      }
    },
    setBusy,
    releaseNativeWaiters,
    waitForNative,
    mutateNative,
    settleNative,
    invalidateSync,
  };
}
