import { iconChevronDown, svgEl } from './icons.ts';
import { el, nextId, type Child } from './primitives.ts';

export interface TextFieldOptions {
  label?: string;
  ariaLabel?: string;
  value?: string;
  type?: 'text' | 'search' | 'url';
  inputMode?: string;
  placeholder?: string;
  disabled?: boolean;
  readOnly?: boolean;
  required?: boolean;
  invalid?: boolean;
  spellcheck?: boolean;
  supporting?: string;
  leading?: Child;
  trailing?: Child;
  className?: string;
  inputClassName?: string;
  onChange?: (value: string, event: Event) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
}

export interface TextFieldHandle {
  root: HTMLDivElement;
  input: HTMLInputElement;
  setSupporting: (text?: string) => void;
  setInvalid: (invalid: boolean) => void;
}

export function createTextField(options: TextFieldOptions): TextFieldHandle {
  const inputId = nextId('field');
  const supportId = nextId('support');
  const placeholder = options.placeholder ?? (options.label ? ' ' : undefined);
  const input = el('input', {
    id: inputId,
    ...(options.inputClassName ? { class: options.inputClassName } : {}),
    type: options.type ?? 'text',
    ...(options.ariaLabel ? { 'aria-label': options.ariaLabel } : {}),
    ...(options.inputMode ? { inputmode: options.inputMode } : {}),
    ...(placeholder !== undefined ? { placeholder } : {}),
    ...(options.disabled ? { disabled: true } : {}),
    ...(options.readOnly ? { readonly: true } : {}),
    ...(options.required ? { required: true } : {}),
    ...(options.invalid ? { 'aria-invalid': 'true' } : {}),
    ...(options.spellcheck === false ? { spellcheck: 'false' } : {}),
    ...(options.supporting ? { 'aria-describedby': supportId } : {}),
  });
  input.value = options.value ?? '';
  if (options.onChange) {
    const handler = options.onChange;
    input.addEventListener('input', event => handler(input.value, event));
  }
  if (options.onKeyDown) {
    input.addEventListener('keydown', options.onKeyDown);
  }

  const supportEl = el('small', { id: supportId, 'data-slot': 'supporting-text' });
  if (options.supporting) {
    supportEl.textContent = options.supporting;
  }

  const root = el(
    'div',
    {
      class: options.className ? `md-outlined-text-field ${options.className}` : 'md-outlined-text-field',
      ...(options.disabled ? { 'data-disabled': '' } : {}),
      'data-invalid': String(Boolean(options.invalid)),
    },
    el('fieldset', { class: 'md-field-outline', 'aria-hidden': 'true' }, el('legend', undefined, options.label ?? '')),
    el(
      'fieldset',
      { class: 'md-field-outline md-field-focus-outline', 'aria-hidden': 'true' },
      el('legend', undefined, options.label ?? ''),
    ),
    options.label ? el('label', { for: inputId, 'data-slot': 'label' }, options.label) : undefined,
    options.leading ? el('span', { 'data-slot': 'leading-icon', 'aria-hidden': 'true' }, options.leading) : undefined,
    input,
    options.trailing ? el('span', { 'data-slot': 'trailing-icon' }, options.trailing) : undefined,
    options.supporting ? supportEl : undefined,
  );

  return {
    root,
    input,
    setSupporting(text?: string) {
      if (text) {
        supportEl.textContent = text;
        if (!supportEl.parentNode) root.appendChild(supportEl);
        input.setAttribute('aria-describedby', supportId);
      } else {
        supportEl.textContent = '';
        supportEl.remove();
        input.removeAttribute('aria-describedby');
      }
    },
    setInvalid(invalid: boolean) {
      root.setAttribute('data-invalid', String(invalid));
      if (invalid) {
        input.setAttribute('aria-invalid', 'true');
      } else {
        input.removeAttribute('aria-invalid');
      }
    },
  };
}

export interface TextAreaOptions {
  label?: string;
  ariaLabel?: string;
  value?: string;
  rows?: number;
  disabled?: boolean;
  readOnly?: boolean;
  required?: boolean;
  invalid?: boolean;
  spellcheck?: boolean;
  className?: string;
  textareaClassName?: string;
  onChange?: (value: string, event: Event) => void;
}

export interface TextAreaHandle {
  root: HTMLDivElement;
  textarea: HTMLTextAreaElement;
}

export function createTextArea(options: TextAreaOptions): TextAreaHandle {
  const inputId = nextId('textarea');
  const rows = options.rows ?? 4;
  const textarea = el('textarea', {
    id: inputId,
    ...(options.textareaClassName ? { class: options.textareaClassName } : {}),
    rows,
    ...(options.label ? { placeholder: ' ' } : {}),
    style: `--_field-rows: ${rows}`,
    ...(options.ariaLabel ? { 'aria-label': options.ariaLabel } : {}),
    ...(options.disabled ? { disabled: true } : {}),
    ...(options.readOnly ? { readonly: true } : {}),
    ...(options.required ? { required: true } : {}),
    ...(options.invalid ? { 'aria-invalid': 'true' } : {}),
    ...(options.spellcheck === false ? { spellcheck: 'false' } : {}),
  });
  textarea.value = options.value ?? '';
  if (options.onChange) {
    const handler = options.onChange;
    textarea.addEventListener('input', event => handler(textarea.value, event));
  }

  const root = el(
    'div',
    {
      class: options.className
        ? `md-outlined-text-field md-outlined-textarea ${options.className}`
        : 'md-outlined-text-field md-outlined-textarea',
      ...(options.disabled ? { 'data-disabled': '' } : {}),
      'data-invalid': String(Boolean(options.invalid)),
    },
    el('fieldset', { class: 'md-field-outline', 'aria-hidden': 'true' }, el('legend', undefined, options.label ?? '')),
    el(
      'fieldset',
      { class: 'md-field-outline md-field-focus-outline', 'aria-hidden': 'true' },
      el('legend', undefined, options.label ?? ''),
    ),
    options.label ? el('label', { for: inputId, 'data-slot': 'label' }, options.label) : undefined,
    textarea,
  );

  return { root, textarea };
}

export interface SelectOptionItem {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectOptions {
  label?: string;
  ariaLabel?: string;
  value?: string;
  options: readonly SelectOptionItem[];
  disabled?: boolean;
  required?: boolean;
  className?: string;
  action?: Child;
  onChange?: (value: string, event: Event) => void;
}

export interface SelectHandle {
  root: HTMLDivElement;
  select: HTMLSelectElement;
}

export function createSelect(options: SelectOptions): SelectHandle {
  const selectId = nextId('select');
  const select = el(
    'select',
    {
      id: selectId,
      ...(options.ariaLabel ? { 'aria-label': options.ariaLabel } : {}),
      ...(options.disabled ? { disabled: true } : {}),
      ...(options.required ? { required: true } : {}),
    },
    ...options.options.map(item =>
      el('option', { value: item.value, ...(item.disabled ? { disabled: true } : {}) }, item.label),
    ),
  );
  select.value = options.value ?? '';
  if (options.onChange) {
    const handler = options.onChange;
    select.addEventListener('change', event => handler(select.value, event));
  }

  const selectBox = el(
    'div',
    { class: 'md-outlined-select', ...(options.disabled ? { 'data-disabled': '' } : {}) },
    select,
    el('span', { 'data-slot': 'trailing-icon', 'aria-hidden': 'true' }, iconChevronDown(16)),
  );

  const root = el(
    'div',
    {
      class: options.className ? `md-select-field ${options.className}` : 'md-select-field',
      ...(options.disabled ? { 'data-disabled': '' } : {}),
    },
    options.label ? el('label', { class: 'md-select-field-label copy-small', for: selectId }, options.label) : undefined,
    options.action ? el('div', { class: 'typed-select-row' }, selectBox, options.action) : selectBox,
  );

  return { root, select };
}

export function createCheckbox(options: {
  label?: string;
  ariaLabel?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}): HTMLElement {
  const id = nextId('check');
  const input = el('input', {
    id,
    type: 'checkbox',
    ...(options.ariaLabel ? { 'aria-label': options.ariaLabel } : {}),
    ...(options.disabled ? { disabled: true } : {}),
  });
  input.checked = options.checked;
  input.addEventListener('change', () => options.onChange(input.checked));

  const checkbox = el(
    'label',
    { class: 'md-checkbox', for: id },
    input,
    el(
      'span',
      { class: 'md-checkbox-box', 'aria-hidden': 'true' },
      svgEl(
        'svg',
        { class: 'md-checkbox-check', viewBox: '0 0 18 18', fill: 'none' },
        svgEl('path', { d: 'm4 9 3 3 7-7', stroke: 'currentColor', 'stroke-width': 2 }),
      ),
      svgEl(
        'svg',
        { class: 'md-checkbox-dash', viewBox: '0 0 18 18', fill: 'none' },
        svgEl('path', { d: 'M4 9h10', stroke: 'currentColor', 'stroke-width': 2 }),
      ),
    ),
  );

  if (!options.label) return checkbox;
  return el(
    'div',
    { class: 'md-checkbox-row copy-body' },
    checkbox,
    el('label', { for: id }, options.label),
  );
}
