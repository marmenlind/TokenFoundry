# Project foundation implementation evidence

2026-11-28. Baseline checkpoints: Foundry efc8d5f and Catalog/Forge f922f0f. Implementation branch: codex/portable-projects. No push, deployment or Community submission occurred in this run. Forge source and its package are unchanged after the checkpoint.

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
2. Native browser file-system directory handles in OPFS: save/readback, three-way conflict choice, remaining pending edits, archive-save independence from the folder, external value/name changes and focus refresh. Chromium passed. This tests browser handles; it does not verify an OS folder picker or shell Git branch switching.
3. Import collision selection, reference rebasing and a single undo with the original project ID. Chromium and Firefox passed.
4. A writable .foundry handle: first save, changed receipt, repeat save, external-write detection on focus, refused overwrite and retained browser draft. Chromium passed.
5. Rendered app plus workspace/relay Worker code: cloud save, source-bearing plugin snapshot, independent Figma revision acknowledgement, subsequent edit, stale Figma indicator and new acknowledgement. Chromium passed. Native Figma is not involved in this check.
6. An injected close failure on a newly created source: a manifest and empty source may already exist, but retry completes the reviewed write without treating that partial output as a foreign change. Chromium passed.

Related existing checks also passed: the four workspace-footer behavior tests; Changes complete-download/discard; and folder pre-save rereview with preserved independent disk formatting. Existing patch export remains a secondary review action and a File menu action.

## Build and checking policy

- Strict application/plugin TypeScript checking passed. No compiler or lint safety rule was relaxed. Transient tmp scripts are excluded from application compilation, typed lint and source-style scanning; durable behavior tests remain checked.
- Typed lint for changed source/test files and the source-style checker passed. The full repository lint command additionally finds pre-existing type-aware errors in the unchanged figma/assets/community/render.mjs marketing renderer, which the checkpoint's tsconfig already excludes. This is recorded as an existing full-lint blocker, not a clean full-lint result.
- Application and Figma builds passed. Worker deployment dry-run passed; it performed no deployment. The app still emits its existing large-bundle warning.
- Data/behavior checks run in seconds. Browser runs were selected by affected workflow, with no app geometry, pixel-position or CSS-strategy assertions and no unrelated suites.
- The focused regression run passed 145 existing/new behavior checks in 1.43 seconds. Fourteen selected browser checks passed across Chromium and Firefox, run in affected groups rather than the full browser suite.

## Open work

See the requirement-by-requirement table in project-lifecycle.md. In particular, this implementation does not add Save Current Project to a new directory/GitHub repository, import-time resolution of conflicting logical definitions, full membership reconciliation after external missing-file changes, a Git companion, Figma Resolver modes, or physical Figma verification. A native archive with an external edit requires opening that copy or saving the browser draft elsewhere; it is not silently overwritten.
