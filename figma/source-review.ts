import type { FigmaBundle } from '../integrations/figma/contract.ts';
import { sameSourceValue } from '../integrations/figma/contract.ts';
import type { SourceTarget } from './source-forms.ts';
import { sourceTokens } from './source-editing.ts';
import { isJsonObject } from '../lib/json.ts';
import type { JsonValue } from '../lib/json.ts';
import { resolverValueAt } from '../lib/resolver.ts';
import { openWorkspace, reviewImportedSources, reviewResolverValue, revertFileChange, workspaceChanges } from '../lib/workspace.ts';
import type { FileChange, Workspace } from '../lib/workspace.ts';
export interface SourceChange {
  id: string; file: string; path: string; parts: string[]; context?: string | undefined;
  before: JsonValue | undefined; after: JsonValue | undefined; target?: SourceTarget | undefined;
}
export function authoredChanges(baseline: Pick<FigmaBundle, 'files' | 'name'>, work: Workspace) {
  const original = openWorkspace(baseline.name, baseline.files), changedFiles = workspaceChanges({ baseline: baseline.files, files: work.files });
  const files = new Set(changedFiles.map(file => file.path));
  const definitions = (source: Workspace) => new Map(sourceTokens(source).filter(entry => !entry.token.inheritedFrom && files.has(entry.token.file)).map(entry => {
    const parts = entry.target.parts ?? entry.path.split('.');
    const node = resolverValueAt(source.files.find(file => file.path === entry.token.file)?.tree, parts);
    return [JSON.stringify([entry.token.file, parts]), { entry, parts, node }];
  }));
  const before = definitions(original), after = definitions(work), tokens: SourceChange[] = [];
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const left = before.get(id), right = after.get(id), item = right ?? left;
    if (!item || sameSourceValue(left?.node, right?.node) || !work.files.some(file => file.path === item.entry.token.file)) continue;
    tokens.push({ id, file: item.entry.token.file, path: item.entry.path, parts: item.parts, context: item.entry.context,
      before: left?.node, after: right?.node, target: right?.entry.target });
  }
  return { tokens, files: changedFiles };
}
export function revertSourceChange(baseline: FigmaBundle, work: Workspace, change: SourceChange | FileChange) {
  if ('parts' in change) {
    const current = resolverValueAt(work.files.find(file => file.path === change.file)?.tree, change.parts);
    if (!sameSourceValue(current, change.after)) throw new Error('This definition changed. Review its current changes before reverting.');
    const review = reviewResolverValue(work, change.file, change.parts, change.before);
    // Restore exact source bytes when the last semantic edit has been reverted.
    const original = openWorkspace(baseline.name, baseline.files).files.find(file => file.path === change.file);
    const restored = review.next.files.find(file => file.path === change.file);
    if (original && restored && sameSourceValue(original.tree, restored.tree)) return reviewImportedSources(work, review.next.files.map(file => ({ path: file.path, text: file.path === change.file ? original.text : file.text })));
    return review;
  }
  if ((work.files.find(file => file.path === change.path)?.text ?? null) !== change.after) throw new Error('The source file changed. Review it again before reverting.');
  return reviewImportedSources(work, revertFileChange({ ...work, baseline: baseline.files }, change.path).files);
}
export const definitionValue = (node: JsonValue | undefined) => isJsonObject(node) ? Object.hasOwn(node, '$value') ? node['$value'] : Object.hasOwn(node, '$ref') ? { $ref: node['$ref'] } : node : node;
