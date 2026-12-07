# List accessibility contract

Follow the [Material 3 list accessibility specification](https://m3.material.io/components/lists/accessibility)
on JVM and Wasm. Official Material controls provide roles, activation, enabled
states, focus feedback, and selection indicators. `MaterialActionList` supplies
the composite focus traversal that Compose's layout containers do not supply.
Unclipped layout coordinates preserve action order when rows scroll out of view.
The browser keyboard bridge dispatches to the same focused list during scene
focus transfers. Native menus suspend that routing, and leaving a list for a
text field releases it. Recent-folder rows keep the editor's compact density
with an official list item constrained to a 48 dp primary action.

## Keyboard sequences

| Input | Required result |
| --- | --- |
| Tab or Shift+Tab into a single-action selection list | Focus the selected item, or the first enabled item if none is selected on the current page. For multiple selections, use the first selected item. |
| Tab or Shift+Tab into a multi-action list | Focus the first enabled action, including when a later row has a selection. |
| Down or Right | Focus the next enabled action, including secondary actions, then the next row's first action. Wrap after the last action. |
| Up or Left | Reverse that sequence, including wrapping to the final action. |
| Home or End | Focus the first or last enabled action on the current page. |
| Enter or Space | Invoke the focused control's primary action on release. Held-key repeats do not repeat activation. Moving focus alone never changes selection. |
| Tab or Shift+Tab from an action | Leave the list for the following or preceding component. |
| Tab in a row action menu | Close the menu and leave the list; Shift+Tab leaves in the other direction. |
| Escape in a row action menu | Close the menu and restore its invoking secondary action. Further arrows continue through the list. |
| Cancel a row dialog | Restore its invoking action on both platforms. |

A multi-action row has a primary control and sibling secondary controls. The
whole row is not a selectable parent of those controls. Selection in the token
picker has a radio indicator; color is supplementary. Labels retain visible
titles and supporting content, and secondary actions identify their project,
file, token, or device.

In the link picker, Enter or Space selects a compatible value or opens its
fields. The Link token button or Ctrl/⌘+Enter confirms the explicit selection.
Search Down enters the results without selecting. Single-action results use
the selected result on entry; results with secondary field actions enter at
the first action. Pagination bounds each results list to its visible
page; page controls remain separate Tab stops.

## Surfaces

| Surface | Actions covered |
| --- | --- |
| Groups, link-picker groups, and move destinations | Focus rows, activate a group, explicitly expand/collapse from secondary buttons |
| Projects and expanded copies | Open, expand, copy menu, export, remove |
| Open project | Files, Folder, GitHub repository |
| Recent folders | Open, reveal when supported, remove |
| Project source files | Edit source, source action menu |
| Unfinished input | Resume, remove |
| Saved Figma review input and incoming proposals | Review, remove saved input |
| Changed tokens and source files | Revert token, discard file changes |
| Linked Figma files and devices | Review, reconnect, revoke, unlink |
| Token sets and variant dimensions | Edit, set action menu |
| Override order | Edit, move up/down, remove; disabled boundary moves are skipped |
| Variant setup shared sources | Individually labeled checkboxes |
| Variant comparison | Jump to compared token |
| Inspector origins and relationships | Open source, jump to referenced or consuming token |
| Workspace issues and token action dialog | Open source, jump to token, token commands |
| Context impact and combined source disclosures | Expand/collapse; detail widgets retain their own traversal |
| Reference results and token fields | Select compatible value, browse compatible fields |

Group lists retain indentation and explicit expand/collapse buttons. Their
individual actions receive focus using the same M3 list keys. Arrows do not
change the active workspace, clear a search, or choose a destination. The token
grid retains its separate header checkbox and roving cell contract. Native
menus, navigation components, toggle groups, and form fields retain their own
keyboard behavior. Repeated editable form fields and read-only review tables
are not converted into action lists.

Group rows keep the existing selection fill without an added checkmark, as
requested. The primary action and chevron share one visual container while
remaining separate focus targets. Only the contents of child rows are indented;
their backgrounds and focus bounds stay aligned with the other rows.

Pure selection lists expose listbox/option semantics on web, with labels that
describe single or multiple selection. Compose continues to own the controls,
focus and activation; the platform bridge adapts the generated DOM roles and
selection states. Mixed action lists keep their individual action controls.

Home/End, activation on release, held-key suppression, and menu/dialog focus
restoration are application behavior beyond what this M3 page specifies.
The page's Tab table does not assign an explicit Shift+Tab entry rule.

## Verification

`MaterialListUiTest` dispatches real key down/up events to rendered controls.
It checks selected and first-item entry, both arrow directions, wrapping,
disabled secondary actions, activation, Tab exit/reentry, menu restoration and Tab exit,
expansion, filtering, empty lists, collection metadata, editable disclosure details, and entry/Home/End/arrow navigation through clipped rows.

`ListSurfaceUiTest` checks full sequences on the application surfaces: Projects,
Open project, source files, recent folders, saved input, reference selection,
variant sets and overrides, shared source checkboxes, changes, Figma devices,
and token relationships. Assertions cover actual focus, selection, the invoked
operation, source preservation, continued navigation after removal, and focus retention when invalid inline input blocks a pointer action.

The Playwright workflows send physical browser keyboard events through the
Wasm app. They check route activation after traversal and wrapping, secondary
menu dismissal, project-dialog cancellation followed by navigation, explicit
reference selection, field linking, confirmation, and held-key activation without repeated toggles. Browser Canvas focus is
distinct from semantic DOM focus, so browser assertions use activation and
selection outcomes; native tests assert every intermediate focused control.

The existing grid, menu/key-tip, inspector, domain, and platform suites remain
regression checks. Automated checks do not substitute for a screen-reader audit.

`GroupNavigationUiTest` verifies real focus on workspace rows and disclosure
buttons, visible item focus feedback, wrap, explicit activation, and retention
of the active view, grid state, pending inspector input and invalid inline input.
It also verifies that link-picker group navigation keeps search/results and
move navigation keeps the destination until activation. Browser workflows
exercise the same sequences and assert generated listbox/option states.
