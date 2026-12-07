import assert from 'node:assert/strict';
import { test } from 'node:test';
import { githubFixture } from '../kmp/tests/git-worker-harness.ts';
import { GitHub } from '../worker/github.ts';
import { maximumProjectFiles, projectSources, readProject } from '../lib/project.ts';
import { relocateProjectSources } from '../lib/source-renames.ts';
import { openWorkspace, workspaceChanges } from '../lib/workspace.ts';
import { requireValue } from '../lib/json.ts';

await test('a full-capacity project moves in one commit and recovers a lost response within the Free Worker request budget', async () => {
  const fixture = githubFixture(), repository = 'example/tokens';
  const revision = requireValue(fixture.refs.get('main'), 'main');
  const originals = projectSources('Capacity', Array.from({ length: maximumProjectFiles - 1 }, (_, index) => ({
    path: 's' + index + '.tokens.json', text: '\uFEFF' + JSON.stringify({ ['token' + index]: { $type: 'number', $value: 0,
      $extensions: { 'test.capacity': { payload: 'x'.repeat(index === 0 ? 600 * 1024 : 32 * 1024) } } } }) + '\r\n',
  })));
  const original = requireValue(fixture.commits.get(revision), 'baseline');
  for (const file of originals) original.set(file.path, file.text);
  let requests = 0, loseCommit = false;
  const transport: typeof fetch = async (input, options) => {
    requests++;
    const response = await fixture.transport(input, options);
    if (loseCommit && typeof options?.body === 'string' && options.body.includes('createCommitOnBranch')) { loseCommit = false; throw new Error('Lost accepted commit response'); }
    return response;
  };
  const first = await new GitHub(repository, 'fixture', transport).open(repository, '');
  assert.equal(first.files.length, 200); assert(requests < 50, 'A snapshot must fit Cloudflare Free external subrequests.');
  const moved = relocateProjectSources(originals, originals.filter(file => file.path !== 'foundry.project.json').map(file => ({ from: file.path, to: 'nested/' + file.path })));
  const changes = workspaceChanges({ ...openWorkspace('Capacity', moved), baseline: originals });
  assert.equal(changes.length, 399);
  const proposal = { repository, revision, changes };
  requests = 0; loseCommit = true;
  await assert.rejects(new GitHub(repository, 'fixture', transport).propose('', proposal), /Lost accepted/u);
  assert(requests < 50); assert.equal(fixture.pulls.size, 0); assert.equal(fixture.commits.size, 2);
  requests = 0;
  const recovered = await new GitHub(repository, 'fixture', transport).recoverProposal(proposal);
  assert(recovered); assert(requests < 50, 'Full commit verification and MR recovery must fit the same platform budget.');
  assert.equal(fixture.pulls.size, 1); assert.equal(fixture.commits.size, 2);
  const committed = requireValue(fixture.commits.get(recovered.revision), 'accepted files');
  for (const file of moved) assert.equal(committed.get(file.path), file.text);
  assert.equal(committed.get('unrelated.txt'), 'Keep this file\n');
  assert.equal(readProject(moved)?.sourceIds['nested/s0.tokens.json'], readProject(originals)?.sourceIds['s0.tokens.json']);
  const next = moved.map(file => ({ path: file.path, text: file.text.replace('"$value":0', '"$value":2') }));
  requests = 0;
  const updated = await new GitHub(repository, 'fixture', transport).propose('', { repository, branch: recovered.branch, revision: recovered.revision, changes: workspaceChanges({ ...openWorkspace('Capacity', next), baseline: moved }) });
  assert.equal(updated.url, recovered.url); assert.equal(fixture.pulls.size, 1); assert.equal(fixture.commits.size, 3); assert(requests < 50);
});
