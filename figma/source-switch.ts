import type { FigmaBundle } from '../integrations/figma/contract.ts';
import { sameSourceValue } from '../integrations/figma/contract.ts';
import { figmaBundle } from '../integrations/figma/projection.ts';
import { sourceChanges } from '../integrations/figma/source-changes.ts';
import { sourceToken, targetFile, sourceWorkspace } from './source-editing.ts';
import type { LocalValue } from '../integrations/figma/merge.ts';
import { mergeRepositorySources } from '../lib/repository-merge.ts';
import type { RepositoryChoice } from '../lib/repository-merge.ts';
import { isProjectFile, projectRoot, projectSources } from '../lib/project.ts';
import type { JsonValue } from '../lib/json.ts';
import { isJsonObject, isJsonValue, requireValue } from '../lib/json.ts';
import { displayInput } from '../lib/token-input.ts';
import type { Workspace } from '../lib/workspace.ts';
import { openWorkspace } from '../lib/workspace.ts';
import { sourceIdentities } from '../lib/source-renames.ts';
import type { SourceForm } from './source-forms.ts';
export async function carrySource(current: FigmaBundle, base: FigmaBundle | undefined, local: ReadonlyMap<string, LocalValue>, incoming: FigmaBundle, choices: readonly RepositoryChoice[] = []) {
  const work = sourceWorkspace(current, local), original = base ?? current;
  const from = projectRoot(current.files), to = projectRoot(incoming.files);
  const relocate = (files: readonly FigmaBundle['files'][number][]) => files.filter(file => !isProjectFile(file.path)).map(file => ({ path: to + file.path.slice(from.length), text: file.text }));
  const merged = mergeRepositorySources(relocate(original.files), relocate(work.files), incoming.files.filter(file => !isProjectFile(file.path)), choices);
  const manifest = incoming.files.find(file => isProjectFile(file.path));
  const files = manifest ? projectSources(incoming.name, [...merged, manifest]) : merged;
  const bundle = await figmaBundle(openWorkspace(incoming.name, files), incoming.nativeOptions);
  return { bundle, ...(sameSourceValue(bundle.files, incoming.files) ? {} : { sourceBase: incoming }) };
}
export function sourceSwitchPending(bundle: FigmaBundle, base: FigmaBundle | undefined, local: ReadonlyMap<string, LocalValue>) {
  return sourceChanges(base ?? bundle, sourceWorkspace(bundle, local)).changes.length > 0 || bundle.variables.some(row => local.has(row.path) && !sameSourceValue(local.get(row.path), row.alias ? { alias: row.alias } : row.value));
}
export function carrySourceForms(forms: SourceForm[], previous: FigmaBundle, next: FigmaBundle): SourceForm[] {
  const from = projectRoot(previous.files), to = projectRoot(next.files), identities = sourceIdentities(next.files);
  return forms.map(form => { const file = to + form.target.file.slice(from.length), id = identities.get(file); const { id: oldId, ...target } = form.target; void oldId;
    return { ...form, key: JSON.stringify([id ?? file, target.path, target.parts ?? [], form.action]), target: { ...target, file, ...(id ? { id } : {}) } };
  });
}

/** Retain changed input while explicitly accepting the current physical definition as its baseline. */
export function rebaseSourceForm(work: Workspace, form: SourceForm): SourceForm {
  if (form.draft.create || form.action === 'create') {
    const file = targetFile(work, form.target);
    return { ...form, target: { ...form.target, file } };
  }
  const file = targetFile(work, form.target), source = requireValue(work.files.find(item => item.path === file), 'source file');
  if (form.action === 'file') return { ...form, target: { ...form.target, file, before: source.text }, draft: { ...form.draft, original: source.text } };
  const token = sourceToken(work, form.target);
  const before = token.authoredNode; let original = token.value;
  if (form.target.parts && !form.target.definition) {
    let value: JsonValue | undefined = source.tree;
    for (const part of form.target.parts) value = Array.isArray(value) ? value[Number(part)] : isJsonObject(value) ? value[part] : undefined;
    if (!isJsonValue(value)) throw new Error('The edited field no longer exists. Reset this form and choose its new source.');
    original = value;
  }
  const type = form.target.parts && !form.target.definition ? form.target.type : token.type;
  const draft = form.draft;
  return { ...form, target: { ...form.target, file, before: form.target.parts && !form.target.definition ? original : before, ...(type ? { type } : {}) },
    draft: { ...draft, original, originalDescription: token.node.$description ?? '',
      type: draft.type === form.target.type ? type : draft.type,
      value: draft.value === displayInput(draft.type, draft.original) ? displayInput(type, original) : draft.value,
      description: draft.description === draft.originalDescription ? token.node.$description ?? '' : draft.description } };
}
