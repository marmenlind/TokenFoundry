import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSourceForms, restoreSourceForms, saveSourceForms } from '../figma/source-forms.ts';
import type { SourceForm } from '../figma/source-forms.ts';

const sourceForm = (path: string, value: string): SourceForm => ({ key: path, target: { file: 'source.json', path, type: 'number', before: { $type: 'number', $value: 8 } }, action: 'edit',
    draft: { create: false, mode: 'inspector', column: 'value', path, name: path, type: 'number', original: 8, originalDescription: '', description: '', value } });

const draft = (value: string): SourceForm => ({ key: 'space', target: { file: 'source.json', path: 'space', type: 'number', before: { $type: 'number', $value: 8 } }, action: 'edit',
    draft: { create: false, mode: 'inspector', column: 'value', path: 'space', name: 'space', type: 'number', original: 8, originalDescription: '', description: '', value } });

await test('device source forms preserve invalid input and aliases, isolate copied files, and survive a failed storage write', async () => {

  const forms = [sourceForm('space', 'unfinished-number'), sourceForm('alias', '{space}')];
  const original = new Map([['foundry-document-identity', 'original-file']]); const document = new Map(original); const device = new Map<string, unknown>();
  let collection = 'original-key'; let fail = false; let documentWrites = 0;
  const api = { root: { getPluginData: (key: string) => document.get(key) ?? '', setPluginData: (key: string, value: string) => { documentWrites++; document.set(key, value); } },
    variables: { getLocalVariableCollectionsAsync: () => Promise.resolve([{ key: collection, getPluginData: (key: string) => key === 'foundry-collection' ? '1' : '' }]) },
    clientStorage: { keysAsync: () => Promise.resolve([...device.keys()]), getAsync: (key: string) => Promise.resolve(device.get(key)), setAsync: (key: string, value: unknown) => { if (fail) { fail = false; return Promise.reject(new Error('Storage full')); } device.set(key, value); return Promise.resolve(); }, deleteAsync: (key: string) => { device.delete(key); return Promise.resolve(); } },
    ui: { postMessage: () => undefined } };
  await restoreSourceForms(api); await saveSourceForms(api, forms); assert.equal(documentWrites, 0); assert.deepEqual(await restoreSourceForms(api), forms);
  fail = true; await assert.rejects(saveSourceForms(api, []), /Storage full/u); assert.deepEqual(await restoreSourceForms(api), forms);
  collection = 'copied-key'; await assert.rejects(restoreSourceForms(api), /another file/u);
  assert.notEqual(document.get('foundry-document-identity'), original.get('foundry-document-identity'));
  assert.deepEqual(await restoreSourceForms(api), []);
  document.clear(); for (const [key, value] of original) document.set(key, value); collection = 'original-key';
  assert.deepEqual(await restoreSourceForms(api), forms);
  assert.equal(isSourceForms([{ ...forms[0], target: { before: NaN } }]), false);
});

await test('concurrent plugin windows retain both input branches until an explicit choice, including a later stale writer', async () => {

  const device = new Map<string, unknown>(); let failDelete = false;
  const api = () => ({ root: { getPluginData: (key: string) => key === 'foundry-document-identity' ? 'original-file' : '', setPluginData: () => { throw new Error('Form writes cannot mutate the document'); } },
    variables: { getLocalVariableCollectionsAsync: () => Promise.resolve([{ key: 'original-key', getPluginData: (key: string) => key === 'foundry-collection' ? '1' : '' }]) },
    clientStorage: { keysAsync: () => Promise.resolve([...device.keys()]), getAsync: (key: string) => Promise.resolve(device.get(key)), setAsync: (key: string, value: unknown) => { device.set(key, value); return Promise.resolve(); }, deleteAsync: (key: string) => { if (failDelete) return Promise.reject(new Error('Cleanup interrupted')); device.delete(key); return Promise.resolve(); } },
    ui: { postMessage: () => undefined } });
  const one = api(); const two = api(); await Promise.all([restoreSourceForms(one), restoreSourceForms(two)]);
  await Promise.all([saveSourceForms(one, [draft('12')]), saveSourceForms(two, [draft('14')])]);
  const reader = api(); const fork = await restoreSourceForms(reader);
  assert.deepEqual(fork.map(form => form.draft.value).toSorted(), ['12', '14']);
  failDelete = true; await saveSourceForms(reader, [draft('12')]);
  assert.deepEqual((await restoreSourceForms(api())).map(form => form.draft.value), ['12']);
  failDelete = false; await saveSourceForms(reader, [draft('12')]); assert.equal(device.size, 1);
  await saveSourceForms(two, [draft('later 16')]);
  const last = api(); const retained = await restoreSourceForms(last);
  assert.deepEqual(retained.map(form => form.draft.value).toSorted(), ['12', 'later 16']);
  await saveSourceForms(last, [draft('later 16')]); assert.equal(device.size, 1);
  assert.deepEqual((await restoreSourceForms(api())).map(form => form.draft.value), ['later 16']);
  await saveSourceForms(last, []); assert.deepEqual(await restoreSourceForms(api()), []);
});
