import {
  createButton,
  createCard,
  createList,
  createListItem,
  createLoading,
  el,
  iconFileInput,
  iconTokens,
} from './dom.ts';

export interface TokensViewProps {
  busy: boolean;
  activeAction?: string | undefined;
  canOpenSnapshot: boolean;
  onGoToConnect: () => void;
  onLoadExample: () => void;
  onOpenSnapshot: () => void;
}

export function renderTokensView(props: TokensViewProps): HTMLElement {
  return el(
    'section',
    { class: 'plugin-section', 'aria-label': 'Tokens' },
    createCard({
      variant: 'outlined',
      headline: 'Connect to Foundry',
      supporting: 'Sync this Figma file with a Foundry project.',
      actions: [createButton({ label: 'Connect', onClick: props.onGoToConnect })],
    }),
    el(
      'section',
      { class: 'plugin-group', 'aria-label': 'Local options' },
      el('h3', { class: 'plugin-section-heading' }, 'Or start locally'),
      createList({
        variant: 'segmented',
        items: [
          createListItem({
            content: 'Load example tokens',
            leading: iconTokens(18),
            trailing:
              props.busy && props.activeAction === 'load-example'
                ? createLoading('Loading example tokens', 0.5)
                : undefined,
            supporting: 'Load sample color and spacing tokens into this file.',
            disabled: !props.canOpenSnapshot,
            onClick: props.onLoadExample,
          }),
          createListItem({
            content: 'Open Figma snapshot…',
            leading: iconFileInput(18),
            supporting: 'Open a snapshot exported from Foundry for offline editing.',
            disabled: !props.canOpenSnapshot,
            onClick: props.onOpenSnapshot,
          }),
        ],
      }),
    ),
  );
}
