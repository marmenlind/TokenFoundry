import { referenceLabel } from '../../lib/document.ts';
import type { StyleRow, VariableRow } from '../../integrations/figma/contract.ts';
import type { SourceToken } from '../source-editing.ts';
import type {
  CanvasScope,
  DetachBindingRequest,
  FileContext,
  SelectionBinding,
  SelectTokenLayersRequest,
  SwapTokenRequest,
} from '../ui-types.ts';
import {
  iconArrowRightLeft,
  iconChevronRight,
  iconFileText,
  iconLink2,
  iconMoreHorizontal,
  iconRefreshCw,
  iconSearch,
  iconX,
} from './icons.ts';
import { createSelect, createTextField } from './fields.ts';
import { createCommandMenu, createDialog, type MenuCommand } from './overlays.ts';
import {
  clear,
  createButton,
  createCard,
  createDisclosure,
  createIconButton,
  createList,
  createListItem,
  el,
} from './primitives.ts';

export interface SelectionInspectorProps {
  selection: FileContext['selection'];
  tokens: readonly SourceToken[];
  nativeRows: (entry: SourceToken) => readonly VariableRow[];
  bundleStyles?: readonly StyleRow[];
  ready: boolean;
  busy: boolean;
  readOnly?: boolean;
  hidden?: boolean;
  onRefreshSelection: () => void;
  onSelectEntry: (entry: SourceToken) => void;
  onSwapToken: (request: SwapTokenRequest) => void;
  onDetachBinding: (request: DetachBindingRequest) => void;
  onSelectTokenLayers: (request: SelectTokenLayersRequest) => void;
}

export interface SelectionInspectorHandle {
  element: HTMLElement;
  update: (props: SelectionInspectorProps) => void;
}

interface AggregatedBinding {
  binding: SelectionBinding;
  nodeCount: number;
}

const VARIABLE_TYPE_FOR_SOURCE: Record<string, 'COLOR' | 'FLOAT' | 'STRING'> = {
  color: 'COLOR',
  dimension: 'FLOAT',
  number: 'FLOAT',
  fontWeight: 'FLOAT',
  duration: 'FLOAT',
  fontFamily: 'STRING',
};

function isCompatibleSwapCandidate(binding: SelectionBinding, candidate: SourceToken, props: SelectionInspectorProps): boolean {
  if (candidate.path === binding.path) return false;
  if (binding.kind === 'style') {
    const matchingStyle = props.bundleStyles?.find(item => item.path === candidate.path);
    if (matchingStyle) {
      return !binding.styleType || matchingStyle.styleType === binding.styleType;
    }
    if (binding.styleType === 'TEXT') return candidate.token.type === 'typography';
    if (binding.styleType === 'EFFECT') return candidate.token.type === 'shadow';
    if (binding.styleType === 'PAINT') return candidate.token.type === 'gradient' || candidate.token.type === 'color';
    return false;
  }
  const rows = props.nativeRows(candidate);
  if (rows.length > 0) {
    if (!binding.variableType) return true;
    return rows.some(row => {
      if (binding.variableType === 'FLOAT') return row.type === 'FLOAT' || row.type === 'TIMING';
      if (binding.variableType === 'STRING') return row.type === 'STRING' || row.type === 'EASING';
      return row.type === binding.variableType;
    });
  }
  const mappedType = candidate.token.type ? VARIABLE_TYPE_FOR_SOURCE[candidate.token.type] : undefined;
  if (binding.variableType && mappedType) return mappedType === binding.variableType;
  return false;
}

function aggregateBindings(nodes: FileContext['selection']): AggregatedBinding[] {
  const map = new Map<string, { binding: SelectionBinding; nodeIds: Set<string> }>();
  for (const node of nodes) {
    for (const binding of node.tokens) {
      const key = `${binding.kind}::${binding.field}::${binding.path}::${binding.id}::${binding.remote ? '1' : '0'}::${binding.broken ? '1' : '0'}`;
      const existing = map.get(key);
      if (existing) {
        existing.nodeIds.add(node.id);
      } else {
        map.set(key, { binding, nodeIds: new Set([node.id]) });
      }
    }
  }
  return [...map.values()].map(item => ({
    binding: item.binding,
    nodeCount: item.nodeIds.size,
  }));
}

export function createSelectionInspector(initial: SelectionInspectorProps): SelectionInspectorHandle {
  let latest = initial;
  const pane = el('section', {
    class: 'plugin-selection-pane',
    'aria-label': 'Selected layer tokens',
    hidden: initial.hidden === true,
  });

  function matchTokenEntry(props: SelectionInspectorProps, tokenPath: string): SourceToken | undefined {
    const normalized = tokenPath.replaceAll('/', '.');
    return props.tokens.find(
      item =>
        item.path === tokenPath ||
        item.path === normalized ||
        props.nativeRows(item).some(row => row.path === tokenPath || row.path === normalized),
    );
  }

  function openSwapModal(binding: SelectionBinding, defaultScope: CanvasScope) {
    const props = latest;
    let scope: CanvasScope = defaultScope;
    let query = '';
    const candidates = props.tokens.filter(candidate => isCompatibleSwapCandidate(binding, candidate, props));

    const body = el('div', { class: 'reference-dialog-body' });
    const scopeField = createSelect({
      label: 'Scope',
      value: scope,
      options: [
        { value: 'selection', label: 'Selected layers' },
        { value: 'subtree', label: 'Selection & nested children' },
        { value: 'page', label: 'Entire current page' },
      ],
      onChange: value => {
        if (value === 'selection' || value === 'subtree' || value === 'page') scope = value;
      },
    });
    const listHost = el('div', { class: 'plugin-swap-candidate-list' });
    const searchField = createTextField({
      type: 'search',
      placeholder: 'Search replacement token',
      ariaLabel: 'Search replacement token',
      leading: iconSearch(16),
      value: query,
      onChange: val => {
        query = val.trim().toLowerCase();
        renderCandidates();
      },
    });
    body.append(scopeField.root, searchField.root, listHost);

    let dialog: ReturnType<typeof createDialog> | undefined;
    const cancelBtn = createButton({
      variant: 'text',
      label: 'Cancel',
      onClick: () => dialog?.close(),
    });

    function renderCandidates() {
      clear(listHost);
      const filtered = query
        ? candidates.filter(
            item =>
              item.path.toLowerCase().includes(query) ||
              (item.context ?? '').toLowerCase().includes(query) ||
              (item.token.type ?? '').toLowerCase().includes(query),
          )
        : candidates;
      if (filtered.length === 0) {
        listHost.appendChild(
          el('p', { class: 'copy-small tone-supporting' }, 'No compatible replacement tokens found in this source.'),
        );
        return;
      }
      listHost.appendChild(
        createList({
          variant: 'segmented',
          items: filtered.slice(0, 80).map(candidate =>
            createListItem({
              content: el('span', { class: 'code-text token-name' }, candidate.path),
              leading: referenceLabel(candidate.token.value) ? iconLink2(16) : iconFileText(16),
              supporting: `${candidate.token.type ?? 'token'}${candidate.context ? ` · ${candidate.context}` : ''}${candidate.token.node['$deprecated'] ? ' · Deprecated' : ''}`,
              trailing: iconChevronRight(16),
              onClick: () => {
                props.onSwapToken({
                  fromPath: binding.path,
                  ...(binding.id ? { fromId: binding.id } : {}),
                  toPath: candidate.path,
                  kind: binding.kind,
                  ...(binding.styleType ? { styleType: binding.styleType } : {}),
                  scope,
                  field: binding.field,
                });
                dialog?.close();
              },
            }),
          ),
        }),
      );
    }

    renderCandidates();
    dialog = createDialog({
      title: `Swap ${binding.path}`,
      description: `Replace ${binding.field} binding on selected layers, nested descendants, or the whole page.`,
      compactNavigation: true,
      content: [body],
      actions: [cancelBtn],
      onClose: () => undefined,
    });
  }

  function renderBindingRow(binding: SelectionBinding, props: SelectionInspectorProps, layerCount?: number) {
    const entry = matchTokenEntry(props, binding.path);
    const kindLabel = binding.kind === 'style' ? `${binding.styleType ?? ''} style`.trim() : 'Variable';
    const flags: string[] = [binding.field, kindLabel];
    if (layerCount && layerCount > 1) flags.push(`on ${layerCount} layers`);
    if (binding.remote) flags.push('Library');
    if (binding.broken) flags.push('Broken reference');
    if (entry?.token.node['$deprecated']) flags.push('Deprecated');
    if (!entry && !binding.broken) flags.push('Not in this source');

    const commands: MenuCommand[][] = [
      [
        {
          label: 'Swap…',
          icon: iconArrowRightLeft(16),
          disabled: props.busy,
          run: () => openSwapModal(binding, 'selection'),
        },
        {
          label: 'Detach binding',
          icon: iconX(16),
          destructive: true,
          disabled: props.busy,
          run: () =>
            props.onDetachBinding({
              path: binding.path,
              ...(binding.id ? { id: binding.id } : {}),
              kind: binding.kind,
              field: binding.field,
              scope: 'selection',
            }),
        },
        {
          label: 'Select matching layers',
          icon: iconSearch(16),
          disabled: props.busy,
          run: () =>
            props.onSelectTokenLayers({
              path: binding.path,
              ...(binding.id ? { id: binding.id } : {}),
              kind: binding.kind,
              scope: 'page',
            }),
        },
      ],
      ...(entry
        ? [
            [
              {
                label: props.readOnly ? 'View token details' : 'Inspect & edit definition',
                icon: iconFileText(16),
                disabled: !props.ready || props.busy,
                run: () => props.onSelectEntry(entry),
              },
            ],
          ]
        : []),
    ];

    return createListItem({
      content: el('span', { class: 'code-text token-name' }, binding.path),
      leading: binding.kind === 'style' ? iconFileText(18) : entry && referenceLabel(entry.token.value) ? iconLink2(18) : iconFileText(18),
      supporting: flags.join(' · '),
      actions: createCommandMenu({
        label: `Actions for ${binding.path} (${binding.field})`,
        icon: iconMoreHorizontal(16),
        disabled: props.busy,
        sections: commands,
      }),
      disabled: props.busy,
      onClick: () => {
        if (entry && props.ready) {
          props.onSelectEntry(entry);
        } else {
          openSwapModal(binding, 'selection');
        }
      },
    });
  }

  function render(props: SelectionInspectorProps) {
    latest = props;
    pane.hidden = props.hidden === true;
    clear(pane);

    const nodesWithTokens = props.selection.filter(node => node.tokens.length > 0);
    const totalBindings = nodesWithTokens.reduce((sum, node) => sum + node.tokens.length, 0);

    const header = el(
      'div',
      { class: 'plugin-selection-header' },
      el(
        'h3',
        undefined,
        props.selection.length <= 1
          ? 'Selected layer'
          : `${props.selection.length} layers (${totalBindings} ${totalBindings === 1 ? 'binding' : 'bindings'})`,
      ),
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
            ? 'Selected layers have no bound variables or Foundry styles yet. Switch to All tokens to apply tokens.'
            : 'Select a layer in Figma to inspect, swap, or detach bound tokens.',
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

    if (nodesWithTokens.length > 1) {
      const summary = aggregateBindings(nodesWithTokens);
      pane.appendChild(
        el(
          'div',
          { class: 'plugin-selection-node' },
          el('p', { class: 'copy-small copy-emphasis plugin-selection-node-title' }, 'Summary across selection'),
          createList({
            variant: 'segmented',
            actionsLayout: 'inline',
            items: summary.map(item => renderBindingRow(item.binding, props, item.nodeCount)),
          }),
        ),
      );
    }

    const perLayerContent = nodesWithTokens.map(node =>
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
          actionsLayout: 'inline',
          items: node.tokens.map(token => renderBindingRow(token, props)),
        }),
      ),
    );

    if (nodesWithTokens.length > 1) {
      pane.appendChild(
        createDisclosure({
          label: `Per-layer breakdown (${nodesWithTokens.length})`,
          open: false,
          content: [el('div', { class: 'plugin-stack' }, ...perLayerContent)],
        }),
      );
    } else {
      for (const item of perLayerContent) pane.appendChild(item);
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
