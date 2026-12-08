import { libraryAdapter } from './library-adapter.ts';
import { isCuratedFigmaVariable, variableScopes } from '../integrations/figma/scopes.ts';
import type { FigmaBundle, VariableRow } from '../integrations/figma/contract.ts';
import { isBundle, sameValue } from '../integrations/figma/contract.ts';
import { isAcknowledgement } from '../integrations/figma/merge.ts';
import type { FigmaAcknowledgement } from '../integrations/figma/merge.ts';
import type { MappingChoice, MappingReview } from '../integrations/figma/mapping-review.ts';
import { isMappingChoices } from '../integrations/figma/mapping-review.ts';
import type { NativeTarget, NativeDestination } from '../integrations/figma/native-mapping.ts';
import { nativeGroup } from '../integrations/figma/native-mapping.ts';
import type { JsonValue } from '../lib/json.ts';
import { isJsonValue, isRecord, isUnknownArray } from '../lib/json.ts';
import { hashSubmissionText } from '../integrations/figma/submission.ts';
import { readStored, writeStored } from './storage.ts';
import { sourceNumeric, writeNative } from './native-values.ts';
const groupOwner = 'foundry-native-group', cellOwner = 'foundry-native-cells';
const operation = 'foundry-mapped-operation-head';
const implicit = new WeakMap<FigmaBundle, { collection: NativeDestination; mode: NativeDestination }>();
export const hasMappedVariables = () => figma.root.getPluginData('foundry-mapped-native') === '1';
export function nativeTarget(row: VariableRow, next: FigmaBundle): NativeTarget {
  return row.target ?? { mapping: 'source', token: row.path, collection: implicit.get(next)?.collection ?? { name: next.name + ' · Tokens', ...(figma.root.getPluginData('foundry-native-primary') ? { id: figma.root.getPluginData('foundry-native-primary') } : {}) }, mode: implicit.get(next)?.mode ?? { name: 'Source' } };
}
export function mappedMode(variable: Variable, path: string): string | undefined {
  const text = variable.getPluginData(cellOwner); if (!text) return undefined;
  const cells: unknown = JSON.parse(text);
  if (!isRecord(cells) || !Object.values(cells).every(mode => typeof mode === 'string')) throw new Error('The saved native mode mapping is damaged.');
  return typeof cells[path] === 'string' ? cells[path] : undefined;
}
export async function mappedRows(source: FigmaBundle) {
  const collections = await figma.variables.getLocalVariableCollectionsAsync(), all = await figma.variables.getLocalVariablesAsync();
  const rows = new Map<string, Variable>();
  const paths = new Set(source.variables.map(row => row.path));
  for (const variable of all) {
    const text = variable.getPluginData(cellOwner); if (!text) continue;
    const cells: unknown = JSON.parse(text);
    if (!isRecord(cells) || !Object.values(cells).every(mode => typeof mode === 'string')) throw new Error('The saved native mode mapping is damaged.');
    for (const path of Object.keys(cells)) if (paths.has(path)) {
      if (rows.has(path)) throw new Error('More than one native variable maps ' + path + '. Review its mappings.');
      rows.set(path, variable);
    }
  }
  return { collections, all, rows, collection: collections.find(collection => collection.id === rows.values().next().value?.variableCollectionId) };
}
const fingerprint = (collections: readonly VariableCollection[], variables: readonly Variable[]) => hashSubmissionText(JSON.stringify({ source: figma.root.getPluginData('foundry-snapshot-head'), collections: collections.map(c => ({ id: c.id, name: c.name, modes: c.modes })),
  variables: variables.map(v => ({ id: v.id, name: v.name, type: v.resolvedType, collection: v.variableCollectionId, values: v.valuesByMode, group: v.getPluginData(groupOwner), cells: v.getPluginData(cellOwner) })) }));
function collectionFor(target: NativeTarget, collections: readonly VariableCollection[]) {
  const matches = collections.filter(collection => target.collection.id ? collection.id === target.collection.id : collection.name === target.collection.name);
  if (matches.length > 1) throw new Error('Choose the specific ' + target.collection.name + ' collection before mapping.');
  if (target.collection.id && !matches.length) throw new Error('The selected collection was removed. Choose its replacement.');
  return matches[0];
}
function modeFor(target: NativeTarget, collection: VariableCollection) {
  const mode = collection.modes.find(item => target.mode.id ? item.modeId === target.mode.id : item.name === target.mode.name);
  if (target.mode.id && !mode) throw new Error('The selected mode was removed. Choose its replacement.');
  return mode?.modeId;
}
function groups(next: FigmaBundle) {
  const result = new Map<string, VariableRow[]>();
  for (const row of next.variables) { const key = nativeGroup(nativeTarget(row, next)); result.set(key, [...result.get(key) ?? [], row]); }
  return result;
}
function boundIds(value: unknown): string[] {
  if (isUnknownArray(value)) return value.flatMap(boundIds);
  if (!isRecord(value)) return [];
  return value['type'] === 'VARIABLE_ALIAS' && typeof value['id'] === 'string' ? [value['id']] : Object.values(value).flatMap(boundIds);
}
export async function unmappedModes(rows: ReadonlyMap<string, Variable>) {
  const collections = await figma.variables.getLocalVariableCollectionsAsync();
  return collections.flatMap(collection => {
    const cells = [...rows].filter(([, variable]) => variable.variableCollectionId === collection.id);
    if (!cells.length) return [];
    const mapped = new Set(cells.map(([path, variable]) => mappedMode(variable, path) ?? collection.defaultModeId));
    const modes = collection.modes.filter(mode => !mapped.has(mode.modeId)).map(mode => mode.name);
    return modes.length ? [{ collection: collection.name, modes }] : [];
  });
}
function previewValue(value: unknown, variables: readonly Variable[]): JsonValue {
  if (isRecord(value) && value['type'] === 'VARIABLE_ALIAS' && typeof value['id'] === 'string') return { alias: variables.find(variable => variable.id === value['id'])?.name.replaceAll('/', '.') ?? 'Unmapped reference' };
  if (isRecord(value) && typeof value['r'] === 'number' && typeof value['g'] === 'number' && typeof value['b'] === 'number') return { r: value['r'], g: value['g'], b: value['b'], a: typeof value['a'] === 'number' ? value['a'] : 1 };
  return isJsonValue(value) ? value : null;
}
export async function prepareMapping(next: FigmaBundle, preferredVariables?: Readonly<Record<string, string>>): Promise<MappingReview> {
  const collections = await figma.variables.getLocalVariableCollectionsAsync(), variables = await figma.variables.getLocalVariablesAsync();
  if (!next.variables.some(row => row.target)) {
    const primary = collections.find(collection => collection.id === figma.root.getPluginData('foundry-native-primary'));
    const owned = collections.filter(collection => collection.getPluginData('foundry-collection') === '1');
    const scores = collections.map(collection => ({ collection, score: next.variables.filter(row => variables.some(variable => variable.variableCollectionId === collection.id && variable.name === row.name)).length })).toSorted((a, b) => b.score - a.score);
    const best = scores[0];
    const collection = primary ?? (owned.length === 1 ? owned[0] : undefined) ?? (best && best.score > 0 && best.score !== scores[1]?.score ? best.collection : undefined);
    const mode = collection?.modes.find(item => item.modeId === collection.defaultModeId);
    if (collection && mode) implicit.set(next, { collection: { id: collection.id, name: collection.name }, mode: { id: mode.modeId, name: mode.name } });
  }
  const replacements = next.variables.some(row => { const target = nativeTarget(row, next), collection = collectionFor(target, collections);
    return variables.some(variable => variable.variableCollectionId === collection?.id && variable.name === row.name && variable.resolvedType !== row.type); });
  if (replacements) await figma.loadAllPagesAsync();
  const nodes = replacements ? figma.root.findAll(node => 'boundVariables' in node) : [];
  return { id: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2), fingerprint: fingerprint(collections, variables), unmapped: collections.flatMap(collection => {
    const destinations = next.variables.filter(row => collectionFor(nativeTarget(row, next), collections)?.id === collection.id).map(row => modeFor(nativeTarget(row, next), collection));
    if (!destinations.length) return []; const modes = collection.modes.filter(mode => !destinations.includes(mode.modeId)).map(mode => mode.name);
    return modes.length ? [{ collection: collection.name, modes }] : [];
  }), groups: [...groups(next)].map(([key, rows]) => {
    const row = rows[0]; if (!row) throw new Error('The mapping has no source value.');
    const target = nativeTarget(row, next), collection = collectionFor(target, collections);
    for (const cell of rows) if (cell.type !== row.type) throw new Error('Choose separate collections for different native types of ' + target.token + '.');
    const preferredId = preferredVariables?.[key];
    const matching = variables.filter(variable => variable.variableCollectionId === collection?.id && (variable.getPluginData(groupOwner) === key || variable.name === row.name || Boolean(preferredId && variable.id === preferredId)));
    const candidates = matching.filter(variable => variable.resolvedType === row.type);
    const owned = candidates.find(variable => variable.getPluginData(groupOwner) === key && rows.some(cell => mappedMode(variable, cell.path) !== undefined));
    const preferred = preferredId ? candidates.find(variable => variable.id === preferredId) : undefined;
    const selected = owned ?? preferred ?? (candidates.length === 1 ? candidates[0] : undefined);
    return { key, token: target.token, type: row.type, collection: target.collection.name, modes: rows.map(cell => nativeTarget(cell, next).mode.name),
      values: rows.map(cell => { const destination = nativeTarget(cell, next), mode = collection ? modeFor(destination, collection) : undefined;
        const before = selected && mode ? selected.valuesByMode[mode] : undefined;
        const nativeUnit = cell.scale && cell.unit === 'rem' ? 'px' : cell.type === 'TIMING' ? 's' : cell.unit;
        return { path: cell.path, mode: destination.mode.name, before: previewValue(before, variables), after: cell.before, ...(nativeUnit ? { nativeUnit } : {}) }; }),
      candidates: candidates.map(variable => ({ id: variable.id, name: variable.name, values: rows.map(cell => {
        const mode = collection ? modeFor(nativeTarget(cell, next), collection) : undefined; const value: unknown = mode ? variable.valuesByMode[mode] : undefined;
        const aliasId = isRecord(value) && value['type'] === 'VARIABLE_ALIAS' && typeof value['id'] === 'string' ? value['id'] : undefined;
        return { path: cell.path, value: previewValue(value, variables), ...(aliasId ? { aliasId } : {}) };
      }) })), selected: selected?.id ?? '',
      retained: matching.filter(variable => variable.resolvedType !== row.type).map(variable => ({ id: variable.id, type: variable.resolvedType,
        bindings: nodes.filter(node => 'boundVariables' in node && boundIds(node.boundVariables).includes(variable.id)).length,
        aliases: variables.reduce((count, item) => count + Object.values(item.valuesByMode).filter(value => boundIds(value).includes(variable.id)).length, 0) })) };
  }) };
}
interface MappingJournal { next: FigmaBundle; choices: MappingChoice[]; before: Record<string, unknown>; sourceBase?: FigmaBundle; receipt?: FigmaAcknowledgement; sourceEdit?: boolean; workspace?: string }
const isJournal = (value: unknown): value is MappingJournal => isRecord(value) && isBundle(value['next']) && isMappingChoices(value['choices']) && isRecord(value['before']) && (value['sourceBase'] === undefined || isBundle(value['sourceBase'])) && (value['receipt'] === undefined || isAcknowledgement(value['receipt'])) && (value['sourceEdit'] === undefined || typeof value['sourceEdit'] === 'boolean') && (value['workspace'] === undefined || typeof value['workspace'] === 'string');
const yieldBatch = () => new Promise<void>(resolve => { setTimeout(resolve, 0); });
async function runInBatches<T>(items: readonly T[], size: number, step: (batch: readonly T[], done: number) => void, start = 0): Promise<void> {
  if (start >= items.length) return;
  const batch = items.slice(start, start + size);
  step(batch, Math.min(start + batch.length, items.length));
  if (start + size >= items.length) return;
  await yieldBatch();
  return runInBatches(items, size, step, start + size);
}
export const mappingJournal = () => readStored(figma.root, operation, isJournal);
export async function applyMapping(next: FigmaBundle, review: MappingReview, choices: MappingChoice[], sourceBase?: FigmaBundle, resume = false, receipt?: FigmaAcknowledgement, sourceEdit = false, workspace?: string, onProgress?: (progress: { message: string; done: number; total: number }) => void) {
  let collections = await figma.variables.getLocalVariableCollectionsAsync(), variables = await figma.variables.getLocalVariablesAsync();
  if (!resume && fingerprint(collections, variables) !== review.fingerprint) throw new Error('Figma changed during mapping review. Review its current variables before applying.');
  const plan = groups(next);
  if (choices.length !== plan.size || new Set(choices.map(choice => choice.group)).size !== choices.length || choices.some(choice => !plan.has(choice.group))) throw new Error('Choose one native variable for each mapping.');
  const selected = choices.map(choice => choice.variable).filter(Boolean);
  if (new Set(selected).size !== selected.length) throw new Error('Each source token needs a distinct native variable.');
  for (const choice of choices) {
    const row = plan.get(choice.group)?.[0], variable = variables.find(item => item.id === choice.variable);
    if (!row) throw new Error('The reviewed source mapping changed.');
    if (choice.keep?.length && (!choice.variable || new Set(choice.keep).size !== choice.keep.length || choice.keep.some(path => !plan.get(choice.group)?.some(cell => cell.path === path)))) throw new Error('Review the chosen native values before applying them.');
    for (const path of choice.keep ?? []) {
      const reviewed = review.groups.find(group => group.key === choice.group)?.candidates.find(candidate => candidate.id === choice.variable)?.values.find(value => value.path === path);
      if (!reviewed || reviewed.value === null || reviewed.aliasId && !selected.includes(reviewed.aliasId)) throw new Error('This Figma reference needs a mapped source variable. Choose its destination or use the source value.');
    }
    const collection = collectionFor(nativeTarget(row, next), collections);
    if (choice.variable && (!variable || variable.resolvedType !== row.type || variable.variableCollectionId !== collection?.id)) throw new Error('The chosen variable no longer matches this mapping.');
    if (!resume && !review.groups.some(group => group.key === choice.group && (!choice.variable || group.candidates.some(candidate => candidate.id === choice.variable)))) throw new Error('Review the Figma variable before adopting it.');
  }
  const saved = resume ? mappingJournal() : undefined;
  const before: Record<string, unknown> = saved?.before ?? Object.fromEntries(variables.flatMap(variable => Object.entries(variable.valuesByMode).map(([mode, value]) => [JSON.stringify([variable.id, mode]), value])));
  const journal: MappingJournal = { next, choices, before, ...(sourceBase ? { sourceBase } : {}), ...(receipt ? { receipt } : {}), ...(sourceEdit ? { sourceEdit } : {}), ...(workspace !== undefined ? { workspace } : {}) };
  writeStored(figma.root, operation, journal);
  figma.commitUndo();
  const cells = new Map<string, { variable: Variable; mode: string; scale: number }>();
  const planEntries = [...plan];
  const totalSteps = planEntries.length + next.variables.length;
  await runInBatches(planEntries, 100, (batch, prepared) => {
    for (const [key, rows] of batch) {
      const row = rows[0]; if (!row) continue;
      const target = nativeTarget(row, next);
      let collection = collectionFor(target, collections), created = false;
      if (!collection) { collection = figma.variables.createVariableCollection(target.collection.name); collections = collections.includes(collection) ? collections : [...collections, collection]; created = true; }
      collection.setPluginData('foundry-collection', '1');
      if (!figma.root.getPluginData('foundry-native-primary')) figma.root.setPluginData('foundry-native-primary', collection.id);
      const choice = choices.find(item => item.group === key);
      let variable = variables.find(item => item.id === choice?.variable);
      for (const retired of variables.filter(item => item.variableCollectionId === collection.id && item.name === row.name && item.resolvedType !== row.type)) { retired.setPluginData('foundry-retired-name', row.name); retired.name = row.name + '/Previous ' + retired.resolvedType + ' ' + retired.id; retired.hiddenFromPublishing = true; }
      if (!variable) { variable = figma.variables.createVariable(row.name, collection, row.type); variable.setPluginData('foundry-native-initial', JSON.stringify({ revision: next.revision, values: variable.valuesByMode })); variables = variables.includes(variable) ? variables : [...variables, variable]; }
      variable.setPluginData(groupOwner, key);
      const mapped: Record<string, string> = {};
      for (const cell of rows) {
        const destination = nativeTarget(cell, next); let mode = modeFor(destination, collection);
        if (!mode && created) { mode = collection.defaultModeId; collection.renameMode(mode, destination.mode.name); created = false; }
        if (!mode) mode = collection.addMode(destination.mode.name);
        mapped[cell.path] = mode;
        const rawKey = JSON.stringify([variable.id, mode]);
        if (!Object.hasOwn(before, rawKey)) {
          const initial: unknown = JSON.parse(variable.getPluginData('foundry-native-initial') || 'null');
          before[rawKey] = resume ? isRecord(initial) && initial['revision'] === next.revision && isRecord(initial['values']) ? initial['values'][mode] ?? null : null : variable.valuesByMode[mode] ?? null;
        }
        cells.set(cell.path, { variable, mode, scale: cell.scale ?? (cell.type === 'TIMING' ? cell.unit === 'ms' ? 0.001 : 1 : cell.type === 'EASING' ? 1 : libraryAdapter?.numberScale?.(nativeTarget(cell, next).token) ?? 1) });
      }
      variable.hiddenFromPublishing = !isCuratedFigmaVariable(target.token);
      if (row.type !== 'TIMING' && row.type !== 'EASING') variable.scopes = variableScopes({ ...row, path: target.token });
      variable.name = row.name; variable.description = row.description + '\nSource: ' + row.file + ' · ' + target.token;
      variable.setPluginData(cellOwner, JSON.stringify(mapped));
      variable.setPluginData('foundry-token-path', '');
    }
    onProgress?.({ message: `Preparing variables: ${prepared} / ${planEntries.length}`, done: prepared, total: totalSteps });
  });
  writeStored(figma.root, operation, journal);
  await runInBatches(next.variables, 100, (batch, applied) => {
    for (const row of batch) {
      const cell = cells.get(row.path); if (!cell) throw new Error('The destination variable is unavailable.');
      const alias = row.alias ? cells.get(row.alias)?.variable : undefined;
      if (row.alias && !alias) throw new Error('The alias destination is unavailable: ' + row.name);
      const value = alias ? figma.variables.createVariableAlias(alias) : row.value;
      const rawDesired = typeof value === 'number' ? Math.fround(value * cell.scale) : value;
      const rawBefore = before[JSON.stringify([cell.variable.id, cell.mode])], current = cell.variable.valuesByMode[cell.mode];
      if (current !== undefined && rawBefore !== undefined && !sameValue(current, rawBefore) && !sameValue(current, rawDesired)) throw new Error('A Figma variable value changed during mapping. Review it before resuming: ' + row.name);
      const keep = choices.find(choice => choice.group === nativeGroup(nativeTarget(row, next)))?.keep?.includes(row.path);
      if (keep) {
        if (typeof current === 'number') writeNative(cell.variable, cell.mode, sourceNumeric(current, cell.scale), cell.scale);
      } else writeNative(cell.variable, cell.mode, value, cell.scale);
    }
    onProgress?.({ message: `Applying values: ${applied} / ${next.variables.length}`, done: planEntries.length + applied, total: totalSteps });
  });
  for (const variable of variables) if (variable.getPluginData(groupOwner) && ![...cells.values()].some(cell => cell.variable.id === variable.id)) {
    variable.hiddenFromPublishing = true;
    variable.description = 'Kept for existing bindings.\n' + variable.description;
    variable.setPluginData(cellOwner, ''); variable.setPluginData(groupOwner, '');
  }
  const resolved = (target: NativeTarget): NativeTarget => {
    const collection = collectionFor(target, collections);
    const mode = collection?.modes.find(item => item.modeId === modeFor(target, collection));
    return collection && mode ? { ...target, collection: { id: collection.id, name: collection.name }, mode: { id: mode.modeId, name: mode.name } } : target;
  };
  journal.next = { ...next,
    ...(next.nativeOptions?.mappings ? { nativeOptions: { ...next.nativeOptions, mappings: next.nativeOptions.mappings.map(mapping => {
      const target = resolved({ mapping: mapping.id, token: '', collection: mapping.collection, mode: mapping.mode });
      return { ...mapping, collection: target.collection, mode: target.mode };
    }) } } : {}),
    variables: next.variables.map(row => row.target ? { ...row, target: resolved(row.target) } : row) };
  for (const row of journal.next.variables) { const cell = cells.get(row.path); if (cell) cell.variable.setPluginData(groupOwner, nativeGroup(nativeTarget(row, journal.next))); }
  writeStored(figma.root, operation, journal);
  figma.root.setPluginData('foundry-mapped-native', '1');
  return journal;
}
export function finishMapping() { figma.root.setPluginData(operation, ''); }
