import type { VariableRow } from './contract.ts';
import { isJsonObject } from '../../lib/json.ts';
import type { JsonObject } from '../../lib/json.ts';

export type TokenVariableScope =
  | 'ALL_SCOPES'
  | 'TEXT_CONTENT'
  | 'CORNER_RADIUS'
  | 'WIDTH_HEIGHT'
  | 'GAP'
  | 'ALL_FILLS'
  | 'FRAME_FILL'
  | 'SHAPE_FILL'
  | 'TEXT_FILL'
  | 'STROKE_COLOR'
  | 'STROKE_FLOAT'
  | 'EFFECT_FLOAT'
  | 'EFFECT_COLOR'
  | 'OPACITY'
  | 'COLOR_OPACITY'
  | 'FONT_FAMILY'
  | 'FONT_STYLE'
  | 'FONT_WEIGHT'
  | 'FONT_SIZE'
  | 'LINE_HEIGHT'
  | 'LETTER_SPACING'
  | 'PARAGRAPH_SPACING'
  | 'PARAGRAPH_INDENT';

export const validVariableScopes: readonly TokenVariableScope[] = [
  'ALL_SCOPES',
  'TEXT_CONTENT',
  'CORNER_RADIUS',
  'WIDTH_HEIGHT',
  'GAP',
  'ALL_FILLS',
  'FRAME_FILL',
  'SHAPE_FILL',
  'TEXT_FILL',
  'STROKE_COLOR',
  'STROKE_FLOAT',
  'EFFECT_FLOAT',
  'EFFECT_COLOR',
  'OPACITY',
  'COLOR_OPACITY',
  'FONT_FAMILY',
  'FONT_STYLE',
  'FONT_WEIGHT',
  'FONT_SIZE',
  'LINE_HEIGHT',
  'LETTER_SPACING',
  'PARAGRAPH_SPACING',
  'PARAGRAPH_INDENT',
];

const validScopeSet = new Set<string>(validVariableScopes);

export function isValidVariableScope(value: unknown): value is TokenVariableScope {
  return typeof value === 'string' && validScopeSet.has(value);
}

export interface FigmaExtensionConfig {
  scopes?: TokenVariableScope[];
  hiddenFromPublishing?: boolean;
}

export function parseFigmaExtensions(node: JsonObject | undefined): FigmaExtensionConfig | undefined {
  if (!node) return undefined;
  const extensions = node['$extensions'];
  if (!isJsonObject(extensions)) return undefined;
  const figmaExt = extensions['com.figma'];
  if (!isJsonObject(figmaExt)) return undefined;
  const config: FigmaExtensionConfig = {};
  if (Array.isArray(figmaExt['scopes'])) {
    config.scopes = figmaExt['scopes'].filter(isValidVariableScope);
  }
  if (typeof figmaExt['hiddenFromPublishing'] === 'boolean') {
    config.hiddenFromPublishing = figmaExt['hiddenFromPublishing'];
  }
  return config.scopes !== undefined || config.hiddenFromPublishing !== undefined ? config : undefined;
}

/** Variables are visible and publishable by default unless explicitly hidden via `$extensions["com.figma"]`. */
export function isCuratedFigmaVariable(_path: string, hiddenFromPublishing?: boolean): boolean {
  return hiddenFromPublishing !== true;
}

export function defaultVariableScopes(
  row: Pick<VariableRow, 'path' | 'type' | 'sourceType'>,
): TokenVariableScope[] {
  if (row.type === 'COLOR') return ['ALL_FILLS', 'STROKE_COLOR'];
  if (row.type === 'STRING') return ['FONT_FAMILY'];
  if (row.type === 'BOOLEAN' || row.type === 'TIMING' || row.type === 'EASING') return [];
  if (row.sourceType === 'fontWeight') return ['FONT_WEIGHT'];
  if (/(?:^|[.-])opacity(?:\.\$root)?$/u.test(row.path)) return ['OPACITY'];
  if (/line-height/u.test(row.path)) return ['LINE_HEIGHT'];
  if (/font-size|typescale\..+\.size(?:\.\$root)?$|(?:label-text|headline|supporting-text|input-text)\.size(?:\.\$root)?$/u.test(row.path)) {
    return ['FONT_SIZE'];
  }
  if (/tracking|letter-spacing/u.test(row.path)) return ['LETTER_SPACING'];
  if ((/(?:^|\.)shape(?:\.|$)/u.test(row.path) || /corner|radius/u.test(row.path)) && !row.path.endsWith('radius-ratio')) {
    return ['CORNER_RADIUS'];
  }
  if (/outline\.width|border\.width|thickness|stroke/u.test(row.path)) return ['STROKE_FLOAT', 'WIDTH_HEIGHT'];
  if (/spacing|space|gap|padding|margin|inset/u.test(row.path)) return ['GAP', 'WIDTH_HEIGHT'];
  return ['WIDTH_HEIGHT'];
}

export function variableScopes(
  row: Pick<VariableRow, 'path' | 'type' | 'sourceType' | 'scopes'>,
): TokenVariableScope[] {
  if (row.scopes !== undefined) return row.scopes.filter(isValidVariableScope);
  return defaultVariableScopes(row);
}

export function figmaExtensionsForNative(
  row: Pick<VariableRow, 'path' | 'type' | 'sourceType'>,
  scopes?: readonly string[],
  hiddenFromPublishing?: boolean,
): FigmaExtensionConfig | undefined {
  const valid = scopes?.filter(isValidVariableScope);
  const defaults = defaultVariableScopes(row);
  const scopesDiffer =
    valid !== undefined &&
    JSON.stringify([...new Set(valid)].toSorted()) !== JSON.stringify([...new Set(defaults)].toSorted());
  const hidden = hiddenFromPublishing === true;
  if (!scopesDiffer && !hidden) return undefined;
  return {
    ...(scopesDiffer && valid ? { scopes: valid } : {}),
    ...(hidden ? { hiddenFromPublishing: true } : {}),
  };
}
