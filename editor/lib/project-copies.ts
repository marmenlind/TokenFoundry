import { sameSourceValue } from '../../integrations/figma/contract.ts';
import { mergeRepositorySources, RepositoryConflicts } from '../../lib/repository-merge.ts';
import type { RepositoryChoice, RepositoryConflict } from '../../lib/repository-merge.ts';
import type { SourceRenameChoice } from '../../lib/source-renames.ts';
import { SourceRenames } from '../../lib/source-renames.ts';
import type { SourceRename } from '../../lib/source-renames.ts';
import type { RecoveryRecord, RecoveryWork } from './recovery.ts';

export type CopyField = 'editor' | 'github' | 'folderLocation' | 'repositoryReview';
export interface CopyChoices {
  fields?: Partial<Record<CopyField, string>>;
  sources?: Record<string, RepositoryChoice[]>;
  renames?: Record<string, SourceRenameChoice[]>;
}
export interface CopyFieldReview { field: CopyField; copies: RecoveryRecord[] }
export interface CopyPlan {
  record: RecoveryRecord;
  fields: CopyFieldReview[];
  conflict?: { copy: RecoveryRecord; conflicts: RepositoryConflict[] };
  moves?: { copy: RecoveryRecord; questions: SourceRename[] };
}
export function linkedCopies(records: readonly RecoveryRecord[], origin: string, project: string) {
  return records.filter(record => record.shared?.origin === origin && record.shared.id === project).toSorted((a, b) => b.updated - a.updated || a.id.localeCompare(b.id));
}
export function relatedCopies(records: readonly RecoveryRecord[], selected: RecoveryRecord) {
  return selected.shared ? linkedCopies(records, selected.shared.origin, selected.shared.id) : records.filter(record => !record.shared && (selected.copyGroup ? record.copyGroup?.id === selected.copyGroup.id : record.id === selected.id)).toSorted((a, b) => b.updated - a.updated || a.id.localeCompare(b.id));
}
export function sameCopyFiles(a: RecoveryWork['files'], b: RecoveryWork['files']) {
  return a.length === b.length && a.every(file => b.some(other => other.path === file.path && other.text === file.text));
}
function fieldIdentity(record: RecoveryRecord, field: CopyField, folders: ReadonlyMap<string, string>) {
  if (field === 'github') return record.github && { repository: record.github.repository, root: record.github.root, branch: record.github.branch, pullRequest: record.github.pullRequest };
  if (field === 'folderLocation') return record.folderLocation && { folder: folders.get(record.id) ?? record.folderLocation.name,
    write: record.folderLocation.write, choices: record.folderLocation.choices, renames: record.folderLocation.renames };
  return record[field];
}

/** Each browser copy contributes only edits since its own acknowledged cloud version. */
export function reconcileProjectCopies(input: readonly RecoveryRecord[], options: CopyChoices = {}, folders: ReadonlyMap<string, string> = new Map()): CopyPlan {
  const copies = input.toSorted((a, b) => b.updated - a.updated || a.id.localeCompare(b.id));
  const latest = copies[0];
  if (!latest) throw new Error('This browser copy is unavailable. Reopen Projects.');
  if (relatedCopies(copies, latest).length !== copies.length) throw new Error('These browser copies belong to different projects.');
  const fields: CopyFieldReview[] = [];
  const owners: Partial<Record<CopyField, RecoveryRecord>> = {};
  for (const field of ['editor', 'github', 'folderLocation', 'repositoryReview'] as const) {
    const candidates = copies.filter(copy => copy[field] !== undefined).filter((copy, index, all) => !all.slice(0, index).some(other => sameSourceValue(fieldIdentity(copy, field, folders), fieldIdentity(other, field, folders))));
    const selected = options.fields?.[field];
    if (selected && !candidates.some(copy => copy.id === selected)) throw new Error('The browser copies changed. Review the current copies again.');
    if (candidates.length > 1) fields.push({ field, copies: candidates });
    const owner = candidates.find(copy => copy.id === selected) ?? candidates[0];
    if (owner) owners[field] = owner;
  }
  const primary = owners.folderLocation ?? owners.github ?? latest;
  const work: RecoveryWork = { name: latest.name, files: [...latest.files], baseline: (owners.github ?? owners.folderLocation ?? latest).baseline,
    ...(latest.copyGroup ? { copyGroup: latest.copyGroup } : {}),
    folder: !!owners.folderLocation || copies.some(copy => copy.folder), ...(latest.shared ? { shared: latest.shared } : {}),
    figmaDocuments: Math.max(0, ...copies.map(copy => copy.figmaDocuments ?? 0)),
    ...(owners.editor?.editor ? { editor: owners.editor.editor } : {}),
    ...(owners.github?.github ? { github: owners.github.github } : {}),
    ...(owners.folderLocation?.folderLocation ? { folderLocation: owners.folderLocation.folderLocation } : {}),
    ...(owners.repositoryReview?.repositoryReview ? { repositoryReview: owners.repositoryReview.repositoryReview } : {}),
  };
  for (const copy of copies.slice(1)) {
    if (sameCopyFiles(copy.files, work.files)) continue;
    try {
      work.files = mergeRepositorySources(copy.shared?.accepted.files ?? copy.copyGroup?.baseline ?? copy.baseline, copy.files, work.files, options.sources?.[copy.id], options.renames?.[copy.id]);
    } catch (failure) {
      if (failure instanceof SourceRenames) return { record: { ...primary, ...work }, fields, moves: { copy, questions: failure.renames } };
      if (!(failure instanceof RepositoryConflicts)) throw failure;
      return { record: { ...primary, ...work }, fields, conflict: { copy, conflicts: failure.conflicts } };
    }
  }
  return { record: { ...primary, ...work }, fields };
}
