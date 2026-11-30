import type { JsonValue } from '../../lib/json.ts';
import { isJsonValue, isRecord, isUnknownArray } from '../../lib/json.ts';
export interface MappingChoice { group: string; variable: string; keep?: string[] }
export interface MappingReview {
  id: string; fingerprint: string;
  groups: { key: string; token: string; type: string; collection: string; modes: string[];
    values: { path: string; mode: string; before: JsonValue; after: JsonValue }[];
    candidates: { id: string; name: string }[]; selected: string; retained: { id: string; type: string; bindings: number; aliases: number }[] }[];
}
export const isMappingChoices = (value: unknown): value is MappingChoice[] => isUnknownArray(value) && value.every(choice => isRecord(choice) && typeof choice['group'] === 'string' && typeof choice['variable'] === 'string' && (choice['keep'] === undefined || isUnknownArray(choice['keep']) && choice['keep'].every(path => typeof path === 'string')));
export const isMappingReview = (value: unknown): value is MappingReview => isRecord(value) && typeof value['id'] === 'string' && typeof value['fingerprint'] === 'string' && isUnknownArray(value['groups']) && value['groups'].every(group => isRecord(group) &&
  ['key', 'token', 'type', 'collection', 'selected'].every(key => typeof group[key] === 'string') && isUnknownArray(group['modes']) && group['modes'].every(mode => typeof mode === 'string') &&
  isUnknownArray(group['values']) && group['values'].every(item => isRecord(item) && typeof item['path'] === 'string' && typeof item['mode'] === 'string' && isJsonValue(item['before']) && isJsonValue(item['after'])) &&
  isUnknownArray(group['candidates']) && group['candidates'].every(candidate => isRecord(candidate) && typeof candidate['id'] === 'string' && typeof candidate['name'] === 'string') &&
  isUnknownArray(group['retained']) && group['retained'].every(item => isRecord(item) && typeof item['id'] === 'string' && typeof item['type'] === 'string' && typeof item['bindings'] === 'number' && typeof item['aliases'] === 'number'));
