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
import { readStored, writeStoredAsync } from './storage.ts';
import { sourceNumeric, writeNative } from './native-values.ts';
const groupOwner = 'foundry-native-group', cellOwner = 'foundry-native-cells';
const operation = 'foundry-mapped-operation-head';
const implicit = new WeakMap<FigmaBundle, { collection: NativeDestination; mode: NativeDestination }>();
export const hasMappedVariables = () => figma.root.getPluginData('foundry-mapped-native') === '1';
export function nativeTarget(row: VariableRow, next: FigmaBundle): NativeTarget {
  return row.target ?? { mapping: 'source', token: row.path, collection: implicit.get(next)?.collection ?? { name: next.name + ' · Tokens', ...(figma.root.getPluginData('foundry-native-primary') ? { id: figma.root.getPluginData('foundry-native-primary') } : {}) }, mode: implicit.get(next)?.mode ?? { name: 'Source' } };
}
function parseCells(variable: Variable, cache?: Map<string, Record<string, string> | undefined>): Record<string, string> | undefined {
  if (cache?.has(variable.id)) return cache.get(variable.id);
  const text = variable.getPluginData(cellOwner);
  if (!text) {
    cache?.set(variable.id, undefined);
    return undefined;
  }
  const cells: unknown = JSON.parse(text);
  if (!isRecord(cells) || !Object.values(cells).every(mode => typeof mode === 'string')) throw new Error('The saved native mode mapping is damaged.');
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(cells)) if (typeof value === 'string') result[key] = value;
  cache?.set(variable.id, result);
  return result;
}
export function mappedMode(variable: Variable, path: string, cellCache?: Map<string, Record<string, string> | undefined>): string | undefined {
  return parseCells(variable, cellCache)?.[path];
}
export async function mappedRows(source: FigmaBundle) {
  const collections = await figma.variables.getLocalVariableCollectionsAsync(), all = await figma.variables.getLocalVariablesAsync();
  const rows = new Map<string, Variable>();
  const paths = new Set(source.variables.map(row => row.path));
  const cellCache = new Map<string, Record<string, string> | undefined>();
  for (const variable of all) {
    const cells = parseCells(variable, cellCache);
    if (!cells) continue;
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
  for (const row of next.variables) {
    const key = nativeGroup(nativeTarget(row, next));
    const list = result.get(key);
    if (list) list.push(row);
    else result.set(key, [row]);
  }
  return result;
}
function boundIds(value: unknown): string[] {
  if (isUnknownArray(value)) return value.flatMap(boundIds);
  if (!isRecord(value)) return [];
  return value['type'] === 'VARIABLE_ALIAS' && typeof value['id'] === 'string' ? [value['id']] : Object.values(value).flatMap(boundIds);
}
export async function unmappedModes(rows: ReadonlyMap<string, Variable>, cellCache?: Map<string, Record<string, string> | undefined>) {
  const collections = await figma.variables.getLocalVariableCollectionsAsync();
  const cache = cellCache ?? new Map<string, Record<string, string> | undefined>();
  const cellsByCollection = new Map<string, [string, Variable][]>();
  for (const entry of rows) {
    const list = cellsByCollection.get(entry[1].variableCollectionId);
    if (list) list.push(entry);
    else cellsByCollection.set(entry[1].variableCollectionId, [entry]);
  }
  return collections.flatMap(collection => {
    const cells = cellsByCollection.get(collection.id);
    if (!cells?.length) return [];
    const mapped = new Set(cells.map(([path, variable]) => mappedMode(variable, path, cache) ?? collection.defaultModeId));
    const modes = collection.modes.filter(mode => !mapped.has(mode.modeId)).map(mode => mode.name);
    return modes.length ? [{ collection: collection.name, modes }] : [];
  });
}
function previewValue(value: unknown, variableById: ReadonlyMap<string, Variable>): JsonValue {
  if (isRecord(value) && value['type'] === 'VARIABLE_ALIAS' && typeof value['id'] === 'string') return { alias: variableById.get(value['id'])?.name.replaceAll('/', '.') ?? 'Unmapped reference' };
  if (isRecord(value) && typeof value['r'] === 'number' && typeof value['g'] === 'number' && typeof value['b'] === 'number') return { r: value['r'], g: value['g'], b: value['b'], a: typeof value['a'] === 'number' ? value['a'] : 1 };
  return isJsonValue(value) ? value : null;
}
const yieldBatch = () => new Promise<void>(resolve => { setTimeout(resolve, 0); });
export async function prepareMapping(next: FigmaBundle, preferredVariables?: Readonly<Record<string, string>>): Promise<MappingReview> {
  const collections = await figma.variables.getLocalVariableCollectionsAsync(), variables = await figma.variables.getLocalVariablesAsync();
  const variablesByCollection = new Map<string, Variable[]>();
  const variablesByCollectionAndName = new Map<string, Variable[]>();
  const variablesByCollectionAndGroup = new Map<string, Variable[]>();
  const variableById = new Map<string, Variable>();
  const groupByVarId = new Map<string, string>();
  const cellCache = new Map<string, Record<string, string> | undefined>();
  for (const variable of variables) {
    variableById.set(variable.id, variable);
    const byCol = variablesByCollection.get(variable.variableCollectionId);
    if (byCol) byCol.push(variable);
    else variablesByCollection.set(variable.variableCollectionId, [variable]);
    const nameKey = `${variable.variableCollectionId}\0${variable.name}`;
    const byName = variablesByCollectionAndName.get(nameKey);
    if (byName) byName.push(variable);
    else variablesByCollectionAndName.set(nameKey, [variable]);
    const groupValue = variable.getPluginData(groupOwner);
    if (groupValue) {
      groupByVarId.set(variable.id, groupValue);
      const groupKey = `${variable.variableCollectionId}\0${groupValue}`;
      const byGroup = variablesByCollectionAndGroup.get(groupKey);
      if (byGroup) byGroup.push(variable);
      else variablesByCollectionAndGroup.set(groupKey, [variable]);
    }
  }
  if (!next.variables.some(row => row.target)) {
    const primary = collections.find(collection => collection.id === figma.root.getPluginData('foundry-native-primary'));
    const owned = collections.filter(collection => collection.getPluginData('foundry-collection') === '1');
    const scores = collections.map(collection => {
      let score = 0;
      for (const row of next.variables) if (variablesByCollectionAndName.has(`${collection.id}\0${row.name}`)) score++;
      return { collection, score };
    }).toSorted((a, b) => b.score - a.score);
    const best = scores[0];
    const collection = primary ?? (owned.length === 1 ? owned[0] : undefined) ?? (best && best.score > 0 && best.score !== scores[1]?.score ? best.collection : undefined);
    const mode = collection?.modes.find(item => item.modeId === collection.defaultModeId);
    if (collection && mode) implicit.set(next, { collection: { id: collection.id, name: collection.name }, mode: { id: mode.modeId, name: mode.name } });
  }
  const collectionCache = new Map<string, VariableCollection | undefined>();
  const cachedCollectionFor = (target: NativeTarget) => {
    const key = target.collection.id ? `id:${target.collection.id}` : `name:${target.collection.name}`;
    if (collectionCache.has(key)) return collectionCache.get(key);
    const found = collectionFor(target, collections);
    collectionCache.set(key, found);
    return found;
  };
  const replacements = next.variables.some(row => {
    const collection = cachedCollectionFor(nativeTarget(row, next));
    if (!collection) return false;
    return (variablesByCollectionAndName.get(`${collection.id}\0${row.name}`) ?? []).some(variable => variable.resolvedType !== row.type);
  });
  const bindingCountByVarId = new Map<string, number>();
  const aliasCountByVarId = new Map<string, number>();
  if (replacements) {
    await figma.loadAllPagesAsync();
    const nodes = figma.root.findAll(node => 'boundVariables' in node);
    for (const node of nodes) {
      if (!('boundVariables' in node)) continue;
      for (const id of new Set(boundIds(node.boundVariables))) bindingCountByVarId.set(id, (bindingCountByVarId.get(id) ?? 0) + 1);
    }
    for (const item of variables) {
      for (const value of Object.values(item.valuesByMode)) {
        for (const id of new Set(boundIds(value))) aliasCountByVarId.set(id, (aliasCountByVarId.get(id) ?? 0) + 1);
      }
    }
  }
  const destinationsByCollection = new Map<string, Set<string | undefined>>();
  for (const row of next.variables) {
    const target = nativeTarget(row, next);
    const collection = cachedCollectionFor(target);
    if (!collection) continue;
    let destinations = destinationsByCollection.get(collection.id);
    if (!destinations) { destinations = new Set(); destinationsByCollection.set(collection.id, destinations); }
    destinations.add(modeFor(target, collection));
  }
  const unmapped = collections.flatMap(collection => {
    const destinations = destinationsByCollection.get(collection.id);
    if (!destinations?.size) return [];
    const modes = collection.modes.filter(mode => !destinations.has(mode.modeId)).map(mode => mode.name);
    return modes.length ? [{ collection: collection.name, modes }] : [];
  });
  const groupEntries = [...groups(next)];
  const mappedGroups: MappingReview['groups'] = [];
  const buildGroup = (entry: [string, VariableRow[]]) => {
    const [key, rows] = entry;
    const row = rows[0]; if (!row) throw new Error('The mapping has no source value.');
    const target = nativeTarget(row, next), collection = cachedCollectionFor(target);
    for (const cell of rows) if (cell.type !== row.type) throw new Error('Choose separate collections for different native types of ' + target.token + '.');
    const preferredId = preferredVariables?.[key];
    const matchingSet = new Set<Variable>();
    if (collection) {
      for (const item of variablesByCollectionAndGroup.get(`${collection.id}\0${key}`) ?? []) matchingSet.add(item);
      for (const item of variablesByCollectionAndName.get(`${collection.id}\0${row.name}`) ?? []) matchingSet.add(item);
      if (preferredId) {
        const preferredVar = variableById.get(preferredId);
        if (preferredVar && preferredVar.variableCollectionId === collection.id) matchingSet.add(preferredVar);
      }
    }
    const matching = [...matchingSet];
    const candidates = matching.filter(variable => variable.resolvedType === row.type);
    const owned = candidates.find(variable => groupByVarId.get(variable.id) === key && rows.some(cell => mappedMode(variable, cell.path, cellCache) !== undefined));
    const preferred = preferredId ? candidates.find(variable => variable.id === preferredId) : undefined;
    const selected = owned ?? preferred ?? (candidates.length === 1 ? candidates[0] : undefined);
    return { key, token: target.token, type: row.type, collection: target.collection.name, modes: rows.map(cell => nativeTarget(cell, next).mode.name),
      values: rows.map(cell => {
        const destination = nativeTarget(cell, next), mode = collection ? modeFor(destination, collection) : undefined;
        const before = selected && mode ? selected.valuesByMode[mode] : undefined;
        const nativeUnit = cell.scale && cell.unit === 'rem' ? 'px' : cell.type === 'TIMING' ? 's' : cell.unit;
        const valueRow: MappingReview['groups'][number]['values'][number] = { path: cell.path, mode: destination.mode.name, before: previewValue(before, variableById), after: cell.before };
        if (nativeUnit) valueRow.nativeUnit = nativeUnit;
        return valueRow;
      }),
      candidates: candidates.map(variable => ({ id: variable.id, name: variable.name, values: rows.map(cell => {
        const mode = collection ? modeFor(nativeTarget(cell, next), collection) : undefined; const value: unknown = mode ? variable.valuesByMode[mode] : undefined;
        const aliasId = isRecord(value) && value['type'] === 'VARIABLE_ALIAS' && typeof value['id'] === 'string' ? value['id'] : undefined;
        const candidateValue: MappingReview['groups'][number]['candidates'][number]['values'][number] = { path: cell.path, value: previewValue(value, variableById) };
        if (aliasId) candidateValue.aliasId = aliasId;
        return candidateValue;
      }) })), selected: selected?.id ?? '',
      retained: matching.filter(variable => variable.resolvedType !== row.type).map(variable => ({ id: variable.id, type: variable.resolvedType,
        bindings: bindingCountByVarId.get(variable.id) ?? 0,
        aliases: aliasCountByVarId.get(variable.id) ?? 0 })) };
  };
  await runInBatches(groupEntries, 25, batch => {
    for (const entry of batch) mappedGroups.push(buildGroup(entry));
  });
  return { id: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2), fingerprint: fingerprint(collections, variables), unmapped, groups: mappedGroups };
}
interface MappingJournal { next: FigmaBundle; choices: MappingChoice[]; before: Record<string, unknown>; sourceBase?: FigmaBundle; receipt?: FigmaAcknowledgement; sourceEdit?: boolean; workspace?: string }
const isJournal = (value: unknown): value is MappingJournal => isRecord(value) && isBundle(value['next']) && isMappingChoices(value['choices']) && isRecord(value['before']) && (value['sourceBase'] === undefined || isBundle(value['sourceBase'])) && (value['receipt'] === undefined || isAcknowledgement(value['receipt'])) && (value['sourceEdit'] === undefined || typeof value['sourceEdit'] === 'boolean') && (value['workspace'] === undefined || typeof value['workspace'] === 'string');
async function runInBatches<T>(items: readonly T[], size: number, step: (batch: readonly T[], done: number) => void, start = 0): Promise<void> {
  const sliceStart = Date.now();
  let index = start;
  while (index < items.length) {
    const batch = items.slice(index, index + size);
    index = Math.min(index + batch.length, items.length);
    step(batch, index);
    if (index < items.length && Date.now() - sliceStart >= 8) break;
  }
  if (index < items.length) {
    await yieldBatch();
    return runInBatches(items, size, step, index);
  }
}
export const mappingJournal = () => readStored(figma.root, operation, isJournal);
export async function applyMapping(next: FigmaBundle, review: MappingReview, choices: MappingChoice[], sourceBase?: FigmaBundle, resume = false, receipt?: FigmaAcknowledgement, sourceEdit = false, workspace?: string, onProgress?: (progress: { message: string; done: number; total: number }) => void) {
  const collections = [...await figma.variables.getLocalVariableCollectionsAsync()], variables = [...await figma.variables.getLocalVariablesAsync()];
  if (!resume && fingerprint(collections, variables) !== review.fingerprint) throw new Error('Figma changed during mapping review. Review its current variables before applying.');
  const plan = groups(next);
  if (choices.length !== plan.size || new Set(choices.map(choice => choice.group)).size !== choices.length || choices.some(choice => !plan.has(choice.group))) throw new Error('Choose one native variable for each mapping.');
  const selected = choices.map(choice => choice.variable).filter(Boolean);
  const selectedSet = new Set(selected);
  if (selectedSet.size !== selected.length) throw new Error('Each source token needs a distinct native variable.');
  const choiceByGroup = new Map(choices.map(choice => [choice.group, choice]));
  const reviewGroupByKey = new Map(review.groups.map(group => [group.key, group]));
  const variableById = new Map(variables.map(variable => [variable.id, variable]));
  const variablesByCollectionAndName = new Map<string, Variable[]>();
  for (const variable of variables) {
    const nameKey = `${variable.variableCollectionId}\0${variable.name}`;
    const byName = variablesByCollectionAndName.get(nameKey);
    if (byName) byName.push(variable);
    else variablesByCollectionAndName.set(nameKey, [variable]);
  }
  for (const choice of choices) {
    const planRows = plan.get(choice.group);
    const row = planRows?.[0], variable = choice.variable ? variableById.get(choice.variable) : undefined;
    if (!row || !planRows) throw new Error('The reviewed source mapping changed.');
    if (choice.keep?.length) {
      const planPaths = new Set(planRows.map(cell => cell.path));
      if (!choice.variable || new Set(choice.keep).size !== choice.keep.length || choice.keep.some(path => !planPaths.has(path))) throw new Error('Review the chosen native values before applying them.');
    }
    const reviewGroup = reviewGroupByKey.get(choice.group);
    for (const path of choice.keep ?? []) {
      const reviewed = reviewGroup?.candidates.find(candidate => candidate.id === choice.variable)?.values.find(value => value.path === path);
      if (!reviewed || reviewed.value === null || reviewed.aliasId && !selectedSet.has(reviewed.aliasId)) throw new Error('This Figma reference needs a mapped source variable. Choose its destination or use the source value.');
    }
    const collection = collectionFor(nativeTarget(row, next), collections);
    if (choice.variable && (!variable || variable.resolvedType !== row.type || variable.variableCollectionId !== collection?.id)) throw new Error('The chosen variable no longer matches this mapping.');
    if (!resume && (!reviewGroup || choice.variable && !reviewGroup.candidates.some(candidate => candidate.id === choice.variable))) throw new Error('Review the Figma variable before adopting it.');
  }
  const saved = resume ? mappingJournal() : undefined;
  const before: Record<string, unknown> = saved?.before ?? Object.fromEntries(variables.flatMap(variable => Object.entries(variable.valuesByMode).map(([mode, value]) => [JSON.stringify([variable.id, mode]), value])));
  const journal: MappingJournal = { next, choices, before, ...(sourceBase ? { sourceBase } : {}), ...(receipt ? { receipt } : {}), ...(sourceEdit ? { sourceEdit } : {}), ...(workspace !== undefined ? { workspace } : {}) };
  await writeStoredAsync(figma.root, operation, journal);
  figma.commitUndo();
  const cells = new Map<string, { variable: Variable; mode: string; scale: number }>();
  const planEntries = [...plan];
  const totalSteps = planEntries.length + next.variables.length;
  const batchSize = 25;
  let progressAt = Date.now();
  await runInBatches(planEntries, batchSize, (batch, prepared) => {
    for (const [key, rows] of batch) {
      const row = rows[0]; if (!row) continue;
      const target = nativeTarget(row, next);
      let collection = collectionFor(target, collections), created = false;
      if (!collection) { collection = figma.variables.createVariableCollection(target.collection.name); if (!collections.includes(collection)) collections.push(collection); created = true; }
      collection.setPluginData('foundry-collection', '1');
      if (!figma.root.getPluginData('foundry-native-primary')) figma.root.setPluginData('foundry-native-primary', collection.id);
      const choice = choiceByGroup.get(key);
      let variable = choice?.variable ? variableById.get(choice.variable) : undefined;
      for (const retired of variablesByCollectionAndName.get(`${collection.id}\0${row.name}`) ?? []) {
        if (retired.name === row.name && retired.resolvedType !== row.type) {
          retired.setPluginData('foundry-retired-name', row.name);
          retired.name = row.name + '/Previous ' + retired.resolvedType + ' ' + retired.id;
          retired.hiddenFromPublishing = true;
        }
      }
      if (!variable) {
        variable = figma.variables.createVariable(row.name, collection, row.type);
        variable.setPluginData('foundry-native-initial', JSON.stringify({ revision: next.revision, values: variable.valuesByMode }));
        if (!variableById.has(variable.id)) {
          variableById.set(variable.id, variable);
          variables.push(variable);
        }
      }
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
    const now = Date.now();
    if (prepared === planEntries.length || now - progressAt >= 80) {
      onProgress?.({ message: `Preparing variables: ${prepared} / ${planEntries.length}`, done: prepared, total: totalSteps });
      progressAt = now;
    }
  });
  await writeStoredAsync(figma.root, operation, journal);
  await runInBatches(next.variables, batchSize, (batch, applied) => {
    for (const row of batch) {
      const cell = cells.get(row.path); if (!cell) throw new Error('The destination variable is unavailable.');
      const alias = row.alias ? cells.get(row.alias)?.variable : undefined;
      if (row.alias && !alias) throw new Error('The alias destination is unavailable: ' + row.name);
      const value = alias ? figma.variables.createVariableAlias(alias) : row.value;
      const rawDesired = typeof value === 'number' ? Math.fround(value * cell.scale) : value;
      const rawBefore = before[JSON.stringify([cell.variable.id, cell.mode])], current = cell.variable.valuesByMode[cell.mode];
      if (current !== undefined && rawBefore !== undefined && !sameValue(current, rawBefore) && !sameValue(current, rawDesired)) throw new Error('A Figma variable value changed during mapping. Review it before resuming: ' + row.name);
      const keep = choiceByGroup.get(nativeGroup(nativeTarget(row, next)))?.keep?.includes(row.path);
      if (keep) {
        if (typeof current === 'number') writeNative(cell.variable, cell.mode, sourceNumeric(current, cell.scale), cell.scale);
      } else writeNative(cell.variable, cell.mode, value, cell.scale);
    }
    const now = Date.now();
    if (applied === next.variables.length || now - progressAt >= 80) {
      onProgress?.({ message: `Applying values: ${applied} / ${next.variables.length}`, done: planEntries.length + applied, total: totalSteps });
      progressAt = now;
    }
  });
  const usedVariableIds = new Set([...cells.values()].map(cell => cell.variable.id));
  for (const variable of variables) if (variable.getPluginData(groupOwner) && !usedVariableIds.has(variable.id)) {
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
  await writeStoredAsync(figma.root, operation, journal);
  figma.root.setPluginData('foundry-mapped-native', '1');
  return journal;
}
export function finishMapping() { figma.root.setPluginData(operation, ''); }
