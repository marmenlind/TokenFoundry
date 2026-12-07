let uniqueCounter = 0;

export function nextId(prefix = 'tf'): string {
  uniqueCounter += 1;
  return `${prefix}-${uniqueCounter}`;
}

export type Child = Node | string | number | boolean | null | undefined;

export function clear(node: Element): void {
  node.replaceChildren();
}

export function append(parent: Node, ...children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || typeof child === 'boolean') continue;
    if (typeof child === 'string' || typeof child === 'number') {
      parent.appendChild(document.createTextNode(String(child)));
    } else {
      parent.appendChild(child);
    }
  }
}

export function setAttrs(
  element: Element,
  attrs?: Readonly<Record<string, string | number | boolean | undefined>>,
): void {
  if (!attrs) return;
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === false) {
      element.removeAttribute(key);
    } else if (value === true) {
      element.setAttribute(key, '');
    } else {
      element.setAttribute(key, String(value));
    }
  }
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Readonly<Record<string, string | number | boolean | undefined>>,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  setAttrs(element, attrs);
  append(element, ...children);
  return element;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs?: Readonly<Record<string, string | number | undefined>>,
  ...children: SVGElement[]
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value !== undefined) element.setAttribute(key, String(value));
    }
  }
  for (const child of children) element.appendChild(child);
  return element;
}

function strokeIcon(paths: readonly string[], size = 20, className?: string): SVGSVGElement {
  return svgEl(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
      ...(className ? { class: className } : {}),
    },
    ...paths.map(d => svgEl('path', { d })),
  );
}

export function figmaIcon(filled = false): SVGSVGElement {
  return svgEl(
    'svg',
    {
      class: 'foundry-figma-icon',
      'aria-hidden': 'true',
      width: 24,
      height: 24,
      viewBox: '0 0 24 24',
      fill: 'currentColor',
      ...(filled ? { 'data-filled': '' } : {}),
    },
    svgEl('path', {
      'data-symbol-variant': 'outlined',
      d: 'M15.852 8.981h-4.588V0h4.588c2.476 0 4.49 2.014 4.49 4.49s-2.014 4.491-4.49 4.491zM12.735 7.51h3.117c1.665 0 3.019-1.355 3.019-3.019s-1.355-3.019-3.019-3.019h-3.117V7.51zm0 1.471H8.148c-2.476 0-4.49-2.014-4.49-4.49S5.672 0 8.148 0h4.588v8.981zm-4.587-7.51c-1.665 0-3.019 1.355-3.019 3.019s1.354 3.02 3.019 3.02h3.117V1.471H8.148zm4.587 15.019H8.148c-2.476 0-4.49-2.014-4.49-4.49s2.014-4.49 4.49-4.49h4.588v8.98zM8.148 8.981c-1.665 0-3.019 1.355-3.019 3.019s1.355 3.019 3.019 3.019h3.117V8.981H8.148zM8.172 24c-2.489 0-4.515-2.014-4.515-4.49s2.014-4.49 4.49-4.49h4.588v4.441c0 2.503-2.047 4.539-4.563 4.539zm-.024-7.51a3.023 3.023 0 0 0-3.019 3.019c0 1.665 1.365 3.019 3.044 3.019 1.705 0 3.093-1.376 3.093-3.068v-2.97H8.148zm7.704 0h-.098c-2.476 0-4.49-2.014-4.49-4.49s2.014-4.49 4.49-4.49h.098c2.476 0 4.49 2.014 4.49 4.49s-2.014 4.49-4.49 4.49zm-.097-7.509c-1.665 0-3.019 1.355-3.019 3.019s1.355 3.019 3.019 3.019h.098c1.665 0 3.019-1.355 3.019-3.019s-1.355-3.019-3.019-3.019h-.098z',
    }),
    svgEl('path', {
      'data-symbol-variant': 'filled',
      transform: 'translate(4 0) scale(0.0625)',
      d: 'M64,384 C99.328,384 128,355.328 128,320 L128,256 L64,256 C28.672,256 0,284.672 0,320 C0,355.328 28.672,384 64,384 Z M0,192 C0,156.672 28.672,128 64,128 L128,128 L128,256 L64,256 C28.672,256 0,227.328 0,192 Z M0,64 C0,28.672 28.672,0 64,0 L128,0 L128,128 L64,128 C28.672,128 0,99.328 0,64 Z M128,0 L192,0 C227.328,0 256,28.672 256,64 C256,99.328 227.328,128 192,128 L128,128 L128,0 Z M256,192 C256,227.328 227.328,256 192,256 C156.672,256 128,227.328 128,192 C128,156.672 156.672,128 192,128 C227.328,128 256,156.672 256,192 Z',
    }),
  );
}

export const iconArrowLeft = (size = 18) => strokeIcon(['M19 12H5', 'M12 19l-7-7 7-7'], size);
export const iconArrowRight = (size = 18) => strokeIcon(['M5 12h14', 'M12 5l7 7-7 7'], size);
export const iconArrowUp = (size = 16) => strokeIcon(['M12 19V5', 'M5 12l7-7 7 7'], size);
export const iconArrowDown = (size = 16) => strokeIcon(['M12 5v14', 'M19 12l-7 7-7-7'], size);
export const iconArrowRightLeft = (size = 18) =>
  strokeIcon(['M16 3l4 4-4 4', 'M20 7H4', 'M8 21l-4-4 4-4', 'M4 17h16'], size);
export const iconCheck = (size = 18) => strokeIcon(['M20 6L9 17l-5-5'], size);
export const iconChevronDown = (size = 18, className?: string) => strokeIcon(['M6 9l6 6 6-6'], size, className);
export const iconChevronLeft = (size = 18) => strokeIcon(['M15 18l-6-6 6-6'], size);
export const iconChevronRight = (size = 18) => strokeIcon(['M9 18l6-6-6-6'], size);
export const iconCopy = (size = 18) =>
  svgEl(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    },
    svgEl('rect', { x: 9, y: 9, width: 13, height: 13, rx: 2, ry: 2 }),
    svgEl('path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' }),
  );
export const iconDesktopCloud = (size = 18) =>
  svgEl(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    },
    svgEl('path', { d: 'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z' }),
  );
export const iconDownload = (size = 18) =>
  strokeIcon(['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'M7 10l5 5 5-5', 'M12 15V3'], size);
export const iconFileCode = (size = 18) =>
  strokeIcon(['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'M14 2v6h6', 'M10 13l-2 2 2 2', 'M14 17l2-2-2-2'], size);
export const iconFileInput = (size = 18) =>
  strokeIcon(['M4 22h14a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v4', 'M14 2v4a2 2 0 0 0 2 2h4', 'M2 15h10', 'M9 18l3-3-3-3'], size);
export const iconFileText = (size = 18) =>
  strokeIcon(['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'M14 2v6h6', 'M16 13H8', 'M16 17H8', 'M10 9H8'], size);
export const iconFolder = (size = 18) =>
  strokeIcon(['M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z'], size);
export const iconFolderOpen = (size = 18) =>
  strokeIcon(['M6 14l1.45-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.55 6a2 2 0 0 1-1.94 1.5H4a2 2 0 0 1-2-2V5c0-1.1.9-2 2-2h3.93a2 2 0 0 1 1.66.9l.82 1.2a2 2 0 0 0 1.66.9H18a2 2 0 0 1 2 2v2'], size);
export const iconGitCompareArrows = (size = 18) =>
  svgEl(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    },
    svgEl('circle', { cx: 5, cy: 6, r: 3 }),
    svgEl('path', { d: 'M12 6h5a2 2 0 0 1 2 2v7' }),
    svgEl('path', { d: 'M15 9l-3-3 3-3' }),
    svgEl('circle', { cx: 19, cy: 18, r: 3 }),
    svgEl('path', { d: 'M12 18H7a2 2 0 0 1-2-2V9' }),
    svgEl('path', { d: 'M9 15l3 3-3 3' }),
  );
export const iconLink2 = (size = 16, className?: string) =>
  strokeIcon(['M9 17H7A5 5 0 0 1 7 7h2', 'M15 7h2a5 5 0 1 1 0 10h-2', 'M8 12h8'], size, className);
export const iconMoreHorizontal = (size = 18) =>
  svgEl(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'currentColor',
      'aria-hidden': 'true',
    },
    svgEl('circle', { cx: 5, cy: 12, r: 1.8 }),
    svgEl('circle', { cx: 12, cy: 12, r: 1.8 }),
    svgEl('circle', { cx: 19, cy: 12, r: 1.8 }),
  );
export const iconPencil = (size = 18) =>
  strokeIcon(['M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z', 'M15 5l4 4'], size);
export const iconPlus = (size = 18) => strokeIcon(['M12 5v14', 'M5 12h14'], size);
export const iconRefreshCw = (size = 18) =>
  strokeIcon(['M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8', 'M21 3v5h-5', 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16', 'M3 21v-5h5'], size);
export const iconSearch = (size = 18) =>
  svgEl(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    },
    svgEl('circle', { cx: 11, cy: 11, r: 8 }),
    svgEl('path', { d: 'M21 21l-4.3-4.3' }),
  );
export const iconTokens = (size = 18) =>
  svgEl(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    },
    svgEl('circle', { cx: 12, cy: 12, r: 9 }),
    svgEl('circle', { cx: 12, cy: 12, r: 3.5 }),
    svgEl('path', { d: 'M12 3v5.5M12 15.5V21M3 12h5.5M15.5 12H21' }),
  );
export const iconTrash2 = (size = 18) =>
  strokeIcon(['M3 6h18', 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6', 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'], size);
export const iconUndo2 = (size = 18) =>
  strokeIcon(['M9 14L4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11'], size);
export const iconX = (size = 18) => strokeIcon(['M18 6L6 18', 'M6 6l12 12'], size);

export function createLoading(label = 'Loading', scale = 1): HTMLSpanElement {
  return el('span', {
    class: 'md-loading',
    role: 'status',
    'aria-label': label,
    style: `--md-loading-scale: ${scale}`,
  });
}

export function createBadge(content?: string | number, variant: 'small' | 'labeled' = 'small'): HTMLSpanElement {
  return el(
    'span',
    { class: 'md-badge', 'data-variant': variant },
    variant === 'labeled' && content !== undefined ? String(content) : undefined,
  );
}

export interface ButtonOptions {
  label?: string;
  icon?: Child;
  variant?: 'filled' | 'tonal' | 'outlined' | 'text';
  size?: 'xsmall' | 'small' | 'medium';
  color?: 'error';
  disabled?: boolean;
  loading?: boolean;
  type?: 'button' | 'submit' | 'reset';
  form?: string;
  className?: string;
  pressed?: boolean;
  title?: string;
  ariaLabel?: string;
  ariaHasPopup?: string;
  onClick?: (event: MouseEvent) => void;
}

export function createButton(options: ButtonOptions): HTMLButtonElement {
  const button = el(
    'button',
    {
      type: options.type ?? 'button',
      class: options.className ? `md-button ${options.className}` : 'md-button',
      'data-variant': options.variant ?? 'filled',
      'data-size': options.size ?? 'small',
      ...(options.color ? { 'data-color': options.color } : {}),
      ...(options.disabled || options.loading ? { disabled: true } : {}),
      ...(options.form ? { form: options.form } : {}),
      ...(options.pressed !== undefined ? { 'aria-pressed': String(options.pressed) } : {}),
      ...(options.title ? { title: options.title } : {}),
      ...(options.ariaLabel ? { 'aria-label': options.ariaLabel } : {}),
      ...(options.ariaHasPopup ? { 'aria-haspopup': options.ariaHasPopup } : {}),
    },
    options.loading ? createLoading(options.label ?? 'Working', 0.45) : options.icon,
    options.label ? el('span', { class: 'md-button-label' }, options.label) : undefined,
  );
  if (options.onClick) {
    button.addEventListener('click', options.onClick);
  }
  return button;
}

export interface IconButtonOptions {
  label: string;
  icon: Child;
  size?: 'xsmall' | 'small' | 'medium';
  color?: 'error';
  width?: 'narrow';
  disabled?: boolean;
  loading?: boolean;
  title?: string;
  ariaExpanded?: boolean;
  ariaControls?: string;
  ariaHasPopup?: string;
  ariaDescription?: string;
  className?: string;
  onClick?: (event: MouseEvent) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
}

export function createIconButton(options: IconButtonOptions): HTMLButtonElement {
  const button = el(
    'button',
    {
      type: 'button',
      class: options.className ? `md-icon-button ${options.className}` : 'md-icon-button',
      'data-size': options.size ?? 'small',
      ...(options.color ? { 'data-color': options.color } : {}),
      ...(options.width ? { 'data-width': options.width } : {}),
      'aria-label': options.label,
      ...(options.title ? { title: options.title } : {}),
      ...(options.disabled || options.loading ? { disabled: true } : {}),
      ...(options.ariaExpanded !== undefined ? { 'aria-expanded': String(options.ariaExpanded) } : {}),
      ...(options.ariaControls ? { 'aria-controls': options.ariaControls } : {}),
      ...(options.ariaHasPopup ? { 'aria-haspopup': options.ariaHasPopup } : {}),
      ...(options.ariaDescription ? { 'aria-description': options.ariaDescription } : {}),
    },
    options.loading ? createLoading(options.label, 0.45) : options.icon,
  );
  if (options.onClick) {
    button.addEventListener('click', options.onClick);
  }
  if (options.onKeyDown) {
    button.addEventListener('keydown', options.onKeyDown);
  }
  return button;
}

export interface CardOptions {
  as?: 'section' | 'div';
  variant?: 'outlined' | 'filled';
  ariaLabel?: string;
  headline?: string;
  headlineTag?: 'h2' | 'h3' | 'h4';
  supporting?: string;
  content?: Child[];
  actions?: Child[];
  className?: string;
}

export function createCard(options: CardOptions): HTMLElement {
  const tag = options.as ?? 'div';
  const headingTag = options.headlineTag ?? 'h3';
  const card = el(tag, {
    class: options.className ? `md-card ${options.className}` : 'md-card',
    'data-variant': options.variant ?? 'outlined',
    ...(options.ariaLabel ? { 'aria-label': options.ariaLabel } : {}),
  });
  if (options.headline || options.supporting) {
    const header = el('div', { class: 'md-card-header' });
    if (options.headline) {
      header.appendChild(el(headingTag, { class: 'md-card-headline' }, options.headline));
    }
    if (options.supporting) {
      header.appendChild(el('p', { class: 'md-card-supporting copy-small tone-supporting' }, options.supporting));
    }
    card.appendChild(header);
  }
  if (options.content?.length) {
    const body = el('div', { class: 'md-card-body' }, ...options.content);
    if (body.childNodes.length) card.appendChild(body);
  }
  if (options.actions?.length) {
    const bar = el('div', { class: 'md-card-actions' }, ...options.actions);
    if (bar.childNodes.length) card.appendChild(bar);
  }
  return card;
}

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
  const input = el('input', {
    id: inputId,
    class: options.inputClassName ? `md-field-input ${options.inputClassName}` : 'md-field-input',
    type: options.type ?? 'text',
    ...(options.ariaLabel ? { 'aria-label': options.ariaLabel } : {}),
    ...(options.inputMode ? { inputmode: options.inputMode } : {}),
    ...(options.placeholder !== undefined ? { placeholder: options.placeholder } : {}),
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

  const supportEl = el('p', { id: supportId, class: 'md-field-supporting copy-small tone-supporting' });
  if (options.supporting) {
    supportEl.textContent = options.supporting;
  } else {
    supportEl.hidden = true;
  }

  const box = el(
    'div',
    { class: 'md-outlined-field-box' },
    options.leading ? el('span', { class: 'md-field-leading' }, options.leading) : undefined,
    input,
    options.trailing ? el('span', { class: 'md-field-trailing' }, options.trailing) : undefined,
  );

  const root = el(
    'div',
    {
      class: options.className ? `md-outlined-text-field ${options.className}` : 'md-outlined-text-field',
      ...(options.disabled ? { 'data-disabled': '' } : {}),
      ...(options.invalid ? { 'data-invalid': '' } : {}),
    },
    options.label ? el('label', { class: 'md-field-label copy-small', for: inputId }, options.label) : undefined,
    box,
    supportEl,
  );

  return {
    root,
    input,
    setSupporting(text?: string) {
      if (text) {
        supportEl.textContent = text;
        supportEl.hidden = false;
        input.setAttribute('aria-describedby', supportId);
      } else {
        supportEl.textContent = '';
        supportEl.hidden = true;
        input.removeAttribute('aria-describedby');
      }
    },
    setInvalid(invalid: boolean) {
      if (invalid) {
        root.setAttribute('data-invalid', '');
        input.setAttribute('aria-invalid', 'true');
      } else {
        root.removeAttribute('data-invalid');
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
  const textarea = el('textarea', {
    id: inputId,
    class: options.textareaClassName ? `md-field-input ${options.textareaClassName}` : 'md-field-input',
    rows: options.rows ?? 4,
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
      class: options.className ? `md-outlined-text-field md-outlined-textarea ${options.className}` : 'md-outlined-text-field md-outlined-textarea',
      ...(options.disabled ? { 'data-disabled': '' } : {}),
      ...(options.invalid ? { 'data-invalid': '' } : {}),
    },
    options.label ? el('label', { class: 'md-field-label copy-small', for: inputId }, options.label) : undefined,
    el('div', { class: 'md-outlined-field-box' }, textarea),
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
      class: 'md-select-native',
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

  const root = el(
    'div',
    {
      class: options.className ? `md-outlined-select ${options.className}` : 'md-outlined-select',
      ...(options.disabled ? { 'data-disabled': '' } : {}),
    },
    options.label ? el('label', { class: 'md-field-label copy-small', for: selectId }, options.label) : undefined,
    el(
      'div',
      { class: 'md-outlined-field-box md-select-box' },
      select,
      el('span', { class: 'md-select-chevron', 'aria-hidden': 'true' }, iconChevronDown(16)),
    ),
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
    class: 'md-checkbox-input',
    ...(options.ariaLabel ? { 'aria-label': options.ariaLabel } : {}),
    ...(options.disabled ? { disabled: true } : {}),
  });
  input.checked = options.checked;
  input.addEventListener('change', () => options.onChange(input.checked));
  if (!options.label) return input;
  return el(
    'label',
    { class: 'md-checkbox-row copy-body', for: id },
    input,
    el('span', undefined, options.label),
  );
}

export function createList(options?: {
  ariaLabel?: string;
  variant?: 'segmented';
  actionsLayout?: 'inline';
  surface?: 'transparent';
  className?: string;
  items?: HTMLLIElement[];
}): HTMLUListElement {
  return el(
    'ul',
    {
      class: options?.className ? `md-list ${options.className}` : 'md-list',
      ...(options?.ariaLabel ? { 'aria-label': options.ariaLabel } : {}),
      ...(options?.variant ? { 'data-variant': options.variant } : {}),
      ...(options?.actionsLayout ? { 'data-actions-layout': options.actionsLayout } : {}),
      ...(options?.surface ? { 'data-surface': options.surface } : {}),
    },
    ...(options?.items ?? []),
  );
}

export interface ListItemOptions {
  content: Child;
  leading?: Child;
  trailing?: Child;
  supporting?: Child;
  actions?: Child;
  disabled?: boolean;
  pressed?: boolean;
  selected?: boolean;
  currentPage?: boolean;
  title?: string;
  ariaLabel?: string;
  className?: string;
  onClick?: (event: MouseEvent) => void;
  onDoubleClick?: (event: MouseEvent) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
}

export function createListItem(options: ListItemOptions): HTMLLIElement {
  const body = el(
    'span',
    { class: 'md-list-body' },
    el('span', { class: 'md-list-label' }, options.content),
    options.supporting !== undefined
      ? el('span', { class: 'md-list-supporting copy-small tone-supporting' }, options.supporting)
      : undefined,
  );
  const button = el(
    'button',
    {
      type: 'button',
      class: options.className ? `md-list-item-button ${options.className}` : 'md-list-item-button',
      ...(options.disabled ? { disabled: true } : {}),
      ...(options.pressed !== undefined ? { 'aria-pressed': String(options.pressed) } : {}),
      ...(options.selected ? { 'data-selected': 'true' } : {}),
      ...(options.currentPage ? { 'aria-current': 'page' } : {}),
      ...(options.title ? { title: options.title } : {}),
      ...(options.ariaLabel ? { 'aria-label': options.ariaLabel } : {}),
    },
    options.leading ? el('span', { class: 'md-list-leading' }, options.leading) : undefined,
    body,
    options.trailing ? el('span', { class: 'md-list-tail' }, options.trailing) : undefined,
  );
  if (options.onClick) button.addEventListener('click', options.onClick);
  if (options.onDoubleClick) button.addEventListener('dblclick', options.onDoubleClick);
  if (options.onKeyDown) button.addEventListener('keydown', options.onKeyDown);

  if (!options.actions) {
    return el('li', { class: 'md-list-row' }, button);
  }
  return el(
    'li',
    { class: 'md-list-row' },
    el(
      'div',
      { class: 'md-list-item-with-actions' },
      button,
      el('div', { class: 'md-list-actions' }, options.actions),
    ),
  );
}

export function createDisclosure(options: {
  label: string;
  summary?: string;
  open?: boolean;
  compact?: boolean;
  className?: string;
  content: Child[];
}): HTMLDetailsElement {
  const details = el(
    'details',
    {
      class: options.className ? `md-disclosure ${options.className}` : 'md-disclosure',
      ...(options.compact ? { 'data-compact': '' } : {}),
      ...(options.open ? { open: true } : {}),
    },
    el(
      'summary',
      { class: 'md-disclosure-summary' },
      el('span', { class: 'md-disclosure-title' }, options.label),
      options.summary ? el('span', { class: 'md-disclosure-meta copy-small tone-supporting' }, options.summary) : undefined,
      el('span', { class: 'md-disclosure-chevron', 'aria-hidden': 'true' }, iconChevronDown(16)),
    ),
    el('div', { class: 'md-disclosure-body' }, ...options.content),
  );
  return details;
}

export function createSegmentedGroup(options: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  size?: 'xsmall' | 'small';
  width?: 'hug' | 'fill';
  disabled?: boolean;
  onChange: (value: string) => void;
}): HTMLDivElement {
  return el(
    'div',
    {
      class: 'md-segmented-group',
      role: 'group',
      'aria-label': options.label,
      'data-size': options.size ?? 'xsmall',
      'data-width': options.width ?? 'hug',
    },
    ...options.options.map(item => {
      const selected = item.value === options.value;
      const btn = el(
        'button',
        {
          type: 'button',
          class: 'md-segmented-btn',
          'aria-pressed': String(selected),
          ...(options.disabled ? { disabled: true } : {}),
        },
        item.label,
      );
      btn.addEventListener('click', () => {
        if (!selected) options.onChange(item.value);
      });
      return btn;
    }),
  );
}

export function createDivider(): HTMLHRElement {
  return el('hr', { class: 'md-divider' });
}

export interface MenuCommand {
  label: string;
  icon?: Child;
  disabled?: boolean;
  destructive?: boolean;
  title?: string;
  run: () => void;
}

export function createCommandMenu(options: {
  label: string;
  icon?: Child;
  disabled?: boolean;
  sections: readonly (readonly MenuCommand[])[];
}): HTMLDivElement {
  let menuEl: HTMLDivElement | undefined;
  const trigger = createIconButton({
    label: options.label,
    icon: options.icon ?? iconMoreHorizontal(),
    size: 'xsmall',
    ...(options.disabled ? { disabled: true } : {}),
    ariaExpanded: false,
    ariaHasPopup: 'menu',
    onClick: event => {
      event.stopPropagation();
      if (menuEl) {
        closeMenu();
      } else {
        openMenu();
      }
    },
  });

  function onOutside(event: Event) {
    if (!(event.target instanceof Node)) return;
    if (menuEl?.contains(event.target) || trigger.contains(event.target)) return;
    closeMenu();
  }

  function onKey(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
      trigger.focus();
    }
  }

  function closeMenu() {
    if (!menuEl) return;
    menuEl.remove();
    menuEl = undefined;
    trigger.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutside, true);
    document.removeEventListener('keydown', onKey, true);
  }

  function openMenu() {
    const validSections = options.sections.filter(section => section.length > 0);
    if (!validSections.length) return;
    const list = el('div', { class: 'md-menu', role: 'menu', 'aria-label': options.label });
    validSections.forEach((section, index) => {
      if (index > 0) list.appendChild(createDivider());
      for (const item of section) {
        const btn = el(
          'button',
          {
            type: 'button',
            role: 'menuitem',
            class: 'md-menu-item',
            ...(item.destructive ? { 'data-color': 'error' } : {}),
            ...(item.disabled ? { disabled: true } : {}),
            ...(item.title ? { title: item.title } : {}),
          },
          item.icon ? el('span', { class: 'md-menu-icon' }, item.icon) : undefined,
          el('span', undefined, item.label),
        );
        btn.addEventListener('click', () => {
          closeMenu();
          if (!item.disabled) item.run();
        });
        list.appendChild(btn);
      }
    });
    document.body.appendChild(list);
    const rect = trigger.getBoundingClientRect();
    const menuRect = list.getBoundingClientRect();
    const top = Math.min(window.innerHeight - menuRect.height - 8, rect.bottom + 4);
    const left = Math.max(8, Math.min(window.innerWidth - menuRect.width - 8, rect.right - menuRect.width));
    list.style.top = `${Math.max(8, top)}px`;
    list.style.left = `${left}px`;
    menuEl = list;
    trigger.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('keydown', onKey, true);
  }

  return el('div', { class: 'md-menu-anchor' }, trigger);
}

export interface DialogHandle {
  dialog: HTMLDialogElement;
  close: () => void;
  setBusy: (busy: boolean) => void;
  contentEl: HTMLDivElement;
  actionsEl: HTMLDivElement;
}

export function createDialog(options: {
  title: string;
  description?: string;
  className?: string;
  compactNavigation?: boolean;
  busy?: boolean;
  content: Child[];
  actions: Child[];
  onClose: () => void;
}): DialogHandle {
  let isBusy = options.busy === true;
  const titleId = nextId('dialog-title');
  const descId = nextId('dialog-desc');
  const contentEl = el('div', { class: 'md-dialog-content' }, ...options.content);
  const actionsEl = el('div', { class: 'md-dialog-actions' }, ...options.actions);

  const dialog = el(
    'dialog',
    {
      class: options.className ? `md-dialog ${options.className}` : 'md-dialog',
      'aria-labelledby': titleId,
      ...(options.description ? { 'aria-describedby': descId } : {}),
      ...(options.compactNavigation ? { 'data-compact-navigation': '' } : {}),
      'data-dialog-surface': '',
    },
    el(
      'div',
      { class: 'md-dialog-surface' },
      el('h2', { id: titleId, class: 'md-dialog-title' }, options.title),
      options.description ? el('p', { id: descId, class: 'md-dialog-description copy-small tone-supporting' }, options.description) : undefined,
      contentEl,
      actionsEl,
    ),
  );

  dialog.addEventListener('cancel', event => {
    if (isBusy) {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    close();
  });

  dialog.addEventListener('click', event => {
    if (!isBusy && event.target === dialog) close();
  });

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    if (dialog.open) dialog.close();
    dialog.remove();
    options.onClose();
  }

  document.body.appendChild(dialog);
  if (typeof dialog.showModal === 'function') {
    dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }

  return {
    dialog,
    close,
    setBusy(next: boolean) {
      isBusy = next;
    },
    contentEl,
    actionsEl,
  };
}

export interface NotificationHost {
  element: HTMLDivElement;
  update: (message: string, onDismiss: () => void) => void;
}

export function createNotificationHost(): NotificationHost {
  const host = el('div', { class: 'md-snackbar-host', 'aria-live': 'polite' });
  let currentMessage = '';
  let timer: number | undefined;

  function clearTimer() {
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timer = undefined;
    }
  }

  return {
    element: host,
    update(message: string, onDismiss: () => void) {
      if (message === currentMessage) return;
      currentMessage = message;
      clearTimer();
      clear(host);
      if (!message) return;
      const snackbar = el(
        'div',
        { class: 'md-snackbar', role: 'status' },
        el('span', { class: 'md-snackbar-message copy-small' }, message),
        createIconButton({
          label: 'Dismiss notification',
          icon: iconX(16),
          size: 'xsmall',
          onClick: () => {
            clearTimer();
            currentMessage = '';
            clear(host);
            onDismiss();
          },
        }),
      );
      host.appendChild(snackbar);
      timer = window.setTimeout(() => {
        currentMessage = '';
        clear(host);
        onDismiss();
      }, 6000);
    },
  };
}

export function createProgressBar(value: number | undefined, label: string): HTMLDivElement {
  const determinate = value !== undefined;
  const fill = el('div', {
    class: 'md-progress-fill',
    ...(determinate ? { style: `width: ${value}%` } : {}),
  });
  return el(
    'div',
    {
      class: 'md-progress plugin-progress',
      role: 'progressbar',
      'aria-label': label,
      'aria-valuemin': 0,
      'aria-valuemax': 100,
      ...(determinate ? { 'aria-valuenow': value } : { 'data-indeterminate': '' }),
    },
    fill,
  );
}
