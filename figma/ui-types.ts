import { isLocalValue, type LocalValue, type PullConflict } from '../integrations/figma/merge.ts';
import type { ConflictDraft } from '../integrations/figma/recovery.ts';
import { isConflictDraft } from '../integrations/figma/recovery.ts';
import { easingPoints, isCubicEasing } from '../integrations/figma/easing.ts';
import { isFigmaColor, type FigmaBundle, type FigmaValue, type TokenProposal, type VariableRow } from '../integrations/figma/contract.ts';
import type { parseConnection } from '../integrations/figma/transport.ts';
import { isRecord, isUnknownArray } from '../lib/json.ts';
import { isCloudAccess } from '../integrations/workspace/model.ts';
import type { CloudAccess } from '../integrations/workspace/model.ts';

export const DEFAULT_FOUNDRY_ORIGIN = 'https://foundry.lindstruct.com';

export type PluginView = 'tokens' | 'changes' | 'workspace';

export interface SelectionBinding {
  field: string;
  path: string;
  remote: boolean;
}

export interface SelectionNode {
  id: string;
  name: string;
  type: string;
  tokens: SelectionBinding[];
}

export interface FileContext {
  id: string;
  name: string;
  fileKey: string;
  selection: SelectionNode[];
}

export interface NativeSnapshot {
  sourceBase?: FigmaBundle;
  bundle?: FigmaBundle;
  local: ReadonlyMap<string, unknown>;
  changed: number;
  recovery: boolean;
  issue?: string;
  units: number;
  acknowledgedReceipt: string;
  intentId?: string;
  intentSequence?: number;
}

export interface PluginWorkspace {
  access?: CloudAccess;
  expires?: number;
  id: string;
  name: string;
  role: 'library' | 'concept';
  repository?: string;
  pullRequest?: string;
  dirty?: boolean;
  version?: number;
}

export interface ServerConflictReview {
  proposal: TokenProposal;
  current: FigmaBundle;
  conflicts: PullConflict[];
  drafts: ConflictDraft[];
  updated: boolean;
}

export interface PullReviewState {
  id: string;
  incoming: FigmaBundle;
  local: ReadonlyMap<string, LocalValue>;
  desired?: ReadonlyMap<string, LocalValue>;
}

export interface SourceConnectionPrompt {
  data: unknown;
  target: ReturnType<typeof parseConnection>;
  name: string;
  count: number;
  generation: number;
}

export class ConnectionError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const randomToken = () =>
  [...crypto.getRandomValues(new Uint8Array(32))].map(byte => byte.toString(16).padStart(2, '0')).join('');

export const displayValue = (value: unknown): string =>
  isRecord(value) && typeof value['alias'] === 'string'
    ? `{${value['alias']}}`
    : isCubicEasing(value)
      ? JSON.stringify(easingPoints(value))
      : typeof value === 'string'
        ? value
        : JSON.stringify(value) ?? '';

export const isConflict = (value: unknown): value is PullConflict =>
  isRecord(value) &&
  typeof value['path'] === 'string' &&
  isLocalValue(value['before']) &&
  isLocalValue(value['local']) &&
  (value['remote'] === null || isLocalValue(value['remote'])) &&
  ['beforeUnit', 'remoteUnit'].every(key => value[key] === undefined || typeof value[key] === 'string');

export const retryableConnectionError = (error: unknown) =>
  error instanceof ConnectionError
    ? error.status >= 500 || error.status === 429
    : error instanceof TypeError || (error instanceof DOMException && ['TimeoutError', 'AbortError'].includes(error.name));

export const reviewDrafts = (value: unknown): ConflictDraft[] =>
  isUnknownArray(value) && value.every(isConflictDraft) ? value : [];

export function workspaceIdentity(summary: unknown, documentId: string): PluginWorkspace | undefined {
  if (!isRecord(summary)) return undefined;
  if (summary['document'] !== documentId) {
    throw new Error('This connection belongs to another Figma file. Connect this file from its own plugin window.');
  }
  if (typeof summary['id'] !== 'string' || !/^[a-f0-9]{64}$/u.test(summary['id']) || typeof summary['name'] !== 'string') {
    throw new Error('The workspace response was incomplete.');
  }
  return {
    id: summary['id'],
    name: summary['name'],
    role: summary['role'] === 'concept' ? 'concept' : 'library',
    ...(isCloudAccess(summary['access']) ? { access: summary['access'] } : {}),
    ...(typeof summary['expires'] === 'number' && Number.isFinite(summary['expires']) ? { expires: summary['expires'] } : {}),
    ...(typeof summary['version'] === 'number' && Number.isSafeInteger(summary['version']) && summary['version'] >= 0 ? { version: summary['version'] } : {}),
    ...(typeof summary['repository'] === 'string' ? { repository: summary['repository'] } : {}),
    ...(typeof summary['pullRequest'] === 'string' && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/u.test(summary['pullRequest']) ? { pullRequest: summary['pullRequest'] } : {}),
    ...(typeof summary['dirty'] === 'boolean' ? { dirty: summary['dirty'] } : {}),
  };
}

export async function remoteRequest(target: ReturnType<typeof parseConnection>, method = 'GET', body?: unknown): Promise<unknown> {
  const response = await fetch(target.url, {
    method,
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(15_000),
    headers: { Authorization: 'Bearer ' + target.secret, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data: unknown = await response.json().catch(() => {
    throw new ConnectionError(502, 'Foundry returned an incomplete response.');
  });
  if (!response.ok) {
    throw new ConnectionError(
      response.status,
      isRecord(data) && typeof data['message'] === 'string' ? data['message'] : 'Foundry is unavailable.',
      isRecord(data) && typeof data['code'] === 'string' ? data['code'] : undefined,
    );
  }
  return data;
}

export function rgbHex(value: unknown): string {
  if (!isFigmaColor(value)) return '#000000';
  return '#' + [value.r, value.g, value.b].map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
}

export function mergeHexWithAlpha(sixDigitHex: string, existingText: string): string {
  const clean = /^#[a-f0-9]{6}$/iu.test(sixDigitHex) ? sixDigitHex.toLowerCase() : '#000000';
  const existingAlpha = /^#[a-f0-9]{6}([a-f0-9]{2})$/iu.exec(existingText.trim())?.[1];
  return clean + (existingAlpha ? existingAlpha.toLowerCase() : 'ff');
}

export type ColorEditorFormat = 'hex' | 'rgb' | 'hsl';

export interface SplitColorDraft {
  valid: boolean;
  sixDigitHex: string;
  opacityPercent: number;
  r: number;
  g: number;
  b: number;
  h: number;
  s: number;
  l: number;
}

export interface ResolvedPreview {
  text: string;
  aliasTarget?: string;
  resolvedText?: string;
  colorHex?: string;
}

function clampChannel(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function opacityHexSuffix(percent: number): string {
  return Math.round((Math.min(100, Math.max(0, percent)) / 100) * 255).toString(16).padStart(2, '0');
}

export function composeHexOpacity(sixDigitHex: string, opacityPercent: number): string {
  const clean = /^#[a-f0-9]{6}$/iu.test(sixDigitHex.trim()) ? sixDigitHex.trim().toLowerCase() : '#000000';
  return clean + opacityHexSuffix(opacityPercent);
}

export function rgbToHslChannels(r255: number, g255: number, b255: number): { h: number; s: number; l: number } {
  const r = clampChannel(r255, 0, 255) / 255;
  const g = clampChannel(g255, 0, 255) / 255;
  const b = clampChannel(b255, 0, 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const lightness = (max + min) / 2;
  if (delta === 0) return { h: 0, s: 0, l: Math.round(lightness * 100) };
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let hue = 0;
  if (max === r) hue = (g - b) / delta + (g < b ? 6 : 0);
  else if (max === g) hue = (b - r) / delta + 2;
  else hue = (r - g) / delta + 4;
  return {
    h: Math.round((hue * 60) % 360),
    s: Math.round(saturation * 100),
    l: Math.round(lightness * 100),
  };
}

export function hslToRgbChannels(h: number, s: number, l: number): { r: number; g: number; b: number } {
  const hue = (((h % 360) + 360) % 360) / 360;
  const sat = Math.min(100, Math.max(0, s)) / 100;
  const light = Math.min(100, Math.max(0, l)) / 100;
  if (sat === 0) {
    const channel = Math.round(light * 255);
    return { r: channel, g: channel, b: channel };
  }
  const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat;
  const p = 2 * light - q;
  const toChannel = (t: number) => {
    let wrapped = t;
    if (wrapped < 0) wrapped += 1;
    if (wrapped > 1) wrapped -= 1;
    let factor = p;
    if (wrapped < 1 / 6) factor = p + (q - p) * 6 * wrapped;
    else if (wrapped < 1 / 2) factor = q;
    else if (wrapped < 2 / 3) factor = p + (q - p) * (2 / 3 - wrapped) * 6;
    return Math.round(factor * 255);
  };
  return {
    r: toChannel(hue + 1 / 3),
    g: toChannel(hue),
    b: toChannel(hue - 1 / 3),
  };
}

export function rgbOpacityToHex8(r: number, g: number, b: number, opacityPercent: number): string {
  const prefix = '#' + [r, g, b].map(channel => clampChannel(channel, 0, 255).toString(16).padStart(2, '0')).join('');
  return prefix + opacityHexSuffix(opacityPercent);
}

export function hslOpacityToHex8(h: number, s: number, l: number, opacityPercent: number): string {
  const { r, g, b } = hslToRgbChannels(h, s, l);
  return rgbOpacityToHex8(r, g, b, opacityPercent);
}

export function splitColorDraft(text: string): SplitColorDraft {
  const trimmed = text.trim();
  if (!/^#[a-f0-9]{6}(?:[a-f0-9]{2})?$/iu.test(trimmed)) {
    return { valid: false, sixDigitHex: '#000000', opacityPercent: 100, r: 0, g: 0, b: 0, h: 0, s: 0, l: 0 };
  }
  const parsed = parseColor(trimmed);
  if (!isFigmaColor(parsed)) {
    return { valid: false, sixDigitHex: '#000000', opacityPercent: 100, r: 0, g: 0, b: 0, h: 0, s: 0, l: 0 };
  }
  const r = clampChannel(parsed.r * 255, 0, 255);
  const g = clampChannel(parsed.g * 255, 0, 255);
  const b = clampChannel(parsed.b * 255, 0, 255);
  const opacityPercent = clampChannel(parsed.a * 100, 0, 100);
  const sixDigitHex = '#' + [r, g, b].map(channel => channel.toString(16).padStart(2, '0')).join('');
  return {
    valid: true,
    sixDigitHex,
    opacityPercent,
    r,
    g,
    b,
    ...rgbToHslChannels(r, g, b),
  };
}

export function resolveLocalValue(path: string, local: ReadonlyMap<string, unknown>): unknown {
  let current: unknown = local.get(path);
  const seen = new Set<string>([path]);
  while (isRecord(current) && typeof current['alias'] === 'string') {
    const target = current['alias'];
    if (seen.has(target)) return undefined;
    seen.add(target);
    current = local.get(target);
  }
  return current;
}

export function formatColorSummary(value: unknown): string {
  if (!isFigmaColor(value)) return displayValue(value);
  const rgb = rgbHex(value).toUpperCase();
  const opacity = Math.round(value.a * 100);
  return opacity < 100 ? `${rgb} · ${opacity}%` : rgb;
}

export function formatResolvedPreview(value: unknown, unit: string | undefined, local: ReadonlyMap<string, unknown>): ResolvedPreview {
  if (isRecord(value) && typeof value['alias'] === 'string') {
    const aliasTarget = value['alias'];
    const resolved = resolveLocalValue(aliasTarget, local);
    if (isFigmaColor(resolved)) {
      const resolvedText = formatColorSummary(resolved);
      return { aliasTarget, resolvedText, text: `${aliasTarget} · ${resolvedText}`, colorHex: hex(resolved) };
    }
    if (resolved !== undefined) {
      const resolvedText = displayValue(resolved) + (unit && typeof resolved === 'number' ? ` ${unit}` : '');
      return { aliasTarget, resolvedText, text: `${aliasTarget} · ${resolvedText}` };
    }
    return { aliasTarget, text: aliasTarget };
  }
  if (isFigmaColor(value)) {
    return { text: formatColorSummary(value), colorHex: hex(value) };
  }
  if (isRecord(value) && typeof value['value'] === 'number' && typeof value['unit'] === 'string') {
    return { text: `${value['value']} ${value['unit']}` };
  }
  return { text: displayValue(value) + (unit && typeof value === 'number' ? ` ${unit}` : '') };
}

const KNOWN_GROUP_LABELS: Readonly<Record<string, string>> = {
  sys: 'System',
  comp: 'Components',
  ref: 'Reference',
};

export function deriveTokenGroups(rows: readonly VariableRow[]): { key: string; label: string; segmentIndex: number }[] {
  if (!rows.length) return [];
  const firstParts = rows.map(row => row.path.split('.'));
  const sharePrefix = firstParts.every(parts => parts.length >= 2 && parts[0] === firstParts[0]?.[0]);
  const segmentIndex = sharePrefix ? 1 : 0;
  const seen = new Set<string>();
  const groups: { key: string; label: string; segmentIndex: number }[] = [];
  for (const parts of firstParts) {
    const key = parts[segmentIndex] ?? '';
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const label = KNOWN_GROUP_LABELS[key] ?? (key.slice(0, 1).toUpperCase() + key.slice(1));
    groups.push({ key, label, segmentIndex });
  }
  return groups;
}

export function hex(value: unknown): string {
  if (!isFigmaColor(value)) return displayValue(value);
  return '#' + [value.r, value.g, value.b, value.a].map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
}

export function parseColor(value: string): FigmaValue {
  const trimmed = value.trim();
  if (!/^#[a-f0-9]{6}(?:[a-f0-9]{2})?$/iu.test(trimmed)) {
    throw new Error('Enter a 6-digit hex color (such as #336699) and opacity between 0% and 100%.');
  }
  const channels = [1, 3, 5, 7].map(offset => (offset === 7 && trimmed.length === 7 ? 1 : Number.parseInt(trimmed.slice(offset, offset + 2), 16) / 255));
  return { r: channels[0] ?? 0, g: channels[1] ?? 0, b: channels[2] ?? 0, a: channels[3] ?? 1 };
}

export function syncFigmaTheme(): () => void {
  const darkMedia = matchMedia('(prefers-color-scheme: dark)');
  const apply = () => {
    const root = document.documentElement;
    const isDark = root.classList.contains('figma-dark') || (!root.classList.contains('figma-light') && darkMedia.matches);
    root.dataset['theme'] = isDark ? 'dark' : 'light';
    root.dataset['contrast'] = 'default';
  };
  apply();
  const observer = new MutationObserver(apply);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  darkMedia.addEventListener('change', apply);
  return () => {
    observer.disconnect();
    darkMedia.removeEventListener('change', apply);
  };
}
