# Figma authored source editing

Updated 2026-11-30. Scope: the existing plugin, Foundry integration and authored token editing. Commit checkpoints; no push, deployment or Community publication. Documentation stays in this repo's tmp directory.

## Current requirements

- One token browser and editor. Authored source is the editing model; native Figma variables are projections. Do not expose parallel Source and Figma editing workflows.
- Use one pane for navigation: descend dotted token groups, then show their tokens. Search spans the tree. Editing and reference selection share search, navigation, pagination and counts. Keep navigation when returning from an editor.
- Give the list the remaining viewport. Keep search/navigation and pagination anchored. Do not combine a separate tree pane with a token pane in the plugin.
- Use existing Forge components and semantic tokens. Keep fields visibly contained. Type and description are ordinary fields, without a Definition accordion or duplicated title metadata.
- Show Reset only for changed input. Use one reset location. Retain unfinished input, including invalid partial input; remove a retained draft when its value returns to the source.
- Put native collection, mode and unit configuration in Project, as a full view. No settings icon in token search opening a root-font-size modal.
- Keep service connections separate on Foundry's Project page. Use short contextual actions, icons for refresh/menus, and no dividers in the connection cards. Open uses a file-open icon rather than implying every destination is a folder.
- Edit authored DTCG values with the web typed editors and validation, including non-sRGB color, rem, font arrays and composites. Preserve identities, metadata, references, units and exact source values.
- Offer inherited-definition overrides, original-definition editing and restoring an override. Offer reference retargeting, target editing and explicit replacement. Inline Resolver definitions edit their physical source context and preserve other contexts.
- Disclose source-only and approximate projections. Unchanged previews never become canonical values. Review external native preview changes in the authored representation; retain font fallbacks and source units/color space.
- Explicitly map source/Resolver contexts to collections and modes. Store destination IDs and source identity so native collection/mode renames and source renames do not create duplicates. Leave unrelated collections and unconfigured modes intact.
- Reuse compatible native variable IDs. Native types are immutable: review replacements and retain old native IDs, values, aliases and node bindings. Never imply those bindings have been migrated to an incompatible new type.
- Mapping review supports source values or retaining Figma values. Retained native differences remain visible for source review. Reject stale reviews before mutation. Journal mapping writes and resume interrupted operations through a fresh review.
- Preserve pending source edits and device form generations across restart, rejection, cancellation and Undo. Switching source offers Save to the current connected project, Carry edits with three-way source reconciliation, or confirmed Discard. Preserve unfinished input until native application succeeds. Rebase changed definitions through an explicit review. Cancelling a proposed connection revokes its proposed access and retains the prior connection.
- Concept files cannot edit library/source definitions. Validate roles and source/native preimages at native and Worker boundaries.
- Manual JSON changes and patch import/export remain Foundry-only. Preserve the existing plugin snapshot import and JSON changes export scope.

## Implemented checkpoints

- Authored-file proposals, Worker three-way reconciliation, compact retry receipts, source baselines, device form generations and compressed source acknowledgements outside document Undo.
- Shared typed source editor, inheritance/reference actions, source-only values and approximate previews. Inline Resolver edits and newly selected field pointers retain physical locations and other context definitions.
- One source workflow with a shared tree browser/reference picker. Search, pagination and counts are consistent. The editor retains browser location, uses dotted token paths and shows dirty-only Reset. Native settings live in Project. Foundry connection cards have concise actions without their previous action dividers.
- Explicit context/collection/mode mappings, stable destination IDs, per-mode numeric scales, native adoption/replacement review and interrupted mapping journals. Compatible IDs and aliases survive mapping; incompatible old variables remain available to existing bindings.
- Ambiguous existing collections no longer hide or lock the authored source. Source edits are retained until native destinations are reviewed.

## Changes tab, source switching and mapping review

- Changes reviews physical authored definitions, including metadata, composites and inline Resolver contexts, plus full file diffs. Edit returns to the same typed source editor. Token and file Revert validate current preimages and restore original bytes when the last semantic change is reverted. Native-only preview differences have separate source-review and restore actions.
- Removed the parallel native token editor, its color controls, token-form storage protocol, token edit copy import/export and old variable-adoption UI/protocol. Source forms retain unfinished input. Transaction journals, unit recovery, source acknowledgements and server conflict drafts remain because they protect actual data writes.
- Source switches are staged. Cancel leaves the existing connection, source, variable IDs/values and unfinished input intact, and revokes only the proposed capability. Save finishes current cloud persistence first. Carry uses three-way source reconciliation and preserves destination identity; changed retained forms require an explicit current-definition review. Discard requires confirmation. The old connection is retired and staged forms are changed only after successful native application.
- Every explicit source switch reviews native mappings. Mapping review uses the shared tree, search and pagination, shows per-mode source/native values and compatible candidates, supports Keep Figma, and identifies unmapped modes and incompatible retained native bindings. Stale source/native reviews reject before mutation. Interrupted offline switches preserve their disconnected destination through restart.

## Evidence and boundaries

- Compiler, scoped strict lint and web/plugin builds pass. Focused controller, source-editing and source-form tests cover this checkpoint; browser tests remain outside Actions.
- Focused controller/source cases cover source-only changes, canonical previews, stale writes, role rejection, restart/Undo, two contexts sharing native IDs and aliases across modes, retained native values, collection/mode renames, type replacement cancellation and stale review, interrupted mapping recovery and ambiguous existing collections.
- The isolated built-plugin UI + compiled native controller + real Worker handlers exercise group navigation, reference pagination/cancellation and focus return, dirty/reset state, rem editing/review/cancellation, source sync, unit configuration, native pixel edits reviewed back to rem, exact cloud source values and stable compatible native IDs. This checkpoint additionally exercises authored metadata/font changes and Revert; staged connection cancellation and capability revocation; Carry with retained-form rebase; Save-before-switch to the correct project; Discard confirmation and mapping cancellation; successful offline switching; selecting another native candidate with Keep Figma; and extra-mode disclosure. Canonical source values are checked directly in Worker storage.
- Earlier project/Git workflow evidence is unchanged; unrelated web/Git browser suites were not rerun for this plugin change. No new persistent browser cases or Actions jobs were added. The local verification harness is tmp/verify-source-editing.mjs.
- Screenshots reviewed at plugin widths 520 and 360 and web widths 1280 and 650. Review artifacts are in tmp/source-editing-review. Local web review: http://127.0.0.1:4351/.
- Live Figma MCP read earlier in this task found 682 playground variables in one single-mode collection; its sampled existing IDs/aliases matched the prior playground. The updated plugin build has not been executed in the actual Figma UI by the agent. Controller/Worker/browser harness evidence is separate from live native evidence.
- Unconfigured native modes are preserved, not silently treated as additional authored contexts. Source-only composites have no native variable representation. A native variable cannot change its type while retaining its ID; old bindings remain on the retained old variable.
