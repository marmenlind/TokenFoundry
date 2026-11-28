import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attachDestination, destinationSources } from '../lib/destination.ts';
import { openWorkspace, portableWorkspace, workspaceChanges } from '../lib/workspace.ts';
import { readProject } from '../lib/project.ts';
import { mergeRepositorySources, RepositoryConflicts } from '../lib/repository-merge.ts';

const source = { path: 'base.json', text: '\uFEFF{\r\n "gap":{"$type":"number","$value":8}\r\n}\r\n' };
const draft = portableWorkspace(openWorkspace('Library', [source]));

await test('moving a project between destinations preserves identity, bytes and relative references', () => {
  const next = attachDestination(draft, [{ path: 'elsewhere.tokens.json', text: '{}' }], 'design/tokens');
  assert.equal(readProject(next.files)?.projectId, readProject(draft.files)?.projectId);
  assert.deepEqual(destinationSources(next.files), destinationSources(draft.files));
  assert.equal(next.baseline.length, 0);
  assert.equal(workspaceChanges(next).length, draft.files.length);
});

await test('first-save file collisions require explicit review without adopting a foreign project ID', () => {
  const other = portableWorkspace(openWorkspace('Other library', [{ ...source, text: source.text.replace('8', '16') }]));
  let conflicts: RepositoryConflicts | undefined;
  try { attachDestination(draft, other.files); } catch (failure) { if (!(failure instanceof RepositoryConflicts)) throw failure; conflicts = failure; }
  assert(conflicts); assert.equal(conflicts.conflicts.length, 2);
  const choices = conflicts.conflicts.map(conflict => ({ id: conflict.id, keep: 'draft' as const }));
  const next = attachDestination(draft, other.files, '', choices);
  assert.equal(readProject(next.files)?.projectId, readProject(draft.files)?.projectId);
  assert.equal(workspaceChanges(next).length, 2);
  assert.throws(() => attachDestination(draft, other.files, '', conflicts.conflicts.map(conflict => ({ id: conflict.id, keep: 'repository' }))), /Keep this project/u);
});

await test('a previously attached location cannot replace the project identity during external refresh', () => {
  const other = portableWorkspace(openWorkspace('Other library', [source]));
  assert.throws(() => mergeRepositorySources(draft.files, draft.files, other.files), /another project/u);
});
