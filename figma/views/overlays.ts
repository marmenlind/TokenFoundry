import { iconMoreHorizontal, iconX } from './icons.ts';
import { createDivider, createIconButton, el, nextId, type Child } from './primitives.ts';

interface MaterialDialogsController {
  open?: (panel: HTMLDialogElement) => Promise<void>;
  close?: (panel: HTMLDialogElement, result: string, reason: string) => Promise<void>;
  dispose?: (panel: HTMLDialogElement) => void;
}

interface MaterialSnackbarsController {
  show?: (panel: HTMLElement, opener?: Element | null, duration?: number) => void;
  dismiss?: (panel: HTMLElement) => void;
}

declare global {
  interface Window {
    MaterialDialogs?: MaterialDialogsController;
    MaterialSnackbars?: MaterialSnackbarsController;
  }
}

export interface MenuCommand {
  label: string;
  icon?: Child;
  disabled?: boolean;
  destructive?: boolean;
  title?: string;
  run: () => void;
}

export type MenuSection = readonly MenuCommand[] | { heading?: string; items: readonly MenuCommand[] };

export function createCommandMenu(options: {
  label: string;
  icon?: Child;
  disabled?: boolean;
  sections: readonly MenuSection[];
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
    const validSections = options.sections
      .map((section): { heading?: string; items: readonly MenuCommand[] } =>
        'items' in section ? section : { items: section },
      )
      .filter(section => section.items.length > 0);
    if (!validSections.length) return;
    const list = el('div', {
      class: 'md-menu plugin-command-menu',
      role: 'menu',
      'aria-label': options.label,
      'data-component-assets': '',
      'data-variant': 'standard',
      'data-orientation': 'vertical',
      'data-menu-panel': '',
    });
    validSections.forEach((section, index) => {
      if (index > 0) list.appendChild(createDivider());
      if (section.heading) {
        list.appendChild(
          el(
            'div',
            { class: 'plugin-menu-heading copy-small tone-supporting', role: 'presentation' },
            section.heading,
          ),
        );
      }
      for (const item of section.items) {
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
  actionsEl: HTMLElement;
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
  const contentEl = el(
    'div',
    { class: 'md-dialog-content', 'data-dialog-content': '' },
    options.description ? el('p', { id: descId, 'data-slot': 'supporting-text' }, options.description) : undefined,
    ...options.content,
  );
  const actionsEl = el('footer', { class: 'md-basic-actions' }, ...options.actions);

  const dialog = el(
    'dialog',
    {
      class: options.className ? `md-dialog ${options.className}` : 'md-dialog',
      'aria-labelledby': titleId,
      ...(options.description ? { 'aria-describedby': descId } : {}),
      ...(options.compactNavigation ? { 'data-compact-navigation': '' } : {}),
      'data-variant': 'basic',
      'data-dialog-surface': '',
      'data-component-assets': '',
    },
    el('header', { class: 'md-basic-header' }, el('h2', { id: titleId }, options.title)),
    contentEl,
    actionsEl,
  );

  let closed = false;
  let programmaticClose = false;
  function finalize() {
    if (closed) return;
    closed = true;
    window.MaterialDialogs?.dispose?.(dialog);
    dialog.remove();
    options.onClose();
  }

  dialog.addEventListener('cancel', event => {
    if (isBusy) {
      event.preventDefault();
      return;
    }
    event.preventDefault();
    close();
  });

  dialog.addEventListener('md-dialog-beforeclose', event => {
    if (isBusy && !programmaticClose) event.preventDefault();
  });

  dialog.addEventListener('md-dialog-closed', () => finalize());
  dialog.addEventListener('close', () => {
    if (!window.MaterialDialogs?.close) finalize();
  });

  function close() {
    if (closed) return;
    programmaticClose = true;
    isBusy = false;
    const closeFn = window.MaterialDialogs?.close;
    if (closeFn) {
      void closeFn(dialog, '', 'action').then(() => finalize());
    } else {
      if (dialog.open) dialog.close();
      finalize();
    }
  }

  document.body.appendChild(dialog);
  const openFn = window.MaterialDialogs?.open;
  if (openFn) {
    void openFn(dialog);
  } else if (typeof dialog.showModal === 'function') {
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
  const host = el('div', { 'aria-live': 'polite' });
  let currentMessage = '';
  let activeSnackbar: HTMLDivElement | undefined;
  let activeDismiss: (() => void) | undefined;
  let timer: number | undefined;
  let programmatic = false;

  function clearFallbackTimer() {
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timer = undefined;
    }
  }

  function tearDown() {
    clearFallbackTimer();
    const bar = activeSnackbar;
    activeSnackbar = undefined;
    currentMessage = '';
    if (bar) {
      const dismissFn = window.MaterialSnackbars?.dismiss;
      programmatic = true;
      try {
        if (dismissFn && bar.matches?.(':popover-open')) {
          dismissFn(bar);
        }
      } finally {
        programmatic = false;
      }
      bar.remove();
    }
  }

  return {
    element: host,
    update(message: string, onDismiss: () => void) {
      if (message === currentMessage) return;
      activeDismiss = onDismiss;
      tearDown();
      if (!message) return;
      currentMessage = message;
      const closeBtn = createIconButton({
        label: 'Dismiss notification',
        icon: iconX(20),
        size: 'small',
        className: 'md-snackbar-close',
      });
      closeBtn.setAttribute('data-snackbar-close', '');
      const snackbar = el(
        'div',
        {
          class: 'md-snackbar',
          popover: 'manual',
          role: 'status',
          'aria-live': 'polite',
          'data-component-assets': '',
          'data-variant': 'two-lines',
        },
        el('span', { class: 'md-feedback-text' }, message),
        closeBtn,
      );

      const handleClosed = () => {
        if (programmatic || activeSnackbar !== snackbar) return;
        const cb = activeDismiss;
        activeSnackbar = undefined;
        activeDismiss = undefined;
        currentMessage = '';
        clearFallbackTimer();
        snackbar.remove();
        cb?.();
      };

      snackbar.addEventListener('toggle', event => {
        if (event.newState === 'closed') handleClosed();
      });

      host.appendChild(snackbar);
      activeSnackbar = snackbar;
      const showFn = window.MaterialSnackbars?.show;
      if (showFn && typeof snackbar.showPopover === 'function') {
        showFn(snackbar, document.activeElement, 6000);
      } else {
        closeBtn.addEventListener('click', handleClosed);
        timer = window.setTimeout(handleClosed, 6000);
      }
    },
  };
}
