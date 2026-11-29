# GitHub sign-in recovery

The repository dialog must keep sign-in available when its account-status request fails or access is denied. A failed check offers Retry. Retrying the account check is explicit; focus, network reconnection and component remount do not retry it. Successful authentication still refreshes the account through its existing completion message.

## Verified 2026-11-30

The screenshot's empty dialog was caused by requiring a successful signed-out response before rendering the sign-in action. A failed account query displayed a snackbar but removed the action needed to sign in. The local session endpoints now return the expected unauthorized response for an unsigned request.

Extended the existing Git browser workflow to keep the account endpoint failing with the reported 404, check that the sign-in action remains available, then explicitly retry against the actual Worker harness and complete the existing repository save/update/merge workflow. No additional browser case or automatic Actions execution was added.

The focused workflow passed in 9.0 seconds. Strict type checking, source conventions, typed lint and the local build passed. Both localhost and 127.0.0.1 sign-in endpoints returned 303 to GitHub's OAuth authorization page with a state cookie. This verifies the sign-in entry point; no user account was signed in by the agent.
