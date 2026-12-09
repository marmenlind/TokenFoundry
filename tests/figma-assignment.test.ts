import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { prepareSourceEdit } from '../figma/source-editing.ts';
import type { FigmaBundle } from '../integrations/figma/contract.ts';
import { appendNativeVariablesToWorkspace, importNativeVariables } from '../integrations/figma/import-native.ts';
import { figmaBundle } from '../integrations/figma/projection.ts';
import { defaultVariableScopes, isCuratedFigmaVariable, parseFigmaExtensions, variableScopes } from '../integrations/figma/scopes.ts';
import { isJsonObject, isRecord, isUnknownArray, parseJson, requireValue } from '../lib/json.ts';
import { openWorkspace } from '../lib/workspace.ts';

const stylesSyncBuild = await build({
  entryPoints: ['figma/styles-sync.ts'],
  bundle: true,
  format: 'iife',
  globalName: 'StylesSyncMod',
  target: 'es2020',
  write: false,
});
const stylesSyncCode = requireValue(stylesSyncBuild.outputFiles[0]?.text, 'StylesSync bundle');

const canvasBindingBuild = await build({
  entryPoints: ['figma/canvas-binding.ts'],
  bundle: true,
  format: 'iife',
  globalName: 'CanvasBindingMod',
  target: 'es2020',
  write: false,
});
const canvasBindingCode = requireValue(canvasBindingBuild.outputFiles[0]?.text, 'CanvasBinding bundle');

const controllerBuild = await build({
  entryPoints: ['figma/code.ts'],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  write: false,
});
const controllerCode = requireValue(controllerBuild.outputFiles[0]?.text, 'Controller bundle');

function createPluginDataStore() {
  const map = new Map<string, string>();
  return {
    getPluginData: (key: string) => map.get(key) ?? '',
    setPluginData: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

interface MockStyle {
  id: string;
  key: string;
  name: string;
  type: 'TEXT' | 'EFFECT' | 'PAINT';
  description: string;
  remote: boolean;
  fontName?: { family: string; style: string };
  fontSize?: number;
  letterSpacing?: { unit: string; value: number };
  lineHeight?: { unit: string; value?: number };
  effects?: unknown[];
  paints?: unknown[];
  boundFields: Map<string, string>;
  setBoundVariable: (field: string, variable: { id: string } | null) => void;
  remove: () => void;
  getPluginData: (key: string) => string;
  setPluginData: (key: string, value: string) => void;
}

interface MockVariable {
  id: string;
  key: string;
  name: string;
  description: string;
  resolvedType: 'COLOR' | 'FLOAT' | 'STRING' | 'BOOLEAN' | 'TIMING' | 'EASING';
  variableCollectionId: string;
  remote: boolean;
  scopes: string[];
  hiddenFromPublishing: boolean;
  valuesByMode: Record<string, unknown>;
  setValueForMode: (mode: string, value: unknown) => void;
  getPluginData: (key: string) => string;
  setPluginData: (key: string, value: string) => void;
}

interface MockNode {
  id: string;
  name: string;
  type: string;
  fills?: unknown[];
  strokes?: unknown[];
  strokeWeight?: number;
  dashPattern?: number[];
  strokeCap?: string;
  effects?: unknown[];
  layoutMode?: string;
  topLeftRadius?: number;
  topRightRadius?: number;
  bottomLeftRadius?: number;
  bottomRightRadius?: number;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  itemSpacing?: number;
  opacity?: number;
  width?: number;
  height?: number;
  fontSize?: number;
  fontName?: { family: string; style: string };
  characters?: string;
  textStyleId?: string;
  effectStyleId?: string;
  fillStyleId?: string;
  strokeStyleId?: string;
  boundVariables: Record<string, { type: 'VARIABLE_ALIAS'; id: string } | Array<{ type: 'VARIABLE_ALIAS'; id: string }>>;
  children?: MockNode[];
  findAll?: () => MockNode[];
  setBoundVariable: (field: string, variable: { id: string } | null) => void;
  setTextStyleIdAsync?: (id: string) => Promise<void>;
  setEffectStyleIdAsync?: (id: string) => Promise<void>;
  setFillStyleIdAsync?: (id: string) => Promise<void>;
  setStrokeStyleIdAsync?: (id: string) => Promise<void>;
  getRangeAllFontNames?: () => Array<{ family: string; style: string }>;
  getStyledTextSegments?: () => Array<{ textStyleId: string }>;
}

function makeMockNode(options: {
  id: string;
  name: string;
  type?: 'FRAME' | 'RECTANGLE' | 'TEXT';
  layoutMode?: 'NONE' | 'VERTICAL';
  children?: MockNode[];
}): MockNode {
  const kind = options.type ?? 'FRAME';
  const node: MockNode = {
    id: options.id,
    name: options.name,
    type: kind,
    fills: [],
    strokes: [],
    strokeWeight: 0,
    dashPattern: [],
    strokeCap: 'NONE',
    effects: [],
    ...(kind === 'FRAME' ? { layoutMode: options.layoutMode ?? 'NONE', paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0, itemSpacing: 0 } : {}),
    topLeftRadius: 0,
    topRightRadius: 0,
    bottomLeftRadius: 0,
    bottomRightRadius: 0,
    opacity: 1,
    width: 100,
    height: 40,
    effectsStyleId: '',
    effectStyleId: '',
    fillStyleId: '',
    strokeStyleId: '',
    ...(kind === 'TEXT'
      ? {
          characters: 'Hello',
          fontSize: 16,
          fontName: { family: 'Inter', style: 'Regular' },
          textStyleId: '',
          getRangeAllFontNames: () => [{ family: 'Inter', style: 'Regular' }],
          getStyledTextSegments: () => [],
        }
      : {}),
    boundVariables: {},
    ...(options.children
      ? {
          children: options.children,
          findAll: () => {
            const list: MockNode[] = [];
            const walk = (items: MockNode[]) => {
              for (const child of items) {
                list.push(child);
                if (child.children) walk(child.children);
              }
            };
            walk(options.children ?? []);
            return list;
          },
        }
      : {}),
    setBoundVariable: (field: string, variable: { id: string } | null) => {
      if (variable === null) {
        delete node.boundVariables[field];
      } else {
        node.boundVariables[field] = { type: 'VARIABLE_ALIAS', id: variable.id };
      }
    },
    ...(kind === 'TEXT'
      ? {
          setTextStyleIdAsync: (id: string) => {
            node.textStyleId = id;
            return Promise.resolve();
          },
        }
      : {}),
    setEffectStyleIdAsync: (id: string) => {
      node.effectStyleId = id;
      return Promise.resolve();
    },
    setFillStyleIdAsync: (id: string) => {
      node.fillStyleId = id;
      return Promise.resolve();
    },
    setStrokeStyleIdAsync: (id: string) => {
      node.strokeStyleId = id;
      return Promise.resolve();
    },
  } as MockNode;
  return node;
}

function parseSyncSummary(raw: unknown) {
  assert.ok(isRecord(raw));
  return {
    created: Number(raw['created']),
    updated: Number(raw['updated']),
    removed: Number(raw['removed']),
    warnings: isUnknownArray(raw['warnings']) ? raw['warnings'].map(String) : [],
  };
}

function parseActionSummary(raw: unknown) {
  assert.ok(isRecord(raw));
  return {
    ok: raw['ok'] === true,
    updatedNodes: Number(raw['updatedNodes']),
    updatedBindings: Number(raw['updatedBindings']),
    message: typeof raw['message'] === 'string' ? raw['message'] : '',
    ...(isUnknownArray(raw['matchedIds']) ? { matchedIds: raw['matchedIds'].map(String) } : {}),
  };
}

function parseInspectedNodes(raw: unknown) {
  assert.ok(isUnknownArray(raw));
  return raw.filter(isRecord).map(node => ({
    id: String(node['id']),
    tokens: isUnknownArray(node['tokens'])
      ? node['tokens'].filter(isRecord).map(tok => ({
          kind: String(tok['kind']),
          field: String(tok['field']),
          path: String(tok['path']),
          broken: tok['broken'] === true,
        }))
      : [],
  }));
}

function createCanvasHarness(options?: {
  remoteVariables?: Array<{ collectionKey: string; collectionName: string; variable: MockVariable }>;
}) {
  const collections: Array<{
    id: string;
    name: string;
    defaultModeId: string;
    modes: Array<{ modeId: string; name: string }>;
    renameMode: (id: string, name: string) => void;
    getPluginData: (k: string) => string;
    setPluginData: (k: string, v: string) => void;
  }> = [];
  const variables: MockVariable[] = [];
  const textStyles: MockStyle[] = [];
  const effectStyles: MockStyle[] = [];
  const paintStyles: MockStyle[] = [];
  const pageNodes: MockNode[] = [];
  const selection: MockNode[] = [];
  const loadedFonts: string[] = [];
  const scrolledTo: MockNode[] = [];
  let undoCommits = 0;
  let styleSeq = 1;
  let varSeq = 1;

  const findStyleById = (id: string) =>
    [...textStyles, ...effectStyles, ...paintStyles].find(style => style.id === id) ?? null;

  const makeStyle = (kind: 'TEXT' | 'EFFECT' | 'PAINT'): MockStyle => {
    const style: MockStyle = {
      id: `S:${styleSeq++}`,
      key: `style-key-${styleSeq}`,
      name: '',
      type: kind,
      description: '',
      remote: false,
      ...(kind === 'TEXT' ? { fontName: { family: 'Inter', style: 'Regular' }, fontSize: 16 } : {}),
      ...(kind === 'EFFECT' ? { effects: [] } : {}),
      ...(kind === 'PAINT' ? { paints: [] } : {}),
      boundFields: new Map(),
      setBoundVariable: (field: string, variable: { id: string } | null) => {
        if (variable === null) style.boundFields.delete(field);
        else style.boundFields.set(field, variable.id);
      },
      remove: () => {
        const list = kind === 'TEXT' ? textStyles : kind === 'EFFECT' ? effectStyles : paintStyles;
        const idx = list.indexOf(style);
        if (idx >= 0) list.splice(idx, 1);
      },
      ...createPluginDataStore(),
    };
    if (kind === 'TEXT') textStyles.push(style);
    else if (kind === 'EFFECT') effectStyles.push(style);
    else paintStyles.push(style);
    return style;
  };

  const remoteList = options?.remoteVariables ?? [];
  const figmaMock = {
    mixed: Symbol('mixed'),
    fileKey: 'file-key-1',
    root: { name: 'Mock File', ...createPluginDataStore() },
    currentPage: {
      get selection() {
        return selection;
      },
      set selection(next: MockNode[]) {
        selection.splice(0, selection.length, ...next);
      },
      findAll: () => pageNodes,
    },
    viewport: {
      scrollAndZoomIntoView: (nodes: MockNode[]) => {
        scrolledTo.splice(0, scrolledTo.length, ...nodes);
      },
    },
    commitUndo: () => {
      undoCommits += 1;
    },
    loadFontAsync: (font: { family: string; style: string }) => {
      loadedFonts.push(`${font.family}::${font.style}`);
      return Promise.resolve();
    },
    getLocalTextStylesAsync: () => Promise.resolve([...textStyles]),
    getLocalEffectStylesAsync: () => Promise.resolve([...effectStyles]),
    getLocalPaintStylesAsync: () => Promise.resolve([...paintStyles]),
    createTextStyle: () => makeStyle('TEXT'),
    createEffectStyle: () => makeStyle('EFFECT'),
    createPaintStyle: () => makeStyle('PAINT'),
    getStyleByIdAsync: (id: string) => Promise.resolve(findStyleById(id)),
    teamLibrary: {
      getAvailableLibraryVariableCollectionsAsync: () =>
        Promise.resolve(
          remoteList.map(entry => ({ key: entry.collectionKey, name: entry.collectionName, libraryName: 'Shared Lib' })),
        ),
      getVariablesInLibraryCollectionAsync: (key: string) =>
        Promise.resolve(
          remoteList
            .filter(entry => entry.collectionKey === key)
            .map(entry => ({ key: entry.variable.key, name: entry.variable.name, resolvedType: entry.variable.resolvedType })),
        ),
    },
    variables: {
      getLocalVariableCollectionsAsync: () => Promise.resolve([...collections]),
      getLocalVariablesAsync: () => Promise.resolve([...variables]),
      getVariableByIdAsync: (id: string) =>
        Promise.resolve(
          variables.find(item => item.id === id) ??
            remoteList.map(entry => entry.variable).find(item => item.id === id) ??
            null,
        ),
      importVariableByKeyAsync: (key: string) => {
        const found = remoteList.find(entry => entry.variable.key === key)?.variable;
        if (!found) return Promise.reject(new Error('Library variable not published'));
        return Promise.resolve(found);
      },
      createVariableCollection: (name: string) => {
        const col = {
          id: `col-${collections.length + 1}`,
          name,
          defaultModeId: 'm1',
          modes: [{ modeId: 'm1', name: 'Source' }],
          renameMode: (id: string, nextName: string) => {
            const m = col.modes.find(item => item.modeId === id);
            if (m) m.name = nextName;
          },
          ...createPluginDataStore(),
        };
        collections.push(col);
        return col;
      },
      createVariable: (name: string, col: { id: string }, resolvedType: MockVariable['resolvedType']) => {
        const variable: MockVariable = {
          id: `V:${varSeq++}`,
          key: `var-key-${varSeq}`,
          name,
          description: '',
          resolvedType,
          variableCollectionId: col.id,
          remote: false,
          scopes: [],
          hiddenFromPublishing: false,
          valuesByMode: {},
          setValueForMode: (mode: string, val: unknown) => {
            variable.valuesByMode[mode] = val;
          },
          ...createPluginDataStore(),
        };
        variables.push(variable);
        return variable;
      },
      createVariableAlias: (variable: { id: string }) => ({ type: 'VARIABLE_ALIAS' as const, id: variable.id }),
      setBoundVariableForPaint: (paint: Record<string, unknown>, field: string, variable: { id: string } | null) => {
        const prevBound = isRecord(paint['boundVariables']) ? { ...paint['boundVariables'] } : {};
        if (variable === null) delete prevBound[field];
        else prevBound[field] = { type: 'VARIABLE_ALIAS', id: variable.id };
        return { ...paint, boundVariables: prevBound };
      },
      setBoundVariableForEffect: (effect: Record<string, unknown>, field: string, variable: { id: string } | null) => {
        const prevBound = isRecord(effect['boundVariables']) ? { ...effect['boundVariables'] } : {};
        if (variable === null) delete prevBound[field];
        else prevBound[field] = { type: 'VARIABLE_ALIAS', id: variable.id };
        return { ...effect, boundVariables: prevBound };
      },
    },
  };

  const sandbox: Record<string, unknown> = { figma: figmaMock, setTimeout, clearTimeout, console, Symbol, Promise };
  runInNewContext(stylesSyncCode, sandbox);
  runInNewContext(canvasBindingCode, sandbox);

  interface StylesSyncHandle {
    syncCompositeStyles: (bundle: FigmaBundle, rows: ReadonlyMap<string, MockVariable>) => Promise<{ created: number; updated: number; removed: number; warnings: string[] }>;
  }
  interface CanvasBindingHandle {
    inspectNodeSelection: (nodes: readonly MockNode[], owner: string) => Promise<Array<{ id: string; tokens: Array<{ kind: string; field: string; path: string; broken?: boolean }> }>>;
    applyTokenToSelection: (params: Record<string, unknown>) => Promise<{ ok: boolean; updatedNodes: number; message: string }>;
    swapTokenBindings: (params: Record<string, unknown>) => Promise<{ ok: boolean; updatedNodes: number; updatedBindings: number; message: string }>;
    detachTokenBinding: (params: Record<string, unknown>) => Promise<{ ok: boolean; updatedNodes: number; updatedBindings: number; message: string }>;
    selectMatchingLayers: (params: Record<string, unknown>) => Promise<{ ok: boolean; updatedNodes: number; matchedIds?: string[] }>;
  }
  const stylesMod: unknown = sandbox['StylesSyncMod'];
  const canvasMod: unknown = sandbox['CanvasBindingMod'];
  if (!isRecord(stylesMod) || typeof stylesMod['syncCompositeStyles'] !== 'function') {
    throw new Error('Missing StylesSyncMod');
  }
  const syncCompositeStylesFn = stylesMod['syncCompositeStyles'];
  if (
    !isRecord(canvasMod) ||
    typeof canvasMod['inspectNodeSelection'] !== 'function' ||
    typeof canvasMod['applyTokenToSelection'] !== 'function' ||
    typeof canvasMod['swapTokenBindings'] !== 'function' ||
    typeof canvasMod['detachTokenBinding'] !== 'function' ||
    typeof canvasMod['selectMatchingLayers'] !== 'function'
  ) {
    throw new Error('Missing CanvasBindingMod');
  }
  const inspectNodeSelectionFn = canvasMod['inspectNodeSelection'];
  const applyTokenToSelectionFn = canvasMod['applyTokenToSelection'];
  const swapTokenBindingsFn = canvasMod['swapTokenBindings'];
  const detachTokenBindingFn = canvasMod['detachTokenBinding'];
  const selectMatchingLayersFn = canvasMod['selectMatchingLayers'];

  const stylesSync: StylesSyncHandle = {
    syncCompositeStyles: async (b, r) => parseSyncSummary(await Promise.resolve(Reflect.apply(syncCompositeStylesFn, stylesMod, [b, r]))),
  };
  const canvasBinding: CanvasBindingHandle = {
    inspectNodeSelection: async (n, o) => parseInspectedNodes(await Promise.resolve(Reflect.apply(inspectNodeSelectionFn, canvasMod, [n, o]))),
    applyTokenToSelection: async p => parseActionSummary(await Promise.resolve(Reflect.apply(applyTokenToSelectionFn, canvasMod, [p]))),
    swapTokenBindings: async p => parseActionSummary(await Promise.resolve(Reflect.apply(swapTokenBindingsFn, canvasMod, [p]))),
    detachTokenBinding: async p => parseActionSummary(await Promise.resolve(Reflect.apply(detachTokenBindingFn, canvasMod, [p]))),
    selectMatchingLayers: async p => parseActionSummary(await Promise.resolve(Reflect.apply(selectMatchingLayersFn, canvasMod, [p]))),
  };

  return {
    figma: figmaMock,
    variables,
    collections,
    textStyles,
    effectStyles,
    paintStyles,
    pageNodes,
    selection,
    loadedFonts,
    scrolledTo,
    getUndoCommits: () => undoCommits,
    stylesSync,
    canvasBinding,
  };
}

await test('variables are visible and publishable by default, sevan/ref prefixes stay visible, and $extensions["com.figma"] controls scopes & hiddenFromPublishing', async () => {
  assert.equal(isCuratedFigmaVariable('sevan.sys.color.primary', undefined), true);
  assert.equal(isCuratedFigmaVariable('ref.palette.neutral50', undefined), true);
  assert.equal(isCuratedFigmaVariable('ref.palette.neutral50', true), false);

  const parsed = parseFigmaExtensions({
    $extensions: {
      'com.figma': {
        scopes: ['ALL_FILLS', 'STROKE_COLOR', 'NOT_A_REAL_SCOPE'],
        hiddenFromPublishing: true,
      },
    },
  });
  assert.deepEqual(parsed?.scopes, ['ALL_FILLS', 'STROKE_COLOR']);
  assert.equal(parsed?.hiddenFromPublishing, true);

  const work = openWorkspace('Visibility', [
    {
      path: 'tokens.json',
      text: JSON.stringify({
        ref: {
          palette: {
            brand: { $type: 'color', $value: { colorSpace: 'srgb', components: [0.2, 0.4, 0.8] } },
          },
        },
        sevan: {
          sys: {
            color: {
              primary: {
                $type: 'color',
                $value: '{ref.palette.brand}',
                $extensions: { 'com.figma': { scopes: ['SHAPE_FILL'], hiddenFromPublishing: true } },
              },
            },
          },
        },
      }),
    },
  ]);

  const bundle = await figmaBundle(work);
  const brandRow = bundle.variables.find(row => row.path === 'ref.palette.brand');
  const primaryRow = bundle.variables.find(row => row.path === 'sevan.sys.color.primary');
  assert.ok(brandRow);
  assert.ok(primaryRow);
  assert.equal(brandRow.hiddenFromPublishing, undefined);
  assert.deepEqual(defaultVariableScopes(brandRow), ['ALL_FILLS', 'STROKE_COLOR']);
  assert.deepEqual(primaryRow.scopes, ['SHAPE_FILL']);
  assert.equal(primaryRow.hiddenFromPublishing, true);
  assert.deepEqual(variableScopes(primaryRow), ['SHAPE_FILL']);

  // Import native variables preserves non-default scopes & hiddenFromPublishing into $extensions["com.figma"].
  const imported = importNativeVariables(
    'RoundTrip',
    [{ id: 'c1', name: 'Source', defaultModeId: 'm1', modes: [{ modeId: 'm1', name: 'Default' }] }],
    [
      {
        id: 'v1',
        name: 'brand/fill',
        resolvedType: 'COLOR',
        variableCollectionId: 'c1',
        scopes: ['SHAPE_FILL'],
        hiddenFromPublishing: true,
        valuesByMode: { m1: { r: 0.1, g: 0.2, b: 0.3, a: 1 } },
      },
    ],
  );
  const tokenFile = imported.files.find(file => file.path === 'source.tokens.json');
  assert.ok(tokenFile);
  const tree = parseJson(tokenFile.text);
  assert.ok(isJsonObject(tree));
  const brandGroup = tree['brand'];
  assert.ok(isJsonObject(brandGroup));
  const fillNode = brandGroup['fill'];
  assert.ok(isJsonObject(fillNode));
  const extObj = fillNode['$extensions'];
  assert.ok(isJsonObject(extObj));
  assert.deepEqual(extObj['com.figma'], {
    scopes: ['SHAPE_FILL'],
    hiddenFromPublishing: true,
  });
});

await test('composite typography, shadow, and gradient tokens project StyleRows and sync natively to Figma TextStyle, EffectStyle, and PaintStyle', async () => {
  const work = openWorkspace('Styles', [
    {
      path: 'tokens.json',
      text: JSON.stringify({
        font: {
          sans: { $type: 'fontFamily', $value: 'Inter' },
          bodySize: { $type: 'dimension', $value: { value: 16, unit: 'px' } },
          bold: { $type: 'fontWeight', $value: 700 },
        },
        palette: {
          shadow: { $type: 'color', $value: { colorSpace: 'srgb', components: [0, 0, 0], alpha: 0.25 } },
          start: { $type: 'color', $value: { colorSpace: 'srgb', components: [1, 0, 0] } },
          end: { $type: 'color', $value: { colorSpace: 'srgb', components: [0, 0, 1] } },
        },
        blur: {
          md: { $type: 'dimension', $value: { value: 12, unit: 'px' } },
        },
        text: {
          body: {
            $type: 'typography',
            $value: {
              fontFamily: '{font.sans}',
              fontSize: '{font.bodySize}',
              fontWeight: '{font.bold}',
              letterSpacing: { value: 0.25, unit: 'px' },
              lineHeight: 1.5,
            },
          },
        },
        elevation: {
          card: {
            $type: 'shadow',
            $value: {
              color: '{palette.shadow}',
              offsetX: { value: 0, unit: 'px' },
              offsetY: { value: 4, unit: 'px' },
              blur: '{blur.md}',
              spread: { value: 0, unit: 'px' },
            },
          },
        },
        surface: {
          hero: {
            $type: 'gradient',
            $value: [
              { color: '{palette.start}', position: 0 },
              { color: '{palette.end}', position: 1 },
            ],
          },
        },
      }),
    },
  ]);

  const bundle = await figmaBundle(work);
  assert.equal(bundle.styles?.length, 3);
  const textStyleRow = bundle.styles?.find(s => s.path === 'text.body');
  const effectStyleRow = bundle.styles?.find(s => s.path === 'elevation.card');
  const paintStyleRow = bundle.styles?.find(s => s.path === 'surface.hero');
  assert.equal(textStyleRow?.styleType, 'TEXT');
  assert.equal(textStyleRow?.bindings?.['fontSize'], 'font.bodySize');
  assert.equal(effectStyleRow?.styleType, 'EFFECT');
  assert.equal(effectStyleRow?.bindings?.['0.color'], 'palette.shadow');
  assert.equal(effectStyleRow?.bindings?.['0.blur'], 'blur.md');
  assert.equal(paintStyleRow?.styleType, 'PAINT');
  assert.equal(paintStyleRow?.bindings?.['stop.0.color'], 'palette.start');

  const harness = createCanvasHarness();
  const varMap = new Map<string, MockVariable>();
  const col = harness.figma.variables.createVariableCollection('Source');
  for (const row of bundle.variables) {
    const v = harness.figma.variables.createVariable(row.name, col, row.type);
    v.setPluginData('foundry-token-path', row.path);
    varMap.set(row.path, v);
  }
  const summary1 = await harness.stylesSync.syncCompositeStyles(bundle, varMap);
  assert.equal(summary1.created, 3);
  assert.equal(harness.textStyles.length, 1);
  assert.equal(harness.effectStyles.length, 1);
  assert.equal(harness.paintStyles.length, 1);
  assert.equal(harness.textStyles[0]?.boundFields.get('fontSize'), varMap.get('font.bodySize')?.id);
  assert.equal(harness.textStyles[0]?.getPluginData('foundry-style-path'), 'text.body');

  // Re-syncing adopts existing styles by pluginData rather than duplicating them, and cleans up removed styles.
  const bundleWithoutGradient: FigmaBundle = {
    ...bundle,
    styles: (bundle.styles ?? []).filter(item => item.path !== 'surface.hero'),
  };
  const summary2 = await harness.stylesSync.syncCompositeStyles(bundleWithoutGradient, varMap);
  assert.equal(summary2.created, 0);
  assert.equal(summary2.removed, 1);
  assert.equal(harness.paintStyles.length, 0);
});

await test('canvas-binding applies primitives, styles, border, and strokeStyle; supports Concept remote resolution, swap, detach, select, and broken inspection', async () => {
  const work = openWorkspace('Canvas', [
    {
      path: 'tokens.json',
      text: JSON.stringify({
        color: {
          primary: { $type: 'color', $value: { colorSpace: 'srgb', components: [0.1, 0.3, 0.9] } },
          secondary: { $type: 'color', $value: { colorSpace: 'srgb', components: [0.9, 0.2, 0.3] } },
        },
        radius: {
          md: { $type: 'dimension', $value: { value: 8, unit: 'px' } },
          lg: { $type: 'dimension', $value: { value: 16, unit: 'px' } },
        },
        borderWidth: {
          thin: { $type: 'dimension', $value: { value: 2, unit: 'px' } },
        },
        stroke: {
          dashed: { $type: 'strokeStyle', $value: { dashArray: [{ value: 6, unit: 'px' }, { value: 3, unit: 'px' }], lineCap: 'round' } },
        },
        cardBorder: {
          $type: 'border',
          $value: { color: '{color.primary}', width: '{borderWidth.thin}', style: 'dashed' },
        },
        text: {
          body: { $type: 'typography', $value: { fontFamily: 'Inter', fontSize: { value: 16, unit: 'px' }, fontWeight: 400, lineHeight: 1.5, letterSpacing: { value: 0, unit: 'px' } } },
        },
      }),
    },
  ]);
  const bundle = await figmaBundle(work);

  const remoteColor: MockVariable = {
    id: 'R:1',
    key: 'remote-color-primary',
    name: 'color/primary',
    description: '',
    resolvedType: 'COLOR',
    variableCollectionId: 'rc1',
    remote: true,
    scopes: ['ALL_FILLS', 'STROKE_COLOR'],
    hiddenFromPublishing: false,
    valuesByMode: {},
    setValueForMode: () => undefined,
    ...createPluginDataStore(),
  };

  const harness = createCanvasHarness({
    remoteVariables: [{ collectionKey: 'rc1', collectionName: 'Design System', variable: remoteColor }],
  });

  const col = harness.figma.variables.createVariableCollection('Source');
  const vars = new Map<string, MockVariable>();
  for (const row of bundle.variables) {
    const v = harness.figma.variables.createVariable(row.name, col, row.type);
    v.setPluginData('foundry-token-path', row.path);
    vars.set(row.path, v);
  }
  await harness.stylesSync.syncCompositeStyles(bundle, vars);

  const childRect = makeMockNode({ id: 'N:2', name: 'Badge', type: 'RECTANGLE' });
  const textNode = makeMockNode({ id: 'N:3', name: 'Label', type: 'TEXT' });
  const frameNode = makeMockNode({ id: 'N:1', name: 'Card', type: 'FRAME', layoutMode: 'VERTICAL', children: [childRect, textNode] });
  harness.pageNodes.push(frameNode, childRect, textNode);
  harness.selection.push(frameNode);

  // Apply color fill + subtree nested descendants.
  const fillRes = await harness.canvasBinding.applyTokenToSelection({
    path: 'color.primary',
    tokenType: 'color',
    property: 'fills',
    includeDescendants: true,
    bundle,
    owner: 'foundry-token-path',
    isConcept: false,
  });
  assert.equal(fillRes.ok, true);
  assert.equal(fillRes.updatedNodes, 3);

  // Apply dimension radius & typography style & multi-property border & strokeStyle.
  const radiusRes = await harness.canvasBinding.applyTokenToSelection({
    path: 'radius.md',
    tokenType: 'dimension',
    property: 'cornerRadius',
    includeDescendants: false,
    bundle,
    owner: 'foundry-token-path',
    isConcept: false,
  });
  assert.equal(radiusRes.ok, true);
  const topLeftBound = frameNode.boundVariables['topLeftRadius'];
  assert.equal(Array.isArray(topLeftBound) ? undefined : topLeftBound?.id, vars.get('radius.md')?.id);

  harness.selection.splice(0, harness.selection.length, textNode);
  const typoRes = await harness.canvasBinding.applyTokenToSelection({
    path: 'text.body',
    tokenType: 'typography',
    property: 'textStyle',
    includeDescendants: false,
    bundle,
    owner: 'foundry-token-path',
    isConcept: false,
  });
  assert.equal(typoRes.ok, true);
  assert.equal(textNode.textStyleId, harness.textStyles[0]?.id);
  assert.ok(harness.loadedFonts.includes('Inter::Regular'));

  harness.selection.splice(0, harness.selection.length, frameNode);
  const borderRes = await harness.canvasBinding.applyTokenToSelection({
    path: 'cardBorder',
    tokenType: 'border',
    property: 'border',
    tokenValue: { color: '{color.primary}', width: '{borderWidth.thin}', style: 'dashed' },
    includeDescendants: false,
    bundle,
    owner: 'foundry-token-path',
    isConcept: false,
  });
  assert.equal(borderRes.ok, true);
  const strokeWeightBound = frameNode.boundVariables['strokeWeight'];
  assert.equal(Array.isArray(strokeWeightBound) ? undefined : strokeWeightBound?.id, vars.get('borderWidth.thin')?.id);
  assert.deepEqual([...(frameNode.dashPattern ?? [])], [8, 4]);

  const strokeStyleRes = await harness.canvasBinding.applyTokenToSelection({
    path: 'stroke.dashed',
    tokenType: 'strokeStyle',
    property: 'strokeStyleToken',
    tokenValue: { dashArray: [{ value: 6, unit: 'px' }, { value: 3, unit: 'px' }], lineCap: 'round' },
    includeDescendants: false,
    bundle,
    owner: 'foundry-token-path',
    isConcept: false,
  });
  assert.equal(strokeStyleRes.ok, true);
  assert.deepEqual([...(frameNode.dashPattern ?? [])], [6, 3]);
  assert.equal(frameNode.strokeCap, 'ROUND');

  // Inspect selection reports styles, variables, AND broken bindings cleanly.
  childRect.setBoundVariable('opacity', { id: 'V:MISSING' });
  const inspected = await harness.canvasBinding.inspectNodeSelection([textNode, childRect], 'foundry-token-path');
  assert.ok(inspected[0]?.tokens.some(t => t.kind === 'style' && t.path === 'text.body'));
  assert.ok(inspected[1]?.tokens.some(t => t.field === 'opacity' && t.broken === true));

  // Swap color.primary -> color.secondary across entire page.
  const swapRes = await harness.canvasBinding.swapTokenBindings({
    fromPath: 'color.primary',
    toPath: 'color.secondary',
    kind: 'variable',
    scope: 'page',
    bundle,
    owner: 'foundry-token-path',
    isConcept: false,
  });
  assert.equal(swapRes.ok, true);
  assert.equal(swapRes.updatedNodes, 3);

  // Select matching layers finds all 3 nodes with color.secondary and zooms viewport.
  const selectRes = await harness.canvasBinding.selectMatchingLayers({
    path: 'color.secondary',
    kind: 'variable',
    scope: 'page',
    owner: 'foundry-token-path',
  });
  assert.equal(selectRes.ok, true);
  assert.equal(harness.selection.length, 3);
  assert.equal(harness.scrolledTo.length, 3);

  // Detach color.secondary from fills on selection.
  const detachRes = await harness.canvasBinding.detachTokenBinding({
    path: 'color.secondary',
    kind: 'variable',
    field: 'fills',
    scope: 'selection',
    owner: 'foundry-token-path',
  });
  assert.equal(detachRes.ok, true);
  assert.equal(detachRes.updatedNodes, 3);
  assert.ok(harness.getUndoCommits() >= 4);

  // Concept file remote library variable resolution succeeds when local variables are absent.
  harness.variables.length = 0;
  harness.selection.splice(0, harness.selection.length, frameNode);
  const conceptApply = await harness.canvasBinding.applyTokenToSelection({
    path: 'color.primary',
    tokenType: 'color',
    property: 'fills',
    includeDescendants: false,
    owner: 'foundry-token-path',
    isConcept: true,
  });
  assert.equal(conceptApply.ok, true);
  const firstFill = frameNode.fills?.[0];
  assert.ok(isRecord(firstFill) && isRecord(firstFill['boundVariables']) && isRecord(firstFill['boundVariables']['color']));
  assert.equal(firstFill['boundVariables']['color']['id'], 'R:1');

  // add-fill appends without wiping existing paints; fills preserves secondary paints.
  const addFillRes = await harness.canvasBinding.applyTokenToSelection({
    path: 'color.primary',
    tokenType: 'color',
    property: 'add-fill',
    includeDescendants: false,
    owner: 'foundry-token-path',
    isConcept: true,
  });
  assert.equal(addFillRes.ok, true);
  assert.equal(frameNode.fills?.length, 2);

  // Multi-mode foundry-native-cells mapping matches selectMatchingLayers with logical token path.
  const mappedVar = harness.figma.variables.createVariable('multi/accent', col, 'COLOR');
  mappedVar.setPluginData('foundry-native-cells', JSON.stringify({ m1: 'm_0_light:multi.accent' }));
  harness.variables.push(mappedVar);
  childRect.fills = [harness.figma.variables.setBoundVariableForPaint({ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }, 'color', mappedVar)];
  const mappedSelectRes = await harness.canvasBinding.selectMatchingLayers({
    path: 'multi.accent',
    kind: 'variable',
    scope: 'page',
    owner: 'foundry-token-path',
  });
  assert.equal(mappedSelectRes.ok, true);
  assert.deepEqual([...(mappedSelectRes.matchedIds ?? [])], ['N:2']);

  const missingApply = await harness.canvasBinding.applyTokenToSelection({
    path: 'color.unpublished',
    tokenType: 'color',
    property: 'fills',
    includeDescendants: false,
    owner: 'foundry-token-path',
    isConcept: true,
  });
  assert.equal(missingApply.ok, false);
  assert.match(missingApply.message, /Publish the library file first/i);
});

await test('controller enforces Concept-file permissions (allows canvas actions, blocks source edits) and inspects unmanaged variables in managed collections', async () => {
  const messages: Record<string, unknown>[] = [];
  const data = new Map<string, string>();
  const device = new Map<string, unknown>();
  const collections: Array<Record<string, unknown>> = [];
  const variables: MockVariable[] = [];
  const node = makeMockNode({ id: 'N:10', name: 'Hero', type: 'RECTANGLE' });
  const selection: MockNode[] = [node];
  const waiters = new Set<() => void>();

  const ui = {
    onmessage: (_message: unknown): void => undefined,
    postMessage: (msg: unknown) => {
      if (isRecord(msg)) messages.push(msg);
      for (const notify of waiters) notify();
    },
  };

  const api = {
    mixed: Symbol('mixed'),
    fileKey: 'concept-key',
    ui,
    root: {
      name: 'Concept Doc',
      findAll: () => [node],
      getPluginData: (k: string) => data.get(k) ?? '',
      setPluginData: (k: string, v: string) => {
        data.set(k, v);
      },
    },
    currentPage: {
      get selection() {
        return selection;
      },
      set selection(next: MockNode[]) {
        selection.splice(0, selection.length, ...next);
      },
      findAll: () => [node],
    },
    viewport: { scrollAndZoomIntoView: () => undefined },
    loadAllPagesAsync: () => Promise.resolve(),
    showUI: () => undefined,
    notify: () => undefined,
    commitUndo: () => undefined,
    openExternal: () => undefined,
    loadFontAsync: () => Promise.resolve(),
    getLocalTextStylesAsync: () => Promise.resolve([]),
    getLocalEffectStylesAsync: () => Promise.resolve([]),
    getLocalPaintStylesAsync: () => Promise.resolve([]),
    createTextStyle: () => ({}),
    createEffectStyle: () => ({}),
    createPaintStyle: () => ({}),
    getStyleByIdAsync: () => Promise.resolve(null),
    clientStorage: {
      keysAsync: () => Promise.resolve([...device.keys()]),
      getAsync: (k: string) => Promise.resolve(device.get(k)),
      setAsync: (k: string, v: unknown) => {
        device.set(k, v);
        return Promise.resolve();
      },
      deleteAsync: (k: string) => {
        device.delete(k);
        return Promise.resolve();
      },
    },
    teamLibrary: {
      getAvailableLibraryVariableCollectionsAsync: () => Promise.resolve([]),
      getVariablesInLibraryCollectionAsync: () => Promise.resolve([]),
    },
    variables: {
      getLocalVariableCollectionsAsync: () => Promise.resolve(collections),
      getLocalVariablesAsync: () => Promise.resolve(variables),
      getVariableByIdAsync: (id: string) => Promise.resolve(variables.find(v => v.id === id) ?? null),
      createVariableCollection: (name: string) => {
        const col = {
          id: `c-${collections.length + 1}`,
          name,
          defaultModeId: 'm1',
          modes: [{ modeId: 'm1', name: 'Source' }],
          renameMode: () => undefined,
          addMode: () => 'm2',
          ...createPluginDataStore(),
        };
        collections.push(col);
        return col;
      },
      createVariable: (name: string, col: { id: string }, resolvedType: MockVariable['resolvedType']) => {
        const v: MockVariable = {
          id: `v-${variables.length + 1}`,
          key: `vk-${variables.length + 1}`,
          name,
          description: '',
          resolvedType,
          variableCollectionId: col.id,
          remote: false,
          scopes: [],
          hiddenFromPublishing: false,
          valuesByMode: { m1: resolvedType === 'COLOR' ? { r: 0, g: 0, b: 0, a: 1 } : 0 },
          setValueForMode: (mode: string, val: unknown) => {
            v.valuesByMode[mode] = val;
          },
          ...createPluginDataStore(),
        };
        variables.push(v);
        return v;
      },
      createVariableAlias: (v: { id: string }) => ({ type: 'VARIABLE_ALIAS', id: v.id }),
      setBoundVariableForPaint: (paint: Record<string, unknown>, field: string, v: { id: string } | null) => ({
        ...paint,
        boundVariables: v ? { [field]: { type: 'VARIABLE_ALIAS', id: v.id } } : {},
      }),
      setBoundVariableForEffect: (effect: Record<string, unknown>, field: string, v: { id: string } | null) => ({
        ...effect,
        boundVariables: v ? { [field]: { type: 'VARIABLE_ALIAS', id: v.id } } : {},
      }),
    },
  };

  runInNewContext(controllerCode, { figma: api, __html__: '', setTimeout, clearTimeout, console, Symbol, Promise });

  const send = async (payload: Record<string, unknown>, expectType: string): Promise<Record<string, unknown>> => {
    const start = messages.length;
    ui.onmessage(payload);
    const poll = async (attempt: number): Promise<Record<string, unknown>> => {
      const hit = messages.slice(start).find(msg => msg['type'] === expectType || msg['type'] === 'error');
      if (hit) return hit;
      if (attempt >= 50) throw new Error(`Timed out waiting for ${expectType}`);
      await new Promise<void>(resolve => {
        waiters.add(() => resolve());
        setTimeout(() => resolve(), 25);
      });
      return poll(attempt + 1);
    };
    return poll(0);
  };

  const work = openWorkspace('Lib', [
    {
      path: 'tokens.json',
      text: JSON.stringify({
        brand: { accent: { $type: 'color', $value: { colorSpace: 'srgb', components: [0.2, 0.5, 0.9] } } },
      }),
    },
  ]);
  const bundle = await figmaBundle(work);

  // Pull as Library first so collection & variable exist locally.
  const pulled = await send({ type: 'pull', bundle, concept: false }, 'pulled');
  assert.equal(pulled['type'], 'pulled');

  // Switch connection to Concept mode (`remember-connection` with `concept: true`).
  const conn = 'https://foundry.lindstruct.com/figma/workspaces/' + 'a'.repeat(64) + '/files/' + 'b'.repeat(64) + '#' + 'c'.repeat(64);
  await send({ type: 'remember-connection', connection: conn, name: 'Concept', concept: true }, 'connection-saved');

  // Definition mutation must still fail in Concept file.
  const blockedEdit = await send({ type: 'restore-preview', path: 'brand.accent', revision: bundle.revision, expected: { r: 0.2, g: 0.5, b: 0.9, a: 1 } }, 'error');
  assert.equal(blockedEdit['type'], 'error');
  assert.match(String(blockedEdit['message']), /Concept files use shared library tokens/i);

  // Canvas apply-token succeeds in Concept file!
  const canvasResult = await send(
    { type: 'apply-token', tokenPath: 'brand.accent', tokenType: 'color', property: 'fills', includeDescendants: false },
    'canvas-result',
  );
  assert.equal(canvasResult['type'], 'canvas-result');
  assert.equal(canvasResult['ok'], true);

  // Switch back to Library and create an unmanaged local variable inside the managed collection.
  await send({ type: 'remember-connection', connection: conn, name: 'Library', concept: false }, 'connection-saved');
  const col = collections[0];
  assert.ok(col && typeof col['id'] === 'string');
  const manualVar: MockVariable = {
    id: 'v-manual',
    key: 'vk-manual',
    name: 'surface/card',
    description: 'Manual Figma var',
    resolvedType: 'COLOR',
    variableCollectionId: col['id'],
    remote: false,
    scopes: ['SHAPE_FILL'],
    hiddenFromPublishing: false,
    valuesByMode: { m1: { r: 0.95, g: 0.95, b: 0.95, a: 1 } },
    setValueForMode: () => undefined,
    ...createPluginDataStore(),
  };
  variables.push(manualVar);

  const inspectedState = await send({ type: 'inspect' }, 'state');
  const unmapped = isUnknownArray(inspectedState['unmappedVariables']) ? inspectedState['unmappedVariables'].filter(isRecord) : [];
  assert.equal(unmapped.length, 1);
  assert.equal(unmapped[0]?.['id'], 'v-manual');
  assert.equal(unmapped[0]?.['name'], 'surface/card');
});

await test('plugin + New token (`action: "create"`) and opt-in `appendNativeVariablesToWorkspace` produce valid DTCG token files with $extensions["com.figma"]', async () => {
  const work = openWorkspace('CreateAndAdopt', [
    {
      path: 'tokens/base.json',
      text: JSON.stringify({
        color: {
          primary: { $type: 'color', $value: { colorSpace: 'srgb', components: [0.1, 0.2, 0.3] } },
        },
      }),
    },
  ]);

  // Create a brand new token inside a nested non-existent group with custom Figma scopes + hiddenFromPublishing.
  const createReview = prepareSourceEdit(
    work,
    { file: 'tokens/base.json', path: 'surface.banner.bg', before: null },
    {
      create: true,
      groupOnly: false,
      file: 'tokens/base.json',
      path: 'surface.banner.bg',
      name: 'surface.banner.bg',
      type: 'color',
      value: '{color.primary}',
      description: 'Banner background',
    },
    'create',
    { scopes: ['ALL_FILLS'], hiddenFromPublishing: true },
  );
  assert.equal(createReview.validationErrors?.length ?? 0, 0);
  const createdBundle = await figmaBundle(createReview.next);
  const bannerRow = createdBundle.variables.find(row => row.path === 'surface.banner.bg');
  assert.ok(bannerRow);
  assert.deepEqual(bannerRow.scopes, ['ALL_FILLS']);
  assert.equal(bannerRow.hiddenFromPublishing, true);

  // Adopt unmanaged local variables opt-in into existing file.
  const adoptReview = appendNativeVariablesToWorkspace(
    createReview.next,
    'tokens/base.json',
    [{ id: 'c1', name: 'Source', defaultModeId: 'm1', modes: [{ modeId: 'm1', name: 'Source' }] }],
    [
      {
        id: 'v-new-1',
        name: 'spacing/cardGap',
        resolvedType: 'FLOAT',
        variableCollectionId: 'c1',
        scopes: ['GAP'],
        valuesByMode: { m1: 12 },
      },
    ],
    ['v-new-1'],
  );
  assert.equal(adoptReview.validationErrors?.length ?? 0, 0);
  const adoptedBundle = await figmaBundle(adoptReview.next);
  const gapRow = adoptedBundle.variables.find(row => row.path === 'spacing.cardGap');
  assert.ok(gapRow);
  assert.equal(gapRow.type, 'FLOAT');
  assert.equal(gapRow.value, 12);

  // Empty scopes [] is preserved in $extensions["com.figma"] and groupPrefix prefixes adopted paths.
  const hiddenOnlyReview = prepareSourceEdit(
    adoptReview.next,
    { file: 'tokens/base.json', path: 'ref.secret.token', before: null },
    {
      create: true,
      groupOnly: false,
      file: 'tokens/base.json',
      path: 'ref.secret.token',
      name: 'ref.secret.token',
      type: 'color',
      value: '{color.primary}',
      description: '',
    },
    'create',
    { scopes: [], hiddenFromPublishing: false },
  );
  const hiddenBundle = await figmaBundle(hiddenOnlyReview.next);
  const secretRow = hiddenBundle.variables.find(row => row.path === 'ref.secret.token');
  assert.ok(secretRow);
  assert.deepEqual(secretRow.scopes, []);

  const prefixedAdopt = appendNativeVariablesToWorkspace(
    hiddenOnlyReview.next,
    'tokens/base.json',
    [{ id: 'c1', name: 'Source', defaultModeId: 'm1', modes: [{ modeId: 'm1', name: 'Source' }] }],
    [
      {
        id: 'v-new-2',
        name: 'cardPad',
        resolvedType: 'FLOAT',
        variableCollectionId: 'c1',
        scopes: ['GAP'],
        valuesByMode: { m1: 16 },
      },
    ],
    ['v-new-2'],
    undefined,
    'imported.layout',
  );
  const prefixedBundle = await figmaBundle(prefixedAdopt.next);
  const prefixedRow = prefixedBundle.variables.find(row => row.path === 'imported.layout.cardPad');
  assert.ok(prefixedRow);
  assert.equal(prefixedRow.value, 16);
});
