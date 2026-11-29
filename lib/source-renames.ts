import { sha256 } from '@noble/hashes/sha2.js';
import { isProjectFile, parseProject, projectSources } from './project.ts';
import type { ProjectSource } from './project.ts';
import { parseTokenFile } from './parse-token-file.ts';
import { rewriteSourceMoves } from './structure.ts';

export interface SourceRenameChoice { id: string; to: string }
export interface SourceRename { id: string; from: string; candidates: string[]; separate: boolean }
export class SourceRenames extends Error {
  readonly renames: SourceRename[];
  constructor(renames: SourceRename[]) { super('Review source file moves before merging.'); this.renames = renames; }
}

function declaration(files: readonly ProjectSource[]) {
  const metadata = files.find(file => isProjectFile(file.path));
  if (!metadata || !metadata.text.trim()) return undefined;
  const project = parseProject(metadata.text), prefix = metadata.path.slice(0, -'foundry.project.json'.length);
  return { ...project, prefix, path: metadata.path };
}
function identities(files: readonly ProjectSource[]) {
  const project = declaration(files);
  return new Map(project ? Object.entries(project.sourceIds).flatMap(([path, id]) => files.some(file => file.path === project.prefix + path) ? [[id, project.prefix + path]] : []) : []);
}
export function sourceIdentities(files: readonly ProjectSource[]) { return new Map([...identities(files)].map(([id, path]) => [path, id])); }

/** Rebase all owners and references simultaneously, including path swaps. */
export function relocateProjectSources(sources: readonly ProjectSource[], moves: readonly { from: string; to: string }[], knownIds: ReadonlyMap<string, string> = new Map(), canonical = false): ProjectSource[] {
  if (!moves.length) return [...sources];
  const project = declaration(sources);
  const mapping = new Map(moves.map(move => [move.from, move.to]));
  if (mapping.size !== moves.length) throw new Error('Move each source only once.');
  const files = sources.filter(file => !isProjectFile(file.path)).map(file => {
    const path = mapping.get(file.path) ?? file.path;
    const text = rewriteSourceMoves({ path: file.path, text: file.text, tree: parseTokenFile(file.text, file.path) }, mapping).text;
    return { path, text };
  });
  if (new Set(files.map(file => file.path.toLowerCase())).size !== files.length) throw new Error('A source move would overwrite another file.');
  if (!project) return files.map(({ path, text }) => ({ path, text }));
  const moved = (path: string) => (moves.find(move => move.from === project.prefix + path)?.to ?? project.prefix + path).slice(project.prefix.length);
  const metadata = { format: project.format, schemaVersion: 2, projectId: project.projectId, name: project.name,
    files: project.files.map(moved), sourceIds: Object.fromEntries(Object.entries(project.sourceIds).map(([path, id]) => [moved(path), id])),
    ...(project.entrypoints ? { entrypoints: project.entrypoints.map(moved) } : {}) };
  for (const move of moves) {
    const authored = project.sourceIds[move.from.slice(project.prefix.length)];
    const id = canonical || !sources.some(file => file.path === move.from) ? knownIds.get(move.from) ?? authored : authored ?? knownIds.get(move.from);
    if (id) metadata.sourceIds[move.to.slice(project.prefix.length)] = id;
  }
  return projectSources(project.name, [...files, { path: project.path, text: JSON.stringify(metadata, null, 2) + '\n' }]);
}

export function alignProjectSources(base: readonly ProjectSource[], draft: readonly ProjectSource[], external: readonly ProjectSource[], choices: readonly SourceRenameChoice[] = []) {
  const before = declaration(base), local = declaration(draft), remote = declaration(external);
  if (!before || before.projectId !== local?.projectId || remote && remote.projectId !== before.projectId) return { base, draft, external };
  const baselineIds = identities(base), draftIds = identities(draft), externalIds = identities(external);
  const draftOwners = sourceIdentities(draft);
  for (const file of base) {
    const id = draftOwners.get(file.path);
    const previous = [...baselineIds].find(([, path]) => path === file.path);
    if (id && !baselineIds.has(id) && (!previous || Object.values(before.sourceIds).includes(id))) {
      if (previous) baselineIds.delete(previous[0]); baselineIds.set(id, file.path);
    }
  }
  const removed = base.filter(file => !isProjectFile(file.path) && !external.some(next => next.path === file.path));
  const added = external.filter(file => !isProjectFile(file.path) && !base.some(previous => previous.path === file.path));
  const digest = [...sha256(new TextEncoder().encode(JSON.stringify([base, draft, external].map(files => [...files].toSorted((a, b) => a.path.localeCompare(b.path))))))].map(byte => byte.toString(16).padStart(2, '0')).join('');
  const questions: SourceRename[] = [], baseMoves: { from: string; to: string }[] = [], draftMoves: typeof baseMoves = [], externalMoves: typeof baseMoves = [];
  const used = new Set<string>();
  for (const [id, from] of baselineIds) {
    const ours = draftIds.get(id), theirs = externalIds.get(id);
    let target = theirs && theirs !== from ? theirs : ours && ours !== from ? ours : undefined;
    let candidates: string[] | undefined;
    const divergent = !!ours && !!theirs && ours !== from && theirs !== from && ours !== theirs;
    if (divergent) candidates = [ours, theirs];
    else if (!theirs && removed.some(file => file.path === from) && added.length) {
      const original = base.find(file => file.path === from);
      const exact = added.filter(file => file.text === original?.text);
      if (exact.length === 1 && removed.filter(file => file.text === original?.text).length === 1) target = exact[0]?.path;
      else candidates = added.map(file => file.path);
    }
    if (candidates) {
      const question = { id: from + ':' + digest, from, candidates, separate: !divergent };
      const choice = choices.find(value => value.id === question.id);
      if (!choice || choice.to && !candidates.includes(choice.to) || !choice.to && divergent) { questions.push(question); continue; }
      target = choice.to || undefined;
    }
    if (!target) continue;
    if (used.has(target)) throw new Error('Choose a different destination for each moved source.');
    used.add(target);
    if (from !== target) baseMoves.push({ from, to: target });
    if (ours && ours !== target) draftMoves.push({ from: ours, to: target });
    if (theirs && theirs !== target) externalMoves.push({ from: theirs, to: target });
    else if (!theirs && from !== target) externalMoves.push({ from, to: target });
  }
  if (questions.length) throw new SourceRenames(questions);
  const known = new Map([...baselineIds].map(([id, path]) => [path, id]));
  return { base: relocateProjectSources(base, baseMoves, known, true), draft: relocateProjectSources(draft, draftMoves, known), external: relocateProjectSources(external, externalMoves, known) };
}
