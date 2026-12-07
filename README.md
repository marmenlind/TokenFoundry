# TokenFoundry

TokenFoundry is a Kotlin Multiplatform editor for [DTCG 2025.10](docs/dtcg-feature-checklist.md) design tokens and Resolver documents. Built with Kotlin `2.5.0`, Compose Multiplatform `1.13.0`, and Material 3, it runs natively on **JVM Desktop** (Windows, macOS, Linux) and **Kotlin/Wasm Web** from one shared UI and pure-Kotlin domain engine.

Both targets run out of the box with no API keys or extra configuration required:
- Offline editing, local folders, ZIP project archives, and recovery persistence work with zero external services.
- A built-in 21-token example project (`examples/*.tokens.json`) lets you explore tokens, aliases, variants, and diffs immediately.
- Cloud sync, GitHub pull requests, and Figma pairing connect by default to [foundry.lindstruct.com](https://foundry.lindstruct.com/).

## Requirements

- **JDK 25** with `JAVA_HOME` configured (Gradle `9.9.3` is included via `kmp/gradlew` and `kmp/gradlew.bat`).
- **Node.js 24+** on `PATH` (Gradle runs small Node scripts to generate the brand color scheme and bundled example tokens; `npm ci` is only needed if you run the local Worker, Figma plugin build, or Playwright tests).
- A WasmGC-capable browser (current Chrome, Edge, Firefox, or Safari) for the web target.

On Windows, substitute `.\gradlew.bat` for `./gradlew`. On macOS and Linux, run `chmod +x kmp/gradlew` if needed.

## Launch on all targets

### JVM Desktop (`desktop`)

Run directly from `kmp/`:

```sh
cd kmp
./gradlew :app:run
```

To build a self-contained native application image (no separate JVM needed at runtime):

```sh
cd kmp
./gradlew :app:createDistributable
```

The packaged app image is written under `kmp/app/build/compose/binaries/main/app`. On Windows, `TokenFoundry.exe --verify-runtime` verifies headless JVM startup and DTCG token resolution without opening a window.

### Kotlin/Wasm Web (`wasmJs`)

Run directly with Gradle (no `npm ci` required):

```sh
cd kmp
./gradlew :app:wasmJsBrowserDevelopmentRun
```

Open `http://localhost:8081`.

Or build the optimized production bundle and serve it with Node.js (requires `npm ci` at the repository root):

```sh
npm ci
cd kmp && ./gradlew :app:wasmJsBrowserDistribution
cd .. && npm run build && npm run dev
```

Open `http://127.0.0.1:8081`. The live hosted web build is also available at [foundry.lindstruct.com](https://foundry.lindstruct.com/).

### Optional: Local Worker & Figma plugin

To run the Cloudflare Worker and Durable Objects locally alongside the Wasm editor on a single origin (`http://localhost:5173`):

```sh
npm ci
cd kmp && ./gradlew :app:wasmJsBrowserDistribution
cd .. && npm run build && npm run dev:worker
```

To build and load the TypeScript Figma plugin (`figma/dist/`):

```sh
npm run build:figma
```

Import `figma/manifest.json` in Figma Desktop (**Plugins → Development → Import plugin from manifest…**). See [Figma setup and sync guide](docs/figma.md) for local and hosted pairing details.

## Try key features

Everything below works immediately on both Desktop and Web with no account or API setup:

1. **Open the built-in example project:** Click **Create**, enter a project name, keep **Include example tokens** checked, and create the project. This loads 21 DTCG tokens across `reference`, `system`, and `component` tiers (`examples/*.tokens.json`).
2. **Edit tokens, colors, and aliases:** Filter by group in the left tree, move across rows with arrow keys, press `Enter` or `F2` to edit inline, or use the right inspector to edit DTCG sRGB/OKLCH colors, toggle between structured fields and raw JSON (**Edit as JSON**), and pick aliases such as `{reference.color.ocean}`. Use **New token** or **New group** to add entries, or select multiple rows (`Space`, `Shift+Up/Down`, `Ctrl/Cmd+A`) for bulk edits and moves.
3. **Author multi-context variants (DTCG Resolver):** Switch to **Variants** (`Alt+V`), create a Resolver document, add sets and modifiers (such as themes or densities), switch active contexts, compare resolved token values, and export a resolved snapshot.
4. **Review diffs, undo/redo, and save:** Press `Ctrl/Cmd+Z` and `Ctrl/Cmd+Shift+Z` to undo and redo edits. Open **Changes** (`Alt+4`) to inspect token diffs with color swatches, revert single tokens or files, and import or export unified patches and change proposals (`token-proposal.json`). Press `Ctrl/Cmd+S` or open **Project** (`Alt+W`) to review combined file diffs and save to a local folder, download a portable project ZIP, or open a GitHub pull request.
5. **Sync with Figma:** Open **Figma** (`Alt+5`) to generate a one-time pairing code or approve a link from the TokenFoundry Figma plugin. Concurrent edits present a three-way conflict review (keep source, keep Figma, or enter a custom value).
6. **Navigate with keyboard shortcuts:** Tap `Alt` to display key-tips (`F`/`E`/`I`/`K` for File/Edit/View/Help; `T`/`V`/`W`/`4`/`5` for Tokens/Variants/Project/Changes/Figma).

## Architecture

- `kmp/core/model` — Pure Kotlin domain types, sealed routes/dialogs/actions, undo history, and keyboard state machines.
- `kmp/core/platform` — Platform implementations: local folder access, file watching, OS session storage, and loopback OAuth (`desktopMain`); File System Access API, IndexedDB recovery, and browser JS bridge (`wasmJsMain`).
- `kmp/core/engine` — Pure `commonMain` Kotlin DTCG 2025.10 parser, color math, graph validator, Resolver engine, unified diff, ZIP archives, and sync coordinators.
- `kmp/core/designsystem` — Material 3 theme, generated brand color schemes from `brand/color-theme.css`, bundled Roboto and Roboto Mono fonts, and accessible list/chrome components.
- `kmp/feature/*` — Feature screens, dialogs, and scoped stores (`projects`, `tokens`, `variants`, `workspace`, `changes`, `figma`).
- `kmp/app` — Application shell and Desktop / Kotlin/Wasm entrypoints.
- `worker/`, `figma/`, `lib/` — Cloudflare Worker and Durable Object sync/GitHub backend, TypeScript Figma plugin, and shared TypeScript utilities.

See [DTCG 2025.10 conformance](docs/dtcg-feature-checklist.md), [KMP guide](kmp/README.md), and [behavioral and keyboard contracts](kmp/docs/PARITY.md) for module details.

## Tests and verification

From the repository root:

```sh
node kmp/scripts/check-kotlin-style.mjs
npm ci
npm run check
cd kmp && ./gradlew desktopTest wasmJsBrowserTest
cd ..
npx playwright install chromium
npm run test:browser
```

## Deployment

Maintainers deploying the hosted Worker to [foundry.lindstruct.com](https://foundry.lindstruct.com/) can validate and deploy with Wrangler from a clean checkout:

```sh
cd kmp && ./gradlew :app:wasmJsBrowserDistribution
cd .. && npm run build
npm run build:worker
npm run deploy:public
```

Register a public GitHub App with **Contents** and **Pull requests** (read & write) permissions and callback URL `https://foundry.lindstruct.com/git/callback`. Anonymous sessions can pair with Figma without signing in and expire after 30 days of inactivity.

| Worker variable / secret | Value |
| --- | --- |
| `EDITOR_ORIGIN` | `https://foundry.lindstruct.com` |
| `GITHUB_CLIENT_ID` | Public GitHub App client ID |
| `GITHUB_APP_SLUG` | Public GitHub App URL slug |
| `GITHUB_CLIENT_SECRET` | Public GitHub App client secret (secret) |
| `GIT_SESSION_KEY` | Random 32-byte unpadded base64url key (secret) |
| `FIGMA_CONNECTION_KEY` | Random 32-byte hex key for Figma grant/invite HMACs (secret) |
