import type { FigmaBundle, StyleRow } from '../integrations/figma/contract.ts';
import { convertColor } from '../lib/color-preview.ts';
import { isJsonObject } from '../lib/json.ts';
import type { JsonObject, JsonValue } from '../lib/json.ts';

export const STYLE_PATH_OWNER = 'foundry-style-path';

export interface StyleSyncResult {
  created: number;
  updated: number;
  removed: number;
  warnings: string[];
  styleByPath: Map<string, BaseStyle>;
}

const FONT_STYLE_BY_WEIGHT: Readonly<Record<number, readonly string[]>> = {
  100: ['Thin', 'Hairline', 'Regular'],
  200: ['ExtraLight', 'Extra Light', 'UltraLight', 'Regular'],
  300: ['Light', 'Regular'],
  400: ['Regular', 'Normal', 'Book'],
  500: ['Medium', 'Regular'],
  600: ['SemiBold', 'Semi Bold', 'DemiBold', 'Medium', 'Regular'],
  700: ['Bold', 'Medium', 'Regular'],
  800: ['ExtraBold', 'Extra Bold', 'Heavy', 'Bold', 'Regular'],
  900: ['Black', 'Heavy', 'Bold', 'Regular'],
};

function numericPx(val: JsonValue | undefined, rootFontSize = 16): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (isJsonObject(val) && typeof val['value'] === 'number' && Number.isFinite(val['value'])) {
    const unit = typeof val['unit'] === 'string' ? val['unit'] : 'px';
    if (unit === 'rem') return val['value'] * rootFontSize;
    return val['value'];
  }
  return undefined;
}

function rgbaColor(val: JsonValue | undefined): RGBA {
  if (isJsonObject(val)) {
    const srgb =
      val['colorSpace'] === 'srgb'
        ? { components: Array.isArray(val['components']) ? val['components'] : [0, 0, 0] }
        : convertColor(val, 'srgb');
    const comps = srgb?.components ?? [0, 0, 0];
    const r = typeof comps[0] === 'number' ? Math.max(0, Math.min(1, comps[0])) : 0;
    const g = typeof comps[1] === 'number' ? Math.max(0, Math.min(1, comps[1])) : 0;
    const b = typeof comps[2] === 'number' ? Math.max(0, Math.min(1, comps[2])) : 0;
    const aRaw = typeof val['alpha'] === 'number' && Number.isFinite(val['alpha']) ? val['alpha'] : 1;
    return { r, g, b, a: Math.max(0, Math.min(1, aRaw)) };
  }
  return { r: 0, g: 0, b: 0, a: 1 };
}

function fontFamilyString(val: JsonValue | undefined): string {
  if (typeof val === 'string' && val.trim()) return val.trim();
  if (Array.isArray(val) && typeof val[0] === 'string' && val[0].trim()) return val[0].trim();
  return 'Inter';
}

function weightNumber(val: JsonValue | undefined): number {
  if (typeof val === 'number' && Number.isFinite(val)) return Math.round(val / 100) * 100;
  if (typeof val === 'string') {
    const lower = val.trim().toLowerCase();
    const map: Record<string, number> = {
      thin: 100,
      extralight: 200,
      'extra-light': 200,
      light: 300,
      normal: 400,
      regular: 400,
      medium: 500,
      semibold: 600,
      'semi-bold': 600,
      bold: 700,
      extrabold: 800,
      'extra-bold': 800,
      black: 900,
    };
    if (lower in map) return map[lower] ?? 400;
  }
  return 400;
}

async function loadFontForTypography(family: string, weight: number): Promise<FontName | undefined> {
  const candidates = FONT_STYLE_BY_WEIGHT[weight] ?? ['Regular', 'Medium', 'Bold'];
  const checks = await Promise.allSettled(
    candidates.map(async style => {
      const font: FontName = { family, style };
      await figma.loadFontAsync(font);
      return font;
    }),
  );
  for (const res of checks) {
    if (res.status === 'fulfilled') return res.value;
  }
  return undefined;
}

function resolveBindingVariable(
  row: StyleRow,
  bindingKey: string,
  variableRows: ReadonlyMap<string, Variable>,
): Variable | undefined {
  const targetPath = row.bindings?.[bindingKey];
  return targetPath ? variableRows.get(targetPath) : undefined;
}

function applyTextStyleSync(
  style: TextStyle,
  row: StyleRow,
  fontName: FontName | undefined,
  variableRows: ReadonlyMap<string, Variable>,
  warnings: string[],
): boolean {
  const obj = isJsonObject(row.value) ? row.value : ({} as JsonObject);
  const rootPx = row.rootFontSize ?? 16;
  const family = fontFamilyString(obj['fontFamily']);
  if (!fontName) {
    warnings.push(`Font "${family}" is unavailable in Figma; skipped updating style ${row.name}.`);
    return false;
  }
  style.fontName = fontName;
  const fontSize = numericPx(obj['fontSize'], rootPx);
  if (fontSize !== undefined && fontSize > 0) style.fontSize = fontSize;
  const letterSpacing = numericPx(obj['letterSpacing'], rootPx);
  if (letterSpacing !== undefined) {
    style.letterSpacing = { unit: 'PIXELS', value: letterSpacing };
  }
  const lh = obj['lineHeight'];
  if (typeof lh === 'number' && Number.isFinite(lh) && lh > 0) {
    style.lineHeight = { unit: 'PERCENT', value: lh * 100 };
  } else {
    const lhPx = numericPx(lh, rootPx);
    if (lhPx !== undefined && lhPx > 0) style.lineHeight = { unit: 'PIXELS', value: lhPx };
  }

  for (const field of ['fontFamily', 'fontSize', 'fontWeight', 'letterSpacing', 'lineHeight'] as const) {
    const variable = resolveBindingVariable(row, field, variableRows);
    style.setBoundVariable(field, variable ?? null);
  }
  return true;
}

function applyEffectStyle(
  style: EffectStyle,
  row: StyleRow,
  variableRows: ReadonlyMap<string, Variable>,
): void {
  const rootPx = row.rootFontSize ?? 16;
  const rawLayers = Array.isArray(row.value) ? row.value : isJsonObject(row.value) ? [row.value] : [];
  const effects: Effect[] = [];
  rawLayers.forEach((layer, idx) => {
    if (!isJsonObject(layer)) return;
    const isInset = layer['inset'] === true;
    let effect: DropShadowEffect | InnerShadowEffect = {
      type: isInset ? 'INNER_SHADOW' : 'DROP_SHADOW',
      color: rgbaColor(layer['color']),
      offset: {
        x: numericPx(layer['offsetX'], rootPx) ?? 0,
        y: numericPx(layer['offsetY'], rootPx) ?? 0,
      },
      radius: Math.max(0, numericPx(layer['blur'], rootPx) ?? 0),
      spread: numericPx(layer['spread'], rootPx) ?? 0,
      visible: true,
      blendMode: 'NORMAL',
    };
    const bindMap: readonly [string, 'color' | 'offsetX' | 'offsetY' | 'radius' | 'spread'][] = [
      ['color', 'color'],
      ['offsetX', 'offsetX'],
      ['offsetY', 'offsetY'],
      ['blur', 'radius'],
      ['spread', 'spread'],
    ];
    for (const [srcKey, figmaField] of bindMap) {
      const variable = resolveBindingVariable(row, `${idx}.${srcKey}`, variableRows);
      if (variable) {
        const bound = figma.variables.setBoundVariableForEffect(effect, figmaField, variable);
        if (bound.type === 'DROP_SHADOW' || bound.type === 'INNER_SHADOW') {
          effect = bound;
        }
      }
    }
    effects.push(effect);
  });
  style.effects = effects;
}

function applyPaintStyle(
  style: PaintStyle,
  row: StyleRow,
  variableRows: ReadonlyMap<string, Variable>,
): void {
  const rawStops = Array.isArray(row.value) ? row.value : [];
  const stops: ColorStop[] = [];
  rawStops.forEach((item, idx) => {
    if (!isJsonObject(item)) return;
    const rawPos = typeof item['position'] === 'number' && Number.isFinite(item['position']) ? item['position'] : idx / Math.max(1, rawStops.length - 1);
    const position = Math.max(0, Math.min(1, rawPos));
    const color = rgbaColor(item['color']);
    const variable = resolveBindingVariable(row, `stop.${idx}.color`, variableRows);
    const stop: ColorStop = variable
      ? { position, color, boundVariables: { color: figma.variables.createVariableAlias(variable) } }
      : { position, color };
    stops.push(stop);
  });
  stops.sort((a, b) => a.position - b.position);
  if (stops.length === 0) return;
  if (stops.length === 1 && stops[0]) {
    stops.push({ ...stops[0], position: 1 });
  }
  const paint: GradientPaint = {
    type: 'GRADIENT_LINEAR',
    gradientTransform: [
      [1, 0, 0],
      [0, 1, 0],
    ],
    gradientStops: stops,
  };
  style.paints = [paint];
}

export async function syncCompositeStyles(
  next: FigmaBundle,
  variableRows: ReadonlyMap<string, Variable>,
): Promise<StyleSyncResult> {
  const styleRows = next.styles ?? [];
  const result: StyleSyncResult = { created: 0, updated: 0, removed: 0, warnings: [], styleByPath: new Map() };
  if (
    typeof figma.getLocalTextStylesAsync !== 'function' ||
    typeof figma.getLocalEffectStylesAsync !== 'function' ||
    typeof figma.getLocalPaintStylesAsync !== 'function'
  ) {
    return result;
  }

  const [textStyles, effectStyles, paintStyles] = await Promise.all([
    figma.getLocalTextStylesAsync(),
    figma.getLocalEffectStylesAsync(),
    figma.getLocalPaintStylesAsync(),
  ]);

  const byTagText = new Map<string, TextStyle>();
  const byNameText = new Map<string, TextStyle>();
  for (const st of textStyles) {
    const tag = st.getPluginData(STYLE_PATH_OWNER);
    if (tag) byTagText.set(tag, st);
    else byNameText.set(st.name, st);
  }
  const byTagEffect = new Map<string, EffectStyle>();
  const byNameEffect = new Map<string, EffectStyle>();
  for (const st of effectStyles) {
    const tag = st.getPluginData(STYLE_PATH_OWNER);
    if (tag) byTagEffect.set(tag, st);
    else byNameEffect.set(st.name, st);
  }
  const byTagPaint = new Map<string, PaintStyle>();
  const byNamePaint = new Map<string, PaintStyle>();
  for (const st of paintStyles) {
    const tag = st.getPluginData(STYLE_PATH_OWNER);
    if (tag) byTagPaint.set(tag, st);
    else byNamePaint.set(st.name, st);
  }

  const textFontPairs = new Map<string, { family: string; weight: number }>();
  for (const row of styleRows) {
    if (row.styleType !== 'TEXT') continue;
    const obj = isJsonObject(row.value) ? row.value : ({} as JsonObject);
    const family = fontFamilyString(obj['fontFamily']);
    const weight = weightNumber(obj['fontWeight']);
    textFontPairs.set(`${family}\0${weight}`, { family, weight });
  }
  const existingTextFonts = new Map<string, FontName>();
  for (const st of textStyles) {
    if (st.fontName) {
      existingTextFonts.set(st.id, st.fontName);
    }
  }
  const resolvedFonts = new Map<string, FontName | undefined>(
    await Promise.all(
      [...textFontPairs.entries()].map(async ([key, { family, weight }]) => {
        const fontName = await loadFontForTypography(family, weight);
        return [key, fontName] as const;
      }),
    ),
  );
  await Promise.all(
    [...existingTextFonts.values()].map(font =>
      typeof figma.loadFontAsync === 'function' ? figma.loadFontAsync(font).catch(() => undefined) : Promise.resolve(),
    ),
  );

  const step = async (start: number): Promise<void> => {
    const sliceStart = Date.now();
    let idx = start;
    while (idx < styleRows.length) {
      const row = styleRows[idx];
      idx++;
      if (!row) continue;
      const expectedDesc = `${row.description}\nSource: ${row.file} · ${row.path}`;
      if (row.styleType === 'TEXT') {
        const obj = isJsonObject(row.value) ? row.value : ({} as JsonObject);
        const fontKey = `${fontFamilyString(obj['fontFamily'])}\0${weightNumber(obj['fontWeight'])}`;
        const existing = byTagText.get(row.path) ?? byNameText.get(row.name);
        const style = existing ?? figma.createTextStyle();
        const ok = applyTextStyleSync(style, row, resolvedFonts.get(fontKey), variableRows, result.warnings);
        if (ok) {
          style.name = row.name;
          style.description = expectedDesc;
          style.setPluginData(STYLE_PATH_OWNER, row.path);
          result.styleByPath.set(row.path, style);
          if (existing) result.updated++;
          else result.created++;
        } else if (!existing) {
          style.remove();
        }
      } else if (row.styleType === 'EFFECT') {
        const existing = byTagEffect.get(row.path) ?? byNameEffect.get(row.name);
        const style = existing ?? figma.createEffectStyle();
        applyEffectStyle(style, row, variableRows);
        style.name = row.name;
        style.description = expectedDesc;
        style.setPluginData(STYLE_PATH_OWNER, row.path);
        result.styleByPath.set(row.path, style);
        if (existing) result.updated++;
        else result.created++;
      } else if (row.styleType === 'PAINT') {
        const existing = byTagPaint.get(row.path) ?? byNamePaint.get(row.name);
        const style = existing ?? figma.createPaintStyle();
        applyPaintStyle(style, row, variableRows);
        style.name = row.name;
        style.description = expectedDesc;
        style.setPluginData(STYLE_PATH_OWNER, row.path);
        result.styleByPath.set(row.path, style);
        if (existing) result.updated++;
        else result.created++;
      }
      if (idx < styleRows.length && Date.now() - sliceStart >= 8) break;
    }
    if (idx < styleRows.length) {
      await new Promise<void>(resolve => {
        setTimeout(resolve, 0);
      });
      return step(idx);
    }
  };
  await step(0);

  const desiredTextPaths = new Set(styleRows.filter(row => row.styleType === 'TEXT').map(row => row.path));
  const desiredEffectPaths = new Set(styleRows.filter(row => row.styleType === 'EFFECT').map(row => row.path));
  const desiredPaintPaths = new Set(styleRows.filter(row => row.styleType === 'PAINT').map(row => row.path));

  for (const st of textStyles) {
    const tag = st.getPluginData(STYLE_PATH_OWNER);
    if (tag && !desiredTextPaths.has(tag)) {
      st.remove();
      result.removed += 1;
    }
  }
  for (const st of effectStyles) {
    const tag = st.getPluginData(STYLE_PATH_OWNER);
    if (tag && !desiredEffectPaths.has(tag)) {
      st.remove();
      result.removed += 1;
    }
  }
  for (const st of paintStyles) {
    const tag = st.getPluginData(STYLE_PATH_OWNER);
    if (tag && !desiredPaintPaths.has(tag)) {
      st.remove();
      result.removed += 1;
    }
  }

  return result;
}

export function isBoundStyleMatch(
  style: BaseStyle | null | undefined,
  path: string,
  expectedType?: 'TEXT' | 'EFFECT' | 'PAINT',
): boolean {
  if (!style) return false;
  if (expectedType && style.type !== expectedType) return false;
  const tag = style.getPluginData(STYLE_PATH_OWNER);
  return tag === path || style.name === path.replaceAll('.', '/');
}

export function findStylePath(style: BaseStyle): string {
  const tag = style.getPluginData(STYLE_PATH_OWNER);
  if (tag) return tag;
  return style.name ? style.name.replaceAll('/', '.') : '';
}
