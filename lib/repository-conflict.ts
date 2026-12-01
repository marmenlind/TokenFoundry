import { isJsonValue, isRecord, isUnknownArray } from './json.ts';
import type { JsonValue } from './json.ts';
type Value = JsonValue | undefined;
export interface RepositoryConflict {
  id: string; file: string; parts: string[]; kind: 'value' | 'file';
  before: Value; draft: Value; repository: Value;
}
export const isRepositoryConflict = (value: unknown): value is RepositoryConflict => isRecord(value) && typeof value['id'] === 'string' && typeof value['file'] === 'string' &&
  (value['kind'] === 'file' || value['kind'] === 'value') && isUnknownArray(value['parts']) && value['parts'].every(part => typeof part === 'string') &&
  ['before', 'draft', 'repository'].every(key => value[key] === undefined || isJsonValue(value[key]));

