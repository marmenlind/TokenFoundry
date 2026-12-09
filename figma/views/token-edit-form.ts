import { createSelect, createTextArea, createTextField } from './fields.ts';
import { iconLink2 } from './icons.ts';
import { clear, createButton, createIconButton, createSegmentedGroup, el, nextId } from './primitives.ts';
import { renderTokenValue } from './preview-value.ts';
import { openReferenceDialog, type ReferenceChoice } from './reference-picker.ts';
import { createTypedEditorPanel, type TypedEditorPanelHandle } from './typed-value.ts';
import { colorHex } from '../../lib/color.ts';
import { parentPath, referenceLabel } from '../../lib/document.ts';
import type { DocumentGraph } from '../../lib/document.ts';
import type { Draft } from '../../lib/draft.ts';
import { errorMessage, parseJson } from '../../lib/json.ts';
import type { JsonValue } from '../../lib/json.ts';
import { displayInput, inputFormat, readInput, validateInputValue } from '../../lib/token-input.ts';
import { serializeTokenPointer } from '../../lib/token-path.ts';
import { dtcgTypes, isColor } from '../../lib/token-types.ts';
import { tokenValueIssues, validateTokenValue } from '../../lib/validate-token.ts';
import { canEditType, defaultValue } from '../../lib/value-shape.ts';

export interface TokenEditFormProps {
  initialDraft: Draft;
  graph: DocumentGraph;
  onDraftChange?: (draft: Draft) => void;
  inspectorActive?: boolean;
  footer?: HTMLElement | undefined;
  valueOnly?: boolean;
  compactActions?: boolean;
  definition?: boolean;
  referenceFile?: string;
  commit: (draft: Draft) => boolean;
  cancel: () => void;
  error: string;
  busy: boolean;
  reviewBusy?: boolean;
  extraDirty?: boolean;
}

export interface TokenEditFormHandle {
  element: HTMLFormElement;
  update: (props: TokenEditFormProps) => void;
  destroy: () => void;
}

function createTypeSelect(options: {
  value: string;
  automatic?: string | undefined;
  authored?: string | undefined;
  disabled?: boolean;
  required?: boolean;
  onChange: (value: string) => void;
}) {
  const types = [
    ...new Set([...dtcgTypes, ...[options.authored, options.value].filter((t): t is string => Boolean(t))]),
  ];
  return createSelect({
    label: 'Token type',
    className: 'w-full',
    disabled: options.disabled === true,
    required: options.required === true,
    value: options.value,
    options: [
      {
        value: '',
        label: options.automatic ?? 'Choose a type',
        disabled: options.automatic === undefined,
      },
      ...types.map(option => ({
        value: option,
        label: `${option}${!dtcgTypes.some(known => known === option) ? ' (document type)' : ''}`,
      })),
    ],
    onChange: options.onChange,
  });
}

function createValueInput(options: {
  value: string;
  format: ReturnType<typeof inputFormat>;
  resolved?: ReturnType<DocumentGraph['resolved']['get']>;
  busy?: boolean;
  required?: boolean;
  trailing?: HTMLElement;
  onChange: (value: string) => void;
}): HTMLElement {
  const color =
    /^#[0-9a-f]{6}$/iu.test(options.value)
      ? options.value
      : isColor(options.resolved) && options.resolved.colorSpace === 'srgb'
        ? colorHex(options.resolved)
        : '#000000';

  if (options.format === 'json') {
    return createTextArea({
      ariaLabel: 'Token value',
      rows: 4,
      spellcheck: false,
      disabled: options.busy === true,
      required: options.required === true,
      textareaClassName: 'code-editor',
      value: options.value,
      onChange: options.onChange,
    }).root;
  }

  let picker: HTMLInputElement | undefined;
  let trailing = options.trailing;
  if (!trailing && options.format === 'hex') {
    picker = el('input', {
      type: 'color',
      'aria-label': 'Pick color',
      class: 'workspace-color-picker',
      ...(options.busy ? { disabled: true } : {}),
    });
    picker.value = color;
    trailing = picker;
  }

  const tf = createTextField({
    label: 'Token value',
    value: options.value,
    disabled: options.busy === true,
    required: options.required === true,
    spellcheck: false,
    trailing,
    onChange: val => {
      if (picker && /^#[0-9a-f]{6}$/iu.test(val)) picker.value = val;
      options.onChange(val);
    },
  });

  if (picker) {
    picker.addEventListener('input', () => {
      if (!picker) return;
      tf.input.value = picker.value;
      options.onChange(picker.value);
    });
  }

  return tf.root;
}

function createRawValueForm(options: {
  graph: DocumentGraph;
  file: string;
  id: string;
  initialType: string | undefined;
  draft: Draft;
  authored: string | undefined;
  apply: (draft: Draft) => boolean | void;
  close: () => void;
}): HTMLFormElement {
  let type = options.initialType ?? '';
  let literal: JsonValue | undefined;
  let text = '';
  let showJson = false;
  let formError = '';

  const form = el('form', { id: options.id, class: 'grid self-start gap-space200' });
  const typeHost = el('div');
  const valueSection = el('section', { class: 'token-editor-section grid min-w-0 gap-space150' });
  const valueHeader = el('header', { class: 'flex flex-wrap items-center justify-between gap-space50' });
  const valueBody = el('div', { class: 'grid min-w-0 gap-space100' });
  const errorHost = el('div');
  valueSection.append(valueHeader, valueBody);
  form.append(typeHost, valueSection, errorHost);

  function currentTyped() {
    return canEditType(type);
  }

  function currentValue(): JsonValue | undefined {
    return literal ?? (currentTyped() ? defaultValue(type) : undefined);
  }

  function renderError() {
    clear(errorHost);
    if (formError) {
      errorHost.appendChild(el('div', { class: 'alert-destructive copy-small', role: 'alert' }, formError));
    }
  }

  function renderValueArea() {
    const typed = currentTyped();
    const val = currentValue();
    clear(valueHeader);
    valueHeader.appendChild(el('h3', { class: 'token-editor-section-title' }, 'Value'));
    if (typed) {
      valueHeader.appendChild(
        createButton({
          size: 'xsmall',
          variant: showJson ? 'tonal' : 'text',
          pressed: showJson,
          label: showJson ? 'Use fields' : 'Raw JSON',
          onClick: () => {
            if (!showJson) {
              text = JSON.stringify(val, null, 2) ?? '';
              showJson = true;
              renderValueArea();
            } else {
              try {
                literal = parseJson(text);
                showJson = false;
                formError = '';
                renderError();
                renderValueArea();
              } catch (failure) {
                formError = errorMessage(failure);
                renderError();
              }
            }
          },
        }),
      );
    }

    clear(valueBody);
    if (typed && !showJson) {
      const panel = createTypedEditorPanel({
        edit: {
          graph: options.graph,
          file: options.file,
          source: options.draft.create ? '' : options.draft.path,
          busy: false,
        },
        type,
        value: val,
        resolved: undefined,
        original: false,
        write: next => {
          literal = next;
        },
      });
      valueBody.appendChild(panel.element);
    } else {
      valueBody.appendChild(
        createValueInput({
          value: text,
          format: showJson ? 'json' : inputFormat(type),
          required: true,
          onChange: next => {
            text = next;
          },
        }),
      );
    }
  }

  typeHost.appendChild(
    createTypeSelect({
      value: type,
      authored: options.authored,
      required: true,
      onChange: next => {
        type = next;
        literal = undefined;
        text = '';
        showJson = false;
        formError = '';
        renderError();
        renderValueArea();
      },
    }).root,
  );

  renderValueArea();

  form.addEventListener('submit', event => {
    event.preventDefault();
    event.stopPropagation();
    formError = '';
    renderError();
    try {
      const typed = currentTyped();
      const val = currentValue();
      const next = showJson || !typed ? readInput(text, type, options.draft.original) : val;
      if (referenceLabel(next)) throw new Error('Enter a raw value or switch back to Link token.');
      validateInputValue(type, next);
      if (options.apply({ ...options.draft, type, value: JSON.stringify(next) ?? '' }) !== false) {
        options.close();
      }
    } catch (failure) {
      formError = errorMessage(failure);
      renderError();
    }
  });

  return form;
}

export function createTokenEditForm(initial: TokenEditFormProps): TokenEditFormHandle {
  let latest = initial;
  let draft: Draft = initial.initialDraft;
  const valuesByType = new Map<string, string>();
  let rawMode = false;
  let rawEdit: { text: string; value: string } | undefined;
  let closeActiveDialog: (() => void) | undefined;

  const formId = nextId('token-form');
  const form = el('form', { id: formId, class: 'grid min-w-0 gap-space200' });

  const typeHost = el('div', { class: 'grid min-w-0 gap-space50' });
  const valueSection = el('section', { class: 'grid min-w-0 gap-space150' });
  const valueHeader = el('header');
  const valueContent = el('div', { class: 'grid min-w-0 gap-space100' });
  const resolvedHost = el('div');
  const descriptionHost = el('div');
  const errorHost = el('div');
  const inlineActionsHost = el('div');

  valueSection.append(valueHeader, valueContent, resolvedHost);
  form.append(typeHost, valueSection, descriptionHost, errorHost, inlineActionsHost);

  let typedPanel: TypedEditorPanelHandle | undefined;
  let typedPanelKey = '';
  let renderedValueStateKey = '';
  let renderedTypeKey = '';
  let renderedDescKey = '';
  let renderedActionsKey = '';
  let renderedActionsTarget: HTMLElement | undefined;

  function getContext() {
    const inspector = !draft.create && draft.mode === 'inspector';
    const token = latest.graph.tokens.get(draft.path);
    const folder = latest.graph.groups.get(draft.create ? draft.path : parentPath(draft.path));
    const inherited = folder?.definitions.get(draft.create ? draft.file : token?.file ?? '')?.type;
    const automatic = token?.referenceType ?? inherited;
    const column = draft.create ? undefined : draft.column;
    const type = inspector
      ? draft.type || automatic
      : column === 'value'
        ? token?.type
        : draft.type || inherited;
    const showType = inspector || column === 'type' || (draft.create && !draft.groupOnly);
    const showValue =
      inspector ||
      column === 'value' ||
      (draft.create && !draft.groupOnly) ||
      (column === 'type' && (draft.type || automatic) !== token?.type);
    const showDescription = inspector || draft.create || column === 'description';
    const changed =
      draft.create ||
      latest.extraDirty === true ||
      draft.value !== displayInput(token?.type ?? latest.initialDraft.type, latest.initialDraft.original) ||
      draft.type !== (token?.type ?? latest.initialDraft.type) ||
      draft.description !== latest.initialDraft.originalDescription ||
      draft.name !== latest.initialDraft.name;
    return {
      inspector,
      token,
      inherited,
      automatic,
      type,
      showType,
      showValue,
      showDescription,
      changed,
    };
  }

  function setDraft(next: Draft, options?: { skipValueRerender?: boolean }) {
    draft = next;
    latest.onDraftChange?.(next);
    renderActions();
    if (!options?.skipValueRerender) {
      renderValueSection();
    }
  }

  function openLinkModal(initialRaw = false) {
    closeActiveDialog?.();
    const { type } = getContext();
    const originalReference = referenceLabel(draft.original);
    const alias = /^\{([^{}]+)\}$/u.exec(draft.value)?.[1];
    const matching =
      originalReference && draft.value === displayInput(type, draft.original)
        ? [...(latest.graph.links.get(draft.path)?.values() ?? [])].find(
            link => link.field.length === 1 && link.text === originalReference,
          )
        : undefined;
    const valueIndex = matching?.parts.indexOf('$value') ?? -1;
    const target: ReferenceChoice | undefined = alias
      ? { path: alias, field: [] }
      : matching?.target && (valueIndex >= 0 || matching.parts.join('.') === matching.target)
        ? { path: matching.target, field: valueIndex < 0 ? [] : matching.parts.slice(valueIndex + 1) }
        : undefined;
    const flexible =
      draft.create || draft.mode === 'inspector' || draft.column === 'type'
        ? !draft.type
        : !latest.graph.tokens.get(draft.path)?.node.$type;

    const applyReference = (choice: ReferenceChoice) => {
      if (
        matching &&
        target?.path === choice.path &&
        target.field.length === choice.field.length &&
        target.field.every((part, index) => part === choice.field[index])
      ) {
        setDraft({ ...draft, value: draft.value });
        return true;
      }
      if (!choice.field.length) {
        setDraft({ ...draft, value: `{${choice.path}}` });
        return true;
      }
      const file =
        latest.referenceFile ?? (draft.create ? draft.file : latest.graph.tokens.get(draft.path)?.file);
      const destination = latest.graph.tokens.get(choice.path)?.file;
      if (!file || destination === undefined) return false;
      setDraft({
        ...draft,
        value: JSON.stringify({
          $ref: serializeTokenPointer(file, destination, [...choice.path.split('.'), '$value', ...choice.field]),
        }),
      });
      return true;
    };

    closeActiveDialog = openReferenceDialog({
      graph: latest.graph,
      source: draft.create ? '' : draft.path,
      type,
      target,
      seed: '',
      flexible,
      initialRaw,
      choose: applyReference,
      close: () => {
        closeActiveDialog = undefined;
      },
      renderRawForm: (id, closeRaw) =>
        createRawValueForm({
          id,
          draft,
          initialType: type,
          authored: latest.graph.tokens.get(draft.path)?.node.$type,
          graph: latest.graph,
          file:
            latest.referenceFile ??
            (draft.create ? draft.file : latest.graph.tokens.get(draft.path)?.file ?? ''),
          apply: next => {
            setDraft(next);
            return true;
          },
          close: closeRaw,
        }),
    });
  }

  function renderTypeSection() {
    const { showType, automatic, token, type } = getContext();
    const key = `${showType}:${draft.type ?? ''}:${automatic ?? ''}:${token?.node.$type ?? ''}:${latest.busy}:${latest.valueOnly === true}`;
    if (key === renderedTypeKey) return;
    renderedTypeKey = key;
    clear(typeHost);
    if (!showType || latest.valueOnly) {
      typeHost.hidden = true;
      return;
    }
    typeHost.appendChild(
      createTypeSelect({
        value: draft.type ?? '',
        automatic: automatic ? (automatic[0] ?? '').toUpperCase() + automatic.slice(1) : 'Automatic',
        authored: token?.node.$type,
        disabled: latest.busy,
        onChange: nextType => {
          const resolvedType = nextType || automatic;
          const previousDraft = valuesByType.get(resolvedType ?? '');
          let value = previousDraft ?? draft.value;
          if (previousDraft === undefined && canEditType(resolvedType) && resolvedType !== type) {
            try {
              const previous =
                !draft.create && draft.value === displayInput(token?.type, draft.original)
                  ? draft.original
                  : readInput(draft.value, type, draft.original);
              if (validateTokenValue(resolvedType, previous, true)) {
                value = JSON.stringify(defaultValue(resolvedType));
              }
            } catch {
              value = JSON.stringify(defaultValue(resolvedType));
            }
          }
          valuesByType.set(type ?? '', draft.value);
          renderedValueStateKey = '';
          setDraft({ ...draft, type: nextType, value });
        },
      }).root,
    );
    if (!draft.type && automatic) {
      typeHost.appendChild(
        el('div', { class: 'token-editor-support' }, token?.referenceType ? 'From linked token' : 'From group'),
      );
    }
    typeHost.hidden = typeHost.childNodes.length === 0;
  }

  function renderValueSection() {
    const { inspector, showValue, type } = getContext();
    valueSection.hidden = !showValue;
    if (!showValue) return;
    valueSection.className = `grid min-w-0 gap-space150${inspector ? ' token-editor-section' : ''}`;

    const entry = latest.graph.tokens.get(draft.path);
    const originalType = entry?.type;
    const originalValue =
      draft.create || type !== originalType || referenceLabel(draft.original) ? undefined : draft.original;
    const format = inputFormat(type, originalValue);
    const resolved = latest.graph.resolved.get(draft.path);
    const valueIsOriginal = !draft.create && draft.value === displayInput(originalType, draft.original);
    const edit = {
      graph: latest.graph,
      source: draft.create ? '' : draft.path,
      file: latest.referenceFile ?? (draft.create ? draft.file : entry?.file ?? ''),
      busy: latest.busy,
    };

    let parsedValue: JsonValue | undefined;
    let parseError = '';
    try {
      parsedValue = valueIsOriginal
        ? draft.original
        : draft.value.trim()
          ? readInput(draft.value, type, draft.original)
          : undefined;
    } catch (failure) {
      parseError = errorMessage(failure);
    }
    const knownType = canEditType(type);
    const authored = parsedValue ?? (knownType && !draft.value ? defaultValue(type) : undefined);
    const codeText = parsedValue === undefined ? draft.value : JSON.stringify(parsedValue, null, 2);
    const json = rawEdit?.value === draft.value ? rawEdit.text : codeText ?? '';
    let jsonIssue = '';
    let jsonValue: JsonValue | undefined;
    if (rawMode) {
      try {
        jsonValue = parseJson(json);
      } catch (failure) {
        jsonIssue = errorMessage(failure);
      }
    }
    const issues = rawMode && !jsonIssue ? [...tokenValueIssues(type, jsonValue, true)] : [];
    const linked = Boolean(referenceLabel(parsedValue));
    const inlineLink = inspector && linked && !rawMode && format !== 'json';
    const typed = knownType && !referenceLabel(draft.original) && !referenceLabel(parsedValue) && !parseError;

    const stateKey = `${rawMode}:${typed}:${inlineLink}:${format}:${type ?? ''}:${latest.busy}:${latest.compactActions === true}:${linked}`;

    if (stateKey !== renderedValueStateKey) {
      renderedValueStateKey = stateKey;

      clear(valueHeader);
      valueHeader.className = latest.compactActions ? 'token-value-heading' : 'grid min-w-0 gap-space50';
      valueHeader.appendChild(el('h3', { class: 'token-editor-section-title' }, 'Value'));
      if (latest.compactActions) {
        valueHeader.appendChild(
          el(
            'div',
            { class: 'token-value-actions' },
            !inlineLink
              ? createIconButton({
                  size: 'xsmall',
                  label: 'Link token',
                  title: 'Link token',
                  ariaHasPopup: 'dialog',
                  disabled: latest.busy,
                  icon: iconLink2(16),
                  onClick: () => openLinkModal(false),
                })
              : undefined,
            createSegmentedGroup({
              label: 'Value editor mode',
              size: 'xsmall',
              width: 'hug',
              disabled: latest.busy,
              value: rawMode ? 'json' : 'fields',
              options: [
                { value: 'fields', label: 'Fields' },
                { value: 'json', label: 'JSON' },
              ],
              onChange: mode => {
                rawMode = mode === 'json';
                if (!rawMode) rawEdit = undefined;
                renderedValueStateKey = '';
                renderValueSection();
              },
            }),
          ),
        );
      }

      clear(valueContent);
      typedPanel = undefined;
      typedPanelKey = '';

      if (rawMode) {
        const diagnosticsList = el('ul', {
          class: 'grid gap-space50 copy-small tone-error',
          'aria-label': 'Value diagnostics',
        });
        const issueEl = el('p', { class: 'copy-small tone-error', role: 'alert' });
        const updateJsonDiagnostics = (text: string) => {
          let err = '';
          let parsed: JsonValue | undefined;
          try {
            parsed = parseJson(text);
          } catch (failure) {
            err = errorMessage(failure);
          }
          const probs = !err ? [...tokenValueIssues(type, parsed, true)] : [];
          ta.textarea.setCustomValidity(err);
          if (err || probs.length) {
            ta.root.setAttribute('data-invalid', '');
            ta.textarea.setAttribute('aria-invalid', 'true');
          } else {
            ta.root.removeAttribute('data-invalid');
            ta.textarea.removeAttribute('aria-invalid');
          }
          issueEl.textContent = err;
          issueEl.hidden = !err;
          clear(diagnosticsList);
          diagnosticsList.hidden = probs.length === 0;
          for (const problem of probs) diagnosticsList.appendChild(el('li', undefined, problem));
        };

        const ta = createTextArea({
          ariaLabel: 'Token value JSON',
          rows: 7,
          spellcheck: false,
          textareaClassName: 'code-editor',
          disabled: latest.busy,
          value: json,
          invalid: Boolean(jsonIssue || issues.length),
          onChange: text => {
            rawEdit = { text, value: text };
            updateJsonDiagnostics(text);
            setDraft({ ...draft, value: text }, { skipValueRerender: true });
          },
        });
        updateJsonDiagnostics(json);
        valueContent.append(ta.root, issueEl, diagnosticsList);
      } else if (typed && type) {
        typedPanelKey = `${type}:${JSON.stringify(draft.original)}`;
        typedPanel = createTypedEditorPanel({
          type,
          value: authored,
          edit,
          original: valueIsOriginal,
          resolved,
          write: next => {
            setDraft(
              { ...draft, value: next === undefined ? '' : JSON.stringify(next) },
              { skipValueRerender: true },
            );
          },
        });
        valueContent.appendChild(typedPanel.element);
      } else {
        valueContent.appendChild(
          createValueInput({
            value: draft.value,
            format,
            busy: latest.busy,
            resolved,
            ...(inlineLink
              ? {
                  trailing: createIconButton({
                    size: 'xsmall',
                    label: 'Link token',
                    ariaHasPopup: 'dialog',
                    disabled: latest.busy,
                    icon: iconLink2(16),
                    onClick: () => openLinkModal(false),
                  }),
                }
              : {}),
            onChange: next => {
              setDraft({ ...draft, value: next }, { skipValueRerender: true });
              if (draft.create && format !== 'json' && next.startsWith('{')) {
                openLinkModal(false);
              }
            },
          }),
        );
      }
    } else if (!rawMode && typed && type && typedPanel) {
      const nextKey = `${type}:${JSON.stringify(draft.original)}`;
      if (nextKey !== typedPanelKey) {
        typedPanelKey = nextKey;
      }
      typedPanel.update({
        type,
        value: authored,
        edit,
        original: valueIsOriginal,
        resolved,
        write: next => {
          setDraft(
            { ...draft, value: next === undefined ? '' : JSON.stringify(next) },
            { skipValueRerender: true },
          );
        },
      });
    }

    clear(resolvedHost);
    const refText = referenceLabel(parsedValue);
    const refTarget = refText?.startsWith('{') && refText.endsWith('}') ? refText.slice(1, -1) : undefined;
    const liveResolved = (refTarget ? latest.graph.resolved.get(refTarget) : undefined) ?? (valueIsOriginal ? resolved : undefined);
    if (inspector && linked && liveResolved !== undefined) {
      resolvedHost.appendChild(
        el(
          'div',
          { class: 'token-editor-support flex min-w-0 items-center gap-space100' },
          el('span', undefined, 'Resolved'),
          renderTokenValue({ value: liveResolved, swatch: true, wrap: true }),
        ),
      );
    }
    resolvedHost.hidden = resolvedHost.childNodes.length === 0;
  }

  function renderDescription() {
    const { showDescription, inspector } = getContext();
    const key = `${showDescription}:${inspector}:${latest.valueOnly === true}:${latest.busy}:${draft.description}`;
    if (key === renderedDescKey) {
      descriptionHost.hidden = descriptionHost.childNodes.length === 0;
      return;
    }
    if (descriptionHost.contains(document.activeElement)) return;
    renderedDescKey = key;
    clear(descriptionHost);
    if (!showDescription || latest.valueOnly) {
      descriptionHost.hidden = true;
      return;
    }
    descriptionHost.appendChild(
      createTextField({
        label: inspector ? 'Token description' : 'Description',
        disabled: latest.busy,
        value: draft.description,
        onChange: value => {
          setDraft({ ...draft, description: value }, { skipValueRerender: true });
        },
      }).root,
    );
    descriptionHost.hidden = descriptionHost.childNodes.length === 0;
  }

  function renderError() {
    clear(errorHost);
    if (latest.error) {
      errorHost.appendChild(el('div', { class: 'alert-destructive copy-small', role: 'alert' }, latest.error));
    }
    errorHost.hidden = errorHost.childNodes.length === 0;
  }

  function renderActions() {
    const { inspector, changed } = getContext();
    const target = latest.footer ?? inlineActionsHost;
    const label = latest.compactActions
      ? 'Review'
      : draft.create || latest.valueOnly || latest.definition
        ? 'Review changes'
        : 'Apply to project';
    const submitDisabled = latest.busy || latest.reviewBusy === true || !changed;
    const cancelDisabled = latest.busy || latest.reviewBusy === true;
    const nextActionsKey = `${changed}:${cancelDisabled}:${submitDisabled}:${inspector}:${latest.compactActions === true}:${label}`;
    if (nextActionsKey === renderedActionsKey && renderedActionsTarget === target) {
      inlineActionsHost.hidden = inlineActionsHost.childNodes.length === 0;
      return;
    }
    renderedActionsKey = nextActionsKey;
    renderedActionsTarget = target;

    clear(inlineActionsHost);
    if (latest.footer) clear(latest.footer);

    const actions = el('div', { class: 'flex justify-end gap-space100' });
    if (!latest.compactActions || changed) {
      actions.appendChild(
        createButton({
          variant: 'text',
          label: inspector ? 'Reset' : 'Cancel',
          disabled: cancelDisabled,
          onClick: () => latest.cancel(),
        }),
      );
    }
    actions.appendChild(
      createButton({
        type: 'submit',
        form: formId,
        label,
        disabled: submitDisabled,
      }),
    );
    target.appendChild(actions);
    inlineActionsHost.hidden = inlineActionsHost.childNodes.length === 0;
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    latest.commit(draft);
  });

  function renderAll() {
    renderTypeSection();
    renderValueSection();
    renderDescription();
    renderError();
    renderActions();
  }

  renderAll();

  return {
    element: form,
    update(props: TokenEditFormProps) {
      const resetDraft =
        props.initialDraft !== latest.initialDraft &&
        (props.initialDraft.path !== draft.path ||
          JSON.stringify(props.initialDraft.original) !== JSON.stringify(draft.original) ||
          props.initialDraft.value !== draft.value && !form.contains(document.activeElement));
      latest = props;
      if (resetDraft) {
        draft = props.initialDraft;
        renderedValueStateKey = '';
        renderedTypeKey = '';
        renderedDescKey = '';
        renderedActionsKey = '';
      }
      renderAll();
    },
    destroy() {
      closeActiveDialog?.();
    },
  };
}
