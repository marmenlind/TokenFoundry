import { createTextField } from './fields.ts';
import { iconArrowLeft, iconChevronRight, iconFileText, iconLink2, iconSearch, iconUndo2 } from './icons.ts';
import {
  clear,
  createButton,
  createDisclosure,
  createIconButton,
  createList,
  createListItem,
  el,
} from './primitives.ts';
import {
  createColorSwatch,
  formatTokenChangeSummary,
  renderTokenValue,
} from './preview-value.ts';
import { sameSourceValue } from '../../integrations/figma/contract.ts';
import { colorHex } from '../../lib/color.ts';
import { referenceLabel } from '../../lib/document.ts';
import { isJsonObject } from '../../lib/json.ts';
import { isColor } from '../../lib/token-types.ts';
import { diffFile, type FileChange } from '../../lib/workspace.ts';
import { definitionValue, type SourceChange } from '../source-review.ts';

export interface SourceChangesViewProps {
  selected: SourceChange | FileChange | undefined;
  select: (change: SourceChange | FileChange | undefined) => void;
  changes: { tokens: SourceChange[]; files: FileChange[] };
  busy: boolean;
  readOnly: boolean;
  edit: (change: SourceChange | FileChange) => void;
  revert: (change: SourceChange | FileChange) => void;
}

export interface SourceChangesViewHandle {
  element: HTMLElement;
  update: (props: SourceChangesViewProps) => void;
}

function appendComparisonPair(
  list: HTMLDListElement,
  label: string,
  value: ReturnType<typeof definitionValue>,
  emptyLabel: string,
) {
  list.append(
    el('dt', { class: 'plugin-change-label' }, label),
    el(
      'dd',
      undefined,
      value !== undefined
        ? renderTokenValue({ value, swatch: true, authored: true, wrap: true })
        : el('span', { class: 'copy-small tone-supporting' }, emptyLabel),
    ),
  );
}

function leadingForChange(change: SourceChange): SVGElement | HTMLSpanElement {
  const afterVal = definitionValue(change.after);
  const beforeVal = definitionValue(change.before);
  const colorVal = afterVal !== undefined && isColor(afterVal)
    ? afterVal
    : beforeVal !== undefined && isColor(beforeVal)
      ? beforeVal
      : undefined;
  if (colorVal && colorVal.colorSpace === 'srgb') {
    return createColorSwatch(colorHex(colorVal), colorVal.alpha ?? 1);
  }
  if (referenceLabel(afterVal) ?? referenceLabel(beforeVal)) {
    return iconLink2(18);
  }
  return iconFileText(18);
}

export function createSourceChangesView(initial: SourceChangesViewProps): SourceChangesViewHandle {
  let latest = initial;
  let query = '';
  const host = el('div', { class: 'plugin-change-list' });
  const searchSlot = el('div', { hidden: true });
  const listSlot = el('div', { class: 'plugin-stack' });
  let searchHandle: ReturnType<typeof createTextField> | undefined;

  function renderDetail(selected: SourceChange | FileChange) {
    host.className = 'plugin-change-detail';
    clear(host);
    searchHandle = undefined;

    const header = el(
      'header',
      { class: 'plugin-source-header' },
      createIconButton({
        label: 'Back to changes',
        icon: iconArrowLeft(18),
        size: 'small',
        onClick: () => latest.select(undefined),
      }),
      el(
        'div',
        { class: 'plugin-source-title' },
        el('h2', undefined, selected.path),
        'file' in selected
          ? el(
              'p',
              { class: 'copy-small tone-supporting' },
              `${selected.file}${selected.context ? ` · ${selected.context}` : ''}`,
            )
          : undefined,
      ),
    );

    const body = el('div', { class: 'plugin-source-scroll plugin-source-editor' });
    if ('parts' in selected) {
      const beforeVal = definitionValue(selected.before);
      const afterVal = definitionValue(selected.after);
      if (!sameSourceValue(beforeVal, afterVal)) {
        const list = el('dl', { class: 'plugin-change-compare' });
        appendComparisonPair(list, 'Before', beforeVal, 'Not set');
        appendComparisonPair(list, 'After', afterVal, 'Removed');
        body.appendChild(list);
      }
      const metaStack = el('div', { class: 'plugin-stack' });
      for (const key of ['$type', '$description', '$deprecated', '$extensions']) {
        const before = isJsonObject(selected.before) ? selected.before[key] : undefined;
        const after = isJsonObject(selected.after) ? selected.after[key] : undefined;
        if (sameSourceValue(before, after)) continue;
        const heading = key.slice(1).replace(/^[a-z]/u, letter => letter.toUpperCase());
        const metaList = el('dl', { class: 'plugin-change-compare' });
        appendComparisonPair(metaList, 'Before', before, 'Not set');
        appendComparisonPair(metaList, 'After', after, 'Removed');
        metaStack.appendChild(
          el(
            'section',
            { class: 'plugin-stack' },
            el('h3', { class: 'copy-small copy-emphasis' }, heading),
            metaList,
          ),
        );
      }
      if (metaStack.childNodes.length) body.appendChild(metaStack);
      body.appendChild(
        createDisclosure({
          label: 'JSON',
          content: [
            el(
              'div',
              { class: 'plugin-stack' },
              el(
                'div',
                { class: 'plugin-change-json-group' },
                el('h4', { class: 'plugin-change-label' }, 'Before'),
                el('pre', { class: 'code-text copy-small' }, JSON.stringify(selected.before, null, 2) ?? 'Not set'),
              ),
              el(
                'div',
                { class: 'plugin-change-json-group' },
                el('h4', { class: 'plugin-change-label' }, 'After'),
                el('pre', { class: 'code-text copy-small' }, JSON.stringify(selected.after, null, 2) ?? 'Removed'),
              ),
            ),
          ],
        }),
      );
    } else {
      body.appendChild(el('pre', { class: 'code-text copy-small' }, diffFile(selected)));
    }

    const footer = el(
      'footer',
      { class: 'plugin-source-footer', 'data-snackbar-avoid': '' },
      createButton({
        variant: 'text',
        icon: iconUndo2(16),
        label: 'Revert',
        disabled: latest.busy || latest.readOnly,
        onClick: () => {
          latest.revert(selected);
          latest.select(undefined);
        },
      }),
      selected.after !== undefined && selected.after !== null
        ? createButton({
            label: 'Edit',
            disabled: latest.busy || latest.readOnly,
            onClick: () => latest.edit(selected),
          })
        : undefined,
    );

    host.append(header, body, footer);
  }

  function renderListOnly() {
    clear(listSlot);
    const allTokens = latest.changes.tokens;
    const tokenFiles = new Set(allTokens.map(change => change.file));
    const rawOnlyFiles = latest.changes.files.filter(file => !tokenFiles.has(file.path));
    const multiFile = new Set(allTokens.map(change => change.file)).size > 1;
    const trimmed = query.trim().toLowerCase();
    const visibleTokens = trimmed
      ? allTokens.filter(change =>
          `${change.path} ${change.file} ${change.context ?? ''}`.toLowerCase().includes(trimmed),
        )
      : allTokens;

    if (visibleTokens.length) {
      listSlot.appendChild(
        createList({
          variant: 'segmented',
          ariaLabel: 'Changed tokens',
          items: visibleTokens.map(change => {
            const summary = formatTokenChangeSummary(change.before, change.after);
            const location = [multiFile ? change.file : '', change.context ?? ''].filter(Boolean).join(' · ');
            return createListItem({
              content: el('span', { class: 'code-text token-name' }, change.path),
              leading: leadingForChange(change),
              trailing: iconChevronRight(18),
              supporting: location ? `${summary} · ${location}` : summary,
              onClick: () => latest.select(change),
            });
          }),
        }),
      );
    } else if (trimmed) {
      listSlot.appendChild(
        el('p', { class: 'copy-small tone-supporting' }, 'No matching changed tokens.'),
      );
    }

    if (rawOnlyFiles.length) {
      listSlot.appendChild(
        createList({
          variant: 'segmented',
          ariaLabel: 'Changed source files',
          items: rawOnlyFiles.map(change =>
            createListItem({
              content: change.path,
              leading: iconFileText(18),
              trailing: iconChevronRight(18),
              supporting: change.before === null ? 'Added' : change.after === null ? 'Removed' : 'Modified',
              onClick: () => latest.select(change),
            }),
          ),
        }),
      );
    }
  }

  function render() {
    if (latest.selected) {
      renderDetail(latest.selected);
      return;
    }

    host.className = 'plugin-change-list';
    if (searchSlot.parentElement !== host || listSlot.parentElement !== host) {
      clear(host);
      host.append(searchSlot, listSlot);
    }

    const showSearch = latest.changes.tokens.length > 6;
    searchSlot.hidden = !showSearch;
    if (showSearch) {
      if (!searchHandle) {
        searchHandle = createTextField({
          type: 'search',
          label: 'Find changed token',
          leading: iconSearch(18),
          value: query,
          onChange: (value: string) => {
            query = value;
            renderListOnly();
          },
        });
        clear(searchSlot);
        searchSlot.appendChild(searchHandle.root);
      } else {
        searchHandle.input.value = query;
      }
    } else {
      query = '';
      if (searchHandle) {
        clear(searchSlot);
        searchHandle = undefined;
      }
    }

    renderListOnly();
  }

  render();

  return {
    element: host,
    update(props: SourceChangesViewProps) {
      latest = props;
      render();
    },
  };
}
