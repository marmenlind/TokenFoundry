import { isRecord, isUnknownArray } from '../../lib/json.ts';
import { isLocalValue } from './merge.ts';
import type { LocalValue } from './merge.ts';

export interface VariableAdoption { path: string; variable: string; keep: 'source' | 'figma' }
export interface VariableCandidate { id: string; name: string; value?: LocalValue; problem?: string }
export interface VariableReconciliation {
  id: string;
  collection: string;
  rows: { path: string; name: string; source: LocalValue; candidates: VariableCandidate[]; problem?: string }[];
  message?: string;
}
export const isVariableAdoption = (value: unknown): value is VariableAdoption => isRecord(value) &&
  typeof value['path'] === 'string' && typeof value['variable'] === 'string' && ['source', 'figma'].includes(String(value['keep']));
export const isVariableReconciliation = (value: unknown): value is VariableReconciliation => isRecord(value) &&
  typeof value['id'] === 'string' && typeof value['collection'] === 'string' &&
  (value['message'] === undefined || typeof value['message'] === 'string') && isUnknownArray(value['rows']) && value['rows'].every(row =>
    isRecord(row) && typeof row['path'] === 'string' && typeof row['name'] === 'string' && isLocalValue(row['source']) &&
    (row['problem'] === undefined || typeof row['problem'] === 'string') && isUnknownArray(row['candidates']) && row['candidates'].every(item =>
      isRecord(item) && typeof item['id'] === 'string' && typeof item['name'] === 'string' &&
      (item['value'] === undefined || isLocalValue(item['value'])) && (item['problem'] === undefined || typeof item['problem'] === 'string')));
