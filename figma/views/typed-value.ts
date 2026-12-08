import { createColorPicker, type ColorPickerHandle } from './color-picker.ts';
import { createCheckbox, createSelect, createTextField, type TextFieldHandle } from './fields.ts';
import { iconArrowDown, iconArrowUp, iconChevronDown, iconLink2, iconPlus, iconTrash2 } from './icons.ts';
import { clear, createButton, createIconButton, el, type Child } from './primitives.ts';
import { renderTokenValue } from './preview-value.ts';
import { openReferenceDialog } from './reference-picker.ts';
import { colorHex, colorSpace, colorSpaces } from '../../lib/color.ts';
import { convertColor, displayColor } from '../../lib/color-preview.ts';
import { referenceLabel } from '../../lib/document.ts';
import type { DocumentGraph } from '../../lib/document.ts';
import { isJsonObject } from '../../lib/json.ts';
import type { JsonObject, JsonValue } from '../../lib/json.ts';
import { serializeTokenPointer, tokenPointer } from '../../lib/token-path.ts';
import { clampGradientPosition, isColor, isDimension } from '../../lib/token-types.ts';
import { validateTokenValue } from '../../lib/validate-token.ts';
import { compositeFields, defaultValue, shadowFields } from '../../lib/value-shape.ts';

export interface EditContext {
  graph: DocumentGraph;
  source: string;
  sources?: readonly string[];
  file: string;
  busy: boolean;
  preview?: JsonValue | undefined;
}

interface FieldProps {
  edit: EditContext;
  field: readonly string[];
  type: string;
  label: string;
  value: JsonValue | undefined;
  write: (value: JsonValue | undefined) => void;
  componentLabels?: readonly string[];
  hideLegend?: boolean;
}

const previewTypes = new Set(['color', 'cubicBezier', 'transition', 'shadow', 'gradient', 'typography']);
const strokeKeywords = ['solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'outset', 'inset'];
const weights: Readonly<Record<string, number>> = {
  thin: 100,
  hairline: 100,
  'extra-light': 200,
  'ultra-light': 200,
  light: 300,
  normal: 400,
  regular: 400,
  book: 400,
  medium: 500,
  'semi-bold': 600,
  'demi-bold': 600,
  bold: 700,
  'extra-bold': 800,
  'ultra-bold': 800,
  black: 900,
  heavy: 900,
  'extra-black': 950,
  'ultra-black': 950,
};
const genericFamilies = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'math',
  'fangsong',
]);

function displayGamut(): 'rec2020' | 'p3' | 'srgb' {
  if (matchMedia('(color-gamut: rec2020)').matches) return 'rec2020';
  return matchMedia('(color-gamut: p3)').matches ? 'p3' : 'srgb';
}

function cssLength(value: JsonValue | undefined): string {
  return isDimension(value) ? `${value.value}${value.unit}` : '0';
}

function renderMotionPreview(curve: JsonValue | undefined, duration = '650ms', delay = '0ms'): Child {
  if (!Array.isArray(curve) || !curve.every(coordinate => typeof coordinate === 'number')) return undefined;
  let end = false;
  const easing = `cubic-bezier(${curve.join(', ')})`;
  const marker = el('span', {
    class: 'preview-marker-inset',
    style: `left: 0.25rem; transition-property: left; transition-duration: ${duration}; transition-delay: ${delay}; transition-timing-function: ${easing}`,
  });
  const btn = createButton({
    size: 'xsmall',
    variant: 'text',
    label: 'Play timing preview',
    className: 'justify-self-start',
    onClick: () => {
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      end = !end;
      marker.style.left = end ? 'calc(100% - 1.25rem)' : '0.25rem';
    },
  });
  return el(
    'div',
    { class: 'grid min-w-0 gap-space50', 'aria-label': 'Timing preview' },
    el('div', { class: 'preview-bar', 'aria-hidden': 'true' }, marker),
    btn,
  );
}

export function renderValuePreview(type: string, value: JsonValue | undefined): Child {
  if (validateTokenValue(type, value)) return undefined;
  const gamut = displayGamut();
  if (type === 'color') {
    const preview = displayColor(value, gamut);
    if (!preview) return undefined;
    return el(
      'div',
      { class: 'grid gap-space50', 'aria-label': 'Color preview' },
      el(
        'div',
        { class: 'overflow-hidden rounded-lg border color-preview-backdrop' },
        el('div', { class: 'preview-strip', style: `background-color: ${preview.css}` }),
      ),
      preview.fallback ? el('p', { class: 'copy-small tone-supporting' }, preview.fallback) : undefined,
    );
  }
  if (type === 'cubicBezier') return renderMotionPreview(value);
  if (type === 'transition' && isJsonObject(value)) {
    return renderMotionPreview(value['timingFunction'], cssLength(value['duration']), cssLength(value['delay']));
  }
  if (type === 'shadow') {
    const layers = Array.isArray(value) ? value : [value];
    const css = layers
      .filter(isJsonObject)
      .map(layer =>
        [
          layer['inset'] === true ? 'inset' : '',
          cssLength(layer['offsetX']),
          cssLength(layer['offsetY']),
          cssLength(layer['blur']),
          cssLength(layer['spread']),
          displayColor(layer['color'], gamut)?.css ?? 'transparent',
        ]
          .filter(Boolean)
          .join(' '),
      )
      .join(', ');
    return el(
      'div',
      { class: 'preview-box-tall rounded-lg border', 'aria-label': 'Shadow preview' },
      el('div', { class: 'preview-swatch-wide border', style: `box-shadow: ${css}` }),
    );
  }
  if (type === 'gradient' && Array.isArray(value)) {
    const stops = value
      .filter(isJsonObject)
      .map(
        stop =>
          `${displayColor(stop['color'], gamut)?.css ?? 'transparent'} ${clampGradientPosition(Number(stop['position'])) * 100}%`,
      );
    if (!stops[0]) return undefined;
    const background = `linear-gradient(90deg, ${stops.length > 1 ? stops.join(', ') : `${stops[0]}, ${stops[0]}`})`;
    return el('div', {
      class: 'preview-tile rounded-lg border',
      style: `background: ${background}`,
      'aria-label': 'Gradient preview',
    });
  }
  if (type === 'typography' && isJsonObject(value)) {
    const { fontFamily, fontWeight, fontSize, letterSpacing, lineHeight } = value;
    const family = Array.isArray(fontFamily) ? fontFamily : [fontFamily];
    const names = family.filter((name): name is string => typeof name === 'string');
    const styleParts = [
      `font-family: ${names.map(name => (genericFamilies.has(name.toLowerCase()) ? name : JSON.stringify(name))).join(', ')}`,
      `font-size: ${cssLength(fontSize)}`,
      `letter-spacing: ${cssLength(letterSpacing)}`,
      ...(typeof fontWeight === 'number'
        ? [`font-weight: ${fontWeight}`]
        : typeof fontWeight === 'string' && Object.hasOwn(weights, fontWeight)
          ? [`font-weight: ${weights[fontWeight]}`]
          : []),
      ...(typeof lineHeight === 'number' ? [`line-height: ${lineHeight}`] : []),
    ];
    return el(
      'div',
      { class: 'preview-typography-box rounded-lg border', 'aria-label': 'Typography preview' },
      el('p', { class: 'wrap-anywhere', style: styleParts.join('; ') }, 'The quick brown fox jumps over the lazy dog.'),
    );
  }
  return undefined;
}

function objectValue(value: JsonValue | undefined): JsonObject {
  return isJsonObject(value) ? value : {};
}

function withField(object: JsonObject, key: string, value: JsonValue | undefined): JsonObject {
  const next = { ...object };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return next;
}

function fieldValue(value: JsonValue | undefined, path: readonly string[]): JsonValue | undefined {
  return path.reduce<JsonValue | undefined>((node, key) => {
    if (Array.isArray(node)) return /^(0|[1-9][0-9]*)$/u.test(key) ? node[Number(key)] : undefined;
    return isJsonObject(node) && Object.hasOwn(node, key) ? node[key] : undefined;
  }, value);
}

function solutionForLink(edit: EditContext, text: string, field: readonly string[]): JsonValue | undefined {
  const stored = edit.graph.links.get(edit.source)?.get(JSON.stringify(['$value', ...field]));
  if (stored?.text === text) return stored.value;
  if (text.startsWith('{')) return edit.graph.resolved.get(text.slice(1, -1));
  try {
    const { file, parts } = tokenPointer(text, edit.file);
    const valueIndex = parts.indexOf('$value');
    const path = parts.slice(0, valueIndex < 0 ? parts.length : valueIndex).join('.');
    if (edit.graph.tokens.get(path)?.file !== file) return undefined;
    const value = edit.graph.resolved.get(path);
    return valueIndex < 0 ? value : fieldValue(value, parts.slice(valueIndex + 1));
  } catch {
    return undefined;
  }
}

function previewFields(value: JsonValue | undefined, edit: EditContext): JsonValue | undefined {
  const active = new Set<string>();
  function visit(node: JsonValue | undefined, field: readonly string[]): JsonValue | undefined {
    const reference = referenceLabel(node);
    if (reference) {
      const key = JSON.stringify(field);
      if (active.has(key)) return undefined;
      active.add(key);
      try {
        if (!reference.startsWith('{')) {
          const { file, parts } = tokenPointer(reference, edit.file);
          const boundary = parts.indexOf('$value');
          if (boundary >= 0 && file === edit.file && parts.slice(0, boundary).join('.') === edit.source) {
            const target = parts.slice(boundary + 1);
            return visit(fieldValue(value, target), target);
          }
        }
        return solutionForLink(edit, reference, field);
      } catch {
        return undefined;
      } finally {
        active.delete(key);
      }
    }
    if (Array.isArray(node)) return node.map((item, index) => visit(item, [...field, String(index)]) ?? null);
    if (isJsonObject(node)) {
      return Object.fromEntries(Object.entries(node).map(([key, item]) => [key, visit(item, [...field, key])]));
    }
    return node;
  }
  return visit(value, []);
}

function numericValue(text: string): number | string {
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/u.test(text.trim())) return text;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : text;
}

function displayField(value: JsonValue | undefined): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  return '';
}

function choices(values: readonly string[]): [string, string][] {
  return values.map(value => [value, value]);
}

function fieldHeading(label: string, action?: Child): HTMLDivElement {
  return el(
    'div',
    { class: 'token-editor-label flex min-w-0 items-center justify-between gap-space100' },
    label,
    action,
  );
}

function renderStyledSelect(options: {
  label: string;
  value: string;
  items: readonly (readonly [string, string])[];
  busy: boolean;
  action?: Child;
  change: (value: string) => void;
}): HTMLElement {
  const selectOptions = [
    ...(!options.items.some(([key]) => key === options.value)
      ? [{ value: options.value, label: options.value || 'Choose…' }]
      : []),
    ...options.items.map(([value, label]) => ({ value, label })),
  ];
  const handle = createSelect({
    label: options.label,
    className: 'w-full',
    value: options.value,
    disabled: options.busy,
    options: selectOptions,
    action: options.action,
    onChange: value => options.change(value),
  });
  return handle.root;
}

function renderTypedValue(props: FieldProps, onStructureChange: () => void): HTMLElement {
  const { edit, field, label, type, value, write } = props;
  const reference = referenceLabel(value);
  const literal = reference ? fieldValue(edit.preview, field) ?? solutionForLink(edit, reference, field) : undefined;
  const edge = reference ? edit.graph.links.get(edit.source)?.get(JSON.stringify(['$value', ...field])) : undefined;
  const alias = reference?.startsWith('{') ? reference.slice(1, -1) : undefined;
  const valueIndex = edge?.parts.indexOf('$value') ?? -1;
  const target = alias
    ? { path: alias, field: [] }
    : edge?.target
      ? { path: edge.target, field: valueIndex < 0 ? [] : edge.parts.slice(valueIndex + 1) }
      : undefined;

  const openLink = () => {
    openReferenceDialog({
      graph: edit.graph,
      source: edit.source,
      sourceField: field,
      sourcePaths: edit.sources,
      type,
      target,
      seed: '',
      flexible: false,
      close: () => undefined,
      choose: choice => {
        const destination = edit.graph.tokens.get(choice.path)?.file;
        if (destination === undefined) return false;
        write(
          choice.field.length
            ? {
                $ref: serializeTokenPointer(edit.file, destination, [
                  ...choice.path.split('.'),
                  '$value',
                  ...choice.field,
                ]),
              }
            : `{${choice.path}}`,
        );
        onStructureChange();
        return true;
      },
    });
  };

  const linkButton =
    field.length > 0
      ? createIconButton({
          size: 'xsmall',
          label: `Link ${label}`,
          title: `Link ${label}`,
          disabled: edit.busy || !edit.file,
          ariaHasPopup: 'dialog',
          icon: iconLink2(16),
          onClick: openLink,
        })
      : undefined;

  if (reference) {
    return el(
      'div',
      { class: 'grid min-w-0 gap-space75' },
      el(
        'div',
        { class: 'grid min-w-0 gap-space50 copy-small' },
        el('span', { class: 'copy-emphasis' }, label),
        renderTokenValue({ value, authored: true, wrap: true }),
        literal !== undefined ? renderTokenValue({ value: literal, swatch: true, wrap: true }) : undefined,
        el(
          'div',
          { class: 'flex flex-wrap gap-space50' },
          createButton({
            size: 'xsmall',
            variant: 'text',
            label: 'Change link',
            disabled: edit.busy || !edit.file,
            onClick: openLink,
          }),
          createButton({
            size: 'xsmall',
            variant: 'text',
            label: 'Use literal',
            disabled: edit.busy,
            onClick: () => {
              write(literal ?? defaultValue(type));
              onStructureChange();
            },
          }),
        ),
      ),
    );
  }

  return el('div', { class: 'grid min-w-0 gap-space75' }, renderLiteralField(props, linkButton, onStructureChange));
}

function renderLiteralField(
  props: FieldProps,
  action: Child | undefined,
  onStructureChange: () => void,
): HTMLElement {
  const { edit, field, type, label, value, write } = props;
  switch (type) {
    case 'number':
      return createTextField({
        label,
        value: displayField(value),
        disabled: edit.busy,
        trailing: action,
        inputMode: 'decimal',
        onChange: text => write(numericValue(text)),
      }).root;
    case 'numberOrNone':
      if (value === 'none') {
        return el('div', { class: 'flex items-center justify-between gap-space100 copy-body' }, `${label} · none`, action);
      }
      return createTextField({
        label,
        value: displayField(value),
        disabled: edit.busy,
        trailing: action,
        inputMode: 'decimal',
        onChange: text => write(numericValue(text)),
      }).root;
    case 'fontWeight':
      return createTextField({
        label,
        value: displayField(value),
        disabled: edit.busy,
        trailing: action,
        onChange: text => write(numericValue(text)),
      }).root;
    case 'fontName':
    case 'string':
    case 'hex':
      return createTextField({
        label,
        value: displayField(value),
        disabled: edit.busy,
        trailing: action,
        onChange: text => write(text),
      }).root;
    case 'boolean':
      return el(
        'div',
        { class: 'flex items-center justify-between gap-space100' },
        createCheckbox({
          label,
          checked: value === true,
          disabled: edit.busy,
          onChange: checked => write(checked),
        }),
        action,
      );
    case 'dimensionUnit':
    case 'durationUnit':
    case 'lineCap':
    case 'colorSpace': {
      const items =
        type === 'colorSpace'
          ? Object.entries(colorSpaces).map(([key, definition]) => [key, definition.name] as const)
          : choices(
              type === 'dimensionUnit'
                ? ['px', 'rem', 'dp', 'sp']
                : type === 'durationUnit'
                  ? ['ms', 's']
                  : ['butt', 'round', 'square'],
            );
      return renderStyledSelect({
        label,
        items,
        value: displayField(value),
        busy: edit.busy,
        action,
        change: next => write(next),
      });
    }
    case 'fontFamily': {
      const wrap = el('div', { class: 'grid gap-space100' });
      if (Array.isArray(value)) {
        if (action) wrap.appendChild(fieldHeading(label, action));
        wrap.appendChild(renderArrayFields(props, value, 'fontName', 'Font', 1, onStructureChange));
        if (value.length === 1 && !referenceLabel(value[0])) {
          const singleVal = value[0];
          wrap.appendChild(
            createButton({
              size: 'xsmall',
              variant: 'text',
              className: 'justify-self-start',
              label: 'Use single font',
              disabled: edit.busy,
              onClick: () => {
                write(singleVal);
                onStructureChange();
              },
            }),
          );
        }
      } else {
        wrap.append(
          createTextField({
            label,
            value: displayField(value),
            disabled: edit.busy,
            trailing: action,
            onChange: text => write(text),
          }).root,
          createButton({
            size: 'xsmall',
            variant: 'text',
            className: 'justify-self-start',
            icon: iconPlus(16),
            label: 'Add fallback font',
            disabled: edit.busy,
            onClick: () => {
              write([value ?? '', 'sans-serif']);
              onStructureChange();
            },
          }),
        );
      }
      return wrap;
    }
    case 'dimension':
    case 'duration': {
      let currentObj = objectValue(value);
      return el(
        'fieldset',
        { class: 'flex min-w-0 flex-col gap-space150', 'aria-label': label },
        label !== 'Token value' || action ? fieldHeading(label, action) : undefined,
        renderTypedValue(
          {
            ...props,
            field: [...field, 'value'],
            type: 'number',
            label: field.length ? `${label} value` : 'Token value',
            value: currentObj['value'],
            write: next => {
              currentObj = withField(currentObj, 'value', next);
              write(currentObj);
            },
          },
          onStructureChange,
        ),
        renderTypedValue(
          {
            ...props,
            field: [...field, 'unit'],
            type: type === 'dimension' ? 'dimensionUnit' : 'durationUnit',
            label: field.length ? `${label} unit` : 'Unit',
            value: currentObj['unit'],
            write: next => {
              currentObj = withField(currentObj, 'unit', next);
              write(currentObj);
            },
          },
          onStructureChange,
        ),
      );
    }
    case 'color':
      return renderColorFields(props, action, onStructureChange);
    case 'colorComponents':
    case 'cubicBezier': {
      const values = Array.isArray(value) ? value : [];
      const labels =
        type === 'cubicBezier'
          ? ['X1', 'Y1', 'X2', 'Y2']
          : props.componentLabels ?? ['Component 1', 'Component 2', 'Component 3'];
      return el(
        'div',
        { class: 'grid min-w-0 gap-space100' },
        action ? fieldHeading(label, action) : undefined,
        renderFixedFields(props, values, labels, type === 'cubicBezier' ? 'number' : 'numberOrNone', onStructureChange),
      );
    }
    case 'strokeStyle': {
      const pattern = isJsonObject(value);
      let currentObj = objectValue(value);
      const fs = el('fieldset', { class: 'grid min-w-0 gap-space150' });
      if (label !== 'Token value' || action) fs.appendChild(fieldHeading(label, action));
      fs.appendChild(
        renderStyledSelect({
          label: 'Stroke format',
          value: pattern ? 'pattern' : 'keyword',
          items: [
            ['keyword', 'Keyword'],
            ['pattern', 'Dash pattern'],
          ],
          busy: edit.busy,
          change: mode => {
            write(mode === 'pattern' ? { dashArray: defaultValue('dashArray'), lineCap: 'butt' } : 'solid');
            onStructureChange();
          },
        }),
      );
      if (pattern) {
        fs.append(
          renderTypedValue(
            {
              ...props,
              field: [...field, 'dashArray'],
              type: 'dashArray',
              label: 'Dash pattern',
              value: currentObj['dashArray'],
              write: next => {
                currentObj = withField(currentObj, 'dashArray', next);
                write(currentObj);
              },
            },
            onStructureChange,
          ),
          renderTypedValue(
            {
              ...props,
              field: [...field, 'lineCap'],
              type: 'lineCap',
              label: 'Line cap',
              value: currentObj['lineCap'],
              write: next => {
                currentObj = withField(currentObj, 'lineCap', next);
                write(currentObj);
              },
            },
            onStructureChange,
          ),
        );
      } else {
        fs.appendChild(
          renderStyledSelect({
            label: 'Stroke keyword',
            value: displayField(value),
            items: choices(strokeKeywords),
            busy: edit.busy,
            change: next => write(next),
          }),
        );
      }
      return fs;
    }
    case 'shadow': {
      const layer = Array.isArray(value);
      const wrap = el('div', { class: 'grid gap-space100' });
      if (layer) {
        if (action) wrap.appendChild(fieldHeading(label, action));
        wrap.appendChild(renderArrayFields(props, value, 'shadowLayer', 'Shadow layer', 1, onStructureChange));
        if (value.length === 1 && !referenceLabel(value[0])) {
          const single = value[0];
          wrap.appendChild(
            createButton({
              size: 'xsmall',
              variant: 'text',
              className: 'justify-self-start',
              label: 'Use single shadow',
              disabled: edit.busy,
              onClick: () => {
                write(single);
                onStructureChange();
              },
            }),
          );
        }
      } else {
        wrap.append(
          renderObjectFields({ ...props, label: 'Shadow' }, shadowFields, undefined, onStructureChange),
          createButton({
            size: 'xsmall',
            variant: 'text',
            className: 'justify-self-start',
            icon: iconPlus(16),
            label: 'Add shadow layer',
            disabled: edit.busy,
            onClick: () => {
              write([value ?? defaultValue('shadowLayer'), defaultValue('shadowLayer')]);
              onStructureChange();
            },
          }),
        );
      }
      return wrap;
    }
    case 'gradient':
    case 'dashArray':
      return el(
        'div',
        { class: 'grid min-w-0 gap-space100' },
        action ? fieldHeading(label, action) : undefined,
        renderArrayFields(
          props,
          Array.isArray(value) ? value : [],
          type === 'gradient' ? 'gradientStop' : 'dimension',
          type === 'gradient' ? 'Gradient stop' : 'Dash length',
          type === 'gradient' ? 1 : 0,
          onStructureChange,
        ),
      );
    default: {
      const members = Object.hasOwn(compositeFields, type) ? compositeFields[type] : undefined;
      return members
        ? renderObjectFields(props, members, action, onStructureChange)
        : el('div');
    }
  }
}

function renderObjectFields(
  props: FieldProps,
  members: readonly (readonly [string, string, string])[],
  action: Child | undefined,
  onStructureChange: () => void,
): HTMLFieldSetElement {
  let currentObj = objectValue(props.value);
  return el(
    'fieldset',
    { class: 'grid min-w-0 gap-space150', 'aria-label': props.label },
    (!props.hideLegend && props.label !== 'Token value') || action ? fieldHeading(props.label, action) : undefined,
    ...members.map(([key, name, type]) =>
      renderTypedValue(
        {
          ...props,
          field: [...props.field, key],
          label: name,
          type,
          hideLegend: false,
          value: currentObj[key],
          write: next => {
            currentObj = withField(currentObj, key, next);
            props.write(currentObj);
          },
        },
        onStructureChange,
      ),
    ),
  );
}

function renderColorComponent(
  props: FieldProps & { opacity?: boolean },
  onStructureChange: () => void,
): HTMLDivElement {
  const { edit, label, value, write, opacity } = props;
  const omitted = opacity ? undefined : 'none';
  let current = value;
  const included = current !== omitted;
  let previous: JsonValue | undefined;

  const row = el('div', { class: 'typed-channel-row' });
  const checkbox = createCheckbox({
    ariaLabel: opacity ? 'Include opacity' : `Include ${label.toLowerCase()} channel`,
    checked: included,
    disabled: edit.busy,
    onChange: checked => {
      if (checked) {
        const nextVal = previous ?? (opacity ? 1 : 0);
        current = nextVal;
        write(nextVal);
      } else {
        previous = current;
        current = omitted;
        write(omitted);
      }
      onStructureChange();
    },
  });
  row.appendChild(checkbox);
  if (included) {
    row.appendChild(renderTypedValue(props, onStructureChange));
  } else {
    row.appendChild(
      createTextField({
        label,
        placeholder: 'No value',
        value: opacity ? '1' : '',
        disabled: true,
      }).root,
    );
  }
  return row;
}

function renderFixedFields(
  props: FieldProps,
  values: readonly JsonValue[],
  labels: readonly string[],
  itemType: string,
  onStructureChange: () => void,
): HTMLDivElement {
  const current = values.slice();
  return el(
    'div',
    { class: 'field-row' },
    ...labels.map((label, index) => {
      const itemProps: FieldProps = {
        ...props,
        field: [...props.field, String(index)],
        label,
        type: itemType,
        value: current[index],
        write: next => {
          while (current.length < index) current.push(null);
          if (next !== undefined) current[index] = next;
          props.write(current.slice());
        },
      };
      return itemType === 'numberOrNone'
        ? renderColorComponent(itemProps, onStructureChange)
        : renderTypedValue(itemProps, onStructureChange);
    }),
  );
}

function renderArrayFields(
  props: FieldProps,
  values: JsonValue[],
  itemType: string,
  itemLabel: string,
  min: number,
  onStructureChange: () => void,
): HTMLDivElement {
  const compact = itemType === 'shadowLayer' || itemType === 'gradientStop';
  const { field, edit, write } = props;
  let currentValues = values.slice();
  let expandedIndex: number | undefined;

  const container = el('div', { class: 'grid min-w-0 gap-space150' });

  function renderItems() {
    clear(container);
    currentValues.forEach((item, index) => {
      const label = `${itemLabel} ${index + 1}`;
      const controls = el(
        'div',
        { class: 'flex' },
        createIconButton({
          size: 'xsmall',
          label: `Move ${label} up`,
          disabled: edit.busy || index === 0,
          icon: iconArrowUp(15),
          onClick: () => {
            const updated = currentValues.slice();
            const [moved] = updated.splice(index, 1);
            if (moved === undefined) return;
            updated.splice(index - 1, 0, moved);
            currentValues = updated;
            write(updated);
            onStructureChange();
          },
        }),
        createIconButton({
          size: 'xsmall',
          label: `Move ${label} down`,
          disabled: edit.busy || index === currentValues.length - 1,
          icon: iconArrowDown(15),
          onClick: () => {
            const updated = currentValues.slice();
            const [moved] = updated.splice(index, 1);
            if (moved === undefined) return;
            updated.splice(index + 1, 0, moved);
            currentValues = updated;
            write(updated);
            onStructureChange();
          },
        }),
        createIconButton({
          size: 'xsmall',
          label: `Remove ${label}`,
          disabled: edit.busy || currentValues.length <= min,
          icon: iconTrash2(15),
          onClick: () => {
            currentValues = currentValues.filter((_, itemIndex) => itemIndex !== index);
            write(currentValues);
            onStructureChange();
          },
        }),
      );

      if (!compact) {
        container.appendChild(
          el(
            'div',
            { class: 'typed-array-row' },
            renderTypedValue(
              {
                ...props,
                field: [...field, String(index)],
                label,
                type: itemType,
                value: item,
                write: next => {
                  if (next !== undefined) {
                    currentValues = currentValues.map((cur, itemIndex) => (index === itemIndex ? next : cur));
                    write(currentValues);
                  }
                },
              },
              onStructureChange,
            ),
            controls,
          ),
        );
      } else {
        const showing = index === expandedIndex;
        const bodyWrap = el('div', { hidden: !showing });
        if (showing) {
          bodyWrap.appendChild(
            renderTypedValue(
              {
                ...props,
                field: [...field, String(index)],
                label,
                type: itemType,
                value: item,
                hideLegend: true,
                write: next => {
                  if (next !== undefined) {
                    currentValues = currentValues.map((cur, itemIndex) => (index === itemIndex ? next : cur));
                    write(currentValues);
                  }
                },
              },
              onStructureChange,
            ),
          );
        }
        container.appendChild(
          el(
            'section',
            { 'aria-label': label, class: 'typed-array-card grid min-w-0 gap-space50' },
            el(
              'div',
              { class: 'flex min-w-0 items-center justify-between gap-space50' },
              createButton({
                variant: 'text',
                size: 'xsmall',
                icon: iconChevronDown(15, showing ? 'rotate-180' : undefined),
                label,
                onClick: () => {
                  expandedIndex = showing ? undefined : index;
                  renderItems();
                },
              }),
              controls,
            ),
            bodyWrap,
          ),
        );
      }
    });

    container.appendChild(
      createButton({
        size: 'xsmall',
        variant: 'text',
        className: 'justify-self-start',
        icon: iconPlus(15),
        label: `Add ${itemLabel.toLowerCase()}`,
        disabled: edit.busy,
        onClick: () => {
          currentValues = [...currentValues, defaultValue(itemType)];
          if (compact) expandedIndex = currentValues.length - 1;
          write(currentValues);
          onStructureChange();
        },
      }),
    );
  }

  renderItems();
  return container;
}

function renderColorFields(
  props: FieldProps,
  action: Child | undefined,
  onStructureChange: () => void,
): HTMLFieldSetElement {
  const { edit, field, value, write } = props;
  let currentObj = objectValue(value);
  const authoredSpace = currentObj['colorSpace'];
  const spaceReference = referenceLabel(authoredSpace);
  const actualSpace = spaceReference ? solutionForLink(edit, spaceReference, [...field, 'colorSpace']) : authoredSpace;
  const name = typeof actualSpace === 'string' ? actualSpace : undefined;
  const channels = currentObj['components'];
  const space = colorSpace(name);
  const labels = space?.components ?? ['Component 1', 'Component 2', 'Component 3'];
  const channelRanges =
    name !== 'srgb' && space
      ? space.ranges.flatMap(([min, max], index) => {
          const label = labels[index] ?? `Channel ${index + 1}`;
          if (!Number.isFinite(min)) return [];
          if (!Number.isFinite(max)) return [`${label} ≥ ${min}`];
          return [`${label} ${min}–${max}${label === 'Hue' ? '°' : max === 100 ? '%' : ''}`];
        })
      : [];
  const fallback = currentObj['hex'];
  const srgb = name === 'srgb';
  const editableHex = srgb && isColor(value);
  const swatch = srgb ? displayColor(fieldValue(edit.preview, field) ?? value) : undefined;
  const hex = editableHex ? colorHex(value) : '';

  const fs = el('fieldset', { class: 'grid min-w-0 gap-space150' });
  const warningEl = el('output', { class: 'copy-small tone-supporting', hidden: true });
  let hexField: TextFieldHandle | undefined;
  let swatchEl: HTMLSpanElement | undefined;
  let picker: ColorPickerHandle | undefined;
  const channelsHost = el('div', { class: 'grid min-w-0 gap-space150' });
  const alphaHost = el('div', { class: 'grid min-w-0 gap-space150' });

  const syncSiblingChannelInputs = (nextChannels: JsonValue[]) => {
    const inputs = [...channelsHost.querySelectorAll<HTMLInputElement>('input:not([type="checkbox"])')];
    const hasMissingInput = inputs.length !== nextChannels.length || inputs.some(input => input.disabled);
    if (hasMissingInput) {
      renderChannelsSection();
      return;
    }
    inputs.forEach((input, idx) => {
      if (document.activeElement === input) return;
      const val = nextChannels[idx];
      input.value = typeof val === 'number' || typeof val === 'string' ? String(val) : '';
    });
  };

  const syncAlphaInput = (nextAlpha: number | undefined) => {
    const checkbox = alphaHost.querySelector<HTMLInputElement>('input[type="checkbox"]');
    const input = alphaHost.querySelector<HTMLInputElement>('input:not([type="checkbox"])');
    const shouldInclude = nextAlpha !== undefined;
    if (!checkbox || !input || checkbox.checked !== shouldInclude) {
      renderAlphaSection();
      return;
    }
    if (document.activeElement !== input) {
      input.value = nextAlpha === undefined ? '1' : String(nextAlpha);
    }
  };

  const updateSwatchAndHex = (syncHex = true) => {
    if (srgb && isColor(currentObj)) {
      const nextHex = colorHex(currentObj);
      if (syncHex && hexField && hexField.input.value !== nextHex && document.activeElement !== hexField.input) {
        hexField.input.value = nextHex;
        hexField.setInvalid(false);
        hexField.input.setCustomValidity('');
      }
      const nextDisplay = displayColor(currentObj);
      if (swatchEl) swatchEl.style.backgroundColor = nextDisplay?.css ?? '';
    }
  };

  const currentAlphaEditable = () => !referenceLabel(currentObj['alpha']);

  function renderChannelsSection() {
    clear(channelsHost);
    const liveChannels = currentObj['components'];
    channelsHost.appendChild(
      renderTypedValue(
        {
          ...props,
          field: [...field, 'components'],
          label: 'Color channels',
          type: 'colorComponents',
          componentLabels: labels,
          value: liveChannels,
          write: next => {
            currentObj = withField(currentObj, 'components', next);
            write(currentObj);
            updateSwatchAndHex(true);
            picker?.setColor(currentObj, name, currentAlphaEditable());
          },
        },
        onStructureChange,
      ),
    );
    if (Array.isArray(liveChannels) && channelRanges.length > 0) {
      channelsHost.appendChild(el('div', { class: 'token-editor-support' }, channelRanges.join(' · ')));
    }
  }

  function renderAlphaSection() {
    clear(alphaHost);
    alphaHost.appendChild(
      renderColorComponent(
        {
          ...props,
          opacity: true,
          field: [...field, 'alpha'],
          label: 'Opacity',
          type: 'number',
          value: currentObj['alpha'],
          write: next => {
            currentObj = withField(currentObj, 'alpha', next);
            write(currentObj);
            updateSwatchAndHex(false);
            picker?.setColor(currentObj, name, currentAlphaEditable());
          },
        },
        onStructureChange,
      ),
    );
  }

  if (props.label !== 'Token value' || action) {
    fs.appendChild(fieldHeading(props.label, action));
  }

  fs.appendChild(
    renderTypedValue(
      {
        ...props,
        field: [...field, 'colorSpace'],
        label: 'Color space',
        type: 'colorSpace',
        value: currentObj['colorSpace'],
        write: next => {
          const link = referenceLabel(next);
          const target = link ? solutionForLink(edit, link, [...field, 'colorSpace']) : next;
          if (target === name) {
            currentObj = withField(currentObj, 'colorSpace', next);
            write(currentObj);
            onStructureChange();
            return;
          }
          if (referenceLabel(channels) || (Array.isArray(channels) && channels.some(c => referenceLabel(c)))) {
            warningEl.textContent = 'Use literal components before converting to a different color space.';
            warningEl.hidden = false;
            return;
          }
          const converted =
            typeof target === 'string'
              ? convertColor({ ...currentObj, colorSpace: actualSpace, alpha: 1 }, target)
              : undefined;
          if (!converted) {
            warningEl.textContent = 'Repair the color space and components before converting.';
            warningEl.hidden = false;
            return;
          }
          warningEl.textContent = converted.clipped ? 'Conversion clipped colors outside the new space.' : '';
          warningEl.hidden = !converted.clipped;
          currentObj = { ...withField(currentObj, 'colorSpace', next), components: converted.components };
          write(currentObj);
          onStructureChange();
        },
      },
      onStructureChange,
    ),
  );
  fs.appendChild(warningEl);

  const editableComponents =
    Boolean(space) &&
    Array.isArray(channels) &&
    channels.length === 3 &&
    !referenceLabel(channels) &&
    !channels.some(channel => referenceLabel(channel));

  if (editableComponents) {
    picker = createColorPicker({
      color: currentObj,
      colorSpace: name,
      disabled: edit.busy,
      alphaEditable: currentAlphaEditable(),
      onChange: ({ r, g, b, alpha: nextAlpha }) => {
        let nextComponents: JsonValue[] | undefined;
        if (srgb) {
          nextComponents = [r, g, b].map(channel => Math.round(channel * 1000) / 1000);
        } else if (name) {
          const converted = convertColor({ colorSpace: 'srgb', components: [r, g, b], alpha: 1 }, name);
          if (converted) {
            nextComponents = converted.components.map(channel =>
              typeof channel === 'number' ? Math.round(channel * 10000) / 10000 : channel,
            );
          }
        }
        if (nextComponents) {
          currentObj = withField(currentObj, 'components', nextComponents);
        }
        const canEditAlpha = currentAlphaEditable();
        let roundedAlpha: number | undefined;
        if (canEditAlpha) {
          roundedAlpha = nextAlpha >= 1 ? undefined : Math.round(nextAlpha * 100) / 100;
          currentObj = withField(currentObj, 'alpha', roundedAlpha);
        }
        write(currentObj);
        updateSwatchAndHex(true);
        if (nextComponents) syncSiblingChannelInputs(nextComponents);
        if (canEditAlpha) syncAlphaInput(roundedAlpha);
      },
    });
    fs.appendChild(picker.element);
  }

  if (srgb) {
    const sw = el('span', { class: 'token-swatch-fill', style: swatch?.css ? `background-color: ${swatch.css}` : '' });
    swatchEl = sw;
    const hf: TextFieldHandle = createTextField({
      label: 'sRGB hex',
      ariaLabel: field.length ? `${props.label} sRGB hex` : 'Token value',
      value: editableHex ? hex : '—',
      disabled: edit.busy || !editableHex,
      trailing: el(
        'span',
        {
          'aria-label': 'Color preview',
          class: 'token-swatch-box token-swatch-alpha grid swatch-md overflow-hidden rounded-sm border',
        },
        sw,
      ),
      onChange: text => {
        const valid = !editableHex || /^#[0-9a-f]{6}$/iu.test(text);
        hf.setInvalid(!valid);
        hf.input.setCustomValidity(valid ? '' : 'Enter six hex digits, such as #336699.');
        if (!/^#[0-9a-f]{6}$/iu.test(text)) return;
        const components = Array.from({ length: 3 }, (_, idx) =>
          Math.round((parseInt(text.slice(1 + idx * 2, 3 + idx * 2), 16) / 255) * 1000) / 1000,
        );
        currentObj = withField(currentObj, 'components', components);
        write(currentObj);
        updateSwatchAndHex(false);
        syncSiblingChannelInputs(components);
        picker?.setColor(currentObj, name, currentAlphaEditable());
      },
    });
    hexField = hf;
    fs.appendChild(hf.root);
  }

  renderChannelsSection();
  fs.appendChild(channelsHost);

  renderAlphaSection();
  fs.appendChild(alphaHost);

  if (!srgb) {
    if (fallback === undefined) {
      fs.appendChild(
        createButton({
          size: 'xsmall',
          variant: 'text',
          className: 'justify-self-start',
          label: 'Add sRGB fallback',
          disabled: edit.busy,
          onClick: () => {
            currentObj = withField(currentObj, 'hex', '#000000');
            write(currentObj);
            onStructureChange();
          },
        }),
      );
    } else {
      fs.appendChild(
        el(
          'div',
          { class: 'grid min-w-0 gap-space50' },
          renderTypedValue(
            {
              ...props,
              field: [...field, 'hex'],
              label: 'sRGB fallback',
              type: 'hex',
              value: fallback,
              write: next => {
                currentObj = withField(currentObj, 'hex', next);
                write(currentObj);
              },
            },
            onStructureChange,
          ),
          createButton({
            size: 'xsmall',
            variant: 'text',
            className: 'justify-self-start',
            label: 'Remove sRGB fallback',
            disabled: edit.busy,
            onClick: () => {
              currentObj = withField(currentObj, 'hex', undefined);
              write(currentObj);
              onStructureChange();
            },
          }),
        ),
      );
    }
  }

  return fs;
}

export interface TypedEditorPanelProps {
  type: string;
  value: JsonValue | undefined;
  edit: EditContext;
  original: boolean;
  resolved: JsonValue | undefined;
  write: (value: JsonValue | undefined) => void;
}

export interface TypedEditorPanelHandle {
  element: HTMLElement;
  update: (props: TypedEditorPanelProps) => void;
}

export function createTypedEditorPanel(initial: TypedEditorPanelProps): TypedEditorPanelHandle {
  let latest = initial;
  const root = el('div', { class: 'grid min-w-0 gap-space150' });
  const previewHost = el('div');
  const fieldsHost = el('div', { class: 'grid min-w-0 gap-space150' });
  root.append(previewHost, fieldsHost);

  function renderPreviewOnly() {
    clear(previewHost);
    const preview = latest.original ? latest.resolved : previewFields(latest.value, latest.edit);
    const space = objectValue(preview)['colorSpace'] ?? objectValue(latest.value)['colorSpace'];
    const showPreview = previewTypes.has(latest.type) && (latest.type !== 'color' || space !== 'srgb');
    if (showPreview) {
      const node = renderValuePreview(latest.type, preview);
      if (node && node instanceof Node) previewHost.appendChild(node);
    }
    previewHost.hidden = previewHost.childNodes.length === 0;
  }

  function renderFull() {
    renderPreviewOnly();
    clear(fieldsHost);
    const preview = latest.original ? latest.resolved : previewFields(latest.value, latest.edit);
    const fieldProps: FieldProps = {
      edit: { ...latest.edit, preview },
      field: [],
      type: latest.type,
      label: 'Token value',
      value: latest.value,
      write: next => {
        latest = { ...latest, value: next, original: false };
        latest.write(next);
        renderPreviewOnly();
      },
    };
    fieldsHost.appendChild(renderTypedValue(fieldProps, renderFull));
  }

  renderFull();

  return {
    element: root,
    update(props: TypedEditorPanelProps) {
      const typeChanged = props.type !== latest.type;
      const busyChanged = props.edit.busy !== latest.edit.busy;
      const valueChanged =
        JSON.stringify(props.value) !== JSON.stringify(latest.value) &&
        !fieldsHost.contains(document.activeElement);
      latest = props;
      if (typeChanged || busyChanged || valueChanged) {
        renderFull();
      } else {
        renderPreviewOnly();
      }
    },
  };
}
