# Project lifecycle

Updated 2026-11-29. Replaces the previous lifecycle requirements and completion claims. Checkpoint: 9910ad7. Evidence belongs in tmp/requirements/implementation-evidence.md.

## Lifecycle

- Home has Create, Open and one searchable, paginated Projects list. No automatic example or recovery dialog.
- Create asks for a name and creates independent portable identity. Example sources are an explicit choice.
- Open resumes a working copy or opens sources, a project directory, repository or exported archive. Import adds sources to the open project through collision review.
- Close flushes the working copy, including unfinished forms and reconciliation choices, and returns Home. Failed browser writes must not silently close or discard work.
- Reload resumes the explicitly opened copy. Visiting Home never opens an arbitrary project. Back/Forward and direct cloud/Figma links preserve project boundaries.

## Projects and locations

- Consolidate browser records and hosted projects. A known cloud link joins their list entry; a copied portable UUID alone never grants access or joins independent copies. Reopening a cloud link, remembered folder or Git repository reuses existing browser work. Combine duplicate copies and independent edits; reconcile actual value conflicts and competing unfinished forms/destinations before removing the originals.
- Show all known locations and states: browser, folder, cloud, GitHub and Figma. Browser-only recovery is yellow, never a durable save.
- Resume token/source/bulk/variant forms, conflict choices and interrupted operations from the same entry. Remove the separate recovery list and workspace picker.
- Individual browser copies can be resumed, downloaded or removed. Deleting a cloud copy is a separate action. Confirm browser removal and cloud deletion in a modal that identifies their scope. Removing browser copies never deletes disk or Git files. Hosted deletion never deletes its repository and preserves the local grouping and per-copy merge baselines of remaining browser work.
- Native handles stay browser-local; portable exports contain no credentials, live capabilities or device paths. Do not add migration or compatibility paths for nonexistent users.

## Save and export

- Project directories contain foundry.project.json and sources. Git tracks the same representation. Preserve stable source IDs, bytes and Resolver semantics.
- Folder, hosted draft and Git are independent locations with independent acknowledgements. Saving one never clears another location's pending work.
- Connection actions belong on the project page. Save uses an attached folder/Git/hosted destination; unconnected projects choose a location there. Download exports a complete independent copy.
- Download a standard .zip containing one named project folder with foundry.project.json and the original source hierarchy. Opening the ZIP restores project-relative paths and stable identity. Extracting it produces an ordinary usable project directory.
- Remove the .foundry extension and file recognition. No dual-format import, nested archive, README requirement or writable archive destination. Writable archive watchers, reconnect/reconciliation state and Save as format chooser remain removed.
- Remove duplicate destination-specific File-menu commands. External folder updates, permission and conflict actions belong to the folder connection.
- Firefox can open directory uploads and download projects. Show writable-folder capability at the connection rather than hiding the location.

## Cloud storage and access

- Keep one Project model. Cloud storage is a project location, not a second object users must create as a "shared workspace". Replace the conflicting cloud draft/shared workspace framing in the app and plugin.
- Show actual ownership and access alongside the cloud connection: owning account for standalone projects; repository writers for repository-linked projects. Authorized Figma devices have separate access. A shared Figma file alone grants no Foundry web access.
- Identify anonymous storage as temporary and tied to a browser credential. Current policy deletes anonymous standalone projects after 30 days without recorded activity. Losing the credential can lose access before deletion. Account-owned and repository-linked records currently have no automatic deletion deadline.
- Expose retention and access rules where they affect creating, connecting or deleting a cloud copy. Do not imply that server storage is browser-local or that "draft" means a disposable session.
- Eight-hour Figma authorization and anonymous retention are application policies. Changing or renewing them needs an explicit policy decision; these requirements do not silently change either lifetime.

## Figma connections

- /figma manages the current project's linked Figma files and synchronization. Remove its full-width Open another project action; project switching belongs to Home and File/Open.
- Once files are linked, show their state and a secondary Connect another file action. Do not keep presenting the initial Connect Figma setup card as unfinished work.
- Use Connect Figma as the entry action. Enable the required cloud copy within that flow, with ownership/access visible, rather than requiring users to create another workspace first.
- Distinguish the persistent cloud project, persistent Figma file association and device authorization. Current authorization is stored in Figma client storage and expires after eight hours. Each user/device must authorize separately; sharing the file must not share credentials.
- Revoking/expiring the last authorized device removes the file link when no submitted edits remain. Retain inactive links with pending edits and show Review changes, Reconnect and Remove link. Review opens that file's pending edits. Removing a link requires a modal confirming any discarded pending edits, clears its review input, revokes devices and cancels file-specific pairing codes. Preserve the Figma file, variables/bindings and saved project tokens. Closing the plugin pauses synchronization while its device authorization is valid.
- Reconnect from a retained link issues a pairing code scoped to that exact file and role. Wrong-file redemption must fail without consuming the code. Plugin-initiated reconnection carries its saved role as an editable approval default when a clean link was removed. Discard consumed codes from the page after successful reconnection or revocation.
- Preserve offline snapshot import/export as an independent workflow. A snapshot is a transfer copy, not evidence of a live connection.

## Folder connections

- Add Disconnect folder alongside Change folder. Disconnect forgets the handle/connection and its active save receipt, retains the current sources and other locations, and never deletes files or .git. Recompute save state from remaining destinations.
- A project folder may already contain .git or have Git initialized later. Leave Git metadata untouched. Folder access does not imply a GitHub connection or remote publication.
- State the current boundary accurately: Foundry reads/writes working-tree files and checks external file updates; it does not inspect local branches/remotes, stage, commit or execute shell Git. Local Git metadata support is not included in this change.
- Verify disconnect with browser-only and additional cloud/Git destinations, reconnect, existing .git, and external checkout file changes. Exercise file behavior through browser handles; do not automate native pickers.

## Existing Figma variable reconciliation

- A Foundry project can connect to an existing Figma library/playground. The saved snapshot is not an inventory of everything currently in Figma: inspect actual local variables before import.
- Suggest compatible same-name variables in the source collection and require explicit adoption review. Ambiguous matches require a selection. Unrelated collections may use the same names and remain untouched.
- Reuse the chosen variable and collection IDs. Preserve node bindings, published keys, aliases and unrelated variables. Do not delete/recreate variables to bypass a collision.
- Review differing values with Use Foundry value or Keep Figma value. Retained Figma values become reviewed edits against the incoming source and synchronize to that project after the connection is committed.
- Recheck native identity, names, types, modes and values before applying. A stale review refreshes without writing. Interrupted application journals chosen IDs and values and resumes without creating duplicates.
- Keep proposed authorization separate from the active connection. Persist new credentials and switch project context only after native application succeeds. Never submit edits from the previous source to the proposed project before reconciliation.
- Cancel at either source confirmation or native mapping/value review revokes only the proposed device grant, clears pending native work, retains the previous active connection/credentials and leaves native data unchanged. Other devices and project drafts remain available. Failure to revoke is reported and can be retried; it is not announced as successful cancellation.
- Variable type changes cannot be performed in place. The current source mapping supports one single-mode collection; do not present that implementation boundary as a Figma platform restriction. Multi-collection/mode migration and rebinding incompatible types are separate work.
- Verify against the actual playground inventory and its variable IDs. Keep a representative UI/controller/Worker reproduction and focused data/state tests. Native execution and simulated controller verification must be reported separately.

## Git lifecycle

- Show attached repository once with path, request state and relevant actions. Authentication alone is not a project connection.
- Check for updates reads Git and hosted state. Merged/closed requests stop accepting appended edits.
- After merge, read the target branch, reconcile external changes, retain local edits and unfinished forms, clear the old request pin and create a new request for subsequent publication.
- After unmerged closure, retain and reconcile the draft against the target branch before a new request. Never imply those changes were merged.
- Preserve atomic reviewed commits, stale-write protection, shared-operation recovery and path boundaries. Empty path means repository root.

## Verification

Exercise Create/edit/Close/resume, unfinished forms, reload, independent imports, folder save/external changes, Firefox fallback, cloud/browser consolidation, Git create/update/merge/close/new request. Keep focused behavior tests. Remove obsolete archive-save/recovery-dialog tests; no OS-picker automation or pixel assertions. Keep strict checks and Forge unchanged.

- Automatic Actions runs keep strict checks, non-browser behavior tests and build packaging. Do not install browsers or run the full browser suite on pushes, pull requests, deployments or a schedule.
- Apply testing-policy.md: seven representative browser workflows, Chromium by default, no UI matrices, one worker, no retries, first-failure stop, 20-second tests and a 90-second invocation limit. Delete the old broad suite rather than hiding it behind another command.
- Preserve stable lower-layer contracts for data loss, permissions, conflicts, recovery and synchronization. Experimental UI and presentation are manually reviewed. Do not add replacement tests just to retain previous counts; shared component conformance belongs in Forge.

## Status

Core project lifecycle, Git lifecycle, standard ZIP export/import, cloud access presentation, Figma connection flow and folder disconnection are implemented. Earlier evidence is in implementation-evidence.md; the current changes and verification are recorded in zip-connections.md. DTCG/patch consolidation remains a separate item in dtcg-patch-consolidation-1.md. Browser tests remain local/manual and bounded by testing-policy.md. Native plugin execution is not certified by browser or simulated controller checks. Community publication remains unauthorized.
