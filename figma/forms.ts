import { isVariableRow, sameSourceValue } from '../integrations/figma/contract.ts';
import type { VariableRow } from '../integrations/figma/contract.ts';
import { isLocalValue } from '../integrations/figma/merge.ts';
import type { LocalValue } from '../integrations/figma/merge.ts';
import { isRecord, isUnknownArray } from '../lib/json.ts';
import { FormStore } from './form-store.ts';
import type { ConnectionStorage } from './connection.ts';

export interface TokenForm {
  row: VariableRow; before: LocalValue; revision: string; kind: 'value' | 'alias'; text: string;
}
export const isTokenForm = (value: unknown): value is TokenForm => isRecord(value) && isVariableRow(value['row']) && isLocalValue(value['before']) &&
  typeof value['revision'] === 'string' && /^[a-f0-9]{64}$/u.test(value['revision']) &&
  (value['kind'] === 'value' || value['kind'] === 'alias') && typeof value['text'] === 'string';
export const isTokenFormEntries = (value: unknown): value is TokenForm[] => isUnknownArray(value) && value.every(isTokenForm);
export const isTokenForms = (value: unknown): value is TokenForm[] => isTokenFormEntries(value) && new Set(value.map(form => form.row.path)).size === value.length;
export function splitTokenForms(entries: readonly TokenForm[]) {
  const groups = new Map<string, TokenForm[]>();
  for (const form of entries) {
    const group = groups.get(form.row.path) ?? [];
    if (!group.some(previous => sameSourceValue(previous, form))) group.push(form);
    groups.set(form.row.path, group);
  }
  return { forms: [...groups.values()].filter(group => group.length === 1).flat(), conflicts: [...groups.values()].filter(group => group.length > 1).flat() };
}
export const tokenFormsCopy = (forms: TokenForm[]) => JSON.stringify({ format: 'token-foundry/token-forms', version: 1, forms }, null, 2);
export function readTokenFormsCopy(text: string): TokenForm[] {
  const copy: unknown = JSON.parse(text);
  if (!isRecord(copy) || copy['format'] !== 'token-foundry/token-forms' || copy['version'] !== 1 || !isTokenFormEntries(copy['forms'])) throw new Error('Choose a Foundry token edit copy.');
  return copy['forms'];
}
const stores = new WeakMap<ConnectionStorage, FormStore<TokenForm>>();
function store(figma: ConnectionStorage) { let value = stores.get(figma); if (!value) { value = new FormStore('token-forms', isTokenFormEntries, entries => { const split = splitTokenForms(entries); return [...split.forms, ...split.conflicts]; }); stores.set(figma, value); } return value; }
export const restoreTokenForms = (figma: ConnectionStorage) => store(figma).restore(figma);
export const saveTokenForms = (figma: ConnectionStorage, forms: TokenForm[]) => store(figma).save(figma, forms);
