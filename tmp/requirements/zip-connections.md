# ZIP projects and connection lifecycle

2026-11-29. Starts from 81a4dfe. No push, deployment or Community submission.

## Changes

- Download Project creates a standard project-name.zip with one project-name/ directory, foundry.project.json and the original source hierarchy. Opening removes the packaging directory from workspace paths. Source bytes, references, project identity and source IDs are preserved.
- Removed .foundry download naming and import recognition, plus the unused archive-destination recovery type, field, validation and signature handling. No compatibility branch or archive inside an archive was added.
- /figma has one connection form for both unconnected and cloud-enabled projects. Connect Figma enables cloud storage and creates a pairing code in the same flow. Pairing initiated in the plugin still authorizes the current project directly. Removed the separate create-workspace step, duplicate manual-connection wrapper and unrelated Open another project action.
- Project, footer and plugin presentation distinguish cloud storage from GitHub and Figma devices. The Worker returns the actual storage access category and anonymous retention deadline, without exposing owner credentials. Signed-in standalone copies are account-owned; repository copies follow write permissions; anonymous copies depend on the browser identity and expire after 30 days without recorded activity.
- Figma file links outlive device authorization. Web management and the plugin show device access expiry and reconnection, while preserving project data and native values. Forget this device removes local credentials; revoking access remains the explicit action in Foundry. Device authorization still lasts eight hours. No retention/authorization policy was changed.
- Disconnect folder deletes the remembered browser handle and removes active folder/checkpoint state while retaining open sources and independent cloud/Git destinations. It never deletes disk files or .git. An inability to persist the disconnection is reported. Folder discovery still ignores Git metadata; local Git initialization and shell operations remain independent.

## Verification

- Project/archive and Worker tests passed, including standard ZIP entries, exact source bytes, normalized project paths and anonymous ownership/expiry metadata. Shared-client and connection-state checks also passed: 31 focused Node cases in 0.6 seconds.
- The retained portable-download and folder-conflict workflows passed with ZIP folder inspection, .git preservation, folder disconnect/reload and an independent cloud location. The updated Figma workflow passed in 5.9 seconds, creating its code from /figma, enabling cloud sync, redeeming device access and receiving exact authored edits. These remain three of the seven retained browser workflows; no new cases or Actions browser steps were added.
- Strict compiler checks, source conventions and typed lint of changed files passed. Frontend and plugin packaging passed. The frontend retains its existing bundle-size advisory.
- Real rendered Project, Figma and pairing pages and the built plugin connection view were inspected in an isolated browser. Captures and manual review script are under tmp/zip-connections-review/. The plugin view was rendered without a native Figma controller; this does not certify execution inside Figma.
- No OS picker automation, real external-service tests, unrelated full suites or public release were performed. Review server: http://127.0.0.1:4339/.

The separately named DTCG/patch consolidation requirements were not folded into this connection/packaging change.
