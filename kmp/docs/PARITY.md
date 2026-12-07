# Port acceptance specification

The existing editor is the reference for workflows, actions, keyboard behavior,
layout, density, and branding. The KMP editor targets JVM desktop and Kotlin/Wasm
web with shared Compose UI and official Material 3 components.

Visual acceptance is qualitative. The earlier 95 percent figure expressed an
expectation of close parity, rather than a pixel similarity threshold. Choose
the corresponding official component and variant, and let its supported
appearance, interaction states, accessibility, and motion follow upstream
updates. Keep custom UI for the editor grid, application-specific combinations,
and deliberate compact input/search treatments. Document overrides rather than
reproducing Forge internals in Compose.

Functional parity preserves user intent and data guarantees. Platform-specific
paths may improve a workflow: desktop uses local drafts and direct folder
saves, while web retains browser storage, downloads, and supported folder
access. Local draft recovery, saving project files, and exporting portable
copies are distinct operations. Native file access keeps the existing review,
conflict, and input-preservation guarantees.

The Figma plugin UI port is deferred. Its protocol and the editor's Figma
integration remain in scope.

The port lives in this repository. `lib/`, the pure integration modules, and
the Cloudflare Worker remain shared source. A small JSON adapter bundles the
domain engine for the browser and GraalJS on JVM. There is no embedded React
app or WebView on desktop. New UI, interaction state, platform adapters, and
contract clients are Kotlin. This deliberately retains the tested domain
implementation rather than claiming that those modules have been rewritten.

## Required behavior

| ID | Contract | Evidence required |
| --- | --- | --- |
| SRC-01 | Open JSON/token files, local folders, portable projects and recovery files. Preserve source paths and exact bytes until edited. | Domain adapter tests and platform file tests |
| SRC-02 | Preserve BOM, CRLF, indentation, references, metadata and unknown extensions through edits, saves and exports. | Original round-trip tests plus JVM adapter tests |
| SRC-03 | Save only after reviewing combined changes. Re-read disk preimages before overwriting. Review external conflicts. | File conflict tests and UI workflow |
| DESK-01 | First desktop Save chooses a folder, reviews changes before writing, and reuses the saved destination. Canceling the picker or review preserves the draft without an export. Edits made during a write remain unsaved against the written checkpoint. | Desktop filesystem workflow and controller concurrency tests |
| DESK-02 | Reopen recent folders as their existing drafts. Observe external changes without applying them, recheck disk before accepting a review, and retain drafts when folders disappear. | Shared lifecycle tests, native WatchService tests and desktop inspection |
| REC-02 | Persist pending reviews and open forms. Restoring never applies or saves; explicit input removal preserves applied source changes. | Shared controller tests and browser reload workflow |
| DTCG-01 | All 13 token types, 14 color spaces, aliases, JSON Pointers, group inheritance and root tokens. | Existing conformance suite through the bundled engine |
| DTCG-02 | Keep invalid sources repairable. Show file/path/field diagnostics and source access. | Adapter and UI tests |
| EDIT-01 | Create, edit, duplicate, move, rename, delete, copy/paste, bulk edit, metadata, source-file operations and reference repair. | Review tests and command/UI assertions |
| EDIT-02 | Workspace-scoped transactional undo/redo; cancelled review leaves sources and history unchanged. | Shared Kotlin state tests |
| VAR-01 | Resolver authoring, contexts/defaults/order, winning origins, comparisons, authored and resolved exports. | Resolver tests and UI assertions |
| REC-01 | Retain pending forms and drafts across navigation/restart; failed storage retains downloadable work. Stale clients cannot overwrite newer recovery. | Recovery contract tests on both adapters |
| GIT-01 | Existing session/auth, repository open, reviewed proposal, one continuing PR, moved-base reconciliation and explicit conflicts. | Worker contract tests and local integration tests |
| FIG-01 | Pair with existing plugin, sync shared draft, inspect incoming changes, retain sources and metadata, explicit conflict choices. | Worker contract tests and local integration tests |
| KEY-01 | Grid arrows, command+arrows, Home/End, command+Home/End, Shift range selection, Space toggle, command+A. | Shared reducer tests and real keyboard UI tests |
| KEY-02 | Enter/F2 edit, Escape cancel, Enter/Tab commit and advance, Shift reverses advance. Failed validation retains input and focus. | Shared reducer and UI tests |
| KEY-03 | Command+S review/save, command+Shift+S workspace, undo/redo, copy/cut/paste, Delete, context-menu keys and Alt key tips. | Shortcut dispatch and UI tests |
| KEY-04 | Select-all is a separate tab stop before the roving table body. Shift+Tab reaches it from the body; Space toggles mixed, checked and unchecked states without replacing the focused control. Tab returns to the body, and Tab from the body exits the table. Dialog/menu dismissal restores invoking focus. Text inputs retain native shortcuts and IME. | Compose UI tests on desktop and browser |
| KEY-07 | Lists, including Groups and the group pickers, follow the [list accessibility contract](LIST_ACCESSIBILITY.md): selected/first entry for single-action lists, first-action entry for multi-action lists, primary and secondary actions in arrow order, wrap, explicit activation, and Tab exit. Arrows retain the working view, search, destination and pending input. Selection and focus have separate indicators. | Rendered native key-sequence tests, visual focus assertion, packaged JVM inspection and browser workflows |
| UI-01 | Tokens, Variants, Workspace, Changes and Figma navigation; project lifecycle, filters, inspector, pane/column sizing, light/dark themes. | UI assertions and rendered inspection |

## Component and interaction acceptance

| ID | Contract | Evidence |
| --- | --- | --- |
| UI-02 | Projects and Open project use official segmented list items. Open has Files, Folder and GitHub repository, with leading icons. Local and hosted projects share search and pagination. Downloads belong to expanded individual copies. | Browser project-list assertions and paired screenshots |
| UI-03 | Value and JSON form a dense, connected toggle group. Link token is a separate action. Colors expose named channels, none toggles, optional opacity, color-space conversion with undo, and hex. Opening the sheet or switching format preserves exact coordinates. Linking a different color space converts the coordinates and preserves opacity. | Shared precision/picker tests, JVM inspector tests, browser color workflow |
| UI-04 | Link token uses an outlined search field, hierarchical groups and dense results with display values and color previews. Whole-token and compatible subfield links retain cycle/type restrictions. Literal entry preserves other composite fields. | Shared domain tests, native dialog capture, browser field-reference workflow |
| UI-05 | Both pane handles accumulate pointer movement, support keyboard resizing and retain preferred widths. Toolbars wrap and stay within the main pane. Selected rail symbols use their filled paths; unselected symbols use outlined paths. | JVM resize tests, browser narrow-workspace assertions and screenshots |
| UI-06 | Inline literal colors expose a picker and link action. A picker update preserves color space, alpha and extensions. Closing it restores inline keyboard focus; commit and undo retain normal grid behavior. | Shared conversion tests and browser picker/undo workflow |
| UI-07 | Plain cell clicks check the row, command-click toggles, and row menus retain a selected multi-row set. Partial selection uses the official indeterminate checkbox. Grid text stays on one dense row and bulk actions follow checked rows. | Desktop mouse/checkbox tests and browser selection assertions |
| GIT-02 | Sign-in is visible on Projects and the GitHub workspace card. Native uses the existing Worker browser/loopback flow and persists the validated session per backend. Browser cookie sign-in refreshes session state without requiring a bearer token. Cancellation closes pending work. Session discovery normalizes the actual Worker login/repositories response and maps HTTP 401/403 to signed-out/forbidden; credentials stay scoped to their backend. | Native loopback/session tests, shared auth tests and browser sign-in assertions |
| SYNC-01 | Project rows show available locations and status lights. The workspace footer shows local, folder, cloud, GitHub and Figma status with accessible text and tooltips. GitHub/Figma status derives from the existing shared functions. | Browser status assertions and shared status adapter |
| KEY-05 | Alt shows visible badges for the original destinations and commands. C focuses token controls; D focuses the inspector close action; closing restores the invoking details control. Reference results and connected choices support arrows and Home/End. | Rendered JVM keyboard tests and browser Alt/reference tests |
| UI-08 | Inline fields keep the 40 dp grid row height. Clicking another cell commits valid input once and moves the active cell on that first press, including another column in a renamed row. Renames retain the checked token and selection anchor. Invalid input retains its original cell and focus; Escape cancels immediately. Toolbar emphasis follows the active editable column. | JVM pointer/focus/geometry tests and browser handoff/undo assertions |
| UI-09 | Single-line form controls use a consistent 48 dp height. Read-only selects, including token type, units and color space, use full outlines and a toned container. Groups show a pane focus outline during keyboard navigation, and omit it for pointer focus. The table footer has a persistent divider. | Rendered JVM geometry and focus-outline pixel assertions; browser footer assertion |
| UI-10 | Move uses a bounded, expandable destination tree with Top level, a separate source path, and a destination summary. Normal moves keep names and infer the destination source from the graph. The unchanged destination disables Review move; changes remain unapplied until review is accepted. Type changes show the current type or counts for mixed selections. | JVM tree/review/reference tests and browser move/mixed-type workflow |
| KEY-06 | Alt access keys have workspace, toolbar and menu layers. Menus transfer focus to their first enabled item; mnemonics, arrows, Enter, Escape and Tab work through subsequent steps. Escape returns to workspace hints, Tab leaves the menu, and pointer down dismisses hints. Browser Alt activation survives popup/dialog keyboard-owner changes. | Complete rendered JVM and browser key sequences, including dialog cancellation and repeated activation |
| UI-11 | Use the official Material 3 inset-focus-ring theme for interactive controls. Header select-all remains the same tri-state checkbox across state changes; row controls remain outside the roving body tab order. | Native focus/image assertions and browser mixed/all/none keyboard workflow |
| UI-12 | References, direct consumers and downstream consumers share the same counted section and arrow-action pattern. Authored field-link details remain available; unavailable targets cannot be activated. Token metadata edits only deprecation and extensions, preserving value, type, description and source. | Native navigation/source assertions and browser metadata review workflow |
| UI-13 | Enter a value opens a modal. Opening and cancellation preserve the alias and source bytes; confirmation changes the inspector draft and returns focus to its value actions. | Native focus/cancellation assertions and browser literal-entry workflow |
| UI-14 | Notifications use the Material 3 SnackbarHost, native dismiss action and short duration. Desktop width is bounded at 560 dp. Dismissal and expiry clear the displayed controller message. | Native rendered capture/width/dismiss assertions and browser real-copy notification/expiry workflow |

## Verification

Run shared contracts on JVM and Chromium, desktop UI/file/auth tests, and the
Playwright workflows listed in `kmp/README.md`. The domain bundle retains the
original token, resolver, clipboard, archive, merge and Worker contracts.
Material 3 is pinned explicitly to 1.13.0; the Compose plugin's older default
Material dependency does not provide the connected controls used here.

Rendered native inspector and reference-dialog captures are written to
`kmp/app/build/parity`. Browser workflows capture the project chooser, open
routes, color sheet, inline picker, wrapped toolbar and visible key tips.
Paired reference checks record both implementations at the same viewport. Both browser suites accept `FOUNDRY_KMP_TEST_ORIGIN` to check a packaged build.
Frame bounds and screenshots support inspection; they do not prove all visual
states match. Source and keyboard assertions establish the tested workflows.

GitHub and Figma write-path tests use the actual Worker handlers with isolated
stores and fixture transports. The native auth test launches an injected browser
opener and delivers a callback to the real loopback listener. It does not sign
in to a live GitHub account. Live OAuth, real Figma documents, assistive
technology, installed IMEs, Firefox, and macOS/Linux packages remain separate
verification work.

## Latest checks — 7 December 2026

The group-focus change passed 136 JVM tests, including 78 shared tests and 58 desktop UI,
filesystem, watcher and native-auth tests. All 78 shared tests also pass in
Chromium. Native sign-in validation uses the Worker's actual login/repositories
payload shape, rather than a synthetic connected-state response. Separate
browser tests run session discovery and repository saves through the Worker.

The packaged Windows executable passes its runtime check with 17 tokens across
all 13 DTCG types. The group-focus production run passed 50 browser workflows;
the remaining field-reference workflow passed after updating its expected role
from radio to option. All four paired-reference checks passed. The packaged JVM
app was also inspected with an isolated project: arrows focused the disclosure
button and next group without switching the view; Enter activated that group.
The row-layout follow-up passed all five group UI tests, including aligned row
bounds, a chevron inside the shared row, independent action focus, and retained
pending input. Its rendered preview shows the requested layout without an added
checkmark. Both platform outputs were rebuilt.
The checkbox focus follow-up reruns the JVM suite, packaged runtime check, and
both production-browser checkbox keyboard workflows. Its visual regression
checks preserve the checkbox outline and state mark under focus for unchecked,
mixed, and checked states in both themes.
These cover the reported workflows, not every manual state. The KMP TypeScript
check and the existing Worker auth/proposal contract test also pass.

## Contest context

The author developed the web proof of concept for this contest with KMP planned
from the beginning. Keep that history accurate in submission documentation.
The original web app remains independently runnable. Contest submission,
publishing, and the personal essay are separate from implementing the port.
