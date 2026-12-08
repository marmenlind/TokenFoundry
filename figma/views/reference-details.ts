import { iconArrowRight } from './icons.ts';
import { append, clear, createButton, createDisclosure, createIconButton, el, type Child } from './primitives.ts';
import { renderTokenValue } from './preview-value.ts';
import { referenceConsumers, referenceProblems } from '../../lib/document.ts';
import type { DocumentGraph } from '../../lib/document.ts';
import { tokenDisplayName, valueFieldLabel } from '../../lib/value-shape.ts';

const pageSize = 24;

function pageItems<T>(items: Iterable<T>, page: number): T[] {
  const result: T[] = [];
  const start = (page - 1) * pageSize;
  let index = 0;
  for (const item of items) {
    if (index++ < start) continue;
    result.push(item);
    if (result.length === pageSize) break;
  }
  return result;
}

function pager(total: number, page: number, setPage: (next: number) => void, label: string): Child {
  if (total <= pageSize) return undefined;
  return el(
    'div',
    { class: 'flex items-center justify-between gap-space50 copy-small' },
    createButton({
      variant: 'text',
      size: 'xsmall',
      label: 'Previous',
      ariaLabel: `Previous ${label}`,
      disabled: page === 1,
      onClick: () => setPage(page - 1),
    }),
    el(
      'span',
      undefined,
      `${((page - 1) * pageSize + 1).toLocaleString()}–${Math.min(page * pageSize, total).toLocaleString()} of ${total.toLocaleString()}`,
    ),
    createButton({
      variant: 'text',
      size: 'xsmall',
      label: 'Next',
      ariaLabel: `Next ${label}`,
      disabled: page * pageSize >= total,
      onClick: () => setPage(page + 1),
    }),
  );
}

export interface ReferenceDetailsProps {
  path: string;
  graph: DocumentGraph;
  jump: (path: string) => void;
  disabled: boolean;
}

export function renderReferenceDetails(props: ReferenceDetailsProps): HTMLElement {
  const { path, graph, jump, disabled } = props;
  const referenceIssue = graph.issues.get(path);
  const problems = referenceIssue ? referenceProblems(graph, path, referenceIssue) : graph.validation.get(path);
  const links = graph.links.get(path);
  const fieldLabel = (token: string, field: readonly string[]) =>
    valueFieldLabel(field, graph.resolved.get(token) ?? graph.tokens.get(token)?.value, graph.tokens.get(token)?.type);
  const { direct, downstream } = referenceConsumers(graph, path);

  let referencePage = 1;
  let directPage = 1;
  let indirectPage = 1;

  const section = el(
    'section',
    { 'aria-label': 'Token references', class: 'token-editor-section grid min-w-0 gap-space100' },
    el('h3', { class: 'token-editor-section-title' }, 'Token relationships'),
  );

  if (problems?.length) {
    section.appendChild(
      el(
        'ul',
        { class: 'grid gap-space50 copy-body tone-error' },
        ...problems.map(issue => el('li', { class: 'wrap-anywhere' }, issue)),
      ),
    );
  }

  function relationshipRow(targetPath: string | undefined, detail: string, label: string): HTMLDivElement {
    return el(
      'div',
      { class: 'token-relationship-row' },
      el(
        'div',
        { class: 'min-w-0' },
        el('code', { class: 'token-relationship-path wrap-anywhere' }, label),
        detail ? el('div', { class: 'token-editor-support' }, detail) : undefined,
      ),
      targetPath
        ? createIconButton({
            size: 'xsmall',
            label,
            title: `Go to ${label}`,
            ...(detail ? { ariaDescription: detail } : {}),
            disabled,
            icon: iconArrowRight(16),
            onClick: () => jump(targetPath),
          })
        : undefined,
    );
  }

  if (links?.size) {
    const body = el('div', { class: 'grid gap-space50' });
    const renderLinks = () => {
      clear(body);
      const ul = el('ul', { 'aria-label': 'References', class: 'token-relationship-list' });
      for (const [, link] of pageItems(links, referencePage)) {
        const target = link.target && graph.tokens.has(link.target) ? link.target : undefined;
        const li = el('li');
        li.appendChild(
          relationshipRow(
            target,
            `${fieldLabel(path, link.field)} links to`,
            target ? tokenDisplayName(target) : link.text,
          ),
        );
        if (link.value !== undefined) {
          li.appendChild(
            el(
              'div',
              { class: 'flex flex-wrap items-center gap-x-space100' },
              el('span', { class: 'token-editor-support' }, 'Resolved value'),
              renderTokenValue({ value: link.value, swatch: true, wrap: true }),
            ),
          );
        }
        if (!target || link.text !== `{${target}}`) {
          li.appendChild(
            createDisclosure({
              compact: true,
              label: 'Link details',
              className: 'margin-top-space100',
              content: [
                el(
                  'dl',
                  { class: 'token-editor-support grid gap-space50' },
                  el(
                    'div',
                    { class: 'wrap-anywhere' },
                    el('dt', undefined, 'Authored link'),
                    el('dd', undefined, el('code', undefined, link.text)),
                  ),
                  link.parts.length > 0
                    ? el(
                        'div',
                        { class: 'wrap-anywhere' },
                        el('dt', undefined, 'Target location'),
                        el('dd', undefined, el('code', undefined, `${link.file ? `${link.file} · ` : ''}${link.parts.join(' / ')}`)),
                      )
                    : undefined,
                ),
              ],
            }),
          );
        }
        ul.appendChild(li);
      }
      append(
        body,
        ul,
        pager(
          links.size,
          referencePage,
          next => {
            referencePage = next;
            renderLinks();
          },
          'references',
        ),
      );
    };
    renderLinks();
    section.appendChild(
      createDisclosure({
        compact: true,
        open: true,
        label: 'References',
        summary: `${links.size} linked ${links.size === 1 ? 'value' : 'values'}`,
        content: [body],
      }),
    );
  }

  if (direct.size || downstream.size) {
    const usedBody = el('div', { class: 'grid min-w-0 gap-space100' });
    const renderUsed = () => {
      clear(usedBody);
      const groups: readonly [string, ReadonlySet<string>, number, (next: number) => void][] = [
        [
          'Used by',
          direct,
          directPage,
          next => {
            directPage = next;
            renderUsed();
          },
        ],
        [
          'Indirectly used by',
          downstream,
          indirectPage,
          next => {
            indirectPage = next;
            renderUsed();
          },
        ],
      ];
      for (const [label, paths, page, setPage] of groups) {
        if (!paths.size) continue;
        const groupSection = el('section', { class: 'grid min-w-0 gap-space50' });
        if (label === 'Indirectly used by') {
          groupSection.appendChild(el('h4', { class: 'token-editor-label' }, 'Indirect uses'));
        }
        const ul = el('ul', { 'aria-label': label, class: 'token-relationship-list' });
        for (const item of pageItems(paths, page)) {
          const fields =
            label === 'Used by'
              ? [...(graph.links.get(item)?.values() ?? [])]
                  .filter(link => link.target === path)
                  .map(link => fieldLabel(item, link.field))
              : [];
          ul.appendChild(
            el(
              'li',
              undefined,
              relationshipRow(item, fields.length ? `${fields.join(', ')} links here` : '', tokenDisplayName(item)),
            ),
          );
        }
        groupSection.appendChild(ul);
        const p = pager(paths.size, page, setPage, label === 'Used by' ? 'direct uses' : 'indirect uses');
        if (p && p instanceof Node) groupSection.appendChild(p);
        usedBody.appendChild(groupSection);
      }
    };
    renderUsed();
    const summary = [
      direct.size ? `${direct.size} direct` : '',
      downstream.size ? `${downstream.size} indirect` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    section.appendChild(
      createDisclosure({
        compact: true,
        open: true,
        label: 'Used by',
        summary,
        content: [usedBody],
      }),
    );
  }

  if (!links?.size && !direct.size && !downstream.size) {
    section.appendChild(el('div', { class: 'token-editor-support' }, 'No references or uses.'));
  }

  return section;
}
