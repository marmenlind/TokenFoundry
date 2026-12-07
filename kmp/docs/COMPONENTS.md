# Material 3 component audit

The React editor is the reference for layout, actions and control variants.
Compose Material 3 supplies component behavior, states and visual tokens. The
port does not maintain a second implementation of those controls.

| Surface | Official implementation | Deliberate customization |
| --- | --- | --- |
| Navigation | NavigationRail, NavigationRailItem, NavigationBar | Existing page order, labels and desktop frame dimensions |
| Actions | Button, OutlinedButton, TextButton, IconButton | Corresponding filled, outlined and text variants; 32 dp editor toolbar actions |
| Standard buttons | ButtonDefaults | Upstream minimum height, icon sizing, icon spacing and padding |
| Menus and selectors | DropdownMenu, DropdownMenuItem, ExposedDropdownMenuBox | Existing command groups, keyboard tips and editor context |
| Project and source search | SearchBarDefaults.InputField | No expanded results surface; existing filtered lists show the results |
| Token search | BasicTextField | Deliberate 34 dp compact editor field and focus/shortcut integration |
| Forms | TextField, Checkbox | Standard Material sizing and states; code fonts for source input |
| Dialogs | BasicAlertDialog, AlertDialogDefaults, Surface | Existing action content; wider source/review dialogs and scrollable editor content |
| Tooltips | TooltipBox, PlainTooltip | Existing action labels |
| Management surfaces | OutlinedCard, Surface, HorizontalDivider | Existing card layout, brand colors and content density |
| Token grid | Compose layout, focus, semantics and text editing | Application-specific spreadsheet behavior, resizing and selection |

Minimum interactive sizing is overridden only around compact toolbar actions,
icon actions and grid checkboxes. Ordinary form controls keep the Material 3
default. The grid retains its single tab stop and explicit arrow-key behavior.

The shared theme uses the existing six brand schemes and bundled Roboto fonts.
Components obtain colors, shapes and typography from MaterialTheme. Material
updates can therefore flow through the dependency without reproducing Forge
CSS or manually maintaining component internals.

The audit covers shared component selection and the main desktop and web
surfaces. It is not a claim that every state has been manually reviewed on all
supported operating systems.
