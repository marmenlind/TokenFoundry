import type { JsonValue } from '../../lib/json.ts';
import { isJsonValue, isRecord, isUnknownArray } from '../../lib/json.ts';
export interface MappingChoice { group: string; variable: string; keep?: string[] }
export interface MappingReview {
  id: string; fingerprint: string; unmapped: { collection: string; modes: string[] }[];
  groups: { key: string; token: string; type: string; collection: string; modes: string[];
    values: { path: string; mode: string; before: JsonValue; after: JsonValue; nativeUnit?: string }[];
    candidates: { id: string; name: string; values: { path: string; value: JsonValue; aliasId?: string }[] }[]; selected: string; retained: { id: string; type: string; bindings: number; aliases: number }[] }[];
}
export const isMappingChoices = (value: unknown): value is MappingChoice[] => isUnknownArray(value) && value.every(choice => isRecord(choice) && typeof choice['group'] === 'string' && typeof choice['variable'] === 'string' && (choice['keep'] === undefined || isUnknownArray(choice['keep']) && choice['keep'].every(path => typeof path === 'string')));
export const isMappingReview = (value: unknown): value is MappingReview => isRecord(value) && typeof value['id'] === 'string' && typeof value['fingerprint'] === 'string' && isUnknownArray(value['unmapped']) && value['unmapped'].every(item => isRecord(item) && typeof item['collection'] === 'string' && isUnknownArray(item['modes']) && item['modes'].every(mode => typeof mode === 'string')) && isUnknownArray(value['groups']) && value['groups'].every(group => isRecord(group) &&
  ['key', 'token', 'type', 'collection', 'selected'].every(key => typeof group[key] === 'string') && isUnknownArray(group['modes']) && group['modes'].every(mode => typeof mode === 'string') &&
  isUnknownArray(group['values']) && group['values'].every(item => isRecord(item) && typeof item['path'] === 'string' && typeof item['mode'] === 'string' && isJsonValue(item['before']) && isJsonValue(item['after']) && (item['nativeUnit'] === undefined || typeof item['nativeUnit'] === 'string')) &&
  isUnknownArray(group['candidates']) && group['candidates'].every(candidate => isRecord(candidate) && typeof candidate['id'] === 'string' && typeof candidate['name'] === 'string' && isUnknownArray(candidate['values']) && candidate['values'].every(item => isRecord(item) && typeof item['path'] === 'string' && isJsonValue(item['value']) && (item['aliasId'] === undefined || typeof item['aliasId'] === 'string'))) &&
  isUnknownArray(group['retained']) && group['retained'].every(item => isRecord(item) && typeof item['id'] === 'string' && typeof item['type'] === 'string' && typeof item['bindings'] === 'number' && typeof item['aliases'] === 'number'));
