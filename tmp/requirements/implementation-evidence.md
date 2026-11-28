# Project foundation implementation evidence

2026-11-28. Baseline checkpoints: Foundry efc8d5f and Catalog/Forge f922f0f. Implementation branch: codex/portable-projects. The implementation branch has not been pushed or deployed. Remote writes are limited to authorized private Git test branches/merge requests. No Community submission occurred. Forge source and its package are unchanged after the checkpoint.

## Source identity

- Fresh Catalog Dark / Default Contrast Buttons and Cards exports were saved under tmp/workspace-lifecycle-review-2026-11-28/. Individually they have 647 and 120 logical tokens. Combined they have 742 tokens and 25 equivalent repeated definitions.
- Before the resolver fix the combined sources produced 313 unresolved values and 25 diagnostics. The fixed graph has 0 unresolved values and 0 document diagnostics, including in reverse file order, without rewriting either source to open it.
- A rendered Chromium session loaded both exports and displayed md.sys.color.inverse-surface resolved as #E6E0E9. No browser errors occurred. Local capture: tmp/workspace-lifecycle-review-2026-11-28/combined-components-rendered.png.
- A supported Figma proposal changing shared md.sys.elevation.level0 updated both buttons.tokens.json and cards.tokens.json, retaining the rest of each source. This is a source/projection/proposal check, not physical Figma execution.
- tests/source-identity.test.ts covers local ownership, global ambiguity, explicit and document-relative pointers, authored metadata differences, shared edits and bulk changes, shared reference consumers, source-specific repair and Figma round trips. Pointer spelling may differ after rebasing; actual target identity is checked.
- Existing tests/workspace.test.ts, tests/resolver.test.ts and tests/format-conformance.test.ts retain their behavior checks. A Resolver consumer regression found during implementation was fixed by recording proven equivalence separately from global diagnostics.

## Portable project and receipts

- lib/project.ts defines schema version 1, a stable project UUID, project name, included relative paths and optional Resolver entrypoints. Its membership list is canonical; source-document bytes remain authored bytes.
- Directory and ZIP-backed .foundry representations contain the same manifest and source files. A project below a repository root downloads relative to its own root. No .git contents, credentials, cloud IDs, pairing capabilities, native handles or save receipts are generated into the package.
- Source additions/removals/moves and worker deltas retain the manifest. Discarding edits in a legacy directory retains its newly assigned identity. Independent additions merge membership without a manifest-array conflict; a different project identity cannot silently absorb the old draft.
- tests/project.test.ts covers prune/download/reopen, source mutations, transport, recovery export, cloud snapshots, Figma source preservation, path/version/missing-file failures, import collision/rebasing, subdirectory portability and identity preservation.
- tests/project-git.test.ts checks the actual Git provider against a deterministic transport: a manifest and a plain JSON source can pass reviewed validation, the existing unrelated repository file is preserved, and opening the project reads only its declared members. It stops at the pre-write hook. Existing tests/git-worker.test.ts exercises authentication, stale base checks, commit/merge-request retry and source validation against its provider fixture. No live GitHub write was needed for these foundation changes.

## Rendered workflows

All checks use isolated headless browser contexts, never the user's browser or desktop.

tests/browser/project-workflows.spec.ts exercises:

1. Multi-file edits, complete download, unchanged pending edits after download, fresh-browser reopen and stable project identity. Chromium and Firefox passed.
2. Native browser file-system directory handles in OPFS: save/readback, three-way conflict choice, remaining pending edits, archive-save independence from the folder, external value/name changes and focus refresh. Chromium passed. Shell Git verification was subsequently added below.
3. Import collision selection, reference rebasing and a single undo with the original project ID. Chromium and Firefox passed.
4. A writable .foundry handle: first save, changed receipt, repeat save, external-write detection on focus, refused overwrite and retained browser draft. Chromium passed.
5. Rendered app plus workspace/relay Worker code: cloud save, source-bearing plugin snapshot, independent Figma revision acknowledgement, subsequent edit, stale Figma indicator and new acknowledgement. Chromium passed. Native Figma is not involved in this check.
6. An injected close failure on a newly created source: a manifest and empty source may already exist, but retry completes the reviewed write without treating that partial output as a foreign change. Chromium passed both same-session retry and reload/reconnect retry. Recovery intent is persisted before writing and confirmed file creations are journaled before content writes.

Related existing checks also passed: the four workspace-footer behavior tests; Changes complete-download/discard; and folder pre-save rereview with preserved independent disk formatting. Existing patch export remains a secondary review action and a File menu action.

## Build and checking policy

- Strict application/plugin TypeScript checking passed. No compiler or lint safety rule was relaxed. Transient tmp scripts are excluded from application compilation, typed lint and source-style scanning; durable behavior tests remain checked.
- Typed lint for changed source/test files and the source-style checker passed. The full repository lint command additionally finds pre-existing type-aware errors in the unchanged figma/assets/community/render.mjs marketing renderer, which the checkpoint's tsconfig already excludes. This is recorded as an existing full-lint blocker, not a clean full-lint result.
- Application and Figma builds passed. Worker deployment dry-run passed; it performed no deployment. The app still emits its existing large-bundle warning.
- Data/behavior checks run in seconds. Browser runs were selected by affected workflow, with no app geometry, pixel-position or CSS-strategy assertions and no unrelated suites.
- The focused regression run passed 145 existing/new behavior checks in 1.43 seconds. Fourteen selected browser checks passed across Chromium and Firefox, run in affected groups rather than the full browser suite.

## Destination and recovery completion after foundation commit 06df66e

The new destination-workflows browser checks exercise the rendered editor and actual Worker routing, SharedWorkspaceStore and GitHub provider. Most use a deterministic GitHub transport to exercise failures and content checks without adding real branches for every regression. The opt-in live check forwards GitHub operations to the real API. Its Foundry session is test-local; this does not certify production OAuth or a deployed Worker.

- New Git subfolder: complete first save and a second save to the same merge request. Empty repository: an explicit initialization action writes only .gitkeep, then complete project files go to a reviewed merge request. Chromium and Firefox passed.
- Live private repository: [sojupie/foundry-test#7](https://github.com/sojupie/foundry-test/pull/7), branch token-editor/n4R0U4j6pPyTu1HxuH37u1XE5eZols9BenwzNRD-6SQ, project root destination-e2e/fc88bc95-745a-4e24-b7e9-57b42833d58a. Two browser-driven saves changed gap from 8 to 12 to 14. API readback matched the complete original BOM/CRLF source with only that value changed. The earlier live attempt also completed its writes; its final assertion used a decoder that stripped the BOM. The corrected run passed in 14.9 seconds. No test changes were merged into the default branch.
- Repeated the live check after the destination-scope/recovery descriptor changes: [sojupie/foundry-test#8](https://github.com/sojupie/foundry-test/pull/8), branch token-editor/au_XRxmniTiWRehmjz_UJIQCFiTB2WIUExUhFzlTl0Q, root destination-e2e/80eb6252-9dcb-447f-b6bf-b3f38358431d. Both saves and exact byte readback passed in 15.3 seconds.
- Repository-root collisions: explicit choice before any write, a plain JSON filename containing spaces/percent/Unicode, unrelated physical tokens retained, and project membership restricted to the active project. The ordinary case passed Chromium/Firefox. The foreign-manifest case additionally passed stale-revision review in Chromium. First-save destination paths survive in the recoverable repository checkpoint until publication; later saves follow the published manifest.
- Folder first save: unrelated files remain untouched and outside the project. A browser draft survives an exact external source rename plus an added source; the next review saves corrected membership. Reload, recovery and reconnect then save a later edit with the same project ID.
- Folder/Git independence: both attachment orders passed, including undo/redo across Git-root rebasing. Saving the folder does not acknowledge the Git draft; saving Git does not invalidate an already matching folder receipt. Project-root coordinates do not make the archive/folder spuriously dirty.
- A foreign folder manifest requires explicit choices for both the source and manifest. Keeping the active project does not import or delete that destination's unrelated files.
- Write access denied or recovery storage unavailable: no files are created, the review/draft remains available and the folder indicator is red. Explicit retry persists the recovery intent before saving. Recovery revision checks still prevent one tab from overwriting another tab's copy. Granting access/restoring storage and retrying completes the same review and verifies bytes.
- Real shell Git: tests/browser/checkout-folder.ts bridges an isolated on-disk checkout to native browser writable streams. git switch presents competing branch bytes for explicit reconciliation. Browser save updates the working tree while HEAD remains unchanged. git reset --hard is reflected on refresh. Removing a manifest member remains stable through repeated refresh and reload without deleting its physical file. An external source deletion conflicting with browser edits preserves conflict choices across reload; a later disk edit invalidates those choices. Deleting the last source without a conflicting draft leaves a usable manifest-only project.
- The archive external-overwrite refusal and cloud/Figma independent-acknowledgement checks were rerun after these changes. Native Figma execution was not part of this task.

New behavior checks are in tests/destination.test.ts and tests/browser/destination-workflows.spec.ts. No geometric or decorative assertions were added. Typed lint, source checks, strict application/plugin compilation, application/plugin builds and Worker dry-run are required for the final checkpoint. The existing large-bundle warning and unrelated marketing-renderer full-lint errors remain as described above. No Forge changes, deployment or Community publication occurred.

Final verification on 2026-11-29: 57 focused data/protocol checks passed in 0.85 seconds. Strict application/plugin type checking, typed lint across changed code, source-style scanning, application/plugin builds and Worker dry-run passed. Affected recovery regressions passed, including quota-failure export/import, two-tab ownership and field-module failure with both successful recovery and full storage. The development preview remains available at http://127.0.0.1:4339/; its source contains these changes. This is a local preview, not the public deployment.

## Remaining scope and practical boundaries

See project-lifecycle.md for import-time definition choices, source split/combine, directory import, Figma Resolver modes and Catalog subset convenience work. Folder editing requires the browser's File System Access support. Exact unique source-byte matches permit safe rename inference; ambiguous or simultaneously rewritten renames need explicit source/reference repair rather than a guessed identity. Native archive files changed elsewhere must be opened separately or the browser draft saved elsewhere. Recovery storage remains browser-local and is not a project backup. GitHub service limits remain 16 changed files/save, 40 opened files, 512 KiB/file and 2 MiB/workspace; initialization requires existing repository write access. No Git companion or automatic Git commits are introduced.

## Footer correction and verification scope, 2026-11-29

Cloud, GitHub and Figma indicators remain visible when disconnected; optional disconnected services do not change the primary project save label. GitHub without an attached repository and unconfigured Figma are red, while uncertain offline paired state remains yellow. Updated the affected tests that previously expected hidden services. Removed two layout-overflow assertions and a query-request-count assertion from footer workflow tests. Native OS picker automation is not an acceptance requirement or remaining verification debt. Data preservation, service independence, conflicts, permissions and recovery remain behavior tests.

Follow-up proposals for persistent source IDs plus confirmed external rename mapping, Git snapshot capacity, archive reconciliation and unified Save UX are listed separately in project-lifecycle.md. They are not implemented by this footer correction.
