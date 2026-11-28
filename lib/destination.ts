import { isProjectFile, parseProject, projectRoot, projectSources } from './project.ts';
import type { ProjectSource } from './project.ts';
import { mergeRepositorySources } from './repository-merge.ts';
import type { RepositoryChoice } from './repository-merge.ts';
import { openWorkspace } from './workspace.ts';
import type { Workspace } from './workspace.ts';

export function destinationSources(sources: readonly ProjectSource[], root = ''): ProjectSource[] {
  const previous = projectRoot(sources);
  const prefix = root ? root.replace(/\/$/u, '') + '/' : '';
  return sources.map(file => ({ path: prefix + file.path.slice(previous.length), text: file.text }));
}

/** Only colliding paths belong to a first-save baseline; unrelated files stay untouched. */
export function attachDestination(workspace: Workspace, observed: readonly ProjectSource[], root = '', choices: readonly RepositoryChoice[] = []): Workspace {
  const desired = destinationSources(workspace.files, root);
  const paths = new Set(desired.map(file => file.path));
  const baseline = observed.filter(file => paths.has(file.path));
  const merged = mergeRepositorySources([], desired, baseline, choices);
  const original = workspace.files.find(file => isProjectFile(file.path));
  const manifest = merged.find(file => isProjectFile(file.path));
  if (!original || !manifest || parseProject(original.text).projectId !== parseProject(manifest.text).projectId) {
    throw new Error('Keep this project’s manifest or choose another destination.');
  }
  return { ...openWorkspace(workspace.name, projectSources(workspace.name, merged, root)), baseline };
}
