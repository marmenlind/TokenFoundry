import { createSelect, createTextField } from './fields.ts';
import { iconArrowLeft, iconFileText, iconPlus, iconTrash2 } from './icons.ts';
import {
  clear,
  createButton,
  createIconButton,
  createList,
  createListItem,
  el,
} from './primitives.ts';
import type { NativeCollectionInfo, NativeMapping, NativeOptions } from '../../integrations/figma/native-mapping.ts';
import { figmaBundle } from '../../integrations/figma/projection.ts';
import { yieldUiSlice } from '../plugin-state.ts';
import { errorMessage, randomUuid } from '../../lib/json.ts';
import { compileResolver, isResolverFile } from '../../lib/resolver.ts';
import type { Workspace } from '../../lib/workspace.ts';

export interface MappingSettingsProps {
  close: () => void;
  initial: NativeOptions | undefined;
  work: Workspace;
  collections: NativeCollectionInfo[];
  busy: boolean;
  hidden?: boolean;
  review: (options: NativeOptions) => void;
}

export interface MappingSettingsHandle {
  element: HTMLElement;
  update: (props: MappingSettingsProps) => void;
}

export function createMappingSettings(initial: MappingSettingsProps): MappingSettingsHandle {
  let latest = initial;
  let mappings: NativeMapping[] = initial.initial?.mappings ?? [];
  let root = initial.initial?.rootFontSize?.toString() ?? '';
  let draft: NativeMapping | undefined;
  let error = '';
  let reviewing = false;

  const section = el('section', { class: 'plugin-mapping-settings', hidden: initial.hidden === true });
  const headerHost = el('div');
  const bodyHost = el('div', { class: 'plugin-mapping-body' });
  const footerHost = el('div');
  section.append(headerHost, bodyHost, footerHost);

  let renderedMode: 'list' | 'draft' | undefined;
  let rootFieldHandle: ReturnType<typeof createTextField> | undefined;

  function commitDraft() {
    if (!draft) return;
    const committed = draft;
    mappings = mappings.some(item => item.id === committed.id)
      ? mappings.map(item => (item.id === committed.id ? committed : item))
      : [...mappings, committed];
    draft = undefined;
    error = '';
    render();
  }

  function renderHeaderAndFooter() {
    const disabled = latest.busy || reviewing;
    clear(headerHost);
    headerHost.appendChild(
      el(
        'header',
        { class: 'plugin-mapping-header' },
        createIconButton({
          label: draft ? 'Back to variable settings' : 'Back to project',
          icon: iconArrowLeft(18),
          size: 'small',
          disabled,
          onClick: () => {
            if (draft) {
              draft = undefined;
              error = '';
              render();
            } else {
              latest.close();
            }
          },
        }),
        el('h2', undefined, draft ? 'Map a context' : 'Figma variables'),
      ),
    );

    clear(footerHost);
    footerHost.appendChild(
      el(
        'footer',
        { class: 'plugin-source-footer', 'data-snackbar-avoid': '' },
        createButton({
          variant: 'text',
          label: 'Cancel',
          disabled,
          onClick: () => {
            if (draft) {
              draft = undefined;
              error = '';
              render();
            } else {
              latest.close();
            }
          },
        }),
        draft
          ? createButton({
              label: 'Done',
              disabled: latest.busy || !draft.collection.name.trim() || !draft.mode.name.trim(),
              onClick: commitDraft,
            })
          : createButton({
              label: 'Review',
              loading: reviewing,
              disabled,
              onClick: () => {
                const size = root.trim() ? Number(root) : undefined;
                if (size !== undefined && (!Number.isFinite(size) || size <= 0)) {
                  error = 'Enter a positive root font size in pixels.';
                  render();
                  return;
                }
                const options: NativeOptions = {
                  ...(size ? { rootFontSize: size } : {}),
                  ...(mappings.length ? { mappings } : {}),
                };
                error = '';
                reviewing = true;
                render();
                void figmaBundle(latest.work, options, { yieldSlice: yieldUiSlice })
                  .then(() => {
                    latest.review(options);
                    return undefined;
                  })
                  .catch((cause: unknown) => {
                    error = errorMessage(cause);
                  })
                  .finally(() => {
                    reviewing = false;
                    render();
                  });
              },
            }),
      ),
    );
  }

  function render() {
    section.hidden = latest.hidden === true;
    renderHeaderAndFooter();

    const resolvers = latest.work.files.filter(isResolverFile).flatMap(file => {
      try {
        return [{ path: file.path, model: compileResolver(file, latest.work.files) }];
      } catch {
        return [];
      }
    });
    const disabled = latest.busy || reviewing;

    if (draft) {
      const activeDraft = draft;
      renderedMode = 'draft';
      rootFieldHandle = undefined;
      const source = resolvers.find(item => item.path === activeDraft.resolver);
      const collection = latest.collections.find(item => item.id === activeDraft.collection.id);

      const fields = el('div', { class: 'plugin-disclosure-fields' });

      const sourceGroup = el(
        'section',
        { class: 'plugin-group' },
        el('h3', { class: 'plugin-section-heading' }, 'Source'),
        createSelect({
          label: 'Variant configuration',
          value: activeDraft.resolver ?? '',
          options: [
            { value: '', label: 'All source files', disabled: resolvers.length > 0 },
            ...resolvers.map(item => ({ value: item.path, label: item.path })),
          ],
          onChange: value => {
            const { resolver, resolverId, inputs, ...rest } = activeDraft;
            void resolver;
            void resolverId;
            void inputs;
            draft = value ? { ...rest, resolver: value, inputs: {} } : rest;
            render();
          },
        }).root,
      );

      if (source) {
        for (const [name, modifier] of source.model.modifiers) {
          const val = activeDraft.inputs?.[name];
          sourceGroup.appendChild(
            createSelect({
              label: name,
              value: typeof val === 'string' ? val : modifier.defaultContext ?? '',
              options: [
                { value: '', label: 'Choose a context', disabled: true },
                ...[...modifier.contexts.keys()].map(context => ({ value: context, label: context })),
              ],
              onChange: nextVal => {
                draft = { ...activeDraft, inputs: { ...activeDraft.inputs, [name]: nextVal } };
                render();
              },
            }).root,
          );
        }
      }

      const destGroup = el(
        'section',
        { class: 'plugin-group' },
        el('h3', { class: 'plugin-section-heading' }, 'Figma destination'),
        createSelect({
          label: 'Collection',
          value: activeDraft.collection.id ?? '',
          options: [
            { value: '', label: 'New collection' },
            ...latest.collections.map(item => ({ value: item.id, label: item.name })),
          ],
          onChange: value => {
            const item = latest.collections.find(candidate => candidate.id === value);
            draft = {
              ...activeDraft,
              collection: item ? { id: item.id, name: item.name } : { name: `${latest.work.name} · Tokens` },
              mode: { name: 'Source' },
            };
            render();
          },
        }).root,
      );

      if (!activeDraft.collection.id) {
        destGroup.appendChild(
          createTextField({
            label: 'Collection name',
            value: activeDraft.collection.name,
            onChange: value => {
              if (!draft) return;
              draft = { ...draft, collection: { name: value } };
              renderHeaderAndFooter();
            },
          }).root,
        );
      }

      if (collection) {
        destGroup.appendChild(
          createSelect({
            label: 'Mode',
            value: activeDraft.mode.id ?? '',
            options: [
              { value: '', label: 'New mode' },
              ...collection.modes.map(mode => ({ value: mode.modeId, label: mode.name })),
            ],
            onChange: value => {
              const mode = collection.modes.find(item => item.modeId === value);
              draft = {
                ...activeDraft,
                mode: mode ? { id: mode.modeId, name: mode.name } : { name: 'Source' },
              };
              render();
            },
          }).root,
        );
      }

      if (!activeDraft.mode.id) {
        destGroup.appendChild(
          createTextField({
            label: 'Mode name',
            value: activeDraft.mode.name,
            onChange: value => {
              if (!draft) return;
              draft = { ...draft, mode: { name: value } };
              renderHeaderAndFooter();
            },
          }).root,
        );
      }

      fields.append(sourceGroup, destGroup);
      clear(bodyHost);
      bodyHost.append(fields);
      if (error) bodyHost.appendChild(el('output', { class: 'copy-small tone-error', role: 'alert' }, error));
      return;
    }

    if (renderedMode !== 'list' || !rootFieldHandle) {
      renderedMode = 'list';
      rootFieldHandle = createTextField({
        label: 'Root font size (px)',
        inputMode: 'decimal',
        value: root,
        disabled,
        supporting: 'Previews rem as Figma pixels. Source values stay in rem.',
        onChange: value => {
          root = value;
        },
      });
    } else {
      rootFieldHandle.input.disabled = disabled;
      if (disabled) rootFieldHandle.root.setAttribute('data-disabled', '');
      else rootFieldHandle.root.removeAttribute('data-disabled');
    }

    clear(bodyHost);
    const listSection = el('div', { class: 'plugin-section' }, rootFieldHandle.root);

    if (mappings.length > 0) {
      listSection.appendChild(
        createList({
          variant: 'segmented',
          actionsLayout: 'inline',
          ariaLabel: 'Context mappings',
          items: mappings.map(mapping =>
            createListItem({
              content: `${mapping.collection.name} · ${mapping.mode.name}`,
              leading: iconFileText(18),
              supporting: [
                mapping.resolver ?? 'All sources',
                ...Object.entries(mapping.inputs ?? {}).map(
                  ([name, value]) =>
                    `${name}: ${
                      typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
                        ? String(value)
                        : JSON.stringify(value)
                    }`,
                ),
              ].join(' · '),
              actions: createIconButton({
                color: 'error',
                label: `Remove ${mapping.mode.name} mapping`,
                icon: iconTrash2(16),
                size: 'xsmall',
                disabled,
                onClick: event => {
                  event.stopPropagation();
                  mappings = mappings.filter(item => item.id !== mapping.id);
                  render();
                },
              }),
              onClick: () => {
                draft = mapping;
                error = '';
                render();
              },
            }),
          ),
        }),
      );
    }

    listSection.appendChild(
      el(
        'div',
        undefined,
        createButton({
          size: 'small',
          variant: 'outlined',
          icon: iconPlus(16),
          label: 'Map a context',
          disabled,
          onClick: () => {
            draft = {
              id: randomUuid(),
              collection: { name: `${latest.work.name} · Tokens` },
              mode: { name: 'Source' },
            };
            error = '';
            render();
          },
        }),
      ),
    );

    bodyHost.append(listSection);
    if (error) bodyHost.appendChild(el('output', { class: 'copy-small tone-error', role: 'alert' }, error));
  }

  render();

  return {
    element: section,
    update(props: MappingSettingsProps) {
      latest = props;
      render();
    },
  };
}
