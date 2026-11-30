import type { FigmaBundle, TokenProposal } from './contract.ts';
import { isTokenProposal } from './contract.ts';
import { openWorkspace, reviewImportedSources, workspaceChanges } from '../../lib/workspace.ts';
import type { Workspace } from '../../lib/workspace.ts';
import { isProjectFile, projectRoot, readProject, validProjectPath } from '../../lib/project.ts';
import { sourceIdentities } from '../../lib/source-renames.ts';
import type { PullChoice, PullConflict } from './merge.ts';
import type { RepositoryChoice, RepositoryConflict } from '../../lib/repository-merge.ts';
import { parseJson } from '../../lib/json.ts';

const display = (value: RepositoryConflict['before'], file: boolean) => value === undefined ? 'Removed' : file && typeof value === 'string' ? value : JSON.stringify(value, null, 2);
export function sourceConflicts(conflicts: readonly RepositoryConflict[]): PullConflict[] {
  return conflicts.map(source => ({ path: source.id, source, before: display(source.before, source.kind === 'file'), local: display(source.draft, source.kind === 'file'),
    remote: source.repository === undefined ? null : display(source.repository, source.kind === 'file') }));
}
export function sourceChoices(conflicts: readonly RepositoryConflict[], choices: readonly PullChoice[]): RepositoryChoice[] {
  return choices.map(choice => {
    const conflict = conflicts.find(item => item.id === choice.path);
    if (!conflict) throw new Error('The source conflict changed. Review its current definition.');
    const wrapped = sourceConflicts([conflict])[0];
    if (choice.value === wrapped?.local) return { id: choice.path, keep: 'draft' };
    if (choice.value === wrapped?.remote) return { id: choice.path, keep: 'repository' };
    if (typeof choice.value !== 'string') throw new Error('Enter an authored source definition.');
    return { id: choice.path, keep: 'custom', value: conflict.kind === 'file' ? choice.value : parseJson(choice.value) };
  });
}

export const hasSourceChanges = (proposal: TokenProposal) => proposal.changes.some(change => change.source !== undefined);

export function sourceChanges(baseline: Pick<FigmaBundle, 'files' | 'revision'>, draft: Workspace): TokenProposal {
  const identities = sourceIdentities(baseline.files);
  return { schemaVersion: 1, sourceRevision: baseline.revision,
    changes: workspaceChanges({ baseline: baseline.files, files: draft.files }).map(change => {
      const id = identities.get(change.path);
      return { path: change.path, before: change.before, after: change.after, source: { file: change.path, ...(id ? { id } : {}) } };
    }) };
}

/** Source changes are anchored to complete original files, never native previews. */
export function sourceChangeFiles(baseline: FigmaBundle['files'], proposal: TokenProposal) {
  if (!isTokenProposal(proposal) || !proposal.changes.length || !proposal.changes.every(change => change.source)) {
    throw new Error('Source edits need one matching source baseline. Value and source edits cannot be mixed.');
  }
  const paths = new Set<string>(), files = new Map(baseline.map(file => [file.path, file.text]));
  const identities = sourceIdentities(baseline), prefix = projectRoot(baseline);
  for (const change of proposal.changes) {
    const source = change.source;
    if (!source || !validProjectPath(source.file) || !source.file.startsWith(prefix) || paths.has(source.file) ||
      source.id !== identities.get(source.file) || (files.get(source.file) ?? null) !== change.before) throw new Error('The source identity or baseline changed. Review this definition again.');
    paths.add(source.file);
    if (change.after === null) {
      if (isProjectFile(source.file)) throw new Error('The project manifest cannot be removed.');
      files.delete(source.file);
    } else if (typeof change.after === 'string') files.set(source.file, change.after);
    else throw new Error('Source edits must preserve authored source text.');
  }
  const sources = [...files].map(([path, text]) => ({ path, text }));
  const previousProject = readProject(baseline), nextProject = readProject(sources);
  if (previousProject?.projectId !== nextProject?.projectId) throw new Error('Source edits cannot replace the project identity.');
  return sources;
}
export function reviewSourceChanges(workspace: Workspace, baseline: Pick<FigmaBundle, 'files' | 'revision'>, proposal: TokenProposal) {
  if (proposal.sourceRevision !== baseline.revision) throw new Error('The source baseline changed. Review this edit again.');
  const sources = sourceChangeFiles(baseline.files, proposal);
  const original = openWorkspace(workspace.name, baseline.files);
  return reviewImportedSources(original, sources);
}
