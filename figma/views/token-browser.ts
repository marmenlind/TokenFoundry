import { createTextField } from './fields.ts';
import {
  iconArrowLeft,
  iconChevronLeft,
  iconChevronRight,
  iconFileText,
  iconFolder,
  iconSearch,
  iconX,
} from './icons.ts';
import { clear, createIconButton, createList, createListItem, el, type Child } from './primitives.ts';
import { leafName, parentPath } from '../../lib/document.ts';

export interface BrowserItem {
  id: string;
  path: string;
  search?: string;
  label?: string;
  leading?: Child;
  supporting?: Child;
  actions?: Child;
  selected?: boolean;
  select: () => void;
}

export interface TokenBrowserProps {
  items: BrowserItem[];
  initialGroup?: string;
  initialQuery?: string;
  label?: string;
  disabled?: boolean;
  before?: Child[];
  searchExtra?: Child;
}

export interface TokenBrowserHandle {
  element: HTMLElement;
  update: (props: TokenBrowserProps) => void;
  reset: () => void;
}

export function createTokenBrowser(initial: TokenBrowserProps): TokenBrowserHandle {
  let latest = initial;
  let group = initial.initialGroup ?? '';
  let query = initial.initialQuery ?? '';
  let page = 0;
  let direct = false;
  const size = 30;

  const section = el('section', { class: 'token-browser', 'aria-label': initial.label ?? 'Tokens' });
  const searchBar = el('div', { class: 'token-browser-search' });
  const clearBtnHost = el('span');
  const searchField = createTextField({
    type: 'search',
    label: 'Find token',
    leading: iconSearch(18),
    trailing: clearBtnHost,
    disabled: initial.disabled === true,
    value: query,
    onChange: value => {
      query = value;
      page = 0;
      renderBody();
    },
  });
  const searchExtraHost = el('span');
  searchBar.append(searchField.root);
  if (initial.searchExtra) {
    searchExtraHost.appendChild(el('span', undefined, initial.searchExtra));
    searchBar.appendChild(searchExtraHost);
  }

  const locationNav = el('nav', { class: 'token-browser-location', 'aria-label': 'Token path' });
  const scrollPane = el('div', { class: 'token-browser-scroll' });
  const paginationHost = el('div');

  section.append(searchBar, locationNav, scrollPane, paginationHost);

  function move(path: string) {
    group = path;
    query = '';
    page = 0;
    direct = false;
    searchField.input.value = '';
    scrollPane.scrollTop = 0;
    renderBody();
  }

  function renderBody() {
    const disabled = latest.disabled === true;
    const label = latest.label ?? 'Tokens';
    section.setAttribute('aria-label', label);

    searchField.input.disabled = disabled;
    if (disabled) searchField.root.setAttribute('data-disabled', '');
    else searchField.root.removeAttribute('data-disabled');

    clear(clearBtnHost);
    if (query) {
      clearBtnHost.appendChild(
        createIconButton({
          label: 'Clear search',
          icon: iconX(16),
          size: 'xsmall',
          disabled,
          onClick: () => {
            query = '';
            page = 0;
            searchField.input.value = '';
            renderBody();
            searchField.input.focus();
          },
        }),
      );
    }

    const terms = query.trim().toLowerCase().split(/\s+/u).filter(Boolean);
    const childCounts = new Map<string, Map<string, number>>();
    const directTokens = new Map<string, BrowserItem[]>();
    const searchable = latest.items.map(item => ({
      item,
      haystack: `${item.path} ${item.search ?? ''}`.toLowerCase(),
    }));
    for (const item of latest.items) {
      const parent = parentPath(item.path);
      const bucket = directTokens.get(parent);
      if (bucket) bucket.push(item);
      else directTokens.set(parent, [item]);
      const parts = item.path.split('.');
      for (let depth = 0; depth + 1 < parts.length; depth++) {
        const ancestor = parts.slice(0, depth).join('.');
        const child = parts.slice(0, depth + 1).join('.');
        let childrenMap = childCounts.get(ancestor);
        if (!childrenMap) {
          childrenMap = new Map();
          childCounts.set(ancestor, childrenMap);
        }
        childrenMap.set(child, (childrenMap.get(child) ?? 0) + 1);
      }
    }

    const groups = [...(childCounts.get(group)?.keys() ?? [])].toSorted();
    const tokens = terms.length
      ? searchable.filter(entry => terms.every(term => entry.haystack.includes(term))).map(entry => entry.item)
      : directTokens.get(group) ?? [];

    const browse = !terms.length && !direct && groups.length > 0;
    const total = browse ? groups.length + (tokens.length ? 1 : 0) : tokens.length;
    const activePage = Math.min(page, Math.max(0, Math.ceil(total / size) - 1));
    const first = activePage * size;
    const countLabel = browse
      ? tokens.length
        ? total === 1
          ? 'item'
          : 'items'
        : total === 1
          ? 'group'
          : 'groups'
      : total === 1
        ? 'token'
        : 'tokens';
    const segments = group ? group.split('.') : [];
    const atRoot = !group && !direct;
    const headingLabel = terms.length ? 'Search results' : group || label;

    clear(locationNav);
    const backBtn = createIconButton({
      label: 'Back to parent group',
      icon: iconArrowLeft(16),
      size: 'xsmall',
      disabled: disabled || atRoot || terms.length > 0,
      onClick: () => {
        if (direct) {
          direct = false;
          page = 0;
          renderBody();
        } else {
          move(parentPath(group));
        }
      },
    });
    const breadcrumbs = el('h3', {
      class: 'token-browser-breadcrumbs',
      ...(group ? { title: group } : {}),
      'aria-label': headingLabel,
    });
    if (terms.length) {
      breadcrumbs.appendChild(el('span', undefined, 'Search results'));
    } else {
      if (atRoot) {
        breadcrumbs.appendChild(
          el('span', { class: 'token-browser-crumb', 'aria-current': 'location' }, 'All tokens'),
        );
      } else {
        const rootCrumb = el(
          'button',
          { type: 'button', class: 'token-browser-crumb', ...(disabled ? { disabled: true } : {}) },
          'All tokens',
        );
        rootCrumb.addEventListener('click', () => move(''));
        breadcrumbs.appendChild(rootCrumb);
      }
      segments.forEach((segment, depth) => {
        const path = segments.slice(0, depth + 1).join('.');
        const current = !direct && depth === segments.length - 1;
        breadcrumbs.appendChild(el('span', { class: 'token-browser-separator', 'aria-hidden': 'true' }, '/'));
        if (current) {
          breadcrumbs.appendChild(
            el('span', { class: 'token-browser-crumb', 'aria-current': 'location' }, segment),
          );
        } else {
          const crumb = el(
            'button',
            { type: 'button', class: 'token-browser-crumb', ...(disabled ? { disabled: true } : {}) },
            segment,
          );
          crumb.addEventListener('click', () => move(path));
          breadcrumbs.appendChild(crumb);
        }
      });
      if (direct) {
        breadcrumbs.append(
          el('span', { class: 'token-browser-separator', 'aria-hidden': 'true' }, '/'),
          el('span', { class: 'token-browser-crumb', 'aria-current': 'location' }, 'Tokens'),
        );
      }
    }
    locationNav.append(backBtn, breadcrumbs);

    const previousScrollTop = scrollPane.scrollTop;
    clear(scrollPane);
    if (latest.before?.length) {
      for (const node of latest.before) {
        if (node && typeof node !== 'boolean') {
          scrollPane.appendChild(typeof node === 'string' || typeof node === 'number' ? document.createTextNode(String(node)) : node);
        }
      }
    }
    if (total > 0) {
      const listItems: HTMLLIElement[] = [];
      if (browse) {
        const entries = [
          ...groups.map(path => ({
            id: path,
            label: leafName(path),
            select: () => move(path),
            count: childCounts.get(group)?.get(path) ?? 0,
          })),
          ...(tokens.length
            ? [
                {
                  id: `${group}:tokens`,
                  label: 'Tokens',
                  select: () => {
                    direct = true;
                    page = 0;
                    renderBody();
                  },
                  count: tokens.length,
                },
              ]
            : []),
        ].slice(first, first + size);
        for (const item of entries) {
          listItems.push(
            createListItem({
              content: item.label,
              leading: iconFolder(18),
              supporting: `${item.count} ${item.count === 1 ? 'token' : 'tokens'}`,
              trailing: iconChevronRight(18),
              disabled,
              onClick: item.select,
            }),
          );
        }
      } else {
        for (const item of tokens.slice(first, first + size)) {
          listItems.push(
            createListItem({
              content: terms.length ? item.path : item.label ?? leafName(item.path),
              leading: item.leading ?? iconFileText(18),
              title: item.path,
              ariaLabel: item.path,
              ...(item.selected !== undefined ? { pressed: item.selected } : {}),
              supporting: item.supporting,
              actions: item.actions,
              disabled,
              onClick: item.select,
            }),
          );
        }
      }
      scrollPane.appendChild(
        createList({
          variant: 'segmented',
          actionsLayout: 'inline',
          ariaLabel: browse ? 'Token groups' : 'Tokens',
          items: listItems,
        }),
      );
    } else {
      scrollPane.appendChild(
        el(
          'p',
          { class: 'token-browser-empty copy-small tone-supporting' },
          terms.length ? 'No matching tokens.' : 'No tokens in this group.',
        ),
      );
    }
    scrollPane.scrollTop = previousScrollTop;

    clear(paginationHost);
    if (total > size) {
      paginationHost.appendChild(
        el(
          'footer',
          { class: 'token-browser-pagination', 'data-snackbar-avoid': '' },
          el('span', { class: 'copy-small' }, `${first + 1}–${Math.min(first + size, total)} of ${total} ${countLabel}`),
          el(
            'div',
            undefined,
            createIconButton({
              label: 'Previous page',
              icon: iconChevronLeft(16),
              size: 'xsmall',
              disabled: disabled || activePage === 0,
              onClick: () => {
                page = activePage - 1;
                scrollPane.scrollTop = 0;
                renderBody();
              },
            }),
            createIconButton({
              label: 'Next page',
              icon: iconChevronRight(16),
              size: 'xsmall',
              disabled: disabled || first + size >= total,
              onClick: () => {
                page = activePage + 1;
                scrollPane.scrollTop = 0;
                renderBody();
              },
            }),
          ),
        ),
      );
    }
  }

  renderBody();

  return {
    element: section,
    update(props: TokenBrowserProps) {
      latest = props;
      clear(searchExtraHost);
      if (props.searchExtra) {
        if (!searchExtraHost.parentNode) searchBar.appendChild(searchExtraHost);
        searchExtraHost.appendChild(
          typeof props.searchExtra === 'string' || typeof props.searchExtra === 'number'
            ? document.createTextNode(String(props.searchExtra))
            : props.searchExtra instanceof Node
              ? props.searchExtra
              : document.createTextNode(''),
        );
      } else {
        searchExtraHost.remove();
      }
      renderBody();
    },
    reset() {
      group = '';
      query = '';
      page = 0;
      direct = false;
      searchField.input.value = '';
      scrollPane.scrollTop = 0;
      renderBody();
    },
  };
}
