import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linkedCopies, reconcileProjectCopies } from '../editor/lib/project-copies.ts';
import type { RecoveryRecord } from '../editor/lib/recovery.ts';

const source = '{"gap":{"$type":"number","$value":8},"radius":{"$type":"number","$value":4},"alias":{"$type":"number","$value":"{gap}"},"$extensions":{"vendor":"keep"}}\n';
const files = (text = source) => [{ path: 'base.tokens.json', text }];
const origin = 'https://foundry.example';
function copy(id: string, updated: number, text = source): RecoveryRecord {
  return { id, updated, revision: 1, name: 'Kit', files: files(text), baseline: files(), folder: false,
    shared: { origin, id: 'a'.repeat(64), accepted: { revision: 'b'.repeat(64), files: files() } } };
}

await test('duplicate copies and older acknowledged versions do not undo newer work or lose the folder connection', () => {
  const old = copy('folder-copy', 1), latest = copy('latest', 3, source.replace('"$value":8', '"$value":12'));
  old.folder = true; old.folderLocation = { name: 'tokens', baseline: files(), excluded: ['README.md'] };
  const { record, fields, conflict } = reconcileProjectCopies([old, latest, copy('duplicate', 2)]);
  assert.equal(record.id, old.id);
  assert.equal(record.files[0]?.text, latest.files[0]?.text);
  assert.deepEqual(record.folderLocation, old.folderLocation);
  assert.deepEqual(record.shared, latest.shared);
  assert.equal(fields.length, 0); assert.equal(conflict, undefined);
  const detached = [old, latest, copy('duplicate', 2)].map(({ shared, ...saved }) => Object.assign(saved, { copyGroup: { id: 'detached-project', baseline: shared?.accepted.files ?? saved.baseline } }));
  assert.equal(reconcileProjectCopies(detached).record.files[0]?.text, latest.files[0]?.text);
});

await test('independent browser edits combine with aliases, unknown fields, additions and removals preserved', () => {
  const first = copy('first', 1, source.replace('"$value":8', '"$value":12'));
  const second = copy('second', 2, source.replace('"$value":4', '"$value":6'));
  second.files.push({ path: 'new.json', text: '{"new":{"$type":"boolean","$value":true}}' });
  const plan = reconcileProjectCopies([first, second]);
  assert.equal(plan.conflict, undefined);
  assert.equal(plan.record.files[0]?.text, source.replace('"$value":8', '"$value":12').replace('"$value":4', '"$value":6'));
  assert.deepEqual(plan.record.files[1], second.files[1]);
  const removed = copy('removed', 3); removed.files = [];
  const removal = reconcileProjectCopies([copy('untouched', 1), removed]);
  assert.deepEqual(removal.record.files, []);
});

await test('conflicting values require explicit choices and do not mutate either saved copy', () => {
  const other = copy('other', 1, source.replace('"$value":8', '"$value":10'));
  const current = copy('current', 2, source.replace('"$value":8', '"$value":12'));
  const originals = structuredClone([other, current]);
  const plan = reconcileProjectCopies(originals), conflict = plan.conflict?.conflicts[0];
  assert(conflict); assert.deepEqual(conflict.parts, ['gap', '$value']);
  const resolved = reconcileProjectCopies(originals, { sources: { other: [{ id: conflict.id, keep: 'custom', value: 11 }] } });
  assert.equal(resolved.conflict, undefined);
  assert.equal(resolved.record.files[0]?.text, source.replace('"$value":8', '"$value":11'));
  assert.deepEqual(originals, [other, current]);
});

await test('competing forms and distinct folder handles require a choice; unrelated projects stay separate', () => {
  const older = copy('older', 1), latest = copy('latest', 2);
  const editor = { group: '', selected: 'gap', column: 'value' as const, inspector: false, resolverFile: '', primary: {}, secondary: {}, comparing: false,
    source: { location: { file: 'base.tokens.json', path: ['gap'] }, text: 'first unfinished text' } };
  older.editor = editor; latest.editor = { ...editor, source: { ...editor.source, text: 'second unfinished text' } };
  older.folderLocation = latest.folderLocation = { name: 'tokens', baseline: files(), excluded: [] };
  const folders = new Map([['older', 'directory-one'], ['latest', 'directory-two']]);
  assert.deepEqual(reconcileProjectCopies([older, latest], {}, folders).fields.map(field => field.field), ['editor', 'folderLocation']);
  const selected = reconcileProjectCopies([older, latest], { fields: { editor: 'older', folderLocation: 'latest' } }, folders);
  assert.deepEqual(selected.record.editor, older.editor); assert.equal(selected.record.id, latest.id);
  assert(latest.shared); assert(older.shared);
  assert.equal(linkedCopies([older, { ...latest, shared: { ...latest.shared, origin: 'https://another.example' } }], origin, older.shared.id).length, 1);
  const unrelated = { ...latest }; delete unrelated.shared;
  assert.throws(() => reconcileProjectCopies([older, unrelated]), /different projects/u);
});
