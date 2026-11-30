# Figma source editing and native mappings

2026-11-30. Implement all of the source-editing, inheritance/reference, preview and mapping work requested in this conversation. Keep Forge unchanged. Commit reviewable checkpoints. No push, deployment or Community publication.

## Required behavior

- Edit authored DTCG values through the same typed editors and validation as Foundry web, including non-sRGB colors, rem, font arrays and composites. Display invalid/unresolved tokens so they can be repaired. Preserve source identity, metadata, references, precision and units.
- Show the authored definition and its origin. Inherited definitions offer Create override and Edit original. Existing overrides edit normally and offer Restore inherited value. References offer changing the target, editing the target and explicitly replacing the reference with a literal. Never flatten a reference implicitly.
- Separate editable source data from native projection status: exact, approximate or source-only. Project colors for display while retaining the authored color space. Rem projection requires an explicitly configured base; retain rem in the source. Source edits never adopt an approximate native value as the canonical value merely because it was rendered.
- Native edits to approximate mappings are reviewed using the source representation and defined conversion rules. Unchanged native previews retain the exact original source. Unrepresentable conversions retain the source and require a source edit.
- Persist pending source edits and unfinished source forms on the device/file. Reopen, interrupted writes, stale responses, remote changes, cancellation and source switching must preserve user work. Use the existing sync access, transaction and reconciliation safeguards.
- Explicitly map source/Resolver contexts to Figma collections and modes. Keep canonical files intact. Multiple existing collections/modes must not block source editing. Mapping changes show affected variables and aliases before application.
- Native type replacements require explicit binding review. Preserve variable IDs when the type is compatible; migrate and verify aliases and node bindings when replacement is necessary. Cancel leaves native data unchanged.
- Concept files remain read-only for source/library edits. Validate role, capability and source baseline at the Worker and native boundary. Do not rely on disabled UI alone.
- Keep JSON change-file import/export consistent with the shared protocol. Preserve the Foundry-only scope for manual patch and change-file import/export; do not add native plugin file-format controls as an incidental feature.

## Implementation order and evidence

1. Source edit/projection model and protocol, persistence and reconciliation.
2. Shared typed source editor with inheritance and reference actions.
3. Approximate previews and reviewed native conversions.
4. Explicit multi-collection/mode mapping and safe type migration.
5. Focused controller/Worker checks and real playground verification, reporting native and simulated evidence separately.

Status: in progress. Do not treat this document as implementation evidence.

### Source-editing checkpoint

Implemented authored definition editors using Foundry's typed controls, inheritance and reference actions, exact-file source proposals, Worker conflict review, compact retry receipts, native-file source baselines, device form generations and compressed source acknowledgements outside document Undo. JSON change-file export now falls back to lossless authored-file changes for metadata and structural work.

Verified: 55 focused Node/controller cases (about four seconds), compiler and scoped strict lint, plugin build, and isolated built-plugin UI + compiled native-controller harness + real Worker handlers. The browser check edited a rem value, cancelled review, applied it, verified canonical cloud data and preserved native variable IDs. No browser tests were added to Actions or the seven-case suite.

Live MCP read on 2026-11-30: the playground currently contains 682 variables in one single-mode collection. Its first 21 variables and alias IDs match the earlier playground identities. The new development plugin build has not yet been exercised in the actual Figma UI; the harness is separate evidence.

Still in progress: approximate projections and reviewed reverse conversion; explicit collections/modes/context mapping; reviewed native type replacement; source-switch disposition and further interruption/concurrent-form checks. Source edits currently retain incompatible native mappings until that migration work is implemented. Do not describe the whole request as complete.

### Preview checkpoint

Added approximate sRGB previews for other DTCG color spaces, first-font previews for font arrays, and rem previews with an explicitly configured root font size. The source list distinguishes exact mappings, approximate previews and source-only values. Native edits to approximate previews have an explicit source-review action. Color review converts back to the authored color space; font review retains fallback families; rem review retains rem units. No preview is adopted as source merely by importing it. Mapping configuration has an Apply/Cancel review and is stored in the native snapshot, outside canonical token files.

Focused source/controller checks cover unchanged source preservation, reverse conversion and a 20px rem base through native pixel edits and source review. The built UI/controller/Worker rem workflow still passes. Multi-collection/mode mapping, native type replacement, and actual updated-plugin execution in Figma remain outstanding.

### UI correction after user review

Replaced plugin view-switch buttons with the existing Forge Tabs component, exposed through the React adapter in TokenCatalog commit a2e0a62 and installed as 0.3.36. Anchored search and pagination around the scrolling source list. Moved per-token actions to a contextual menu. The editor separates path, token name and source origin; keeps typed values in a clear section; puts type/description under Definition; anchors review/reset actions; and retains input when switching tabs. Removed the app's broad fieldset reset, which had erased Forge field outlines. Semantic group resets now exclude Forge outline elements.

Web project connections are separate service cards with icons, compact refresh actions and secondary menus. Source-file creation is in the list header and pagination uses icon controls. Projects has Open/Create entry points; Open presents Files, Folder and GitHub as location rows. The GitHub dialog lives outside the closing chooser and returns focus to Open.

Verified with compiler, scoped strict lint, web/plugin builds, the existing create/import/resume browser workflow and Git save/update/merge browser workflow. The isolated plugin UI/controller/Worker check covers tab keyboard selection, retained forms, rem edit cancellation/application and preserved native IDs. Screenshots reviewed at plugin widths 520 and 360 and web widths 1280 and 650. No browser cases were added to CI or the seven-case suite. The local web preview is http://127.0.0.1:4351/.

The larger source-editing request is still in progress. Multi-collection/mode/context mapping and explicit native type migration remain outstanding; the UI checkpoint does not claim those features are complete.
