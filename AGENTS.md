# TokenFoundry — Engineering & Testing Guidelines

TokenFoundry is a Kotlin Multiplatform (Compose Multiplatform) application targeting JVM desktop and Kotlin/Wasm web, backed by a Cloudflare Worker / Durable Object backend (`worker/`) and a TypeScript Figma plugin (`figma/`).

## KMP Architecture (`kmp/`)

- **Module boundaries:**
  - `core/model` (`com.lindstruct.foundry.model`) — Pure Kotlin domain types, sealed routes/dialogs/actions, undo history, and grid/key state machines. No Compose UI dependencies.
  - `core/platform` (`com.lindstruct.foundry.platform`) — Platform boundary (`Platform`) with `desktopMain`, `wasmJsMain`, and test fakes (`MemoryPlatform`).
  - `core/engine` (`com.lindstruct.foundry.engine`) — Pure `commonMain` Kotlin domain engine runtime, domain bridge, and workspace/sync coordinators (no GraalJS or `engine.js`).
  - `core/designsystem` (`com.lindstruct.foundry.designsystem`) — Material 3 theme, generated brand color schemes, fonts, Material Symbols, M3 component wrappers, and `MaterialActionList` / `GroupList`.
  - `feature/*` (`projects`, `tokens`, `variants`, `workspace`, `changes`, `figma`) — Feature screens, feature dialogs, and scoped feature stores.
  - `app` (`com.lindstruct.foundry`) — Thin application shell wiring features, top-level navigation, shortcuts/key-tips, and desktop/web entrypoints.
- **Dependency rule:** `feature/*` modules depend only on `core/*`. Never introduce lateral dependencies between features or pass a monolithic god-controller into composables.
- **Type safety:** Use sealed interfaces/classes and enums for routes, dialogs, and drafts. Avoid stringly-typed flags or raw `JsonObject`/`JsonArray` bags in UI layers.
- **No React / `editor/` coupling:** KMP and `figma/` must not import from `editor/` or `@token-catalog/forge-react`.
- **Kotlin style:** Official Kotlin style, max line length 120 characters (excluding URLs/generated files/raw SVG path literals), no semicolon-chained statements, and descriptive parameter names (never single-letter `c` for controllers/stores).

## Performance Discipline (Large / MD3 Token Sets)

- Never serialize the full workspace state for test hooks in production paths.
- Keep grid rows lightweight (`TokenSummary`); load raw token AST nodes, origins, references, consumers, and file diffs lazily on demand.
- Do not call the domain engine or parse large JSON strings inside `@Composable` bodies.
- Virtualize large trees, picker lists, and diffs with `LazyColumn`.
- Separate ephemeral UI layout preferences from durable project recovery persistence.

## Testing Pyramid & Discipline

1. **Pure Logic & Store Tests (`commonTest`, ~75%):**
   - Test domain logic, undo/redo, filtering, conflict resolution, recovery concurrency, keyboard state machines, and Worker client flows against `MemoryPlatform`.
2. **Compose UI & Accessibility Contract Tests (`desktopTest`, ~20%):**
   - Test real Compose interactions, keyboard traversal, focus restoration, and accessibility semantics.
   - **NEVER assert pixel coordinates, `boundingBox()` geometry, or exact layout offsets.** Visual layout checks are for human review, not brittle assertions.
3. **Browser Smoke E2E (`kmp/tests/browser.spec.mjs`, <= 20 tests):**
   - Reserved strictly for browser/Wasm runtime concerns: Wasm boot, font asset serving, File System Access / download, IndexedDB recovery, clipboard/keyboard JS bridge, and Worker integration smoke checks.
   - Never test business logic or duplicate unit tests in Playwright.
   - Run Chromium on PRs; reserve cross-browser runs for release verification.
   - Run only affected module tests (`desktopTest` / `commonTest`) during iterative edits; run the full cross-platform suite before handoff.
