# Project lifecycle implementation evidence

2026-11-29. Checkpoint 9910ad7; branch codex/project-lifecycle. This replaces the earlier implementation-status report. Documentation is confined to tmp/. Forge and the native Figma plugin were not modified. Public deployment and Community publication were not performed in this task.

## Implemented

- Home is outside the editor. Named Create, explicit Open, File/New and File/Open, and Close establish project boundaries. Close first flushes sources, forms and choices, then releases editor data and cloud-session caches. Delayed responses from that session cannot update a reopened project. A failed flush offers continued editing or explicit discard.
- One Projects list combines browser copies and hosted entries using explicit service links. A portable UUID alone never joins independent copies. Distinct working copies remain selectable. Location indicators distinguish browser, folder, cloud, Git and linked Figma files; persisted observations are not advertised as a live connection check.
- Recovery is a project state. Reload restores the addressed working copy directly. Legacy recovery imports retain source bytes, pending inputs and repository choices. Two-tab revision ownership and failed-storage downloads remain enforced.
- Removed the recovery modal, workspace picker, writable archive destination and archive watcher/reconciliation paths, Save as format chooser, duplicate repository/account cards and destination-specific menu commands. Archive imports and full downloads remain available. Project connection rows own folder, cloud and Git actions.
- Folder and Git retain independent checkpoints in either attachment order. External folder moves, membership changes, conflict choices, interrupted writes, denied permission and safe retries remain available. Unsupported browsers show their folder capability and offer a complete download.
- Git refresh checks request state and the target branch. Merged/closed requests stop receiving updates. Unmerged closure uses the real common ancestor, preserving the closed draft and unrelated target-branch changes. New publication opens a new request. Completed-operation receipts are cleared when their checkpoint changes; persisted interrupted writes can still prove an already closed/merged result, including a deleted head branch.
- Removing browser copies and deleting a hosted draft are independent actions. Hosted deletion preserves the latest browser sources/forms and removes their obsolete service link. No Git or disk files are deleted.

## Verification

- 22 focused Chromium/Firefox cases passed across project-lifecycle.spec.ts, project-git-lifecycle.spec.ts (excluding the separately run live test) and workspace-lists.spec.ts. They cover empty creation/import, close/resume, editor shortcuts after reopening, reload, Back/Forward, independent archive copies, cloud/browser consolidation, distinct working copies, safe cloud deletion, list filtering/pagination, failure retry and request lifecycle.
- The meaningful recovery suite passed: invalid and unfinished bulk/token/source/variant forms, exact BOM/line-ending preservation, applied edits, quota failure with portable recovery and two-tab overwrite protection. The source, conflict and ownership assertions remain; obsolete recovery-dialog steps were removed.
- Focused folder/destination cases passed for native writable streams, external rename/rewrite, conflicts, membership changes, save/reconnect after reload, interrupted writes, independent Git/folder checkpoints, empty Git repository initialization, repository subfolders and declined-write/storage failure. The permission fixture now models both permission query and request results.
- Eleven selected project-address, delayed-link, first-time Figma pairing, late pairing reply, shared discovery/access change, shared-project switching and failed-module recovery cases passed. These exercise browser/Worker relay workflows, not native Figma plugin execution.
- Static recovery/import reconciles saved repository choices and downloads a patch without calling Git. Keyboard command-menu navigation passed after the lifecycle setup migration.
- Independent Git rebasing and unfinished conflict-input resumption passed in focused browser checks. The shared client suite passed 10 cases, including closing/reopening during an in-flight response.
- Project/archive/source and repository reconciliation checks passed (19 cases). Git lost-response/closed/deleted-branch and full-capacity checks passed (5 cases). Capacity retains the existing 200-file/8 MiB project boundary and atomic commits.
- Live frontend + Worker + GitHub test passed in sojupie/foundry-test, isolated under lifecycle-e2e/1b4defb4-60ec-48a5-8d19-36e907ad089a. Request #14 was created, updated and merged. Request #15 was created and closed. The identical retained draft created request #16; it was then closed. The earlier timing-only run merged #12; its follow-up #13 was closed. Existing user files and requests were untouched.
- Strict application/plugin type checking, typed lint for changed files, source conventions, frontend build and Worker dry-run packaging passed. No compiler/lint settings or suppressions changed. The build retains its existing large-bundle advisory.
- Desktop and phone layouts were inspected from real browser renders in tmp/project-lifecycle-review/. The connection page uses ordinary rows with Forge controls; no Forge styling overrides were added.

## Test cleanup

Removed archive-workflows.spec.ts with the removed live archive feature, plus the live-archive-only case in project-workflows.spec.ts. Replaced the old mock-only Git draft/lifecycle duplicates with the frontend/Worker lifecycle suite and a separate opt-in live GitHub case. Migrated meaningful editor, recovery, folder and pairing setup to explicit project creation/opening. No OS picker or pixel-position tests were added. Broad unrelated suites were not run.

The live test used ephemeral local Worker storage with the real GitHub API. It does not claim a deployed public-Worker test or a native Figma plugin test. Review server: http://127.0.0.1:4339/.
