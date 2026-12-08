import type { NativeCollectionInfo } from '../../integrations/figma/native-mapping.ts';
import { figmaIcon, iconFileInput, iconTokens } from './icons.ts';
import { createButton, createCard, createList, createListItem, createLoading, el } from './primitives.ts';

export interface TokensViewProps {
  busy: boolean;
  activeAction?: string | undefined;
  canOpenSnapshot: boolean;
  nativeCollections: readonly NativeCollectionInfo[];
  onGoToConnect: () => void;
  onImportFromFigma: () => void;
  onLoadExample: () => void;
  onOpenSnapshot: () => void;
}

export function renderTokensView(props: TokensViewProps): HTMLElement {
  const totalVariables = props.nativeCollections.reduce((sum, col) => sum + (col.variableCount ?? 0), 0);
  const collectionCount = props.nativeCollections.filter(col => (col.variableCount ?? 0) > 0).length;
  const connectSupporting =
    totalVariables > 0
      ? `Found ${totalVariables} local Figma ${totalVariables === 1 ? 'variable' : 'variables'} in ${collectionCount} ${collectionCount === 1 ? 'collection' : 'collections'}. Connect to an existing Foundry project to adopt them in place.`
      : 'Sync this Figma file with a Foundry project.';

  return el(
    'section',
    { class: 'plugin-section', 'aria-label': 'Tokens' },
    createCard({
      variant: 'outlined',
      headline: 'Connect to Foundry',
      supporting: connectSupporting,
      actions: [createButton({ label: 'Connect', onClick: props.onGoToConnect })],
    }),
    el(
      'section',
      { class: 'plugin-group', 'aria-label': 'Local options' },
      el('h3', { class: 'plugin-section-heading' }, 'Or start locally'),
      createList({
        variant: 'segmented',
        items: [
          ...(totalVariables > 0
            ? [
                createListItem({
                  content: 'Start from Figma variables',
                  leading: figmaIcon(),
                  trailing:
                    props.busy && props.activeAction === 'import-figma'
                      ? createLoading('Importing Figma variables', 0.5)
                      : undefined,
                  supporting: `Import ${totalVariables} local ${totalVariables === 1 ? 'variable' : 'variables'} and adopt them in place.`,
                  disabled: !props.canOpenSnapshot,
                  onClick: props.onImportFromFigma,
                }),
              ]
            : []),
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
