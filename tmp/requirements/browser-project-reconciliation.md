# Browser project reconciliation

2026-11-29. Starts from b4a8815. Commit locally; no push or deployment.

## Behavior

- Opening a known cloud project finds existing browser records before creating a new record. This also applies to a cloud URL without a project/session parameter. Opening a remembered native directory compares actual directory handles; choosing the same Git repository/root resumes its existing browser project and runs the existing upstream reconciliation.
- Opening a project combines related browser copies. Exact duplicates and independent token edits combine automatically using each copy's acknowledged cloud source as its merge base. Token aliases, original source bytes, unsupported fields, additions, removals and project/source identity follow the existing source reconciliation engine.
- Competing values use the existing definition conflict review, with browser-copy labels. Competing unfinished forms and folder/Git destinations require an explicit choice. Distinct same-name directories are compared through isSameEntry. Retain the selected native destination record ID and its handle.
- Preserve all originals until a single IndexedDB transaction verifies every reviewed revision, writes the combined record and removes redundant records. Concurrent edits or newly added related copies invalidate the transaction. Refresh review obtains current records. Storage failures abort the whole transaction. Cancel before committing leaves the originals intact.
- A pending source/bulk form whose file/tokens were removed cannot be consolidated into an unusable record. Leave every original intact and direct the user to resume its copy to finish or cancel that form.
- Project rows open the project; the separate copy control reveals individual copies. Each has Resume, Download and Remove. The project menu additionally offers reconciliation, removing all browser copies and deleting the cloud copy where applicable.
- Browser removal and cloud deletion use Forge modal dialogs. Removal verifies the selected copies' revisions and affects only browser storage. Cloud deletion preserves browser work, folder/Git files and an explicit local grouping with each copy's acknowledged merge base. It must not turn one project into several unrelated entries or resurrect acknowledged old values.
- Deletion copy states the actual operation and known remaining browser-copy count. A cloud-only project explicitly says no browser copy will remain; never imply that folders, GitHub files or other backups exist. Recheck browser-copy membership before cloud deletion and update the confirmation if it changed. Mention Figma access only for known linked files. Verified the cloud-only warning, one-copy count, stale-count guard and scoped browser removal on the actual page with isolated storage/API fixtures in tmp/review-deletion-copy.mjs.
- Clear the previous project's transient cloud-creation request when activating another project. A detached standalone browser project does not reconnect merely because this tab previously requested cloud storage.

## Verification

- Four focused Node cases cover source preservation, independent edits, deletions, actual value conflicts, explicit choices, destination/form retention, detached merge baselines and separation of unrelated projects. Together with the existing source-merge cases: 13 cases, about 0.2 seconds.
- Temporary actual-page reproduction with the development Worker: four browser copies consolidate to one with independent edits retained; direct cloud URL and reload reuse that record; conflicts show both values; Cancel retains originals; concurrent revision changes prevent writes and Refresh review succeeds; per-copy removal and cloud deletion use modals; cloud deletion preserves three local copies in one project and those copies still reconcile correctly.
- The reproduction also selects between two different unfinished source forms and two different same-name native directories, verifies the selected form and actual directory handle, aborts a transaction with simulated storage exhaustion, and opens a remembered directory without creating another record.
- A separate UI/Worker/Git transport reproduction reopens the same repository and retains the browser ID, local token edit and an independent upstream edit.
- A fresh-browser cloud entry uses a stable browser record key; another tab reuses it. Deleting cloud storage and reopening stays browser-only, and explicitly connecting again succeeds without making another browser record.
- Reproductions: tmp/review-project-reconciliation.mjs, tmp/review-repository-reuse.mjs and tmp/review-cloud-entry.mjs. Captures: tmp/project-reconciliation-review/. Strict checks and web build run separately. No additional permanent browser cases, Actions browser runs or visual assertions.

## Boundaries

Independent file/ZIP imports remain independent projects. Matching portable IDs, filenames or folder names alone do not establish that two locations are the same. Separate cloud project IDs are not merged by matching names. Existing protection against two active tabs overwriting the same browser record remains in place; this does not implement simultaneous live browser editing.
