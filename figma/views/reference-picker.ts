import { iconArrowLeft, iconChevronRight } from './icons.ts';
import { createDialog } from './overlays.ts';
import { clear, createButton, createIconButton, createSegmentedGroup, el, nextId } from './primitives.ts';
import { renderTokenValue } from './preview-value.ts';
import { createTokenBrowser, type TokenBrowserHandle } from './token-browser.ts';
import { colorSpace } from '../../lib/color.ts';
import { fieldDependsOn, parentPath } from '../../lib/document.ts';
import type { DocumentGraph } from '../../lib/document.ts';
import { isJsonObject } from '../../lib/json.ts';
import type { JsonValue } from '../../lib/json.ts';
import { dtcgTypes } from '../../lib/token-types.ts';
import { tokenFieldType, validateTokenValue } from '../../lib/validate-token.ts';
import { tokenDisplayName, valueFieldLabel } from '../../lib/value-shape.ts';

export interface ReferenceChoice {
  path: string;
  field: readonly string[];
}

interface FieldChoice {
  field: readonly string[];
  value: JsonValue;
  type: string;
}

function validField(type: string, value: JsonValue, expected: string | undefined): boolean {
  switch (expected) {
    case undefined:
      break;
    case 'fontName':
      return type === 'fontFamily' && typeof value === 'string';
    case 'numberOrNone':
      return type === 'number' && (value === 'none' || typeof value === 'number');
    case 'dimensionUnit':
      return type === 'string' && typeof value === 'string' && ['px', 'rem', 'dp', 'sp'].includes(value);
    case 'durationUnit':
      return type === 'string' && (value === 'ms' || value === 's');
    case 'lineCap':
      return type === 'string' && (value === 'butt' || value === 'round' || value === 'square');
    case 'colorSpace':
      return type === 'string' && typeof value === 'string' && Boolean(colorSpace(value));
    case 'hex':
      return type === 'string' && typeof value === 'string' && /^#[0-9a-f]{6}$/iu.test(value);
  }
  if (expected && expected !== type) return false;
  switch (type) {
    case 'string':
      return expected === type && typeof value === 'string';
    case 'boolean':
      return expected === type && typeof value === 'boolean';
    case 'shadowLayer':
      return expected === type && isJsonObject(value) && !validateTokenValue('shadow', value);
    case 'gradientStop':
      return expected === type && isJsonObject(value) && !validateTokenValue('gradient', [value]);
    case 'colorComponents':
      return expected === type && Array.isArray(value) && value.length === 3;
    case 'dashArray':
      return expected === type && Array.isArray(value) && value.every(item => !validateTokenValue('dimension', item));
    default:
      return dtcgTypes.some(known => known === type) && !validateTokenValue(type, value);
  }
}

function wholeTypeMatches(expected: string | undefined, type: string | undefined, value: JsonValue | undefined): boolean {
  return (
    !expected ||
    expected === type ||
    (expected === 'shadowLayer' && type === 'shadow' && isJsonObject(value)) ||
    (expected === 'fontName' && type === 'fontFamily' && typeof value === 'string') ||
    (expected === 'numberOrNone' && type === 'number' && typeof value === 'number')
  );
}

function findFields(value: JsonValue | undefined, type: string | undefined): FieldChoice[] {
  const matches: FieldChoice[] = [];
  function visit(node: JsonValue | undefined, parentType: string | undefined, prefix: readonly string[]) {
    if (!isJsonObject(node) && !Array.isArray(node)) return;
    for (const [key, item] of Object.entries(node)) {
      const fieldType = tokenFieldType(parentType, [key]);
      if (item === undefined || fieldType === undefined) continue;
      const field = [...prefix, key];
      matches.push({ field, value: item, type: fieldType });
      visit(item, fieldType, field);
    }
  }
  visit(value, type, []);
  return matches;
}

const fieldIndexes = new WeakMap<DocumentGraph, Map<string, FieldChoice[]>>();

function indexedFields(
  graph: DocumentGraph,
  path: string,
  type: string | undefined,
  expected: string | undefined,
): FieldChoice[] {
  let index = fieldIndexes.get(graph);
  if (!index) {
    index = new Map();
    fieldIndexes.set(graph, index);
  }
  let fields = index.get(path);
  if (!fields) {
    fields = findFields(graph.resolved.get(path), type);
    for (const { field, value } of graph.partialFields.get(path) ?? []) {
      const fieldType = tokenFieldType(type, field);
      if (fieldType) fields.push({ field, value, type: fieldType });
    }
    index.set(path, fields);
  }
  return fields.filter(item => validField(item.type, item.value, expected));
}

function equalChoice(choice: ReferenceChoice | undefined, path: string, field: readonly string[]): boolean {
  return (
    choice?.path === path &&
    choice.field.length === field.length &&
    field.every((part, index) => choice.field[index] === part)
  );
}

export interface ReferenceDialogOptions {
  graph: DocumentGraph;
  source: string;
  type: string | undefined;
  target: ReferenceChoice | undefined;
  seed: string;
  flexible: boolean;
  sourceField?: readonly string[];
  sourcePaths?: readonly string[] | undefined;
  initialRaw?: boolean;
  error?: string;
  choose: (choice: ReferenceChoice) => boolean | void;
  close: () => void;
  renderRawForm?: (id: string, close: () => void) => HTMLElement;
}

export function openReferenceDialog(options: ReferenceDialogOptions): () => void {
  const { graph, source, sourceField, sourcePaths, type, seed, renderRawForm } = options;
  let raw = options.initialRaw ?? false;
  let target = options.target;
  const rawFormId = nextId('raw-form');

  const sources = sourcePaths ?? [source];
  const sourceSet = new Set(sources);
  const excluded = new Set(sourceSet);
  for (const path of excluded) {
    for (const consumer of graph.usedBy.get(path) ?? []) excluded.add(consumer);
  }
  const candidates = new Set<string>();
  const blockedTokens = new Set<string>();
  const allowed = new Set(['']);
  const tokenFields = new Map<string, FieldChoice[]>();

  for (const [path, token] of graph.rows) {
    if (sourceSet.has(path) && !sourceField?.length) continue;
    const resolved = graph.resolved.get(path);
    const matches = indexedFields(graph, path, token.type, type);
    const eligibleFields = excluded.has(path)
      ? matches.filter(match => !sources.some(from => fieldDependsOn(graph, path, match.field, from, sourceField)))
      : matches;
    if (eligibleFields.length) tokenFields.set(path, eligibleFields);
    const blocksToken =
      excluded.has(path) &&
      (!sourceField?.length || sources.some(from => fieldDependsOn(graph, path, [], from, sourceField)));
    if (blocksToken) blockedTokens.add(path);
    if (
      !eligibleFields.length &&
      (blocksToken || graph.issues.has(path) || graph.validation.has(path) || !wholeTypeMatches(type, token.type, resolved))
    ) {
      continue;
    }
    candidates.add(path);
    for (let parent = parentPath(path); !allowed.has(parent); parent = parentPath(parent)) allowed.add(parent);
  }

  let initialGroup = target?.path ?? parentPath(source);
  while (!graph.groups.has(initialGroup) && initialGroup) initialGroup = parentPath(initialGroup);
  const currentGroup = allowed.has(initialGroup) ? initialGroup : '';
  let fieldToken: string | undefined = target?.field.length ? target.path : undefined;

  function canUseToken(path: string): boolean {
    return (
      !blockedTokens.has(path) &&
      !graph.issues.has(path) &&
      !graph.validation.has(path) &&
      wholeTypeMatches(type, graph.tokens.get(path)?.type, graph.resolved.get(path))
    );
  }

  const modeSlot = el('div', { class: 'reference-dialog-mode' });
  const browserContainer = el('div', { class: 'reference-compact-browser' });
  const selectedSlot = el('div', { class: 'reference-dialog-selected', 'aria-live': 'polite' });
  const rawSlot = el('div');
  const errorSlot = el('div');
  const body = el('div', { class: 'reference-dialog-body' }, modeSlot, browserContainer, selectedSlot, rawSlot, errorSlot);

  if (options.error) {
    errorSlot.appendChild(el('div', { class: 'alert-destructive copy-small', role: 'alert' }, options.error));
  }

  let tokenBrowser: TokenBrowserHandle | undefined;
  let fieldBrowser: TokenBrowserHandle | undefined;

  function buildTokenItems() {
    return [...candidates].map(path => ({
      id: path,
      path,
      selected: equalChoice(target, path, []),
      supporting: renderTokenValue({ value: graph.resolved.get(path), swatch: type === 'color', wrap: true }),
      actions:
        canUseToken(path) && tokenFields.has(path)
          ? createIconButton({
              label: `Browse fields in ${path}`,
              icon: iconChevronRight(16),
              size: 'xsmall',
              onClick: event => {
                event.stopPropagation();
                if (target?.path !== path || !target.field.length) {
                  target = undefined;
                }
                fieldToken = path;
                renderPicker();
                syncDialogChrome();
              },
            })
          : undefined,
      select: () => {
        if (canUseToken(path)) {
          target = { path, field: [] };
          renderPicker();
          syncDialogChrome();
        } else {
          if (target?.path !== path || !target.field.length) {
            target = undefined;
          }
          fieldToken = path;
          renderPicker();
          syncDialogChrome();
        }
      },
    }));
  }

  function renderPicker() {
    browserContainer.hidden = raw;
    const fields = fieldToken !== undefined ? tokenFields.get(fieldToken) : undefined;
    if (fields && fieldToken) {
      const activeFieldToken = fieldToken;
      tokenBrowser = undefined;
      const items = fields.map(({ field, value, type: fieldType }) => ({
        id: JSON.stringify(field),
        path: field.join('.'),
        selected: equalChoice(target, activeFieldToken, field),
        supporting: renderTokenValue({ value, swatch: fieldType === 'color', wrap: true }),
        select: () => {
          target = { path: activeFieldToken, field };
          renderPicker();
          syncDialogChrome();
        },
      }));
      const backBtn = createIconButton({
        label: 'Back to tokens',
        icon: iconArrowLeft(18),
        size: 'small',
        onClick: () => {
          fieldToken = undefined;
          renderPicker();
        },
      });
      if (fieldBrowser) {
        fieldBrowser.update({ label: `Fields in ${activeFieldToken}`, items, searchExtra: backBtn });
      } else {
        fieldBrowser = createTokenBrowser({
          label: `Fields in ${activeFieldToken}`,
          initialGroup: '',
          initialQuery: '',
          items,
          searchExtra: backBtn,
        });
        clear(browserContainer);
        browserContainer.appendChild(fieldBrowser.element);
      }
    } else {
      fieldBrowser = undefined;
      const items = buildTokenItems();
      if (tokenBrowser) {
        tokenBrowser.update({ label: 'Link token', items });
      } else {
        tokenBrowser = createTokenBrowser({
          label: 'Link token',
          initialGroup: currentGroup,
          initialQuery: seed,
          items,
        });
        clear(browserContainer);
        browserContainer.appendChild(tokenBrowser.element);
      }
    }
  }

  const dialog = createDialog({
    title: raw ? 'Enter a value' : 'Link token',
    className: raw ? 'raw-value-dialog' : 'reference-dialog',
    compactNavigation: true,
    content: [body],
    actions: [],
    onClose: options.close,
  });

  function syncDialogChrome() {
    const titleEl = dialog.dialog.querySelector('.md-dialog-title');
    if (titleEl) titleEl.textContent = raw ? 'Enter a value' : 'Link token';
    dialog.dialog.className = `md-dialog ${raw ? 'raw-value-dialog' : 'reference-dialog'}`;

    clear(modeSlot);
    if (renderRawForm) {
      modeSlot.hidden = false;
      modeSlot.appendChild(
        createSegmentedGroup({
          label: 'Value source',
          size: 'xsmall',
          width: 'fill',
          value: raw ? 'raw' : 'link',
          options: [
            { value: 'link', label: 'Link token' },
            { value: 'raw', label: 'Enter value' },
          ],
          onChange: mode => {
            raw = mode === 'raw';
            renderPicker();
            renderRaw();
            syncDialogChrome();
          },
        }),
      );
    } else {
      modeSlot.hidden = true;
    }

    const chosenText =
      !raw && target
        ? tokenDisplayName(target.path) +
          (target.field.length
            ? `.${valueFieldLabel(
                target.field,
                graph.resolved.get(target.path) ?? graph.tokens.get(target.path)?.value,
                graph.tokens.get(target.path)?.type,
              )}`
            : '')
        : '';

    clear(selectedSlot);
    if (chosenText) {
      selectedSlot.hidden = false;
      selectedSlot.append(
        el('span', { class: 'copy-small tone-supporting' }, 'Selected'),
        el('span', { class: 'code-text copy-small wrap-anywhere' }, chosenText),
      );
    } else {
      selectedSlot.hidden = true;
    }

    clear(dialog.actionsEl);
    dialog.actionsEl.appendChild(
      createButton({
        variant: 'text',
        label: 'Cancel',
        onClick: () => dialog.close(),
      }),
    );
    if (raw) {
      dialog.actionsEl.appendChild(
        createButton({
          type: 'submit',
          form: rawFormId,
          label: 'Use value',
        }),
      );
    } else {
      dialog.actionsEl.appendChild(
        createButton({
          label: 'Link',
          disabled: !target,
          onClick: () => {
            if (target && options.choose(target) !== false) dialog.close();
          },
        }),
      );
    }
  }

  function renderRaw() {
    clear(rawSlot);
    rawSlot.hidden = !raw;
    if (raw && renderRawForm) {
      rawSlot.appendChild(renderRawForm(rawFormId, () => dialog.close()));
    }
  }

  renderPicker();
  renderRaw();
  syncDialogChrome();

  return () => dialog.close();
}
