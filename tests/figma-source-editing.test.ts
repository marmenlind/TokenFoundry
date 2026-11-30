import { authoredChanges, revertSourceChange } from '../figma/source-review.ts';
import { carrySource, rebaseSourceForm } from '../figma/source-switch.ts';
import type { RepositoryConflict } from '../lib/repository-conflict.ts';
import { RepositoryConflicts } from '../lib/repository-merge.ts';
import { projectSources, readProject } from '../lib/project.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openWorkspace, reviewEdit } from '../lib/workspace.ts';
import { figmaBundle } from '../integrations/figma/projection.ts';
import { sourceChanges } from '../integrations/figma/source-changes.ts';
import { proposalPull } from '../integrations/figma/proposal-pull.ts';
import { nativeSourceCandidate, originalTarget, prepareSourceEdit, referencedTarget, sourceTokens, sourceWorkspace } from '../figma/source-editing.ts';
import { displayInput } from '../editor/lib/token-input.ts';
import type { Draft } from '../editor/lib/draft.ts';
import type { SourceTarget } from '../figma/source-forms.ts';
import { tokenPointer } from '../lib/token-path.ts';
import { requireValue } from '../lib/json.ts';
import { createWorkspace, pairDocument, receiveChanges, workspaceSource } from '../integrations/workspace/model.ts';
import { identifySubmission } from '../integrations/figma/submission.ts';
const work = () => openWorkspace('Source', [{ path: 'tokens.json', text: JSON.stringify({
  base: { $type: 'dimension', gap: { $value: { value: 1.25, unit: 'rem' }, $description: 'Keep', $extensions: { vendor: { exact: true } } } },
  derived: { $extends: '{base}' }, pointer: { $type: 'dimension', $ref: '#/base/gap/$value' },
  field: { $type: 'number', $ref: '#/base/gap/$value/value' },
  font: { $type: 'fontFamily', $value: ['Noto Sans', 'sans-serif'] },
}) }]);
function draft(target: SourceTarget, value: string): Extract<Draft, { create: false }> { return { create: false, mode: 'inspector', column: 'value', path: target.path, name: target.path,
  type: target.type, original: target.before, originalDescription: '', description: 'Keep', value }; }
await test('source-only values, inherited overrides and pointer actions preserve authored definitions', async () => {
  const original = work(), token = (path: string) => requireValue(sourceTokens(original).find(row => row.path === path), path);
  const projected = await figmaBundle(original);
  assert.equal(projected.variables.find(row => row.path === 'font')?.projection, 'approximate');
  assert(!projected.variables.some(row => row.path === 'base.gap'));
  const inherited = token('derived.gap').target;
  assert.equal(originalTarget(original, inherited).path, 'base.gap');
  const override = prepareSourceEdit(original, inherited, draft(inherited, '{"value":2,"unit":"rem"}'), 'override').next;
  assert.deepEqual(override.graph.resolved.get('derived.gap'), { value: 2, unit: 'rem' });
  assert.deepEqual(override.graph.resolved.get('base.gap'), { value: 1.25, unit: 'rem' });
  const target = requireValue(sourceTokens(override).find(row => row.path === 'derived.gap'), 'override').target;
  const restored = prepareSourceEdit(override, target, draft(target, ''), 'restore').next;
  assert.deepEqual(restored.graph.resolved.get('derived.gap'), original.graph.resolved.get('derived.gap'));
  assert.equal(referencedTarget(original, token('pointer').target).path, 'base.gap');
  const field = referencedTarget(original, token('field').target);
  assert.equal(field.type, 'number');
  const changedField = prepareSourceEdit(original, field, draft(field, '3'), 'edit').next;
  assert.deepEqual(changedField.graph.resolved.get('base.gap'), { value: 3, unit: 'rem' });
  const pointer = token('pointer').target;
  assert.throws(() => prepareSourceEdit(original, pointer, draft(pointer, '{"value":3,"unit":"px"}'), 'reference'), /Replace with value/u);
  const replaced = prepareSourceEdit(original, pointer, draft(pointer, '{"value":3,"unit":"px"}'), 'replace').next;
  assert.equal(replaced.graph.tokens.get('pointer')?.node.$ref, undefined);
  assert.deepEqual(replaced.graph.resolved.get('pointer'), { value: 3, unit: 'px' });
  const font = token('font');
  assert.deepEqual(JSON.parse(displayInput(font.token.type, font.token.value)), font.token.value);
  const edited = prepareSourceEdit(original, font.target, { ...draft(font.target, '["Noto Serif","serif"]'), original: font.token.value, description: '' }, 'edit').next;
  assert.deepEqual(edited.graph.resolved.get('font'), ['Noto Serif', 'serif']);
  assert.throws(() => prepareSourceEdit(changedField, field, draft(field, '4'), 'edit'), /changed/u);
});
await test('source proposals reconcile metadata and source-only edits, reject stale baselines, and retry compactly', async () => {
  const original = work(), baseline = await figmaBundle(original);
  const changed = reviewEdit(original, 'tokens.json', { path: 'base.gap', create: false, node: { $value: { value: 2, unit: 'rem' } } }).next;
  const proposal = sourceChanges(baseline, changed);
  const independent = reviewEdit(original, 'tokens.json', { path: 'font', create: false, node: { $description: 'Independent' } }).next;
  const result = await proposalPull(independent, baseline, proposal);
  assert.equal(result.conflicts.length, 0);
  assert.deepEqual(result.review?.next.graph.resolved.get('base.gap'), { value: 2, unit: 'rem' });
  assert.equal(result.review?.next.graph.tokens.get('font')?.node.$description, 'Independent');
  const concurrent = reviewEdit(original, 'tokens.json', { path: 'base.gap', create: false, node: { $value: { value: 4, unit: 'rem' } } }).next;
  const conflict = await proposalPull(concurrent, baseline, proposal);
  assert(conflict.conflicts.length);
  const resolved = await proposalPull(concurrent, baseline, proposal, conflict.conflicts.map(row => ({ path: row.path, value: row.local })));
  assert.deepEqual(resolved.review?.next.graph.resolved.get('base.gap'), { value: 2, unit: 'rem' });
  await assert.rejects(proposalPull(original, baseline, { ...proposal, changes: proposal.changes.map(row => ({ ...row, before: 'wrong' })) }), /baseline/u);
  let state = pairDocument(await createWorkspace('a'.repeat(64), { name: 'Source', files: baseline.files, baseline: baseline.files }), { id: 'library', name: 'Library', role: 'library' });
  const identified = await identifySubmission(proposal, '', state.id);
  const accepted = await receiveChanges(state, 'library', identified);
  assert(accepted.accepted); state = accepted.state;
  assert.deepEqual(workspaceSource(state).files, changed.files.map(({ path, text }) => ({ path, text })));
  assert.deepEqual(state.documents[0]?.submissions?.[0]?.proposal.changes, []);
  const retried = await receiveChanges(state, 'library', identified);
  assert(retried.accepted); assert.deepEqual(retried.state, state);
  const concept = pairDocument(state, { id: 'concept', name: 'Concept', role: 'concept' });
  await assert.rejects(receiveChanges(concept, 'concept', identified), /library|read.only/iu);
  assert.deepEqual(sourceWorkspace(baseline, new Map(baseline.variables.map(row => [row.path, row.value]))).files, original.files);
});

await test('approximate previews retain canonical color spaces, rem units and font stacks until an explicit source review', async () => {
  const previewWork = openWorkspace('Preview', [{ path: 'tokens.json', text: JSON.stringify({
    color: { $type: 'color', $value: { colorSpace: 'oklch', components: [0.6, 0.08, 240], alpha: 0.8 } },
    gap: { $type: 'dimension', $value: { value: 1.25, unit: 'rem' } }, font: { $type: 'fontFamily', $value: ['Noto Sans', 'sans-serif'] }
  }) }]);
  const bundle = await figmaBundle(previewWork, { rootFontSize: 20 });
  assert.equal(bundle.variables.find(row => row.path === 'gap')?.scale, 20);
  assert(bundle.variables.every(row => !row.editable && row.projection === 'approximate'));
  const unchanged = sourceWorkspace(bundle, new Map(bundle.variables.map(row => [row.path, row.value])));
  assert.equal(unchanged.files[0]?.text, previewWork.files[0]?.text);
  const color = nativeSourceCandidate(bundle, 'color', { r: 0.25, g: 0.4, b: 0.6, a: 0.7 });
  assert.equal(typeof color === 'object' && color !== null && !Array.isArray(color) ? color['colorSpace'] : undefined, 'oklch');
  assert.deepEqual(nativeSourceCandidate(bundle, 'gap', 2), { value: 2, unit: 'rem' });
  assert.deepEqual(nativeSourceCandidate(bundle, 'font', 'Noto Serif'), ['Noto Serif', 'sans-serif']);
  assert.equal(previewWork.files[0]?.text, bundle.files[0]?.text);
  await assert.rejects(figmaBundle(previewWork, { rootFontSize: 0 }), /positive/u);
});

await test('inline Resolver definitions edit their physical context without changing other contexts or metadata', async () => {
  const original = openWorkspace('Contexts', [{ path: 'theme.resolver.json', text: JSON.stringify({ version: '2025.10',
    modifiers: { Appearance: { default: 'Light', contexts: {
      Light: [{ base: { $type: 'number', count: { $value: 4, $extensions: { vendor: { keep: true } } } }, inherited: { $extends: '{base}' }, measure: { $type: 'dimension', $value: { value: 4, unit: 'px' } }, field: { $type: 'number', $ref: '#/modifiers/Appearance/contexts/Light/0/measure/$value/value' }, gap: { $type: 'number', $value: 8 } }],
      Dark: [{ gap: { $type: 'number', $value: 16 } }]
    } } }, resolutionOrder: [{ $ref: '#/modifiers/Appearance' }] }) }]);
  const tokens = sourceTokens(original), light = requireValue(tokens.find(row => row.path === 'gap' && row.context === 'Appearance.Light'), 'Light gap');
  const changed = prepareSourceEdit(original, light.target, { ...draft(light.target, '12'), description: '' }, 'edit').next;
  const edited = sourceTokens(changed);
  assert.equal(edited.find(row => row.path === 'gap' && row.context === 'Appearance.Light')?.token.value, 12);
  assert.equal(edited.find(row => row.path === 'gap' && row.context === 'Appearance.Dark')?.token.value, 16);
  const inherited = requireValue(tokens.find(row => row.path === 'inherited.count'), 'inherited count');
  assert.deepEqual(originalTarget(original, inherited.target).parts, ['modifiers', 'Appearance', 'contexts', 'Light', '0', 'base', 'count']);
  const overridden = prepareSourceEdit(original, inherited.target, { ...draft(inherited.target, '6'), description: '' }, 'override').next;
  const override = requireValue(sourceTokens(overridden).find(row => row.path === 'inherited.count'), 'override');
  const restored = prepareSourceEdit(overridden, override.target, draft(override.target, ''), 'restore').next;
  assert.equal(sourceTokens(restored).find(row => row.path === 'inherited.count')?.token.value, 4);
  const field = requireValue(tokens.find(row => row.path === 'field'), 'inline pointer');
  const fieldTarget = referencedTarget(original, field.target);
  const fieldEdit = prepareSourceEdit(original, fieldTarget, { ...draft(fieldTarget, '6'), description: '' }, 'edit').next;
  assert.deepEqual(sourceTokens(fieldEdit).find(row => row.path === 'measure')?.token.value, { value: 6, unit: 'px' });
  const linked = prepareSourceEdit(original, light.target, { ...draft(light.target, '{"$ref":"#/base/count/$value"}'), description: '' }, 'reference').next;
  const pointerValue = sourceTokens(linked).find(row => row.path === 'gap' && row.context === 'Appearance.Light')?.token.value;
  assert(pointerValue && typeof pointerValue === 'object' && !Array.isArray(pointerValue) && typeof pointerValue['$ref'] === 'string');
  assert.deepEqual(tokenPointer(pointerValue['$ref'], 'theme.resolver.json').parts, ['modifiers', 'Appearance', 'contexts', 'Light', '0', 'base', 'count', '$value']);
  const bundle = await figmaBundle(changed, { mappings: [{ id: 'light', resolver: 'theme.resolver.json', inputs: { Appearance: 'Light' }, collection: { name: 'Tokens' }, mode: { name: 'Light' } }] });
  assert.equal(bundle.variables.find(row => row.path === 'light:gap')?.value, 12);
  assert.deepEqual(sourceTokens(changed).find(row => row.path === 'base.count')?.token.authoredNode['$extensions'], { vendor: { keep: true } });
  assert.throws(() => prepareSourceEdit(changed, light.target, draft(light.target, '14'), 'edit'), /changed/u);
});

await test('authored review includes metadata, composites and inline contexts, and reverts only the reviewed definition', async () => {
  const original = work(), baseline = await figmaBundle(original);
  const a = reviewEdit(original, 'tokens.json', { path: 'base.gap', create: false, node: { $value: { value: 2, unit: 'rem' } } }).next;
  const changed = reviewEdit(a, 'tokens.json', { path: 'font', create: false, node: { $description: 'Metadata edit' } }).next;
  const review = authoredChanges(baseline, changed);
  assert.deepEqual(review.tokens.map(row => row.path).toSorted(), ['base.gap', 'font']); assert.equal(review.files.length, 1);
  const gap = requireValue(review.tokens.find(row => row.path === 'base.gap'), 'gap');
  const restored = revertSourceChange(baseline, changed, gap).next;
  assert.deepEqual(restored.graph.resolved.get('base.gap'), original.graph.resolved.get('base.gap'));
  assert.equal(restored.graph.tokens.get('font')?.node.$description, 'Metadata edit');
  const remaining = authoredChanges(baseline, restored);
  assert.equal(revertSourceChange(baseline, restored, requireValue(remaining.tokens[0], 'remaining')).next.files[0]?.text, original.files[0]?.text);
  const later = reviewEdit(changed, 'tokens.json', { path: 'base.gap', create: false, node: { $description: 'Later edit' } }).next;
  assert.throws(() => revertSourceChange(baseline, later, gap), /changed/u);
  assert.equal(revertSourceChange(baseline, later, requireValue(authoredChanges(baseline, later).files[0], 'file')).next.files[0]?.text, original.files[0]?.text);
});
const switchWork = (name: string, value: number, extra = false) => openWorkspace(name, projectSources(name, [{ path: 'tokens.json', text: JSON.stringify({ gap: { $type: 'number', $value: value }, ...(extra ? { other: { $type: 'number', $value: 17 } } : {}) }) }]));
await test('carrying source edits reconciles conflicts and preserves the destination project identity and unrelated definitions', async () => {

  const original = switchWork('Original', 8), base = await figmaBundle(original);
  const pending = await figmaBundle(reviewEdit(original, 'tokens.json', { path: 'gap', create: false, node: { $value: 10 } }).next);
  const destination = await figmaBundle(switchWork('Destination', 12, true));
  let conflicts: RepositoryConflict[] = [];
  try { await carrySource(pending, base, new Map(pending.variables.map(row => [row.path, row.value])), destination); assert.fail('Expected a source conflict'); }
  catch (error) { assert(error instanceof RepositoryConflicts); conflicts = error.conflicts; }
  const carried = await carrySource(pending, base, new Map(pending.variables.map(row => [row.path, row.value])), destination, conflicts.map(conflict => ({ id: conflict.id, keep: 'draft' })));
  assert.equal(readProject(carried.bundle.files)?.projectId, readProject(destination.files)?.projectId);
  assert.equal(carried.bundle.variables.find(row => row.path === 'gap')?.value, 10);
  assert.equal(carried.bundle.variables.find(row => row.path === 'other')?.value, 17);
  assert.equal(carried.sourceBase?.revision, destination.revision);
});

await test('retained source input rebases explicitly without losing changed fields or stale-write protection', () => {
  const original = work(), target = requireValue(sourceTokens(original).find(row => row.path === 'base.gap'), 'gap').target;
  const form = { key: 'gap', target, action: 'edit' as const, draft: { ...draft(target, JSON.stringify({ value: 2.5, unit: 'rem' })), original: { value: 1.25, unit: 'rem' }, description: 'My description' } };
  const latest = reviewEdit(original, 'tokens.json', { path: 'base.gap', create: false, node: { $value: { value: 3, unit: 'rem' }, $description: 'Incoming description' } }).next;
  assert.throws(() => prepareSourceEdit(latest, form.target, form.draft, 'edit'), /changed/u);
  const rebased = rebaseSourceForm(latest, form);
  assert.equal(rebased.draft.value, JSON.stringify({ value: 2.5, unit: 'rem' })); assert.equal(rebased.draft.description, 'My description');
  const applied = prepareSourceEdit(latest, rebased.target, rebased.draft, 'edit').next.graph.tokens.get('base.gap');
  assert.deepEqual(applied?.value, { value: 2.5, unit: 'rem' }); assert.equal(applied?.node.$description, 'My description');
});
