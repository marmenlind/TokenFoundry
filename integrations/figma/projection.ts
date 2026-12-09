import { isNativeOptions, nativeCellPath, nativeGroup } from './native-mapping.ts';
import type { NativeMapping } from './native-mapping.ts';
import { openWorkspace, reviewProposal } from '../../lib/workspace.ts';
import type { Review, Workspace } from '../../lib/workspace.ts';
import { isJsonObject, requireValue } from '../../lib/json.ts';
import type { JsonValue } from '../../lib/json.ts';
import { compileResolver, isResolverFile, resolveResolver, winningOrigins } from '../../lib/resolver.ts';
import { sourceRevision } from './source-revision.ts';
export { sourceDigest, sourceRevision } from './source-revision.ts';
import { sameSourceValue, sourceSnapshot, maximumBytes } from './contract.ts';
import type { FigmaBundle, FigmaValue, StyleRow, TokenProposal, VariableRow } from './contract.ts';
import { parseFigmaExtensions } from './scopes.ts';
import { cubicFromPoints } from './easing.ts';
import { hasSourceChanges, reviewSourceChanges } from './source-changes.ts';
import { convertColor } from '../../lib/color-preview.ts';
import { sourceIdentities } from '../../lib/source-renames.ts';
import { utf8Bytes } from '../../lib/utf8.ts';


function project(type: string, value: JsonValue, rootFontSize?: number): { type: VariableRow['type']; value: FigmaValue; unit?: string; projection?: 'approximate'; projectionReason?: string; scale?: number } | undefined {
  if (type === 'color' && isJsonObject(value) && value['colorSpace'] === 'srgb') {
    const components = value['components'];
    if (Array.isArray(components) && components.length === 3 && components.every(c => typeof c === 'number' && c >= 0 && c <= 1)) {
      const [r, g, b] = components;
      const a = value['alpha'] ?? 1;
      if (typeof r === 'number' && typeof g === 'number' && typeof b === 'number' && typeof a === 'number' && a >= 0 && a <= 1) return { type: 'COLOR', value: { r, g, b, a } };
    }
  }
  if (type === 'color' && isJsonObject(value) && value['colorSpace'] !== 'srgb') {
    const converted = convertColor(value, 'srgb'), components = converted?.components;
    const [r, g, b] = components ?? [];
    const a = value['alpha'] ?? 1;
    if (typeof r === 'number' && typeof g === 'number' && typeof b === 'number' && typeof a === 'number') return { type: 'COLOR', value: { r, g, b, a }, projection: 'approximate',
      projectionReason: converted?.clipped ? 'sRGB preview with clipped colors. Original color space stays unchanged.' : 'sRGB preview. Original color space stays unchanged.' };
  }
  if (type === 'dimension' && isJsonObject(value) && value['unit'] === 'rem' && typeof value['value'] === 'number' && rootFontSize !== undefined) {
    return { type: 'FLOAT', value: value['value'], unit: 'rem', scale: rootFontSize, projection: 'approximate', projectionReason: 'Native pixels use the configured root font size. Source stays in rem.' };
  }
  if (type === 'fontFamily' && Array.isArray(value) && typeof value[0] === 'string') return { type: 'STRING', value: value[0], projection: 'approximate', projectionReason: 'Figma uses the first font. Full font stack stays unchanged.' };
  if (['number', 'fontWeight'].includes(type) && typeof value === 'number' && Number.isFinite(value)) return { type: 'FLOAT', value };
  if (type === 'dimension' && isJsonObject(value) && typeof value['value'] === 'number' && Number.isFinite(value['value']) &&
    typeof value['unit'] === 'string' && ['px', 'dp', 'sp'].includes(value['unit'])) return { type: 'FLOAT', value: value['value'], unit: value['unit'] };
  if (type === 'duration' && isJsonObject(value) && typeof value['value'] === 'number' && Number.isFinite(value['value']) && value['value'] >= 0 &&
    typeof value['unit'] === 'string' && ['ms', 's'].includes(value['unit'])) return { type: 'TIMING', value: value['value'], unit: value['unit'] };
  if (type === 'fontFamily' && typeof value === 'string') return { type: 'STRING', value };
  if (type === 'cubicBezier') { const curve = cubicFromPoints(value); if (curve) return { type: 'EASING', value: curve }; }
  // Unmapped units and composites stay in the authored source.
  return undefined;
}

function aliasRef(val: unknown): string | undefined {
  return typeof val === 'string' ? /^\{([^{}]+)\}$/u.exec(val)?.[1] : undefined;
}

function extractStyleBindings(
  type: 'typography' | 'shadow' | 'gradient',
  authored: JsonValue | undefined,
  mapPath: (refPath: string) => string,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (type === 'typography' && isJsonObject(authored)) {
    for (const key of ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing']) {
      const ref = aliasRef(authored[key]);
      if (ref) out[key] = mapPath(ref);
    }
  } else if (type === 'shadow') {
    const layers = Array.isArray(authored) ? authored : isJsonObject(authored) ? [authored] : [];
    layers.forEach((layer, idx) => {
      if (!isJsonObject(layer)) return;
      for (const key of ['color', 'offsetX', 'offsetY', 'blur', 'spread']) {
        const ref = aliasRef(layer[key]);
        if (ref) out[`${idx}.${key}`] = mapPath(ref);
      }
    });
  } else if (type === 'gradient' && Array.isArray(authored)) {
    authored.forEach((stop, idx) => {
      if (!isJsonObject(stop)) return;
      const ref = aliasRef(stop['color']);
      if (ref) out[`stop.${idx}.color`] = mapPath(ref);
    });
  }
  return out;
}

function projectStyle(
  type: string,
  value: JsonValue,
): { sourceType: 'typography' | 'shadow' | 'gradient'; styleType: 'TEXT' | 'EFFECT' | 'PAINT' } | undefined {
  if (type === 'typography' && isJsonObject(value)) {
    return { sourceType: 'typography', styleType: 'TEXT' };
  }
  if (type === 'shadow' && (isJsonObject(value) || (Array.isArray(value) && value.length > 0 && value.every(isJsonObject)))) {
    return { sourceType: 'shadow', styleType: 'EFFECT' };
  }
  if (type === 'gradient' && Array.isArray(value) && value.length > 0 && value.every(isJsonObject)) {
    return { sourceType: 'gradient', styleType: 'PAINT' };
  }
  return undefined;
}

export interface FigmaProjectionRuntime {
  yieldSlice?: (() => Promise<void>) | undefined;
  onProgress?: ((done: number, total: number) => void) | undefined;
}

export async function figmaBundle(workspace: Workspace, options?: FigmaBundle['nativeOptions'], runtime?: FigmaProjectionRuntime): Promise<FigmaBundle> {
  if (options && !isNativeOptions(options)) throw new Error('Choose valid Figma destinations and a positive root font size.');
  const identities = sourceIdentities(workspace.files);
  const nativeOptions = options?.mappings ? { ...options, mappings: options.mappings.map(mapping => {
    const path = mapping.resolverId ? [...identities].find(([, id]) => id === mapping.resolverId)?.[0] : mapping.resolver;
    if (mapping.resolverId && !path) throw new Error('The mapped variant configuration was removed. Choose its replacement.');
    const id = path ? identities.get(path) : undefined;
    return { ...mapping, ...(path ? { resolver: path } : {}), ...(id ? { resolverId: id } : {}) };
  }) } : options;
  const contextual = workspace.files.some(isResolverFile);
  const files = workspace.files.map(({ path, text }) => ({ path, text }));
  if (utf8Bytes(JSON.stringify(files)).length > maximumBytes) throw new Error('The token workspace exceeds the Figma sync size limit.');
  const variables: VariableRow[] = [];
  const styles: StyleRow[] = [];
  const seenStyles = new Set<string>();
  const unsupported: FigmaBundle['unsupported'] = [];
  for (const file of workspace.files) if (file.parseIssue) unsupported.push({ path: file.path, reason: file.parseIssue.message });
  type GraphToken = Workspace['graph']['tokens'] extends Map<string, infer T> ? T : never;
  const appendToken = (logicalPath: string, token: GraphToken, graph: Workspace['graph'], names: Set<string>, mapping?: NativeMapping, origin?: (path: string) => { file: string; parts: string[] } | undefined) => {
    const path = mapping ? nativeCellPath(mapping.id, logicalPath) : logicalPath;
    const resolved = graph.resolved.get(logicalPath);
    const reason = contextual && !mapping ? 'Choose a source context in the native mapping configuration.' : graph.issues.get(logicalPath) ?? graph.validation.get(logicalPath)?.join('; ');
    const projected = token.type && resolved !== undefined && !reason ? project(token.type, resolved, mapping?.rootFontSize ?? options?.rootFontSize) : undefined;
    if (!projected) {
      const styleInfo = token.type && resolved !== undefined && !reason ? projectStyle(token.type, resolved) : undefined;
      if (styleInfo && resolved !== undefined) {
        if (!seenStyles.has(logicalPath)) {
          seenStyles.add(logicalPath);
          const styleName = logicalPath.split('.').map(part => part === '$root' ? 'root-value' : part).join('/');
          const source = origin?.(logicalPath) ?? (!mapping?.resolver ? { file: token.inheritedFrom?.file ?? token.file, parts: (token.inheritedFrom?.path ?? logicalPath).split('.') } : undefined);
          const figmaExt = parseFigmaExtensions(token.node);
          const bindings = extractStyleBindings(
            styleInfo.sourceType,
            token.value,
            refPath => mapping ? nativeCellPath(mapping.id, refPath) : refPath,
          );
          const rootFontSize = mapping?.rootFontSize ?? options?.rootFontSize;
          styles.push({
            path: logicalPath,
            name: styleName,
            file: source?.file ?? token.file,
            description: token.node.$description ?? '',
            sourceType: styleInfo.sourceType,
            styleType: styleInfo.styleType,
            ...(figmaExt?.hiddenFromPublishing !== undefined ? { hiddenFromPublishing: figmaExt.hiddenFromPublishing } : {}),
            value: resolved,
            ...(Object.keys(bindings).length ? { bindings } : {}),
            ...(rootFontSize !== undefined ? { rootFontSize } : {}),
          });
        }
        return;
      }
      unsupported.push({ path, reason: reason || 'Source only. No native Figma mapping for ' + (token.type ?? 'this type') + '.' });
      return;
    }
    const name = logicalPath.split('.').map(part => part === '$root' ? 'root-value' : part).join('/');
    if (names.has(name)) throw new Error('Figma variable name collision: ' + name);
    names.add(name);
    const reference = typeof token.value === 'string' ? /^\{([^{}]+)\}$/u.exec(token.value)?.[1] : undefined;
    const alias = reference && mapping ? nativeCellPath(mapping.id, reference) : reference;
    const direct = token.node.$ref === undefined && !token.inheritedFrom && !token.overrides;
    const origins = (graph.definitions.get(logicalPath) ?? [token]).map(definition => definition.file);
    const source = origin?.(logicalPath) ?? (!mapping?.resolver ? { file: token.inheritedFrom?.file ?? token.file, parts: (token.inheritedFrom?.path ?? logicalPath).split('.') } : undefined);
    const figmaExt = parseFigmaExtensions(token.node);
    variables.push({ path, name, file: source?.file ?? token.file, ...(origins.length > 1 ? { files: origins } : {}),
      description: token.node.$description ?? '', sourceType: token.type ?? '', before: token.value, ...(resolved !== undefined && !sameSourceValue(token.value, resolved) ? { resolvedSource: resolved } : {}), ...projected, ...(alias ? { alias } : {}),
      editable: !mapping && direct && projected.projection !== 'approximate',
      ...(figmaExt?.scopes !== undefined ? { scopes: figmaExt.scopes } : {}),
      ...(figmaExt?.hiddenFromPublishing !== undefined ? { hiddenFromPublishing: figmaExt.hiddenFromPublishing } : {}),
      ...(mapping ? { target: { mapping: mapping.id, token: logicalPath, collection: mapping.collection, mode: mapping.mode, ...(source ? { origin: source } : {}) } } : {}) });
  };
  const yieldSlice = runtime?.yieldSlice;
  const onProgress = runtime?.onProgress;
  const estimatedTotal = nativeOptions?.mappings?.length ? workspace.graph.tokens.size * nativeOptions.mappings.length : workspace.graph.tokens.size;
  let done = 0;
  let sliceStart = yieldSlice ? Date.now() : 0;
  let progressAt = yieldSlice ? sliceStart : 0;
  function append(graph: Workspace['graph'], mapping?: NativeMapping, origin?: (path: string) => { file: string; parts: string[] } | undefined) {
    const names = new Set<string>();
    for (const [logicalPath, token] of graph.tokens) {
      appendToken(logicalPath, token, graph, names, mapping, origin);
      done++;
    }
  }
  async function appendAsync(graph: Workspace['graph'], mapping?: NativeMapping, origin?: (path: string) => { file: string; parts: string[] } | undefined): Promise<void> {
    if (!yieldSlice) { append(graph, mapping, origin); return; }
    const entries = [...graph.tokens];
    const names = new Set<string>();
    const step = async (start: number): Promise<void> => {
      let index = start;
      while (index < entries.length) {
        const entry = entries[index];
        if (entry) {
          appendToken(entry[0], entry[1], graph, names, mapping, origin);
          done++;
        }
        index++;
        if (index < entries.length && index % 20 === 0 && Date.now() - sliceStart >= 8) break;
      }
      if (index < entries.length) {
        const now = Date.now();
        if (onProgress && now - progressAt >= 80) {
          onProgress(done, Math.max(estimatedTotal, done));
          progressAt = now;
        }
        await yieldSlice();
        sliceStart = Date.now();
        return step(index);
      }
    };
    return step(0);
  }
  if (nativeOptions?.mappings?.length) {
    const destinations = new Set<string>();
    const resolveMappingGraph = (mapping: NativeMapping) => {
      const cell = JSON.stringify([mapping.collection.id ?? mapping.collection.name, mapping.mode.id ?? mapping.mode.name]);
      if (destinations.has(cell)) throw new Error('Choose one source context for each collection mode.');
      destinations.add(cell);
      if (!mapping.resolver) {
        if (contextual) throw new Error('Choose a variant configuration for ' + mapping.mode.name + '.');
        return { graph: workspace.graph, origin: undefined };
      }
      const file = requireValue(workspace.files.find(item => item.path === mapping.resolver && isResolverFile(item)), 'variant configuration');
      const model = compileResolver(file, workspace.files), resolution = resolveResolver(model, mapping.inputs ?? {});
      if (resolution.errors.length || model.issues.some(issue => issue.severity === 'error')) throw new Error('Repair the variant configuration before mapping ' + mapping.mode.name + '.');
      const origin = (path: string) => { const source = winningOrigins(resolution, path).at(-1); return source ? { file: source.file, parts: source.parts } : undefined; };
      return { graph: resolution.graph, origin };
    };
    const mappings = nativeOptions.mappings;
    if (yieldSlice) {
      const stepMapping = async (index: number): Promise<void> => {
        if (index >= mappings.length) return;
        const mapping = mappings[index];
        if (!mapping) return stepMapping(index + 1);
        const resolved = resolveMappingGraph(mapping);
        await appendAsync(resolved.graph, mapping, resolved.origin);
        if (index + 1 < mappings.length && Date.now() - sliceStart >= 8) {
          const now = Date.now();
          if (onProgress && now - progressAt >= 80) {
            onProgress(done, Math.max(estimatedTotal, done));
            progressAt = now;
          }
          await yieldSlice();
          sliceStart = Date.now();
        }
        return stepMapping(index + 1);
      };
      await stepMapping(0);
    } else {
      for (const mapping of mappings) {
        const resolved = resolveMappingGraph(mapping);
        append(resolved.graph, mapping, resolved.origin);
      }
    }
    const groups = new Map<string, VariableRow>();
    for (const row of variables) if (row.target) {
      const group = nativeGroup(row.target), previous = groups.get(group);
      if (previous && previous.type !== row.type) throw new Error('Figma variables have one native type. Map ' + row.target.token + ' into separate collections for its different types.');
      groups.set(group, row);
    }
  } else if (yieldSlice) {
    await appendAsync(workspace.graph);
  } else {
    append(workspace.graph);
  }
  const byPath = new Map(variables.map(row => [row.path, row]));
  for (const row of variables) {
    if (row.alias && byPath.get(row.alias)?.type !== row.type) throw new Error('Figma cannot preserve the alias ' + row.path + ' → ' + row.alias + '.');
    if (typeof row.before === 'object' && row.before !== null && '$ref' in row.before) row.editable = false;
  }
  for (const style of styles) {
    if (!style.bindings) continue;
    const filtered: Record<string, string> = {};
    for (const [k, varPath] of Object.entries(style.bindings)) {
      if (byPath.has(varPath)) filtered[k] = varPath;
    }
    if (Object.keys(filtered).length) style.bindings = filtered;
    else delete style.bindings;
  }
  onProgress?.(done, done);
  return { format: 'token-foundry/figma', version: 1, name: workspace.name, ...(nativeOptions ? { nativeOptions } : {}), revision: await sourceRevision(files), files, variables, ...(styles.length ? { styles } : {}), unsupported };
}

export async function readBundleObject(value: unknown, options?: FigmaBundle['nativeOptions'], runtime?: FigmaProjectionRuntime): Promise<FigmaBundle> {
  if (!sourceSnapshot(value)) throw new Error('Choose a Foundry Figma snapshot with original source files.');
  // Never trust the flattened projection in an imported bundle. Derive it from the original sources.
  return figmaBundle(openWorkspace(value.name, value.files), options, runtime);
}

export async function readBundle(input: unknown, options?: FigmaBundle['nativeOptions'], runtime?: FigmaProjectionRuntime): Promise<FigmaBundle> {
  if (typeof input === 'string') {
    if (new TextEncoder().encode(input).length > maximumBytes * 2) throw new Error('The Figma snapshot is too large.');
    const value: unknown = JSON.parse(input);
    return readBundleObject(value, options, runtime);
  }
  return readBundleObject(input, options, runtime);
}

export function proposalReview(workspace: Workspace, bundle: FigmaBundle, proposal: TokenProposal): Review {
  if (hasSourceChanges(proposal)) return reviewSourceChanges(workspace, bundle, proposal);
  if (proposal.schemaVersion !== 1 || proposal.sourceRevision !== bundle.revision || !proposal.changes.length) {
    throw new Error('The Figma changes belong to a different source revision. Pull the matching snapshot before syncing.');
  }
  const rows = new Map(bundle.variables.map(row => [row.path, row]));
  for (const change of proposal.changes) {
    const row = requireValue(rows.get(change.path), 'Figma token ' + change.path);
    if (!row.editable || !sameSourceValue(row.before, change.before)) throw new Error('The source mapping changed for ' + change.path + '.');
  }
  return reviewProposal(workspace, JSON.stringify(proposal));
}
