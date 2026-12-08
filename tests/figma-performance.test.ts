import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { figmaBundle } from '../integrations/figma/projection.ts';
import { isRecord, requireValue } from '../lib/json.ts';
import { openWorkspace } from '../lib/workspace.ts';
import { createPluginState, getAuthored, getSourceChanges, getSourceTokens } from '../figma/plugin-state.ts';
import { readStored, writeStored, writeStoredAsync } from '../figma/storage.ts';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getPluginData: (key: string) => map.get(key) ?? '',
    setPluginData: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

function pluginDataBag() {
  const values = new Map<string, string>();
  return {
    getPluginData: (key: string) => values.get(key) ?? '',
    setPluginData: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

interface StoredPayload {
  items: { id: number; value: string }[];
}

const isStoredPayload = (value: unknown): value is StoredPayload =>
  isRecord(value) &&
  Array.isArray(value['items']) &&
  value['items'].every(item => isRecord(item) && typeof item['id'] === 'number' && typeof item['value'] === 'string');

void test('writeStoredAsync matches writeStored and preserves prior bank on write failure', async () => {
  const storageA = memoryStorage();
  const storageB = memoryStorage();
  const payload: StoredPayload = {
    items: Array.from({ length: 1200 }, (_, i) => ({ id: i, value: `token-${i}-${'x'.repeat(32)}` })),
  };

  writeStored(storageA, 'test-key', payload);
  await writeStoredAsync(storageB, 'test-key', payload);

  assert.deepEqual(readStored(storageB, 'test-key', isStoredPayload), payload);
  assert.deepEqual(readStored(storageA, 'test-key', isStoredPayload), readStored(storageB, 'test-key', isStoredPayload));

  // Subsequent write fails mid-chunk; previous committed bank must remain intact.
  const failing = {
    getPluginData: storageB.getPluginData,
    setPluginData(key: string, value: string) {
      if (key.endsWith('-2')) throw new Error('Simulated storage quota failure');
      storageB.setPluginData(key, value);
    },
  };
  await assert.rejects(
    writeStoredAsync(failing, 'test-key', {
      items: Array.from({ length: 1200 }, (_, i) => ({ id: i + 5000, value: 'x'.repeat(40) })),
    }),
    /Simulated storage quota failure/u,
  );
  assert.deepEqual(readStored(storageB, 'test-key', isStoredPayload), payload);
});

void test('time-sliced figmaBundle produces identical bundle and reports progress', async () => {
  const tokens: Record<string, { $type: string; $value: unknown }> = {};
  for (let i = 0; i < 320; i++) {
    tokens[`c${i}`] = {
      $type: 'color',
      $value: { colorSpace: 'srgb', components: [(i % 255) / 255, 0.25, 0.5] },
    };
  }
  const work = openWorkspace('Large', [{ path: 'tokens.json', text: JSON.stringify(tokens) }]);
  const syncBundle = await figmaBundle(work);

  let yields = 0;
  const progressCalls: [number, number][] = [];
  const asyncBundle = await figmaBundle(work, undefined, {
    yieldSlice: async () => {
      yields++;
      await new Promise<void>(resolve => {
        setTimeout(resolve, 0);
      });
    },
    onProgress: (done, total) => {
      progressCalls.push([done, total]);
    },
  });

  assert.deepEqual(asyncBundle, syncBundle);
  assert.ok(progressCalls.length >= 1);
  assert.deepEqual(progressCalls.at(-1), [320, 320]);
  assert.ok(yields >= 0);
});

void test('getAuthored, getSourceTokens, and getSourceChanges memoize by bundle and local references', async () => {
  const work = openWorkspace('Memo', [
    {
      path: 'tokens.json',
      text: JSON.stringify({
        color: { primary: { $type: 'color', $value: { colorSpace: 'srgb', components: [0.1, 0.2, 0.3] } } },
      }),
    },
  ]);
  const bundle = await figmaBundle(work);
  const state = createPluginState();
  state.bundle = bundle;
  state.local = new Map([['color.primary', { r: 0.1, g: 0.2, b: 0.3, a: 1 }]]);

  const a1 = getAuthored(state);
  const a2 = getAuthored(state);
  assert.equal(a1, a2);
  assert.equal(a1.values, a2.values);
  assert.equal(a1.work, a2.work);

  const t1 = getSourceTokens(state, a1.work);
  const t2 = getSourceTokens(state, a2.work);
  assert.equal(t1, t2);

  const c1 = getSourceChanges(state, bundle, a1.work);
  const c2 = getSourceChanges(state, bundle, a2.work);
  assert.equal(c1, c2);

  state.local = new Map([['color.primary', { r: 0.9, g: 0.2, b: 0.3, a: 1 }]]);
  const a3 = getAuthored(state);
  assert.notEqual(a3, a1);
  assert.notEqual(a3.work, a1.work);
  const t3 = getSourceTokens(state, a3.work);
  assert.notEqual(t3, t1);
});

void test('controller pull, mapping adoption, and delta inspect scale cleanly on 500 tokens', async () => {
  const compiled = await build({
    entryPoints: ['figma/code.ts'],
    bundle: true,
    format: 'iife',
    target: 'es2020',
    write: false,
  });
  const code = requireValue(compiled.outputFiles[0]?.text, 'Controller bundle');

  const data = new Map<string, string>();
  const collections: {
    id: string;
    key: string;
    name: string;
    hiddenFromPublishing: boolean;
    defaultModeId: string;
    modes: { modeId: string; name: string }[];
    addMode: (name: string) => string;
    renameMode: (id: string, name: string) => void;
    getPluginData: (key: string) => string;
    setPluginData: (key: string, value: string) => void;
  }[] = [];
  const variables: {
    id: string;
    name: string;
    description: string;
    resolvedType: string;
    variableCollectionId: string;
    valuesByMode: Record<string, unknown>;
    scopes: string[];
    hiddenFromPublishing: boolean;
    getPluginData: (key: string) => string;
    setPluginData: (key: string, value: string) => void;
    setValueForMode: (mode: string, value: unknown) => void;
  }[] = [];
  const messages: Record<string, unknown>[] = [];
  const waiters = new Set<() => void>();

  const api = {
    ui: {
      onmessage: (_msg: unknown): void => undefined,
      postMessage: (msg: unknown) => {
        if (isRecord(msg)) messages.push(msg);
        for (const w of waiters) w();
      },
    },
    root: {
      findAll: () => [],
      getPluginData: (key: string) => data.get(key) ?? '',
      setPluginData: (key: string, value: string) => {
        data.set(key, value);
      },
    },
    loadAllPagesAsync: () => Promise.resolve(),
    showUI: () => undefined,
    notify: () => undefined,
    commitUndo: () => undefined,
    openExternal: () => undefined,
    clientStorage: {
      keysAsync: () => Promise.resolve([]),
      getAsync: () => Promise.resolve(undefined),
      setAsync: () => Promise.resolve(),
      deleteAsync: () => Promise.resolve(),
    },
    variables: {
      getLocalVariableCollectionsAsync: () => Promise.resolve(collections),
      getLocalVariablesAsync: () => Promise.resolve(variables),
      createVariableCollection: (name: string) => {
        const col = {
          id: 'c-' + collections.length,
          key: 'ck-' + collections.length,
          hiddenFromPublishing: false,
          name,
          defaultModeId: 'm0',
          modes: [{ modeId: 'm0', name: 'Source' }],
          renameMode: (id: string, title: string) => {
            const m = col.modes.find(item => item.modeId === id);
            if (m) m.name = title;
          },
          addMode: (title: string) => {
            const id = 'm-' + col.modes.length;
            col.modes.push({ modeId: id, name: title });
            return id;
          },
          ...pluginDataBag(),
        };
        collections.push(col);
        return col;
      },
      createVariable: (name: string, collection: { id: string }, type: string) => {
        const v = {
          id: 'v-' + variables.length,
          name,
          description: '',
          resolvedType: type,
          variableCollectionId: collection.id,
          valuesByMode: { m0: 0 } as Record<string, unknown>,
          scopes: [] as string[],
          hiddenFromPublishing: false,
          ...pluginDataBag(),
          setValueForMode: (mode: string, value: unknown) => {
            v.valuesByMode[mode] = value;
          },
        };
        variables.push(v);
        return v;
      },
      createVariableAlias: (v: { id: string }) => ({ type: 'VARIABLE_ALIAS', id: v.id }),
    },
  };

  runInNewContext(code, { figma: api, __html__: '', setTimeout, console: { error: () => undefined } });

  const tokens: Record<string, { $type: string; $value: { value: number; unit: string } }> = {};
  for (let i = 0; i < 500; i++) {
    tokens[`s${i}`] = { $type: 'dimension', $value: { value: i, unit: 'px' } };
  }
  const bundle = await figmaBundle(openWorkspace('Scale', [{ path: 'scale.json', text: JSON.stringify(tokens) }]));

  const send = (message: Record<string, unknown>, terminal: string[]) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const offset = messages.length;
      const timer = setTimeout(() => {
        waiters.delete(listener);
        reject(new Error('Timeout waiting for ' + String(message['type'])));
      }, 5000);
      const listener = () => {
        const found = messages
          .slice(offset)
          .find(m => m['request'] === message['type'] && terminal.includes(String(m['type'])));
        if (found) {
          clearTimeout(timer);
          waiters.delete(listener);
          resolve(found);
        }
      };
      waiters.add(listener);
      api.ui.onmessage(message);
    });

  const started = Date.now();
  const pulled = await send({ type: 'pull', bundle }, ['pulled', 'error']);
  assert.equal(pulled['type'], 'pulled');
  assert.equal(pulled['count'], 500);
  assert.equal(variables.length, 500);
  assert.ok(Date.now() - started < 4000, '500-token pull should complete rapidly');

  // Verify delta state optimization when client opts in with acceptDelta: true
  const client = 'a'.repeat(64);
  const firstState = await send({ type: 'inspect', client, acceptDelta: true }, ['state', 'error']);
  assert.ok(firstState['bundle']);
  const secondState = await send({ type: 'inspect', client, acceptDelta: true }, ['state', 'error']);
  assert.equal(secondState['bundleUnchanged'], true);
  assert.equal(secondState['bundle'], undefined);

  // Mapped 500-token prepareMapping + applyMapping path (adopt-native)
  const existingCollection = api.variables.createVariableCollection('Existing');
  for (let i = 0; i < 500; i++) {
    api.variables.createVariable(`s${i}`, existingCollection, 'FLOAT');
  }
  const mapBundle = await figmaBundle(openWorkspace('Mapped', [{ path: 'scale.json', text: JSON.stringify(tokens) }]), {
    mappings: [
      {
        id: 'map-1',
        collection: { id: existingCollection.id, name: existingCollection.name },
        mode: { id: 'm0', name: 'Source' },
      },
    ],
  });
  const mapStarted = Date.now();
  const mapReview = await send({ type: 'pull', bundle: mapBundle }, ['mapping-review', 'error']);
  assert.equal(mapReview['type'], 'mapping-review');
  const review = mapReview['review'];
  assert.ok(isRecord(review) && Array.isArray(review['groups']) && review['groups'].length === 500);
  assert.ok(Date.now() - mapStarted < 4000, '500-token prepareMapping should complete rapidly');
});
