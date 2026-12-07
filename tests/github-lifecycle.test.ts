import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GitHub } from '../worker/github.ts';
import { githubFixture } from '../kmp/tests/git-worker-harness.ts';
import { requireValue } from '../lib/json.ts';

await Promise.all([false, true].map(merged => test(`a lost save can prove its ${merged ? 'merged' : 'closed'} request after the branch is deleted`, async () => {
  const git = githubFixture(), repository = 'example/tokens';
  const before = '{"gap":{"$type":"number","$value":8}}', after = before.replace('8', '12');
  const files = new Map(requireValue(git.commits.get(requireValue(git.refs.get('main'), 'main')), 'initial files'));
  files.set('base.tokens.json', before); git.advance('main', files);
  const revision = requireValue(git.refs.get('main'), 'base');
  const request = { repository, revision, changes: [{ path: 'base.tokens.json', before, after }] };
  const result = await new GitHub(repository, 'fixture', git.transport).propose('', request);
  git.finish(result.branch, merged); git.refs.delete(result.branch);
  const commits = git.commits.size;
  // A persisted write intent may acknowledge the old completed request. A new
  // publication without that intent must never replay the old closed result.
  assert.deepEqual(await new GitHub(repository, 'fixture', git.transport).recoverProposal(request, true), result);
  assert.equal(await new GitHub(repository, 'fixture', git.transport).recoverProposal(request), undefined);
  assert.equal(git.commits.size, commits);
})));
