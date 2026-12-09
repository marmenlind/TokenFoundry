import type { FigmaBundle, StyleRow, VariableRow } from '../integrations/figma/contract.ts';
import { isFigmaColor } from '../integrations/figma/contract.ts';
import { isRecord, isUnknownArray, parseJson } from '../lib/json.ts';
import type { ApplyTargetProperty, CanvasScope } from './ui-types.ts';
import { findStylePath } from './styles-sync.ts';

export interface InspectedBinding {
  kind: 'variable' | 'style';
  field: string;
  path: string;
  id: string;
  remote: boolean;
  styleType?: 'TEXT' | 'EFFECT' | 'PAINT';
  variableType?: 'COLOR' | 'FLOAT' | 'STRING' | 'BOOLEAN' | 'TIMING' | 'EASING';
  broken?: boolean;
}

export interface InspectedNode {
  id: string;
  name: string;
  type: string;
  canFill?: boolean;
  canStroke?: boolean;
  canText?: boolean;
  canAutoLayout?: boolean;
  canCornerRadius?: boolean;
  canEffects?: boolean;
  tokens: InspectedBinding[];
}

export interface CanvasActionSummary {
  ok: boolean;
  updatedNodes: number;
  updatedBindings: number;
  skipped: number;
  matchedIds?: string[];
  message: string;
}

const CHUNK_SIZE = 40;
const yieldCanvasSlice = () =>
  new Promise<void>(resolve => {
    setTimeout(resolve, 0);
  });

function nodeFills(node: SceneNode): readonly Paint[] {
  return 'fills' in node && node.fills !== figma.mixed ? node.fills : [];
}

function nodeStrokes(node: SceneNode): readonly Paint[] {
  return 'strokes' in node ? node.strokes : [];
}

function paintColorAlias(paint: Paint): VariableAlias | undefined {
  return paint.type === 'SOLID' ? paint.boundVariables?.color : undefined;
}

function nodeEffects(node: SceneNode): readonly Effect[] {
  return 'effects' in node ? node.effects : [];
}

const slashName = (path: string) => path.replaceAll('.', '/');
const dotName = (name: string) => name.replaceAll('/', '.');

function normalizeTokenName(value: string): string {
  return dotName(value).trim();
}

function isVariableAliasValue(value: unknown): value is VariableAlias {
  return isRecord(value) && value['type'] === 'VARIABLE_ALIAS' && typeof value['id'] === 'string';
}

function nodeCapabilities(node: SceneNode) {
  const canFill = 'fills' in node;
  const canStroke = 'strokes' in node && 'strokeWeight' in node;
  const canText = node.type === 'TEXT';
  const canAutoLayout = 'layoutMode' in node && node.layoutMode !== 'NONE';
  const canCornerRadius = 'topLeftRadius' in node || 'cornerRadius' in node;
  const canEffects = 'effects' in node;
  return { canFill, canStroke, canText, canAutoLayout, canCornerRadius, canEffects };
}

async function resolveVariableMeta(
  id: string,
  owner: string,
  cache: Map<string, Variable | null>,
): Promise<Variable | null> {
  if (cache.has(id)) return cache.get(id) ?? null;
  const variable = await figma.variables.getVariableByIdAsync(id).catch(() => null);
  cache.set(id, variable);
  return variable && owner ? variable : variable;
}

async function resolveStyleMeta(id: string, cache: Map<string, BaseStyle | null>): Promise<BaseStyle | null> {
  if (cache.has(id)) return cache.get(id) ?? null;
  const style = await figma.getStyleByIdAsync(id).catch(() => null);
  cache.set(id, style);
  return style;
}

function bindingFromVariable(
  field: string,
  id: string,
  variable: Variable | null,
  owner: string,
): InspectedBinding {
  if (!variable) {
    return {
      kind: 'variable',
      field,
      path: 'Unavailable variable',
      id,
      remote: false,
      broken: true,
    };
  }
  const ownedPath = variable.getPluginData(owner);
  return {
    kind: 'variable',
    field,
    path: ownedPath || variable.name || 'Unavailable variable',
    id,
    remote: variable.remote,
    variableType: variable.resolvedType,
  };
}

function bindingFromStyle(
  field: string,
  id: string,
  style: BaseStyle | null,
  styleType: 'TEXT' | 'EFFECT' | 'PAINT',
): InspectedBinding {
  if (!style) {
    return {
      kind: 'style',
      field,
      path: 'Unavailable style',
      id,
      remote: false,
      styleType,
      broken: true,
    };
  }
  return {
    kind: 'style',
    field,
    path: findStylePath(style) || style.name || 'Unavailable style',
    id,
    remote: style.remote,
    styleType,
  };
}

export async function inspectNodeSelection(selection: readonly SceneNode[], owner: string): Promise<InspectedNode[]> {
  const varCache = new Map<string, Variable | null>();
  const styleCache = new Map<string, BaseStyle | null>();

  return Promise.all(
    selection.map(async node => {
      const varRefs: Array<{ field: string; id: string }> = [];
      const seenKeys = new Set<string>();
      const pushVarRef = (field: string, value: unknown) => {
        if (!isVariableAliasValue(value)) return;
        const dedupe = `${field}:${value.id}`;
        if (seenKeys.has(dedupe)) return;
        seenKeys.add(dedupe);
        varRefs.push({ field, id: value.id });
      };

      if ('boundVariables' in node && node.boundVariables) {
        for (const [field, raw] of Object.entries(node.boundVariables)) {
          const items = Array.isArray(raw) ? raw : [raw];
          for (const item of items) pushVarRef(field, item);
        }
      }

      for (const paint of nodeFills(node)) {
        const alias = paintColorAlias(paint);
        if (alias) pushVarRef('fills', alias);
      }

      for (const paint of nodeStrokes(node)) {
        const alias = paintColorAlias(paint);
        if (alias) pushVarRef('strokes', alias);
      }

      for (const effect of nodeEffects(node)) {
        if ('boundVariables' in effect && effect.boundVariables) {
          for (const value of Object.values(effect.boundVariables)) pushVarRef('effects', value);
        }
      }

      const styleRefs: Array<{ field: string; id: string; styleType: 'TEXT' | 'EFFECT' | 'PAINT' }> = [];
      if ('textStyleId' in node) {
        if (typeof node.textStyleId === 'string' && node.textStyleId) {
          styleRefs.push({ field: 'textStyle', id: node.textStyleId, styleType: 'TEXT' });
        } else if (node.type === 'TEXT' && node.textStyleId === figma.mixed) {
          const segments = node.getStyledTextSegments(['textStyleId']);
          const seenStyles = new Set<string>();
          for (const segment of segments) {
            if (typeof segment.textStyleId === 'string' && segment.textStyleId && !seenStyles.has(segment.textStyleId)) {
              seenStyles.add(segment.textStyleId);
              styleRefs.push({ field: 'textStyle', id: segment.textStyleId, styleType: 'TEXT' });
            }
          }
        }
      }
      if ('effectStyleId' in node && typeof node.effectStyleId === 'string' && node.effectStyleId) {
        styleRefs.push({ field: 'effectStyle', id: node.effectStyleId, styleType: 'EFFECT' });
      }
      if ('fillStyleId' in node && typeof node.fillStyleId === 'string' && node.fillStyleId) {
        styleRefs.push({ field: 'fillStyle', id: node.fillStyleId, styleType: 'PAINT' });
      }
      if ('strokeStyleId' in node && typeof node.strokeStyleId === 'string' && node.strokeStyleId) {
        styleRefs.push({ field: 'strokeStyle', id: node.strokeStyleId, styleType: 'PAINT' });
      }

      const [varBindings, styleBindings] = await Promise.all([
        Promise.all(
          varRefs.map(async ref => {
            const variable = await resolveVariableMeta(ref.id, owner, varCache);
            return bindingFromVariable(ref.field, ref.id, variable, owner);
          }),
        ),
        Promise.all(
          styleRefs.map(async ref => {
            const style = await resolveStyleMeta(ref.id, styleCache);
            return bindingFromStyle(ref.field, ref.id, style, ref.styleType);
          }),
        ),
      ]);

      return {
        id: node.id,
        name: node.name,
        type: node.type,
        ...nodeCapabilities(node),
        tokens: [...styleBindings, ...varBindings],
      };
    }),
  );
}

export function collectNodesByScope(scope: CanvasScope): SceneNode[] {
  const page = figma.currentPage;
  if (!page) return [];
  if (scope === 'page') return [...page.findAll()];
  const selection = [...(page.selection ?? [])];
  if (scope === 'selection') return selection;
  const collected: SceneNode[] = [];
  const seen = new Set<string>();
  const addNode = (node: SceneNode) => {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    collected.push(node);
    if ('findAll' in node && typeof node.findAll === 'function') {
      for (const child of node.findAll()) {
        if (!seen.has(child.id)) {
          seen.add(child.id);
          collected.push(child);
        }
      }
    }
  };
  for (const node of selection) addNode(node);
  return collected;
}

function matchesNativeCells(variable: Variable, targetPath: string): boolean {
  const raw = variable.getPluginData('foundry-native-cells');
  if (!raw) return false;
  try {
    const parsed = parseJson(raw);
    if (!isRecord(parsed)) return false;
    const normalized = normalizeTokenName(targetPath);
    return Object.values(parsed).some(val => {
      if (typeof val !== 'string') return false;
      const cellLogical = val.includes(':') ? val.slice(val.indexOf(':') + 1) : val;
      return val === targetPath || cellLogical === targetPath || normalizeTokenName(cellLogical) === normalized;
    });
  } catch {
    return false;
  }
}

function matchesOwnedTokenPath(variable: Variable, targetPath: string, owner: string): boolean {
  const owned = variable.getPluginData(owner);
  if (owned === targetPath) return true;
  if (matchesNativeCells(variable, targetPath)) return true;
  return false;
}

function matchesTokenPath(variable: Variable, targetPath: string, owner: string): boolean {
  if (matchesOwnedTokenPath(variable, targetPath, owner)) return true;
  const owned = variable.getPluginData(owner);
  if (owned) return false;
  return normalizeTokenName(variable.name) === normalizeTokenName(targetPath);
}

let cachedLibraryVars: Array<{ key: string; name: string }> | undefined;

function candidateNativePaths(bundle: FigmaBundle | undefined, path: string): string[] {
  const candidates = new Set<string>([path, slashName(path)]);
  if (bundle) {
    for (const row of bundle.variables) {
      if (row.path === path || row.target?.token === path) {
        candidates.add(row.path);
        candidates.add(row.name);
        candidates.add(slashName(row.path));
        if (row.target?.token) candidates.add(row.target.token);
      }
    }
  }
  return [...candidates];
}

export async function resolveTargetVariable(
  bundle: FigmaBundle | undefined,
  path: string,
  owner: string,
  isConcept: boolean,
): Promise<{ variable?: Variable; error?: string }> {
  const candidates = candidateNativePaths(bundle, path);
  const localVars = await figma.variables.getLocalVariablesAsync();
  for (const candidate of candidates) {
    const ownedMatch = localVars.find(item => matchesOwnedTokenPath(item, candidate, owner));
    if (ownedMatch) return { variable: ownedMatch };
  }
  for (const candidate of candidates) {
    const nameMatch = localVars.find(item => !item.getPluginData(owner) && normalizeTokenName(item.name) === normalizeTokenName(candidate));
    if (nameMatch) return { variable: nameMatch };
  }

  if (typeof figma.teamLibrary?.getAvailableLibraryVariableCollectionsAsync === 'function') {
    const normalizedCandidates = new Set(candidates.map(item => normalizeTokenName(item)));
    if (!cachedLibraryVars) {
      const collections = await figma.teamLibrary.getAvailableLibraryVariableCollectionsAsync().catch(() => []);
      const perCollection = await Promise.all(
        collections.map(col => figma.teamLibrary.getVariablesInLibraryCollectionAsync(col.key).catch(() => [])),
      );
      cachedLibraryVars = perCollection.flat().map(item => ({ key: item.key, name: item.name }));
    }
    let remoteMatch = cachedLibraryVars.find(item => normalizedCandidates.has(normalizeTokenName(item.name)));
    if (!remoteMatch) {
      const collections = await figma.teamLibrary.getAvailableLibraryVariableCollectionsAsync().catch(() => []);
      const perCollection = await Promise.all(
        collections.map(col => figma.teamLibrary.getVariablesInLibraryCollectionAsync(col.key).catch(() => [])),
      );
      cachedLibraryVars = perCollection.flat().map(item => ({ key: item.key, name: item.name }));
      remoteMatch = cachedLibraryVars.find(item => normalizedCandidates.has(normalizeTokenName(item.name)));
    }
    if (remoteMatch) {
      const imported = await figma.variables.importVariableByKeyAsync(remoteMatch.key).catch(() => undefined);
      if (imported) return { variable: imported };
    }
  }

  return {
    error: isConcept
      ? `Variable "${path}" is unavailable in this Concept file. Publish the library file first and enable it in Libraries.`
      : `Variable "${path}" has not been pulled into Figma yet. Pull changes before applying.`,
  };
}

function styleCandidateNames(bundle: FigmaBundle | undefined, path: string): string[] {
  const names = new Set<string>([path, slashName(path)]);
  if (bundle?.styles) {
    for (const row of bundle.styles) {
      if (row.path === path) {
        names.add(row.path);
        names.add(row.name);
        names.add(slashName(row.path));
      }
    }
  }
  return [...names];
}

export async function resolveTargetStyle(
  bundle: FigmaBundle | undefined,
  path: string,
  styleType: 'TEXT' | 'EFFECT' | 'PAINT',
  isConcept: boolean,
): Promise<{ style?: BaseStyle; error?: string }> {
  const candidates = styleCandidateNames(bundle, path);
  const styles: BaseStyle[] =
    styleType === 'TEXT'
      ? await figma.getLocalTextStylesAsync()
      : styleType === 'EFFECT'
        ? await figma.getLocalEffectStylesAsync()
        : await figma.getLocalPaintStylesAsync();

  const match = styles.find(style => {
    const tagged = findStylePath(style);
    if (tagged && candidates.includes(tagged)) return true;
    return candidates.some(name => normalizeTokenName(style.name) === normalizeTokenName(name));
  });

  if (match) return { style: match };

  // Also check if another layer on the current page already uses a remote style with this name.
  if (isConcept && figma.currentPage) {
    const ids = new Set<string>();
    for (const node of figma.currentPage.findAll()) {
      if (styleType === 'TEXT' && 'textStyleId' in node && typeof node.textStyleId === 'string' && node.textStyleId) {
        ids.add(node.textStyleId);
      } else if (styleType === 'EFFECT' && 'effectStyleId' in node && typeof node.effectStyleId === 'string' && node.effectStyleId) {
        ids.add(node.effectStyleId);
      } else if (styleType === 'PAINT') {
        if ('fillStyleId' in node && typeof node.fillStyleId === 'string' && node.fillStyleId) ids.add(node.fillStyleId);
        if ('strokeStyleId' in node && typeof node.strokeStyleId === 'string' && node.strokeStyleId) ids.add(node.strokeStyleId);
      }
    }
    const pageStyles = await Promise.all([...ids].map(id => figma.getStyleByIdAsync(id).catch(() => null)));
    const pageMatch = pageStyles.find(
      (style): style is BaseStyle =>
        Boolean(style) &&
        style?.type === styleType &&
        candidates.some(name => normalizeTokenName(style.name) === normalizeTokenName(name)),
    );
    if (pageMatch) return { style: pageMatch };
  }

  return {
    error: isConcept
      ? `Style "${path}" is not available locally in this Concept file. Sync styles in the Library file and apply or publish it first.`
      : `Style "${path}" has not been synced into Figma yet. Pull changes first.`,
  };
}

function bindingMatchesTarget(
  aliasId: string,
  varById: Map<string, Variable | null>,
  targetPath: string,
  targetId: string | undefined,
  owner: string,
): boolean {
  if (targetId && aliasId === targetId) return true;
  const variable = varById.get(aliasId);
  if (!variable) return false;
  return matchesTokenPath(variable, targetPath, owner);
}

function isSimpleNodeField(field: string): field is VariableBindableNodeField | VariableBindableTextField {
  return field !== 'fills' && field !== 'strokes' && field !== 'effects';
}

async function resolveVariableAliasValue(rawValue: unknown, hops = 0): Promise<unknown> {
  if (!isVariableAliasValue(rawValue) || hops >= 6) return rawValue;
  const target = await figma.variables.getVariableByIdAsync(rawValue.id).catch(() => null);
  if (!target) return rawValue;
  return resolveVariableAliasValue(Object.values(target.valuesByMode)[0], hops + 1);
}

async function preloadTargetVariableFont(node: TextNode, field: string, variable: Variable | null): Promise<void> {
  if (!variable || typeof figma.loadFontAsync !== 'function' || (field !== 'fontFamily' && field !== 'fontWeight')) return;
  const value = await resolveVariableAliasValue(Object.values(variable.valuesByMode)[0]);
  const currentFont = node.fontName !== figma.mixed ? node.fontName : { family: 'Inter', style: 'Regular' };
  if (field === 'fontFamily' && typeof value === 'string' && value.trim()) {
    await figma.loadFontAsync({ family: value.trim(), style: currentFont.style }).catch(() => undefined);
  } else if (field === 'fontWeight' && typeof value === 'number') {
    const styleByWeight: Record<number, string> = { 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'SemiBold', 700: 'Bold' };
    const style = styleByWeight[Math.round(value / 100) * 100] ?? 'Regular';
    await figma.loadFontAsync({ family: currentFont.family, style }).catch(() => undefined);
  }
}

async function preloadTextNodeFonts(node: TextNode): Promise<void> {
  if (typeof figma.loadFontAsync !== 'function') return;
  const len = node.characters.length;
  if (len === 0) {
    if (node.fontName !== figma.mixed) {
      await figma.loadFontAsync(node.fontName).catch(() => undefined);
    }
    return;
  }
  const names = node.getRangeAllFontNames(0, len);
  const seen = new Set<string>();
  const unique: FontName[] = [];
  for (const font of names) {
    const key = `${font.family}::${font.style}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(font);
    }
  }
  await Promise.all(unique.map(font => figma.loadFontAsync(font).catch(() => undefined)));
}

async function processInChunks<T>(items: readonly T[], run: (item: T) => Promise<void>, index = 0): Promise<void> {
  if (index >= items.length) return;
  const slice = items.slice(index, index + CHUNK_SIZE);
  await Promise.all(slice.map(run));
  if (index + CHUNK_SIZE < items.length) {
    await yieldCanvasSlice();
    return processInChunks(items, run, index + CHUNK_SIZE);
  }
}

function buildVarLookupMap(nodes: readonly SceneNode[]): Promise<Map<string, Variable | null>> {
  const ids = new Set<string>();
  const collectAlias = (value: unknown) => {
    if (isVariableAliasValue(value)) ids.add(value.id);
  };
  for (const node of nodes) {
    if ('boundVariables' in node && node.boundVariables) {
      for (const raw of Object.values(node.boundVariables)) {
        const list = Array.isArray(raw) ? raw : [raw];
        for (const item of list) collectAlias(item);
      }
    }
    for (const paint of nodeFills(node)) collectAlias(paintColorAlias(paint));
    for (const paint of nodeStrokes(node)) collectAlias(paintColorAlias(paint));
    for (const effect of nodeEffects(node)) {
      if ('boundVariables' in effect && effect.boundVariables) {
        for (const val of Object.values(effect.boundVariables)) collectAlias(val);
      }
    }
  }
  return Promise.all(
    [...ids].map(async id => [id, await figma.variables.getVariableByIdAsync(id).catch(() => null)] as const),
  ).then(entries => new Map(entries));
}

async function updateNodeVariableBindings(
  node: SceneNode,
  fromPath: string,
  fromId: string | undefined,
  replacement: Variable | null,
  fieldFilter: string | undefined,
  varById: Map<string, Variable | null>,
  owner: string,
): Promise<number> {
  let changed = 0;

  if ('boundVariables' in node && node.boundVariables && 'setBoundVariable' in node) {
    const entries = Object.entries(node.boundVariables);
    const matchingFields: Array<VariableBindableNodeField | VariableBindableTextField> = [];
    for (const [field, raw] of entries) {
      if (fieldFilter && field !== fieldFilter) continue;
      if (!isSimpleNodeField(field)) continue;
      const items = Array.isArray(raw) ? raw : [raw];
      if (items.some(item => isVariableAliasValue(item) && bindingMatchesTarget(item.id, varById, fromPath, fromId, owner))) {
        matchingFields.push(field);
      }
    }
    if (matchingFields.length > 0 && node.type === 'TEXT') {
      await preloadTextNodeFonts(node);
      await Promise.all(matchingFields.map(field => preloadTargetVariableFont(node, field, replacement)));
    }
    for (const field of matchingFields) {
      try {
        node.setBoundVariable(field, replacement);
        changed += 1;
      } catch {
        // Incompatible field/node combination: leave untouched.
      }
    }
  }

  if ((!fieldFilter || fieldFilter === 'fills') && 'fills' in node && node.fills !== figma.mixed) {
    let paintChanged = false;
    const nextFills = nodeFills(node).map(paint => {
      if (
        paint.type === 'SOLID' &&
        paint.boundVariables?.color &&
        bindingMatchesTarget(paint.boundVariables.color.id, varById, fromPath, fromId, owner)
      ) {
        paintChanged = true;
        changed += 1;
        return figma.variables.setBoundVariableForPaint(paint, 'color', replacement);
      }
      return paint;
    });
    if (paintChanged) node.fills = nextFills;
  }

  if ((!fieldFilter || fieldFilter === 'strokes') && 'strokes' in node) {
    let strokeChanged = false;
    const nextStrokes = nodeStrokes(node).map(paint => {
      if (
        paint.type === 'SOLID' &&
        paint.boundVariables?.color &&
        bindingMatchesTarget(paint.boundVariables.color.id, varById, fromPath, fromId, owner)
      ) {
        strokeChanged = true;
        changed += 1;
        return figma.variables.setBoundVariableForPaint(paint, 'color', replacement);
      }
      return paint;
    });
    if (strokeChanged) node.strokes = nextStrokes;
  }

  if ((!fieldFilter || fieldFilter === 'effects') && 'effects' in node) {
    let effectChanged = false;
    const effectFields = ['color', 'radius', 'spread', 'offsetX', 'offsetY'] as const;
    const nextEffects = nodeEffects(node).map((effect): Effect => {
      if (effect.type !== 'DROP_SHADOW' && effect.type !== 'INNER_SHADOW') return effect;
      if (!effect.boundVariables) return effect;
      let updated: Effect = effect;
      for (const effectField of effectFields) {
        const alias = effect.boundVariables[effectField];
        if (alias && bindingMatchesTarget(alias.id, varById, fromPath, fromId, owner)) {
          effectChanged = true;
          changed += 1;
          updated = figma.variables.setBoundVariableForEffect(updated, effectField, replacement);
        }
      }
      return updated;
    });
    if (effectChanged) node.effects = nextEffects;
  }

  return changed;
}

async function styleMatchesTarget(
  styleId: string,
  targetPath: string,
  targetId: string | undefined,
  cache: Map<string, BaseStyle | null>,
): Promise<boolean> {
  if (!styleId) return false;
  if (targetId && styleId === targetId) return true;
  const style = await resolveStyleMeta(styleId, cache);
  if (!style) return false;
  const tagged = findStylePath(style);
  return tagged === targetPath || normalizeTokenName(style.name) === normalizeTokenName(targetPath);
}

async function updateNodeStyleBindings(
  node: SceneNode,
  fromPath: string,
  fromId: string | undefined,
  nextStyleId: string,
  fieldFilter: string | undefined,
  styleCache: Map<string, BaseStyle | null>,
): Promise<number> {
  let changed = 0;

  if ((!fieldFilter || fieldFilter === 'textStyle') && 'textStyleId' in node && 'setTextStyleIdAsync' in node) {
    if (typeof node.textStyleId === 'string' && (await styleMatchesTarget(node.textStyleId, fromPath, fromId, styleCache))) {
      if (node.type === 'TEXT') await preloadTextNodeFonts(node);
      await node.setTextStyleIdAsync(nextStyleId);
      changed += 1;
    } else if (node.type === 'TEXT' && node.textStyleId === figma.mixed && 'setRangeTextStyleIdAsync' in node) {
      const segments = node.getStyledTextSegments(['textStyleId']);
      const matchedSegs: Array<{ start: number; end: number }> = [];
      for (const seg of segments) {
        if (typeof seg.textStyleId === 'string') matchedSegs.push({ start: seg.start, end: seg.end });
      }
      const hits = await Promise.all(
        segments.map(async seg =>
          typeof seg.textStyleId === 'string' && (await styleMatchesTarget(seg.textStyleId, fromPath, fromId, styleCache))
            ? seg
            : undefined,
        ),
      );
      const filteredHits = hits.filter((item): item is NonNullable<typeof item> => Boolean(item));
      if (filteredHits.length > 0) {
        await preloadTextNodeFonts(node);
        await Promise.all(filteredHits.map(seg => node.setRangeTextStyleIdAsync(seg.start, seg.end, nextStyleId)));
        changed += filteredHits.length;
      }
      void matchedSegs;
    }
  }

  if (
    (!fieldFilter || fieldFilter === 'effectStyle') &&
    'effectStyleId' in node &&
    'setEffectStyleIdAsync' in node &&
    typeof node.effectStyleId === 'string' &&
    (await styleMatchesTarget(node.effectStyleId, fromPath, fromId, styleCache))
  ) {
    await node.setEffectStyleIdAsync(nextStyleId);
    changed += 1;
  }

  if (
    (!fieldFilter || fieldFilter === 'fillStyle') &&
    'fillStyleId' in node &&
    'setFillStyleIdAsync' in node &&
    typeof node.fillStyleId === 'string' &&
    (await styleMatchesTarget(node.fillStyleId, fromPath, fromId, styleCache))
  ) {
    await node.setFillStyleIdAsync(nextStyleId);
    changed += 1;
  }

  if (
    (!fieldFilter || fieldFilter === 'strokeStyle') &&
    'strokeStyleId' in node &&
    'setStrokeStyleIdAsync' in node &&
    typeof node.strokeStyleId === 'string' &&
    (await styleMatchesTarget(node.strokeStyleId, fromPath, fromId, styleCache))
  ) {
    await node.setStrokeStyleIdAsync(nextStyleId);
    changed += 1;
  }

  return changed;
}

export async function swapTokenBindings(params: {
  fromPath: string;
  fromId?: string;
  toPath: string;
  kind: 'variable' | 'style';
  styleType?: 'TEXT' | 'EFFECT' | 'PAINT';
  scope: CanvasScope;
  field?: string;
  bundle?: FigmaBundle;
  owner: string;
  isConcept: boolean;
}): Promise<CanvasActionSummary> {
  const nodes = collectNodesByScope(params.scope);
  if (nodes.length === 0) {
    return { ok: false, updatedNodes: 0, updatedBindings: 0, skipped: 0, message: 'No layers in scope to update.' };
  }

  let updatedNodes = 0;
  let updatedBindings = 0;

  if (params.kind === 'style') {
    const inferredType: 'TEXT' | 'EFFECT' | 'PAINT' =
      params.styleType ??
      (params.field === 'textStyle'
        ? 'TEXT'
        : params.field === 'effectStyle'
          ? 'EFFECT'
          : 'PAINT');
    const resolved = await resolveTargetStyle(params.bundle, params.toPath, inferredType, params.isConcept);
    const targetStyle = resolved.style;
    if (!targetStyle) {
      return { ok: false, updatedNodes: 0, updatedBindings: 0, skipped: nodes.length, message: resolved.error ?? 'Target style unavailable.' };
    }
    const styleCache = new Map<string, BaseStyle | null>();
    await processInChunks(nodes, async node => {
      const count = await updateNodeStyleBindings(
        node,
        params.fromPath,
        params.fromId,
        targetStyle.id,
        params.field,
        styleCache,
      );
      if (count > 0) {
        updatedNodes += 1;
        updatedBindings += count;
      }
    });
  } else {
    const resolved = await resolveTargetVariable(params.bundle, params.toPath, params.owner, params.isConcept);
    const targetVariable = resolved.variable;
    if (!targetVariable) {
      return { ok: false, updatedNodes: 0, updatedBindings: 0, skipped: nodes.length, message: resolved.error ?? 'Target variable unavailable.' };
    }
    const varById = await buildVarLookupMap(nodes);
    await processInChunks(nodes, async node => {
      const count = await updateNodeVariableBindings(
        node,
        params.fromPath,
        params.fromId,
        targetVariable,
        params.field,
        varById,
        params.owner,
      );
      if (count > 0) {
        updatedNodes += 1;
        updatedBindings += count;
      }
    });
  }

  if (updatedNodes > 0 && typeof figma.commitUndo === 'function') {
    figma.commitUndo();
  }

  const label = updatedNodes === 1 ? 'layer' : 'layers';
  return {
    ok: updatedNodes > 0,
    updatedNodes,
    updatedBindings,
    skipped: Math.max(0, nodes.length - updatedNodes),
    message:
      updatedNodes > 0
        ? `Swapped ${params.fromPath} to ${params.toPath} on ${updatedNodes} ${label}.`
        : `No matching bindings for ${params.fromPath} were found in scope.`,
  };
}

export async function detachTokenBinding(params: {
  path: string;
  id?: string;
  kind: 'variable' | 'style';
  field?: string;
  scope: CanvasScope;
  owner: string;
}): Promise<CanvasActionSummary> {
  const nodes = collectNodesByScope(params.scope);
  if (nodes.length === 0) {
    return { ok: false, updatedNodes: 0, updatedBindings: 0, skipped: 0, message: 'No layers selected to detach.' };
  }

  let updatedNodes = 0;
  let updatedBindings = 0;

  if (params.kind === 'style') {
    const styleCache = new Map<string, BaseStyle | null>();
    await processInChunks(nodes, async node => {
      const count = await updateNodeStyleBindings(node, params.path, params.id, '', params.field, styleCache);
      if (count > 0) {
        updatedNodes += 1;
        updatedBindings += count;
      }
    });
  } else {
    const varById = await buildVarLookupMap(nodes);
    await processInChunks(nodes, async node => {
      const count = await updateNodeVariableBindings(
        node,
        params.path,
        params.id,
        null,
        params.field,
        varById,
        params.owner,
      );
      if (count > 0) {
        updatedNodes += 1;
        updatedBindings += count;
      }
    });
  }

  if (updatedNodes > 0 && typeof figma.commitUndo === 'function') {
    figma.commitUndo();
  }

  const label = updatedNodes === 1 ? 'layer' : 'layers';
  return {
    ok: updatedNodes > 0,
    updatedNodes,
    updatedBindings,
    skipped: Math.max(0, nodes.length - updatedNodes),
    message:
      updatedNodes > 0
        ? `Detached ${params.path} from ${updatedNodes} ${label}.`
        : `No matching bindings for ${params.path} were found in scope.`,
  };
}

export async function selectMatchingLayers(params: {
  path: string;
  id?: string;
  kind: 'variable' | 'style';
  scope: 'subtree' | 'page';
  bundle?: FigmaBundle;
  owner: string;
}): Promise<CanvasActionSummary> {
  const nodes = collectNodesByScope(params.scope);
  const matched: SceneNode[] = [];

  if (params.kind === 'style') {
    const styleCache = new Map<string, BaseStyle | null>();
    await processInChunks(nodes, async node => {
      let hitText = false;
      if ('textStyleId' in node) {
        if (typeof node.textStyleId === 'string') {
          hitText = await styleMatchesTarget(node.textStyleId, params.path, params.id, styleCache);
        } else if (node.type === 'TEXT' && node.textStyleId === figma.mixed) {
          const segments = node.getStyledTextSegments(['textStyleId']);
          const segHits = await Promise.all(
            segments.map(seg =>
              typeof seg.textStyleId === 'string'
                ? styleMatchesTarget(seg.textStyleId, params.path, params.id, styleCache)
                : Promise.resolve(false),
            ),
          );
          hitText = segHits.some(Boolean);
        }
      }
      const hitEffect =
        'effectStyleId' in node &&
        typeof node.effectStyleId === 'string' &&
        (await styleMatchesTarget(node.effectStyleId, params.path, params.id, styleCache));
      const hitFill =
        'fillStyleId' in node &&
        typeof node.fillStyleId === 'string' &&
        (await styleMatchesTarget(node.fillStyleId, params.path, params.id, styleCache));
      const hitStroke =
        'strokeStyleId' in node &&
        typeof node.strokeStyleId === 'string' &&
        (await styleMatchesTarget(node.strokeStyleId, params.path, params.id, styleCache));
      if (hitText || hitEffect || hitFill || hitStroke) matched.push(node);
    });
  } else {
    const varById = await buildVarLookupMap(nodes);
    const hasMatch = (alias: unknown) =>
      isVariableAliasValue(alias) && bindingMatchesTarget(alias.id, varById, params.path, params.id, params.owner);
    await processInChunks(nodes, async node => {
      let found = false;
      if ('boundVariables' in node && node.boundVariables) {
        for (const raw of Object.values(node.boundVariables)) {
          const items = Array.isArray(raw) ? raw : [raw];
          if (items.some(hasMatch)) {
            found = true;
            break;
          }
        }
      }
      if (!found) found = nodeFills(node).some(paint => hasMatch(paintColorAlias(paint)));
      if (!found) found = nodeStrokes(node).some(paint => hasMatch(paintColorAlias(paint)));
      if (!found) {
        found = nodeEffects(node).some(
          effect => 'boundVariables' in effect && effect.boundVariables && Object.values(effect.boundVariables).some(hasMatch),
        );
      }
      if (found) matched.push(node);
    });
  }

  if (matched.length > 0 && figma.currentPage) {
    figma.currentPage.selection = matched;
    if (typeof figma.viewport?.scrollAndZoomIntoView === 'function') {
      figma.viewport.scrollAndZoomIntoView(matched);
    }
  }

  const label = matched.length === 1 ? 'layer' : 'layers';
  return {
    ok: matched.length > 0,
    updatedNodes: matched.length,
    updatedBindings: matched.length,
    skipped: 0,
    matchedIds: matched.map(node => node.id),
    message:
      matched.length > 0
        ? `Selected ${matched.length} ${label} using ${params.path}.`
        : `No layers on this page use ${params.path}.`,
  };
}

function solidPaintWithVariable(variable: Variable): SolidPaint {
  const base: SolidPaint = { type: 'SOLID', color: { r: 0, g: 0, b: 0 } };
  return figma.variables.setBoundVariableForPaint(base, 'color', variable);
}

function resolveColorValue(bundle: FigmaBundle | undefined, raw: unknown): { r: number; g: number; b: number; a: number } | undefined {
  if (isFigmaColor(raw)) return raw;
  if (typeof raw === 'string' && raw.startsWith('{') && raw.endsWith('}') && bundle) {
    const aliasPath = raw.slice(1, -1);
    const seen = new Set<string>();
    let row: VariableRow | undefined = bundle.variables.find(item => item.path === aliasPath || item.target?.token === aliasPath);
    while (row?.alias && !seen.has(row.path)) {
      seen.add(row.path);
      const nextAlias = row.alias;
      row = bundle.variables.find(item => item.path === nextAlias);
    }
    if (row && isFigmaColor(row.value)) return row.value;
  }
  if (isRecord(raw) && raw['colorSpace'] === 'srgb' && isUnknownArray(raw['components'])) {
    const r = raw['components'][0];
    const g = raw['components'][1];
    const b = raw['components'][2];
    if (typeof r === 'number' && typeof g === 'number' && typeof b === 'number') {
      return { r, g, b, a: typeof raw['alpha'] === 'number' ? raw['alpha'] : 1 };
    }
  }
  return undefined;
}

function extractAliasPath(raw: unknown): string | undefined {
  if (typeof raw === 'string' && raw.startsWith('{') && raw.endsWith('}')) return raw.slice(1, -1);
  return undefined;
}

function resolveNumericDimensionPx(bundle: FigmaBundle | undefined, raw: unknown): number | undefined {
  if (isRecord(raw) && typeof raw['value'] === 'number') {
    return raw['unit'] === 'rem' ? raw['value'] * 16 : raw['value'];
  }
  if (typeof raw === 'number') return raw;
  const aliasPath = extractAliasPath(raw);
  if (aliasPath && bundle) {
    let row = bundle.variables.find(item => item.path === aliasPath || item.target?.token === aliasPath);
    const seen = new Set<string>();
    while (row?.alias && !seen.has(row.path)) {
      seen.add(row.path);
      const nextAlias = row.alias;
      row = bundle.variables.find(item => item.path === nextAlias);
    }
    if (row && typeof row.value === 'number') return row.value * (row.scale ?? 1);
  }
  return undefined;
}

function resolveStyleDashPattern(styleVal: unknown): { dashPattern: number[]; strokeCap?: StrokeCap } {
  if (styleVal === 'dashed') return { dashPattern: [8, 4] };
  if (styleVal === 'dotted') return { dashPattern: [2, 2], strokeCap: 'ROUND' };
  if (styleVal === 'double' || styleVal === 'groove' || styleVal === 'ridge' || styleVal === 'outset' || styleVal === 'inset' || styleVal === 'solid') {
    return { dashPattern: [] };
  }
  if (isRecord(styleVal)) {
    const rawDash = Array.isArray(styleVal['dashArray']) ? styleVal['dashArray'] : [];
    const dashPattern = rawDash
      .map(item => (isRecord(item) && typeof item['value'] === 'number' ? item['value'] : typeof item === 'number' ? item : undefined))
      .filter((n): n is number => n !== undefined && Number.isFinite(n) && n >= 0);
    const cap = styleVal['lineCap'];
    const strokeCap: StrokeCap | undefined =
      cap === 'round' ? 'ROUND' : cap === 'square' ? 'SQUARE' : cap === 'butt' ? 'NONE' : undefined;
    return { dashPattern, ...(strokeCap ? { strokeCap } : {}) };
  }
  return { dashPattern: [] };
}

function resolveBorderParts(
  bundle: FigmaBundle | undefined,
  tokenValue: unknown,
  styleEntry: StyleRow | undefined,
) {
  const envelope = isRecord(tokenValue) && ('authored' in tokenValue || 'resolved' in tokenValue) ? tokenValue : undefined;
  const authoredObj = isRecord(envelope?.['authored']) ? envelope['authored'] : undefined;
  const resolvedObj = isRecord(envelope?.['resolved'])
    ? envelope['resolved']
    : isRecord(styleEntry?.value)
      ? styleEntry.value
      : isRecord(tokenValue)
        ? tokenValue
        : {};
  const sourceObj = authoredObj ?? resolvedObj;
  const colorRaw = sourceObj['color'] ?? resolvedObj['color'];
  const widthRaw = sourceObj['width'] ?? resolvedObj['width'];
  const styleRaw = resolvedObj['style'] ?? sourceObj['style'];
  const colorAlias = styleEntry?.bindings?.['color'] ?? extractAliasPath(colorRaw);
  const widthAlias = styleEntry?.bindings?.['width'] ?? extractAliasPath(widthRaw);
  return {
    colorAlias,
    colorFallback: resolveColorValue(bundle, resolvedObj['color'] ?? colorRaw),
    widthAlias,
    widthFallback: resolveNumericDimensionPx(bundle, resolvedObj['width'] ?? widthRaw),
    strokeStyle: resolveStyleDashPattern(styleRaw),
  };
}

export async function applyTokenToSelection(params: {
  path: string;
  tokenType: string;
  property: ApplyTargetProperty;
  tokenValue?: unknown;
  includeDescendants: boolean;
  bundle?: FigmaBundle;
  owner: string;
  isConcept: boolean;
}): Promise<CanvasActionSummary> {
  const nodes = collectNodesByScope(params.includeDescendants ? 'subtree' : 'selection');
  if (nodes.length === 0) {
    return { ok: false, updatedNodes: 0, updatedBindings: 0, skipped: 0, message: 'Select at least one layer in Figma first.' };
  }

  const prop = params.property;
  let updatedNodes = 0;

  if (prop === 'textStyle' || prop === 'effectStyle' || prop === 'fillStyle' || prop === 'strokeStyle') {
    const styleType: 'TEXT' | 'EFFECT' | 'PAINT' =
      prop === 'textStyle' ? 'TEXT' : prop === 'effectStyle' ? 'EFFECT' : 'PAINT';
    const resolved = await resolveTargetStyle(params.bundle, params.path, styleType, params.isConcept);
    if (!resolved.style) {
      return { ok: false, updatedNodes: 0, updatedBindings: 0, skipped: nodes.length, message: resolved.error ?? 'Style not available.' };
    }
    const styleId = resolved.style.id;
    await processInChunks(nodes, async node => {
      if (prop === 'textStyle' && 'setTextStyleIdAsync' in node) {
        if (node.type === 'TEXT') await preloadTextNodeFonts(node);
        await node.setTextStyleIdAsync(styleId);
        updatedNodes += 1;
      } else if (prop === 'effectStyle' && 'setEffectStyleIdAsync' in node) {
        await node.setEffectStyleIdAsync(styleId);
        updatedNodes += 1;
      } else if (prop === 'fillStyle' && 'setFillStyleIdAsync' in node) {
        await node.setFillStyleIdAsync(styleId);
        updatedNodes += 1;
      } else if (prop === 'strokeStyle' && 'setStrokeStyleIdAsync' in node) {
        await node.setStrokeStyleIdAsync(styleId);
        updatedNodes += 1;
      }
    });
  } else if (prop === 'border') {
    const styleEntry = params.bundle?.styles?.find(item => item.path === params.path);
    const parts = resolveBorderParts(params.bundle, params.tokenValue, styleEntry);
    const colorVar = parts.colorAlias
      ? (await resolveTargetVariable(params.bundle, parts.colorAlias, params.owner, params.isConcept)).variable
      : undefined;
    const widthVar = parts.widthAlias
      ? (await resolveTargetVariable(params.bundle, parts.widthAlias, params.owner, params.isConcept)).variable
      : undefined;

    await processInChunks(nodes, async node => {
      if (!('strokes' in node && 'strokeWeight' in node)) return;
      if (colorVar) {
        node.strokes = [solidPaintWithVariable(colorVar)];
      } else if (parts.colorFallback) {
        node.strokes = [
          {
            type: 'SOLID',
            color: { r: parts.colorFallback.r, g: parts.colorFallback.g, b: parts.colorFallback.b },
            opacity: parts.colorFallback.a,
          },
        ];
      }
      if (widthVar && 'setBoundVariable' in node) {
        node.setBoundVariable('strokeWeight', widthVar);
      } else if (parts.widthFallback !== undefined) {
        node.strokeWeight = parts.widthFallback;
      }
      if ('dashPattern' in node) {
        node.dashPattern = parts.strokeStyle.dashPattern;
      }
      if (parts.strokeStyle.strokeCap && 'strokeCap' in node && node.strokeCap !== figma.mixed) {
        node.strokeCap = parts.strokeStyle.strokeCap;
      }
      updatedNodes += 1;
    });
  } else if (prop === 'strokeStyleToken') {
    const { dashPattern, strokeCap } = resolveStyleDashPattern(params.tokenValue);
    await processInChunks(nodes, async node => {
      if (!('strokes' in node && 'dashPattern' in node)) return;
      node.dashPattern = dashPattern;
      if (strokeCap && 'strokeCap' in node && node.strokeCap !== figma.mixed) {
        node.strokeCap = strokeCap;
      }
      updatedNodes += 1;
    });
  } else {
    const resolved = await resolveTargetVariable(params.bundle, params.path, params.owner, params.isConcept);
    if (!resolved.variable) {
      return { ok: false, updatedNodes: 0, updatedBindings: 0, skipped: nodes.length, message: resolved.error ?? 'Variable unavailable.' };
    }
    const variable = resolved.variable;
    await processInChunks(nodes, async node => {
      if (prop === 'fills') {
        if (!('fills' in node)) return;
        const existing = nodeFills(node);
        const firstSolid = existing[0]?.type === 'SOLID' ? existing[0] : undefined;
        const nextPaint = firstSolid
          ? figma.variables.setBoundVariableForPaint(firstSolid, 'color', variable)
          : solidPaintWithVariable(variable);
        node.fills = existing.length > 0 ? [nextPaint, ...existing.slice(1)] : [nextPaint];
        updatedNodes += 1;
        return;
      }
      if (prop === 'add-fill') {
        if (!('fills' in node)) return;
        const existing = nodeFills(node);
        node.fills = [...existing, solidPaintWithVariable(variable)];
        updatedNodes += 1;
        return;
      }
      if (prop === 'strokes') {
        if (!('strokes' in node)) return;
        const existing = nodeStrokes(node);
        const firstSolid = existing[0]?.type === 'SOLID' ? existing[0] : undefined;
        const nextPaint = firstSolid
          ? figma.variables.setBoundVariableForPaint(firstSolid, 'color', variable)
          : solidPaintWithVariable(variable);
        node.strokes = existing.length > 0 ? [nextPaint, ...existing.slice(1)] : [nextPaint];
        if ('strokeWeight' in node && typeof node.strokeWeight === 'number' && node.strokeWeight === 0) {
          node.strokeWeight = 1;
        }
        updatedNodes += 1;
        return;
      }
      if (!('setBoundVariable' in node)) return;
      if (prop === 'cornerRadius') {
        const cornerFields = ['topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius'] as const;
        let bound = false;
        for (const cornerField of cornerFields) {
          if (cornerField in node) {
            node.setBoundVariable(cornerField, variable);
            bound = true;
          }
        }
        if (bound) updatedNodes += 1;
        return;
      }
      if (prop === 'padding') {
        const paddingFields = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'] as const;
        if ('layoutMode' in node && node.layoutMode !== 'NONE') {
          for (const padField of paddingFields) node.setBoundVariable(padField, variable);
          updatedNodes += 1;
        }
        return;
      }
      if (prop === 'paddingX') {
        if ('layoutMode' in node && node.layoutMode !== 'NONE') {
          node.setBoundVariable('paddingLeft', variable);
          node.setBoundVariable('paddingRight', variable);
          updatedNodes += 1;
        }
        return;
      }
      if (prop === 'paddingY') {
        if ('layoutMode' in node && node.layoutMode !== 'NONE') {
          node.setBoundVariable('paddingTop', variable);
          node.setBoundVariable('paddingBottom', variable);
          updatedNodes += 1;
        }
        return;
      }
      if (prop === 'sizeBoth') {
        node.setBoundVariable('width', variable);
        node.setBoundVariable('height', variable);
        updatedNodes += 1;
        return;
      }
      if (
        (prop === 'fontFamily' ||
          prop === 'fontWeight' ||
          prop === 'fontSize' ||
          prop === 'lineHeight' ||
          prop === 'letterSpacing') &&
        node.type !== 'TEXT'
      ) {
        return;
      }
      if (node.type === 'TEXT' && (prop === 'fontFamily' || prop === 'fontWeight' || prop === 'fontSize' || prop === 'lineHeight' || prop === 'letterSpacing')) {
        await preloadTextNodeFonts(node);
        await preloadTargetVariableFont(node, prop, variable);
      }
      try {
        node.setBoundVariable(prop, variable);
        updatedNodes += 1;
      } catch {
        // Incompatible layer for property: skip cleanly.
      }
    });
  }

  if (updatedNodes > 0 && typeof figma.commitUndo === 'function') {
    figma.commitUndo();
  }

  const label = updatedNodes === 1 ? 'layer' : 'layers';
  return {
    ok: updatedNodes > 0,
    updatedNodes,
    updatedBindings: updatedNodes,
    skipped: Math.max(0, nodes.length - updatedNodes),
    message:
      updatedNodes > 0
        ? `Applied ${params.path} to ${updatedNodes} ${label}.`
        : `No compatible layers selected for ${params.path} (${prop}).`,
  };
}
