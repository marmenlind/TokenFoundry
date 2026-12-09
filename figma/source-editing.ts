import { isJsonObject, requireValue } from '../lib/json.ts';
import type { JsonObject, JsonValue } from '../lib/json.ts';
import type { Draft } from '../lib/draft.ts';
import { displayInput, readInput } from '../lib/token-input.ts';
import { sourceIdentities } from '../lib/source-renames.ts';
import { inspectDocuments, parentPath, referenceLabel } from '../lib/document.ts';
import type { TokenEntry } from '../lib/document.ts';
import { openWorkspace, reviewEdit, reviewRemoveOverride, reviewResolverValue, reviewSource } from '../lib/workspace.ts';
import type { Review, Workspace } from '../lib/workspace.ts';
import { changedValues, importedValue } from '../integrations/figma/merge.ts';
import type { LocalValue } from '../integrations/figma/merge.ts';
import { sameSourceValue, type VariableRow } from '../integrations/figma/contract.ts';
import type { FigmaBundle } from '../integrations/figma/contract.ts';
import { figmaExtensionsForNative } from '../integrations/figma/scopes.ts';
import { proposalReview } from '../integrations/figma/projection.ts';
import { serializeTokenPointer, tokenPointer } from '../lib/token-path.ts';
import { mergeRepositorySources } from '../lib/repository-merge.ts';
import { compileResolver, isResolverFile, resolverValueAt } from '../lib/resolver.ts';
import { convertColor } from '../lib/color-preview.ts';
import { isFigmaColor } from '../integrations/figma/contract.ts';
import { tokenFieldType } from '../lib/validate-token.ts';

import type { FigmaExtensionDraft, SourceTarget } from './source-forms.ts';
export type { SourceTarget } from './source-forms.ts';
export interface SourceToken { key: string; path: string; token: TokenEntry; target: SourceTarget; context?: string | undefined; graph?: Workspace['graph'] }
export type SourceAction = 'edit' | 'override' | 'restore' | 'reference' | 'replace' | 'file' | 'create';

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
  const entries: SourceToken[] = [...authoredGraph(work).definitions].flatMap(([path, definitions]) => definitions.map(token => {
    const id = identities.get(token.file);
    return { key: JSON.stringify([token.file, path]), path, token, target: { file: token.file, path, before: token.authoredNode,
      ...(id ? { id } : {}), ...(token.type ? { type: token.type } : {}) } };
  }));
  const seen = new Set<string>();
  for (const manifest of work.files.filter(file => !file.parseIssue && isResolverFile(file))) {
    const model = compileResolver(manifest, work.files);
    const contributions = [...model.sets.values()].flatMap(set => set.sources).concat(
      [...model.modifiers.values()].flatMap(modifier => [...modifier.contexts.values()].flat()));
    for (const contribution of contributions) {
      const origin = contribution.origin;
      if (!origin.parts.length) continue; // Standalone files already appear above.
      const graph = inspectDocuments([{ path: origin.file, tree: contribution.tree }, ...work.files.filter(file => !file.parseIssue && !isResolverFile(file) && file.path !== origin.file)]);
      for (const [path, definitions] of graph.definitions) for (const token of definitions) {
        if (token.file !== origin.file) continue;
        const parts = [...origin.parts, ...path.split('.')], key = JSON.stringify([origin.file, parts]);
        if (seen.has(key)) continue;
        seen.add(key);
        const id = identities.get(origin.file);
        entries.push({ key, path, token, graph, context: origin.modifier ? origin.modifier + '.' + origin.context : origin.set,
          target: { file: origin.file, path, parts, definition: true, before: token.authoredNode,
            ...(id ? { id } : {}), ...(token.type ? { type: token.type } : {}) } });
      }
    }
  }
  return entries;
}

export function sourceNativeRows(bundle: FigmaBundle, entry: SourceToken) {
  const original = entry.token.inheritedFrom, logical = original?.path ?? entry.path;
  const prefix = entry.target.definition ? entry.target.parts?.slice(0, -entry.path.split('.').length) ?? [] : [];
  const parts = [...prefix, ...logical.split('.')], file = original?.file ?? entry.token.file;
  return bundle.variables.filter(row => row.target ? row.target.token === entry.path && row.target.origin?.file === file && sameSourceValue(row.target.origin.parts, parts) : row.path === entry.path);
}

export function targetFile(work: Workspace, target: SourceTarget) {
  if (!target.id) return target.file;
  const path = [...sourceIdentities(work.files)].find(([, id]) => id === target.id)?.[0];
  return requireValue(path, 'source identity');
}

export function sourceToken(work: Workspace, target: SourceTarget) {
  const file = targetFile(work, target);
  return requireValue(sourceTokens(work).find(entry => entry.path === target.path && entry.token.file === file &&
    (target.definition || target.tokenParts ? sameSourceValue(entry.target.parts, target.tokenParts ?? target.parts) : !entry.target.definition))?.token, 'source definition ' + target.path);
}

export function scopedSource(work: Workspace, target: SourceTarget): Workspace {
  const token = sourceToken(work, target);
  const graph = target.definition || target.tokenParts ? requireValue(sourceTokens(work).find(entry => entry.path === target.path && entry.token.file === token.file && sameSourceValue(entry.target.parts, target.tokenParts ?? target.parts))?.graph, 'source context') : authoredGraph(work);
  return { ...work, graph: { ...graph, tokens: new Map(graph.tokens).set(target.path, token),
    definitions: new Map(graph.definitions).set(target.path, [token]) } };
}

export function originalTarget(work: Workspace, target: SourceTarget): SourceTarget {
  const token = sourceToken(work, target), origin = token.inheritedFrom ?? token.overrides;
  if (!origin) return target;
  const root = target.definition ? target.parts?.slice(0, -target.path.split('.').length) : undefined;
  return requireValue(sourceTokens(work).find(entry => entry.token.file === origin.file && entry.path === origin.path &&
    (!root || sameSourceValue(entry.target.parts?.slice(0, -entry.path.split('.').length), root))), 'original source definition').target;
}

const location = (entry: SourceToken) => entry.target.parts ?? entry.path.split('.');

export function referencedTarget(work: Workspace, target: SourceTarget): SourceTarget {
  const token = sourceToken(work, target), label = referenceLabel(token.value);
  if (!label) throw new Error('Choose a reference first.');
  if (label.startsWith('{')) {
    const path = label.slice(1, -1), entries = sourceTokens(work).filter(entry => entry.path === path);
    const root = target.definition ? target.parts?.slice(0, -target.path.split('.').length) : undefined;
    const local = entries.find(entry => entry.token.file === token.file && (!root || sameSourceValue(entry.target.parts?.slice(0, -entry.path.split('.').length), root)));
    if (!local && entries.length !== 1) throw new Error('Choose the referenced source file before editing it.');
    return requireValue(local ?? entries[0], 'referenced token').target;
  }
  const pointer = tokenPointer(label, token.file);
  const entry = sourceTokens(work).filter(item => item.token.file === pointer.file && location(item).every((part, index) => pointer.parts[index] === part))
    .toSorted((a, b) => location(b).length - location(a).length)[0];
  if (!entry) throw new Error('The referenced definition is not an open token.');
  const suffix = pointer.parts.slice(location(entry).length);
  if (!suffix.length || suffix.length === 1 && suffix[0] === '$value') return entry.target;
  const file = requireValue(work.files.find(item => item.path === pointer.file), 'referenced source');
  let value: JsonValue | undefined = file.tree;
  for (const part of pointer.parts) value = Array.isArray(value) ? value[Number(part)] : isJsonObject(value) ? value[part] : undefined;
  const type = suffix[0] === '$value' ? tokenFieldType(entry.token.type, suffix.slice(1)) : undefined;
  const { type: tokenType, ...base } = entry.target; void tokenType;
  return { ...base, definition: false, ...(entry.target.definition ? { tokenParts: entry.target.parts } : {}), parts: pointer.parts, before: requireValue(value, 'referenced value'), ...(type ? { type } : {}) };
}

function authoredValue(work: Workspace, target: SourceTarget, value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(item => authoredValue(work, target, item));
  if (!isJsonObject(value)) return value;
  if (typeof value['$ref'] === 'string' && (target.definition || target.tokenParts)) {
    const file = targetFile(work, target), pointer = tokenPointer(value['$ref'], file), entries = sourceTokens(work);
    if (entries.some(entry => entry.token.file === pointer.file && entry.target.definition && entry.target.parts?.every((part, index) => pointer.parts[index] === part))) return value;
    const matches = entries.filter(entry => entry.token.file === pointer.file && entry.path.split('.').every((part, index) => pointer.parts[index] === part));
    const root = (target.tokenParts ?? target.parts)?.slice(0, -target.path.split('.').length);
    const selected = matches.find(entry => sameSourceValue(entry.target.parts?.slice(0, -entry.path.split('.').length), root)) ?? (matches.length === 1 ? matches[0] : undefined);
    if (!selected?.target.parts) return value;
    return { ...value, $ref: serializeTokenPointer(file, selected.token.file, [...selected.target.parts, ...pointer.parts.slice(selected.path.split('.').length)]) };
  }
  return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, part === undefined ? undefined : authoredValue(work, target, part)]));
}

function figmaRowTypeForDtcg(sourceType: string): VariableRow['type'] {
  if (sourceType === 'color') return 'COLOR';
  if (sourceType === 'fontFamily') return 'STRING';
  if (sourceType === 'duration') return 'TIMING';
  if (sourceType === 'cubicBezier') return 'EASING';
  return 'FLOAT';
}

function mergeFigmaExtensionNode(
  existing: JsonValue | undefined,
  figmaExt: FigmaExtensionDraft,
  row: Pick<VariableRow, 'path' | 'type' | 'sourceType'>,
): JsonValue | undefined {
  const figmaBlock = figmaExtensionsForNative(row, figmaExt.scopes, figmaExt.hiddenFromPublishing);
  const current = isJsonObject(existing) ? { ...existing } : {};
  if (figmaBlock) {
    const jsonBlock: JsonObject = {};
    if (figmaBlock.scopes !== undefined) jsonBlock['scopes'] = [...figmaBlock.scopes];
    if (figmaBlock.hiddenFromPublishing !== undefined) jsonBlock['hiddenFromPublishing'] = figmaBlock.hiddenFromPublishing;
    current['com.figma'] = jsonBlock;
    return current;
  }
  delete current['com.figma'];
  return Object.keys(current).length > 0 ? current : undefined;
}

function insertTokenAtPath(tree: JsonObject, path: string, node: JsonObject): JsonObject {
  const segments = path.split('.');
  const root: JsonObject = { ...tree };
  let cursor: JsonObject = root;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = segments[i];
    if (!seg) throw new Error('Invalid token path.');
    const next = cursor[seg];
    if (next !== undefined && !isJsonObject(next)) {
      throw new Error(`Parent group "${segments.slice(0, i + 1).join('.')}" is not an object.`);
    }
    const branch: JsonObject = isJsonObject(next) ? { ...next } : {};
    cursor[seg] = branch;
    cursor = branch;
  }
  const leaf = segments[segments.length - 1];
  if (!leaf) throw new Error('Invalid token path.');
  if (Object.hasOwn(cursor, leaf)) {
    throw new Error(`Token "${path}" already exists in this file.`);
  }
  cursor[leaf] = node;
  return root;
}

export function prepareSourceEdit(
  work: Workspace,
  target: SourceTarget,
  draft: Draft,
  action: SourceAction,
  figmaExt?: FigmaExtensionDraft,
): Review {
  const file = targetFile(work, target);
  if (target.parts && !target.definition) {
    const source = requireValue(work.files.find(item => item.path === file), 'source file');
    let current: JsonValue | undefined = source.tree;
    for (const part of target.parts) current = Array.isArray(current) ? current[Number(part)] : isJsonObject(current) ? current[part] : undefined;
    if (!sameSourceValue(current, target.before)) throw new Error('The referenced value changed. Review its current value before applying this edit.');
    return reviewResolverValue(work, file, target.parts, authoredValue(work, target, readInput(draft.value, target.type, target.before)));
  }

  if (action === 'create' || draft.create) {
    const path = (target.path || draft.path).trim();
    const segments = path.split('.');
    if (!path || segments.some(seg => !seg || seg.startsWith('$'))) {
      throw new Error('Enter a valid dot-separated token path (for example, color.brand.accent).');
    }
    const type = draft.type?.trim();
    if (!type) throw new Error('Choose a token type.');
    if (work.graph.tokens.has(path) || work.graph.groups.has(path)) {
      throw new Error(`A token or group named "${path}" already exists.`);
    }
    const value = readInput(draft.value, type, undefined);
    const node: JsonObject = { $type: type, $value: authoredValue(work, { ...target, path }, value) };
    if (draft.description.trim()) node['$description'] = draft.description;
    if (figmaExt) {
      const rowMeta = { path, type: figmaRowTypeForDtcg(type), sourceType: type };
      const mergedExt = mergeFigmaExtensionNode(undefined, figmaExt, rowMeta);
      if (mergedExt) node['$extensions'] = mergedExt;
    }
    const parent = parentPath(path);
    const parentExists = !parent || Boolean(work.graph.groups.get(parent)?.files.has(file));
    if (parentExists) {
      return reviewEdit(work, file, { path, create: true, node });
    }
    const source = requireValue(work.files.find(item => item.path === file), 'destination file');
    if (!isJsonObject(source.tree)) throw new Error('The destination file must contain a JSON object.');
    const nextTree = insertTokenAtPath(source.tree, path, node);
    return reviewSource(work, file, JSON.stringify(nextTree, null, 2) + '\n', true);
  }

  const token = sourceToken(work, target);
  if (!sameSourceValue(token.authoredNode, target.before) || token.type !== target.type) throw new Error('This token changed. Review its current definition before applying.');
  const scoped = scopedSource(work, target);
  if (action === 'restore') return target.definition ? reviewResolverValue(work, file, requireValue(target.parts, 'source location'), undefined) : reviewRemoveOverride(scoped, target.path);
  const node: JsonObject = {};
  const type = draft.type?.trim() || token.type;
  if (type !== token.type && type) node['$type'] = type;
  if (draft.description !== (token.node.$description ?? '')) node['$description'] = draft.description;
  if (action === 'replace' || draft.value !== displayInput(token.type, token.value)) {
    const value = readInput(draft.value, type, draft.create ? undefined : draft.original);
    if (action === 'reference' && !referenceLabel(value)) throw new Error('Choose a reference, or use Replace with value.');
    if (typeof token.authoredNode['$ref'] === 'string' && isJsonObject(value) && typeof value['$ref'] === 'string') { const authored = authoredValue(work, target, value); if (isJsonObject(authored)) node['$ref'] = authored['$ref']; }
    else node['$value'] = authoredValue(work, target, value);
  }
  if (action === 'override' && !Object.hasOwn(node, '$value') && !Object.hasOwn(node, '$ref')) node['$value'] = token.value;
  if (figmaExt) {
    const existingExt = token.authoredNode['$extensions'] ?? token.node['$extensions'];
    const effectiveType = type ?? '';
    const rowMeta = { path: target.path, type: figmaRowTypeForDtcg(effectiveType), sourceType: effectiveType };
    const mergedExt = mergeFigmaExtensionNode(existingExt, figmaExt, rowMeta);
    if (!sameSourceValue(existingExt, mergedExt)) {
      node['$extensions'] = mergedExt;
    }
  }
  if (target.definition) {
    const source = requireValue(work.files.find(item => item.path === file), 'source file');
    const current = resolverValueAt(source.tree, requireValue(target.parts, 'source location'));
    const next = { ...(isJsonObject(current) ? current : {}), ...node };
    if (Object.hasOwn(node, '$value')) delete next['$ref'];
    if (Object.hasOwn(node, '$ref')) delete next['$value'];
    if (Object.hasOwn(node, '$extensions') && node['$extensions'] === undefined) delete next['$extensions'];
    return reviewResolverValue(work, file, requireValue(target.parts, 'source location'), next);
  }
  return reviewEdit(scoped, file, { path: target.path, create: false, node });
}

export function prepareSourceText(work: Workspace, file: string, before: string, after: string) {
  if (work.files.find(item => item.path === file)?.text !== before) throw new Error('The source file changed. Review the current file before applying.');
  return reviewSource(work, file, after, true);
}

/** A native preview edit becomes a proposal in the authored representation. */
export function nativeSourceCandidate(bundle: FigmaBundle, path: string, local: LocalValue): JsonValue {
  const row = requireValue(bundle.variables.find(item => item.path === path), 'native source mapping');
  if (sameSourceValue(local, importedValue(row))) return row.before;
  if (typeof local === 'object' && 'alias' in local) return '{' + (bundle.variables.find(item => item.path === local.alias)?.target?.token ?? local.alias) + '}';
  let template = row.resolvedSource ?? row.before, origin = row; const seen = new Set<string>();
  while (origin.alias && !seen.has(origin.path)) { seen.add(origin.path); const target = bundle.variables.find(item => item.path === origin.alias); if (!target) break; template = target.resolvedSource ?? target.before; origin = target; }
  if (row.type === 'COLOR' && isFigmaColor(local) && isJsonObject(template) && typeof template['colorSpace'] === 'string' && template['colorSpace'] !== 'srgb') {
    const converted = convertColor({ colorSpace: 'srgb', components: [local.r, local.g, local.b], alpha: local.a }, template['colorSpace']);
    if (!converted || converted.clipped) throw new Error('This Figma color cannot be converted to the source color space without clipping. Edit the source color instead.');
    const { hex, ...original } = template; void hex;
    return { ...original, components: converted.components, alpha: local.a };
  }
  if (row.sourceType === 'fontFamily' && Array.isArray(template) && typeof local === 'string') return [local, ...template.slice(1)];
  const proposal = changedValues({ ...bundle, variables: bundle.variables.map(item => ({ ...item, before: item.path === path ? template : item.before, editable: true })) }, new Map(bundle.variables.map(item => [item.path, item.path === path ? local : importedValue(item)])));
  return requireValue(proposal.changes.find(change => change.path === path), 'native source change').after;
}
