import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GitHub } from '../worker/github.ts';
import { projectSources, readProject } from '../lib/project.ts';
import { sourceQuery } from './github-source-query.ts';

await test('Git opens only declared project files and accepts a reviewed manifest in a repository subfolder', async () => {
  const revision = 'a'.repeat(40), rootTree = 'b'.repeat(40), folderTree = 'c'.repeat(40);
  const core = { path: 'design/core.tokens.json', text: '{"gap":{"$type":"number","$value":8}}' };
  const addition = { path: 'design/component.json', text: '{"card":{"$type":"number","$value":"{gap}"}}' };
  let manifestPresent = false;
  const declarations = projectSources('Portable library', [core, addition], 'design');
  const declaration = declarations.find(file => file.path === 'design/foundry.project.json');
  assert(declaration);
  const transport: typeof fetch = (input, init) => {
    if (init?.method === 'POST' && typeof init.body === 'string') {
      const body: unknown = JSON.parse(init.body);
      const read = sourceQuery(body, (_revision, path) => path === core.path ? core.text : path === addition.path ? addition.text : path === 'design/foundry.project.json' ? declaration.text : path === 'design/unrelated.tokens.json' ? '{}' : undefined);
      if (read) return Promise.resolve(read);
    }
    assert.equal(init?.method, 'GET');
    const url = new URL(input instanceof Request ? input.url : input);
    const path = url.pathname.replace('/repos/example/library', '');
    if (!path) return Promise.resolve(Response.json({ default_branch: 'main' }));
    if (path === '/git/ref/heads/main') return Promise.resolve(Response.json({ object: { sha: revision } }));
    if (path === '/git/commits/' + revision) return Promise.resolve(Response.json({ tree: { sha: rootTree } }));
    if (path === '/git/trees/' + rootTree) return Promise.resolve(Response.json({ truncated: false, tree: [{ path: 'design', type: 'tree', sha: folderTree }] }));
    if (path === '/git/trees/' + folderTree) return Promise.resolve(Response.json({ truncated: false, tree: [
      { path: 'core.tokens.json', type: 'blob', mode: '100644', size: core.text.length },
      ...(manifestPresent ? [
        { path: 'foundry.project.json', type: 'blob', mode: '100644', size: declaration.text.length },
        { path: 'component.json', type: 'blob', mode: '100644', size: addition.text.length },
      ] : []),
      { path: 'unrelated.tokens.json', type: 'blob', mode: '100644', size: 2 },
    ] }));
    if (path === '/contents/' + core.path) return Promise.resolve(new Response(core.text));
    if (path === '/contents/design/foundry.project.json' && manifestPresent) return Promise.resolve(new Response(declaration.text));
    if (path === '/contents/' + addition.path && manifestPresent) return Promise.resolve(new Response(addition.text));
    if (path === '/contents/design/unrelated.tokens.json' && !manifestPresent) return Promise.resolve(new Response('{}'));
    throw new Error('Unexpected GitHub request ' + path);
  };
  const git = new GitHub('example/library', 'fixture', transport);
  const validated = new Error('Validated before writing');
  await assert.rejects(git.propose('design', { repository: 'example/library', revision, changes: [
    { path: declaration.path, before: null, after: declaration.text }, { path: addition.path, before: null, after: addition.text },
  ] }, () => Promise.reject(validated)), error => error === validated);
  manifestPresent = true;
  const snapshot = await git.open('example/library', 'design');
  assert.deepEqual(snapshot.files.map(file => file.path), ['design/component.json', 'design/core.tokens.json', 'design/foundry.project.json']);
  assert.equal(readProject(snapshot.files)?.projectId, readProject(declarations)?.projectId);
});
