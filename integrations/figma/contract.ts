import { isNativeOptions, isNativeTarget } from './native-mapping.ts';
import type { NativeOptions, NativeTarget } from './native-mapping.ts';
import { isValidVariableScope, type TokenVariableScope } from './scopes.ts';
import { isJsonValue, isRecord, isUnknownArray } from '../../lib/json.ts';
import type { JsonValue } from '../../lib/json.ts';
import { isFigmaEasing, isCubicEasing } from './easing.ts';
import type { FigmaEasing } from './easing.ts';
import { validProjectPath } from '../../lib/project-path.ts';

export interface SourceFile { path: string; text: string }
export interface FigmaColor { r: number; g: number; b: number; a: number }
export type FigmaValue = number | string | boolean | FigmaColor | FigmaEasing;
export interface VariableRow {
  path: string;
  name: string;
  file: string;
  files?: string[];
  description: string;
  type: 'COLOR' | 'FLOAT' | 'STRING' | 'BOOLEAN' | 'TIMING' | 'EASING';
  sourceType: string;
  before: JsonValue;
  resolvedSource?: JsonValue;
  value: FigmaValue;
  alias?: string;
  unit?: string;
  editable: boolean;
  target?: NativeTarget;
  projection?: 'exact' | 'approximate';
  projectionReason?: string;
  scale?: number;
  scopes?: TokenVariableScope[];
  hiddenFromPublishing?: boolean;
}
export interface StyleRow {
  path: string;
  name: string;
  file: string;
  description: string;
  sourceType: 'typography' | 'shadow' | 'gradient';
  styleType: 'TEXT' | 'EFFECT' | 'PAINT';
  hiddenFromPublishing?: boolean;
  value: JsonValue;
  bindings?: Record<string, string>;
  rootFontSize?: number;
}
export interface FigmaBundle {
  format: 'token-foundry/figma';
  version: 1;
  name: string;
  nativeOptions?: NativeOptions;
  revision: string;
  files: SourceFile[];
  variables: VariableRow[];
  styles?: StyleRow[];
  unsupported: { path: string; reason: string }[];
}
export interface TokenProposal {
  schemaVersion: 1;
  sourceRevision: string;
  submissionId?: string;
  acknowledgedReceipt?: string;
  workspaceId?: string;
  intentId?: string;
  intentSequence?: number;
  changes: { path: string; before: JsonValue; after: JsonValue; source?: { file: string; id?: string } }[];
}
export const maximumBytes = 8 * 1024 * 1024;
export function sourceFiles(value: unknown): value is SourceFile[] {
  return isUnknownArray(value) && value.length > 0 && value.length <= 200 && value.every(file =>
    isRecord(file) && typeof file['path'] === 'string' && !!file['path'] && typeof file['text'] === 'string');
}
export function sourceSnapshot(value: unknown): value is { name: string; files: SourceFile[] } {
  return isRecord(value) && typeof value['name'] === 'string' && sourceFiles(value['files']);
}
function compare(a: unknown, b: unknown, nativeFloats: boolean): boolean {
  const normalize = (value: unknown): unknown => {
    if (typeof value === 'number') return nativeFloats ? Math.fround(value) : value;
    if (Array.isArray(value)) return value.map(normalize);
    if (isRecord(value)) return Object.fromEntries(Object.keys(value).toSorted().map(key => [key, normalize(value[key])]));
    return value;
  };
  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
}
export const sameValue = (a: unknown, b: unknown): boolean => compare(a, b, true);
export const sameSourceValue = (a: unknown, b: unknown): boolean => compare(a, b, false);
// Local numbers have already been normalized at the native boundary. Rounding
// them again in source units can hide distinct percentage-variable values.
export const sameLocalValue = (a: unknown, b: unknown): boolean => typeof a === 'number' && typeof b === 'number' ? a === b :
  isFigmaEasing(a) || isFigmaEasing(b) ? sameSourceValue(a, b) : sameValue(a, b);

export function isFigmaValue(value: unknown): value is FigmaValue {
  return typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value) ||
    isFigmaColor(value) || isFigmaEasing(value);
}
export const isFigmaColor = (value: unknown): value is FigmaColor => isRecord(value) && ['r', 'g', 'b', 'a'].every(key => typeof value[key] === 'number' && value[key] >= 0 && value[key] <= 1);
export function matchesVariableType(type: VariableRow['type'], value: unknown): value is FigmaValue {
  return type === 'COLOR' ? isFigmaColor(value) : type === 'EASING' ? isFigmaEasing(value) : type === 'BOOLEAN' ? typeof value === 'boolean' :
    type === 'STRING' ? typeof value === 'string' : typeof value === 'number' && Number.isFinite(value);
}
export function isVariableRow(value: unknown): value is VariableRow {
  return isRecord(value) && ['path', 'name', 'file', 'description', 'sourceType'].every(key => typeof value[key] === 'string') &&
    (value['files'] === undefined || isUnknownArray(value['files']) && value['files'].length > 0 && value['files'].every(file => typeof file === 'string')) &&
    typeof value['type'] === 'string' && ['COLOR', 'FLOAT', 'STRING', 'BOOLEAN', 'TIMING', 'EASING'].includes(value['type']) && isFigmaValue(value['value']) &&
    (value['type'] !== 'TIMING' || typeof value['value'] === 'number' && value['value'] >= 0 && value['sourceType'] === 'duration' && ['ms', 's'].includes(String(value['unit']))) &&
    (value['type'] !== 'EASING' || value['sourceType'] === 'cubicBezier' && isCubicEasing(value['value'])) &&
    isJsonValue(value['before']) && (value['resolvedSource'] === undefined || isJsonValue(value['resolvedSource'])) && typeof value['editable'] === 'boolean' &&
    (value['target'] === undefined || isNativeTarget(value['target'])) &&
    (value['projection'] === undefined || value['projection'] === 'exact' || value['projection'] === 'approximate') &&
    (value['projectionReason'] === undefined || typeof value['projectionReason'] === 'string') &&
    (value['scale'] === undefined || typeof value['scale'] === 'number' && Number.isFinite(value['scale']) && value['scale'] > 0) &&
    (value['scopes'] === undefined || isUnknownArray(value['scopes']) && value['scopes'].every(isValidVariableScope)) &&
    (value['hiddenFromPublishing'] === undefined || typeof value['hiddenFromPublishing'] === 'boolean') &&
    (value['alias'] === undefined || typeof value['alias'] === 'string') && (value['unit'] === undefined || typeof value['unit'] === 'string');
}
export function isStyleRow(value: unknown): value is StyleRow {
  return isRecord(value) &&
    ['path', 'name', 'file', 'description'].every(key => typeof value[key] === 'string') &&
    (value['sourceType'] === 'typography' && value['styleType'] === 'TEXT' ||
      value['sourceType'] === 'shadow' && value['styleType'] === 'EFFECT' ||
      value['sourceType'] === 'gradient' && value['styleType'] === 'PAINT') &&
    (value['hiddenFromPublishing'] === undefined || typeof value['hiddenFromPublishing'] === 'boolean') &&
    isJsonValue(value['value']) &&
    (value['bindings'] === undefined || isRecord(value['bindings']) && Object.values(value['bindings']).every(item => typeof item === 'string')) &&
    (value['rootFontSize'] === undefined || typeof value['rootFontSize'] === 'number' && Number.isFinite(value['rootFontSize']) && value['rootFontSize'] > 0);
}
export function isBundle(value: unknown): value is FigmaBundle {
  return isRecord(value) && typeof value['name'] === 'string' && sourceFiles(value['files']) && value['format'] === 'token-foundry/figma' && value['version'] === 1 &&
    typeof value['revision'] === 'string' && /^[a-f0-9]{64}$/u.test(value['revision']) &&
    (value['nativeOptions'] === undefined || isNativeOptions(value['nativeOptions'])) &&
    isUnknownArray(value['variables']) && value['variables'].every(isVariableRow) &&
    (value['styles'] === undefined || isUnknownArray(value['styles']) && value['styles'].every(isStyleRow)) &&
    isUnknownArray(value['unsupported']) && value['unsupported'].every(row => isRecord(row) && typeof row['path'] === 'string' && typeof row['reason'] === 'string');
}
export function isTokenProposal(value: unknown): value is TokenProposal {
  return isRecord(value) && value['schemaVersion'] === 1 && typeof value['sourceRevision'] === 'string' &&
    (value['intentId'] === undefined && value['intentSequence'] === undefined || typeof value['intentId'] === 'string' && /^[a-f0-9]{64}$/u.test(value['intentId']) && typeof value['intentSequence'] === 'number' && Number.isSafeInteger(value['intentSequence']) && value['intentSequence'] > 0) &&
    /^[a-f0-9]{64}$/u.test(value['sourceRevision']) && (value['submissionId'] === undefined || typeof value['submissionId'] === 'string' && /^[a-f0-9]{64}$/u.test(value['submissionId']) && typeof value['acknowledgedReceipt'] === 'string' && typeof value['workspaceId'] === 'string') &&
    (value['acknowledgedReceipt'] === undefined || typeof value['acknowledgedReceipt'] === 'string') && isUnknownArray(value['changes']) &&
    value['changes'].every(row => isRecord(row) && typeof row['path'] === 'string' && isJsonValue(row['before']) && isJsonValue(row['after']) &&
      (row['source'] === undefined || isRecord(row['source']) && typeof row['source']['file'] === 'string' && validProjectPath(row['source']['file']) &&
        (row['source']['id'] === undefined || typeof row['source']['id'] === 'string') && (row['before'] === null || typeof row['before'] === 'string') && (row['after'] === null || typeof row['after'] === 'string')));
}
