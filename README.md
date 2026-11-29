# TokenFoundry

Browser-based editor for DTCG design token files and Resolver documents. Open a
local folder or connect a GitHub repository, edit tokens in a table, and review
the combined file diff before saving.

Hosted at [foundry.lindstruct.com](https://foundry.lindstruct.com/).

## Features

- **Local files & folders:** Recognizes DTCG tokens and Resolver documents in
  `.json`, `tokens.json`, `*.tokens.json`, `*.tokens`, and `*.resolver.json`
  (skipping `.git`, `node_modules`, and `dist`). Saves directly to disk via the
  File System Access API (checking for external edits), downloads a unified
  `git apply` patch, or exports single-file JSON.
- **DTCG 2025.10 editing:** Full support for Format, Color, and Resolver
  documents—group `$extends`, `$root` group values, JSON Pointer field
  references, all 13 token types, multi-context variants, diagnostics, undo/redo,
  and bulk edits. See [DTCG 2025.10 conformance](docs/dtcg-feature-checklist.md).
- **Hosted GitHub mode:** Optional Cloudflare Worker connector for opening pull
  requests against configured repositories.

## Run locally

Requires Node.js 24+.

```sh
npm ci
npm run check
npm run dev
```

`npm run build` outputs the static site to `dist/`. Run browser integration
tests with:

```sh
npx playwright install chromium firefox
npm run test:browser
```

## Work on the UI

TokenFoundry is a React + Vite app. `lib/` owns token parsing, references, and
reviewed diffs; `editor/main.tsx` owns workspace navigation (`Tokens`,
`Variants`, `Workspace`, `Changes`, `Figma`) and state; `editor/token-grid.tsx`
owns grid navigation, selection, and cell editing; `editor/workspace-pages.tsx`
owns the workspace, Figma, and changes views; `editor/workspace.css` owns layout.

UI controls come from `@token-catalog/forge-react` (bundled as a pinned tarball
in `vendor/`). Import its stylesheet once, place `data-component-assets` on the
workspace and any portals, and set `data-theme` / `data-contrast` on `<html>`.
The editor and Figma UI import `brand/color-theme.css` after Forge's stylesheet.
It is generated in [lindstruct-brand](https://github.com/marmenlind/lindstruct-brand);
run `npm run sync` there to refresh the theme and its recorded source revision.

To update Forge React from [TokenCatalog](https://github.com/marmenlind/TokenCatalog/tree/main/forge/react),
pack the new tarball into `vendor/`, install it, and remove the old tarball:

```sh
npm install "./vendor/token-catalog-forge-react-VERSION.tgz"
```

Commit the tarball, `package.json`, and `package-lock.json` together, then run
`npm run check`, `npm run build`, and `npm run test:browser`.

## Imports

### Figma

Open the **Figma** view in TokenFoundry (or the **Workspace** tab in the
development plugin) to pair a Figma file with the active workspace or download a
source snapshot for offline import. Plugin edits sync into the shared workspace
draft, and concurrent changes appear in **Changes** (or **Figma**) for
three-way review. Source files, references, units, and metadata stay in
TokenFoundry. See [Figma setup and sync guide](docs/figma.md).

Once a GitHub pull request is created, subsequent saves update the same branch
from its latest saved commit. Release and library publication remain separate
steps after merging.

**File → Recover local work…** restores local browser recovery copies of source
edits, baselines, pinned GitHub proposals, and unfinished forms. Recovery copies
can also be downloaded and reopened.

### Value proposals
Choose **File → Import proposal…** to apply a `token-proposal.json` (e.g. from a
Figma plugin) matched by token path. If any `before` value differs from the open
workspace, the import stops and names the token:

```json
{
  "schemaVersion": 1,
  "changes": [
    { "path": "reference.space.small", "before": { "value": 8, "unit": "px" }, "after": { "value": 12, "unit": "px" } }
  ]
}
```

Producers can also open Foundry with `#proposal=<percent-encoded JSON>` (up to
8,000 encoded characters); the editor strips the fragment and holds the proposal
in memory for review.

## Deployment

Run `npm run deploy:public` (uses `wrangler.public.jsonc`, `npm run build:worker`
to validate locally) from a clean checkout with Wrangler signed in to deploy the
static editor, shared workspace Durable Objects, Figma sync relay, and GitHub
connector to [foundry.lindstruct.com](https://foundry.lindstruct.com/).

Register a public GitHub App with **Contents** and **Pull requests** (read &
write) permissions and callback URL `https://foundry.lindstruct.com/git/callback`,
so users can install it on selected repositories. Anonymous browser and native
sessions can sync Figma workspaces immediately without signing in, and expire
after 30 days of inactivity when not linked to a repository.

| Worker variable / secret | Value |
| --- | --- |
| `EDITOR_ORIGIN` | `https://foundry.lindstruct.com` |
| `GITHUB_CLIENT_ID` | Public GitHub App client ID |
| `GITHUB_APP_SLUG` | Public GitHub App URL slug |
| `GITHUB_CLIENT_SECRET` | Public GitHub App client secret (secret) |
| `GIT_SESSION_KEY` | Random 32-byte unpadded base64url key (secret) |
| `FIGMA_CONNECTION_KEY` | Random 32-byte hex key for Figma grant/invite HMACs (secret) |

Connected workspaces read the default branch at a pinned commit and open pull
requests against existing `*.tokens.json`, `*.tokens`, and `tokens.json` files
(limits: 40 files / 2 MiB per workspace, 512 KiB per file, 16 changed files per
PR). If the base branch moves during review, **Review latest revision** rebases
independent definitions, including edits in the same file. Conflicting
definitions are reviewed in the editor before the merged result is saved.
