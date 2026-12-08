import { createSelect } from './fields.ts';
import { iconArrowLeft, iconCheck } from './icons.ts';
import { clear, createButton, createDisclosure, createIconButton, createList, el } from './primitives.ts';
import { renderPreviewValue, renderTokenValue } from './preview-value.ts';
import { createTokenBrowser, type TokenBrowserHandle } from './token-browser.ts';
import type { MappingChoice, MappingReview } from '../../integrations/figma/mapping-review.ts';
import { formatResolvedPreview } from '../ui-types.ts';

export interface MappingReviewViewProps {
  review: MappingReview;
  busy: boolean;
  local: ReadonlyMap<string, unknown>;
  apply: (choices: MappingChoice[]) => void;
  cancel: () => void;
}

export interface MappingReviewViewHandle {
  element: HTMLElement;
  update: (props: MappingReviewViewProps) => void;
}

export function createMappingReviewView(initial: MappingReviewViewProps): MappingReviewViewHandle {
  let latest = initial;
  let choices: MappingChoice[] = initial.review.groups.map(group => ({
    group: group.key,
    variable: group.selected,
  }));
  let selected: string | undefined;

  const section = el('section', { class: 'plugin-mapping-review' });
  const headerHost = el('div');
  const contentHost = el('div', { class: 'plugin-mapping-review-content' });
  const detailHost = el('div', { class: 'plugin-source-editor plugin-source-scroll' });
  const footerHost = el('div');

  section.append(headerHost, contentHost, detailHost, footerHost);
  let browser: TokenBrowserHandle | undefined;

  function render() {
    const { review, busy, local } = latest;
    const group = review.groups.find(item => item.key === selected);
    const choice = choices.find(item => item.group === selected);
    const selectedIds = new Set(choices.map(item => item.variable).filter(Boolean));
    const invalid = choices.filter(item =>
      item.keep?.some(path => {
        const value = review.groups
          .find(entry => entry.key === item.group)
          ?.candidates.find(candidate => candidate.id === item.variable)
          ?.values.find(entry => entry.path === path);
        return !value || value.value === null || (Boolean(value.aliasId) && !selectedIds.has(value.aliasId ?? ''));
      }),
    );
    const candidate = group?.candidates.find(item => item.id === choice?.variable);
    const count = review.groups.length;
    const duplicateNames = new Set(
      (group?.candidates ?? [])
        .filter((item, index, list) =>
          list.some((other, otherIndex) => otherIndex !== index && other.name === item.name),
        )
        .map(item => item.name),
    );

    clear(headerHost);
    headerHost.appendChild(
      el(
        'header',
        { class: 'plugin-source-header' },
        group
          ? createIconButton({
              label: 'Back to mappings',
              icon: iconArrowLeft(18),
              size: 'small',
              onClick: () => {
                selected = undefined;
                render();
              },
            })
          : undefined,
        el(
          'div',
          { class: 'plugin-source-title' },
          el('h2', undefined, group ? group.token : 'Review mappings'),
          el(
            'p',
            { class: 'copy-small tone-supporting' },
            group
              ? `${group.collection} · ${group.type.toLowerCase()}`
              : `${count} ${count === 1 ? 'variable' : 'variables'}`,
          ),
        ),
      ),
    );

    contentHost.hidden = Boolean(group);
    const browserProps = {
      label: 'Figma mappings',
      items: review.groups.map(item => ({
        id: item.key,
        path: item.token,
        search: `${item.collection} ${item.modes.join(' ')}`,
        supporting: `${item.collection} · ${item.modes.join(', ')}${
          invalid.some(entry => entry.group === item.key) ? ' · Review reference' : ''
        }`,
        select: () => {
          selected = item.key;
          render();
        },
      })),
      before:
        review.unmapped.length > 0
          ? [
              createDisclosure({
                label: 'Unmapped modes',
                content: [
                  createList({
                    variant: 'segmented',
                    items: review.unmapped.map(item =>
                      el(
                        'li',
                        undefined,
                        el(
                          'div',
                          { class: 'plugin-unmapped-row' },
                          el(
                            'strong',
                            { class: 'copy-small copy-emphasis' },
                            `${item.collection} · ${item.modes.join(', ')}`,
                          ),
                          el('p', { class: 'copy-small tone-supporting' }, 'Preserved without source sync'),
                        ),
                      ),
                    ),
                  }),
                ],
              }),
            ]
          : [],
    };
    if (browser) {
      browser.update(browserProps);
    } else {
      browser = createTokenBrowser(browserProps);
      clear(contentHost);
      contentHost.appendChild(browser.element);
    }

    clear(detailHost);
    detailHost.hidden = !(group && choice);
    if (group && choice) {
      detailHost.appendChild(
        createSelect({
          label: 'Figma variable',
          disabled: busy,
          value: choice.variable,
          options: [
            { value: '', label: 'Create a variable' },
            ...group.candidates.map(item => ({
              value: item.id,
              label: `${item.name.replaceAll('/', '.')}${duplicateNames.has(item.name) ? ` · ${item.id}` : ''}`,
            })),
          ],
          onChange: variable => {
            choices = choices.map(item => (item.group === group.key ? { group: item.group, variable } : item));
            render();
          },
        }).root,
      );

      detailHost.appendChild(
        createList({
          variant: 'segmented',
          items: group.values.map(value => {
            const current = candidate?.values.find(item => item.path === value.path);
            const keepable =
              Boolean(current) &&
              current?.value !== null &&
              (!current?.aliasId || selectedIds.has(current.aliasId));
            return el(
              'li',
              { class: 'plugin-mapping-value' },
              el('h3', undefined, `Mode: ${value.mode}`),
              el(
                'dl',
                { class: 'plugin-change-values' },
                el(
                  'div',
                  undefined,
                  el('dt', undefined, 'Current in Figma'),
                  el(
                    'dd',
                    undefined,
                    current
                      ? renderPreviewValue(formatResolvedPreview(current.value, value.nativeUnit, local))
                      : 'New variable',
                  ),
                ),
                el(
                  'div',
                  undefined,
                  el('dt', undefined, 'From source'),
                  el('dd', undefined, renderTokenValue({ value: value.after, wrap: true })),
                ),
              ),
              candidate
                ? createSelect({
                    label: 'Resolution',
                    disabled: busy,
                    value: choice.keep?.includes(value.path) ? 'figma' : 'source',
                    options: [
                      { value: 'source', label: 'Use source' },
                      { value: 'figma', label: 'Keep Figma', disabled: !keepable },
                    ],
                    onChange: resolution => {
                      choices = choices.map(item =>
                        item.group === group.key
                          ? {
                              ...item,
                              keep:
                                resolution === 'figma'
                                  ? [...new Set([...(item.keep ?? []), value.path])]
                                  : item.keep?.filter(path => path !== value.path) ?? [],
                            }
                          : item,
                      );
                      render();
                    },
                  }).root
                : undefined,
              current?.aliasId && !keepable
                ? el(
                    'p',
                    { class: 'copy-small tone-supporting' },
                    'Map the referenced variable to keep its Figma value.',
                  )
                : undefined,
            );
          }),
        }),
      );

      for (const variable of group.retained) {
        detailHost.appendChild(
          el(
            'p',
            { class: 'copy-small tone-supporting' },
            `The previous ${variable.type.toLowerCase()} variable keeps its ID, ${variable.bindings} ${
              variable.bindings === 1 ? 'node binding' : 'node bindings'
            } and ${variable.aliases} ${variable.aliases === 1 ? 'alias' : 'aliases'}.`,
          ),
        );
      }
    }

    clear(footerHost);
    footerHost.appendChild(
      el(
        'footer',
        { class: 'plugin-source-footer', 'data-snackbar-avoid': '' },
        createButton({
          variant: 'text',
          label: 'Cancel',
          disabled: busy,
          onClick: () => latest.cancel(),
        }),
        createButton({
          icon: iconCheck(16),
          label: 'Apply',
          disabled: busy || invalid.length > 0,
          onClick: () => latest.apply(choices),
        }),
      ),
    );
  }

  render();

  return {
    element: section,
    update(props: MappingReviewViewProps) {
      latest = props;
      render();
    },
  };
}
