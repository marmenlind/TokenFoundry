import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openWorkspace, portableWorkspace, reviewSourcePath, reviewProposal } from '../lib/workspace.ts';
import { parseProject, readProject } from '../lib/project.ts';
import { mergeRepositorySources, RepositoryConflicts } from '../lib/repository-merge.ts';
import { relocateProjectSources, SourceRenames } from '../lib/source-renames.ts';

const source = { path: 'base.json', text: '\uFEFF{\r\n "gap":{"$type":"number","$value":8},"extra":{"$type":"number","$value":3}\r\n}\r\n' };
const consumer = { path: 'consumer.json', text: '{"button":{"$type":"number","$value":{"$ref":"base.json#/gap/$value"}}}\n' };
const baseline = portableWorkspace(openWorkspace('Library', [source, consumer]));
const changed = () => reviewProposal(baseline, JSON.stringify({ schemaVersion: 1, changes: [{ path: 'gap', before: 8, after: 12 }] })).next;

await test('legacy source IDs migrate consistently and survive file moves and metadata round trips', () => {
  const declaration = readProject(baseline.files); assert(declaration);
  const legacy = JSON.stringify({ ...declaration, schemaVersion: 1, sourceIds: undefined });
  assert.deepEqual(parseProject(legacy).sourceIds, parseProject(legacy).sourceIds);
  const moved = reviewSourcePath(baseline, 'base.json', 'theme.json').next;
  assert.equal(readProject(moved.files)?.sourceIds['theme.json'], declaration.sourceIds['base.json']);
  assert.equal(moved.graph.resolved.get('button'), 8);
});

await test('a proven rename plus external edits merges browser edits and repairs inbound references', () => {
  const external = reviewSourcePath(baseline, 'base.json', 'theme.json').next.files.map(file => ({ path: file.path,
    text: file.path === 'theme.json' ? file.text.replace(':3', ':5') : file.text }));
  const files = mergeRepositorySources(baseline.files, changed().files, external);
  const result = openWorkspace('Library', files);
  assert.equal(result.graph.resolved.get('button'), 12);
  assert.equal(result.graph.resolved.get('extra'), 5);
  assert.equal(readProject(files)?.sourceIds['theme.json'], readProject(baseline.files)?.sourceIds['base.json']);
  assert(!files.some(file => file.path === 'base.json'));
});

await test('simultaneous source swaps preserve identities and resolve pointers to their original targets', () => {
  const before = readProject(baseline.files);
  const files = relocateProjectSources(baseline.files, [{ from: 'base.json', to: 'consumer.json' }, { from: 'consumer.json', to: 'base.json' }]);
  const result = openWorkspace('Swapped', files);
  assert.equal(result.graph.resolved.get('button'), 8);
  assert.equal(readProject(files)?.sourceIds['consumer.json'], before?.sourceIds['base.json']);
  assert.equal(readProject(files)?.sourceIds['base.json'], before?.sourceIds['consumer.json']);
});

await test('an untracked rename needs a content-bound mapping and never reuses a choice for changed disk bytes', () => {
  const external = baseline.files.map(file => ({ path: file.path === 'base.json' ? 'theme.json' : file.path, text: file.path === 'base.json' ? file.text.replace(':3', ':5') : file.text }));
  let question: SourceRenames | undefined;
  try { mergeRepositorySources(baseline.files, changed().files, external); } catch (failure) { if (!(failure instanceof SourceRenames)) throw failure; question = failure; }
  assert(question); assert.equal(question.renames.length, 1);
  const choices = question.renames.map(row => ({ id: row.id, to: 'theme.json' }));
  const result = openWorkspace('Library', mergeRepositorySources(baseline.files, changed().files, external, [], choices));
  assert.equal(result.graph.resolved.get('button'), 12);
  assert.equal(result.graph.resolved.get('extra'), 5);
  assert.throws(() => mergeRepositorySources(baseline.files, changed().files, external.map(file => ({ path: file.path, text: file.text.replace(':5', ':6') })), [], choices), SourceRenames);
});

await test('concurrent different renames require a path choice while retaining one source identity', () => {
  const local = reviewSourcePath(changed(), 'base.json', 'local.json').next;
  const external = reviewSourcePath(baseline, 'base.json', 'remote.json').next;
  let question: SourceRenames | undefined;
  try { mergeRepositorySources(baseline.files, local.files, external.files); } catch (failure) { if (!(failure instanceof SourceRenames)) throw failure; question = failure; }
  assert(question);
  const files = mergeRepositorySources(baseline.files, local.files, external.files, [], question.renames.map(row => ({ id: row.id, to: 'remote.json' })));
  assert.equal(openWorkspace('Library', files).graph.resolved.get('button'), 12);
  assert(!files.some(file => file.path === 'local.json'));
});

await test('confirmed moves retain identity when an external manifest has only updated its file list', () => {
  const external = baseline.files.map(file => ({ path: file.path === 'base.json' ? 'theme.json' : file.path,
    text: file.path === 'base.json' ? file.text.replace(':3', ':5') : file.path === 'foundry.project.json' ? file.text.replace('"base.json",', '"theme.json",') : file.text }));
  let question: SourceRenames | undefined;
  try { mergeRepositorySources(baseline.files, changed().files, external); } catch (failure) { if (!(failure instanceof SourceRenames)) throw failure; question = failure; }
  assert(question);
  const files = mergeRepositorySources(baseline.files, changed().files, external, [], question.renames.map(row => ({ id: row.id, to: 'theme.json' })));
  assert.equal(readProject(files)?.sourceIds['theme.json'], readProject(baseline.files)?.sourceIds['base.json']);
  const later = external.map(file => ({ path: file.path === 'theme.json' ? 'palette.json' : file.path, text: file.text.replace(':5', ':6') }));
  let next: SourceRenames | undefined;
  try { mergeRepositorySources(external, files, later); } catch (failure) { if (!(failure instanceof SourceRenames)) throw failure; next = failure; }
  assert(next);
  const result = mergeRepositorySources(external, files, later, [], next.renames.map(row => ({ id: row.id, to: 'palette.json' })));
  assert.equal(readProject(result)?.sourceIds['palette.json'], readProject(baseline.files)?.sourceIds['base.json']);
  assert.equal(openWorkspace('Moved twice', result).graph.resolved.get('button'), 12);
});

await test('replacing a source identity at the same path cannot silently absorb edits to the old source', () => {
  const replacement = crypto.randomUUID();
  const external = baseline.files.map(file => ({ path: file.path, text: file.path === 'base.json' ? file.text.replace(':3', ':5') : file.path === 'foundry.project.json' ? (() => {
    const manifest = parseProject(file.text); manifest.sourceIds['base.json'] = replacement; return JSON.stringify(manifest, null, 2) + '\n';
  })() : file.text }));
  let review: RepositoryConflicts | undefined;
  try { mergeRepositorySources(baseline.files, changed().files, external); } catch (failure) { if (!(failure instanceof RepositoryConflicts)) throw failure; review = failure; }
  assert(review); assert.equal(review.conflicts.length, 1);
  const files = mergeRepositorySources(baseline.files, changed().files, external, review.conflicts.map(conflict => ({ id: conflict.id, keep: 'draft' })));
  assert.equal(readProject(files)?.sourceIds['base.json'], readProject(baseline.files)?.sourceIds['base.json']);
  assert.equal(openWorkspace('Retained', files).graph.resolved.get('gap'), 12);
  assert.equal(openWorkspace('Retained', files).graph.resolved.get('extra'), 3);
});
