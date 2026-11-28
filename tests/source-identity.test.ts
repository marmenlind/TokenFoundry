import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openWorkspace, reviewBulkEdit, reviewDelete, reviewEdit, reviewProposal, reviewMove, reviewSource } from '../lib/workspace.ts';
import { referenceConsumers } from '../lib/document.ts';
import { figmaBundle, proposalReview, readBundle } from '../integrations/figma/projection.ts';
import { changedValues, importedValue } from '../integrations/figma/merge.ts';

await test('self-contained exports share equivalent dependencies without rewriting either source', () => {
  const sources = [
    { path: 'buttons.tokens.json', text: '\uFEFF{\r\n  "base":{"$type":"number","gap":{"$value":8}},"button":{"$type":"number","$value":"{base.gap}"}\r\n}' },
    { path: 'cards.tokens.json', text: '{"base":{"gap":{"$value":8},"$type":"number"},"card":{"$type":"number","$value":"{base.gap}"}}\n' },
  ];
  for (const order of [sources, sources.toReversed()]) {
    const workspace = openWorkspace('Components', order);
    assert.equal(workspace.graph.issues.size, 0);
    assert.equal(workspace.graph.documentDiagnostics.length, 0);
    assert.equal(workspace.graph.resolved.get('button'), 8);
    assert.equal(workspace.graph.resolved.get('card'), 8);
    assert.deepEqual(workspace.graph.definitions.get('base.gap')?.map(token => token.file), ['buttons.tokens.json', 'cards.tokens.json']);
    assert.deepEqual(workspace.files.map(({ path, text }) => ({ path, text })), order);
  }
});

await test('local aliases and explicit pointers remain resolvable when another document has different same-named tokens', () => {
  const workspace = openWorkspace('Independent documents', [
    { path: 'a.tokens.json', text: '{"base":{"$type":"number","$value":1},"a":{"$type":"number","$value":"{base}"}}' },
    { path: 'b.tokens.json', text: '{"base":{"$type":"number","$value":2},"b":{"$type":"number","$value":"{base}"}}' },
    { path: 'links.tokens.json', text: '{"explicit":{"$type":"number","$value":{"$ref":"b.tokens.json#/base/$value"}},"ambiguous":{"$type":"number","$value":"{base}"}}' },
  ]);
  assert.equal(workspace.graph.resolved.get('a'), 1);
  assert.equal(workspace.graph.resolved.get('b'), 2);
  assert.equal(workspace.graph.resolved.get('explicit'), 2);
  assert.match(workspace.graph.issues.get('base') ?? '', /a\.tokens\.json, b\.tokens\.json/u);
  assert.match(workspace.graph.issues.get('ambiguous') ?? '', /Conflicting source definitions/u);
  assert.equal(workspace.graph.scopedLinks.get('b.tokens.json')?.get('b')?.get('["$value"]')?.file, 'b.tokens.json');
});

await test('matching alias text does not hide different document-relative reference meaning', () => {
  const workspace = openWorkspace('Relative references', [
    { path: 'a/palette.tokens.json', text: '{"ink":{"$type":"number","$value":1}}' },
    { path: 'b/palette.tokens.json', text: '{"ink":{"$type":"number","$value":2}}' },
    { path: 'a/component.tokens.json', text: '{"tone":{"$type":"number","$value":{"$ref":"palette.tokens.json#/ink/$value"}},"a":{"$type":"number","$value":"{tone}"}}' },
    { path: 'b/component.tokens.json', text: '{"tone":{"$type":"number","$value":{"$ref":"palette.tokens.json#/ink/$value"}},"b":{"$type":"number","$value":"{tone}"}}' },
  ]);
  assert.equal(workspace.graph.resolved.get('a'), 1);
  assert.equal(workspace.graph.resolved.get('b'), 2);
  assert.match(workspace.graph.issues.get('tone') ?? '', /Conflicting source definitions/u);
});

await test('equal resolved values do not erase distinct authored definitions or metadata', () => {
  const workspace = openWorkspace('Authorship', [
    { path: 'a.tokens.json', text: '{"one":{"$type":"number","$value":1},"alias":{"$type":"number","$value":"{one}"},"label":{"$type":"number","$value":1,"$description":"First"}}' },
    { path: 'b.tokens.json', text: '{"alias":{"$type":"number","$value":1},"label":{"$type":"number","$value":1,"$description":"Second"}}' },
  ]);
  assert.match(workspace.graph.issues.get('alias') ?? '', /Conflicting source definitions/u);
  assert.match(workspace.graph.issues.get('label') ?? '', /Conflicting source definitions/u);
});

await test('a source-specific repair does not rewrite another document or lose its local reference', () => {
  const workspace = openWorkspace('Repair', [
    { path: 'a.tokens.json', text: '{"base":{"$type":"number","$value":1},"a":{"$type":"number","$value":"{base}"}}' },
    { path: 'b.tokens.json', text: '{"base":{"$type":"number","$value":2},"b":{"$type":"number","$value":"{base}"}}' },
  ]);
  const repaired = reviewSource(workspace, 'b.tokens.json', '{"base":{"$type":"number","$value":1},"b":{"$type":"number","$value":"{base}"}}').next;
  assert.equal(repaired.graph.issues.size, 0);
  assert.equal(repaired.files[0]?.text, workspace.files[0]?.text);
  assert.equal(repaired.graph.resolved.get('b'), 1);
  assert.equal(reviewEdit(repaired, 'a.tokens.json', { path: 'a', create: false, node: { $value: 5 } }).next.graph.resolved.get('b'), 1);
});

await test('logical edits update every equivalent origin and Figma round trips retain that ownership', async () => {
  const workspace = openWorkspace('Components', [
    { path: 'buttons.tokens.json', text: '\uFEFF{\r\n "base":{"$type":"number","$value":8},"button":{"$type":"number","$value":"{base}"}\r\n}\r\n' },
    { path: 'cards.tokens.json', text: '{"base":{"$type":"number","$value":8},"card":{"$type":"number","$value":"{base}"}}\n' },
  ]);
  assert.deepEqual([...referenceConsumers(workspace.graph, 'base').direct].toSorted(), ['button', 'card']);
  const edited = reviewEdit(workspace, 'buttons.tokens.json', { path: 'base', create: false, node: { $value: 9 } });
  assert(edited.file.includes('buttons.tokens.json') && edited.file.includes('cards.tokens.json'));
  assert.equal(edited.next.graph.resolved.get('card'), 9);
  assert.equal(edited.next.files[0]?.text, workspace.files[0]?.text.replace('8', '9'));
  assert.equal(edited.next.files[1]?.text, workspace.files[1]?.text.replace('8', '9'));
  const bulk = reviewBulkEdit(workspace, ['base'], { kind: 'description', value: 'Shared spacing' });
  assert.equal(bulk.next.graph.issues.size, 0);
  assert(bulk.next.files.every(file => file.text.includes('Shared spacing')));
  const bundle = await readBundle(JSON.stringify(await figmaBundle(workspace)));
  assert.deepEqual(bundle.variables.find(row => row.path === 'base')?.files, ['buttons.tokens.json', 'cards.tokens.json']);
  const local = new Map(bundle.variables.map(row => [row.path, importedValue(row)]));
  local.set('base', 12);
  const proposal = changedValues(bundle, local);
  const applied = proposalReview(workspace, bundle, proposal).next;
  assert.equal(applied.graph.resolved.get('button'), 12);
  assert.equal(applied.graph.resolved.get('card'), 12);
  assert.equal(applied.graph.issues.size, 0);
  assert.throws(() => reviewMove(workspace, { path: 'base', to: 'other', file: 'buttons.tokens.json' }, true), /multiple files/u);
});

await test('ambiguous logical edits require a source-specific choice', () => {
  const workspace = openWorkspace('Ambiguous', [
    { path: 'a.tokens.json', text: '{"gap":{"$type":"number","$value":1}}' },
    { path: 'b.tokens.json', text: '{"gap":{"$type":"number","$value":2}}' },
  ]);
  assert.throws(() => reviewEdit(workspace, 'a.tokens.json', { path: 'gap', create: false, node: { $value: 3 } }), /Choose a source file/u);
  assert.throws(() => reviewProposal(workspace, JSON.stringify({ schemaVersion: 1, changes: [{ path: 'gap', before: 1, after: 3 }] })), /Choose a source file/u);
});

await test('shared pointer edits retain reference meaning after rebasing each physical origin', () => {
  const text = '{"base":{"$type":"number","$value":8},"linked":{"$type":"number","$value":4}}';
  const workspace = openWorkspace('Pointers', [{ path: 'a.tokens.json', text }, { path: 'nested/b.tokens.json', text }]);
  const next = reviewEdit(workspace, 'a.tokens.json', { path: 'linked', create: false, node: { $value: { $ref: '#/base/$value' } } }).next;
  assert.equal(next.graph.issues.size, 0);
  assert.equal(next.graph.resolved.get('linked'), 8);
  assert(next.graph.equivalentDefinitions.has('linked'));
  assert.equal(next.graph.scopedLinks.get('nested/b.tokens.json')?.get('linked')?.get('["$value"]')?.file, 'a.tokens.json');
});

await test('deleting an unused shared logical token removes every equivalent physical copy', () => {
  const text = '{"keep":{"$type":"number","$value":8},"unused":{"$type":"number","$value":4}}';
  const workspace = openWorkspace('Components', [{ path: 'a.tokens.json', text }, { path: 'b.tokens.json', text }]);
  const review = reviewDelete(workspace, ['unused']);
  assert.equal(review.next.graph.issues.size, 0);
  assert(!review.next.graph.tokens.has('unused'));
  assert(review.next.files.every(file => !file.text.includes('unused')));
  assert.equal(review.next.graph.resolved.get('keep'), 8);
});
