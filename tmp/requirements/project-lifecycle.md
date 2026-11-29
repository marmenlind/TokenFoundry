# Project lifecycle

Updated 2026-11-29. Replaces the previous lifecycle requirements and completion claims. Checkpoint: 9910ad7. Evidence belongs in tmp/requirements/implementation-evidence.md.

## Lifecycle

- Home has Create, Open and one searchable, paginated Projects list. No automatic example or recovery dialog.
- Create asks for a name and creates independent portable identity. Example sources are an explicit choice.
- Open resumes a working copy or opens sources, a project directory, repository or exported archive. Import adds sources to the open project through collision review.
- Close flushes the working copy, including unfinished forms and reconciliation choices, and returns Home. Failed browser writes must not silently close or discard work.
- Reload resumes the explicitly opened copy. Visiting Home never opens an arbitrary project. Back/Forward and direct cloud/Figma links preserve project boundaries.

## Projects and locations

- Consolidate browser records and hosted projects. A known cloud link joins their list entry; a copied portable UUID alone never grants access or joins independent copies. Preserve distinct unfinished working copies.
- Show all known locations and states: browser, folder, hosted draft, GitHub and Figma. Browser-only recovery is yellow, never a durable save.
- Resume token/source/bulk/variant forms, conflict choices and interrupted operations from the same entry. Remove the separate recovery list and workspace picker.
- Removing browser copies never deletes disk or Git files. Hosted deletion is explicit and never deletes its repository.
- Legacy recovery exports remain readable. Native handles stay browser-local; portable exports contain no credentials, live capabilities or device paths.

## Save and export

- Project directories contain foundry.project.json and sources. Git tracks the same representation. Preserve stable source IDs, bytes and Resolver semantics.
- Folder, hosted draft and Git are independent locations with independent acknowledgements. Saving one never clears another location's pending work.
- Connection actions belong on the project page. Save uses an attached folder/Git/hosted destination; unconnected projects choose a location there. Download exports a complete independent copy.
- Remove writable .foundry destinations, watchers, reconnect/reconciliation state and Save as format chooser. Retain archive import/export compatibility.
- Remove duplicate destination-specific File-menu commands. External folder updates, permission and conflict actions belong to the folder connection.
- Firefox can open directory uploads and download projects. Show writable-folder capability at the connection rather than hiding the location.

## Git lifecycle

- Show attached repository once with path, request state and relevant actions. Authentication alone is not a project connection.
- Check for updates reads Git and hosted state. Merged/closed requests stop accepting appended edits.
- After merge, read the target branch, reconcile external changes, retain local edits and unfinished forms, clear the old request pin and create a new request for subsequent publication.
- After unmerged closure, retain and reconcile the draft against the target branch before a new request. Never imply those changes were merged.
- Preserve atomic reviewed commits, stale-write protection, shared-operation recovery and path boundaries. Empty path means repository root.

## Verification

Exercise Create/edit/Close/resume, unfinished forms, reload, independent imports, folder save/external changes, Firefox fallback, cloud/browser consolidation, Git create/update/merge/close/new request. Keep focused behavior tests. Remove obsolete archive-save/recovery-dialog tests; no OS-picker automation or pixel assertions. Keep strict checks and Forge unchanged.

## Status

Implemented. Verified workflows and exact boundaries are recorded in implementation-evidence.md. Native plugin execution was not part of this web lifecycle change. Community publication remains unauthorized.
