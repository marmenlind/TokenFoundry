# Serving the frontend during local builds

The frontend build must leave the currently served directory intact until a complete build is ready. Publish assets before replacing index.html. Remove obsolete output files afterward. A failed build must preserve the previous frontend.

## Verified 2026-11-29

The reported localhost server returned the Worker API's JSON 404 for both / and /workspace. A separate server on 127.0.0.1:5173 served HTML correctly. Two Wrangler processes were listening on different loopback addresses. The broken process's log recorded removal of dist/index.html and dist/assets during a build without their corresponding additions. Rebuilding a separate served directory reproduced ten failed requests during the rebuild.

Changed npm run build to stage the Vite output under .wrangler, then move completed files into dist without removing the served directory or its asset subdirectories. Publish index.html last and remove obsolete files after publication. Refreshed the existing configuration watchers without stopping either local server. Both addresses then returned HTTP 200 for all 316 requests sampled during a build. An intentionally failed build in an isolated directory preserved its previous frontend. Strict type checking, source conventions and typed lint passed.

No application routes, GitHub update triggers, cloud-sync polling, deployments or production settings changed. The two existing local servers remain separate processes with separate origins; no session or project storage was removed.

Later diagnosis on 2026-11-30 found a separate cause of Git API 404s: the two loopback listeners expected different origins. See local-dev-origin.md. The build change addresses live frontend replacement; it does not correct an origin mismatch between two running servers. The stale process has now been stopped.
