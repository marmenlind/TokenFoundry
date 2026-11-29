# dtcg-patch-consolidation-1

Status: implemented with the revised format decision. Updated 2026-11-30.

The import/export additions are scoped to Foundry web. The user explicitly chose to keep the plugin's snapshot import and JSON changes export for now.

- Keep the structured JSON value-change format used by Figma synchronization. Provide matching import/export actions and retain its explicit before/after semantics.
- Use ordinary DTCG sources for token imports and updates. Same-path imports offer Merge tokens, Skip or another path. Merge compares definitions and requires explicit choices for differing existing definitions. Missing tokens and metadata remain intact; a subset does not delete anything.
- Use .patch for explicitly exchanging changes against a prior version. Import and export unified patches, preserving source text and checking the patch's context without fuzzy matching. Reconcile with current edits against the matching saved baseline when available.
- Preserve full project/source downloads. A patch is not a self-contained project or backup.
- Keep structured internal Figma/cloud protocols separate from the formats users manage manually.
- Never infer intentional deletion from an incomplete token subset. Use a known common baseline for three-way reconciliation when available; otherwise show the differences and require explicit choices.

The current project/cloud/Figma terminology, ownership, access expiry and folder disconnection questions are a separate lifecycle discussion.

## Format actions

| Format | Import | Export |
| --- | --- | --- |
| DTCG source JSON | Add tokens, including reviewed definition merging | Export token JSON or individual source downloads; complete project ZIP for multiple sources |
| JSON value changes | Import token changes; linked JSON changes use the same reconciliation | Export JSON changes (.json), named token-proposal.json, matching the plugin's existing download format |
| Unified patch | Import token changes accepts .patch files and previews the result | Export patch (.patch), named token-changes.patch |
| Project ZIP | Open project | Download project |

JSON changes carry value updates to existing tokens. Export rejects source, metadata, creation/deletion or structural work it cannot represent and directs the user to patches. The existing JSON Figma/cloud protocol and plugin JSON download remain unchanged; this does not add patch or proposal-file imports to the native plugin. Offline Figma snapshots remain a separate source-preserving transfer workflow.

For JSON changes, the supplied old value is the comparison baseline. Conflicting current values need explicit choices; already-applied values are unchanged. DTCG subsets have no asserted common baseline and never acquire deletion semantics. Patch imports use known matching source text; unmatched patches require the matching source version instead of guessed hunk application. Binary/mode changes, escaping paths, repeated file targets, invalid project membership and removal/movement of the manifest are rejected. New files and renames cannot silently overwrite an occupied target. Reviewed choices are tied to the displayed definitions and become stale when those definitions change.

## Verification

- Five focused data cases and nine existing project cases passed. They cover value/protocol round trips, aliases, omitted definitions, unknown extension data, stable source IDs, source bytes/BOM/line endings, stale choices, concurrent values, independent local changes, file creation/deletion/rename, occupied destinations, unsafe paths and refusing lossy JSON exports.
- Extended two existing browser workflows without increasing the seven-case budget. Both passed together in 12.7 seconds: DTCG import/edit/close/resume and portable ZIP plus JSON/patch export/import. The latter checks that opening the preview does not mutate browser storage and that applying it changes the expected source only. No full or unrelated browser suite ran; Actions remains browser-free.
- A disposable real Git repository accepted a Foundry patch through git apply --check and git apply with exact source bytes. Foundry imported that repository's actual git diff with exact bytes as well.
- Strict app/plugin type checks, source conventions and typed lint passed. Native Figma execution was not rerun; the existing protocol is exercised through its actual projection/review model.
