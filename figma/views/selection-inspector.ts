import { referenceLabel } from '../../lib/document.ts';
import type { VariableRow } from '../../integrations/figma/contract.ts';
import type { SourceToken } from '../source-editing.ts';
import type { FileContext } from '../ui-types.ts';
import { iconChevronRight, iconFileText, iconLink2, iconRefreshCw } from './icons.ts';
import { clear, createButton, createCard, createIconButton, createList, createListItem, el } from './primitives.ts';

export interface SelectionInspectorProps {
  selection: FileContext['selection'];
  tokens: readonly SourceToken[];
  nativeRows: (entry: SourceToken) => readonly VariableRow[];
  ready: boolean;
  busy: boolean;
  hidden?: boolean;
  onRefreshSelection: () => void;
  onSelectEntry: (entry: SourceToken) => void;
}

export interface SelectionInspectorHandle {
  element: HTMLElement;
  update: (props: SelectionInspectorProps) => void;
}

export function createSelectionInspector(initial: SelectionInspectorProps): SelectionInspectorHandle {
  const pane = el('section', {
    class: 'plugin-selection-pane',
    'aria-label': 'Selected layer tokens',
    hidden: initial.hidden === true,
  });

  function render(props: SelectionInspectorProps) {
    pane.hidden = props.hidden === true;
    clear(pane);

    const nodesWithTokens = props.selection.filter(node => node.tokens.length > 0);

    const header = el(
      'div',
      { class: 'plugin-selection-header' },
      el('h3', undefined, nodesWithTokens.length <= 1 ? 'Selected layer' : 'Selected layers'),
      createIconButton({
        size: 'xsmall',
        label: 'Refresh selection',
        title: 'Refresh selection',
        icon: iconRefreshCw(16),
        disabled: props.busy,
        onClick: () => props.onRefreshSelection(),
      }),
    );

    pane.appendChild(header);

    if (nodesWithTokens.length === 0) {
      const hasNodes = props.selection.length > 0;
      const singleNode = props.selection.length === 1 ? props.selection[0] : undefined;
      pane.appendChild(
        createCard({
          variant: 'outlined',
          headline: singleNode ? singleNode.name : hasNodes ? `${props.selection.length} layers selected` : 'No layer selected',
          headlineTag: 'h4',
          supporting: hasNodes
            ? 'Selected layers have no bound variables in Figma.'
            : 'Select a layer in Figma to inspect its bound tokens.',
          actions: [
            createButton({
              label: 'Refresh',
              variant: 'outlined',
              size: 'xsmall',
              icon: iconRefreshCw(16),
              disabled: props.busy,
              onClick: () => props.onRefreshSelection(),
            }),
          ],
        }),
      );
      return;
    }

    const matchTokenEntry = (tokenPath: string) => {
      const normalized = tokenPath.replaceAll('/', '.');
      return props.tokens.find(
        item =>
          item.path === tokenPath ||
          item.path === normalized ||
          props.nativeRows(item).some(row => row.path === tokenPath || row.path === normalized),
      );
    };

    for (const node of nodesWithTokens) {
      pane.appendChild(
        el(
          'div',
          { class: 'plugin-selection-node' },
          el(
            'p',
            { class: 'copy-small copy-emphasis plugin-selection-node-title' },
            node.name,
            el('span', { class: 'tone-supporting' }, ` · ${node.type.toLowerCase()}`),
          ),
          createList({
            variant: 'segmented',
            items: node.tokens.map(token => {
              const entry = matchTokenEntry(token.path);
              return createListItem({
                content: el('span', { class: 'code-text token-name' }, token.path),
                leading: entry && referenceLabel(entry.token.value) ? iconLink2(18) : iconFileText(18),
                supporting: `${token.field}${token.remote ? ' · Library' : ''}${entry ? '' : ' · Not in this source'}`,
                trailing: entry ? iconChevronRight(18) : undefined,
                disabled: !entry || !props.ready || props.busy,
                onClick: () => {
                  if (entry) props.onSelectEntry(entry);
                },
              });
            }),
          }),
        ),
      );
    }
  }

  render(initial);

  return {
    element: pane,
    update(props: SelectionInspectorProps) {
      render(props);
    },
  };
}
