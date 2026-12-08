import {
  iconArrowRightLeft,
  iconDesktopCloud,
  iconDownload,
  iconPencil,
  iconTrash2,
} from './icons.ts';
import { createDialog } from './overlays.ts';
import {
  clear,
  createButton,
  createCard,
  createIconButton,
  createList,
  createListItem,
  el,
} from './primitives.ts';

export interface SourceSwitchViewProps {
  current: string;
  destination: string;
  dirty: boolean;
  unfinished: number;
  canSave: boolean;
  busy: boolean;
  choose: (mode: 'save' | 'carry' | 'discard') => void;
  cancel: () => void;
  download: () => void;
  reviewForms: () => void;
}

export interface SourceSwitchViewHandle {
  element: HTMLElement;
  update: (props: SourceSwitchViewProps) => void;
  destroy: () => void;
}

export function createSourceSwitchView(initial: SourceSwitchViewProps): SourceSwitchViewHandle {
  let latest = initial;
  let choice: 'save' | 'carry' | 'discard' | undefined;
  let confirmDialog: ReturnType<typeof createDialog> | undefined;
  const container = el('div', { class: 'plugin-stack' });

  function proceed() {
    if (choice === 'discard' && latest.dirty) {
      if (confirmDialog) return;
      confirmDialog = createDialog({
        title: 'Discard edits and switch?',
        description: `Applied source edits and unfinished drafts in this file will be discarded. ${latest.destination} will be loaded.`,
        content: [],
        actions: [
          createButton({
            variant: 'text',
            label: 'Cancel',
            onClick: () => confirmDialog?.close(),
          }),
          createButton({
            color: 'error',
            label: 'Discard and switch',
            onClick: () => {
              confirmDialog?.close();
              latest.choose('discard');
            },
          }),
        ],
        onClose: () => {
          confirmDialog = undefined;
        },
      });
    } else {
      latest.choose(choice ?? 'discard');
    }
  }

  function render() {
    clear(container);
    const bodyContent = [
      latest.dirty
        ? createList({
            variant: 'segmented',
            ariaLabel: 'Pending edits',
            items: [
              createListItem({
                content: 'Save',
                leading: iconDesktopCloud(18),
                disabled: latest.busy || !latest.canSave,
                pressed: choice === 'save',
                selected: choice === 'save',
                supporting: latest.canSave
                  ? `Save applied edits to ${latest.current}, then switch.`
                  : latest.unfinished
                    ? 'Finish the unfinished edits first.'
                    : 'The current source needs a writable Foundry connection.',
                onClick: () => {
                  choice = 'save';
                  render();
                },
              }),
              createListItem({
                content: 'Carry edits',
                leading: iconArrowRightLeft(18),
                disabled: latest.busy,
                pressed: choice === 'carry',
                selected: choice === 'carry',
                supporting: `Carry applied edits and unfinished drafts into ${latest.destination}. Review conflicting definitions first.`,
                onClick: () => {
                  choice = 'carry';
                  render();
                },
              }),
              createListItem({
                content: 'Discard',
                leading: iconTrash2(18),
                disabled: latest.busy,
                pressed: choice === 'discard',
                selected: choice === 'discard',
                supporting: `Discard applied edits and unfinished drafts in this file. Load ${latest.destination}.`,
                onClick: () => {
                  choice = 'discard';
                  render();
                },
              }),
            ],
          })
        : undefined,
      latest.unfinished
        ? createList({
            variant: 'segmented',
            items: [
              createListItem({
                content: `${latest.unfinished} ${latest.unfinished === 1 ? 'unfinished edit' : 'unfinished edits'}`,
                leading: iconPencil(18),
                supporting: 'Finish or reset these drafts before saving or downloading.',
                onClick: () => latest.reviewForms(),
              }),
            ],
          })
        : undefined,
    ];

    container.appendChild(
      createCard({
        as: 'section',
        variant: 'outlined',
        ariaLabel: 'Review source connection',
        headline: `Switch to ${latest.destination}`,
        supporting: `Current source: ${latest.current}`,
        content: bodyContent,
        actions: [
          createIconButton({
            label: 'Download current source',
            icon: iconDownload(18),
            size: 'small',
            disabled: latest.busy || Boolean(latest.unfinished),
            onClick: () => latest.download(),
          }),
          createButton({
            variant: 'text',
            label: 'Cancel',
            disabled: latest.busy,
            onClick: () => latest.cancel(),
          }),
          createButton({
            label: 'Switch',
            disabled: latest.busy || (latest.dirty && !choice),
            onClick: proceed,
          }),
        ],
      }),
    );
  }

  render();

  return {
    element: container,
    update(props: SourceSwitchViewProps) {
      latest = props;
      render();
    },
    destroy() {
      confirmDialog?.close();
    },
  };
}
