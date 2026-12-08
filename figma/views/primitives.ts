import { iconChevronDown, svgEl } from './icons.ts';
import type { DocumentLockState } from '../plugin-state.ts';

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

const INITIAL_LOADING_PATH =
  'M0.203142,0.322929C0.224439,0.317678 0.238819,0.297801 0.237144,0.275930C0.236582,0.268585 0.236020,0.261240 0.235457,0.253895C0.234035,0.235330 0.232614,0.216764 0.231192,0.198199C0.228646,0.164948 0.261971,0.140633 0.292858,0.153206C0.310194,0.160262 0.327530,0.167319 0.344866,0.174375C0.351736,0.177172 0.358606,0.179968 0.365477,0.182765C0.385793,0.191035 0.409111,0.183406 0.420611,0.164728C0.424473,0.158455 0.428336,0.152182 0.432198,0.145910C0.441960,0.130054 0.451722,0.114199 0.461485,0.098344C0.478969,0.069946 0.520221,0.069863 0.537820,0.098190C0.547697,0.114088 0.557574,0.129987 0.567452,0.145885C0.571366,0.152186 0.575281,0.158487 0.579195,0.164788C0.590771,0.183420 0.614119,0.190954 0.634402,0.182603C0.641213,0.179798 0.648025,0.176994 0.654837,0.174189C0.672054,0.167100 0.689272,0.160011 0.706489,0.152922C0.737326,0.140225 0.770748,0.164405 0.768336,0.197666C0.766982,0.216334 0.765628,0.235002 0.764274,0.253669C0.763737,0.261068 0.763201,0.268466 0.762664,0.275865C0.761077,0.297742 0.775537,0.317561 0.796856,0.322727C0.804015,0.324462 0.811174,0.326196 0.818333,0.327931C0.836429,0.332316 0.854525,0.336701 0.872621,0.341086C0.905032,0.348940 0.917858,0.388147 0.896356,0.413638C0.884288,0.427944 0.872220,0.442251 0.860152,0.456557C0.855369,0.462228 0.850587,0.467898 0.845804,0.473568C0.831661,0.490334 0.831710,0.514868 0.845920,0.531577C0.850692,0.537189 0.855465,0.542800 0.860237,0.548412C0.872300,0.562596 0.884362,0.576780 0.896425,0.590964C0.918030,0.616368 0.905361,0.655627 0.872982,0.663611C0.854810,0.668092 0.836637,0.672573 0.818465,0.677054C0.811262,0.678830 0.804060,0.680605 0.796858,0.682381C0.775561,0.687633 0.761181,0.707510 0.762855,0.729381C0.763418,0.736726 0.763980,0.744070 0.764543,0.751415C0.765965,0.769981 0.767386,0.788546 0.768808,0.807112C0.771354,0.840363 0.738029,0.864677 0.707142,0.852105C0.682935,0.842252 0.658729,0.832399 0.634523,0.822546C0.614207,0.814276 0.590889,0.821904 0.579389,0.840583C0.565764,0.862711 0.552140,0.884839 0.538515,0.906967C0.530964,0.919231 0.518979,0.926215 0.506381,0.927909C0.489810,0.930137 0.472178,0.923213 0.462180,0.907120C0.448388,0.884921 0.434596,0.862722 0.420805,0.840523C0.409229,0.821891 0.385881,0.814356 0.365598,0.822708C0.358786,0.825512 0.351975,0.828317 0.345163,0.831122C0.327946,0.838211 0.310728,0.845300 0.293511,0.852389C0.262674,0.865086 0.229252,0.840906 0.231664,0.807644C0.233018,0.788977 0.234372,0.770309 0.235726,0.751642C0.236263,0.744243 0.236799,0.736844 0.237336,0.729446C0.238923,0.707568 0.224463,0.687749 0.203144,0.682584C0.195985,0.680849 0.188826,0.679114 0.181667,0.677379C0.163571,0.672995 0.145475,0.668610 0.127379,0.664225C0.094968,0.656371 0.082141,0.617164 0.103644,0.591673C0.115712,0.577366 0.127780,0.563060 0.139848,0.548753C0.144631,0.543083 0.149413,0.537413 0.154196,0.531743C0.168339,0.514976 0.168290,0.490443 0.154080,0.473733C0.149307,0.468122 0.144535,0.462510 0.139763,0.456899C0.127700,0.442715 0.115638,0.428530 0.103575,0.414346C0.081970,0.388942 0.094639,0.349684 0.127018,0.341700C0.145190,0.337219 0.163363,0.332738 0.181535,0.328257C0.188737,0.326481 0.195940,0.324705 0.203142,0.322929Z';

export function createLoading(label = 'Loading', scale = 1): HTMLDivElement {
  return el(
    'div',
    {
      class: 'md-loading',
      role: 'progressbar',
      'aria-label': label,
      'data-variant': 'uncontained',
      'data-control': 'indeterminate',
      style: `--_loading-scale: ${scale}`,
    },
    svgEl(
      'svg',
      { width: 38, height: 38, viewBox: '0 0 1 1', 'aria-hidden': 'true' },
      svgEl('g', { transform: 'rotate(90 .5 .5)' }, svgEl('path', { d: INITIAL_LOADING_PATH })),
    ),
  );
}

function formatBadgeText(raw?: string | number): string {
  const content = raw === undefined ? '' : String(raw).trim();
  if (/^\d+$/u.test(content) && Number(content) > 999) return '999+';
  const chars = Array.from(content);
  return chars.length > 4 ? chars.slice(0, 4).join('') : content;
}

export function createBadge(
  content?: string | number,
  variant: 'small' | 'labeled' = 'small',
  className = '',
): HTMLSpanElement {
  const text = variant === 'labeled' ? formatBadgeText(content) : '';
  return el(
    'span',
    {
      class: className ? `md-badge ${className}` : 'md-badge',
      'data-variant': variant,
      'data-characters': String(Array.from(text).length),
      'aria-hidden': 'true',
    },
    text,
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

export function createSpinner(label = 'Working', size = 18): HTMLSpanElement {
  return el(
    'span',
    {
      class: 'plugin-spinner',
      role: 'progressbar',
      'aria-label': label,
    },
    svgEl(
      'svg',
      { viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true' },
      svgEl('circle', {
        class: 'plugin-spinner-track',
        cx: 12,
        cy: 12,
        r: 9,
        fill: 'none',
        'stroke-width': 2.5,
      }),
      svgEl('circle', {
        class: 'plugin-spinner-arc',
        cx: 12,
        cy: 12,
        r: 9,
        fill: 'none',
        'stroke-width': 2.5,
        'stroke-linecap': 'round',
        'stroke-dasharray': '36 56',
      }),
    ),
  );
}

export function createButton(options: ButtonOptions): HTMLButtonElement {
  const variant = options.variant ?? 'filled';
  const button = el(
    'button',
    {
      type: options.type ?? 'button',
      class: options.className ? `md-button md-${variant}-button ${options.className}` : `md-button md-${variant}-button`,
      'data-size': options.size ?? 'small',
      'data-shape': 'round',
      ...(options.color ? { 'data-color': options.color } : {}),
      ...(options.disabled || options.loading ? { disabled: true } : {}),
      ...(options.loading ? { 'aria-busy': 'true' } : {}),
      ...(options.form ? { form: options.form } : {}),
      ...(options.pressed !== undefined ? { 'aria-pressed': String(options.pressed) } : {}),
      ...(options.title ? { title: options.title } : {}),
      ...(options.ariaLabel ? { 'aria-label': options.ariaLabel } : {}),
      ...(options.ariaHasPopup ? { 'aria-haspopup': options.ariaHasPopup } : {}),
    },
    options.loading ? createSpinner(options.label ?? 'Working', 16) : options.icon,
    options.label ? el('span', undefined, options.label) : undefined,
  );
  if (options.onClick) {
    button.addEventListener('click', options.onClick);
  }
  return button;
}

export interface LoadingButtonHandle {
  element: HTMLSpanElement;
  button: HTMLButtonElement;
  setLoading: (loading: boolean, disabled?: boolean) => void;
}

export function createLoadingButton(options: Omit<ButtonOptions, 'loading'> & { loading?: boolean }): LoadingButtonHandle {
  const variant = options.variant ?? 'filled';
  const isInitialLoading = options.loading === true;
  const labelWrap = el(
    'span',
    { 'data-button-label': '' },
    options.icon,
    options.label ? el('span', undefined, options.label) : undefined,
  );
  const spinner = el(
    'span',
    {
      class: 'plugin-button-spinner',
      'aria-hidden': 'true',
    },
    svgEl(
      'svg',
      { viewBox: '0 0 24 24', width: 18, height: 18, 'aria-hidden': 'true' },
      svgEl('circle', {
        class: 'plugin-spinner-track',
        cx: 12,
        cy: 12,
        r: 9,
        fill: 'none',
        'stroke-width': 2.5,
      }),
      svgEl('circle', {
        class: 'plugin-spinner-arc',
        cx: 12,
        cy: 12,
        r: 9,
        fill: 'none',
        'stroke-width': 2.5,
        'stroke-linecap': 'round',
        'stroke-dasharray': '36 56',
      }),
    ),
  );
  const button = el(
    'button',
    {
      type: options.type ?? 'button',
      class: [
        `md-button md-${variant}-button plugin-loading-button`,
        isInitialLoading ? 'is-loading' : '',
        options.className ?? '',
      ]
        .filter(Boolean)
        .join(' '),
      'data-size': options.size ?? 'small',
      'data-shape': 'round',
      ...(options.color ? { 'data-color': options.color } : {}),
      ...(options.disabled || isInitialLoading ? { disabled: true } : {}),
      ...(isInitialLoading ? { 'aria-busy': 'true' } : {}),
      ...(options.form ? { form: options.form } : {}),
      ...(options.pressed !== undefined ? { 'aria-pressed': String(options.pressed) } : {}),
      ...(options.title ? { title: options.title } : {}),
      ...(options.ariaLabel ? { 'aria-label': options.ariaLabel } : {}),
      ...(options.ariaHasPopup ? { 'aria-haspopup': options.ariaHasPopup } : {}),
    },
    labelWrap,
    spinner,
  );
  if (options.onClick) {
    button.addEventListener('click', options.onClick);
  }
  const slot = el('span', { class: 'md-loading-button-slot' }, button);
  return {
    element: slot,
    button,
    setLoading(loading: boolean, disabled = false) {
      if (loading && !button.classList.contains('is-loading')) {
        const width = button.getBoundingClientRect().width;
        if (width > 0) slot.style.minInlineSize = `${width}px`;
      } else if (!loading) {
        slot.style.minInlineSize = '';
      }
      button.classList.toggle('is-loading', loading);
      button.disabled = loading || disabled;
      if (loading) button.setAttribute('aria-busy', 'true');
      else button.removeAttribute('aria-busy');
    },
  };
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
      class: options.className
        ? `md-icon-button md-standard-icon-button ${options.className}`
        : 'md-icon-button md-standard-icon-button',
      'data-size': options.size ?? 'small',
      'data-shape': 'round',
      'data-width': options.width ?? 'default',
      ...(options.color ? { 'data-color': options.color } : {}),
      'aria-label': options.label,
      ...(options.title ? { title: options.title } : {}),
      ...(options.disabled || options.loading ? { disabled: true } : {}),
      ...(options.loading ? { 'aria-busy': 'true' } : {}),
      ...(options.ariaExpanded !== undefined ? { 'aria-expanded': String(options.ariaExpanded) } : {}),
      ...(options.ariaControls ? { 'aria-controls': options.ariaControls } : {}),
      ...(options.ariaHasPopup ? { 'aria-haspopup': options.ariaHasPopup } : {}),
      ...(options.ariaDescription ? { 'aria-description': options.ariaDescription } : {}),
    },
    options.loading ? createSpinner(options.label, 16) : options.icon,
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
  const tag = options.as ?? 'article';
  const variant = options.variant ?? 'outlined';
  const headingTag = options.headlineTag ?? 'h3';
  const card = el(tag, {
    class: options.className ? `md-card md-${variant}-card ${options.className}` : `md-card md-${variant}-card`,
    ...(options.ariaLabel ? { 'aria-label': options.ariaLabel } : {}),
  });
  const body = el(
    'div',
    { class: 'md-card-content' },
    options.headline ? el(headingTag, { class: 'md-card-headline' }, options.headline) : undefined,
    options.supporting ? el('p', { class: 'md-card-supporting-text' }, options.supporting) : undefined,
    ...(options.content ?? []),
  );
  if (body.childNodes.length) card.appendChild(body);
  if (options.actions?.length) {
    const bar = el('div', { class: 'md-card-actions' }, ...options.actions);
    if (bar.childNodes.length) card.appendChild(bar);
  }
  return card;
}

export function createList(options?: {
  ariaLabel?: string;
  variant?: 'standard' | 'segmented';
  actionsLayout?: 'inline';
  surface?: 'transparent';
  className?: string;
  items?: HTMLLIElement[];
}): HTMLUListElement {
  return el(
    'ul',
    {
      class: options?.className ? `md-list ${options.className}` : 'md-list',
      'data-variant': options?.variant ?? 'standard',
      'data-shape': 'expressive',
      'data-size': 'one-line',
      'data-width': 'icon',
      'data-divider': 'none',
      ...(options?.ariaLabel ? { 'aria-label': options.ariaLabel } : {}),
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
      ? el('span', { class: 'md-list-supporting' }, options.supporting)
      : undefined,
  );
  const contentChildren: Child[] = [
    options.leading
      ? el('span', { class: 'md-list-leading md-list-icon', 'aria-hidden': 'true' }, options.leading)
      : undefined,
    body,
    options.trailing ? el('span', { class: 'md-list-tail' }, options.trailing) : undefined,
  ];
  const button = el(
    'button',
    {
      type: 'button',
      class: options.className ? `md-list-item ${options.className}` : 'md-list-item',
      'data-list-item': '',
      ...(options.disabled ? { disabled: true } : {}),
      ...(options.pressed !== undefined ? { 'aria-pressed': String(options.pressed) } : {}),
      ...(options.selected ? { 'data-selected': 'true' } : {}),
      ...(options.currentPage ? { 'aria-current': 'page' } : {}),
      ...(options.title ? { title: options.title } : {}),
      ...(options.ariaLabel ? { 'aria-label': options.ariaLabel } : {}),
    },
    ...(options.actions
      ? [el('span', { class: 'md-list-main' }, ...contentChildren)]
      : contentChildren),
  );
  if (options.onClick) button.addEventListener('click', options.onClick);
  if (options.onDoubleClick) button.addEventListener('dblclick', options.onDoubleClick);
  if (options.onKeyDown) button.addEventListener('keydown', options.onKeyDown);

  if (!options.actions) {
    return el('li', undefined, button);
  }
  return el(
    'li',
    undefined,
    el('div', { class: 'md-list-row' }, button, el('div', { class: 'md-list-actions' }, options.actions)),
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
  return el(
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
  const size = options.size ?? 'xsmall';
  const width = options.width ?? 'hug';
  const selectedIndex = Math.max(0, options.options.findIndex(item => item.value === options.value));
  return el(
    'div',
    {
      class: 'md-button-group',
      role: 'group',
      'aria-label': options.label,
      'data-control': 'connected',
      'data-width': width,
      'data-variant': 'tonal',
      'data-size': size,
      'data-shape': 'single',
      'data-controlled': '',
    },
    ...options.options.map((item, index) => {
      const selected = item.value === options.value;
      const btn = el(
        'button',
        {
          type: 'button',
          class: 'md-button md-tonal-button',
          'data-size': size,
          'data-shape': 'round',
          'data-group-button': String(index),
          tabindex: index === selectedIndex ? '0' : '-1',
          'aria-pressed': String(selected),
          ...(options.disabled ? { disabled: true } : {}),
        },
        el('span', undefined, item.label),
      );
      btn.addEventListener('click', () => {
        if (!selected) options.onChange(item.value);
      });
      return btn;
    }),
  );
}

export function createDivider(): HTMLHRElement {
  return el('hr', { class: 'md-divider', 'data-inset': 'full' });
}

export interface OperationBannerHandle {
  element: HTMLElement;
  update: (lock: DocumentLockState | undefined, onCancel?: () => void) => void;
  setProgress: (phase: string, done?: number, total?: number) => void;
}

export function createOperationBanner(): OperationBannerHandle {
  const titleEl = el('span', { class: 'copy-small copy-emphasis plugin-operation-title' });
  const countEl = el('span', { class: 'copy-small tone-supporting code-text plugin-operation-count', hidden: true });
  const cancelBtn = createButton({
    variant: 'text',
    size: 'xsmall',
    label: 'Cancel',
    className: 'plugin-operation-cancel',
  });
  cancelBtn.hidden = true;
  let activeCancel: (() => void) | undefined;
  cancelBtn.addEventListener('click', () => activeCancel?.());

  const fillEl = el('span', { class: 'plugin-operation-bar-fill' });
  const barEl = el(
    'div',
    {
      class: 'plugin-operation-bar',
      role: 'progressbar',
      'aria-label': 'Operation progress',
      'aria-valuemin': 0,
      'aria-valuemax': 100,
    },
    fillEl,
  );
  const phaseEl = el('span', { class: 'plugin-operation-phase' });
  const reasonEl = el('span', { class: 'plugin-operation-reason' });
  const captionEl = el('p', { class: 'copy-small tone-supporting plugin-operation-caption' }, phaseEl, reasonEl);

  const root = el(
    'section',
    {
      class: 'plugin-operation-banner',
      role: 'status',
      'aria-live': 'polite',
      hidden: true,
    },
    el(
      'div',
      { class: 'plugin-operation-header' },
      titleEl,
      el('span', { class: 'plugin-operation-meta' }, countEl, cancelBtn),
    ),
    barEl,
    captionEl,
  );

  let currentReason = '';

  function applyProgress(phase: string | undefined, done?: number, total?: number) {
    const pct =
      done !== undefined && total !== undefined && total > 0
        ? Math.max(0, Math.min(100, Math.round((done / total) * 100)))
        : undefined;
    if (pct === undefined) {
      barEl.setAttribute('data-indeterminate', 'true');
      barEl.removeAttribute('aria-valuenow');
      fillEl.style.transform = '';
      countEl.hidden = true;
      countEl.textContent = '';
    } else {
      barEl.removeAttribute('data-indeterminate');
      barEl.setAttribute('aria-valuenow', String(pct));
      fillEl.style.transform = `scaleX(${pct / 100})`;
      countEl.textContent = total && done !== undefined ? `${done} / ${total}` : `${pct}%`;
      countEl.hidden = false;
    }
    const cleanPhase = phase?.trim() ?? '';
    phaseEl.textContent = cleanPhase && currentReason ? `${cleanPhase} · ` : cleanPhase;
    reasonEl.textContent = currentReason;
  }

  return {
    element: root,
    update(lock: DocumentLockState | undefined, onCancel?: () => void) {
      if (!lock) {
        root.hidden = true;
        activeCancel = undefined;
        cancelBtn.hidden = true;
        return;
      }
      root.hidden = false;
      titleEl.textContent = lock.title;
      barEl.setAttribute('aria-label', lock.title);
      currentReason = lock.reason;
      activeCancel = lock.cancellable ? onCancel : undefined;
      cancelBtn.hidden = !(lock.cancellable && onCancel);
      applyProgress(lock.phase, lock.done, lock.total);
    },
    setProgress(phase: string, done?: number, total?: number) {
      if (root.hidden) return;
      applyProgress(phase, done, total);
    },
  };
}

export function createProgressBar(value: number | undefined, label: string): HTMLDivElement {
  if (value === undefined) {
    return el('div', {
      class: 'md-progress-css plugin-progress',
      role: 'progressbar',
      'aria-label': label,
      'data-variant': 'linear',
      'data-control': 'indeterminate',
      'data-shape': 'flat',
      'data-size': 'thin',
    });
  }
  return el('div', {
    class: 'md-progress plugin-progress',
    role: 'progressbar',
    'aria-label': label,
    'aria-valuemin': 0,
    'aria-valuemax': 100,
    'aria-valuenow': value,
    'data-variant': 'linear',
    'data-control': 'determinate',
    'data-shape': 'flat',
    'data-size': 'thin',
  });
}
