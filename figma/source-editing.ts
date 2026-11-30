import { isJsonObject, requireValue } from '../lib/json.ts';
import type { JsonObject, JsonValue } from '../lib/json.ts';
import type { Draft } from '../editor/lib/draft.ts';
import { displayInput, readInput } from '../editor/lib/token-input.ts';
import { sourceIdentities } from '../lib/source-renames.ts';
import { inspectDocuments, referenceLabel } from '../lib/document.ts';
import type { TokenEntry } from '../lib/document.ts';
import { openWorkspace, reviewEdit, reviewRemoveOverride, reviewResolverValue, reviewSource } from '../lib/workspace.ts';
import type { Review, Workspace } from '../lib/workspace.ts';
import { changedValues, importedValue } from '../integrations/figma/merge.ts';
import type { LocalValue } from '../integrations/figma/merge.ts';
import { sameSourceValue } from '../integrations/figma/contract.ts';
import type { FigmaBundle } from '../integrations/figma/contract.ts';
import { proposalReview } from '../integrations/figma/projection.ts';
import { tokenPointer } from '../lib/token-path.ts';
import { mergeRepositorySources } from '../lib/repository-merge.ts';
import { isResolverFile } from '../lib/resolver.ts';
import { convertColor } from '../editor/lib/color-preview.ts';
import { isFigmaColor } from '../integrations/figma/contract.ts';
import { tokenFieldType } from '../lib/validate-token.ts';

import type { SourceTarget } from './source-forms.ts';
export type { SourceTarget } from './source-forms.ts';
export interface SourceToken { key: string; path: string; token: TokenEntry; target: SourceTarget }
export type SourceAction = 'edit' | 'override' | 'restore' | 'reference' | 'replace' | 'file';

/** Fold directly representable native edits into the authored working copy. */
export function sourceWorkspace(bundle: FigmaBundle, local: ReadonlyMap<string, LocalValue>, draft?: FigmaBundle): Workspace {
  const work = openWorkspace(bundle.name, bundle.files);
  const safe = new Map(bundle.variables.map(row => [row.path, row.editable ? local.get(row.path) ?? importedValue(row) : importedValue(row)]));
  const pending = changedValues(bundle, safe);
  const native = pending.changes.length ? proposalReview(work, bundle, pending).next : work;
  return draft ? openWorkspace(draft.name, mergeRepositorySources(bundle.files, draft.files, native.files)) : native;
}

export function authoredGraph(work: Workspace) { return inspectDocuments(work.files.filter(file => !file.parseIssue && !isResolverFile(file))); }

export function sourceTokens(work: Workspace): SourceToken[] {
  const identities = sourceIdentities(work.files);
  return [...authoredGraph(work).definitions].flatMap(([path, entries]) => entries.map(token => {
    const id = identities.get(token.file);
    return { key: JSON.stringify([token.file, path]), path, token, target: { file: token.file, path, before: token.authoredNode,
      ...(id ? { id } : {}), ...(token.type ? { type: token.type } : {}) } };
  }));
}

export function targetFile(work: Workspace, target: SourceTarget) {
  if (!target.id) return target.file;
  const path = [...sourceIdentities(work.files)].find(([, id]) => id === target.id)?.[0];
  return requireValue(path, 'source identity');
}

export function sourceToken(work: Workspace, target: SourceTarget) {
  const file = targetFile(work, target);
  return requireValue(authoredGraph(work).definitions.get(target.path)?.find(entry => entry.file === file), 'source definition ' + target.path);
}

export function scopedSource(work: Workspace, target: SourceTarget): Workspace {
  const token = sourceToken(work, target);
  const graph = authoredGraph(work);
  return { ...work, graph: { ...graph, tokens: new Map(graph.tokens).set(target.path, token),
    definitions: new Map(graph.definitions).set(target.path, [token]) } };
}

export function originalTarget(work: Workspace, target: SourceTarget): SourceTarget {
  const token = sourceToken(work, target), origin = token.inheritedFrom ?? token.overrides;
  if (!origin) return target;
  return requireValue(sourceTokens(work).find(entry => entry.token.file === origin.file && entry.path === origin.path), 'original source definition').target;
}

export function referencedTarget(work: Workspace, target: SourceTarget): SourceTarget {
  const token = sourceToken(work, target), label = referenceLabel(token.value);
  if (!label) throw new Error('Choose a reference first.');
  if (label.startsWith('{')) {
    const path = label.slice(1, -1), entries = sourceTokens(work).filter(entry => entry.path === path);
    const local = entries.find(entry => entry.token.file === token.file);
    if (!local && entries.length !== 1) throw new Error('Choose the referenced source file before editing it.');
    return requireValue(local ?? entries[0], 'referenced token').target;
  }
  const pointer = tokenPointer(label, token.file);
  const entry = sourceTokens(work).filter(item => item.token.file === pointer.file && item.path.split('.').every((part, index) => pointer.parts[index] === part))
    .toSorted((a, b) => b.path.length - a.path.length)[0];
  if (!entry) throw new Error('The referenced definition is not an open token.');
  const suffix = pointer.parts.slice(entry.path.split('.').length);
  if (!suffix.length || suffix.length === 1 && suffix[0] === '$value') return entry.target;
  const file = requireValue(work.files.find(item => item.path === pointer.file), 'referenced source');
  let value: JsonValue | undefined = file.tree;
  for (const part of pointer.parts) value = Array.isArray(value) ? value[Number(part)] : isJsonObject(value) ? value[part] : undefined;
  const type = suffix[0] === '$value' ? tokenFieldType(entry.token.type, suffix.slice(1)) : undefined;
  const { type: tokenType, ...base } = entry.target; void tokenType;
  return { ...base, parts: pointer.parts, before: requireValue(value, 'referenced value'), ...(type ? { type } : {}) };
}

export function prepareSourceEdit(work: Workspace, target: SourceTarget, draft: Draft, action: SourceAction): Review {
  const token = sourceToken(work, target), file = targetFile(work, target);
  if (target.parts) {
    const source = requireValue(work.files.find(item => item.path === file), 'source file');
    let current: JsonValue | undefined = source.tree;
    for (const part of target.parts) current = Array.isArray(current) ? current[Number(part)] : isJsonObject(current) ? current[part] : undefined;
    if (!sameSourceValue(current, target.before)) throw new Error('The referenced value changed. Review its current value before applying this edit.');
    return reviewResolverValue(work, file, target.parts, readInput(draft.value, target.type, target.before));
  }
  if (!sameSourceValue(token.authoredNode, target.before) || token.type !== target.type) throw new Error('The source definition changed. Your form is retained; review its current definition before applying.');
  const scoped = scopedSource(work, target);
  if (action === 'restore') return reviewRemoveOverride(scoped, target.path);
  const node: JsonObject = {};
  const type = draft.type?.trim() || token.type;
  if (type !== token.type && type) node['$type'] = type;
  if (draft.description !== (token.node.$description ?? '')) node['$description'] = draft.description;
  if (action === 'replace' || draft.value !== displayInput(token.type, token.value)) {
    const value = readInput(draft.value, type, draft.create ? undefined : draft.original);
    if (action === 'reference' && !referenceLabel(value)) throw new Error('Choose a reference, or use Replace with value.');
    if (typeof token.authoredNode['$ref'] === 'string' && isJsonObject(value) && typeof value['$ref'] === 'string') node['$ref'] = value['$ref'];
    else node['$value'] = value;
  }
  if (action === 'override' && !Object.hasOwn(node, '$value') && !Object.hasOwn(node, '$ref')) node['$value'] = token.value;
  return reviewEdit(scoped, file, { path: target.path, create: false, node });
}

export function prepareSourceText(work: Workspace, file: string, before: string, after: string) {
  if (work.files.find(item => item.path === file)?.text !== before) throw new Error('The source file changed. Retain this text and review the current file.');
  return reviewSource(work, file, after, true);
}

/** A native preview edit becomes a proposal in the authored representation. */
export function nativeSourceCandidate(bundle: FigmaBundle, path: string, local: LocalValue): JsonValue {
  const row = requireValue(bundle.variables.find(item => item.path === path), 'native source mapping');
  if (sameSourceValue(local, importedValue(row))) return row.before;
  if (typeof local === 'object' && 'alias' in local) return '{' + local.alias + '}';
  let template = row.before, origin = row; const seen = new Set<string>();
  while (origin.alias && !seen.has(origin.path)) { seen.add(origin.path); const target = bundle.variables.find(item => item.path === origin.alias); if (!target) break; template = target.before; origin = target; }
  if (row.type === 'COLOR' && isFigmaColor(local) && isJsonObject(template) && typeof template['colorSpace'] === 'string' && template['colorSpace'] !== 'srgb') {
    const converted = convertColor({ colorSpace: 'srgb', components: [local.r, local.g, local.b], alpha: local.a }, template['colorSpace']);
    if (!converted || converted.clipped) throw new Error('This Figma color cannot be converted to the source color space without clipping. Edit the source color instead.');
    const { hex, ...original } = template; void hex;
    return { ...original, components: converted.components, alpha: local.a };
  }
  if (row.sourceType === 'fontFamily' && Array.isArray(template) && typeof local === 'string') return [local, ...template.slice(1)];
  const proposal = changedValues({ ...bundle, variables: bundle.variables.map(item => ({ ...item, editable: true })) }, new Map(bundle.variables.map(item => [item.path, item.path === path ? local : importedValue(item)])));
  return requireValue(proposal.changes.find(change => change.path === path), 'native source change').after;
}
