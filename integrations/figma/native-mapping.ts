import { isJsonValue, isRecord, isUnknownArray } from '../../lib/json.ts';
import type { JsonValue } from '../../lib/json.ts';
export interface NativeDestination { name: string; id?: string }
export interface NativeMapping { id: string; collection: NativeDestination; mode: NativeDestination; resolver?: string; resolverId?: string; inputs?: Record<string, JsonValue>; rootFontSize?: number }
export interface NativeOptions { rootFontSize?: number; mappings?: NativeMapping[] }
export interface NativeTarget { mapping: string; token: string; collection: NativeDestination; mode: NativeDestination; origin?: { file: string; parts: string[] } }
const destination = (value: unknown): value is NativeDestination => isRecord(value) && typeof value['name'] === 'string' && !!value['name'].trim() && (value['id'] === undefined || typeof value['id'] === 'string');
const fontSize = (value: unknown) => value === undefined || typeof value === 'number' && Number.isFinite(value) && value > 0;
export const isNativeMapping = (value: unknown): value is NativeMapping => isRecord(value) && typeof value['id'] === 'string' && /^[a-zA-Z0-9_-]+$/u.test(value['id']) && destination(value['collection']) && destination(value['mode']) &&
  (value['resolver'] === undefined || typeof value['resolver'] === 'string') && (value['resolverId'] === undefined || typeof value['resolverId'] === 'string') && (value['inputs'] === undefined || isRecord(value['inputs']) && Object.values(value['inputs']).every(isJsonValue)) && fontSize(value['rootFontSize']);
export const isNativeOptions = (value: unknown): value is NativeOptions => isRecord(value) && fontSize(value['rootFontSize']) && (value['mappings'] === undefined || isUnknownArray(value['mappings']) && value['mappings'].every(isNativeMapping) && new Set(value['mappings'].map(mapping => mapping.id)).size === value['mappings'].length);
export const isNativeTarget = (value: unknown): value is NativeTarget => isRecord(value) && typeof value['mapping'] === 'string' && typeof value['token'] === 'string' && destination(value['collection']) && destination(value['mode']) &&
  (value['origin'] === undefined || isRecord(value['origin']) && typeof value['origin']['file'] === 'string' && isUnknownArray(value['origin']['parts']) && value['origin']['parts'].every(part => typeof part === 'string'));
export const nativeCellPath = (mapping: string, token: string) => mapping + ':' + token;
export const nativeGroup = (target: NativeTarget) => JSON.stringify([target.collection.id ?? target.collection.name, target.token]);

export interface NativeCollectionInfo { id: string; name: string; modes: { modeId: string; name: string }[]; variableCount?: number }
export const isNativeCollections = (value: unknown): value is NativeCollectionInfo[] => isUnknownArray(value) && value.every(collection => isRecord(collection) && typeof collection['id'] === 'string' && typeof collection['name'] === 'string' && isUnknownArray(collection['modes']) && collection['modes'].every(mode => isRecord(mode) && typeof mode['modeId'] === 'string' && typeof mode['name'] === 'string') && (collection['variableCount'] === undefined || typeof collection['variableCount'] === 'number' && Number.isSafeInteger(collection['variableCount']) && collection['variableCount'] >= 0));
