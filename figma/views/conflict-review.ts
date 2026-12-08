import '../../integrations/figma/conflict-review.css';
import '../../integrations/figma/easing-field.css';
import {
  createSelect,
  createTextArea,
  createTextField,
  type TextFieldHandle,
} from './fields.ts';
import { svgEl } from './icons.ts';
import {
  clear,
  createButton,
  createCard,
  el,
  type Child,
} from './primitives.ts';
import type { FigmaValue, VariableRow } from '../../integrations/figma/contract.ts';
import { sameLocalValue, sameSourceValue } from '../../integrations/figma/contract.ts';
import { easingPoints, isCubicEasing, parseEasingInput, pointNames } from '../../integrations/figma/easing.ts';
import type { LocalValue, PullChoice, PullConflict } from '../../integrations/figma/merge.ts';
import type { ConflictDraft } from '../../integrations/figma/recovery.ts';
import { conflictInputKind, unmatchedConflictDrafts } from '../../integrations/figma/recovery.ts';
import { isUnknownArray } from '../../lib/json.ts';

export const displayValue = (value: unknown): string =>
  isCubicEasing(value)
    ? JSON.stringify(easingPoints(value))
    : typeof value === 'string'
      ? value
      : JSON.stringify(value) ?? '';

const withUnit = (value: unknown, unit?: string): string =>
  displayValue(value) + (typeof value === 'number' && unit ? ` ${unit}` : '');

export function parseVariableValue(row: VariableRow, text: string): LocalValue {
  if (row.type === 'EASING') return parseEasingInput(text);
  if (row.type === 'FLOAT' || row.type === 'TIMING') {
    const value = Number(text);
    if (!text.trim() || !Number.isFinite(value)) throw new Error(`Enter a finite number for ${row.path}.`);
    if (row.type === 'TIMING' && value < 0) throw new Error(`Duration cannot be negative for ${row.path}.`);
    return value;
  }
  if (row.type === 'BOOLEAN') {
    if (!['true', 'false'].includes(text)) throw new Error(`Choose true or false for ${row.path}.`);
    return text === 'true';
  }
  if (row.type === 'COLOR') {
    if (!/^#[a-f0-9]{6}(?:[a-f0-9]{2})?$/iu.test(text)) throw new Error('Enter a color as #RRGGBB or #RRGGBBAA.');
    const channel = (offset: number) => Number.parseInt(text.slice(offset, offset + 2), 16) / 255;
    return { r: channel(1), g: channel(3), b: channel(5), a: text.length === 7 ? 1 : channel(7) };
  }
  return text;
}

const easingX = (point: number) => 16 + point * 160;

interface EasingFieldOptions {
  value: string;
  source?: FigmaValue | undefined;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string | undefined;
  onChange: (text: string) => void;
}

interface EasingFieldHandle {
  element: HTMLFieldSetElement;
  update: (options: EasingFieldOptions) => void;
}

function parseFieldsArray(value: string): (string | number)[] | undefined {
  if (!value) return ['', '', '', ''];
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      isUnknownArray(parsed) &&
      parsed.length === 4 &&
      parsed.every(point => typeof point === 'string' || typeof point === 'number')
    ) {
      return parsed;
    }
  } catch {
    /* Retain legacy or incomplete raw input below. */
  }
  return undefined;
}

function createEasingField(initial: EasingFieldOptions): EasingFieldHandle {
  let latest = initial;
  const fieldset = el('fieldset', {
    class: 'easing-field',
    ...(initial.disabled ? { disabled: true } : {}),
    ...(initial.describedBy ? { 'aria-describedby': initial.describedBy } : {}),
  });
  const legend = el('legend', { class: 'copy-emphasis copy-body' }, 'Cubic Bézier');
  const inputHost = el('div');
  const hint = el('p', { class: 'copy-small tone-supporting' }, 'X1 and X2 range from 0 to 1. Y values can overshoot.');
  const previewHost = el('div');
  const rangeWarning = el('p', { class: 'copy-small tone-supporting' }, 'Control points exceed the preview range.');
  rangeWarning.hidden = true;
  const sourceBtnSlot = el('div');

  fieldset.append(legend, inputHost, hint, previewHost, rangeWarning, sourceBtnSlot);

  let mode: 'points' | 'raw' | undefined;
  let pointFields: TextFieldHandle[] = [];
  let rawField: TextFieldHandle | undefined;
  let currentFields: (string | number)[] = ['', '', '', ''];

  function renderPreview(value: string, disabled: boolean) {
    clear(previewHost);
    let curve: ReturnType<typeof parseEasingInput> | undefined;
    try {
      curve = parseEasingInput(value);
    } catch {
      /* Invalid input remains editable without a misleading preview. */
    }
    const points = curve ? easingPoints(curve) : undefined;
    const withinPreviewRange = points?.every(point => Number.isFinite(Math.fround(point))) ?? false;
    rangeWarning.hidden = !(points && !withinPreviewRange);
    if (!points) return;

    const previewY = [0, 1, points[1], points[3]];
    const scale = Math.max(...previewY.map(Math.abs));
    const low = Math.min(...previewY.map(point => point / scale));
    const high = Math.max(...previewY.map(point => point / scale));
    const y = (point: number) => 112 - ((point / scale - low) / (high - low)) * 96;

    const sample = el('span');
    const playBtn = createButton({
      variant: 'text',
      size: 'small',
      label: 'Play curve',
      disabled: disabled || !withinPreviewRange,
      onClick: () => {
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        for (const anim of sample.getAnimations()) anim.cancel();
        sample.animate([{ left: '0%' }, { left: '100%' }], {
          duration: 1000,
          easing: `cubic-bezier(${points.join(',')})`,
        });
      },
    });

    const svg = svgEl(
      'svg',
      { viewBox: '0 0 192 128', 'aria-hidden': 'true' },
      svgEl('path', { class: 'easing-guide', d: `M${easingX(0)},${y(0)} L${easingX(1)},${y(1)}` }),
      svgEl('path', {
        class: 'easing-handle',
        d: `M${easingX(0)},${y(0)} L${easingX(points[0])},${y(points[1])} M${easingX(1)},${y(1)} L${easingX(points[2])},${y(points[3])}`,
      }),
      svgEl('path', {
        class: 'easing-curve',
        d: `M${easingX(0)},${y(0)} C${easingX(points[0])},${y(points[1])} ${easingX(points[2])},${y(points[3])} ${easingX(1)},${y(1)}`,
      }),
    );

    previewHost.appendChild(
      el(
        'div',
        { class: 'easing-preview' },
        el('figure', { 'aria-label': 'Cubic Bézier curve preview' }, svg),
        el('div', { class: 'easing-playback' }, el('div', { class: 'easing-track' }, sample), playBtn),
      ),
    );
  }

  function update(options: EasingFieldOptions) {
    latest = options;
    fieldset.disabled = options.disabled === true;
    if (options.describedBy) fieldset.setAttribute('aria-describedby', options.describedBy);
    else fieldset.removeAttribute('aria-describedby');

    const parsedFields = parseFieldsArray(options.value);
    const nextMode = parsedFields ? 'points' : 'raw';

    if (nextMode === 'points' && parsedFields) {
      currentFields = parsedFields;
      if (mode !== 'points') {
        mode = 'points';
        clear(inputHost);
        pointFields = pointNames.map((name, index) =>
          createTextField({
            label: name.toUpperCase(),
            inputMode: 'decimal',
            invalid: options.invalid === true,
            value: String(currentFields[index] ?? ''),
            onChange: text => {
              const updated = currentFields.map((point, offset) => (offset === index ? text : point));
              currentFields = updated;
              latest.onChange(JSON.stringify(updated));
            },
          }),
        );
        inputHost.appendChild(el('div', { class: 'easing-points' }, ...pointFields.map(field => field.root)));
      } else {
        pointFields.forEach((field, index) => {
          const nextText = String(currentFields[index] ?? '');
          if (field.input.value !== nextText) field.input.value = nextText;
          field.setInvalid(options.invalid === true);
        });
      }
    } else {
      if (mode !== 'raw') {
        mode = 'raw';
        clear(inputHost);
        rawField = createTextField({
          label: 'Saved curve draft',
          value: options.value,
          invalid: options.invalid === true,
          onChange: text => latest.onChange(text),
        });
        inputHost.appendChild(rawField.root);
      } else if (rawField) {
        if (rawField.input.value !== options.value) rawField.input.value = options.value;
        rawField.setInvalid(options.invalid === true);
      }
    }

    renderPreview(options.value, options.disabled === true);

    clear(sourceBtnSlot);
    if (isCubicEasing(options.source)) {
      const sourceCurve = options.source;
      sourceBtnSlot.appendChild(
        createButton({
          variant: 'text',
          label: 'Use source control points',
          disabled: options.disabled === true,
          onClick: () => latest.onChange(JSON.stringify(easingPoints(sourceCurve))),
        }),
      );
    }
  }

  update(initial);
  return { element: fieldset, update };
}

export interface ConflictReviewProps {
  conflicts: readonly PullConflict[];
  rows: readonly VariableRow[];
  busy: boolean;
  applying?: boolean;
  apply: (choices: PullChoice[]) => void;
  cancel: () => void;
  drafts?: readonly ConflictDraft[];
  onDraftsChange?: (drafts: ConflictDraft[]) => void;
  resumeInput?: (draft: ConflictDraft) => (() => void) | undefined;
  submitted?: boolean;
  native?: { values: ReadonlyMap<string, LocalValue>; rows: readonly VariableRow[] };
  updated?: boolean;
  localLabel?: string;
  remoteLabel?: string;
}

export interface ConflictReviewHandle {
  element: HTMLElement;
  update: (props: ConflictReviewProps) => void;
}

export function createConflictReview(initial: ConflictReviewProps): ConflictReviewHandle {
  let latest = initial;
  let localDrafts: ConflictDraft[] = [];
  let errorMessageText = '';

  const section = el('section', { class: 'conflict-review', 'aria-label': 'Conflicting changes' });
  const header = el(
    'div',
    { class: 'conflict-review-header' },
    el('h2', { class: 'copy-emphasis copy-body' }, 'Choose which values to keep'),
    el('p', { class: 'copy-body tone-supporting' }, 'Review each conflict. All choices apply together.'),
  );
  const laterEditsEl = el(
    'p',
    { class: 'copy-body tone-supporting' },
    'Later Figma edits stay queued and are checked after this review.',
  );
  const updatedEl = el(
    'output',
    { class: 'copy-body tone-supporting' },
    'Source values changed. Review the current values before applying choices.',
  );
  const listEl = el('ul');
  const earlierEl = el('section', { class: 'conflict-review-earlier', 'aria-label': 'Earlier conflict input' });
  const errorEl = el('p', { role: 'alert', class: 'copy-body tone-error' });
  const actionsEl = el('div', { class: 'actions', 'data-snackbar-avoid': '' });
  section.append(header, laterEditsEl, updatedEl, listEl, earlierEl, errorEl, actionsEl);

  const easingWidgets = new Map<string, EasingFieldHandle>();
  const textInputs = new Map<string, { kind: 'textarea' | 'text'; setValue: (v: string) => void; setDisabled: (d: boolean) => void; root: HTMLElement }>();
  let renderedConflictKey = '';

  function currentDrafts(): readonly ConflictDraft[] {
    return latest.drafts ?? localDrafts;
  }

  function updateDraft(path: string, patch: { keep?: string; text?: string; inputKind?: 'value' | 'alias' }) {
    const current = currentDrafts();
    const previous = current.find(item => item.path === path) ?? { path, keep: '', text: '' };
    const review = latest.conflicts.find(item => item.path === path);
    const inputKind =
      patch.keep === 'custom'
        ? 'value'
        : patch.keep === 'alias'
          ? 'alias'
          : patch.inputKind ?? conflictInputKind(previous);
    const next = [
      ...current.filter(item => item.path !== path),
      { ...previous, ...patch, ...(inputKind ? { inputKind } : {}), ...(review ? { review } : {}) },
    ];
    if (latest.onDraftsChange) {
      latest.onDraftsChange(next);
    } else {
      localDrafts = next;
    }
    syncUi();
  }

  function discardDraft(path: string) {
    const next = currentDrafts().filter(item => item.path !== path);
    if (latest.onDraftsChange) {
      latest.onDraftsChange(next);
    } else {
      localDrafts = next;
    }
    syncUi();
  }

  function renderEarlierAndActions() {
    const current = currentDrafts();
    const retained = unmatchedConflictDrafts(latest.conflicts, current);
    const choices = new Map(
      current
        .filter(draft =>
          latest.conflicts.some(conflict => conflict.path === draft.path && sameSourceValue(draft.review, conflict)),
        )
        .map(item => [item.path, item.keep]),
    );
    const custom = new Map(current.map(item => [item.path, item.text]));
    const byPath = new Map(latest.rows.map(row => [row.path, row]));
    const submitted = latest.submitted === true;
    const localLabel = latest.localLabel ?? 'Figma';
    const remoteLabel = latest.remoteLabel ?? 'Foundry';

    clear(earlierEl);
    earlierEl.hidden = retained.length === 0;
    if (retained.length > 0) {
      const keepLabel = (keep: string) =>
        keep === 'source'
          ? `Use ${remoteLabel} value`
          : keep === 'figma'
            ? submitted
              ? `Keep submitted ${localLabel} value`
              : `Keep ${localLabel} value`
            : keep === 'custom'
              ? 'Enter another value'
              : keep === 'alias'
                ? 'Reference another token'
                : '';

      earlierEl.append(
        el('h3', { class: 'copy-emphasis copy-body' }, 'Earlier input'),
        el(
          'p',
          { class: 'copy-small tone-supporting' },
          'These tokens no longer conflict. Resume or discard saved draft input.',
        ),
        el(
          'ul',
          undefined,
          ...retained.map(draft => {
            const resume = latest.resumeInput?.(draft);
            const inputKind = conflictInputKind(draft);
            const content: Child[] = [];
            if (draft.text) {
              const roField = createTextField({
                label: inputKind === 'alias' ? 'Reference' : 'Earlier input',
                ariaLabel: `Earlier input for ${draft.path}`,
                value: draft.text,
                readOnly: true,
              });
              content.push(el('div', { class: 'conflict-review-input', 'data-snackbar-avoid': '' }, roField.root));
            }
            if (draft.text && !inputKind) {
              const kindSelect = createSelect({
                label: 'Input type',
                ariaLabel: `Input type for ${draft.path}`,
                value: '',
                disabled: latest.busy,
                options: [
                  { value: '', label: 'Choose input type…' },
                  { value: 'value', label: 'Value' },
                  { value: 'alias', label: 'Reference' },
                ],
                onChange: val => {
                  if (val === 'value' || val === 'alias') updateDraft(draft.path, { inputKind: val });
                },
              });
              content.push(kindSelect.root);
            }
            const actions: Child[] = [];
            if (resume) {
              actions.push(
                createButton({
                  variant: 'outlined',
                  label: 'Resume token edit',
                  disabled: latest.busy,
                  onClick: resume,
                }),
              );
            }
            actions.push(
              createButton({
                variant: 'text',
                label: 'Discard earlier input',
                disabled: latest.busy,
                onClick: () => discardDraft(draft.path),
              }),
            );
            return el(
              'li',
              undefined,
              createCard({
                variant: 'outlined',
                headline: draft.path,
                headlineTag: 'h4',
                supporting: keepLabel(draft.keep),
                content,
                actions,
              }),
            );
          }),
        ),
      );
    }

    errorEl.textContent = errorMessageText;
    errorEl.hidden = !errorMessageText;

    clear(actionsEl);
    actionsEl.append(
      createButton({
        label: 'Apply choices',
        loading: latest.applying ?? latest.busy,
        disabled: latest.busy || retained.length > 0 || latest.conflicts.some(item => !choices.get(item.path)),
        onClick: () => {
          try {
            const next: PullChoice[] = latest.conflicts.map(item => {
              const choice = choices.get(item.path);
              const row = byPath.get(item.path);
              if (!choice) throw new Error(`Choose a value for ${item.path}.`);
              const text = custom.get(item.path) ?? '';
              if (choice === 'alias' && !text.trim()) throw new Error('Enter a target token path.');
              return {
                path: item.path,
                value:
                  choice === 'source'
                    ? item.remote
                    : choice === 'figma'
                      ? item.local
                      : choice === 'alias'
                        ? { alias: text.trim() }
                        : item.source
                          ? text
                          : row
                            ? parseVariableValue(row, text)
                            : null,
              };
            });
            errorMessageText = '';
            latest.apply(next);
          } catch (cause) {
            errorMessageText = cause instanceof Error ? cause.message : String(cause);
            renderEarlierAndActions();
          }
        },
      }),
      createButton({
        variant: 'text',
        label: 'Cancel review',
        disabled: latest.busy,
        onClick: () => latest.cancel(),
      }),
    );
  }

  function renderConflictsFull() {
    const current = currentDrafts();
    const choices = new Map(
      current
        .filter(draft =>
          latest.conflicts.some(conflict => conflict.path === draft.path && sameSourceValue(draft.review, conflict)),
        )
        .map(item => [item.path, item.keep]),
    );
    const retainedChoices = new Map(current.map(item => [item.path, item.keep]));
    const custom = new Map(current.map(item => [item.path, item.text]));
    const byPath = new Map(latest.rows.map(row => [row.path, row]));
    const nativeRows = new Map(latest.native?.rows.map(row => [row.path, row]));
    const submitted = latest.submitted === true;
    const localLabel = latest.localLabel ?? 'Figma';
    const remoteLabel = latest.remoteLabel ?? 'Foundry';

    easingWidgets.clear();
    textInputs.clear();
    clear(listEl);

    for (const item of latest.conflicts) {
      const row = byPath.get(item.path);
      const keepChoice = retainedChoices.get(item.path) ?? '';
      const validChoice = choices.get(item.path) ?? '';

      const dl = el(
        'dl',
        { class: 'copy-small' },
        el('dt', undefined, 'Before'),
        el('dd', undefined, withUnit(item.before, item.beforeUnit)),
        el('dt', undefined, submitted ? `Submitted ${localLabel}` : localLabel),
        el('dd', undefined, withUnit(item.local, item.beforeUnit)),
        el('dt', undefined, remoteLabel),
        el('dd', undefined, item.remote === null ? 'Removed from source' : withUnit(item.remote, item.remoteUnit)),
      );
      if (
        submitted &&
        latest.native &&
        (!latest.native.values.has(item.path) || !sameLocalValue(latest.native.values.get(item.path), item.local))
      ) {
        dl.append(
          el('dt', undefined, `Current ${localLabel}`),
          el(
            'dd',
            undefined,
            latest.native.values.has(item.path)
              ? withUnit(latest.native.values.get(item.path), nativeRows.get(item.path)?.unit)
              : 'Value unavailable',
          ),
        );
      }

      const content: Child[] = [dl];
      if (keepChoice && !validChoice) {
        content.push(
          el(
            'p',
            { class: 'copy-small tone-supporting' },
            'Saved input kept. Choose an option after reviewing the current values.',
          ),
        );
      }

      const selectOptions = [
        { value: '', label: 'Choose a value…' },
        { value: 'source', label: `Use ${remoteLabel} value` },
        ...(row?.editable || item.source
          ? [
              {
                value: 'figma',
                label: submitted ? `Keep submitted ${localLabel} value` : `Keep ${localLabel} value`,
              },
              { value: 'custom', label: 'Enter another value' },
            ]
          : []),
        ...(row?.editable ? [{ value: 'alias', label: 'Reference another token' }] : []),
      ];

      const resolutionSelect = createSelect({
        label: 'Resolution',
        ariaLabel: `Keep value for ${item.path}`,
        value: validChoice,
        disabled: latest.busy,
        options: selectOptions,
        onChange: keep => {
          updateDraft(item.path, { keep });
          renderConflictsFull();
        },
      });
      content.push(resolutionSelect.root);

      const customText = custom.get(item.path) ?? '';
      if (keepChoice === 'custom' && item.source) {
        const ta = createTextArea({
          label: item.source.kind === 'file' ? 'Source text' : 'Definition (JSON)',
          value: customText,
          disabled: latest.busy,
          onChange: text => updateDraft(item.path, { text }),
        });
        textInputs.set(item.path, {
          kind: 'textarea',
          root: ta.root,
          setValue: v => {
            if (ta.textarea.value !== v) ta.textarea.value = v;
          },
          setDisabled: d => {
            ta.textarea.disabled = d;
          },
        });
        content.push(ta.root);
      } else if (keepChoice === 'custom' && row?.type === 'EASING') {
        const easing = createEasingField({
          value: customText,
          source: row.value,
          disabled: latest.busy,
          onChange: text => updateDraft(item.path, { text }),
        });
        easingWidgets.set(item.path, easing);
        content.push(easing.element);
      } else if ((keepChoice === 'custom' || keepChoice === 'alias') && row) {
        const label =
          keepChoice === 'alias'
            ? 'Target token path'
            : row.type === 'COLOR'
              ? 'Color (#RRGGBBAA)'
              : `Value${row.unit ? ` (${row.unit})` : ''}`;
        const tf = createTextField({
          label,
          value: customText,
          disabled: latest.busy,
          onChange: text => updateDraft(item.path, { text }),
        });
        textInputs.set(item.path, {
          kind: 'text',
          root: tf.root,
          setValue: v => {
            if (tf.input.value !== v) tf.input.value = v;
          },
          setDisabled: d => {
            tf.input.disabled = d;
          },
        });
        content.push(tf.root);
      }

      listEl.appendChild(
        el(
          'li',
          undefined,
          createCard({
            variant: 'outlined',
            headline: item.source
              ? item.source.file + (item.source.parts.length ? ` · ${item.source.parts.join('.')}` : '')
              : item.path,
            headlineTag: 'h3',
            content,
          }),
        ),
      );
    }

    renderedConflictKey = JSON.stringify(
      latest.conflicts.map(c => [c.path, c.before, c.local, c.remote, retainedChoices.get(c.path) ?? '']),
    );
  }

  function syncUi() {
    const submitted = latest.submitted === true;
    const laterEdits =
      submitted &&
      latest.native !== undefined &&
      latest.conflicts.some(
        item => latest.native?.values.has(item.path) && !sameLocalValue(latest.native.values.get(item.path), item.local),
      );
    laterEditsEl.hidden = !laterEdits;
    updatedEl.hidden = latest.updated !== true;

    const current = currentDrafts();
    const retainedChoices = new Map(current.map(item => [item.path, item.keep]));
    const custom = new Map(current.map(item => [item.path, item.text]));
    const byPath = new Map(latest.rows.map(row => [row.path, row]));

    const nextKey = JSON.stringify(
      latest.conflicts.map(c => [c.path, c.before, c.local, c.remote, retainedChoices.get(c.path) ?? '']),
    );
    if (nextKey !== renderedConflictKey) {
      renderConflictsFull();
    } else {
      for (const [path, handle] of easingWidgets) {
        const row = byPath.get(path);
        handle.update({
          value: custom.get(path) ?? '',
          source: row?.value,
          disabled: latest.busy,
          onChange: text => updateDraft(path, { text }),
        });
      }
      for (const [path, handle] of textInputs) {
        handle.setValue(custom.get(path) ?? '');
        handle.setDisabled(latest.busy);
      }
    }
    renderEarlierAndActions();
  }

  syncUi();

  return {
    element: section,
    update(props: ConflictReviewProps) {
      latest = props;
      syncUi();
    },
  };
}
