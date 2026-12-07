import { SharedWorkspaceStore, WorkspaceRegistry } from '../worker/workspace.ts';
import type { WorkspaceNamespace } from '../worker/workspace.ts';

export function createNamespace(registry = false, index?: WorkspaceNamespace, transport?: typeof fetch): WorkspaceNamespace {
  const instances = new Map<string, SharedWorkspaceStore | WorkspaceRegistry>();
  return {
    idFromName: name => name,
    get: name => {
      if (typeof name !== 'string') throw new Error('Invalid workspace identity.');
      const previous = instances.get(name);
      if (previous) return previous;
      const values = new Map<string, unknown>();
      let sequence = Promise.resolve();
      const state = {
        storage: {
          get: (key: string) => Promise.resolve(structuredClone(values.get(key))),
          put: (key: string, value: unknown) => {
            values.set(key, structuredClone(value));
            return Promise.resolve();
          },
          delete: (key: string) => Promise.resolve(values.delete(key)),
          deleteAll: () => {
            values.clear();
            return Promise.resolve();
          },
        },
        blockConcurrencyWhile: <T>(action: () => Promise<T>) => {
          const next = sequence.then(action);
          sequence = next.then(() => undefined, () => undefined);
          return next;
        },
      };
      const instance = registry
        ? new WorkspaceRegistry(state)
        : new SharedWorkspaceStore(state, index ? { WORKSPACE_INDEX: index } : {}, transport);
      instances.set(name, instance);
      return instance;
    },
  };
}
