import {
  clear,
  createButton,
  createDisclosure,
  createIconButton,
  createList,
  createListItem,
  el,
  iconArrowLeft,
  iconFileText,
  iconUndo2,
} from './dom.ts';
import { renderTokenValue } from './preview-value.ts';
import { createTokenBrowser, type TokenBrowserHandle } from './token-browser.ts';
import { sameSourceValue } from '../../integrations/figma/contract.ts';
import { isJsonObject } from '../../lib/json.ts';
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

export function createSourceChangesView(initial: SourceChangesViewProps): SourceChangesViewHandle {
  let latest = initial;
  const host = el('div', { class: 'plugin-source-change-browser' });
  let browser: TokenBrowserHandle | undefined;

  function render() {
    const selected = latest.selected;
    if (selected) {
      browser = undefined;
      host.className = 'plugin-change-detail';
      clear(host);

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
          body.appendChild(
            el(
              'dl',
              { class: 'plugin-change-values' },
              el(
                'div',
                undefined,
                el('dt', undefined, 'Before'),
                el('dd', undefined, renderTokenValue({ value: beforeVal, wrap: true })),
              ),
              el(
                'div',
                undefined,
                el('dt', undefined, 'After'),
                el('dd', undefined, renderTokenValue({ value: afterVal, wrap: true })),
              ),
            ),
          );
        }
        const metaStack = el('div', { class: 'plugin-stack' });
        for (const key of ['$type', '$description', '$deprecated', '$extensions']) {
          const before = isJsonObject(selected.before) ? selected.before[key] : undefined;
          const after = isJsonObject(selected.after) ? selected.after[key] : undefined;
          if (sameSourceValue(before, after)) continue;
          const heading = key.slice(1).replace(/^[a-z]/u, letter => letter.toUpperCase());
          metaStack.appendChild(
            el(
              'section',
              { class: 'plugin-stack' },
              el('h3', { class: 'copy-small copy-emphasis' }, heading),
              el(
                'dl',
                { class: 'plugin-change-values' },
                el(
                  'div',
                  undefined,
                  el('dt', undefined, 'Before'),
                  el('dd', undefined, renderTokenValue({ value: before, wrap: true })),
                ),
                el(
                  'div',
                  undefined,
                  el('dt', undefined, 'After'),
                  el('dd', undefined, renderTokenValue({ value: after, wrap: true })),
                ),
              ),
            ),
          );
        }
        body.appendChild(metaStack);
        body.appendChild(
          createDisclosure({
            label: 'Definition',
            content: [
              el(
                'div',
                { class: 'plugin-stack' },
                el('h4', { class: 'copy-small tone-supporting' }, 'Before'),
                el('pre', { class: 'code-text copy-small' }, JSON.stringify(selected.before, null, 2) ?? 'Not set'),
                el('h4', { class: 'copy-small tone-supporting' }, 'After'),
                el('pre', { class: 'code-text copy-small' }, JSON.stringify(selected.after, null, 2) ?? 'Removed'),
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
      return;
    }

    host.className = 'plugin-source-change-browser';
    const items = latest.changes.tokens.map(change => ({
      id: change.id,
      path: change.path,
      search: `${change.file} ${change.context ?? ''}`,
      supporting: el(
        'span',
        { class: 'plugin-source-support' },
        el('span', undefined, `${change.file}${change.context ? ` · ${change.context}` : ''}`),
        el('span', undefined, change.before === undefined ? 'Added' : change.after === undefined ? 'Removed' : 'Modified'),
      ),
      select: () => latest.select(change),
    }));

    const before = [
      createDisclosure({
        label: `Source files (${latest.changes.files.length})`,
        content: [
          createList({
            variant: 'segmented',
            items: latest.changes.files.map(change =>
              createListItem({
                content: change.path,
                leading: iconFileText(18),
                supporting: change.before === null ? 'Added' : change.after === null ? 'Removed' : 'Modified',
                onClick: () => latest.select(change),
              }),
            ),
          }),
        ],
      }),
    ];

    if (browser) {
      browser.update({ label: 'Source changes', items, before });
    } else {
      browser = createTokenBrowser({ label: 'Source changes', items, before });
      clear(host);
      host.appendChild(browser.element);
    }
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
