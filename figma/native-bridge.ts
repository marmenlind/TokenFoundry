import {
  cleanFoundryOrigin,
  type DocumentLockState,
  type LocalActionState,
  type PluginState,
} from './plugin-state.ts';
import { randomToken } from './ui-types.ts';

export interface MutateNativeOptions {
  background?: boolean;
  local?: boolean;
  action?: string;
  lock?: Omit<DocumentLockState, 'action'> & { action?: string };
}

export interface NativeBridge {
  uiClient: string;
  send: (message: Record<string, unknown>) => void;
  openPublicEditor: () => void;
  openFoundryWorkspace: () => void;
  setBusy: (next: boolean, action?: string) => void;
  setDocumentLock: (lock: DocumentLockState | undefined) => void;
  setLocalAction: (action: LocalActionState | undefined) => void;
  updateProgress: (message: string, done?: number, total?: number) => void;
  releaseNativeWaiters: () => void;
  waitForNative: (generation: number) => Promise<void>;
  mutateNative: (
    payload: Record<string, unknown> & { type: string },
    options?: MutateNativeOptions,
  ) => void;
  settleNative: (data: Record<string, unknown>) => boolean;
  invalidateSync: () => void;
}

export function createNativeBridge(state: PluginState): NativeBridge {
  const uiClient = randomToken();

  function send(message: Record<string, unknown>) {
    parent.postMessage({ pluginMessage: { ...message, client: uiClient, acceptDelta: true } }, '*');
  }

  function setDocumentLock(lock: DocumentLockState | undefined) {
    state.documentLock = lock;
    if (lock) {
      state.localAction = undefined;
      state.busy = true;
      state.activeAction = lock.action;
    } else if (!state.localAction) {
      state.busy = false;
      state.activeAction = undefined;
      state.progressDetail = undefined;
    }
  }

  function setLocalAction(action: LocalActionState | undefined) {
    state.localAction = action;
    if (action) {
      if (!state.documentLock) {
        state.busy = false;
        state.activeAction = action.id;
      }
    } else if (!state.documentLock) {
      state.busy = false;
      state.activeAction = undefined;
      state.progressDetail = undefined;
    }
  }

  function setBusy(next: boolean, action?: string) {
    if (next) {
      state.busy = true;
      if (action !== undefined) state.activeAction = action;
    } else {
      state.busy = false;
      state.documentLock = undefined;
      state.localAction = undefined;
      state.activeAction = undefined;
      state.progressDetail = undefined;
    }
  }

  function updateProgress(message: string, done?: number, total?: number) {
    state.message = message;
    const progressValue =
      done !== undefined && total && total > 0
        ? Math.max(0, Math.min(100, Math.round((done / total) * 100)))
        : undefined;
    state.progressDetail = {
      message,
      ...(progressValue !== undefined ? { value: progressValue } : {}),
    };
    if (state.localAction) {
      state.localAction = {
        ...state.localAction,
        phase: message,
        ...(done !== undefined ? { done } : {}),
        ...(total !== undefined ? { total } : {}),
      };
    }
    if (state.documentLock) {
      state.documentLock = {
        ...state.documentLock,
        phase: message,
        ...(done !== undefined ? { done } : {}),
        ...(total !== undefined ? { total } : {}),
      };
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
    options?: MutateNativeOptions,
  ) {
    const serial = ++state.nativeSerial;
    state.nativeOperation = { serial, generation: state.syncOrder.current(), type: payload.type };
    if (options?.background) {
      state.nativeBusy = false;
    } else if (options?.local) {
      state.nativeBusy = false;
      const actionId = options.action ?? payload.type;
      setLocalAction({
        id: actionId,
        label: state.localAction?.id === actionId ? state.localAction.label : 'Updating Figma',
        ...(state.localAction?.id === actionId && state.localAction.phase
          ? { phase: state.localAction.phase }
          : {}),
      });
    } else if (options?.lock) {
      state.nativeBusy = true;
      setDocumentLock({
        ...options.lock,
        action: options.lock.action ?? options.action ?? payload.type,
      });
    } else {
      state.nativeBusy = true;
      setBusy(true, options?.action);
    }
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
      if ((state.busy || state.localAction || state.documentLock) && !state.syncing) setBusy(false);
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
    state.polling = false;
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
    setDocumentLock,
    setLocalAction,
    updateProgress,
    releaseNativeWaiters,
    waitForNative,
    mutateNative,
    settleNative,
    invalidateSync,
  };
}
