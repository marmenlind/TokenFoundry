# Existing-variable reconciliation

2026-11-29. Starts from 4bf6021. No push, deployment or Community submission. Commit completed work at the end of every turn.

## Observed playground

Figma MCP inspected the user-provided TokenFoundry Playground. It contains one single-mode Example · Tokens collection and 21 local variables. Ten correspond to the saved example snapshot; eleven additional variables include component/button/container. Their names collide with the incoming source, while their native IDs are not in the saved mapping. The inspected page had no node-bound properties; existing variable aliases provide actual binding relationships to preserve. The inventory with IDs and aliases is retained under tmp/playground-before.json.

## Implementation

- Replace implicit adoption and the file-wide name collision rejection with an explicit review of compatible existing variables in the target collection. Show competing candidates when names are ambiguous. Review values only where they differ.
- Apply mappings to the existing native variables, preserving IDs and collection identity. Keep Figma or use Foundry values. Leave unrelated collections and variables alone.
- Compare the reviewed native fingerprint before writing and refresh stale reviews. Persist approved adoption IDs in the existing interrupted-pull journal. Preserve project attribution through deferred connection commitment and restart recovery.
- Stage credentials in memory until the native pull completes. Preserve the active connection while reviewing a proposed source; prevent the old source's local edits from being submitted to the new project.
- Cancel at source confirmation, mapping review or pull conflicts revokes the proposed device capability using its own endpoint, clears the pending controller operation and retains the existing source and credentials. A failed revocation keeps the review available for retry. Cancellation cannot revoke another device.
- Preserve concept-file protections while allowing an explicit library-source import to proceed through review. Shared Forge components and compiler/lint strictness remain unchanged.

## Verification

- Focused compiled-controller and Worker checks cover explicit adoption, native IDs and alias preservation, unchanged unrelated same-name variables, stale review refresh, interrupted adoption recovery and per-device grant cancellation.
- The built plugin UI, compiled controller and actual Worker handlers passed an isolated browser reproduction seeded from all 21 live playground variables and their native IDs. Cancel before mapping and during mapping both preserved the original stored connection, IDs and values and revoked the new grant. Successful adoption kept all 21 IDs and one collection. Keeping the native radius of 12 against an incoming 24 synchronized 12 back to the new Foundry project.
- Local reproduction: tmp/verify-playground-reconciliation.mjs. Results and rendered captures: tmp/playground-reconciliation/. This is a Figma API fixture, not execution of the installed plugin inside Figma.
- The user exercised the rebuilt development plugin against localhost:5173: cancelled/disconnected one attempt, reconnected and applied the mappings. Screenshots show test-project, Library · 21 tokens, synchronized device state and one active web device connection.
- Post-run Figma MCP inspection confirmed exactly the same 21 variable IDs, all published keys and all values/alias targets. The collection retained its original ID/key and changed name from Example · Tokens to test-project · Tokens. Native before/after inventories: tmp/playground-before.json and tmp/playground-after.json. The inspected page reported no node-level bound properties; alias relationships and native identities were directly compared.
- The connected web state now offers Connect another file within Linked files instead of repeating the initial Connect Figma setup card. An isolated browser check passed initial pairing, linked-state rendering and opening/closing the secondary form. Capture: tmp/playground-reconciliation/connected-web.png.
- Strict compiler/source/lint checks and 53 focused controller, Worker and device-storage cases passed in 3.9 seconds. The seven-workflow browser budget and exclusion from Actions are unchanged.

## Boundaries

Compatible variables in one single-mode source collection are supported. Incompatible native types are reported rather than overwritten, and aliases whose targets are not mapped cannot be retained through this mapping flow. General multi-collection/mode migration is not implemented. No new broad browser suite or Actions browser execution is added.
