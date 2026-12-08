# TokenFoundry for Kotlin Multiplatform

The primary TokenFoundry client, built with Kotlin `2.5.0`, Compose Multiplatform `1.13.0`, and Material 3 for **JVM Desktop** and **Kotlin/Wasm Web**. Both targets share the UI, state coordinators, and pure-Kotlin DTCG 2025.10 engine in `commonMain`, and connect to the repository's Cloudflare Worker and Durable Object backend (`../worker/`).

## Requirements

- **JDK 25** with `JAVA_HOME` configured (Gradle `9.9.3` is included through the wrapper).
- **Node.js 24+** on `PATH` (used by `scripts/generate-brand.mjs` and `scripts/generate-examples.mjs` during Gradle compilation).
- A WasmGC-capable browser (current Chromium, Edge, Firefox, or Safari) for web targets.
- Internet access on the first Gradle run to download pinned Kotlin/Compose dependencies.

Install root npm packages (`npm ci` from the repository root) before running the Node development servers, Worker proxy, or Playwright tests.

On Windows, use `.\gradlew.bat` instead of `./gradlew`. On macOS and Linux, run `chmod +x gradlew` if the wrapper is not yet executable.

## Run desktop

```sh
cd kmp
./gradlew :app:run
```

Choose **Create**, enter a project name, and keep **Include example tokens** checked to open the built-in 21-token example (`examples/*.tokens.json`). Choose **Open → Folder** for a local token project. **Save** (`Ctrl/Cmd+S`) chooses a folder on first save, opens a combined source review, and reuses that folder thereafter. Portable ZIP project archives are available under **File → Save project archive…**.

Desktop recovery copies are stored under `%APPDATA%/TokenFoundry/KMP` on Windows and `~/TokenFoundry/KMP` elsewhere. Native sessions are stored separately with permissions restricted to the current OS user. **Sign in** opens the system browser and completes OAuth via the Worker's loopback callback.

Desktop defaults to `https://foundry.lindstruct.com`. Open **Help → Settings** or connection settings on **Projects** to point it at a local Worker (`http://localhost:5173`).

## Run web

Launch directly via Gradle:

```sh
cd kmp
./gradlew :app:wasmJsBrowserDevelopmentRun
```

Or build once and serve with the KMP static server (which proxies `/git/*` and `/figma/*` to `http://localhost:5173`, configurable via `FOUNDRY_BACKEND` and `FOUNDRY_KMP_PORT`):

```sh
cd kmp
./gradlew :app:wasmJsBrowserDevelopmentWebpack
node scripts/serve.mjs
```

Open `http://127.0.0.1:8081`. Offline editing, import/export, and IndexedDB recovery work with zero backend setup. `index.html` uses `<base href="/">` and `scripts/serve.mjs` provides an SPA fallback so path-based project routes (`/projects/<id>/<section>`) reload cleanly alongside browser Back/Forward navigation. Start `npm run dev:worker` from the repository root if you want local GitHub or Figma Worker support on port `5173`.

To serve production Wasm assets and the Worker together on one origin (`http://localhost:8081`):

```sh
cd kmp
./gradlew :app:wasmJsBrowserDistribution
node scripts/dev-worker.mjs
```

## Key workflows

1. **Tokens (`Alt+T`):** Open example or folder tokens, search and filter the left group tree, navigate the grid with arrow keys, press `Enter` or `F2` to edit a cell, and commit down the column with `Enter` or advance across inspector fields with `Tab`.
2. **Bulk editing & creation:** Multi-select rows (`Space`, `Shift+Up/Down`, `Ctrl/Cmd+A`) and open **Edit** for bulk edits, moves, duplication, copy/paste, and deletion. **New token** and **New group** target the selected group by default.
3. **Variants (`Alt+V`):** Create or open a Resolver document, author sets and modifiers, switch contexts, compare results, and export a resolved snapshot.
4. **Project & Changes (`Alt+W`, `Alt+4`):** Manage source files and save destinations on **Project**, inspect token diffs with color swatches and revert individual changes on **Changes**, and import or export patches and proposals.
5. **Figma (`Alt+5`):** Create a one-time connection code or approve a pairing link from the Figma plugin. Concurrent changes surface explicit three-way conflict choices (source, Figma, or custom value).

Tap `Alt` for key-tips (`F`/`E`/`I`/`K` for File/Edit/View/Help; `T`/`V`/`W`/`4`/`5` for Tokens/Variants/Project/Changes/Figma). `Ctrl/Cmd+S` reviews changes to save, and `Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z` / `Ctrl/Cmd+Y` controls undo and redo.

## Tests and checks

Behavioral and keyboard contracts live in [docs/PARITY.md](docs/PARITY.md).

From the repository root:

```sh
node kmp/scripts/check-kotlin-style.mjs
npm ci
npm run check
npx playwright install chromium
```

From `kmp/`:

```sh
./gradlew desktopTest wasmJsBrowserTest :app:wasmJsBrowserDistribution
```

Then from the repository root (or using `npm run test:browser`):

```sh
npx playwright test --config kmp/playwright.config.mjs
```

Desktop Compose UI tests require a graphical session; on Linux CI run Gradle under `xvfb-run -a`. Test reports are written under `kmp/app/build/reports/tests` and `kmp/core/*/build/reports/tests`, with Playwright traces under `kmp/test-results/browser`.

To test against the local single-origin Worker build instead of `serve.mjs`, run `node scripts/dev-worker.mjs` from `kmp/` and set `FOUNDRY_KMP_TEST_ORIGIN=http://localhost:8081` before running Playwright.

## Packaging builds

```sh
cd kmp
./gradlew :app:wasmJsBrowserDistribution
./gradlew :app:createDistributable
```

- Wasm production assets: `kmp/app/build/dist/wasmJs/productionExecutable` (`npm run build` at the root mirrors these into `dist/`).
- Desktop app image: `kmp/app/build/compose/binaries/main/app` (`nativeDistributions` configures app icons, vendor `Lindstruct`, Windows `upgradeUuid`, and macOS `bundleID`; `.github/workflows/release.yml` can optionally run a tagged desktop matrix build).
- Windows executable: `kmp/app/build/compose/binaries/main/app/TokenFoundry/TokenFoundry.exe` (`TokenFoundry.exe --verify-runtime` tests headless startup and token engine verification).

Run development webpack and production distribution in separate Gradle invocations, as Kotlin/Wasm shares intermediate executable outputs between them.

## Architecture

- `core/model` — Domain types, sealed navigation/dialog/action models, undo history, and keyboard state machines. No Compose UI dependencies.
- `core/platform` — `Platform` interface with `desktopMain` (local filesystem, atomic saves, folder monitor, OS session storage, browser sign-in), `wasmJsMain` (browser APIs, IndexedDB recovery, JS bridge), and `MemoryPlatform` test double.
- `core/engine` — Pure `commonMain` Kotlin DTCG 2025.10 parser, color math, graph validation, Resolver engine, unified diff, ZIP archives, and sync/review coordinators.
- `core/designsystem` — Material 3 theme, generated brand color schemes (`../brand/color-theme.css`), bundled Roboto and Noto Sans Mono fonts, and component primitives. See [the component audit](docs/COMPONENTS.md).
- `feature/*` — Feature screens, feature dialogs, and scoped stores (`projects`, `tokens`, `variants`, `workspace`, `changes`, `figma`).
- `app` — Application shell, shortcuts, key-tips, and Desktop / Wasm entrypoints.
