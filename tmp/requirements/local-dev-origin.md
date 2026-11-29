# One local Worker origin

Use http://localhost:5173 for the local Worker frontend, API and GitHub callback. Check both IPv4 and IPv6 listeners before starting the dev command. If either address already has a server on that port, fail before building or starting another Worker. Keep production origin checks unchanged.

## Verified 2026-11-30

Forced-address requests reproduced the browser discrepancy with the exact same localhost URL. IPv4 reached an old Wrangler process configured with EDITOR_ORIGIN=http://127.0.0.1:5173 and received 404 for /git/session, /git/sign-in and /git/workspaces. IPv6 reached the newer process configured for localhost and received 401, 303 and 200 respectively. The API's exact origin check explains the old process's rejection. Browser address selection exposed the different servers; private browsing was not the cause of that rejection.

Stopped the verified stale IPv4 Wrangler process tree and started one localhost Worker. One process now listens on both loopback addresses. Forced IPv4 and IPv6 checks both returned 401 for the unsigned session, 303 to GitHub for sign-in and 200 for the project list. A duplicate dev startup failed before running a build.

Used isolated headless Chromium and Firefox contexts against the actual local frontend and Worker. Both opened GitHub's real login form from the repository dialog, retained the OAuth state cookie for /git/callback and requested the localhost callback. No credentials were entered and the OAuth callback was not completed. No browser profile, local project storage or server persistence was cleared. Static type, source and typed-lint checks passed. No push or deployment.
