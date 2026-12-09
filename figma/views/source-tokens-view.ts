import { createCheckbox, createSelect, createTextArea, createTextField } from './fields.ts';
import {
  iconArrowLeft,
  iconArrowRight,
  iconCheck,
  iconCopy,
  iconFileCode,
  iconFileText,
  iconLink2,
  iconMoreHorizontal,
  iconPencil,
  iconPlus,
  iconRefreshCw,
  iconSearch,
} from './icons.ts';
import { createCommandMenu, createDialog, type DialogHandle, type MenuCommand, type MenuSection } from './overlays.ts';
import {
  clear,
  createBadge,
  createButton,
  createDisclosure,
  createIconButton,
  createList,
  createListItem,
  createLoadingButton,
  createSegmentedGroup,
  el,
  type Child,
  type LoadingButtonHandle,
} from './primitives.ts';
import { extractDisplayValue, renderTokenValue } from './preview-value.ts';
import { renderReferenceDetails } from './reference-details.ts';
import { createSelectionInspector, type SelectionInspectorHandle } from './selection-inspector.ts';
import { createTokenBrowser, type BrowserItem, type TokenBrowserHandle } from './token-browser.ts';
import { createTokenEditForm, type TokenEditFormHandle } from './token-edit-form.ts';
import { sameLocalValue, sameSourceValue } from '../../integrations/figma/contract.ts';
import type { FigmaBundle } from '../../integrations/figma/contract.ts';
import { parseFigmaExtensions, type TokenVariableScope } from '../../integrations/figma/scopes.ts';
import { isResolverFile } from '../../lib/resolver.ts';
import { isProjectFile } from '../../lib/project.ts';
import { importedValue, type LocalValue } from '../../integrations/figma/merge.ts';
import { referenceLabel } from '../../lib/document.ts';
import type { Draft } from '../../lib/draft.ts';
import { errorMessage, type JsonValue } from '../../lib/json.ts';
import { displayInput, readInput } from '../../lib/token-input.ts';
import { defaultValue } from '../../lib/value-shape.ts';
import type { Review, Workspace } from '../../lib/workspace.ts';
import {
  authoredGraph,
  nativeSourceCandidate,
  originalTarget,
  prepareSourceEdit,
  prepareSourceText,
  referencedTarget,
  scopedSource,
  sourceNativeRows,
  sourceToken,
  sourceTokens,
  sourceWorkspace,
  type SourceAction,
  type SourceTarget,
  type SourceToken,
} from '../source-editing.ts';
import type {
  ApplyTargetProperty,
  ApplyTokenRequest,
  DetachBindingRequest,
  FileContext,
  SelectTokenLayersRequest,
  SwapTokenRequest,
} from '../ui-types.ts';
import type { FigmaExtensionDraft, SourceForm, SourceOpenRequest } from '../source-forms.ts';
import { rebaseSourceForm } from '../source-switch.ts';

export interface SourceTokensHandle {
  element: HTMLElement;
  open: (request: Omit<SourceOpenRequest, 'id'>) => void;
  discardForm: (key: string) => void;
  resetBrowser: () => void;
  closeReview: () => void;
  clearReview: () => void;
  updateApplyProgress: (phase?: string, done?: number, total?: number) => void;
  update: (props: SourceTokensViewProps) => void;
}

export interface SourceTokensViewProps {
  bundle: FigmaBundle;
  work?: Workspace | undefined;
  workError?: string | undefined;
  tokens?: readonly SourceToken[] | undefined;
  local: ReadonlyMap<string, LocalValue>;
  forms: SourceForm[];
  selection: FileContext['selection'];
  ready: boolean;
  busy: boolean;
  locked?: boolean;
  applying?: boolean;
  applyPhase?: string | undefined;
  readOnly: boolean;
  hidden?: boolean;
  saveForms: (forms: SourceForm[]) => void;
  apply: (review: Review, form?: SourceForm) => void;
  onRefreshSelection: () => void;
  onApplyToken?: (request: ApplyTokenRequest) => void;
  onSwapToken?: (request: SwapTokenRequest) => void;
  onDetachBinding?: (request: DetachBindingRequest) => void;
  onSelectTokenLayers?: (request: SelectTokenLayersRequest) => void;
}

interface ApplyPropertyOption {
  property: ApplyTargetProperty;
  label: string;
}

const SCOPE_PRESET_OPTIONS: ReadonlyArray<{
  id: string;
  label: string;
  scopes?: TokenVariableScope[];
  hidden?: boolean;
}> = [
  { id: 'default', label: 'Default for token type' },
  { id: 'all', label: 'All Figma scopes', scopes: ['ALL_SCOPES'] },
  { id: 'color-fill-stroke', label: 'Color fills & strokes', scopes: ['ALL_FILLS', 'STROKE_COLOR'] },
  { id: 'color-fills', label: 'Color fills only', scopes: ['ALL_FILLS'] },
  { id: 'color-strokes', label: 'Color strokes only', scopes: ['STROKE_COLOR'] },
  { id: 'dimension-layout', label: 'Corner radius, spacing & size', scopes: ['CORNER_RADIUS', 'GAP', 'WIDTH_HEIGHT', 'STROKE_FLOAT'] },
  { id: 'typography', label: 'Text size, weight & spacing', scopes: ['FONT_SIZE', 'FONT_WEIGHT', 'LINE_HEIGHT', 'LETTER_SPACING'] },
  { id: 'hidden-ref', label: 'Hide from picker (alias only)', scopes: [], hidden: true },
];

const NON_VARIABLE_TOKEN_TYPES = new Set(['typography', 'shadow', 'gradient', 'border', 'strokeStyle']);

function detectScopePreset(ext: FigmaExtensionDraft | undefined): string {
  if (!ext) return 'default';
  if (ext.hiddenFromPublishing && ext.scopes?.length === 0) return 'hidden-ref';
  if (ext.scopes === undefined) return 'default';
  const serialized = ext.scopes.toSorted().join(',');
  for (const preset of SCOPE_PRESET_OPTIONS) {
    if (!preset.scopes) continue;
    if (preset.scopes.toSorted().join(',') === serialized && Boolean(ext.hiddenFromPublishing) === Boolean(preset.hidden)) {
      return preset.id;
    }
  }
  return 'custom';
}

function compatibleApplyTargets(
  entry: SourceToken,
  selection: FileContext['selection'],
  includeDescendants: boolean,
  hasStyle: boolean,
  hasVariable: boolean,
): ApplyPropertyOption[] {
  if (selection.length === 0) return [];
  const canFill = includeDescendants || selection.some(node => node.canFill !== false);
  const canStroke = includeDescendants || selection.some(node => node.canStroke !== false);
  const canText = includeDescendants || selection.some(node => node.canText === true);
  const canCorner = includeDescendants || selection.some(node => node.canCornerRadius !== false);
  const canLayout = includeDescendants || selection.some(node => node.canAutoLayout === true);
  const canEffects = includeDescendants || selection.some(node => node.canEffects !== false);

  const scopes = parseFigmaExtensions(entry.token.node)?.scopes;
  const allowScope = (needed: readonly string[]) =>
    !scopes || scopes.includes('ALL_SCOPES') || needed.some(item => scopes.some(scope => scope === item));

  const type = entry.token.type;
  const out: ApplyPropertyOption[] = [];

  if (type === 'color' && hasVariable) {
    if (canFill && allowScope(['ALL_FILLS', 'FRAME_FILL', 'SHAPE_FILL', 'TEXT_FILL'])) {
      out.push({ property: 'fills', label: 'Fill' });
      out.push({ property: 'add-fill', label: 'Add fill layer (stack)' });
    }
    if (canStroke && allowScope(['STROKE_COLOR'])) {
      out.push({ property: 'strokes', label: 'Stroke' });
    }
  } else if (type === 'dimension' && hasVariable) {
    if (canCorner && allowScope(['CORNER_RADIUS'])) {
      out.push({ property: 'cornerRadius', label: 'Corner radius' });
    }
    if (canLayout && allowScope(['GAP'])) {
      out.push({ property: 'padding', label: 'Padding (all)' });
      out.push({ property: 'paddingX', label: 'Horizontal padding' });
      out.push({ property: 'paddingY', label: 'Vertical padding' });
      out.push({ property: 'itemSpacing', label: 'Gap' });
    }
    if (canStroke && allowScope(['STROKE_FLOAT'])) out.push({ property: 'strokeWeight', label: 'Stroke width' });
    if (allowScope(['WIDTH_HEIGHT'])) {
      out.push({ property: 'width', label: 'Width' });
      out.push({ property: 'height', label: 'Height' });
      out.push({ property: 'sizeBoth', label: 'Width & height' });
    }
    if (canText && allowScope(['FONT_SIZE', 'TEXT_CONTENT'])) out.push({ property: 'fontSize', label: 'Text size' });
    if (canText && allowScope(['LINE_HEIGHT'])) out.push({ property: 'lineHeight', label: 'Line height' });
    if (canText && allowScope(['LETTER_SPACING'])) out.push({ property: 'letterSpacing', label: 'Letter spacing' });
  } else if (type === 'number' && hasVariable) {
    if (allowScope(['OPACITY'])) out.push({ property: 'opacity', label: 'Opacity' });
    if (canText && allowScope(['FONT_WEIGHT'])) out.push({ property: 'fontWeight', label: 'Font weight' });
    if (canLayout && allowScope(['GAP'])) out.push({ property: 'itemSpacing', label: 'Gap' });
    if (canCorner && allowScope(['CORNER_RADIUS'])) out.push({ property: 'cornerRadius', label: 'Corner radius' });
    if (canStroke && allowScope(['STROKE_FLOAT'])) out.push({ property: 'strokeWeight', label: 'Stroke width' });
    if (allowScope(['WIDTH_HEIGHT'])) {
      out.push({ property: 'width', label: 'Width' });
      out.push({ property: 'height', label: 'Height' });
    }
    if (canText && allowScope(['LINE_HEIGHT'])) out.push({ property: 'lineHeight', label: 'Line height' });
  } else if (type === 'fontFamily' && hasVariable) {
    if (canText && allowScope(['FONT_FAMILY'])) out.push({ property: 'fontFamily', label: 'Font family' });
  } else if (type === 'fontWeight' && hasVariable) {
    if (canText && allowScope(['FONT_WEIGHT'])) out.push({ property: 'fontWeight', label: 'Font weight' });
  } else if (type === 'typography' && hasStyle) {
    if (canText) out.push({ property: 'textStyle', label: 'Text style' });
  } else if (type === 'shadow' && hasStyle) {
    if (canEffects) out.push({ property: 'effectStyle', label: 'Effect style' });
  } else if (type === 'gradient' && hasStyle) {
    if (canFill) out.push({ property: 'fillStyle', label: 'Fill style' });
    if (canStroke) out.push({ property: 'strokeStyle', label: 'Stroke style' });
  } else if (type === 'border') {
    if (canStroke) out.push({ property: 'border', label: 'Border' });
  } else if (type === 'strokeStyle') {
    if (canStroke) out.push({ property: 'strokeStyleToken', label: 'Stroke style' });
  }
  return out;
}

function isFigmaExtDirty(form: SourceForm, current: Workspace): boolean {
  if (form.action === 'create' || form.draft.create) return Boolean(form.figmaExtensions);
  if (!form.figmaExtensions) return false;
  try {
    const token = sourceToken(current, form.target);
    const existingExt = parseFigmaExtensions(token.node);
    return !sameSourceValue(
      {
        scopes: existingExt?.scopes ?? null,
        hidden: existingExt?.hiddenFromPublishing ?? false,
      },
      {
        scopes: form.figmaExtensions.scopes ?? null,
        hidden: form.figmaExtensions.hiddenFromPublishing ?? false,
      },
    );
  } catch {
    return false;
  }
}

function formatReviewDiffValue(node: JsonValue | undefined, emptyText: string): HTMLSpanElement {
  const val = node === undefined ? undefined : extractDisplayValue(node);
  return val !== undefined
    ? renderTokenValue({ value: val, swatch: true, authored: true, wrap: true })
    : el('span', { class: 'copy-small tone-supporting' }, emptyText);
}

export function createSourceTokensView(initial: SourceTokensViewProps): SourceTokensHandle {
  let latest = initial;
  let selection: SourceForm | undefined;
  let review: Review | undefined;
  let error = '';
  let copiedPath = '';
  let copyTimer: number | undefined;
  let rebaseReview: SourceForm | undefined;

  let rebaseDialog: DialogHandle | undefined;
  let reviewDialog: DialogHandle | undefined;
  let reviewCancelBtn: HTMLButtonElement | undefined;
  let reviewApplyBtn: LoadingButtonHandle | undefined;
  let reviewProgressEl: HTMLSpanElement | undefined;

  const root = el('section', { class: 'plugin-source-view is-browsing', hidden: initial.hidden === true });
  const editorHeaderHost = el('div');
  const editorBodyHost = el('div');
  const editorFooterHost = el('div');
  const browserPane = el('div', { class: 'plugin-source-browser-pane' });
  const browseModeHost = el('div', { class: 'plugin-browse-mode-bar' });
  const browserContainer = el('div', { class: 'plugin-source-browser-content' });
  const selectionHost = el('div', { class: 'plugin-source-selection-content', hidden: true });
  browserPane.append(browseModeHost, browserContainer, selectionHost);
  const errorOutput = el('section', { class: 'plugin-source-editor', hidden: true });

  root.append(editorHeaderHost, editorBodyHost, editorFooterHost, browserPane, errorOutput);

  let browseMode: 'all' | 'selection' = 'all';
  let includeDescendants = false;
  let browserHandle: TokenBrowserHandle | undefined;
  let selectionInspector: SelectionInspectorHandle | undefined;
  let editFormHandle: TokenEditFormHandle | undefined;
  let editFormKey = '';
  let renderedEditorKey = '';
  let renderedHeaderKey = '';
  let cachedBundle: FigmaBundle | undefined;
  let cachedLocal: ReadonlyMap<string, LocalValue> | undefined;
  let cachedWork: { value?: Workspace; error?: string } | undefined;
  let cachedTokensWork: Workspace | undefined;
  let cachedTokens: SourceToken[] = [];
  let browseSnapshot:
    | {
        bundle: FigmaBundle;
        local: ReadonlyMap<string, LocalValue>;
        forms: SourceForm[];
        selection: FileContext['selection'];
        browseMode: 'all' | 'selection';
        includeDescendants: boolean;
        ready: boolean;
        busy: boolean;
        locked: boolean;
        readOnly: boolean;
        error: string;
      }
    | undefined;

  function computeWork(): { value?: Workspace; error?: string } {
    if (latest.work || latest.workError) {
      return {
        ...(latest.work ? { value: latest.work } : {}),
        ...(latest.workError ? { error: latest.workError } : {}),
      };
    }
    if (cachedWork && cachedBundle === latest.bundle && cachedLocal === latest.local) {
      return cachedWork;
    }
    cachedBundle = latest.bundle;
    cachedLocal = latest.local;
    try {
      cachedWork = { value: sourceWorkspace(latest.bundle, latest.local) };
    } catch (cause) {
      cachedWork = { error: errorMessage(cause) };
    }
    return cachedWork;
  }

  function computeTokens(work: Workspace): readonly SourceToken[] {
    if (latest.tokens && latest.work === work) return latest.tokens;
    if (cachedTokensWork === work) return cachedTokens;
    cachedTokensWork = work;
    cachedTokens = sourceTokens(work);
    return cachedTokens;
  }

  async function copyFullPath(text: string) {
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      /* Fallback handles restricted plugin iframe clipboards. */
    }
    if (!copied) {
      const field = el('textarea', { readonly: true, style: 'position: fixed; opacity: 0;' });
      field.value = text;
      document.body.append(field);
      field.select();
      try {
        copied = document.execCommand('copy');
      } finally {
        field.remove();
      }
    }
    if (copied) {
      copiedPath = text;
      if (copyTimer !== undefined) window.clearTimeout(copyTimer);
      render();
      copyTimer = window.setTimeout(() => {
        copiedPath = '';
        render();
      }, 1600);
    }
  }

  function retain(next: SourceForm, current: Workspace | undefined) {
    const previousSelection = selection;
    selection = next;
    let dirty = true;
    if (current) {
      try {
        if (next.action === 'file') {
          dirty = next.draft.value !== next.target.before;
        } else if (next.action === 'create' || next.draft.create) {
          dirty = Boolean(next.draft.path.trim() || next.draft.description.trim() || next.figmaExtensions);
        } else {
          const token = sourceToken(current, next.target);
          const original = next.target.parts && !next.target.definition ? next.target.before : token.value;
          dirty =
            isFigmaExtDirty(next, current) ||
            !sameSourceValue(readInput(next.draft.value, next.draft.type, original), original) ||
            next.draft.type !== token.type ||
            next.draft.description !== (token.node.$description ?? '');
        }
      } catch {
        /* Partial input is kept. */
      }
    }
    const previousKey = previousSelection?.key;
    latest.saveForms([
      ...(dirty ? [next] : []),
      ...latest.forms.filter(form => form !== previousSelection && form.key !== next.key && form.key !== previousKey),
    ]);
  }

  function selectToken(target: SourceTarget, action: SourceAction, current: Workspace | undefined) {
    if (!current) return;
    try {
      const token = sourceToken(current, target);
      const original = target.parts && !target.definition ? target.before : token.value;
      const value =
        action === 'replace'
          ? scopedSource(current, target).graph.resolved.get(target.path) ?? defaultValue(target.type ?? '')
          : original;
      const draft: Draft = {
        create: false,
        path: target.path,
        name: target.path,
        type: target.type,
        original,
        originalDescription: token.node.$description ?? '',
        description: token.node.$description ?? '',
        value: displayInput(target.type, value),
        mode: 'inspector',
        column: 'value',
      };
      const key = JSON.stringify([target.id ?? target.file, target.path, target.parts ?? [], action]);
      const existing = latest.forms.filter(form => form.key === key);
      selection = existing.length === 1 ? existing[0] : { key, target, action, draft };
      error = '';
    } catch (cause) {
      error = errorMessage(cause);
    }
    render();
  }

  function prepare(draft: Draft, current: Workspace | undefined): boolean {
    if (!selection || !current) return false;
    try {
      const next =
        selection.action === 'file'
          ? prepareSourceText(
              current,
              selection.target.file,
              typeof selection.target.before === 'string' ? selection.target.before : '',
              draft.value,
            )
          : prepareSourceEdit(current, selection.target, draft, selection.action, selection.figmaExtensions);
      if (next.validationErrors?.length) throw new Error(next.validationErrors.join('\n'));
      retain({ ...selection, draft }, current);
      review = next;
      error = '';
      renderDialogs();
      return true;
    } catch (cause) {
      retain({ ...selection, draft }, current);
      error = errorMessage(cause);
      editFormHandle?.update(buildFormProps(current));
      return false;
    }
  }

  function startCreateToken(current: Workspace) {
    const firstTokenFile = current.files.find(
      item => !isProjectFile(item.path) && !isResolverFile(item),
    );
    const defaultFile = firstTokenFile?.path ?? current.files[0]?.path ?? 'tokens.tokens.json';
    const initialType = 'color';
    const draft: Draft = {
      create: true,
      groupOnly: false,
      file: defaultFile,
      path: '',
      name: '',
      type: initialType,
      value: displayInput(initialType, defaultValue(initialType)),
      description: '',
    };
    selection = {
      key: `create:${Date.now()}`,
      target: { file: defaultFile, path: '', type: initialType, before: null },
      action: 'create',
      draft,
    };
    error = '';
    renderedEditorKey = '';
    renderedHeaderKey = '';
    render();
  }

  function rawFile(file: Workspace['files'][number]) {
    const target: SourceTarget = { file: file.path, path: '', before: file.text };
    selection = {
      key: JSON.stringify([file.path, 'file']),
      target,
      action: 'file',
      draft: {
        create: false,
        mode: 'details',
        column: 'value',
        path: '',
        name: file.path,
        type: undefined,
        original: file.text,
        originalDescription: '',
        description: '',
        value: file.text,
      },
    };
    error = '';
    render();
  }

  function fromNative(entry: SourceToken, path: string) {
    try {
      const native = latest.local.get(path);
      if (native === undefined) return;
      const candidate = nativeSourceCandidate(latest.bundle, path, native);
      const token = entry.token;
      const action: SourceAction =
        referenceLabel(token.value) && !referenceLabel(candidate)
          ? 'replace'
          : token.inheritedFrom
            ? 'override'
            : 'edit';
      const draft: Draft = {
        create: false,
        mode: 'inspector',
        column: 'value',
        path: entry.path,
        name: entry.path,
        type: token.type,
        original: token.value,
        originalDescription: token.node.$description ?? '',
        description: token.node.$description ?? '',
        value: displayInput(token.type, candidate),
      };
      selection = {
        key: JSON.stringify([entry.target.id ?? token.file, entry.path, entry.target.parts ?? [], action]),
        target: entry.target,
        action,
        draft,
      };
      error = '';
    } catch (cause) {
      error = errorMessage(cause);
    }
    render();
  }

  function buildFormProps(current: Workspace) {
    const activeSelection = selection;
    if (!activeSelection) {
      throw new Error('Selection missing');
    }
    const isCreate = activeSelection.action === 'create' || activeSelection.draft.create;
    const graph = isCreate ? authoredGraph(current) : scopedSource(current, activeSelection.target).graph;
    let rebased: SourceForm | undefined;
    try {
      rebased = rebaseSourceForm(current, activeSelection);
    } catch {
      /* Removed definition stays available as draft. */
    }
    const stale = !rebased || !sameSourceValue(activeSelection.target, rebased.target);
    return {
      initialDraft: activeSelection.draft,
      graph,
      definition: true,
      inspectorActive: true,
      compactActions: true,
      valueOnly: Boolean(activeSelection.target.parts && !activeSelection.target.definition),
      referenceFile: activeSelection.target.file,
      busy: latest.busy || latest.locked === true || latest.readOnly || !latest.ready || stale,
      reviewBusy: latest.applying === true,
      extraDirty: isFigmaExtDirty(activeSelection, current),
      error,
      onDraftChange: (draft: Draft) => {
        if (!selection) return;
        retain({ ...selection, draft }, current);
      },
      commit: (draft: Draft) => prepare(draft, current),
      cancel: () => {
        if (!selection) return;
        latest.saveForms(latest.forms.filter(form => form.key !== selection?.key));
        if (selection.action === 'create' || selection.draft.create) {
          selection = undefined;
          error = '';
          renderedEditorKey = '';
          render();
          return;
        }
        try {
          const token = sourceToken(current, selection.target);
          const { figmaExtensions: discardedExt, ...restSelection } = selection;
          void discardedExt;
          selection = {
            ...restSelection,
            draft: {
              ...selection.draft,
              type: token.type,
              value: displayInput(
                token.type,
                selection.target.parts && !selection.target.definition ? selection.target.before : token.value,
              ),
              description: token.node.$description ?? '',
            },
          };
        } catch {
          selection = undefined;
        }
        renderedEditorKey = '';
        render();
      },
    };
  }

  function renderDialogs() {
    if (rebaseReview) {
      const targetRebase = rebaseReview;
      if (!rebaseDialog) {
        rebaseDialog = createDialog({
          title: 'Review current definition',
          content: [
            el(
              'div',
              { class: 'plugin-stack' },
              el(
                'div',
                { class: 'plugin-stack' },
                el('h3', { class: 'copy-small copy-emphasis' }, 'Previous definition'),
                el('pre', { class: 'code-text copy-small' }, JSON.stringify(selection?.target.before, null, 2)),
              ),
              el(
                'div',
                { class: 'plugin-stack' },
                el('h3', { class: 'copy-small copy-emphasis' }, 'Current definition'),
                el('pre', { class: 'code-text copy-small' }, JSON.stringify(targetRebase.target.before, null, 2)),
              ),
              el(
                'div',
                { class: 'plugin-stack' },
                el('h3', { class: 'copy-small copy-emphasis' }, 'Your draft'),
                el('pre', { class: 'code-text copy-small' }, selection?.draft.value ?? ''),
              ),
            ),
          ],
          actions: [
            createButton({
              variant: 'text',
              label: 'Cancel',
              onClick: () => {
                rebaseReview = undefined;
                rebaseDialog?.close();
              },
            }),
            createButton({
              label: 'Continue editing',
              onClick: () => {
                const work = computeWork().value;
                retain(targetRebase, work);
                rebaseReview = undefined;
                rebaseDialog?.close();
                renderedEditorKey = '';
                render();
              },
            }),
          ],
          onClose: () => {
            rebaseDialog = undefined;
            rebaseReview = undefined;
          },
        });
      }
    } else if (rebaseDialog) {
      rebaseDialog.close();
    }

    if (review) {
      const currentReview = review;
      const reviewBusy = latest.applying === true || latest.busy || latest.locked === true;
      const syncProgressText = (phase?: string, done?: number, total?: number) => {
        if (!reviewProgressEl) return;
        const raw = phase ?? latest.applyPhase ?? (reviewBusy ? 'Applying changes…' : '');
        const text =
          raw && done !== undefined && total !== undefined && total > 0 && !/\d+\s*\/\s*\d+/u.test(raw)
            ? `${raw} (${done} / ${total})`
            : raw;
        reviewProgressEl.textContent = text;
        reviewProgressEl.hidden = !reviewBusy || !text;
      };
      const syncReviewDialog = (dlg: DialogHandle) => {
        dlg.setBusy(reviewBusy);
        if (reviewCancelBtn) reviewCancelBtn.disabled = reviewBusy;
        reviewApplyBtn?.setLoading(latest.applying === true, latest.readOnly || latest.locked === true);
        syncProgressText();
      };

      if (!reviewDialog) {
        const rawDetails: Child[] = currentReview.impact.flatMap(change => [
          el('h4', { class: 'plugin-change-label' }, `${change.path} · Before`),
          el('pre', { class: 'code-text copy-small' }, JSON.stringify(change.before, null, 2) ?? 'Not set'),
          el('h4', { class: 'plugin-change-label' }, `${change.path} · After`),
          el('pre', { class: 'code-text copy-small' }, JSON.stringify(change.after, null, 2) ?? 'Removed'),
        ]);
        if (currentReview.diff) {
          rawDetails.push(
            el('h4', { class: 'plugin-change-label' }, 'File diff'),
            el('pre', { class: 'code-text copy-small' }, currentReview.diff),
          );
        }

        const progressEl = el('span', {
          class: 'copy-small plugin-review-dialog-progress',
          role: 'status',
          'aria-live': 'polite',
          hidden: true,
        });
        const cancelBtn = createButton({
          variant: 'text',
          label: 'Cancel',
          disabled: reviewBusy,
          onClick: () => {
            review = undefined;
            reviewDialog?.close();
          },
        });
        const applyBtn = createLoadingButton({
          icon: iconPencil(16),
          label: 'Apply',
          loading: latest.applying === true,
          disabled: reviewBusy || latest.readOnly,
          onClick: () => {
            if (!review) return;
            applyBtn.setLoading(true);
            cancelBtn.disabled = true;
            reviewDialog?.setBusy(true);
            progressEl.textContent = 'Preparing source tokens…';
            progressEl.hidden = false;
            latest.apply(review, selection);
          },
        });
        reviewCancelBtn = cancelBtn;
        reviewApplyBtn = applyBtn;
        reviewProgressEl = progressEl;

        reviewDialog = createDialog({
          title: 'Review source changes',
          busy: reviewBusy,
          content: [
            el(
              'div',
              { class: 'plugin-stack' },
              el(
                'div',
                { class: 'plugin-review-list' },
                ...currentReview.impact.map(change =>
                  el(
                    'div',
                    { class: 'plugin-review-item' },
                    el('div', { class: 'copy-small copy-emphasis token-name' }, change.path),
                    el(
                      'div',
                      { class: 'plugin-review-diff' },
                      formatReviewDiffValue(change.before, 'Not set'),
                      el('span', { class: 'copy-small tone-supporting', 'aria-hidden': 'true' }, '→'),
                      formatReviewDiffValue(change.after, 'Removed'),
                    ),
                  ),
                ),
              ),
              rawDetails.length
                ? createDisclosure({
                    label: 'JSON',
                    content: [el('div', { class: 'plugin-change-json-group' }, ...rawDetails)],
                  })
                : undefined,
            ),
          ],
          actions: [progressEl, cancelBtn, applyBtn.element],
          onClose: () => {
            reviewDialog = undefined;
            reviewCancelBtn = undefined;
            reviewApplyBtn = undefined;
            reviewProgressEl = undefined;
            review = undefined;
          },
        });
      }
      syncReviewDialog(reviewDialog);
    } else if (reviewDialog) {
      reviewDialog.setBusy(false);
      reviewDialog.close();
    }
  }

  function render() {
    root.hidden = latest.hidden === true;
    if (root.hidden) {
      renderDialogs();
      return;
    }
    const work = computeWork();
    const current = work.value;

    if (!current) {
      editorHeaderHost.hidden = true;
      editorBodyHost.hidden = true;
      editorFooterHost.hidden = true;
      browserPane.hidden = true;
      errorOutput.hidden = false;
      clear(errorOutput);
      errorOutput.appendChild(el('output', { class: 'tone-error', role: 'alert' }, work.error ?? 'Source unavailable.'));
      renderDialogs();
      return;
    }

    errorOutput.hidden = true;
    const tokens = computeTokens(current);
    const nativeByKey = new Map(tokens.map(entry => [entry.key, sourceNativeRows(latest.bundle, entry)]));
    const nativeRows = (entry: SourceToken) => nativeByKey.get(entry.key) ?? [];

    let rebased: SourceForm | undefined;
    try {
      if (selection) rebased = rebaseSourceForm(current, selection);
    } catch {
      /* A removed definition stays available as a draft. */
    }
    const stale = Boolean(selection && (!rebased || !sameSourceValue(selection.target, rebased.target)));

    const jumpToToken = (path: string) => {
      const candidates = tokens.filter(entry => entry.path === path);
      const entry = candidates.find(item => item.target.file === selection?.target.file) ?? candidates[0];
      if (entry) selectToken(entry.target, entry.token.inheritedFrom ? 'override' : 'edit', current);
    };

    const restore = (entry: SourceToken) => {
      try {
        const token = entry.token;
        const input: Draft = {
          create: false,
          path: entry.path,
          name: entry.path,
          mode: 'details',
          column: 'value',
          type: token.type,
          original: token.value,
          originalDescription: token.node.$description ?? '',
          description: token.node.$description ?? '',
          value: displayInput(token.type, token.value),
        };
        review = prepareSourceEdit(current, entry.target, input, 'restore');
        error = '';
        renderDialogs();
      } catch (cause) {
        error = errorMessage(cause);
        render();
      }
    };

    const follow = (run: () => void) => {
      try {
        run();
      } catch (cause) {
        error = errorMessage(cause);
        render();
      }
    };

    const mutationsDisabled = latest.busy || latest.locked === true || latest.readOnly;
    const canvasDisabled = latest.busy || latest.locked === true;
    const styleByPath = new Map((latest.bundle.styles ?? []).map(style => [style.path, style] as const));

    const resolveEntryApplyValue = (entry: SourceToken) => {
      try {
        const resolved = scopedSource(current, entry.target).graph.resolved.get(entry.path) ?? entry.token.value;
        if (entry.token.type === 'border') {
          return { authored: entry.token.value, resolved };
        }
        return resolved;
      } catch {
        return entry.token.value;
      }
    };

    const buildActions = (entry: SourceToken): Child => {
      const native = nativeRows(entry);
      const styleRow = styleByPath.get(entry.path);
      const applyTargets = latest.onApplyToken
        ? compatibleApplyTargets(entry, latest.selection, includeDescendants, Boolean(styleRow), native.length > 0)
        : [];
      const applyItems: MenuCommand[] = applyTargets.map(target => ({
        label: target.label,
        icon: target.property === 'add-fill' ? iconPlus(16) : iconArrowRight(16),
        disabled: canvasDisabled,
        run: () =>
          latest.onApplyToken?.({
            path: entry.path,
            tokenType: entry.token.type ?? '',
            property: target.property,
            tokenValue: resolveEntryApplyValue(entry),
            includeDescendants,
          }),
      }));
      const selectLayersItems: MenuCommand[] =
        latest.onSelectTokenLayers && (styleRow || native.length > 0)
          ? [
              {
                label: 'Select matching layers',
                icon: iconSearch(16),
                disabled: canvasDisabled,
                run: () =>
                  latest.onSelectTokenLayers?.({
                    path: styleRow ? styleRow.path : entry.path,
                    kind: styleRow ? 'style' : 'variable',
                    scope: 'page',
                  }),
              },
            ]
          : [];
      const selectionCount = latest.selection.length;
      const applyHeading = `Apply to ${selectionCount} ${selectionCount === 1 ? 'layer' : 'layers'}${includeDescendants ? ' (+ nested)' : ''}`;

      const refTarget = referenceLabel(entry.token.value);
      const definitionSections: MenuSection[] = latest.readOnly
        ? []
        : [
            [
              {
                label: entry.token.inheritedFrom ? 'Create override' : 'Edit token',
                icon: iconPencil(16),
                disabled: mutationsDisabled,
                run: () => selectToken(entry.target, entry.token.inheritedFrom ? 'override' : 'edit', current),
              },
              ...(refTarget
                ? [
                    {
                      label: 'Go to referenced token',
                      icon: iconLink2(16),
                      disabled: mutationsDisabled,
                      run: () => follow(() => selectToken(referencedTarget(current, entry.target), 'edit', current)),
                    },
                  ]
                : []),
            ],
            ...(entry.token.inheritedFrom
              ? [
                  [
                    {
                      label: 'Edit original',
                      icon: iconFileText(16),
                      disabled: mutationsDisabled,
                      run: () => follow(() => selectToken(originalTarget(current, entry.target), 'edit', current)),
                    },
                  ],
                ]
              : []),
            ...(entry.token.overrides && !entry.token.inheritedFrom
              ? [
                  [
                    {
                      label: 'Restore inherited value',
                      icon: iconRefreshCw(16),
                      disabled: mutationsDisabled,
                      run: () => restore(entry),
                    },
                  ],
                ]
              : []),
            ...native
              .filter(row => latest.local.has(row.path) && !sameLocalValue(latest.local.get(row.path), importedValue(row)))
              .map(row => [
                {
                  label: `Review Figma edit${row.target ? ` · ${row.target.mode.name}` : ''}`,
                  icon: iconPencil(16),
                  disabled: mutationsDisabled,
                  run: () => fromNative(entry, row.path),
                },
              ]),
          ];

      const sections: MenuSection[] = [
        ...(applyItems.length ? [{ heading: applyHeading, items: applyItems }] : []),
        ...(selectLayersItems.length ? [selectLayersItems] : []),
        ...definitionSections,
      ];
      if (!sections.length) return undefined;

      const primaryApply = applyTargets.length === 1 ? applyTargets[0] : undefined;
      const menu = createCommandMenu({
        label: `Actions for ${entry.path}`,
        icon: iconMoreHorizontal(16),
        disabled: latest.readOnly ? canvasDisabled : mutationsDisabled && canvasDisabled,
        sections,
      });

      if (!primaryApply) return menu;
      return el(
        'div',
        { class: 'flex items-center gap-space50' },
        createButton({
          label: 'Apply',
          title: `Apply ${primaryApply.label} to selection`,
          size: 'xsmall',
          variant: 'tonal',
          disabled: canvasDisabled,
          onClick: event => {
            event.stopPropagation();
            latest.onApplyToken?.({
              path: entry.path,
              tokenType: entry.token.type ?? '',
              property: primaryApply.property,
              tokenValue: resolveEntryApplyValue(entry),
              includeDescendants,
            });
          },
        }),
        menu,
      );
    };

    root.className = `plugin-source-view ${selection ? 'is-editing' : 'is-browsing'}`;

    if (selection) {
      browseSnapshot = undefined;
      const activeSelection = selection;
      editorHeaderHost.hidden = false;
      editorBodyHost.hidden = false;
      editorFooterHost.hidden = false;
      browserPane.hidden = true;

      const isCreate = activeSelection.action === 'create' || activeSelection.draft.create;
      const selectedEntry = isCreate ? undefined : tokens.find(item => sameSourceValue(item.target, activeSelection.target));
      const selectedNative = selectedEntry ? nativeRows(selectedEntry) : [];
      const fullPath = isCreate ? 'New token' : activeSelection.target.path || activeSelection.target.file || '';
      const parentGroup = isCreate ? activeSelection.target.file : activeSelection.target.path.split('.').slice(0, -1).join('.');

      const nextHeaderKey = `${fullPath}:${parentGroup}:${copiedPath === fullPath}`;
      if (nextHeaderKey !== renderedHeaderKey) {
        renderedHeaderKey = nextHeaderKey;
        clear(editorHeaderHost);
        editorHeaderHost.appendChild(
          el(
            'header',
            { class: 'plugin-source-header' },
            createIconButton({
              label: 'Back to tokens',
              icon: iconArrowLeft(18),
              size: 'small',
              onClick: () => {
                selection = undefined;
                error = '';
                renderedEditorKey = '';
                renderedHeaderKey = '';
                editFormHandle?.destroy();
                editFormHandle = undefined;
                render();
              },
            }),
            el(
              'div',
              { class: 'plugin-source-title' },
              parentGroup
                ? el('p', { class: 'copy-small tone-supporting', title: activeSelection.target.path }, parentGroup)
                : undefined,
              el(
                'h2',
                undefined,
                isCreate ? 'New token' : activeSelection.target.path.split('.').at(-1) || activeSelection.target.file,
              ),
            ),
            fullPath && !isCreate
              ? createIconButton({
                  size: 'small',
                  label: copiedPath === fullPath ? 'Copied path' : 'Copy token path',
                  title: `Copy ${fullPath}`,
                  icon: copiedPath === fullPath ? iconCheck(18) : iconCopy(18),
                  onClick: () => {
                    void copyFullPath(fullPath);
                  },
                })
              : undefined,
          ),
        );
      }

      let graph: Workspace['graph'] | undefined;
      if (activeSelection.action === 'create' || activeSelection.draft.create) {
        graph = authoredGraph(current);
      } else if (activeSelection.action !== 'file') {
        try {
          graph = scopedSource(current, activeSelection.target).graph;
        } catch {
          /* Keep stale draft available. */
        }
      }

      const editorKey = `${activeSelection.key}:${stale}:${activeSelection.action}:${Boolean(graph)}:${latest.readOnly}:${latest.ready}:${latest.locked === true}:${JSON.stringify(activeSelection.target.before)}`;

      if (editorKey !== renderedEditorKey) {
        renderedEditorKey = editorKey;
        clear(editorBodyHost);
        clear(editorFooterHost);
        editorBodyHost.className = 'plugin-source-editor plugin-source-scroll';

        if (
          selectedEntry &&
          (!selectedNative.length || selectedNative.some(row => row.projection === 'approximate'))
        ) {
          editorBodyHost.appendChild(
            el(
              'p',
              { class: 'copy-small tone-supporting' },
              selectedNative.length
                ? selectedNative[0]?.projectionReason
                : 'Source only. This token has no Figma variable.',
            ),
          );
        }
        if (activeSelection.action === 'override') {
          editorBodyHost.appendChild(
            el(
              'p',
              { class: 'copy-small tone-supporting' },
              'Create an override in this source. The original definition stays linked.',
            ),
          );
        }
        if (activeSelection.action === 'replace') {
          editorBodyHost.appendChild(
            el('p', { class: 'copy-small tone-supporting' }, 'Replace this reference with an authored value.'),
          );
        }
        if (stale) {
          editorBodyHost.appendChild(
            el(
              'section',
              { class: 'plugin-stack' },
              el('p', { class: 'copy-small' }, 'This token changed. Your draft was kept.'),
              rebased
                ? createButton({
                    variant: 'outlined',
                    className: 'justify-self-start',
                    label: 'Review current definition',
                    onClick: () => {
                      rebaseReview = rebased;
                      renderDialogs();
                    },
                  })
                : undefined,
            ),
          );
        }

        const footerActions = el('div', { class: 'plugin-actions' });
        const formFooterSlot = el('div', { class: 'plugin-actions' });
        footerActions.appendChild(formFooterSlot);

        if (stale) {
          footerActions.appendChild(
            createButton({
              variant: 'text',
              label: 'Reset',
              disabled: latest.busy || latest.locked === true,
              onClick: () => {
                latest.saveForms(latest.forms.filter(form => form.key !== activeSelection.key));
                selection = undefined;
                renderedEditorKey = '';
                render();
              },
            }),
          );
        }

        if (activeSelection.action === 'file') {
          editFormHandle?.destroy();
          editFormHandle = undefined;
          editFormKey = '';
          const ta = createTextArea({
            label: 'Source text',
            rows: 16,
            value: activeSelection.draft.value,
            disabled: mutationsDisabled,
            onChange: value => {
              if (!selection) return;
              retain({ ...selection, draft: { ...selection.draft, value } }, current);
            },
          });
          editorBodyHost.appendChild(ta.root);
          footerActions.appendChild(
            createButton({
              icon: iconPencil(16),
              label: 'Review changes',
              disabled: mutationsDisabled || stale,
              onClick: () => {
                if (selection) prepare(selection.draft, current);
              },
            }),
          );
        } else if (graph && !stale) {
          if (isCreate) {
            const tokenFiles = current.files.filter(
              item => !isProjectFile(item.path) && !isResolverFile(item),
            );
            const selectableFiles = tokenFiles.length > 0 ? tokenFiles : current.files;
            const fileSelect = createSelect({
              label: 'Target file',
              value: activeSelection.target.file,
              disabled: mutationsDisabled,
              options: selectableFiles.map(file => ({
                value: file.path,
                label: file.path,
              })),
              onChange: nextFile => {
                if (!selection) return;
                const nextTarget = { ...selection.target, file: nextFile };
                const nextDraft = selection.draft.create ? { ...selection.draft, file: nextFile } : selection.draft;
                retain({ ...selection, target: nextTarget, draft: nextDraft }, current);
              },
            });
            const pathField = createTextField({
              label: 'Token path',
              placeholder: 'e.g. color.brand.accent',
              value: activeSelection.target.path || activeSelection.draft.path,
              required: true,
              spellcheck: false,
              disabled: mutationsDisabled,
              supporting: 'Dot-separated path; parent groups are created automatically.',
              onChange: nextPath => {
                if (!selection) return;
                const nextTarget = { ...selection.target, path: nextPath };
                const nextDraft = { ...selection.draft, path: nextPath, name: nextPath };
                retain({ ...selection, target: nextTarget, draft: nextDraft }, current);
              },
            });
            editorBodyHost.appendChild(
              el('div', { class: 'plugin-create-token-fields' }, fileSelect.root, pathField.root),
            );
          }

          const nextFormKey = `${activeSelection.key}${JSON.stringify(activeSelection.target.before)}`;
          const formProps = { ...buildFormProps(current), footer: formFooterSlot };
          if (!editFormHandle || editFormKey !== nextFormKey) {
            editFormHandle?.destroy();
            editFormKey = nextFormKey;
            editFormHandle = createTokenEditForm(formProps);
          } else {
            editFormHandle.update(formProps);
          }
          editorBodyHost.appendChild(editFormHandle.element);

          const activeType = activeSelection.draft.type ?? selectedEntry?.token.type ?? '';
          if (!latest.readOnly && !NON_VARIABLE_TOKEN_TYPES.has(activeType)) {
            const existingFigma = selectedEntry ? parseFigmaExtensions(selectedEntry.token.node) : undefined;
            const initialExt: FigmaExtensionDraft = activeSelection.figmaExtensions ?? {
              ...(existingFigma?.scopes ? { scopes: existingFigma.scopes } : {}),
              ...(existingFigma?.hiddenFromPublishing !== undefined
                ? { hiddenFromPublishing: existingFigma.hiddenFromPublishing }
                : {}),
            };
            let currentExt: FigmaExtensionDraft = initialExt;
            const detectedPreset = detectScopePreset(initialExt);
            const presetOptions = [
              ...SCOPE_PRESET_OPTIONS.map(item => ({ value: item.id, label: item.label })),
              ...(detectedPreset === 'custom' ? [{ value: 'custom', label: 'Custom scopes (preserved)' }] : []),
            ];
            const syncFooterForm = () => {
              const footerSlot = editorFooterHost.querySelector('.plugin-actions > .plugin-actions');
              editFormHandle?.update({
                ...buildFormProps(current),
                ...(footerSlot instanceof HTMLElement ? { footer: footerSlot } : {}),
              });
            };
            const publishToggle = createCheckbox({
              label: 'Publish in Figma team libraries',
              checked: currentExt.hiddenFromPublishing !== true,
              disabled: mutationsDisabled,
              onChange: checked => {
                currentExt = {
                  ...currentExt,
                  hiddenFromPublishing: !checked,
                };
                if (selection) {
                  retain({ ...selection, figmaExtensions: currentExt }, current);
                  syncFooterForm();
                }
              },
            });
            const publishInput = publishToggle.querySelector('input[type="checkbox"]');
            const presetSelect = createSelect({
              label: 'Show in Figma pickers',
              value: detectedPreset,
              disabled: mutationsDisabled,
              options: presetOptions,
              onChange: presetId => {
                if (presetId === 'custom' && existingFigma?.scopes) {
                  currentExt = {
                    ...currentExt,
                    scopes: existingFigma.scopes,
                  };
                  if (selection) {
                    retain({ ...selection, figmaExtensions: currentExt }, current);
                    syncFooterForm();
                  }
                  return;
                }
                const found = SCOPE_PRESET_OPTIONS.find(item => item.id === presetId);
                if (!found) return;
                currentExt = {
                  ...(found.scopes !== undefined ? { scopes: found.scopes } : {}),
                  ...(found.hidden !== undefined
                    ? { hiddenFromPublishing: found.hidden }
                    : currentExt.hiddenFromPublishing !== undefined
                      ? { hiddenFromPublishing: currentExt.hiddenFromPublishing }
                      : {}),
                };
                if (publishInput instanceof HTMLInputElement) {
                  publishInput.checked = currentExt.hiddenFromPublishing !== true;
                }
                if (selection) {
                  retain({ ...selection, figmaExtensions: currentExt }, current);
                  syncFooterForm();
                }
              },
            });
            const extContent: Child[] = [
              el(
                'p',
                { class: 'copy-small tone-supporting' },
                'Controls how this token appears as a Figma variable after syncing.',
              ),
              presetSelect.root,
              el(
                'p',
                { class: 'copy-small tone-supporting' },
                'Limits which property pickers in Figma offer this variable.',
              ),
              publishToggle,
              el(
                'p',
                { class: 'copy-small tone-supporting' },
                'Uncheck to keep this variable internal to this library file (still usable for aliases).',
              ),
            ];
            editorBodyHost.appendChild(
              createDisclosure({
                label: 'Figma variable settings',
                open: Boolean(activeSelection.figmaExtensions || existingFigma),
                content: [el('div', { class: 'plugin-create-token-fields' }, ...extContent)],
              }),
            );
          }

          if (activeSelection.target.path && !isCreate) {
            editorBodyHost.appendChild(
              renderReferenceDetails({
                path: activeSelection.target.path,
                graph,
                disabled: latest.busy,
                jump: jumpToToken,
              }),
            );
          }
        } else {
          editFormHandle?.destroy();
          editFormHandle = undefined;
          editFormKey = '';
          editorBodyHost.appendChild(
            createTextArea({
              label: 'Your draft',
              value: activeSelection.draft.value,
              readOnly: true,
            }).root,
          );
        }

        editorFooterHost.appendChild(
          el('footer', { class: 'plugin-source-footer', 'data-snackbar-avoid': '' }, footerActions),
        );
      } else if (editFormHandle && activeSelection.action !== 'file' && graph && !stale) {
        const footerSlot = editorFooterHost.querySelector('.plugin-actions > .plugin-actions');
        const formProps = {
          ...buildFormProps(current),
          ...(footerSlot instanceof HTMLElement ? { footer: footerSlot } : {}),
        };
        editFormHandle.update(formProps);
      }
    } else {
      renderedEditorKey = '';
      renderedHeaderKey = '';
      editFormHandle?.destroy();
      editFormHandle = undefined;
      editFormKey = '';
      editorHeaderHost.hidden = true;
      editorBodyHost.hidden = true;
      editorFooterHost.hidden = true;
      clear(editorHeaderHost);
      clear(editorBodyHost);
      clear(editorFooterHost);
      browserPane.hidden = false;

      if (
        browserHandle &&
        browseSnapshot &&
        browseSnapshot.bundle === latest.bundle &&
        browseSnapshot.local === latest.local &&
        browseSnapshot.forms === latest.forms &&
        browseSnapshot.selection === latest.selection &&
        browseSnapshot.browseMode === browseMode &&
        browseSnapshot.includeDescendants === includeDescendants &&
        browseSnapshot.ready === latest.ready &&
        browseSnapshot.busy === latest.busy &&
        browseSnapshot.locked === (latest.locked === true) &&
        browseSnapshot.readOnly === latest.readOnly &&
        browseSnapshot.error === error
      ) {
        renderDialogs();
        return;
      }

      browseSnapshot = {
        bundle: latest.bundle,
        local: latest.local,
        forms: latest.forms,
        selection: latest.selection,
        browseMode,
        includeDescendants,
        ready: latest.ready,
        busy: latest.busy,
        locked: latest.locked === true,
        readOnly: latest.readOnly,
        error,
      };

      const totalBound = latest.selection.reduce((sum, node) => sum + node.tokens.length, 0);
      clear(browseModeHost);
      const segmented = createSegmentedGroup({
        label: 'Token view',
        value: browseMode,
        size: 'xsmall',
        width: 'fill',
        disabled: false,
        options: [
          { value: 'all', label: 'All tokens' },
          { value: 'selection', label: totalBound > 0 ? `Selection (${totalBound})` : 'Selection' },
        ],
        onChange: nextMode => {
          if (nextMode === 'all' || nextMode === 'selection') {
            browseMode = nextMode;
            browseSnapshot = undefined;
            render();
          }
        },
      });
      if (!latest.readOnly) {
        browseModeHost.appendChild(
          el(
            'div',
            { class: 'plugin-browse-toolbar' },
            segmented,
            createButton({
              label: 'New token',
              icon: iconPlus(16),
              size: 'xsmall',
              variant: 'outlined',
              disabled: mutationsDisabled,
              onClick: () => startCreateToken(current),
            }),
          ),
        );
      } else {
        browseModeHost.appendChild(segmented);
      }
      browserContainer.hidden = browseMode !== 'all';
      selectionHost.hidden = browseMode !== 'selection';

      const inspectorProps = {
        selection: latest.selection,
        tokens,
        nativeRows,
        ...(latest.bundle.styles ? { bundleStyles: latest.bundle.styles } : {}),
        ready: latest.ready,
        busy: latest.busy || latest.locked === true,
        readOnly: latest.readOnly,
        hidden: browseMode !== 'selection',
        onRefreshSelection: latest.onRefreshSelection,
        onSelectEntry: (entry: SourceToken) => selectToken(entry.target, entry.token.inheritedFrom ? 'override' : 'edit', current),
        onSwapToken: (request: SwapTokenRequest) => latest.onSwapToken?.(request),
        onDetachBinding: (request: DetachBindingRequest) => latest.onDetachBinding?.(request),
        onSelectTokenLayers: (request: SelectTokenLayersRequest) => latest.onSelectTokenLayers?.(request),
      };
      if (selectionInspector) {
        selectionInspector.update(inspectorProps);
      } else {
        selectionInspector = createSelectionInspector(inspectorProps);
        clear(selectionHost);
        selectionHost.appendChild(selectionInspector.element);
      }

      const items: BrowserItem[] = tokens.map(entry => {
        const native = nativeRows(entry)[0];
        return {
          id: entry.key,
          path: entry.path,
          search: `${entry.token.file} ${entry.context ?? ''}`,
          leading: referenceLabel(entry.token.value) ? iconLink2(18) : iconFileText(18),
          actions: buildActions(entry),
          supporting: el(
            'span',
            { class: 'plugin-source-support' },
            el('code', undefined, displayInput(entry.token.type, entry.token.value)),
            el(
              'span',
              undefined,
              `${entry.token.file.split('/').at(-1) ?? entry.token.file}${entry.context ? ` · ${entry.context}` : ''}`,
            ),
            !native || native.projection === 'approximate'
              ? el('span', { class: 'plugin-projection-label' }, native ? 'Approximate preview' : 'Source only')
              : undefined,
          ),
          select: () => selectToken(entry.target, entry.token.inheritedFrom ? 'override' : 'edit', current),
        };
      });

      const before: Child[] = [];
      if (latest.selection.length > 0) {
        before.push(
          el(
            'div',
            { class: 'plugin-selection-banner' },
            el(
              'span',
              { class: 'copy-small copy-emphasis' },
              `${latest.selection.length} ${latest.selection.length === 1 ? 'layer' : 'layers'} selected`,
            ),
            createCheckbox({
              label: 'Apply to nested',
              checked: includeDescendants,
              disabled: latest.busy || latest.locked === true,
              onChange: checked => {
                includeDescendants = checked;
                browseSnapshot = undefined;
                render();
              },
            }),
          ),
        );
      }
      if (error) {
        before.push(el('output', { class: 'copy-small tone-error', role: 'alert' }, error));
      }
      if (latest.forms.length > 0) {
        before.push(
          el(
            'section',
            { class: 'plugin-source-retained' },
            el('h3', undefined, 'Unfinished edits ', createBadge(latest.forms.length, 'labeled')),
            createList({
              variant: 'segmented',
              items: latest.forms.map(form =>
                createListItem({
                  content: form.target.path || form.target.file,
                  leading: iconPencil(18),
                  supporting: form.target.file,
                  onClick: () => {
                    selection = form;
                    error = '';
                    renderedEditorKey = '';
                    render();
                  },
                }),
              ),
            }),
          ),
        );
      }
      for (const file of current.files.filter(item => item.parseIssue)) {
        before.push(
          createList({
            variant: 'segmented',
            items: [
              createListItem({
                content: file.path,
                leading: iconFileCode(18),
                supporting: file.parseIssue?.message,
                onClick: () => rawFile(file),
              }),
            ],
          }),
        );
      }

      if (browserHandle) {
        browserHandle.update({ items, disabled: latest.busy, before });
      } else {
        browserHandle = createTokenBrowser({ items, disabled: latest.busy, before });
        clear(browserContainer);
        browserContainer.appendChild(browserHandle.element);
      }
    }

    renderDialogs();
  }

  render();

  return {
    element: root,
    open(request) {
      const current = computeWork().value;
      if (!current) return;
      if (request.form) {
        selection = request.form;
        error = '';
        renderedEditorKey = '';
        render();
        return;
      }
      if (request.target) {
        selectToken(request.target, 'edit', current);
        return;
      }
      if (request.file) {
        const file = current.files.find(item => item.path === request.file);
        if (file) rawFile(file);
        return;
      }
      const tokens = sourceTokens(current);
      const row = latest.bundle.variables.find(item => item.path === request.native);
      const entry = tokens.find(
        item => row && sourceNativeRows(latest.bundle, item).some(candidate => candidate.path === row.path),
      );
      if (entry && request.native) fromNative(entry, request.native);
    },
    discardForm(key: string) {
      browseSnapshot = undefined;
      if (selection?.key === key) {
        selection = undefined;
        review = undefined;
        error = '';
        renderedEditorKey = '';
      }
      render();
    },
    resetBrowser() {
      browseMode = 'all';
      selection = undefined;
      review = undefined;
      error = '';
      renderedEditorKey = '';
      browseSnapshot = undefined;
      browserHandle?.reset();
      render();
    },
    closeReview() {
      review = undefined;
      renderDialogs();
    },
    clearReview() {
      review = undefined;
      selection = undefined;
      error = '';
      renderedEditorKey = '';
      browseSnapshot = undefined;
      render();
    },
    updateApplyProgress(phase?: string, done?: number, total?: number) {
      if (!reviewProgressEl) return;
      const raw = phase ?? latest.applyPhase ?? '';
      const text =
        raw && done !== undefined && total !== undefined && total > 0 && !/\d+\s*\/\s*\d+/u.test(raw)
          ? `${raw} (${done} / ${total})`
          : raw;
      reviewProgressEl.textContent = text;
      reviewProgressEl.hidden = !review || !text;
    },
    update(props: SourceTokensViewProps) {
      latest = props;
      render();
    },
  };
}
