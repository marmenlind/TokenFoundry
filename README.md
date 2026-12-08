![TokenFoundry](figma/assets/community/TokenFoundry-cover.png)

# TokenFoundry

TokenFoundry is an editor and Figma plugin for [DTCG 2025.10](docs/dtcg-feature-checklist.md) design tokens and Resolver documents. Built with Kotlin `2.5.0`, Compose Multiplatform `1.13.0`, and Material 3, it targets **Kotlin/Wasm Web** and **JVM Desktop** from one shared UI and pure-Kotlin engine.

## Production & Release

- **Live web app:** [foundry.lindstruct.com](https://foundry.lindstruct.com/) — runs directly in your browser with no install, no account, and a built-in 21-token example project.
- **GitHub Release (`v0.1.0`):** [github.com/marmenlind/TokenFoundry/releases](https://github.com/marmenlind/TokenFoundry/releases) — download `tokenfoundry-figma-plugin.zip`, unzip it, and import `manifest.json` in Figma Desktop (**Plugins → Development → Import plugin from manifest…**). The plugin connects to `https://foundry.lindstruct.com/` out of the box.

## What to try

Everything below runs on both Web and Desktop with zero setup or API keys:

1. **Open the example project:** Select **Create**, enter a project name, keep **Include example tokens** checked, and create the project to load 21 tokens across `reference`, `system`, and `component` tiers (`examples/*.tokens.json`).
2. **Edit tokens, colors, and aliases:** Filter groups on the left, navigate cells with arrow keys, press `Enter` or `F2` to edit inline, and use the right inspector to switch between **Fields** and **JSON**, pick sRGB/OKLCH colors with live swatches in both **Value** and **Resolved**, and follow clickable token references and URLs.
3. **Author multi-context variants:** Open **Variants** (`Alt+V`) to create a DTCG Resolver document, manage sets and modifiers, compare resolved contexts, and export a snapshot.
4. **Review changes and save:** Press `Ctrl/Cmd+Z` and `Ctrl/Cmd+Shift+Z` to undo and redo, inspect token diffs in **Changes** (`Alt+4`), merge local folders at the token level, export a `.patch` or `.zip` project archive, or open a GitHub pull request in **Project** (`Alt+W`).
5. **Pair with Figma:** Open **Figma** (`Alt+5`) to link the Figma plugin, or click **Connect** / **Start from Figma variables** inside the plugin and choose **Create project & pair** in TokenFoundry to bootstrap a new project from an existing Figma file.
6. **Navigate cleanly:** Every project and view maps to a URL route (`/projects/<id>/<section>`) with browser Back/Forward support, and tapping `Alt` reveals keyboard key-tips across menus and tabs.

## Run locally

Requires **JDK 25** (`JAVA_HOME` configured) and **Node.js 24+**. On Windows, use `.\gradlew.bat` instead of `./gradlew`.

### Web (`wasmJs`)

```sh
cd kmp
./gradlew :app:wasmJsBrowserDevelopmentRun
```

Open `http://localhost:8081`.

### JVM Desktop (`desktop`)

```sh
cd kmp
./gradlew :app:run
```

Or build a self-contained native app image (no separate JVM needed at runtime):

```sh
cd kmp
./gradlew :app:createDistributable
```

### Optional: Local Worker & Figma plugin

Run the Cloudflare Worker and production Wasm web bundle together on `http://localhost:5173`:

```sh
npm ci
cd kmp && ./gradlew :app:wasmJsBrowserDistribution
cd .. && npm run build && npm run dev:worker
```

Build or package the TypeScript Figma plugin (`figma/dist/` or `dist/tokenfoundry-figma-plugin.zip`):

```sh
npm run build:figma
npm run bundle:figma
```

Import `figma/dist/manifest.json` in Figma Desktop (**Plugins → Development → Import plugin from manifest…**). See [Figma setup and sync guide](docs/figma.md).

## Architecture

- `kmp/core/model` — Domain types, sealed routes/dialogs/actions, undo history, and keyboard state machines.
- `kmp/core/platform` — Desktop filesystem/folder watcher/OS keychain/loopback OAuth (`desktopMain`) and File System Access API/IndexedDB recovery/browser bridge (`wasmJsMain`).
- `kmp/core/engine` — Pure `commonMain` Kotlin DTCG 2025.10 parser, color math, graph validator, Resolver engine, diffs, ZIP archives, and sync coordinators.
- `kmp/core/designsystem` — Material 3 theme, generated brand color schemes from `brand/color-theme.css`, bundled **Roboto** and **Noto Sans Mono** fonts, and accessible components.
- `kmp/feature/*` — Feature screens, dialogs, and scoped stores (`projects`, `tokens`, `variants`, `workspace`, `changes`, `figma`).
- `kmp/app` — Application shell (`FoundryApp`) and Desktop / Kotlin/Wasm entrypoints.
- `worker/`, `figma/`, `lib/` — Cloudflare Worker and Durable Objects backend, standalone TypeScript Figma plugin, and shared utilities.

More details: [KMP guide](kmp/README.md) · [Figma integration](docs/figma.md) · [DTCG 2025.10 conformance](docs/dtcg-feature-checklist.md) · [Behavioral contracts](kmp/docs/PARITY.md)

## Checks, CI & Deployment

Verify code style, build the web app and Figma plugin, and run tests:

```sh
node kmp/scripts/check-kotlin-style.mjs
npm ci
npm run check
cd kmp && ./gradlew desktopTest wasmJsBrowserTest
```

GitHub Actions workflows live in [`.github/workflows/check.yml`](.github/workflows/check.yml) and [`.github/workflows/release.yml`](.github/workflows/release.yml) (which publishes `tokenfoundry-figma-plugin.zip` and optional desktop installers on version tags).

To deploy the hosted Worker to [foundry.lindstruct.com](https://foundry.lindstruct.com/):

```sh
cd kmp && ./gradlew :app:wasmJsBrowserDistribution
cd .. && npm run build
npm run build:worker
npm run deploy:public
```

Register a public GitHub App with **Contents** and **Pull requests** (read & write) permissions and callback URL `https://foundry.lindstruct.com/git/callback`. Anonymous browser sessions expire after 30 days of inactivity.

| Worker variable / secret | Value |
| --- | --- |
| `EDITOR_ORIGIN` | `https://foundry.lindstruct.com` |
| `GITHUB_CLIENT_ID` | Public GitHub App client ID |
| `GITHUB_APP_SLUG` | Public GitHub App URL slug |
| `GITHUB_CLIENT_SECRET` | Public GitHub App client secret (secret) |
| `GIT_SESSION_KEY` | Random 32-byte unpadded base64url key (secret) |
| `FIGMA_CONNECTION_KEY` | Random 32-byte hex key for Figma grant/invite HMACs (secret) |
