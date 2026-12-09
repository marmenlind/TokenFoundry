import type { TokenVariableScope } from '../integrations/figma/scopes.ts';
import { isValidVariableScope } from '../integrations/figma/scopes.ts';
import { isJsonValue, isRecord, isUnknownArray } from '../lib/json.ts';
import type { JsonValue } from '../lib/json.ts';
import { isDraft } from '../lib/draft.ts';
import type { Draft } from '../lib/draft.ts';
import { FormStore } from './form-store.ts';
import type { ConnectionStorage } from './connection.ts';

export interface FigmaExtensionDraft {
  scopes?: TokenVariableScope[];
  hiddenFromPublishing?: boolean;
}

export interface SourceTarget { file: string; path: string; id?: string; type?: string; before: JsonValue; parts?: string[]; definition?: boolean; tokenParts?: string[] }
export interface SourceOpenRequest { id: number; native?: string; file?: string; target?: SourceTarget; form?: SourceForm }
export interface SourceForm { key: string; target: SourceTarget; action: 'edit' | 'override' | 'restore' | 'reference' | 'replace' | 'file' | 'create'; draft: Draft; figmaExtensions?: FigmaExtensionDraft }

function isFigmaExtensionDraft(value: unknown): value is FigmaExtensionDraft {
  return isRecord(value) &&
    (value['scopes'] === undefined || (isUnknownArray(value['scopes']) && value['scopes'].every(isValidVariableScope))) &&
    (value['hiddenFromPublishing'] === undefined || typeof value['hiddenFromPublishing'] === 'boolean');
}

export const isSourceTarget = (value: unknown): value is SourceTarget => isRecord(value) && typeof value['file'] === 'string' && typeof value['path'] === 'string' && isJsonValue(value['before']) &&
  (value['id'] === undefined || typeof value['id'] === 'string') && (value['type'] === undefined || typeof value['type'] === 'string') &&
  (value['definition'] === undefined || typeof value['definition'] === 'boolean') &&
  (value['tokenParts'] === undefined || isUnknownArray(value['tokenParts']) && value['tokenParts'].every(part => typeof part === 'string')) &&
  (value['parts'] === undefined || isUnknownArray(value['parts']) && value['parts'].every(part => typeof part === 'string'));
export const isSourceForms = (value: unknown): value is SourceForm[] => isUnknownArray(value) && value.every(form => isRecord(form) && typeof form['key'] === 'string' && isSourceTarget(form['target']) &&
  typeof form['action'] === 'string' && ['edit', 'override', 'restore', 'reference', 'replace', 'file', 'create'].includes(form['action']) && isDraft(form['draft']) &&
  (form['figmaExtensions'] === undefined || isFigmaExtensionDraft(form['figmaExtensions'])));
const stores = new WeakMap<ConnectionStorage, FormStore<SourceForm>>();
function store(figma: ConnectionStorage) {
  let value = stores.get(figma);
  if (!value) { value = new FormStore('source-forms', isSourceForms, forms => [...new Map(forms.map(form => [JSON.stringify(form), form])).values()]); stores.set(figma, value); }
  return value;
}
export const restoreSourceForms = (figma: ConnectionStorage) => store(figma).restore(figma);
export const saveSourceForms = (figma: ConnectionStorage, forms: SourceForm[]) => store(figma).save(figma, forms);
