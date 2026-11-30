import { applyPatch, parsePatch } from 'diff';
import { conflictRevision, mergeRepositorySources, RepositoryConflicts, RepositoryReviewChanged } from './repository-merge.ts';
import type { RepositoryChoice, RepositoryConflict } from './repository-merge.ts';
import { diffFile, NoChanges, openWorkspace, parseProposal, reviewImportedSources, reviewProposal, workspaceChanges } from './workspace.ts';
import type { Workspace } from './workspace.ts';
import { isProjectFile, maximumProjectPayloadBytes, projectRoot, projectSources, readProject, validProjectPath } from './project.ts';
import { isTokenProposal, sameSourceValue } from '../integrations/figma/contract.ts';
import type { TokenProposal } from '../integrations/figma/contract.ts';
import { sourceRevision } from '../integrations/figma/projection.ts';
import { hasSourceChanges, sourceChangeFiles, sourceChanges } from '../integrations/figma/source-changes.ts';
import { parseJson } from './json.ts';

function patchPath(name: string | undefined): string | undefined {
  if (name === '/dev/null') return undefined;
  const path = name?.replace(/^[ab]\//u, '');
  if (!path || !validProjectPath(path)) throw new Error('The patch contains an invalid source path.');
  return path;
}
const sources = (map: ReadonlyMap<string, string>) => [...map].map(([path, value]) => ({ path, text: value }));

export function reviewPatch(workspace: Workspace, text: string, choices: readonly RepositoryChoice[] = []) {
  if (new TextEncoder().encode(text).length > maximumProjectPayloadBytes) throw new Error('The patch exceeds the project size limit.');
  const patches = parsePatch(text);
  if (!patches.length) throw new Error('Choose a unified .patch file with source changes.');
  const before = new Map(workspace.files.map(file => [file.path, file.text]));
  const remote = new Map(before), touched = new Set<string>();
  const moves: { from: string; to: string }[] = [];
  const prefix = projectRoot(workspace.files);
  for (const patch of patches) {
    if (patch.isBinary || patch.oldMode && patch.oldMode !== '100644' || patch.newMode && patch.newMode !== '100644') throw new Error('Only ordinary text source patches can be imported.');
    const from = patchPath(patch.oldFileName), to = patchPath(patch.newFileName);
    if (!from && !to || !patch.hunks.length && !patch.isRename && !patch.isCopy && from === to) throw new Error('The patch has no source changes.');
    for (const path of new Set([from, to])) {
      if (!path) continue;
      if (!path.startsWith(prefix) || touched.has(path)) throw new Error('The patch repeats a source or targets a path outside this project: ' + path);
      touched.add(path);
    }
    if (from && isProjectFile(from) && from !== to) throw new Error('The project manifest cannot be removed or moved by a patch.');
    const known = from ? workspace.baseline.find(file => file.path === from)?.text : '';
    const current = from ? before.get(from) : '';
    let base = known, after = base === undefined ? false : applyPatch(base, patch, { fuzzFactor: 0, autoConvertLineEndings: false });
    if (after === false) { base = current; after = base === undefined ? false : applyPatch(base, patch, { fuzzFactor: 0, autoConvertLineEndings: false }); }
    if (after === false || base === undefined) throw new Error('The patch does not match ' + (from ?? to) + '. Open its matching source version before importing.');
    if (from) { before.set(from, base); if (!patch.isCopy || from === to) remote.delete(from); }
    else if (to) before.delete(to);
    if (from && to && from !== to) before.delete(to);
    if (to) remote.set(to, after);
    else if (after !== '') throw new Error('The deletion patch does not remove the complete source file.');
    if (from && to && from !== to && !patch.isCopy) moves.push({ from, to });
  }
  let incoming = sources(remote);
  if ([...touched].some(isProjectFile)) readProject(incoming);
  if (![...touched].some(isProjectFile)) for (const move of moves) incoming = projectSources(workspace.name, incoming, prefix.replace(/\/$/u, ''), move);
  return reviewImportedSources(workspace, mergeRepositorySources(sources(before), workspace.files, incoming, choices));
}

export function reviewJsonChanges(workspace: Workspace, text: string, choices: readonly RepositoryChoice[] = []) {
  const document = parseJson(text);
  if (isTokenProposal(document) && hasSourceChanges(document)) {
    const before = new Map(workspace.files.map(file => [file.path, file.text]));
    for (const change of document.changes) {
      if (!change.source || change.before !== null && typeof change.before !== 'string') throw new Error('Source and value edits cannot be mixed.');
      if (change.before === null) before.delete(change.source.file); else before.set(change.source.file, change.before);
    }
    const baseline = sources(before), incoming = sourceChangeFiles(baseline, document);
    return reviewImportedSources(workspace, mergeRepositorySources(baseline, workspace.files, incoming, choices));
  }
  const changes = parseProposal(text), conflicts: RepositoryConflict[] = [];
  const selected = new Map(choices.map(choice => [choice.id, choice]));
  let unresolved = false;
  const adjusted = changes.flatMap(change => {
    const token = workspace.graph.tokens.get(change.path);
    if (!token) throw new Error('Token missing: ' + change.path);
    if (sameSourceValue(token.value, change.after)) return [];
    if (sameSourceValue(token.value, change.before)) return [change];
    const parts = [...change.path.split('.'), '$value'];
    const id = JSON.stringify([token.file, 'value', parts]) + ':' + conflictRevision(change.before, token.value, change.after);
    conflicts.push({ id, file: token.file, kind: 'value', parts, before: change.before, draft: token.value, repository: change.after });
    const choice = selected.get(id);
    if (!choice) { unresolved = true; return []; }
    if (choice.keep === 'draft') return [];
    const after = choice.keep === 'repository' ? change.after : choice.value;
    if (after === undefined) throw new Error('Enter a token value.');
    return [{ ...change, before: token.value, after }];
  });
  if (choices.some(choice => !conflicts.some(conflict => conflict.id === choice.id))) throw new RepositoryReviewChanged(conflicts);
  if (unresolved) throw new RepositoryConflicts(conflicts);
  if (!adjusted.length) throw new NoChanges();
  return reviewProposal(workspace, JSON.stringify({ schemaVersion: 1, changes: adjusted }));
}

export const reviewChangeFile = (workspace: Workspace, text: string, format: 'json' | 'patch', choices: readonly RepositoryChoice[] = []) =>
  format === 'patch' ? reviewPatch(workspace, text, choices) : reviewJsonChanges(workspace, text, choices);

/** Keep simple value proposals compact and include complete source edits otherwise. */
export async function exportJsonChanges(workspace: Workspace): Promise<TokenProposal> {
  const baseline = openWorkspace(workspace.name, workspace.baseline, false);
  const changes = [...workspace.graph.tokens].flatMap(([path, token]) => {
    const before = baseline.graph.tokens.get(path);
    return before && !sameSourceValue(before.value, token.value) ? [{ path, before: before.value, after: token.value }] : [];
  });
  const revision = await sourceRevision(workspace.baseline.map(({ path, text }) => ({ path, text })));
  if (changes.length) {
    try {
      const replayed = reviewProposal(baseline, JSON.stringify({ schemaVersion: 1, changes })).next;
      if (!workspaceChanges({ baseline: replayed.files, files: workspace.files }).length) return { schemaVersion: 1, sourceRevision: revision, changes };
    } catch { /* Structural edits use complete source preimages below. */ }
  }
  const proposal = sourceChanges({ files: [...workspace.baseline], revision }, workspace);
  if (!proposal.changes.length) throw new NoChanges();
  return proposal;
}

export const exportPatch = (workspace: Workspace) => workspaceChanges(workspace).map(diffFile).join('');
