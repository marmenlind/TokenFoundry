import type { FigmaBundle, TokenProposal } from '../integrations/figma/contract.ts';
import { changedValues, isLocalValue, type LocalValue, type PullConflict } from '../integrations/figma/merge.ts';
import type { MappingReview } from '../integrations/figma/mapping-review.ts';
import type { NativeCollectionInfo } from '../integrations/figma/native-mapping.ts';
import type { ConflictDraft } from '../integrations/figma/recovery.ts';
import { sourceChanges } from '../integrations/figma/source-changes.ts';
import type { parseConnection } from '../integrations/figma/transport.ts';
import type { RepositoryConflict } from '../lib/repository-conflict.ts';
import { openWorkspace, type Workspace } from '../lib/workspace.ts';
import type { NativeUnitConflict } from './native-values.ts';
import { sourceWorkspace } from './source-editing.ts';
import type { SourceForm } from './source-forms.ts';
import { SyncOrder } from './sync-order.ts';
import {
  DEFAULT_FOUNDRY_ORIGIN,
  type FileContext,
  type NativeSnapshot,
  type PluginView,
  type PluginWorkspace,
  type PullReviewState,
  type ServerConflictReview,
  type SourceConnectionPrompt,
} from './ui-types.ts';

export type ParsedConnection = ReturnType<typeof parseConnection>;

export interface PluginState {
  syncOrder: SyncOrder;
  mappingOpen: boolean;
  sourceBase: FigmaBundle | undefined;
  sourceForms: SourceForm[];
  pendingSourceForm: SourceForm | undefined;
  sourceFormsReady: boolean;
  view: PluginView;
  fileContext: FileContext;
  workspace: PluginWorkspace | undefined;
  savedConcept: boolean;
  foundryOrigin: string;
  sourceConnection: SourceConnectionPrompt | undefined;
  switchConflicts: RepositoryConflict[];
  switchDrafts: ConflictDraft[];
  savingSwitch: SourceConnectionPrompt | undefined;
  completingSwitch:
    | {
        revision: string;
        originals: SourceForm[];
        carried: SourceForm[];
        offline: boolean;
        previous: ParsedConnection | undefined;
      }
    | undefined;
  documentIdentity: string;
  restoredWorkspace: string | undefined;
  pairing: { id: string; secret: string; started: number } | undefined;
  serverReview: ServerConflictReview | undefined;
  reviewWrites: Promise<void>;
  syncing: boolean;
  resumeRequired: boolean;
  retry: { failures: number; after: number };
  retryConnection: { code: string; resume: boolean } | undefined;
  offline: boolean;
  receipt: string;
  nativeSnapshot: NativeSnapshot;
  sourceReviewNeeded: boolean;
  bundle: FigmaBundle | undefined;
  local: Map<string, unknown>;
  changed: number;
  nativeIssue: string;
  unmappedNative: { collection: string; modes: string[] }[];
  message: string;
  alertMessage: string;
  notice: string;
  busy: boolean;
  nativeBusy: boolean;
  refreshing: boolean;
  activeAction: string | undefined;
  progressDetail: { message: string; value?: number } | undefined;
  recovery: boolean;
  unitConflicts: NativeUnitConflict[];
  connectionText: string;
  connection: ParsedConnection | undefined;
  connectionAttempt:
    | {
        target: ParsedConnection;
        workspace: PluginWorkspace | undefined;
        name: string;
        expires?: number;
      }
    | undefined;
  nativeCollections: NativeCollectionInfo[];
  mappingReview: MappingReview | undefined;
  savedConnection: string;
  connectionProblem: string;
  conflicts: PullConflict[];
  pullDrafts: ConflictDraft[];
  pullReview: PullReviewState | undefined;
  exported: TokenProposal | undefined;
  library: string;
  libraryCompatible: boolean;
  proposalSerial: number;
  nativeSerial: number;
  nativeOperation: { serial: number; generation: number; type: string } | undefined;
  nativeWaiters: (() => void)[];
  proposalIntent:
    | {
        serial: number;
        action: 'download' | 'send';
        generation: number;
        target?: ParsedConnection;
      }
    | undefined;
}

export function createPluginState(): PluginState {
  return {
    syncOrder: new SyncOrder(),
    mappingOpen: false,
    sourceBase: undefined,
    sourceForms: [],
    pendingSourceForm: undefined,
    sourceFormsReady: false,
    view: 'tokens',
    fileContext: { id: '', name: '', fileKey: '', selection: [] },
    workspace: undefined,
    savedConcept: false,
    foundryOrigin: DEFAULT_FOUNDRY_ORIGIN,
    sourceConnection: undefined,
    switchConflicts: [],
    switchDrafts: [],
    savingSwitch: undefined,
    completingSwitch: undefined,
    documentIdentity: '',
    restoredWorkspace: undefined,
    pairing: undefined,
    serverReview: undefined,
    reviewWrites: Promise.resolve(),
    syncing: false,
    resumeRequired: false,
    retry: { failures: 0, after: 0 },
    retryConnection: undefined,
    offline: false,
    receipt: '',
    nativeSnapshot: {
      local: new Map(),
      changed: 0,
      recovery: false,
      units: 0,
      acknowledgedReceipt: '',
    },
    sourceReviewNeeded: false,
    bundle: undefined,
    local: new Map(),
    changed: 0,
    nativeIssue: '',
    unmappedNative: [],
    message: 'Connect to Foundry or open a snapshot to begin.',
    alertMessage: '',
    notice: '',
    busy: false,
    nativeBusy: false,
    refreshing: false,
    activeAction: undefined,
    progressDetail: undefined,
    recovery: false,
    unitConflicts: [],
    connectionText: '',
    connection: undefined,
    connectionAttempt: undefined,
    nativeCollections: [],
    mappingReview: undefined,
    savedConnection: '',
    connectionProblem: '',
    conflicts: [],
    pullDrafts: [],
    pullReview: undefined,
    exported: undefined,
    library: '',
    libraryCompatible: false,
    proposalSerial: 0,
    nativeSerial: 0,
    nativeOperation: undefined,
    nativeWaiters: [],
    proposalIntent: undefined,
  };
}

export const nextFrame = () =>
  new Promise<void>(resolve => {
    requestAnimationFrame(() => resolve());
  });

export const cleanFoundryOrigin = (state: PluginState): string =>
  (state.foundryOrigin.trim() || DEFAULT_FOUNDRY_ORIGIN).replace(/\/+$/u, '');

export function pendingProposal(native: NativeSnapshot) {
  if (!native.bundle) throw new Error('Open a source first.');
  const values = new Map(
    [...native.local].flatMap(([path, localValue]) => (isLocalValue(localValue) ? [[path, localValue] as const] : [])),
  );
  return native.sourceBase
    ? sourceChanges(native.sourceBase, sourceWorkspace(native.bundle, values))
    : changedValues(native.bundle, values);
}

export function getAuthored(state: PluginState): { work?: Workspace; issue?: string; values?: Map<string, LocalValue> } {
  if (!state.bundle) return {};
  const values = new Map<string, LocalValue>(
    [...state.local].flatMap(([path, val]) => (isLocalValue(val) ? [[path, val] as const] : [])),
  );
  try {
    return { work: sourceWorkspace(state.bundle, values), values };
  } catch (error) {
    return {
      work: openWorkspace(state.bundle.name, state.bundle.files),
      issue: error instanceof Error ? error.message : String(error),
      values,
    };
  }
}
