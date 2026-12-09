import { applyMapping, finishMapping, hasMappedVariables, unmappedModes, mappedMode, mappedRows, mappingJournal, prepareMapping } from './mapped-variables.ts';
import { isMappingChoices } from '../integrations/figma/mapping-review.ts';
import type { MappingChoice, MappingReview } from '../integrations/figma/mapping-review.ts';
import { readSourceAcknowledgement, saveSourceAcknowledgement } from './source-acknowledgement.ts';
import { isSourceForms, restoreSourceForms, saveSourceForms } from './source-forms.ts';
import type { SourceForm } from './source-forms.ts';
import { sourceDigest } from '../integrations/figma/source-revision.ts';
import { isBundle, isTokenProposal, isFigmaValue, sameSourceValue, sameLocalValue } from '../integrations/figma/contract.ts';
import { isFigmaEasing, isCubicEasing, sourceEasing, roundedEasing, easingPoints } from '../integrations/figma/easing.ts';
import type { FigmaBundle, FigmaValue, TokenProposal, VariableRow } from '../integrations/figma/contract.ts';
import { acknowledgedPull, changedValues, importedValue, isAcknowledgement, isLocalValue, isPullChoice, pullConflicts, pullValues } from '../integrations/figma/merge.ts';
import type { FigmaAcknowledgement, LocalValue, PullChoice } from '../integrations/figma/merge.ts';
import { isRecord, isUnknownArray } from '../lib/json.ts';
import { libraryAdapter } from './library-adapter.ts';
import { readStored, writeStoredAsync } from './storage.ts';
import { nativeScale, nativeUnitConflict, resolveNativeUnit, sourceDuration, sourceNumeric, sourceNumber, writeNative } from './native-values.ts';
import { forgetConnection, rememberConnection, restoreConnection } from './connection.ts';
import { identifySubmission, isOlderReceipt } from '../integrations/figma/submission.ts';
import { observeSubmission } from './submission-state.ts';
import { isAllowedFoundryOrigin } from '../integrations/figma/transport.ts';
import { variableScopes } from '../integrations/figma/scopes.ts';
import { syncCompositeStyles } from './styles-sync.ts';
import {
  applyTokenToSelection,
  detachTokenBinding,
  inspectNodeSelection,
  selectMatchingLayers,
  swapTokenBindings,
} from './canvas-binding.ts';
import type { ApplyTargetProperty, CanvasScope } from './ui-types.ts';

const VALID_APPLY_PROPERTIES: readonly ApplyTargetProperty[] = [
  'fills', 'add-fill', 'strokes', 'strokeWeight', 'cornerRadius', 'topLeftRadius', 'topRightRadius',
  'bottomLeftRadius', 'bottomRightRadius', 'padding', 'paddingX', 'paddingY', 'paddingTop', 'paddingRight',
  'paddingBottom', 'paddingLeft', 'itemSpacing', 'counterAxisSpacing', 'width', 'height', 'sizeBoth',
  'minWidth', 'maxWidth', 'minHeight', 'maxHeight', 'opacity', 'fontFamily', 'fontWeight', 'fontSize',
  'lineHeight', 'letterSpacing', 'textStyle', 'effectStyle', 'fillStyle', 'strokeStyle', 'border', 'strokeStyleToken',
];
function isApplyProperty(value: unknown): value is ApplyTargetProperty {
  return VALID_APPLY_PROPERTIES.some(item => item === value);
}
function parseBindingKind(value: unknown): 'variable' | 'style' | undefined {
  return value === 'variable' ? 'variable' : value === 'style' ? 'style' : undefined;
}
function parseStyleType(value: unknown): 'TEXT' | 'EFFECT' | 'PAINT' | undefined {
  return value === 'TEXT' ? 'TEXT' : value === 'EFFECT' ? 'EFFECT' : value === 'PAINT' ? 'PAINT' : undefined;
}
function parseCanvasScope(value: unknown): CanvasScope | undefined {
  return value === 'selection' ? 'selection' : value === 'subtree' ? 'subtree' : value === 'page' ? 'page' : undefined;
}

const owner = 'foundry-token-path';
const initialOwner = 'foundry-import-initial';
const collectionOwner = 'foundry-collection';
const mappingVersion = '4:' + (libraryAdapter?.name ?? 'generic');
let bundle: FigmaBundle | undefined;
let sourceBase: FigmaBundle | undefined;
const sourceScales = new WeakMap<FigmaBundle, ReadonlyMap<string, number>>();
function numberScale(path: string, source = bundle) {
  if (!source) return libraryAdapter?.numberScale?.(path) ?? 1;
  let scales = sourceScales.get(source);
  if (!scales) { scales = new Map(source.variables.map(row => [row.path, row.scale ?? (row.type === 'TIMING' ? row.unit === 'ms' ? 0.001 : 1 : row.type === 'EASING' ? 1 : libraryAdapter?.numberScale?.(row.target?.token ?? row.path) ?? 1)])); sourceScales.set(source, scales); }
  return scales.get(path) ?? 1;
}
function assertNativeRoundTrip(row: VariableRow, value: LocalValue, source: FigmaBundle) {
  const scale = numberScale(row.path, source);
  if (typeof value === 'number' && sourceNumeric(Math.fround(value * scale), scale, row) !== value) {
    throw Object.assign(new Error('Figma cannot store this exact ' + (row.type === 'TIMING' ? 'timing' : 'numeric') + ' value. Edit the source token directly instead.'), { code: row.type === 'TIMING' ? 'timing-precision' : 'number-precision' });
  }
  if (row.type === 'EASING' && isCubicEasing(value) && !sameLocalValue(sourceEasing(roundedEasing(value), isFigmaEasing(row.value) ? row.value : undefined), value)) {
    throw Object.assign(new Error('Figma cannot store these exact control points. Edit the source token directly instead.'), { code: 'easing-precision' });
  }
}
let queue = Promise.resolve();
let currentRequest: { type: string; serial?: number; client?: string } | undefined;
const deltaClients = new Set<string>();
const lastSentState = new Map<string, { bundle?: FigmaBundle; sourceBase?: FigmaBundle }>();
function post(message: unknown, options?: { origin: string }) {
  figma.ui.postMessage(isRecord(message) && currentRequest ? { ...message, request: currentRequest.type,
    ...(currentRequest.serial === undefined ? {} : { serial: currentRequest.serial }), ...(currentRequest.client ? { client: currentRequest.client } : {}) } : message, options);
}
const connectionAPI = { fileKey: figma.fileKey, root: figma.root, variables: figma.variables, clientStorage: figma.clientStorage, ui: { postMessage: post } };
let pendingPull: { id: string; next: FigmaBundle; local: ReadonlyMap<string, LocalValue>; receipt?: FigmaAcknowledgement; journal?: PullJournal } | undefined;
let pendingMapping: { next: FigmaBundle; review: MappingReview; sourceHead: string; sourceBase?: FigmaBundle; receipt?: FigmaAcknowledgement; sourceEdit?: boolean; workspace?: string } | undefined;
let sourceEditing = false;
let switchingSource = false;
let pullId = 0;
let lastReceipt = '';
let snapshotHead = '';
let workspaceId = '';
let pullWorkspace: string | undefined;
let conceptFile = false;
let libraryPull = false;
let snapshotWorkspace = '';
let intentId = '';
let intentSequence = 0;
let consumedHere = false;
let startupError = '';
interface SavedSnapshot { bundle: FigmaBundle; sourceBase?: FigmaBundle; receipt: string; workspace?: string }
const isSavedSnapshot = (value: unknown): value is SavedSnapshot => isRecord(value) && isBundle(value['bundle']) && (value['sourceBase'] === undefined || isBundle(value['sourceBase'])) && typeof value['receipt'] === 'string' && (value['workspace'] === undefined || typeof value['workspace'] === 'string');
type StoredValues = { path: string; value: LocalValue }[];
interface PullJournal { next: FigmaBundle; sourceBase?: FigmaBundle; beforeRevision: string; local: StoredValues; desired: StoredValues; receipt?: FigmaAcknowledgement; workspace?: string }
const isStoredValues = (value: unknown): value is StoredValues => isUnknownArray(value) && value.every(row => isRecord(row) && typeof row['path'] === 'string' && isLocalValue(row['value']));
const isPullJournal = (value: unknown): value is PullJournal => isRecord(value) && isBundle(value['next']) && (value['sourceBase'] === undefined || isBundle(value['sourceBase'])) && typeof value['beforeRevision'] === 'string' &&
  isStoredValues(value['local']) && isStoredValues(value['desired']) && (value['receipt'] === undefined || isAcknowledgement(value['receipt'])) &&
  (value['workspace'] === undefined || typeof value['workspace'] === 'string' && /^[a-f0-9]{64}$/u.test(value['workspace'])) ;
const readJournal = () => readStored(figma.root, 'foundry-operation-head', isPullJournal);
const storedValues = (values: ReadonlyMap<string, LocalValue>): StoredValues => [...values].map(([path, value]) => ({ path, value }));

function readBundle(): FigmaBundle | undefined {
  snapshotHead = figma.root.getPluginData('foundry-snapshot-head');
  const saved = readStored(figma.root, 'foundry-snapshot-head', isSavedSnapshot);
  if (saved) { sourceBase = saved.sourceBase; lastReceipt = saved.receipt; snapshotWorkspace = saved.workspace ?? ''; return saved.bundle; }
  const count = Number(figma.root.getPluginData('foundry-snapshot-count'));
  if (!count) return undefined;
  const value: unknown = JSON.parse(Array.from({ length: count }, (_, index) => figma.root.getPluginData('foundry-snapshot-' + index)).join(''));
  if (!isBundle(value)) throw new Error('The saved source snapshot is invalid.');
  return value;
}

async function saveBundleAsync(next: FigmaBundle, receipt = lastReceipt, authoredBase?: FigmaBundle) {
  await writeStoredAsync(figma.root, 'foundry-snapshot-head', { bundle: next, ...(authoredBase ? { sourceBase: authoredBase } : {}), receipt, ...(workspaceId ? { workspace: workspaceId } : {}) });
  snapshotHead = figma.root.getPluginData('foundry-snapshot-head');
  lastReceipt = receipt;
  snapshotWorkspace = workspaceId;
  bundle = next; sourceBase = authoredBase;
}

function refreshSnapshot() {
  if (snapshotHead === figma.root.getPluginData('foundry-snapshot-head') || readJournal() || figma.root.getPluginData('foundry-operation')) return;
  bundle = readBundle(); pendingPull = undefined;
}

function activateWorkspace(next: string) {
  if (next !== workspaceId && (workspaceId || snapshotWorkspace && next !== snapshotWorkspace)) { lastReceipt = ''; consumedHere = false; }
  workspaceId = next;
}

async function managed() {
  const mapped = mappingJournal()?.next ?? bundle;
  if (mapped && (hasMappedVariables() || mapped.variables.some(row => row.target))) return mappedRows(mapped);
  const allCollections = await figma.variables.getLocalVariableCollectionsAsync();
  const collections = allCollections.filter(c => c.getPluginData(collectionOwner) === '1');
  const all = await figma.variables.getLocalVariablesAsync();
  const primary = figma.root.getPluginData('foundry-native-primary');
  const candidates = collections.filter(item => item.id === primary || item.name === bundle?.name + ' · Tokens');
  if (collections.length > 1 && candidates.length !== 1) return { collection: undefined, rows: new Map<string, Variable>(), all, mappingIssue: 'Choose the Figma collections and modes in Project. Authored source edits remain available.' };
  const collection = candidates[0] ?? collections[0];
  const variables = all.filter(v => v.getPluginData(owner));
  const rows = new Map<string, Variable>();
  for (const variable of variables) {
    const path = variable.getPluginData(owner);
    if (rows.has(path) || variable.variableCollectionId !== collection?.id) throw new Error('Duplicate or moved managed variable: ' + path);
    rows.set(path, variable);
  }
  return { collection, rows, all };
}

function nativeValue(variable: Variable, mode: string, paths: ReadonlyMap<string, string>, source?: VariableRow): LocalValue | undefined {
  const value = variable.valuesByMode[mode];
  if (value === undefined) return undefined;
  if (typeof value === 'object' && 'type' in value && value.type === 'VARIABLE_ALIAS') {
    const target = paths.get(value.id);
    if (!target) throw new Error('Alias target is not mapped to this source.');
    return { alias: target };
  }
  if (typeof value === 'number') return sourceNumber(variable, mode, source) ?? value;
  if (typeof value === 'object' && 'r' in value) return { ...value, a: 'a' in value ? value.a : 1 };
  if (isFigmaEasing(value)) return sourceEasing(value, isFigmaEasing(source?.value) ? source.value : undefined);
  if (typeof value !== 'object') return value;
  throw new Error('This variable value cannot be represented by the source.');
}

function localValues(rows: ReadonlyMap<string, Variable>, mode: string, motionSource?: FigmaBundle, cellCache?: Map<string, Record<string, string> | undefined>): Map<string, LocalValue> {
  const cache = cellCache ?? new Map<string, Record<string, string> | undefined>();
  const paths = new Map([...rows].map(([path, variable]) => [variable.id, path]));
  const mappedModeByPath = new Map<string, string | undefined>();
  const pathsByMode = new Map<string, Map<string, string>>();
  for (const [key, item] of rows) {
    const mapped = mappedMode(item, key, cache);
    mappedModeByPath.set(key, mapped);
    if (mapped) {
      let modePaths = pathsByMode.get(mapped);
      if (!modePaths) { modePaths = new Map(); pathsByMode.set(mapped, modePaths); }
      modePaths.set(item.id, key);
    }
  }
  const source = new Map(readJournal()?.next.variables.map(row => [row.path, row]) ?? []);
  for (const row of bundle?.variables ?? []) source.set(row.path, row);
  for (const row of motionSource?.variables ?? []) if (row.type === 'TIMING' || row.type === 'EASING') source.set(row.path, row);
  const values = new Map<string, LocalValue>();
  for (const [path, variable] of rows) {
    const mapped = mappedModeByPath.get(path);
    const selectedMode = mapped ?? mode;
    const value = nativeValue(variable, selectedMode, mapped ? (pathsByMode.get(selectedMode) ?? paths) : paths, source.get(path));
    if (value !== undefined) values.set(path, value);
  }
  return values;
}

function createdBaseline(variable: Variable | undefined, revision: string): LocalValue | undefined {
  const text = variable?.getPluginData(initialOwner);
  if (!text) return undefined;
  const value: unknown = JSON.parse(text);
  if (!isRecord(value) || typeof value['revision'] !== 'string' || !isLocalValue(value['value'])) throw new Error('The saved initial variable value is damaged. Restore the matching file version before resuming.');
  return value['revision'] === revision ? value['value'] : undefined;
}

function scopes(row: VariableRow): VariableScope[] {
  return variableScopes(row);
}

async function sameNativeConfiguration(previous: FigmaBundle['nativeOptions'], next: FigmaBundle['nativeOptions']) {
  const collections = await figma.variables.getLocalVariableCollectionsAsync();
  const normalize = (options: FigmaBundle['nativeOptions']) => options && ({ ...options, ...(options.mappings ? { mappings: options.mappings.map(mapping => {
    const collection = collections.find(item => mapping.collection.id ? item.id === mapping.collection.id : item.name === mapping.collection.name);
    const mode = collection?.modes.find(item => mapping.mode.id ? item.modeId === mapping.mode.id : item.name === mapping.mode.name);
    const { resolverId, ...rest } = mapping; void resolverId;
    return { ...rest, collection: collection?.id ?? mapping.collection.name, mode: mode?.modeId ?? mapping.mode.name };
  }) } : {}) });
  return sameSourceValue(normalize(previous), normalize(next));
}

async function finishMapped(next: FigmaBundle, review: MappingReview, choices: MappingChoice[], authoredBase?: FigmaBundle, receipt?: FigmaAcknowledgement, sourceEdit = false, resume = false, workspace = workspaceId) {
  const journal = await applyMapping(next, review, choices, authoredBase, resume, receipt, sourceEdit, workspace, progress => {
    post({ type: 'progress', ...progress }, { origin: '*' });
  });
  next = journal.next;
  activateWorkspace(workspace);
  if (receipt && !authoredBase && (sourceBase || await readSourceAcknowledgement(figma, workspaceId))) await saveSourceAcknowledgement(figma, { bundle: next, receipt: receipt.id, workspace: workspaceId });
  await saveBundleAsync(next, receipt?.id, authoredBase); consumedHere = !!receipt;
  const mappedCurrent = await managed();
  const styleResult = await syncCompositeStyles(next, mappedCurrent.rows);
  if (styleResult.warnings.length) figma.notify(styleResult.warnings[0] ?? 'Some composite styles skipped.', { timeout: 6000 });
  finishMapping(); pendingMapping = undefined; sourceEditing = false; libraryPull = false; conceptFile = false;
  figma.commitUndo(); await inspect();
  post({ type: journal.sourceEdit ? 'source-edited' : 'pulled', revision: next.revision, count: next.variables.length }, { origin: '*' });
}

async function pull(next: FigmaBundle, choices?: readonly PullChoice[], expectedLocal?: ReadonlyMap<string, LocalValue>, acknowledgement?: FigmaAcknowledgement, journal?: PullJournal, authoredBase?: FigmaBundle) {
  const pendingSourceBase = journal?.sourceBase ?? authoredBase;
  if (startupError) throw new Error(startupError);
  const existingVariables = await figma.variables.getLocalVariablesAsync();
  const unownedNames = new Set<string>();
  const ownedTypeByPath = new Map<string, VariableRow['type']>();
  for (const variable of existingVariables) {
    const ownedPath = variable.getPluginData(owner);
    if (!ownedPath) unownedNames.add(variable.name);
    else ownedTypeByPath.set(ownedPath, variable.resolvedType);
  }
  if (next.variables.some(row => unownedNames.has(row.name)) || switchingSource || hasMappedVariables() || next.nativeOptions && !sameSourceValue(next.nativeOptions, bundle?.nativeOptions) || next.variables.some(row => row.target) || next.variables.some(row => { const existingType = ownedTypeByPath.get(row.path); return existingType !== undefined && existingType !== row.type; })) {
    const review = await prepareMapping(next);
    const current = bundle ? await mappedRows(bundle) : undefined;
    const mappingMatches = current && bundle && await sameNativeConfiguration(bundle.nativeOptions, next.nativeOptions) &&
      next.variables.every(row => { const variable = current.rows.get(row.path); return variable && variable.resolvedType === row.type; });
    const values = current?.collection ? localValues(current.rows, current.collection.defaultModeId) : new Map<string, LocalValue>();
    const incomingRows = new Map(next.variables.map(row => [row.path, row]));
    const unreviewed = bundle?.variables.some(row => { const incomingRow = incomingRows.get(row.path); return values.has(row.path) && !sameLocalValue(values.get(row.path), importedValue(row)) && !sameLocalValue(values.get(row.path), incomingRow ? importedValue(incomingRow) : undefined); });
    if (switchingSource || !mappingMatches || unreviewed || mappingJournal()) {
      pendingMapping = { next, review, sourceHead: figma.root.getPluginData('foundry-snapshot-head'), ...(pendingSourceBase ? { sourceBase: pendingSourceBase } : {}), ...(acknowledgement ? { receipt: acknowledgement } : {}), ...(sourceEditing ? { sourceEdit: true } : {}), ...(pullWorkspace !== undefined ? { workspace: pullWorkspace } : {}) };
      post({ type: 'mapping-review', review }, { origin: '*' }); return;
    }
    return finishMapped(next, review, review.groups.map(group => ({ group: group.key, variable: group.selected })), pendingSourceBase, acknowledgement, sourceEditing, false, pullWorkspace ?? workspaceId);
  }
  if (readJournal() && !journal) throw new Error('Resume the interrupted pull before importing another snapshot.');
  post({ type: 'progress', message: 'Reading existing Figma variables…' }, { origin: '*' });
  if (next.format !== 'token-foundry/figma' || next.version !== 1 || !/^[a-f0-9]{64}$/u.test(next.revision)) throw new Error('Invalid Foundry snapshot.');
  const { collection: existing, rows, all: existingAll } = await managed();
  post({ type: 'progress', message: 'Checking ' + next.variables.length + ' source mappings…' }, { origin: '*' });
  if (existing && existing.modes.length !== 1) throw new Error('The source has one context, but Figma has additional modes. Map them explicitly before syncing.');
  const local = existing ? localValues(rows, existing.defaultModeId, journal ? next : undefined) : new Map<string, LocalValue>();
  if (expectedLocal && (expectedLocal.size !== local.size || [...expectedLocal].some(([path, value]) => !sameLocalValue(value, local.get(path))))) throw new Error('Figma values changed while you reviewed the conflicts. Pull again to review the current values.');
  if (bundle) for (const row of bundle.variables) if (!rows.has(row.path)) throw new Error('A source variable was deleted in Figma: ' + row.path + '. Restore it before pulling.');
  if (sourceEditing && bundle?.variables.some(row => !row.editable && local.has(row.path) && !sameLocalValue(local.get(row.path), importedValue(row)) && !next.variables.some(item => item.path === row.path && sameLocalValue(local.get(row.path), importedValue(item))))) {
    const review = await prepareMapping(next);
    pendingMapping = { next, review, sourceHead: figma.root.getPluginData('foundry-snapshot-head'), sourceEdit: true, ...(pendingSourceBase ? { sourceBase: pendingSourceBase } : {}) };
    post({ type: 'mapping-review', review }, { origin: '*' }); return;
  }
  // Undo can restore an older document baseline after this device consumed its
  // receipt. Rebase that history entry only while the offered source still
  // contains the acknowledged values; a later source reversion is new intent.
  const incomingValues = new Map(next.variables.map(row => [row.path, importedValue(row)]));
  const usableAcknowledgement = acknowledgement && !isOlderReceipt(acknowledgement.id, lastReceipt) ? acknowledgement : undefined;
  const restoredHistory = usableAcknowledgement && bundle?.revision === usableAcknowledgement.sourceRevision &&
    usableAcknowledgement.values.every(item => sameLocalValue(incomingValues.get(item.path), item.value));
  const receipt = usableAcknowledgement?.id !== lastReceipt || restoredHistory ? usableAcknowledgement : undefined;
  const acknowledged = sourceEditing ? { previous: next, local: incomingValues } : acknowledgedPull(bundle, next, local, receipt);
  const effective = acknowledged.local;
  let conflicts = pullConflicts(acknowledged.previous, next, effective);
  const planned = journal ? new Map(journal.desired.map(row => [row.path, row.value])) : undefined;
  if (journal) {
    if (bundle && bundle.revision !== journal.beforeRevision && bundle.revision !== journal.next.revision) throw new Error('The saved baseline changed after this pull began. Restore the matching file version before resuming.');
    const before = new Map(journal.local.map(row => [row.path, row.value]));
    const savedRows = new Map(journal.next.variables.map(row => [row.path, row]));
    const previousRows = new Map(bundle?.variables.map(row => [row.path, row]));
    conflicts = journal.desired.flatMap(row => {
      const current = local.get(row.path);
      // Earlier initial TIMING imports did not record the native zero default.
      // A changed value still conflicts; zero is the observed initial API value.
      const initial = before.get(row.path) ?? createdBaseline(rows.get(row.path), journal.next.revision) ??
        (!bundle?.variables.some(token => token.path === row.path) && savedRows.get(row.path)?.type === 'TIMING' ? 0 : undefined);
      const previousRow = previousRows.get(row.path); const nextRow = savedRows.get(row.path);
      const comparable = typeof initial === 'number' && previousRow?.type === 'TIMING' && nextRow?.type === 'TIMING'
        ? sourceDuration(initial * (previousRow.unit === 'ms' ? 0.001 : 1), nextRow) : initial;
      if (current === undefined || sameLocalValue(current, row.value) || sameLocalValue(current, comparable)) return [];
      return [{ path: row.path, before: initial ?? row.value, local: current, remote: row.value,
        ...(nextRow?.type === 'TIMING' ? { beforeUnit: previousRow?.unit ?? nextRow.unit, remoteUnit: nextRow.unit } : {}) }];
    });
  }
  if (conflicts.length && choices === undefined) {
    pendingPull = { id: String(++pullId), next, local, ...(receipt ? { receipt } : {}), ...(journal ? { journal } : {}) };
    post({ type: 'conflicts', id: pendingPull.id, conflicts, incoming: next, local: storedValues(effective), ...(planned ? { desired: storedValues(planned) } : {}) }, { origin: '*' });
    return;
  }
  const desired = planned ?? pullValues(acknowledged.previous, next, effective, choices);
  if (planned && choices) {
    const selected = new Map(choices.map(choice => [choice.path, choice.value]));
    if (selected.size !== choices.length || selected.size !== conflicts.length || conflicts.some(conflict => !selected.has(conflict.path))) throw new Error('Choose a value for every recovery conflict.');
    for (const [path, value] of selected) {
      if (value === null) throw new Error('A recovery value is required for ' + path + '.');
      desired.set(path, value);
    }
  }
  // Validate the full planned graph, including aliases and source editability.
  changedValues(next, desired);
  pullValues(next, next, desired);
  const incoming = new Map(next.variables.map(row => [row.path, row]));
  for (const [path, value] of desired) if (typeof value === 'number' && !Number.isFinite(Math.fround(value * numberScale(path, next)))) {
    throw new Error('The value for ' + path + ' exceeds the current native number range. Its source is retained; choose a representable value before importing.');
  }
  for (const [path, value] of desired) if (isCubicEasing(value) && easingPoints(value).some(point => !Number.isFinite(Math.fround(point)))) throw new Error('The cubic Bézier control points exceed the current native number range: ' + path + '.');
  // Incoming authored values retain precision in the new source snapshot.
  // Retained native/custom choices must survive projection against that snapshot
  // before a journal, Undo checkpoint or native value can be written.
  for (const [path, value] of desired) {
    const row = incoming.get(path);
    if (row && !sameLocalValue(value, importedValue(row))) assertNativeRoundTrip(row, value, next);
  }
  for (const [path, value] of desired) if (typeof value === 'object' && 'alias' in value && incoming.get(path)?.type === 'FLOAT' && numberScale(path, next) !== numberScale(value.alias, next)) throw new Error('This alias crosses incompatible native number units: ' + path + '. Map its uses explicitly before importing.');
  const metadataCurrent = existing?.getPluginData('foundry-mapping-version') === mappingVersion;
  const targetWorkspace = journal?.workspace ?? pullWorkspace;
  const switchingWorkspace = targetWorkspace !== undefined && targetWorkspace !== snapshotWorkspace;
  const persisted = readStored(figma.root, 'foundry-snapshot-head', isSavedSnapshot);
  const persistedTarget = persisted?.bundle.revision === next.revision && sameSourceValue(persisted.bundle.files, next.files) && sameSourceValue(persisted.bundle.nativeOptions, next.nativeOptions) &&
    (!receipt || receipt.sourceRevision !== next.revision || persisted.receipt === receipt.id);
  const resumedReversion = persisted && receipt && next.revision !== receipt.sourceRevision && persisted.bundle.revision === bundle?.revision && persisted.bundle.revision === receipt.sourceRevision &&
    sameSourceValue(persisted.bundle.files, bundle.files) && persisted.bundle.variables.length === next.variables.length &&
    persisted.bundle.variables.every(row => sameLocalValue(importedValue(row), desired.get(row.path)));
  if (!sourceBase && !pendingSourceBase && !switchingWorkspace && existing && existing.name === next.name + ' · Tokens' && metadataCurrent && (persistedTarget || resumedReversion) &&
    !journal && !figma.root.getPluginData('foundry-operation') && [...desired].every(([path, value]) => sameLocalValue(local.get(path), value))) {
    // Native Undo/Redo also restores document metadata. When it already restored
    // this source and the desired values, acknowledge in memory without another
    // document write: a redundant metadata write would clear native Redo. After
    // restart, an acknowledged edit already undone locally can likewise advance
    // in memory until that reversion is saved. Its receipt retains the old source.
    bundle = next; lastReceipt = receipt?.id ?? lastReceipt; consumedHere = !!receipt; pendingPull = undefined;
    snapshotHead = figma.root.getPluginData('foundry-snapshot-head');
    await inspect();
    post({ type: 'pulled', revision: next.revision, count: next.variables.length, unchanged: true }, { origin: '*' });
    return;
  }
  if (!sourceBase && !pendingSourceBase && !switchingWorkspace && existing && metadataCurrent && bundle?.revision === next.revision && sameSourceValue(bundle.nativeOptions, next.nativeOptions) && !journal && !figma.root.getPluginData('foundry-operation') && effective === local && [...desired].every(([path, value]) => sameLocalValue(local.get(path), value))) {
    if (existing.name !== next.name + ' · Tokens') existing.name = next.name + ' · Tokens';
    await inspect();
    post({ type: 'pulled', revision: next.revision, count: next.variables.length, unchanged: true }, { origin: '*' });
    return;
  }
  for (const row of next.variables) {
    const previous = rows.get(row.path);
    if (previous && previous.resolvedType !== row.type) throw new Error('Variable type changed: ' + row.path + '. Migrate this binding explicitly.');
  }
  await writeStoredAsync(figma.root, 'foundry-operation-head', { next, ...(pendingSourceBase ? { sourceBase: pendingSourceBase } : {}), beforeRevision: bundle?.revision ?? '', local: storedValues(local), desired: storedValues(desired), ...(receipt ? { receipt } : {}), ...(targetWorkspace ? { workspace: targetWorkspace } : {}) });
  const collection = existing ?? figma.variables.createVariableCollection(next.name + ' · Tokens');
  collection.setPluginData(collectionOwner, '1');
  collection.name = next.name + ' · Tokens';
  const mode = collection.defaultModeId;
  if (!existing) collection.renameMode(mode, 'Source');
  const previous = new Map(bundle?.variables.map(row => [row.path, row]) ?? []);
  const claimedVars = new Set([...rows.values()].map(item => item.id));
  const totalSteps = next.variables.length * 2;
  const batchSize = 25;
  let progressAt = Date.now();
  const runInBatches = async (step: (batch: VariableRow[], done: number) => void, start = 0): Promise<void> => {
    const sliceStart = Date.now();
    let index = start;
    while (index < next.variables.length) {
      const batch = next.variables.slice(index, index + batchSize);
      index = Math.min(index + batch.length, next.variables.length);
      step(batch, index);
      if (index < next.variables.length && Date.now() - sliceStart >= 8) break;
    }
    if (index < next.variables.length) {
      await new Promise<void>(resolve => { setTimeout(resolve, 0); });
      return runInBatches(step, index);
    }
  };
  await runInBatches((batch, prepared) => {
    for (const row of batch) {
      const previousVariable = rows.get(row.path);
      const adoptedExisting = !previousVariable && existing && !hasMappedVariables()
        ? existingAll.find(v => !v.remote && v.variableCollectionId === existing.id && !v.getPluginData(owner) && v.name === row.name && v.resolvedType === row.type && !claimedVars.has(v.id))
        : undefined;
      if (adoptedExisting) claimedVars.add(adoptedExisting.id);
      const variable = previousVariable ?? adoptedExisting ?? figma.variables.createVariable(row.name, collection, row.type);
      const expectedDescription = row.description + '\nSource: ' + row.file + ' · ' + row.path;
      if (metadataCurrent && sameSourceValue(previous.get(row.path), row) && variable.name === row.name && variable.description === expectedDescription) continue;
      variable.setPluginData(owner, row.path);
      if (!previousVariable) {
        const raw = variable.valuesByMode[mode];
        const initial = typeof raw === 'object' && 'r' in raw ? { ...raw, a: 'a' in raw ? raw.a : 1 } : raw;
        if (isFigmaValue(initial)) variable.setPluginData(initialOwner, JSON.stringify({ revision: next.revision, value: initial }));
      }
      variable.name = row.name;
      variable.description = expectedDescription;
      // Motion variables reject the scopes setter, including an empty array.
      if (row.type !== 'TIMING' && row.type !== 'EASING') variable.scopes = scopes(row);
      variable.hiddenFromPublishing = row.hiddenFromPublishing === true;
      rows.set(row.path, variable);
    }
    const now = Date.now();
    if (prepared === next.variables.length || now - progressAt >= 80) {
      post({ type: 'progress', message: `Preparing variables: ${prepared} / ${next.variables.length}`, done: prepared, total: totalSteps }, { origin: '*' });
      progressAt = now;
    }
  });
  const current = localValues(rows, mode, journal ? next : undefined);
  if ([...local].some(([path, value]) => !sameLocalValue(current.get(path), value))) throw new Error('Figma values changed during the pull. Pull again to review the current values.');
  await runInBatches((batch, applied) => {
    for (const row of batch) {
      const variable = rows.get(row.path);
      if (!variable) throw new Error('Variable missing: ' + row.path);
      const value = desired.get(row.path);
      if (value === undefined) throw new Error('The pull value is missing: ' + row.path);
      if (!sameLocalValue(current.get(row.path), value) || nativeScale(variable, mode) !== numberScale(row.path, next) || variable.getPluginData('foundry-value-scale-pending')) {
        const alias = typeof value === 'object' && 'alias' in value ? value.alias : undefined;
        const target = alias ? rows.get(alias) : undefined;
        if (alias && !target) throw new Error('Alias target missing: ' + alias);
        if (target) writeNative(variable, mode, figma.variables.createVariableAlias(target), numberScale(row.path, next));
        else if (isFigmaValue(value)) writeNative(variable, mode, value, numberScale(row.path, next));
        else throw new Error('The pull alias is missing: ' + row.path);
      }
      variable.hiddenFromPublishing = row.hiddenFromPublishing === true;
      if (variable.getPluginData(initialOwner)) variable.setPluginData(initialOwner, '');
    }
    const now = Date.now();
    if (applied === next.variables.length || now - progressAt >= 80) {
      post({ type: 'progress', message: `Applying values: ${applied} / ${next.variables.length}`, done: next.variables.length + applied, total: totalSteps }, { origin: '*' });
      progressAt = now;
    }
  });
  for (const [path, variable] of rows) {
    if (incoming.has(path)) continue;
    variable.description = 'Removed from source. Kept to preserve existing component bindings.\n' + variable.description;
    variable.hiddenFromPublishing = true;
  }
  const styleResult = await syncCompositeStyles(next, rows);
  if (styleResult.warnings.length) figma.notify(styleResult.warnings[0] ?? 'Some composite styles skipped.', { timeout: 6000 });
  collection.setPluginData('foundry-mapping-version', mappingVersion);
  if (targetWorkspace !== undefined) activateWorkspace(targetWorkspace);
  if (receipt && !pendingSourceBase && (sourceBase || await readSourceAcknowledgement(figma, workspaceId))) await saveSourceAcknowledgement(figma, { bundle: next, receipt: receipt.id, workspace: workspaceId });
  await saveBundleAsync(next, receipt?.id, pendingSourceBase);
  conceptFile = false; libraryPull = false;
  pullWorkspace = undefined;
  consumedHere = !!receipt;
  figma.root.setPluginData('foundry-operation-head', '');
  figma.root.setPluginData('foundry-operation', '');
  pendingPull = undefined;
  figma.commitUndo();
  await inspect();
  post({ type: sourceEditing || pendingSourceBase ? 'source-edited' : 'pulled', revision: next.revision, count: next.variables.length }, { origin: '*' });
}

async function inspectSelection() {
  let document = figma.root.getPluginData('foundry-document-identity') || figma.fileKey;
  if (!document) { document = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2); figma.root.setPluginData('foundry-document-identity', document); }
  const selection = figma.currentPage?.selection ?? [];
  const selected = await inspectNodeSelection(selection, owner);
  post({ type: 'document', document, fileKey: figma.fileKey ?? '', name: figma.root.name || 'Figma file', selection: selected }, { origin: '*' });
}

function isAdoptableVariable(variable: Variable): boolean {
  if (variable.remote || variable.getPluginData(owner) || variable.getPluginData('foundry-retired-name')) return false;
  if (variable.resolvedType === 'COLOR' || variable.resolvedType === 'FLOAT') return true;
  if (variable.resolvedType === 'STRING') {
    return !variable.scopes.length || variable.scopes.includes('FONT_FAMILY') || variable.scopes.includes('ALL_SCOPES');
  }
  return false;
}

async function inspect() {
  refreshSnapshot();
  if (bundle) {
    const acknowledgedSource = await readSourceAcknowledgement(figma, workspaceId);
    if (acknowledgedSource && !isOlderReceipt(acknowledgedSource.receipt, lastReceipt)) {
      sourceBase = sameSourceValue(bundle.files, acknowledgedSource.bundle.files) ? undefined : acknowledgedSource.bundle;
    }
  }
  await inspectSelection();
  const management = await managed(), { collection, rows } = management;
  const cellCache = new Map<string, Record<string, string> | undefined>();
  const sourceRows = new Map(bundle?.variables.map(row => [row.path, row]) ?? []);
  const unitConflicts = collection ? [...rows].flatMap(([path, variable]) => {
    const conflict = nativeUnitConflict(variable, mappedMode(variable, path, cellCache) ?? collection.defaultModeId, sourceRows.get(path));
    return conflict ? [{ path, ...conflict }] : [];
  }) : [];
  const local = collection && !unitConflicts.length ? localValues(rows, collection.defaultModeId, undefined, cellCache) : new Map<string, LocalValue>();
  let changed = 0;
  let issue = startupError || ('mappingIssue' in management ? management.mappingIssue : '') || (collection && collection.modes.length !== 1 && !hasMappedVariables() ? 'Additional Figma modes require an explicit source mapping. Changes cannot be sent until those modes are mapped.' : '');
  try { changed = bundle ? changedValues(bundle, local).changes.length : 0;

  }
  catch (error) { issue ||= error instanceof Error && /mapping is read-only/u.test(error.message) ? 'Review the Figma edits in Tokens before syncing.' : error instanceof Error ? error.message : String(error); }
if (sourceBase && bundle) changed += sourceBase.files.filter(file => bundle?.files.find(item => item.path === file.path)?.text !== file.text).length + bundle.files.filter(file => !sourceBase?.files.some(item => item.path === file.path)).length;
  if (bundle && !issue && !unitConflicts.length) {
    try {
      const observed = await observeSubmission(figma, bundle.revision, local, workspaceId, lastReceipt, consumedHere || !!workspaceId && snapshotWorkspace === workspaceId);
      intentId = observed.intentId; intentSequence = observed.intentSequence; lastReceipt = observed.receipt; consumedHere = false;
    } catch (error) { issue = error instanceof Error ? error.message : 'Native submission recovery could not be saved on this device.'; }
  }
  if (unitConflicts.length) issue = 'A value changed during native unit conversion. Choose its units before resuming the pull.';
  const clientId = currentRequest?.client;
  const useDelta = !!clientId && deltaClients.has(clientId);
  const prevState = useDelta ? lastSentState.get(clientId) : undefined;
  const bundleUnchanged = useDelta && !!bundle && prevState?.bundle === bundle;
  const sourceBaseUnchanged = useDelta && !!sourceBase && prevState?.sourceBase === sourceBase;
  if (useDelta) {
    lastSentState.set(clientId, {
      ...(bundle ? { bundle } : {}),
      ...(sourceBase ? { sourceBase } : {}),
    });
  }
  const localCollections = await figma.variables.getLocalVariableCollectionsAsync();
  const mappedIds = new Set([...rows.values()].map(variable => variable.id));
  const managedCollectionIds = new Set([
    ...localCollections.filter(item => item.getPluginData(collectionOwner) === '1').map(item => item.id),
    ...(collection ? [collection.id] : []),
    ...[...rows.values()].map(variable => variable.variableCollectionId),
  ]);
  const unmappedVariables = bundle && !conceptFile
    ? management.all
        .filter(variable => managedCollectionIds.has(variable.variableCollectionId) && !mappedIds.has(variable.id) && isAdoptableVariable(variable))
        .map(variable => ({ id: variable.id, name: variable.name, description: variable.description, resolvedType: variable.resolvedType, variableCollectionId: variable.variableCollectionId, scopes: variable.scopes, hiddenFromPublishing: variable.hiddenFromPublishing, valuesByMode: variable.valuesByMode }))
    : [];
  const unmappedCollections = unmappedVariables.length
    ? localCollections
        .filter(item => unmappedVariables.some(variable => variable.variableCollectionId === item.id))
        .map(item => ({ id: item.id, name: item.name, defaultModeId: item.defaultModeId, modes: item.modes.map(mode => ({ modeId: mode.modeId, name: mode.name })) }))
    : [];
  const mappedVariablePaths = unmappedVariables.length
    ? [...rows].map(([path, variable]) => ({ id: variable.id, path }))
    : [];
  post({ type: 'state', ...(bundleUnchanged ? { bundleUnchanged: true } : { bundle }), ...(sourceBase ? (sourceBaseUnchanged ? { sourceBaseUnchanged: true } : { sourceBase }) : {}), changed, acknowledgedReceipt: lastReceipt, intentId, intentSequence,
    local: [...local].map(([path, value]) => ({ path, value })), collectionId: collection?.id,
    ...(unmappedVariables.length ? { unmappedVariables, unmappedCollections, mappedVariablePaths } : {}),
    unmappedModes: await unmappedModes(rows, cellCache), recovery: !!mappingJournal() || !!readJournal() || figma.root.getPluginData('foundry-operation') !== '', unitConflicts, ...(issue ? { issue } : {}) }, { origin: '*' });
  post({ type: 'native-collections', collections: localCollections.map(item => ({ id: item.id, name: item.name, modes: item.modes, variableCount: management.all.filter(variable => !variable.remote && variable.variableCollectionId === item.id).length })) }, { origin: '*' });
  const sourcePaths = new Set(bundle?.variables.map(row => row.path));
  post({ type: 'library-available', name: libraryAdapter?.name ?? '', compatible: !!bundle && !!libraryAdapter && (libraryAdapter.required ?? []).every(path => sourcePaths.has(path)) }, { origin: '*' });
}

async function handle(message: { type?: string; bundle?: FigmaBundle; path?: string; value?: FigmaValue; expected?: LocalValue; revision?: string; sourceProposal?: TokenProposal; nativeValues?: StoredValues; sourceRevision?: string; expectedNative?: number; id?: string; origin?: string; choices?: PullChoice[]; acknowledgement?: FigmaAcknowledgement; connection?: string; workspace?: string; name?: string; expires?: number; concept?: boolean; sourceForms?: SourceForm[]; switch?: { revision: string; sourceRevision?: string; nativeValues: StoredValues }; sourceBase?: FigmaBundle; mappingChoices?: MappingChoice[]; serial?: number; primaryCollectionId?: string; variableByGroup?: Record<string, string>; fromPath?: string; fromId?: string; toPath?: string; bindingKind?: 'variable' | 'style'; styleType?: 'TEXT' | 'EFFECT' | 'PAINT'; scope?: CanvasScope; field?: string; property?: ApplyTargetProperty; includeDescendants?: boolean; tokenType?: string; tokenValue?: unknown; tokenPath?: string }) {
  if (message.type === 'pull' && !message.bundle) throw new Error('The source snapshot message is incomplete.');
  if (message.type === 'restore-source-forms' || message.type === 'save-source-forms') {
    try {
      if (message.type === 'restore-source-forms') post({ type: 'source-forms', forms: await restoreSourceForms(figma) }, { origin: '*' });
      else {
        if (!message.sourceForms) throw new Error('The source forms are incomplete.');
        await saveSourceForms(figma, message.sourceForms);
        post({ type: 'source-forms-saved' }, { origin: '*' });
      }
    } catch (error) { post({ type: 'source-forms-error', message: error instanceof Error ? error.message : 'Source forms could not be saved.' }, { origin: '*' }); }
    return;
  }
  if (message.type === 'open-workspace' && message.id && /^[a-f0-9]{64}$/u.test(message.id)) {
    const targetOrigin = typeof message.origin === 'string' && isAllowedFoundryOrigin(message.origin) ? message.origin : 'https://foundry.lindstruct.com';
    figma.openExternal(targetOrigin + '/?workspace=' + message.id);
    return;
  }
  if (message.type === 'open-foundry' && message.connection) {
    const queryIndex = message.connection.indexOf('/#pair=');
    const targetOrigin = queryIndex > 0 ? message.connection.slice(0, queryIndex) : '';
    const suffix = queryIndex > 0 ? message.connection.slice(queryIndex) : '';
    const validSuffix = /^\/#pair=[a-f0-9]{64}&secret=[a-f0-9]{64}&document=[^&]+&name=[^&]+(?:&role=(?:library|concept))?(?:&seed=1)?$/u;
    if (!isAllowedFoundryOrigin(targetOrigin) || !validSuffix.test(suffix)) throw new Error('The Foundry pairing link is invalid.');
    figma.openExternal(message.connection);
    return;
  }
  if (message.type === 'open-public-editor') {
    figma.openExternal('https://foundry.lindstruct.com');
    return;
  }
  if (message.type === 'restore-connection' || message.type === 'remember-connection') {
    try {
      if (message.type === 'restore-connection') { await restoreConnection(connectionAPI, async (connection, concept) => { conceptFile = concept === true; activateWorkspace(/\/figma\/workspaces\/([a-f0-9]{64})\/files\//u.exec(connection)?.[1] ?? ''); await inspect(); }); }
      else if (message.connection) {
        await rememberConnection(connectionAPI, message.connection, message.name ?? '', message.expires, message.concept === true);
        conceptFile = message.concept === true;
        activateWorkspace(/\/figma\/workspaces\/([a-f0-9]{64})\/files\//u.exec(message.connection)?.[1] ?? '');
        post({ type: 'connection-saved' }, { origin: '*' });
      }
    } catch {
      post({ type: 'connection-storage-error', message: 'The connection could not be saved on this device. Keep its code to reconnect after closing the plugin.' }, { origin: '*' });
    }
    return;
  }
  if (message.type === 'forget-connection') { await forgetConnection(connectionAPI); conceptFile = false; return; }
  if (message.type === 'inspect') return inspect();
  if (message.type === 'read-native-variables') {
    const collections = await figma.variables.getLocalVariableCollectionsAsync();
    const variables = await figma.variables.getLocalVariablesAsync();
    post({
      type: 'native-variables-snapshot',
      name: figma.root.name || 'Figma tokens',
      collections: collections.map(item => ({ id: item.id, name: item.name, defaultModeId: item.defaultModeId, modes: item.modes.map(mode => ({ modeId: mode.modeId, name: mode.name })) })),
      variables: variables.filter(variable => !variable.remote).map(variable => ({ id: variable.id, name: variable.name, description: variable.description, resolvedType: variable.resolvedType, variableCollectionId: variable.variableCollectionId, scopes: variable.scopes, hiddenFromPublishing: variable.hiddenFromPublishing, valuesByMode: variable.valuesByMode })),
    }, { origin: '*' });
    return;
  }
  if (message.type === 'adopt-native' && message.bundle) {
    if (readJournal() || mappingJournal() || startupError) throw new Error('Finish recovery before importing Figma variables.');
    if (bundle) throw new Error('Clear or switch the active source before importing Figma variables.');
    if (message.primaryCollectionId) figma.root.setPluginData('foundry-native-primary', message.primaryCollectionId);
    const review = await prepareMapping(message.bundle, message.variableByGroup);
    const choices: MappingChoice[] = review.groups.map(group => {
      const preferred = message.variableByGroup?.[group.key];
      const match = preferred && group.candidates.some(candidate => candidate.id === preferred) ? preferred : group.selected;
      return { group: group.key, variable: match };
    });
    return finishMapped(message.bundle, review, choices, undefined, undefined, false, false, '');
  }
  if (message.type === 'pull' && message.bundle && message.concept === false || message.type === 'resume-pull' && readJournal()) libraryPull = true;
  const isCanvasAction = ['apply-token', 'swap-token', 'detach-binding', 'select-token-layers'].includes(message.type ?? '');
  if (conceptFile && message.type !== 'cancel-pull' && !isCanvasAction && !(libraryPull && ['pull', 'apply-mappings', 'resolve-pull', 'resume-pull'].includes(message.type ?? ''))) throw new Error('Concept files use shared library tokens. Open the library file to edit token definitions.');
  if (message.type === 'apply-token' && message.tokenPath && message.tokenType && message.property) {
    const result = await applyTokenToSelection({
      path: message.tokenPath,
      tokenType: message.tokenType,
      property: message.property,
      tokenValue: message.tokenValue,
      includeDescendants: message.includeDescendants === true,
      ...(bundle ? { bundle } : {}),
      owner,
      isConcept: conceptFile,
    });
    figma.notify(result.message, result.ok ? undefined : { error: true });
    await inspect();
    post({ type: 'canvas-result', action: 'apply-token', ...result }, { origin: '*' });
    return;
  }
  if (message.type === 'swap-token' && message.fromPath && message.toPath && message.bindingKind && message.scope) {
    const result = await swapTokenBindings({
      fromPath: message.fromPath,
      ...(message.fromId ? { fromId: message.fromId } : {}),
      toPath: message.toPath,
      kind: message.bindingKind,
      ...(message.styleType ? { styleType: message.styleType } : {}),
      scope: message.scope,
      ...(message.field ? { field: message.field } : {}),
      ...(bundle ? { bundle } : {}),
      owner,
      isConcept: conceptFile,
    });
    figma.notify(result.message, result.ok ? undefined : { error: true });
    await inspect();
    post({ type: 'canvas-result', action: 'swap-token', ...result }, { origin: '*' });
    return;
  }
  if (message.type === 'detach-binding' && message.path && message.bindingKind && message.scope) {
    const result = await detachTokenBinding({
      path: message.path,
      ...(message.id ? { id: message.id } : {}),
      kind: message.bindingKind,
      ...(message.field ? { field: message.field } : {}),
      scope: message.scope,
      owner,
    });
    figma.notify(result.message, result.ok ? undefined : { error: true });
    await inspect();
    post({ type: 'canvas-result', action: 'detach-binding', ...result }, { origin: '*' });
    return;
  }
  if (message.type === 'select-token-layers' && message.path && message.bindingKind) {
    const result = await selectMatchingLayers({
      path: message.path,
      ...(message.id ? { id: message.id } : {}),
      kind: message.bindingKind,
      scope: message.scope === 'subtree' ? 'subtree' : 'page',
      ...(bundle ? { bundle } : {}),
      owner,
    });
    figma.notify(result.message, result.ok ? undefined : { error: true });
    await inspectSelection();
    post({ type: 'canvas-result', action: 'select-token-layers', ...result }, { origin: '*' });
    return;
  }
  refreshSnapshot();
  if (message.type === 'refresh-mappings' && pendingMapping) { if (pendingMapping.sourceHead !== figma.root.getPluginData('foundry-snapshot-head')) throw new Error('The current source changed. Restart this mapping review.'); const review = await prepareMapping(pendingMapping.next); pendingMapping = { ...pendingMapping, review }; post({ type: 'mapping-review', review }, { origin: '*' }); return; }
  if (message.type === 'apply-mappings' && message.mappingChoices) {
    if (!pendingMapping || message.id !== pendingMapping.review.id) throw new Error('Refresh the native mapping review before applying it.');
    const pending = pendingMapping;
    if (pending.sourceHead !== figma.root.getPluginData('foundry-snapshot-head')) throw new Error('The current source changed. Restart this mapping review.');
    return finishMapped(pending.next, pending.review, message.mappingChoices, pending.sourceBase, pending.receipt, pending.sourceEdit, false, pending.workspace ?? workspaceId);
  }
  if (message.type === 'edit-source' && message.bundle && bundle) {
    if (readJournal() || startupError) throw new Error('Finish the interrupted update before editing sources.');
    if (message.revision !== bundle.revision || message.sourceRevision !== sourceBase?.revision) throw new Error('The source changed. Review your retained edit again.');
    const management = await managed(), { rows, collection } = management;
    const current = collection ? localValues(rows, collection.defaultModeId) : new Map<string, LocalValue>();
    if (!message.nativeValues || !sameSourceValue(storedValues(current), message.nativeValues)) throw new Error('Figma values changed. Review your retained source edit again.');
    if (sourceDigest(message.bundle.files) !== message.bundle.revision) throw new Error('The source edit revision is invalid.');
    const before = sourceBase ? sameSourceValue(sourceBase.files, message.bundle.files) ? undefined : sourceBase : sameSourceValue(bundle.files, message.bundle.files) ? undefined : bundle;
    // Authored work is saved even when a native type needs separate migration.
    if (('mappingIssue' in management || collection && collection.modes.length !== 1 && !hasMappedVariables()) && !message.bundle.variables.some(row => row.target)) {
      figma.commitUndo();
      await saveBundleAsync({ ...message.bundle, variables: bundle.variables }, lastReceipt, before);
      await inspect();
      post({ type: 'source-edited' }, { origin: '*' });
      return;
    }
    sourceEditing = true;
    try { await pull(message.bundle, undefined, current, undefined, undefined, before); }
    finally { sourceEditing = false; }
    return;
  }
  if (message.type === 'resolve-native-unit' && message.path && typeof message.value === 'number' && message.expectedNative !== undefined) {
    const { rows, collection } = await managed();
    const variable = rows.get(message.path);
    const source = bundle?.variables.some(row => row.path === message.path) || readJournal()?.next.variables.some(row => row.path === message.path);
    if (!variable || !collection || !source) throw new Error('The unit review no longer matches the source snapshot.');
    resolveNativeUnit(variable, collection.defaultModeId, message.expectedNative, message.value, numberScale(message.path, readJournal()?.next ?? bundle));
    await inspect();
    post({ type: 'native-unit-resolved' }, { origin: '*' });
    return;
  }
  if (message.type === 'resume-pull') {
    const mapped = mappingJournal();
    if (mapped) { const review = await prepareMapping(mapped.next); pendingMapping = { next: mapped.next, review, sourceHead: figma.root.getPluginData('foundry-snapshot-head'), ...(mapped.sourceBase ? { sourceBase: mapped.sourceBase } : {}), ...(mapped.receipt ? { receipt: mapped.receipt } : {}), ...(mapped.sourceEdit ? { sourceEdit: true } : {}), ...(mapped.workspace !== undefined ? { workspace: mapped.workspace } : {}) }; post({ type: 'mapping-review', review }, { origin: '*' }); return; }
    const journal = readJournal();
    if (!journal) throw new Error('There is no saved pull to resume. Pull the source snapshot again.');
    return pull(journal.next, undefined, undefined, journal.receipt, journal);
  }
  if (message.type === 'cancel-pull') {
    pendingMapping = undefined; sourceEditing = false;
    pendingPull = undefined;

    pullWorkspace = undefined;
    libraryPull = false;
    post({ type: 'pull-cancelled' }, { origin: '*' });
    return;
  }
  if (message.type === 'resolve-pull') {
    if (!pendingPull || message.id !== pendingPull.id || !message.choices) throw new Error('This conflict review is out of date. Pull again.');
    return pull(pendingPull.next, message.choices, pendingPull.local, pendingPull.receipt, pendingPull.journal);
  }
  if (message.type === 'build-library') {
    if (!libraryAdapter || !bundle) throw new Error('Open a source snapshot and build this plugin with the design system library adapter.');
    if (readJournal() || startupError || figma.root.getPluginData('foundry-operation')) throw new Error('Complete source recovery before building the UI kit.');
    const { rows, collection } = await managed();
    if (!collection || (collection.modes.length !== 1 && !hasMappedVariables())) throw new Error('Map the source variables and modes before building the UI kit.');
    const paths = new Set(bundle.variables.map(row => row.path));
    const current = new Map([...rows].filter(([path]) => paths.has(path)));
    if (current.size !== paths.size || !(libraryAdapter.required ?? []).every(path => current.has(path))) throw new Error('Open the ' + libraryAdapter.name + ' source snapshot before building its UI kit.');
    if ([...current].some(([path, variable]) => nativeScale(variable, mappedMode(variable, path) ?? collection.defaultModeId) !== numberScale(path))) throw new Error('Open the source snapshot again to apply native number units before building the UI kit.');
    const result = await libraryAdapter.build(current);
    post({ type: 'library-built', ...result }, { origin: '*' });
    return;
  }
  if (message.type === 'pull' && message.bundle) {
    if (message.switch) {
      const { rows, collection } = await managed(), current = collection ? localValues(rows, collection.defaultModeId) : new Map<string, LocalValue>();
      if (message.switch.revision !== bundle?.revision || message.switch.sourceRevision !== sourceBase?.revision || !sameSourceValue(storedValues(current), message.switch.nativeValues)) throw new Error('The current source or Figma values changed. Review switching again.');
      if (readJournal() || mappingJournal() || startupError) throw new Error('Finish recovery before switching sources.');
      if (message.sourceBase && sourceDigest(message.sourceBase.files) !== message.sourceBase.revision) throw new Error('The destination source baseline is invalid.');
    } else if (sourceBase && !message.acknowledgement && !sameSourceValue(bundle?.files, message.bundle.files)) throw new Error('Review the pending source edits before switching sources.');
    pendingPull = undefined;

    pullWorkspace = message.switch ? message.workspace ?? '' : message.workspace;
    // Mark only the mutation phase in a later pull; retry can repair an interrupted import using stable path IDs.
    switchingSource = !!message.switch;
    try { await pull(message.bundle, undefined, undefined, message.acknowledgement, undefined, message.sourceBase); }
    finally { switchingSource = false; }
    return;
  }
  if (message.type === 'proposal') {
    if (readJournal() || startupError) throw new Error('Complete recovery before sending changes to Foundry.');
    if (!bundle) throw new Error('Pull a source snapshot first.');
    const { collection, rows } = await managed();
    if (!collection && bundle.variables.length) throw new Error('The managed collection is missing.');
    if (collection && collection.modes.length !== 1 && !hasMappedVariables()) throw new Error('Additional Figma modes require an explicit source mapping before exporting changes.');
    activateWorkspace(message.id ?? workspaceId);
    const local = collection ? localValues(rows, collection.defaultModeId) : new Map<string, LocalValue>();
    const observed = await observeSubmission(figma, bundle.revision, local, workspaceId, lastReceipt, consumedHere || !!workspaceId && snapshotWorkspace === workspaceId);
    intentId = observed.intentId; intentSequence = observed.intentSequence; lastReceipt = observed.receipt; consumedHere = false;
    let proposal = changedValues(bundle, local);
    if (sourceBase) {
      if (!message.sourceProposal || message.sourceProposal.sourceRevision !== sourceBase.revision || message.revision !== bundle.revision || !message.nativeValues || !sameSourceValue(message.nativeValues, storedValues(local))) throw new Error('Refresh the source edits before sending them.');
      for (const change of message.sourceProposal.changes) if (!change.source || change.before !== (sourceBase.files.find(file => file.path === change.source?.file)?.text ?? null)) throw new Error('The source edit baseline is invalid.');
      proposal = message.sourceProposal;
    }
    post({ type: 'proposal', ...(message.serial === undefined ? {} : { serial: message.serial }), proposal: await identifySubmission(proposal, lastReceipt, message.id ?? '', intentId, intentSequence) }, { origin: '*' });
    return;
  }
  if (message.type === 'restore-preview' && message.path && bundle) {
    if (readJournal() || mappingJournal() || startupError) throw new Error('Finish recovery before restoring a preview.');
    if (message.revision !== bundle.revision || message.expected === undefined) throw new Error('The source changed. Review this preview again.');
    const { rows, collection } = await managed(), variable = rows.get(message.path), row = bundle.variables.find(item => item.path === message.path);
    if (!collection || !variable || !row) throw new Error('Review the Figma mapping before restoring this preview.');
    const current = localValues(rows, collection.defaultModeId).get(message.path);
    if (!sameLocalValue(current, message.expected)) throw new Error('Figma changed during review. Refresh this preview before restoring.');
    const alias = row.alias ? rows.get(row.alias) : undefined;
    if (row.alias && !alias) throw new Error('The source reference has no native variable. Review its mapping.');
    figma.commitUndo();
    writeNative(variable, mappedMode(variable, row.path) ?? collection.defaultModeId, alias ? figma.variables.createVariableAlias(alias) : row.value, numberScale(row.path));
    figma.commitUndo(); await inspect(); post({ type: 'preview-restored' }, { origin: '*' }); return;
  }
  throw new Error('The ' + (message.type ?? 'native') + ' request is unsupported or incomplete. Refresh Figma and retry.');
}

figma.showUI(__html__, { width: 520, height: 720, themeColors: true });
try { bundle = readBundle(); workspaceId = snapshotWorkspace; } catch { startupError = 'The saved source snapshot is damaged. Restore the file before importing.'; }
const receive: MessageEventHandler = (message: unknown) => {
  if (!isRecord(message)) return;
  const type = message['type'];
  if (typeof type !== 'string') return;
  const bindingKind = parseBindingKind(message['bindingKind']);
  const styleType = parseStyleType(message['styleType']);
  const scope = parseCanvasScope(message['scope']);
  const input = { type, ...(isBundle(message['bundle']) ? { bundle: message['bundle'] } : {}),
    ...(isTokenProposal(message['sourceProposal']) ? { sourceProposal: message['sourceProposal'] } : {}),
    ...(typeof message['sourceRevision'] === 'string' ? { sourceRevision: message['sourceRevision'] } : {}),
    ...(isStoredValues(message['nativeValues']) ? { nativeValues: message['nativeValues'] } : {}),
    ...(typeof message['client'] === 'string' && /^[a-f0-9]{64}$/u.test(message['client']) ? { client: message['client'] } : {}),
    ...(typeof message['connection'] === 'string' ? { connection: message['connection'] } : {}),
    ...(typeof message['name'] === 'string' ? { name: message['name'] } : {}),
    ...(typeof message['workspace'] === 'string' && (message['workspace'] === '' || /^[a-f0-9]{64}$/u.test(message['workspace'])) ? { workspace: message['workspace'] } : {}),
    ...(typeof message['concept'] === 'boolean' ? { concept: message['concept'] } : {}),
    ...(isMappingChoices(message['mappingChoices']) ? { mappingChoices: message['mappingChoices'] } : {}),
    ...(isBundle(message['sourceBase']) ? { sourceBase: message['sourceBase'] } : {}),
    ...(isRecord(message['switch']) && typeof message['switch']['revision'] === 'string' && (message['switch']['sourceRevision'] === undefined || typeof message['switch']['sourceRevision'] === 'string') && isStoredValues(message['switch']['nativeValues']) ? { switch: { revision: message['switch']['revision'], ...(typeof message['switch']['sourceRevision'] === 'string' ? { sourceRevision: message['switch']['sourceRevision'] } : {}), nativeValues: message['switch']['nativeValues'] } } : {}),
    ...(isSourceForms(message['sourceForms']) ? { sourceForms: message['sourceForms'] } : {}),
    ...(typeof message['serial'] === 'number' && Number.isSafeInteger(message['serial']) && message['serial'] > 0 ? { serial: message['serial'] } : {}),
    ...(typeof message['expires'] === 'number' && Number.isFinite(message['expires']) ? { expires: message['expires'] } : {}),
    ...(typeof message['origin'] === 'string' ? { origin: message['origin'] } : {}),
    ...(typeof message['id'] === 'string' ? { id: message['id'] } : {}),
    ...(isAcknowledgement(message['acknowledgement']) ? { acknowledgement: message['acknowledgement'] } : {}),
    ...(isUnknownArray(message['choices']) && message['choices'].every(isPullChoice) ? { choices: message['choices'] } : {}),
    ...(typeof message['path'] === 'string' ? { path: message['path'] } : {}),
    ...(isFigmaValue(message['value']) ? { value: message['value'] } : {}),
    ...(isLocalValue(message['expected']) ? { expected: message['expected'] } : {}),
    ...(typeof message['revision'] === 'string' ? { revision: message['revision'] } : {}),
    ...(typeof message['primaryCollectionId'] === 'string' ? { primaryCollectionId: message['primaryCollectionId'] } : {}),
    ...(isRecord(message['variableByGroup']) && Object.values(message['variableByGroup']).every(value => typeof value === 'string') ? { variableByGroup: Object.fromEntries(Object.entries(message['variableByGroup']).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) } : {}),
    ...(message['acceptDelta'] === true ? { acceptDelta: true } : {}),
    ...(typeof message['expectedNative'] === 'number' && Number.isFinite(message['expectedNative']) ? { expectedNative: message['expectedNative'] } : {}),
    ...(typeof message['fromPath'] === 'string' ? { fromPath: message['fromPath'] } : {}),
    ...(typeof message['fromId'] === 'string' ? { fromId: message['fromId'] } : {}),
    ...(typeof message['toPath'] === 'string' ? { toPath: message['toPath'] } : {}),
    ...(bindingKind ? { bindingKind } : {}),
    ...(styleType ? { styleType } : {}),
    ...(scope ? { scope } : {}),
    ...(typeof message['field'] === 'string' ? { field: message['field'] } : {}),
    ...(isApplyProperty(message['property']) ? { property: message['property'] } : {}),
    ...(typeof message['includeDescendants'] === 'boolean' ? { includeDescendants: message['includeDescendants'] } : {}),
    ...(typeof message['tokenType'] === 'string' ? { tokenType: message['tokenType'] } : {}),
    ...('tokenValue' in message ? { tokenValue: message['tokenValue'] } : {}),
    ...(typeof message['tokenPath'] === 'string' ? { tokenPath: message['tokenPath'] } : {}) };
  queue = queue.then(async () => {
    if (input.acceptDelta && input.client) deltaClients.add(input.client);
    currentRequest = input;
    try { await handle(input); return undefined; }
    catch (error) {
      const detail = error instanceof Error ? error.message : 'Figma could not complete the request.';
      console.error('Foundry controller error', detail);
      figma.notify(detail, { error: true, timeout: 8000 });
      post({ type: 'error', message: detail, ...(isRecord(error) && typeof error['code'] === 'string' ? { code: error['code'] } : {}) }, { origin: '*' });
      currentRequest = undefined;
      await inspect().catch(() => undefined);
      return undefined;
    } finally { currentRequest = undefined; }
  });
};
Reflect.set(figma.ui, 'onmessage', receive);
if (typeof figma.on === 'function') {
  let selectionTimer: ReturnType<typeof setTimeout> | undefined;
  figma.on('selectionchange', () => {
    if (selectionTimer !== undefined) clearTimeout(selectionTimer);
    selectionTimer = setTimeout(() => {
      selectionTimer = undefined;
      queue = queue.then(() => inspectSelection()).catch(() => undefined);
    }, 120);
  });
}
