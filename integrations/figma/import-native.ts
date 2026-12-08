import type { FigmaBundle, SourceFile } from './contract.ts';
import { nativeGroup, type NativeMapping } from './native-mapping.ts';
import { isJsonObject, type JsonObject, type JsonValue } from '../../lib/json.ts';
import { resolverSchema, resolverVersion } from '../../lib/resolver.ts';

function insertPath(tree: JsonObject, segments: readonly string[], node: JsonObject) {
  let cursor = tree;
  for (let idx = 0; idx < segments.length - 1; idx++) {
    const seg = segments[idx] ?? 'token';
    const existing = cursor[seg];
    if (!isJsonObject(existing)) {
      const branch: JsonObject = {};
      cursor[seg] = branch;
      cursor = branch;
    } else {
      cursor = existing;
    }
  }
  const leaf = segments.at(-1) ?? 'token';
  cursor[leaf] = node;
}

export interface RawFigmaMode {
  modeId: string;
  name: string;
}

export interface RawFigmaCollection {
  id: string;
  name: string;
  defaultModeId: string;
  modes: readonly RawFigmaMode[];
}

export interface RawFigmaVariable {
  id: string;
  name: string;
  description?: string;
  resolvedType: string;
  variableCollectionId: string;
  scopes?: readonly string[];
  valuesByMode: Readonly<Record<string, unknown>>;
}

export interface ImportedNativeResult {
  name: string;
  files: SourceFile[];
  nativeOptions?: FigmaBundle['nativeOptions'];
  primaryCollectionId?: string;
  importedCount: number;
  skippedCount: number;
  variableByGroup: Record<string, string>;
}

const dimensionScopes = new Set([
  'GAP',
  'CORNER_RADIUS',
  'WIDTH_HEIGHT',
  'FONT_SIZE',
  'LINE_HEIGHT',
  'LETTER_SPACING',
  'PARAGRAPH_SPACING',
  'PARAGRAPH_INDENT',
  'STROKE_FLOAT',
]);

function roundTo(value: number, factor: number): number {
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function slugify(value: string, fallback: string): string {
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  return cleaned || fallback;
}

function uniqueSlug(base: string, used: Set<string>): string {
  let candidate = base;
  let n = 2;
  while (used.has(candidate)) {
    candidate = `${base}-${n++}`;
  }
  used.add(candidate);
  return candidate;
}

function sanitizeSegment(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[{}]/gu, '-')
    .replace(/\./gu, '-')
    .replace(/^\$+/u, '');
  return cleaned || 'token';
}

function splitName(rawName: string): string[] {
  const parts = rawName
    .split('/')
    .map(sanitizeSegment)
    .filter(Boolean);
  return parts.length ? parts : ['token'];
}

function cleanDescription(raw?: string): string {
  if (!raw) return '';
  return raw.replace(/\r?\nSource: .*$/su, '').trim();
}

function isAliasValue(value: unknown): value is { type: 'VARIABLE_ALIAS'; id: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    value['type'] === 'VARIABLE_ALIAS' &&
    'id' in value &&
    typeof value['id'] === 'string'
  );
}

function isRgba(value: unknown): value is { r: number; g: number; b: number; a?: number } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'r' in value &&
    typeof value['r'] === 'number' &&
    'g' in value &&
    typeof value['g'] === 'number' &&
    'b' in value &&
    typeof value['b'] === 'number'
  );
}

function baseDtcgType(variable: RawFigmaVariable): 'color' | 'dimension' | 'fontWeight' | 'number' | 'fontFamily' | undefined {
  switch (variable.resolvedType) {
    case 'COLOR':
      return 'color';
    case 'FLOAT':
      if (variable.scopes?.includes('FONT_WEIGHT')) return 'fontWeight';
      return variable.scopes?.some(scope => dimensionScopes.has(scope)) ? 'dimension' : 'number';
    case 'STRING':
      if (!variable.scopes?.length || variable.scopes.includes('FONT_FAMILY') || variable.scopes.includes('ALL_SCOPES')) {
        return 'fontFamily';
      }
      return undefined;
    default:
      return undefined;
  }
}

function convertNativeLiteral(dtcgType: string, raw: unknown): JsonValue | undefined {
  if (dtcgType === 'color') {
    if (!isRgba(raw)) return undefined;
    const r = roundTo(Math.max(0, Math.min(1, raw.r)), 10000);
    const g = roundTo(Math.max(0, Math.min(1, raw.g)), 10000);
    const b = roundTo(Math.max(0, Math.min(1, raw.b)), 10000);
    const alphaRaw = typeof raw.a === 'number' && Number.isFinite(raw.a) ? Math.max(0, Math.min(1, raw.a)) : 1;
    const alpha = roundTo(alphaRaw, 100);
    return {
      colorSpace: 'srgb',
      components: [r, g, b],
      ...(alpha < 1 ? { alpha } : {}),
    };
  }
  if (dtcgType === 'dimension') {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
    return { value: roundTo(raw, 10000), unit: 'px' };
  }
  if (dtcgType === 'fontWeight') {
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 1 || raw > 1000) return undefined;
    return roundTo(raw, 100);
  }
  if (dtcgType === 'number') {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
    return roundTo(raw, 10000);
  }
  if (dtcgType === 'fontFamily') {
    return typeof raw === 'string' && raw.trim() ? raw : undefined;
  }
  return undefined;
}

interface PlannedVariable {
  variable: RawFigmaVariable;
  collection: RawFigmaCollection;
  segments: string[];
  path: string;
  dtcgType: 'color' | 'dimension' | 'fontWeight' | 'number' | 'fontFamily';
  description: string;
}

export function importNativeVariables(
  projectName: string,
  collections: readonly RawFigmaCollection[],
  variables: readonly RawFigmaVariable[],
): ImportedNativeResult {
  const collectionById = new Map(collections.map(c => [c.id, c]));
  const supported = variables.filter(
    v => collectionById.has(v.variableCollectionId) && baseDtcgType(v) !== undefined,
  );
  let skippedCount = variables.length - supported.length;
  if (!supported.length) {
    throw new Error('No supported local variables (color, float, or font-family string) were found in this file.');
  }

  // Group into planned entries preserving collection order.
  const activeCollections = collections.filter(c => supported.some(v => v.variableCollectionId === c.id));
  const usedCollectionSlugs = new Set<string>();
  const collectionSlug = new Map<string, string>();
  for (const col of activeCollections) {
    collectionSlug.set(col.id, uniqueSlug(slugify(col.name, 'tokens'), usedCollectionSlugs));
  }

  // First assign sanitized segments per variable, disambiguating collisions across collections or duplicates.
  const claimedPaths = new Set<string>();
  const planned: PlannedVariable[] = [];
  const plannedById = new Map<string, PlannedVariable>();

  for (const col of activeCollections) {
    const colVars = supported.filter(v => v.variableCollectionId === col.id);
    const colPrefix = collectionSlug.get(col.id) ?? 'tokens';
    for (const variable of colVars) {
      const initialType = baseDtcgType(variable);
      if (!initialType) continue;
      let segments = splitName(variable.name);
      let candidate = segments.join('.');
      if (claimedPaths.has(candidate) && activeCollections.length > 1) {
        segments = [colPrefix, ...segments];
        candidate = segments.join('.');
      }
      if (claimedPaths.has(candidate)) {
        const last = segments.at(-1) ?? 'token';
        let n = 2;
        while (claimedPaths.has([...segments.slice(0, -1), `${last}-${n}`].join('.'))) {
          n++;
        }
        segments = [...segments.slice(0, -1), `${last}-${n}`];
        candidate = segments.join('.');
      }
      claimedPaths.add(candidate);
      const entry: PlannedVariable = {
        variable,
        collection: col,
        segments,
        path: candidate,
        dtcgType: initialType,
        description: cleanDescription(variable.description),
      };
      planned.push(entry);
      plannedById.set(variable.id, entry);
    }
  }

  // Handle group vs token prefix collisions by shifting prefix tokens to $root.
  const allSegmentLists = planned.map(item => item.segments);
  for (const entry of planned) {
    const isPrefixOfAnother = allSegmentLists.some(
      other =>
        other.length > entry.segments.length &&
        entry.segments.every((seg, idx) => other[idx] === seg),
    );
    if (isPrefixOfAnother) {
      entry.segments = [...entry.segments, '$root'];
      entry.path = entry.segments.join('.');
    }
  }

  // Align alias DTCG types across FLOAT (dimension vs number) and STRING (fontFamily vs string)
  // so aliases never point from e.g. `number` to `dimension`.
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (const entry of planned) {
      const mode = entry.collection.defaultModeId || entry.collection.modes[0]?.modeId;
      if (!mode) continue;
      const raw = entry.variable.valuesByMode[mode];
      if (!isAliasValue(raw)) continue;
      const target = plannedById.get(raw.id);
      if (target && target.dtcgType !== entry.dtcgType) {
        if (
          (entry.variable.resolvedType === 'FLOAT' &&
            (target.dtcgType === 'dimension' || target.dtcgType === 'fontWeight' || target.dtcgType === 'number')) ||
          (entry.variable.resolvedType === 'STRING' && target.dtcgType === 'fontFamily')
        ) {
          entry.dtcgType = target.dtcgType;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }

  const variableByGroup: Record<string, string> = {};
  const files: SourceFile[] = [];
  const multiModeCollections = activeCollections.filter(c => c.modes.length > 1);
  const usesResolver = multiModeCollections.length > 0;
  let importedCount = 0;

  function buildTreeForCollectionMode(col: RawFigmaCollection, modeId: string): { tree: JsonObject; count: number } {
    const tree: JsonObject = {};
    let count = 0;
    for (const entry of planned) {
      if (entry.collection.id !== col.id) continue;
      const raw = entry.variable.valuesByMode[modeId];
      let value: JsonValue | undefined;
      if (isAliasValue(raw)) {
        const target = plannedById.get(raw.id);
        if (target && target.path !== entry.path) {
          value = `{${target.path}}`;
        }
      } else {
        value = convertNativeLiteral(entry.dtcgType, raw);
      }
      if (value === undefined) {
        skippedCount++;
        continue;
      }
      const tokenNode: JsonObject = {
        $type: entry.dtcgType,
        $value: value,
        ...(entry.description ? { $description: entry.description } : {}),
      };
      insertPath(tree, entry.segments, tokenNode);
      count++;
    }
    return { tree, count };
  }

  if (!usesResolver) {
    // All active collections have 1 mode: keep clean `.tokens.json` files without a resolver
    // so direct tokens stay directly editable in the plugin.
    const sortedCollections = activeCollections.toSorted(
      (a, b) =>
        planned.filter(item => item.collection.id === b.id).length -
        planned.filter(item => item.collection.id === a.id).length,
    );
    const primaryCol = sortedCollections[0];
    for (const col of activeCollections) {
      const modeId = col.defaultModeId || col.modes[0]?.modeId;
      if (!modeId) continue;
      const { tree, count } = buildTreeForCollectionMode(col, modeId);
      if (count === 0) continue;
      importedCount += count;
      const slug = collectionSlug.get(col.id) ?? 'tokens';
      const filePath = activeCollections.length === 1 ? `${slug}.tokens.json` : `tokens/${slug}.tokens.json`;
      files.push({ path: filePath, text: `${JSON.stringify(tree, null, 2)}\n` });
    }
    if (primaryCol) {
      for (const entry of planned) {
        if (entry.collection.id !== primaryCol.id) continue;
        variableByGroup[JSON.stringify([primaryCol.id, entry.path])] = entry.variable.id;
        variableByGroup[JSON.stringify([primaryCol.name, entry.path])] = entry.variable.id;
      }
    }
    if (!files.length) {
      throw new Error('No supported variable values could be imported from this file.');
    }
    const cleanName = projectName.trim() || primaryCol?.name || 'Figma tokens';
    return {
      name: cleanName,
      files,
      ...(primaryCol ? { primaryCollectionId: primaryCol.id } : {}),
      importedCount,
      skippedCount,
      variableByGroup,
    };
  }

  // Multi-mode resolver layout:
  // Single-mode collections go into `sets`, multi-mode collections become `modifiers`.
  const resolverPath = 'tokens.resolver.json';
  const sets: Record<string, { sources: { $ref: string }[] }> = {};
  const modifiers: Record<string, { default: string; contexts: Record<string, { $ref: string }[]> }> = {};
  const resolutionOrder: { $ref: string }[] = [];
  const defaultModifierInputs: Record<string, string> = {};
  const modifierNamesByColId = new Map<string, string>();
  const modeSlugsByColMode = new Map<string, Map<string, string>>();
  const seenTokens = new Set<string>();

  for (const col of activeCollections) {
    const colSlug = collectionSlug.get(col.id) ?? 'tokens';
    if (col.modes.length <= 1) {
      const modeId = col.defaultModeId || col.modes[0]?.modeId;
      if (!modeId) continue;
      const { tree, count } = buildTreeForCollectionMode(col, modeId);
      if (count === 0) continue;
      for (const entry of planned) {
        if (entry.collection.id === col.id) seenTokens.add(entry.variable.id);
      }
      const filePath = `tokens/${colSlug}.tokens.json`;
      files.push({ path: filePath, text: `${JSON.stringify(tree, null, 2)}\n` });
      sets[colSlug] = { sources: [{ $ref: filePath }] };
      resolutionOrder.push({ $ref: `#/sets/${colSlug}` });
    } else {
      const usedModeSlugs = new Set<string>();
      const colModes = new Map<string, string>();
      const contexts: Record<string, { $ref: string }[]> = {};
      for (const mode of col.modes) {
        const modeSlug = uniqueSlug(slugify(mode.name, 'mode'), usedModeSlugs);
        colModes.set(mode.modeId, modeSlug);
        const { tree } = buildTreeForCollectionMode(col, mode.modeId);
        const filePath = `tokens/${colSlug}.${modeSlug}.tokens.json`;
        files.push({ path: filePath, text: `${JSON.stringify(tree, null, 2)}\n` });
        contexts[modeSlug] = [{ $ref: filePath }];
      }
      modeSlugsByColMode.set(col.id, colModes);
      const defaultSlug = colModes.get(col.defaultModeId) ?? colModes.get(col.modes[0]?.modeId ?? '') ?? 'default';
      modifierNamesByColId.set(col.id, colSlug);
      defaultModifierInputs[colSlug] = defaultSlug;
      modifiers[colSlug] = { default: defaultSlug, contexts };
      resolutionOrder.push({ $ref: `#/modifiers/${colSlug}` });
      for (const entry of planned) {
        if (entry.collection.id === col.id) seenTokens.add(entry.variable.id);
      }
    }
  }

  importedCount = seenTokens.size;
  if (!files.length || importedCount === 0) {
    throw new Error('No supported variable values could be imported from this file.');
  }

  const cleanName = projectName.trim() || activeCollections[0]?.name || 'Figma tokens';
  const resolverDoc: JsonObject = {
    $schema: resolverSchema,
    name: cleanName,
    version: resolverVersion,
    ...(Object.keys(sets).length ? { sets } : {}),
    ...(Object.keys(modifiers).length ? { modifiers } : {}),
    resolutionOrder,
  };
  files.unshift({ path: resolverPath, text: `${JSON.stringify(resolverDoc, null, 2)}\n` });

  // Map the primary multi-mode collection (the multi-mode collection with the most variables)
  // across its modes so resolved contexts map cleanly back to the native Figma variables.
  const primaryMultiCol = multiModeCollections.toSorted(
    (a, b) =>
      planned.filter(item => item.collection.id === b.id).length -
      planned.filter(item => item.collection.id === a.id).length,
  )[0];
  const mappings: NativeMapping[] = [];
  if (primaryMultiCol) {
    const modName = modifierNamesByColId.get(primaryMultiCol.id);
    const colModes = modeSlugsByColMode.get(primaryMultiCol.id);
    primaryMultiCol.modes.forEach((mode, idx) => {
      const modeSlug = colModes?.get(mode.modeId);
      const inputs: Record<string, string> = {
        ...defaultModifierInputs,
        ...(modName && modeSlug ? { [modName]: modeSlug } : {}),
      };
      const mappingId = `m_${idx}_${slugify(mode.name, String(idx))}`;
      mappings.push({
        id: mappingId,
        collection: { id: primaryMultiCol.id, name: primaryMultiCol.name },
        mode: { id: mode.modeId, name: mode.name },
        resolver: resolverPath,
        inputs,
      });
    });
    for (const entry of planned) {
      const key = nativeGroup({
        mapping: mappings[0]?.id ?? 'source',
        token: entry.path,
        collection: { id: primaryMultiCol.id, name: primaryMultiCol.name },
        mode: {
          id: primaryMultiCol.defaultModeId,
          name: primaryMultiCol.modes.find(m => m.modeId === primaryMultiCol.defaultModeId)?.name ?? 'Mode 1',
        },
      });
      if (entry.collection.id === primaryMultiCol.id) {
        variableByGroup[key] = entry.variable.id;
      }
    }
  }

  return {
    name: cleanName,
    files,
    ...(mappings.length ? { nativeOptions: { mappings } } : {}),
    ...(primaryMultiCol ? { primaryCollectionId: primaryMultiCol.id } : {}),
    importedCount,
    skippedCount,
    variableByGroup,
  };
}
