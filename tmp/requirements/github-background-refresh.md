# Background GitHub updates

Repository update checks are explicit through Check for updates. Opening or resuming a project, returning focus and network reconnection must not trigger a GitHub update check. Initial account loading and explicit authentication changes remain; account queries do not refresh on focus, reconnection or component remount. Opening a repository and saving still read the checkpoints needed for those requested operations.

GitHub update checks must leave project navigation and editing usable. Only the check action shows its own loading state. Publishing retains its existing write safeguards.

Apply a fetched checkpoint against the current draft, including edits committed during the request. If a form or reconciliation is open, wait until it finishes before applying the checkpoint. Preserve existing three-way conflict and source-rename review.

Ignore responses belonging to a closed project or superseded repository checkpoint. Coalesce overlapping checks for the same project and checkpoint. Failures must leave edits available.

## Verified 2026-11-29

Extended the existing Git publication browser workflow without increasing the seven-case budget. It holds the GitHub response while navigating, committing an edit and typing another value into an open form. On release, the form retains its value; submitting it combines that value with the independent upstream edit. Publication creates the next merge request with both changes. A second held response released after closing the project and creating another leaves the new project intact.

The focused browser workflow passed in 8.2 seconds using the frontend, actual Worker handler and simulated GitHub transport. This does not exercise live GitHub latency or authorization. Strict type checks, source conventions, typed lint and the local production build passed. No push or deployment.
