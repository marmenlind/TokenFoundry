import { isLocalValue, type LocalValue, type PullConflict } from '../integrations/figma/merge.ts';
import type { ConflictDraft } from '../integrations/figma/recovery.ts';
import { isConflictDraft } from '../integrations/figma/recovery.ts';
import { easingPoints, isCubicEasing } from '../integrations/figma/easing.ts';
import { isFigmaColor, type FigmaBundle, type TokenProposal } from '../integrations/figma/contract.ts';
import type { parseConnection } from '../integrations/figma/transport.ts';
import { isRecord, isUnknownArray } from '../lib/json.ts';
import { isCloudAccess } from '../integrations/workspace/model.ts';
import type { CloudAccess } from '../integrations/workspace/model.ts';

export const DEFAULT_FOUNDRY_ORIGIN = 'https://foundry.lindstruct.com';

export type PluginView = 'tokens' | 'changes' | 'workspace';

export type CanvasScope = 'selection' | 'subtree' | 'page';

export type ApplyTargetProperty =
  | 'fills'
  | 'add-fill'
  | 'strokes'
  | 'strokeWeight'
  | 'cornerRadius'
  | 'topLeftRadius'
  | 'topRightRadius'
  | 'bottomLeftRadius'
  | 'bottomRightRadius'
  | 'padding'
  | 'paddingX'
  | 'paddingY'
  | 'paddingTop'
  | 'paddingRight'
  | 'paddingBottom'
  | 'paddingLeft'
  | 'itemSpacing'
  | 'counterAxisSpacing'
  | 'width'
  | 'height'
  | 'sizeBoth'
  | 'minWidth'
  | 'maxWidth'
  | 'minHeight'
  | 'maxHeight'
  | 'opacity'
  | 'fontFamily'
  | 'fontWeight'
  | 'fontSize'
  | 'lineHeight'
  | 'letterSpacing'
  | 'textStyle'
  | 'effectStyle'
  | 'fillStyle'
  | 'strokeStyle'
  | 'border'
  | 'strokeStyleToken';

export interface SelectionBinding {
  kind: 'variable' | 'style';
  field: string;
  path: string;
  id: string;
  remote: boolean;
  styleType?: 'TEXT' | 'EFFECT' | 'PAINT';
  variableType?: 'COLOR' | 'FLOAT' | 'STRING' | 'BOOLEAN' | 'TIMING' | 'EASING';
  broken?: boolean;
}

export interface SelectionNode {
  id: string;
  name: string;
  type: string;
  canFill?: boolean;
  canStroke?: boolean;
  canText?: boolean;
  canAutoLayout?: boolean;
  canCornerRadius?: boolean;
  canEffects?: boolean;
  tokens: SelectionBinding[];
}

export interface SwapTokenRequest {
  fromPath: string;
  fromId?: string;
  toPath: string;
  kind: 'variable' | 'style';
  styleType?: 'TEXT' | 'EFFECT' | 'PAINT';
  scope: CanvasScope;
  field?: string;
}

export interface DetachBindingRequest {
  path: string;
  id?: string;
  kind: 'variable' | 'style';
  field?: string;
  scope: CanvasScope;
}

export interface SelectTokenLayersRequest {
  path: string;
  id?: string;
  kind: 'variable' | 'style';
  scope: 'subtree' | 'page';
}

export interface ApplyTokenRequest {
  path: string;
  tokenType: string;
  property: ApplyTargetProperty;
  tokenValue?: unknown;
  includeDescendants: boolean;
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
  target?: ReturnType<typeof parseConnection>;
  incoming: FigmaBundle;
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

export interface ResolvedPreview {
  text: string;
  aliasTarget?: string;
  resolvedText?: string;
  colorHex?: string;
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

export function hex(value: unknown): string {
  if (!isFigmaColor(value)) return displayValue(value);
  return '#' + [value.r, value.g, value.b, value.a].map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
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
