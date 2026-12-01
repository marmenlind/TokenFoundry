import assert from 'node:assert/strict';
import { test } from 'node:test';
import { zipSync, unzipSync, strToU8 } from 'fflate';
import { openProjectArchive, parseProject, projectArchive, projectFile, projectSources, readProject } from '../lib/project.ts';
import { discardWorkspaceChanges, openWorkspace, portableWorkspace, reviewAddSources, reviewCreateSource, reviewDelete, reviewEdit, reviewSourcePath, revertFileChange } from '../lib/workspace.ts';
import { mergeRepositorySources } from '../lib/repository-merge.ts';
import { restoreWorkspace, reviewDelta } from '../editor/lib/workspace-delta.ts';
import { figmaBundle, readBundle } from '../integrations/figma/projection.ts';
import { createWorkspace, workspaceView } from '../integrations/workspace/model.ts';
import { isRecoveryRecord, readRecoveryExport, recoveryExport } from '../editor/lib/recovery.ts';

const source = { path: 'tokens/core.tokens.json', text: '\uFEFF{\r\n "gap":{"$type":"number","$value":8,"$extensions":{"unknown":{"kept":true}}},\r\n "extra":{"$type":"number","$value":12}\r\n}\r\n' };

await test('prune, download and reopen a complete project without flattening or changing source bytes', () => {
  const sources = projectSources('Playground', [source, { path: 'component.tokens.json', text: '{"button":{"$type":"number","$value":"{gap}"}}' }]);
  const original = openWorkspace('Playground', sources);
  assert.equal(original.graph.documentDiagnostics.length, 0);
  const projectId = readProject(original.files)?.projectId;
  const pruned = reviewDelete(original, ['extra']).next;
  const archive = projectArchive(pruned.name, pruned.files);
  assert.deepEqual(Object.keys(unzipSync(archive)).toSorted(), ['Playground/component.tokens.json', 'Playground/foundry.project.json', 'Playground/tokens/core.tokens.json']);
  const files = openProjectArchive(archive);
  const reopened = openWorkspace(readProject(files)?.name ?? '', files);
  assert.equal(readProject(reopened.files)?.projectId, projectId);
  assert.equal(reopened.graph.resolved.get('button'), 8);
  assert(!reopened.graph.tokens.has('extra'));
  assert.equal(reopened.files.find(file => file.path === source.path)?.text, pruned.files.find(file => file.path === source.path)?.text);
  assert.equal(original.files[0]?.text, source.text);
  assert.equal(original.baseline[0]?.text, source.text);
});

await test('source additions, moves, removals and undo transport keep manifest identity and file membership', () => {
  const original = openWorkspace('Project', projectSources('Project', [source]));
  const id = readProject(original.files)?.projectId;
  const created = reviewCreateSource(original, 'new.tokens.json', '{"new":{"$type":"number","$value":3}}');
  const restored = restoreWorkspace(original, structuredClone(reviewDelta(original, created)).next);
  assert.equal(readProject(restored.files)?.projectId, id);
  assert.deepEqual(new Set(readProject(restored.files)?.files), new Set(['tokens/core.tokens.json', 'new.tokens.json']));
  const moved = reviewSourcePath(restored, 'new.tokens.json', 'components/new.tokens.json').next;
  assert.deepEqual(new Set(readProject(moved.files)?.files), new Set(['tokens/core.tokens.json', 'components/new.tokens.json']));
  const removed = reviewSourcePath(moved, 'components/new.tokens.json').next;
  assert.deepEqual(readProject(removed.files)?.files, ['tokens/core.tokens.json']);
  const reverted = revertFileChange(restored, 'new.tokens.json');
  assert.deepEqual(readProject(reverted.files)?.files, ['tokens/core.tokens.json']);
  assert.throws(() => reviewSourcePath(removed, projectFile), /manifest/u);
});

await test('recovery, cloud source snapshots and Figma transfers preserve the portable project separately from service identity', async () => {
  const original = openWorkspace('Project', projectSources('Project', [source]));
  const edited = reviewEdit(original, source.path, { path: 'gap', create: false, node: { $value: 9 } }).next;
  const record = { id: crypto.randomUUID(), revision: 1, updated: Date.now(), name: edited.name, files: edited.files.map(({ path, text }) => ({ path, text })), baseline: original.baseline, folder: false };
  assert(isRecoveryRecord(record));
  const recovered = readRecoveryExport(recoveryExport(record));
  assert.equal(readProject(recovered.files)?.projectId, readProject(original.files)?.projectId);
  const cloud = workspaceView(await createWorkspace('a'.repeat(64), { name: edited.name, files: record.files, baseline: [...original.baseline] }));
  assert.notEqual(cloud.id, readProject(cloud.draft.files)?.projectId);
  assert.equal(readProject(cloud.draft.files)?.projectId, readProject(original.files)?.projectId);
  const bundle = await readBundle(JSON.stringify(await figmaBundle(edited)));
  assert.equal(readProject(bundle.files)?.projectId, readProject(original.files)?.projectId);
  assert.equal(bundle.files.find(file => file.path === source.path)?.text, edited.files[0]?.text);
  assert(!JSON.stringify(readProject(bundle.files)).includes(cloud.id));
});

await test('archives reject missing files, unsupported versions, duplicate and escaping paths', () => {
  const files = projectSources('Project', [source]);
  const manifest = files.find(file => file.path === projectFile);
  assert(manifest);
  assert.throws(() => openProjectArchive(zipSync({ [projectFile]: strToU8(manifest.text) })), /missing/u);
  assert.throws(() => parseProject(manifest.text.replace('"schemaVersion": 2', '"schemaVersion": 3')), /Unsupported/u);
  assert.throws(() => projectSources('Invalid', [{ path: '../tokens.json', text: '{}' }]), /relative paths/u);
  assert.throws(() => projectSources('Invalid', [{ path: '.git/config', text: '{}' }]), /relative paths/u);
  assert.throws(() => openProjectArchive(zipSync({ '../escape.json': strToU8('{}') })), /Invalid/u);
  const project = parseProject(manifest.text);
  assert.throws(() => parseProject(JSON.stringify({ ...project, files: [source.path, source.path] })), /Invalid/u);
  assert.throws(() => parseProject(JSON.stringify({ ...project, files: ['A.tokens.json', 'a.tokens.json'] })), /Invalid/u);
  assert.throws(() => parseProject(JSON.stringify({ ...project, files: ['tokens.json', 'tokens.json/nested.json'] })), /Invalid/u);
  assert.throws(() => parseProject(JSON.stringify({ ...project, entrypoints: ['missing.resolver.json'] })), /Invalid/u);
});

await test('add sources reviews file collisions, rebases imported pointers and keeps the current project identity', () => {
  const original = openWorkspace('Project', projectSources('Project', [{ path: 'tokens.json', text: '{"gap":{"$type":"number","$value":8}}' }]));
  const input = [
    { path: 'tokens.json', text: '{"new":{"$type":"number","$value":4}}' },
    { path: 'card.tokens.json', text: '{"card":{"$type":"number","$value":{"$ref":"tokens.json#/new/$value"}}}' },
  ];
  assert.throws(() => reviewAddSources(original, input), /different file/u);
  const review = reviewAddSources(original, input, new Map([['tokens.json', { path: 'imported/tokens.json' }]]));
  assert.equal(review.next.graph.resolved.get('card'), 4);
  assert.equal(review.next.graph.resolved.get('gap'), 8);
  assert.equal(review.next.graph.issues.size, 0);
  assert.equal(readProject(review.next.files)?.projectId, readProject(original.files)?.projectId);
  assert.equal(original.files.length, 2);
  assert(review.next.files.find(file => file.path === 'card.tokens.json')?.text.includes('imported/tokens.json'));
});

await test('a Git subdirectory project downloads with paths relative to its project root', () => {
  const files = projectSources('Library', [{ path: 'design/tokens/core.tokens.json', text: source.text }], 'design');
  assert.deepEqual(readProject(files)?.files, ['tokens/core.tokens.json']);
  assert.equal(openWorkspace('Library', files).graph.resolved.get('gap'), 8);
  const portable = openProjectArchive(projectArchive('Library', files));
  assert.equal(readProject(portable)?.projectId, readProject(files)?.projectId);
  assert.deepEqual(portable.map(file => file.path), ['tokens/core.tokens.json', projectFile]);
});

await test('discarding edits in a legacy folder retains its newly assigned portable identity', () => {
  const opened = portableWorkspace(openWorkspace('Legacy folder', [source]));
  const edited = reviewEdit(opened, source.path, { path: 'gap', create: false, node: { $value: 12 } }).next;
  const discarded = discardWorkspaceChanges(edited);
  assert.equal(readProject(discarded.files)?.projectId, readProject(opened.files)?.projectId);
  assert.equal(discarded.files.find(file => file.path === source.path)?.text, source.text);
});

await test('independent source additions merge their manifest membership without losing either file', () => {
  const base = projectSources('Project', [source]);
  const local = projectSources('Project', [...base, { path: 'local.tokens.json', text: '{"a":{"$type":"number","$value":1}}' }]);
  const remote = projectSources('Project', [...base, { path: 'remote.tokens.json', text: '{"b":{"$type":"number","$value":2}}' }]);
  const merged = mergeRepositorySources(base, local, remote);
  assert.deepEqual(new Set(readProject(merged)?.files), new Set([source.path, 'local.tokens.json', 'remote.tokens.json']));
  assert.equal(readProject(merged)?.projectId, readProject(base)?.projectId);
});

await test('a changed project identity cannot silently absorb a draft from the previous project', () => {
  const base = projectSources('Project', [source]);
  const other = projectSources('Another project', [source]);
  assert.throws(() => mergeRepositorySources(base, base, other), /another project/u);
});
