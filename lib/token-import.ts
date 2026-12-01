import { applyEdits, findNodeAtLocation, modify, parseTree } from 'jsonc-parser';
import { isJsonObject, parseJson } from './json.ts';
import type { JsonObject, JsonValue } from './json.ts';
import { parseTokenFile } from './parse-token-file.ts';
import { formatOptions } from './structure.ts';
import { conflictRevision, RepositoryConflicts, RepositoryReviewChanged } from './repository-merge.ts';
import type { RepositoryChoice, RepositoryConflict } from './repository-merge.ts';

const same = (left: JsonValue | undefined, right: JsonValue | undefined): boolean => {
  if (isJsonObject(left) && isJsonObject(right)) return Object.keys(left).length === Object.keys(right).length && Object.keys(left).every(key => same(left[key], right[key]));
  if (Array.isArray(left) && Array.isArray(right)) return left.length === right.length && left.every((value, index) => same(value, right[index]));
  return left === right;
};
const own = (value: JsonObject, key: string) => Object.hasOwn(value, key) ? value[key] : undefined;
function overlay(current: JsonValue | undefined, incoming: JsonValue): JsonValue {
  if (!isJsonObject(current) || !isJsonObject(incoming)) return incoming;
  const result = { ...current };
  for (const [key, value] of Object.entries(incoming)) if (value !== undefined) Object.defineProperty(result, key, { value: key === '$value' ? value : overlay(own(current, key), value), enumerable: true, configurable: true, writable: true });
  return result;
}

/** An ordinary source is a subset, never an instruction to delete absent tokens. */
export function mergeTokenImport(current: { path: string; text: string }, incoming: string, choices: readonly RepositoryChoice[] = []) {
  const before = parseTokenFile(current.text, current.path), imported = parseTokenFile(incoming, current.path);
  const conflicts: RepositoryConflict[] = [], selected = new Map(choices.map(choice => [choice.id, choice]));
  let unresolved = false, text = current.text;
  function write(parts: string[], previous: JsonValue | undefined, next: JsonValue | undefined) {
    if (same(previous, next)) return;
    if (isJsonObject(previous) && isJsonObject(next) && parts.at(-1) !== '$value') {
      for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) write([...parts, key], own(previous, key), own(next, key));
      return;
    }
    text = applyEdits(text, modify(text, parts, next, { formattingOptions: formatOptions(text) }));
    const rawTree = parseTree(incoming), writtenTree = parseTree(text);
    const rawNode = rawTree && findNodeAtLocation(rawTree, parts), written = writtenTree && findNodeAtLocation(writtenTree, parts);
    if (rawNode && written && same(parseJson(incoming.slice(rawNode.offset, rawNode.offset + rawNode.length)), next)) {
      text = text.slice(0, written.offset) + incoming.slice(rawNode.offset, rawNode.offset + rawNode.length) + text.slice(written.offset + written.length);
    }
  }
  function visit(previous: JsonValue | undefined, next: JsonValue, parts: string[]) {
    const candidate = overlay(previous, next);
    if (same(previous, candidate)) return;
    const token = !parts.some(part => part.startsWith('$') && part !== '$root') && (isJsonObject(previous) && ('$value' in previous || '$ref' in previous) || isJsonObject(next) && ('$value' in next || '$ref' in next));
    if (token && isJsonObject(candidate) && isJsonObject(next)) {
      if ('$value' in next && !('$ref' in next)) delete candidate['$ref'];
      if ('$ref' in next && !('$value' in next)) delete candidate['$value'];
    }
    if (isJsonObject(previous) && isJsonObject(next) && !token) {
      for (const [key, value] of Object.entries(next)) if (value !== undefined) visit(own(previous, key), value, [...parts, key]);
      return;
    }
    if (previous === undefined) { write(parts, previous, candidate); return; }
    const id = JSON.stringify([current.path, 'value', parts]) + ':' + conflictRevision(undefined, previous, candidate);
    conflicts.push({ id, file: current.path, kind: 'value', parts, before: undefined, draft: previous, repository: candidate });
    const choice = selected.get(id);
    if (!choice) { unresolved = true; return; }
    if (choice.keep === 'custom' && choice.value === undefined) throw new Error('Enter an imported definition.');
    write(parts, previous, choice.keep === 'draft' ? previous : choice.keep === 'repository' ? candidate : choice.value);
  }
  visit(before, imported, []);
  if (choices.some(choice => !conflicts.some(conflict => conflict.id === choice.id))) throw new RepositoryReviewChanged(conflicts);
  if (unresolved) throw new RepositoryConflicts(conflicts);
  return text;
}
