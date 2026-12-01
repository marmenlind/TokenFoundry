import test from 'node:test';
import assert from 'node:assert/strict';
import { createTwoFilesPatch } from 'diff';
import { exportJsonChanges, exportPatch, reviewJsonChanges, reviewPatch } from '../lib/change-files.ts';
import { NoChanges, openWorkspace, reviewAddSources, reviewEdit, reviewMetadata, workspaceChanges } from '../lib/workspace.ts';
import { RepositoryConflicts } from '../lib/repository-merge.ts';
import type { RepositoryChoice } from '../lib/repository-merge.ts';
import { figmaBundle, proposalReview } from '../integrations/figma/projection.ts';
import { isTokenProposal } from '../integrations/figma/contract.ts';
import { projectSources, readProject } from '../lib/project.ts';

const original = '\uFEFF{\r\n  "gap": {"$type":"number","$value":8,"$extensions":{"example":{"keep":true}}},\r\n  "other": {"$type":"number","$value":3},\r\n  "alias": {"$type":"number","$value":"{gap}"}\r\n}\r\n';
const baseline = () => openWorkspace('Kit', [{ path: 'tokens.json', text: original }]);
const edit = (work: ReturnType<typeof baseline>, path: string, value: number) => reviewEdit(work, 'tokens.json', { path, create: false, node: { $value: value } }).next;
function importedChoices(run: () => unknown): RepositoryChoice[] {
  try { run(); } catch (failure) {
    assert(failure instanceof RepositoryConflicts);
    return failure.conflicts.map(conflict => ({ id: conflict.id, keep: 'repository' }));
  }
  throw new Error('Expected a meaningful conflicting definition.');
}

await test('DTCG subset import reviews replacements and preserves absent tokens, extensions, aliases and source identity', () => {
  const work = openWorkspace('Kit', projectSources('Kit', baseline().files));
  const incoming = [{ path: 'tokens.json', text: '{"gap":{"$type":"number","$value":1.6e1},"new":{"$type":"number","$value":4}}' }];
  const paths = new Map([['tokens.json', 'merge' as const]]);
  const run = () => reviewAddSources(work, incoming, paths);
  const choices = importedChoices(run);
  assert.equal(work.files[0]?.text, original);
  const next = reviewAddSources(work, incoming, paths, choices).next;
  assert.equal(next.graph.resolved.get('gap'), 16);
  assert.equal(next.graph.resolved.get('alias'), 16);
  assert.equal(next.graph.resolved.get('other'), 3);
  assert.equal(next.graph.resolved.get('new'), 4);
  assert.match(next.files[0]?.text ?? '', /"\$value":1\.6e1/u);
  assert.match(next.files[0]?.text ?? '', /"\$extensions":\{"example":\{"keep":true\}\}/u);
  assert((next.files[0]?.text ?? '').startsWith('\uFEFF{\r\n'));
  assert.equal(readProject(next.files)?.sourceIds['tokens.json'], readProject(work.files)?.sourceIds['tokens.json']);
  const later = edit(work, 'gap', 10);
  assert.throws(() => reviewAddSources(later, incoming, paths, choices), RepositoryConflicts);
  const keep = importedChoices(run).map(choice => ({ id: choice.id, keep: 'draft' as const }));
  assert.equal(reviewAddSources(work, incoming, paths, keep).next.graph.resolved.get('gap'), 8);
  const opaque = openWorkspace('Metadata', [{ path: 'tokens.json', text: '{"gap":{"$type":"number","$value":1,"$extensions":{"example":{"$ref":"opaque","keep":true}}}}' }]);
  const partial = [{ path: 'tokens.json', text: '{"gap":{"$extensions":{"example":{"$value":"metadata"}}},"constructor":{"$type":"number","$value":6}}' }];
  const decisions = importedChoices(() => reviewAddSources(opaque, partial, paths));
  const preserved = reviewAddSources(opaque, partial, paths, decisions).next;
  assert.deepEqual(preserved.graph.tokens.get('gap')?.node['$extensions'], { example: { $ref: 'opaque', keep: true, $value: 'metadata' } });
  assert.equal(preserved.graph.resolved.get('constructor'), 6);
});

await test('JSON value changes round-trip through Foundry and the Figma protocol with explicit concurrent-value choices', async () => {
  const work = baseline(), changed = edit(work, 'gap', 12);
  const proposal = await exportJsonChanges(changed);
  assert(isTokenProposal(proposal));
  const folderSaved = await exportJsonChanges({ ...changed, baseline: work.files });
  assert.equal(folderSaved.sourceRevision, proposal.sourceRevision);
  const text = JSON.stringify(proposal);
  assert.equal(reviewJsonChanges(work, text).next.files[0]?.text, changed.files[0]?.text);
  assert.equal(proposalReview(work, await figmaBundle(work), proposal).next.graph.resolved.get('gap'), 12);
  const concurrent = edit(edit(work, 'gap', 10), 'other', 5);
  const choices = importedChoices(() => reviewJsonChanges(concurrent, text));
  const merged = reviewJsonChanges(concurrent, text, choices).next;
  assert.equal(merged.graph.resolved.get('gap'), 12);
  assert.equal(merged.graph.resolved.get('other'), 5);
  assert.deepEqual(merged.baseline, work.baseline);
  assert.throws(() => reviewJsonChanges(changed, text), NoChanges);
});

await test('patch round-trip preserves source bytes, independent local edits and reviewed conflicts', () => {
  const work = baseline(), changed = edit(work, 'gap', 12), patch = exportPatch(changed);
  assert.equal(reviewPatch(work, patch).next.files[0]?.text, changed.files[0]?.text);
  const independent = reviewPatch(edit(work, 'other', 5), patch).next;
  assert.equal(independent.graph.resolved.get('gap'), 12);
  assert.equal(independent.graph.resolved.get('other'), 5);
  assert.deepEqual(independent.baseline, work.baseline);
  const concurrent = edit(work, 'gap', 10);
  const choices = importedChoices(() => reviewPatch(concurrent, patch));
  assert.equal(reviewPatch(concurrent, patch, choices).next.graph.resolved.get('gap'), 12);
  assert.throws(() => reviewPatch(concurrent, patch, choices.map(choice => ({ id: choice.id, keep: 'draft' }))), NoChanges);
  assert.throws(() => reviewPatch(changed, patch), NoChanges);
});

await test('patch import supports explicit file creation and deletion and rejects invalid paths and unmatched hunks atomically', () => {
  const work = baseline();
  const added = '{"created":{"$type":"number","$value":7}}\n';
  const patch = createTwoFilesPatch('a/tokens.json', '/dev/null', original, '') + createTwoFilesPatch('/dev/null', 'b/new.tokens.json', '', added);
  const next = reviewPatch(work, patch).next;
  assert(!next.files.some(file => file.path === 'tokens.json'));
  assert.equal(next.files.find(file => file.path === 'new.tokens.json')?.text, added);
  for (const path of ['../outside.json', '/absolute.json', '.git/config']) {
    assert.throws(() => reviewPatch(work, createTwoFilesPatch('/dev/null', 'b/' + path, '', added)), /invalid source path/u);
  }
  const wrong = createTwoFilesPatch('a/tokens.json', 'b/tokens.json', 'not the original\n', 'replacement\n');
  assert.throws(() => reviewPatch(work, patch + wrong));
  assert.equal(work.files[0]?.text, original);
  assert.throws(() => reviewPatch(work, wrong), /does not match/u);
  const portable = openWorkspace('Kit', projectSources('Kit', work.files));
  const renamed = reviewPatch(portable, createTwoFilesPatch('a/tokens.json', 'b/renamed.tokens.json', original, original.replace('"$value":8', '"$value":12'))).next;
  assert.equal(readProject(renamed.files)?.sourceIds['renamed.tokens.json'], readProject(portable.files)?.sourceIds['tokens.json']);
  assert.equal(renamed.graph.resolved.get('gap'), 12);
  const occupied = openWorkspace('Kit', [...work.files, { path: 'renamed.tokens.json', text: added }]);
  assert.throws(() => reviewPatch(occupied, createTwoFilesPatch('a/tokens.json', 'b/renamed.tokens.json', original, original)), RepositoryConflicts);
});

await test('JSON and patch exports retain metadata and source edits', async () => {
  const work = baseline();
  const changed = reviewMetadata(edit(work, 'gap', 12), 'tokens.json', 'gap', { $description: 'New description' }).next;
  const json = reviewJsonChanges(work, JSON.stringify(await exportJsonChanges(changed))).next;
  assert.deepEqual(workspaceChanges(json), workspaceChanges(changed));
  const imported = reviewPatch(work, exportPatch(changed)).next;
  assert.deepEqual(workspaceChanges(imported), workspaceChanges(changed));
  assert.equal(imported.graph.tokens.get('gap')?.node.$description, 'New description');
});
