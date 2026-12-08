import assert from 'node:assert/strict';
import { test } from 'node:test';
import { figmaBundle } from '../integrations/figma/projection.ts';
import { importNativeVariables } from '../integrations/figma/import-native.ts';
import { compileResolver, isResolverFile } from '../lib/resolver.ts';
import { openWorkspace } from '../lib/workspace.ts';

await test('imports a single single-mode collection into an editable DTCG snapshot with aliases and $root', async () => {
  const result = importNativeVariables(
    'Design System',
    [
      {
        id: 'col-1',
        name: 'Tokens',
        defaultModeId: 'mode-1',
        modes: [{ modeId: 'mode-1', name: 'Source' }],
      },
    ],
    [
      {
        id: 'var-ocean',
        name: 'reference/color/ocean',
        description: 'Primary ocean blue\nSource: tokens.json · reference.color.ocean',
        resolvedType: 'COLOR',
        variableCollectionId: 'col-1',
        scopes: ['ALL_FILLS'],
        valuesByMode: { 'mode-1': { r: 0.07, g: 0.37, b: 0.58, a: 0.5 } },
      },
      {
        id: 'var-accent',
        name: 'system/color/accent',
        resolvedType: 'COLOR',
        variableCollectionId: 'col-1',
        scopes: ['ALL_FILLS'],
        valuesByMode: { 'mode-1': { type: 'VARIABLE_ALIAS', id: 'var-ocean' } },
      },
      {
        id: 'var-gap',
        name: 'space',
        resolvedType: 'FLOAT',
        variableCollectionId: 'col-1',
        scopes: ['GAP'],
        valuesByMode: { 'mode-1': 8 },
      },
      {
        id: 'var-gap-lg',
        name: 'space/lg',
        resolvedType: 'FLOAT',
        variableCollectionId: 'col-1',
        scopes: [],
        valuesByMode: { 'mode-1': { type: 'VARIABLE_ALIAS', id: 'var-gap' } },
      },
      {
        id: 'var-ratio',
        name: 'scale/ratio',
        resolvedType: 'FLOAT',
        variableCollectionId: 'col-1',
        scopes: [],
        valuesByMode: { 'mode-1': 1.5 },
      },
      {
        id: 'var-font',
        name: 'font/sans',
        resolvedType: 'STRING',
        variableCollectionId: 'col-1',
        scopes: ['FONT_FAMILY'],
        valuesByMode: { 'mode-1': 'Roboto' },
      },
      {
        id: 'var-flag',
        name: 'feature/enabled',
        resolvedType: 'BOOLEAN',
        variableCollectionId: 'col-1',
        scopes: [],
        valuesByMode: { 'mode-1': true },
      },
    ],
  );

  assert.equal(result.importedCount, 6);
  assert.equal(result.skippedCount, 1);
  assert.equal(result.nativeOptions, undefined);
  assert.equal(result.primaryCollectionId, 'col-1');
  assert.equal(result.files.length, 1);
  assert.equal(result.files[0]?.path, 'tokens.tokens.json');

  const workspace = openWorkspace(result.name, result.files);
  assert.deepEqual([...workspace.graph.issues], []);
  assert.deepEqual([...workspace.graph.validation], []);
  assert.equal(workspace.graph.tokens.get('reference.color.ocean')?.node.$description, 'Primary ocean blue');
  assert.equal(workspace.graph.tokens.get('space.$root')?.type, 'dimension');
  assert.equal(workspace.graph.tokens.get('space.lg')?.type, 'dimension');
  assert.equal(workspace.graph.tokens.get('scale.ratio')?.type, 'number');
  assert.equal(workspace.graph.tokens.get('font.sans')?.type, 'fontFamily');
  assert.equal(workspace.graph.tokens.get('feature.enabled'), undefined);

  const bundle = await figmaBundle(workspace, result.nativeOptions);
  assert.equal(bundle.variables.length, 6);
  assert.equal(bundle.unsupported.length, 0);
  assert.equal(bundle.variables.find(v => v.path === 'reference.color.ocean')?.editable, true);
  assert.equal(bundle.variables.find(v => v.path === 'system.color.accent')?.alias, 'reference.color.ocean');
  assert.equal(result.variableByGroup[JSON.stringify(['col-1', 'space.$root'])], 'var-gap');
});

await test('imports multi-mode and multi-collection variables into a resolver + mappings without issues', async () => {
  const result = importNativeVariables(
    'Multi Theme',
    [
      {
        id: 'col-prim',
        name: 'Primitives',
        defaultModeId: 'm-prim',
        modes: [{ modeId: 'm-prim', name: 'Value' }],
      },
      {
        id: 'col-theme',
        name: 'Theme',
        defaultModeId: 'm-light',
        modes: [
          { modeId: 'm-light', name: 'Light' },
          { modeId: 'm-dark', name: 'Dark' },
        ],
      },
    ],
    [
      {
        id: 'v-white',
        name: 'palette/white',
        resolvedType: 'COLOR',
        variableCollectionId: 'col-prim',
        valuesByMode: { 'm-prim': { r: 1, g: 1, b: 1, a: 1 } },
      },
      {
        id: 'v-ink',
        name: 'palette/ink',
        resolvedType: 'COLOR',
        variableCollectionId: 'col-prim',
        valuesByMode: { 'm-prim': { r: 0.1, g: 0.1, b: 0.12, a: 1 } },
      },
      {
        id: 'v-surface',
        name: 'surface/bg',
        resolvedType: 'COLOR',
        variableCollectionId: 'col-theme',
        valuesByMode: {
          'm-light': { type: 'VARIABLE_ALIAS', id: 'v-white' },
          'm-dark': { type: 'VARIABLE_ALIAS', id: 'v-ink' },
        },
      },
    ],
  );

  assert.equal(result.importedCount, 3);
  assert.ok(result.nativeOptions?.mappings?.length === 2);
  const workspace = openWorkspace(result.name, result.files);
  const resolverFile = workspace.files.find(isResolverFile);
  assert.ok(resolverFile);
  const compiled = compileResolver(resolverFile, workspace.files);
  assert.deepEqual(compiled.issues, []);

  const bundle = await figmaBundle(workspace, result.nativeOptions);
  assert.equal(bundle.unsupported.length, 0);
  const lightSurface = bundle.variables.find(
    v => v.target?.mode.name === 'Light' && v.target.token === 'surface.bg',
  );
  const darkSurface = bundle.variables.find(
    v => v.target?.mode.name === 'Dark' && v.target.token === 'surface.bg',
  );
  assert.ok(lightSurface && darkSurface);
  assert.deepEqual(lightSurface.value, { r: 1, g: 1, b: 1, a: 1 });
  assert.deepEqual(darkSurface.value, { r: 0.1, g: 0.1, b: 0.12, a: 1 });
  assert.equal(
    result.variableByGroup[JSON.stringify(['col-theme', 'surface.bg'])],
    'v-surface',
  );
});
