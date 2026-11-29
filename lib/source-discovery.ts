import { isJsonObject } from './json.ts';
import type { JsonObject } from './json.ts';
import { parseTokenFile } from './parse-token-file.ts';
import { isResolverFile } from './resolver.ts';

export function tokenGroup(node: JsonObject): boolean | undefined {
  let tokens = typeof node['$ref'] === 'string' || typeof node['$extends'] === 'string' || isJsonObject(node['$extends']) && typeof node['$extends']['$ref'] === 'string';
  for (const [key, child] of Object.entries(node)) {
    if (key.startsWith('$') && key !== '$root') continue;
    if (!isJsonObject(child)) return undefined;
    if (Object.hasOwn(child, '$value')) { tokens = true; continue; }
    const nested = tokenGroup(child); if (nested === undefined) return undefined; if (nested) tokens = true;
  }
  return tokens;
}
export function discoverSource(path: string, text: string) {
  if (/(?:^|\/)(?:tokens\.json|[^/]+\.tokens(?:\.json)?)$/iu.test(path) || /\.resolver\.json$/iu.test(path)) return true;
  try { const tree = parseTokenFile(text, path); return isResolverFile({ path, tree }) || !Object.hasOwn(tree, '$value') && !!tokenGroup(tree); }
  catch { return false; }
}
