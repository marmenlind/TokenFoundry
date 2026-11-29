# TokenFoundry project lifecycle requirements

Updated 2026-11-29. This replaces docs/figma-foundry-requirements.md and the earlier lifecycle proposal. Old checkmarks are not evidence of current behavior. Public Foundry has optional GitHub, cloud workspaces and Figma; no Sevan-specific environment or product assumptions apply. The already revised start screen is out of scope.

Checkpoints before implementation: Foundry efc8d5f; Catalog/Forge f922f0f. Work on codex/portable-projects. Keep new documentation under repository tmp/. Do not publish/deploy as part of this implementation unless requested.

## Required model

- A named portable project has a stable project ID, schema version, relative source paths, optional Resolver entrypoints and project-owned configuration. DTCG source documents retain values, aliases, effective types, metadata, unknown extensions and formatting.
- A location is an opened folder/worktree, writable project archive, hosted workspace or imported browser copy. A copied project ID is not permission to sync or overwrite another location.
- Project files and a ZIP-backed .foundry package use the same manifest/file representation. Git is optional and remains Git-owned. A project root may be below the repository root.
- Current content revision and each destination's acknowledged revision are separate from Git commit IDs and cloud workspace IDs. Never treat browser recovery as a durable external save.
- Preserve existing open/save/recovery and source compatibility. Do not weaken strict lint/compiler settings. Exclude transient generated scratch artifacts from application compilation rather than adding suppressions.

## Source identity and references — first

S1. Keep source-document identity for definitions and references. Same logical token names in multiple sources do not automatically invalidate otherwise unambiguous document-scoped references.
S2. Coalesce genuinely equivalent definitions for the logical view while retaining every physical origin. Equality includes effective type, authored definition and reference meaning, not just the resolved literal. Real ambiguity must name the competing sources.
S3. Existing cross-file references, explicit JSON Pointers, group inheritance and Resolver ordering keep their defined meaning. File order must not choose an arbitrary conflicting winner.
S4. Shared logical edits clearly list every source they will change; source-specific edits remain possible. No random single-source writeback for UI or Figma edits. Structural operations must either handle all relevant definitions correctly or require an explicit source choice.
S5. Buttons and Cards exports individually and combined must resolve identically when their overlapping dependencies are equivalent, in either file order, without changing source bytes just to open them. Validate source ownership through editing and Figma round trips too.

## Portable project — first

P1. Implement a versioned foundry.project.json manifest and stable project ID independent of a cloud ID, Git remote or absolute path. Schema 2 adds persistent sourceIds independent of paths; schema 1 migrates deterministically. The manifest identifies included documents and optional Resolver entrypoints; composition stays in DTCG Resolver files.
P2. Open/save a project directory and a ZIP-backed .foundry file. Preserve source bytes and relative paths. Missing/out-of-root/duplicate paths, unsupported manifest versions and malformed archives get actionable errors; import never escapes its project boundary.
P3. Every project can download complete current editable sources, including plain multi-file and unchanged projects, without Git or cloud. Offer an individual-source download and keep patch export secondary.
P4. Do not clear pending folder/Git changes after download. Project export/import retains portable identity but creates an independent opened copy by default; no automatic cloud/Git/Figma reconnection based on ID matching.
P5. Carry project configuration through edits, worker transport, undo/redo, recovery, folder reload and cloud/Git source snapshots. No sidecar is silently dropped or treated as a token definition.
P6. Portable files contain project data, not credentials, active pairing capabilities, machine folder paths, runtime caches or per-device sync receipts.

## Save state — first

D1. Browser-only storage is yellow and explicitly says Browser copy only. Green Saved locally must disappear as the main status for browser-only projects.
D2. Folder state reflects verified current files on disk. Cloud, Figma and Git states reflect their respective acknowledged revisions. Folder writes are not Git commits; cloud draft sync is not publication to Git.
D3. Keep cloud, GitHub and Figma indicators visible. Red means disconnected/failed, yellow means checking or connected with pending sync, green means connected and synced. Optional disconnected services do not change the current project's save state.
D4. Recovered folder state requires reauthorization/verification before claiming saved. An imported upload is distinct from a live writable file/directory connection.

## Complete the lifecycle

L1. Add tokens from files, folders or source archives to the active project as one reviewed undoable transaction. Keep Open as opening another project. Import preserves current project identity and connections.
L2. Review file-name collisions separately from token identity collisions. Skip exact duplicate files, offer equivalent-dependency reuse, and require explicit choices for differing definitions. Never deduplicate solely by value or silently flatten contexts.
L3. Source split/combine operations are explicit reviewed transformations preserving types, references and metadata. They are not required just to save a project.
L4. Save the current project to a local folder or GitHub destination without first replacing its data. First publication sends complete files; existing remote files are reviewed and unrelated repository files preserved. Empty repositories need a deliberate initialization path; subsequent saves update the same merge request.
L5. Reconcile a live folder on focus, explicit refresh and before save. Read additions, deletions, renames and changes. Compare last-read disk base, browser draft and current disk state; preserve independent edits and review overlaps. Keep interrupted/partial-write recovery.
L6. Technical users may switch branches, reset, merge and commit through shell Git. Folder contents must refresh/reconcile accordingly; no silent remote-branch repointing. Native Git status/commands or a watcher companion are optional later capabilities, not a prerequisite for folder editing.
L7. Figma snapshots remain source-bearing projection transfers, not project backups. Keep pairings stable across supported project operations. Source-only values remain preserved. Resolver-to-Figma mode mapping is explicitly pending; never silently flatten unsupported contexts.
L8. Catalog subset selection is convenience after basic lifecycle completion. Initial imports may use normal selected DTCG exports with required dependencies. No full-collection import required for a small starter project.

## Verification policy

Use focused data and workflow tests for the edited layers, plus selected rendered app checks for the affected paths. No native OS picker, browser download-dialog or third-party application UI automation is required. These are not acceptance gaps. No app pixel-position, private CSS strategy or decorative assertion suites. Test data preservation, permissions, conflicts and recovery through supplied handles. Do not rerun unrelated suites for small follow-up edits. Retain strict Forge visual conformance in Forge.

Acceptance journeys: repeated source definitions and real Buttons/Cards; shared source edit and Figma proposal; prune/download/reopen multi-file project; import additional sources and undo; clear browser state and reopen external project; external folder updates and dirty three-way reconciliation including shell branch changes; first/repeated Git save; separate folder/cloud/Figma/Git status transitions.

## Progress

The foundation and destination/recovery implementation are on codex/portable-projects. Verification and its limits are recorded in [implementation-evidence.md](implementation-evidence.md). Import composition, source transformations and Figma modes remain separate work.

| Requirements | State and evidence |
| --- | --- |
| S1–S3 | Implemented. Source identity tests, existing Resolver/Format behavior tests, and real Catalog Buttons/Cards exports in both file orders. |
| S4 | Implemented for logical value/type/description edits, bulk edits, Figma proposals and shared deletion. Every equivalent origin is retained. Ambiguous logical edits and unsupported shared structural edits require an explicit source edit. |
| S5 | Data, rendered Foundry and Figma proposal round trips verified. Physical Figma plugin execution remains unverified in this run. |
| P1–P6 | Implemented. Manifest/directory and .foundry archive round trips, writable archive save/readback, project-root-relative Git packaging, worker transport, undo/recovery/cloud/Figma source preservation. Copies do not inherit live service bindings. |
| D1–D4 | Browser recovery stays yellow; archive/folder receipts are separate from cloud, Git and Figma. Both attachment orders keep independent checkpoints. Verified denied-write retry, external changes, reload/reconnection and partial-write recovery. Cloud/GitHub/Figma indicators are always visible. Writable file/folder handles are remembered in this browser and permission is checked before reconnection. |
| L1 | Files and .foundry packages can be added as one reviewed undoable edit. Adding a selected directory is pending. |
| L2 | Exact same-path copies skip. Differing files require Replace, Skip or another path; renamed imports rebase references. Equivalent token dependencies retain separate physical origins. New logical ambiguity is diagnosed and blocks import; an import-time token-definition conflict chooser/dependency reuse workflow is pending. |
| L3 | Explicit file split/combine UI is pending. Existing token/group moves remain available where their source mapping is unambiguous. |
| L4 | Implemented. Save the active project to a folder or an accessible GitHub repository/root without replacing the draft or project ID. Explicit collision review, unrelated-file preservation, missing Git subfolder creation, deliberate empty-repository initialization and repeated saves to one merge request passed. Live private-repository tests #9 and #10 created and updated 62-file and 200-file projects exceeding the former total/file/change-count limits, then reopened every source. The common project capacity is 200 files including the manifest and 8 MiB of source text. Snapshot reads are batched and pinned to one commit; reviewed saves remain one atomic commit. A 200-file/399-change move and lost-response recovery passed the provider test. GitHub repository creation is outside the app. |
| L5 | Implemented for connected/recovered folders and archives. Persistent source IDs align proven moves; untracked rename-and-edit operations and divergent concurrent moves have explicit, content-bound mapping choices. Folder, archive and Git mappings retain source IDs and repair relative references. Removing the final source retains a manifest-only project. Initially unrelated files stay excluded until explicitly included; removing membership does not delete the physical file. Before-write folder recovery journaling, partial-write retry, permission retry, saved conflict/mapping input and changed-again re-review passed. An independently opened incomplete manifest still requires restoring its files or updating membership; a known recovery checkpoint can reconcile missing members. |
| L6 | Implemented as external working-tree reconciliation. A real isolated checkout passed shell branch switching, reset, edit/delete conflicts, reload/reconnection and browser save without moving HEAD or creating commits. The browser test uses native writable streams with a test-only filesystem bridge to that checkout. No native Git commands or watcher companion are implemented. |
| L7 | Source-bearing Figma snapshots and shared acknowledgements verified at the data/protocol layer. Native Figma verification and Resolver mode mapping remain open. |
| L8 | Catalog starter/subset convenience flow is pending. Normal component exports work as project sources. |

Remaining lifecycle work is L1–L3 and the explicitly pending Figma/subset capabilities. No deployment or publication is part of this change.

## Completed follow-up implementation

- Source identity: schema 2 keeps source IDs across paths. Schema 1 migration is deterministic. Folder/archive/Git use the same move alignment before value reconciliation. A new source identity at an occupied path cannot silently combine with edits to the old source. Mapping choices survive recovery and cannot apply to changed snapshots.
- Git capacity: batched snapshot reads, operation-local immutable caching and paginated exact commit verification replace per-file reads and the comparison endpoint. Complete reviewed changes go into one commit and one merge request; no partial project commits. Capacity is shared with the portable format: 200 files including metadata and 8 MiB of source text. Full-capacity reads, writes, moves and lost-response recovery fit the provider's bounded external-request budget in deterministic tests. Shared state uses compressed alternating generations with backwards-compatible reads; recovery history has separate 64 MiB expanded/16 MiB compressed guards. The live browser/API tests verify 62-file and full 200-file projects with two saves each; deployed CPU usage at the maximum size has not been measured. Deployment is not part of this task.
- Archive reconciliation: implemented with the same identity alignment and three-way merge used for folders. Refresh/focus/pre-save load external source changes; conflict and rename input survives reload. Save rechecks the reviewed bytes, atomically replaces the archive and verifies it. A different project ID or invalid archive is retained externally and blocks overwrite. Verified a renamed source with independent edits, conflicting edits across reload, subsequent saves and unchanged project/source IDs.
- Save UX: implemented Save, Save as… and Download a copy… in one project format. Save as chooses a project file or folder. Save updates a connected writable destination; unsupported browsers download a complete copy. Native Open project attaches a writable archive. Browser-local IndexedDB remembers handles separately from portable metadata, recovery/export and cloud state. Resume checks permission, reconnects permitted destinations and reconciles their contents; a compact Reconnect action renews file access. Verified denied access, successful reconnection, writable archive/folder recovery and independent Git/folder receipts. External checks are serialized to avoid competing folder/archive snapshots overwriting one another. Git review/submission remains explicit.
