# Figma and TokenFoundry

The TokenFoundry Figma plugin edits Figma variables mapped from a DTCG source workspace while keeping TokenFoundry as the source of truth for files, references, units, and metadata. Figma holds the rendered variable projection and a revisioned copy of the source snapshot.

## Install prebuilt plugin

Download `tokenfoundry-figma-plugin.zip` from [GitHub Releases](https://github.com/marmenlind/TokenFoundry/releases), extract the archive (`manifest.json`, `code.js`, `ui.html`), and import `manifest.json` in Figma Desktop (**Plugins → Development → Import plugin from manifest…**). The prebuilt plugin connects to `https://foundry.lindstruct.com`.

## Local development setup

Run from the `token-foundry` root with Node.js 24 or later:

```powershell
npm ci
npm run check
$env:FOUNDRY_FIGMA_LIBRARY = '../sevan-design-system/figma/library.ts'
npm run build:figma
npm run bundle:figma
node scripts/figma-snapshot.ts ../sevan-design-system/tokens figma/dist/sevan-source.json Sevan
npm run build
npm run dev:worker
```

In desktop Figma, choose **Plugins → Development → Import plugin from manifest…** and select `figma/dist/manifest.json` (or `npm run bundle:figma` to write `dist/tokenfoundry-figma-plugin.zip`). Plugin output is written to `figma/dist/`, separate from the web app build in `dist/`.

- **Registered plugin ID:** Keep the maintained plugin ID in `figma/dist/manifest.json`; private plugin metadata in Figma is scoped to that ID.
- **System adapter:** `FOUNDRY_FIGMA_LIBRARY` injects a design-system component builder (for example Sevan's `figma/library.ts`). Without it, `npm run build:figma` builds the generic token-only plugin.
- **Private API flag:** `FOUNDRY_FIGMA_PRIVATE_API=1` enables Figma's private development APIs (such as reading `fileKey`) locally; ordinary builds work without it.
- **Workers & Durable Objects:** When testing hosted sync locally or on staging, ensure Durable Object code updates apply immediately rather than waiting on delayed rollout defaults so client storage journals and server state versions stay aligned.

## Plugin views

The plugin shell organizes work across three bottom-navigation views:

- **Tokens:** Searchable and browsable token tree (**All tokens**) alongside a live **Selection** inspector (`All tokens | Selection`). In **All tokens**, select layers in Figma to see the `"N layers selected"` bar with an **Apply to nested** toggle and apply compatible variables (`color`, `dimension`, `number`, `fontFamily`, `fontWeight`), composite styles (`typography`, `shadow`, `gradient`), and stroke properties (`border`, `strokeStyle`) via native Figma bindings. You can also **Select matching layers** across the page from any token row, create new tokens (**New token** in Library files), and edit `$extensions["com.figma"]` publishing & scopes. In **Selection**, inspect variable and style bindings across selected layers (aggregated when multiple layers are selected), see `$deprecated` and broken references, and **Swap…** (across `selection`, `subtree`, or `page`), **Detach**, **Select matching layers**, or inspect token definitions.
- **Changes:** Local diff list (`before → after` with per-token **Revert**), an opt-in **New Figma variables** card to adopt newly created local variables inside managed collections into your Foundry source, sync status, interrupted pull recovery, native unit reviews, incoming three-way conflict reviews, and proposal downloads.
- **Project:** One-click project pairing, **Start from Figma variables** local bootstrap, custom Foundry URL override, pairing/connection code input, **Sync foundations** (under **Library maintenance**), and offline snapshot/edit file controls.

## Workspace workflow

1. **Open a project:** In TokenFoundry, open **Project** to load a GitHub repository (`Choose repository`), create a project, or open a local folder. Name projects so concurrent drafts stay distinct. Or start directly in Figma by selecting **Start from Figma variables** on an unlinked file or pairing into TokenFoundry with **Create project & pair**.
2. **Connect a Figma file:** Open the plugin in Figma, switch to **Project**, and click **Connect**. TokenFoundry opens in your browser to create a project (**Create project & pair**) or link the shared workspace, select **Library** or **Concept**, and approve the connection (or issue a one-time pairing code under **Manual connection**).
   - **Library** files import, create, and edit token definitions in the shared workspace draft as well as bind tokens on canvas layers.
   - **Concept** files bind shared library variables and styles on canvas layers, swap or detach bindings, and select matching layers without modifying shared token definitions locally.
3. **Edit variables:** In the library plugin's **Tokens** view, change variable values or aliases and click **Apply in Figma**. Unchanged values perform no write. Unfinished edits are stored per token on the device so reopening the plugin resumes your draft input.
4. **Automatic sync:** Accepted plugin edits sync directly into the workspace draft without manual Send/Share/Pull steps. **Saved to workspace** confirms draft persistence; saving a GitHub commit or pull request happens separately in TokenFoundry.
5. **Resolve conflicts:** Concurrent edits to the same token appear in **Changes** with **Before**, **Figma**, **Foundry**, and optional **Current Figma** values. Choose a side or enter a custom value or reference, then apply the resolution. Unfinished custom inputs survive reloads and source updates (reselecting a resolution option is required if the underlying values changed).
6. **Submit to GitHub:** In TokenFoundry's **Changes** view, select **Review and save proposal** to inspect affected tokens, resolved values, and file diffs before creating or updating the pull request. Interrupted Git saves are journaled and can be resumed via **Resume reviewed save**.

## Device connections, security, and copied files

- Scoped 256-bit connection capabilities are stored in Figma device storage (`clientStorage`), never inside document metadata or downloadable recovery exports.
- GitHub and Cloudflare credentials never enter the plugin sandbox.
- Grants expire automatically (default 8 hours). Reconnecting renews device access without touching the workspace draft.
- Each connected device tracks its own baseline revision, offered snapshot, receipt sequence, and queued conflict reviews independently. Active device grants can be managed or revoked individually from TokenFoundry's **Figma** view.
- Duplicating a Figma file assigns new native collection/file identities; copied files cannot silently reuse the original file's write capability and must pair explicitly if needed.

## Source fidelity, scopes, composite styles, and unit boundaries

For the complete architecture and binding specification, see [docs/figma-assignment-spec.md](figma-assignment-spec.md).

The Figma bridge maps:
- **Variables (publishable by default):** **colors (sRGB + alpha)**, **numbers**, **dimensions (`px`, `dp`, `sp`)**, **durations (`TIMING`, stored natively in seconds while preserving authored `ms`/`s`)**, **cubic Bézier easings (`EASING`, preserving control points and rejecting native presets until repaired)**, **font weights**, and **single font family strings**. All variables default to `hiddenFromPublishing = false` with type/path-appropriate scopes unless overridden explicitly via `$extensions["com.figma"]` (`scopes` and `hiddenFromPublishing`).
- **Composite Styles:** Valid **`typography`** (`TextStyle`), **`shadow`** (`EffectStyle`), and **`gradient`** (`PaintStyle`) tokens automatically sync to native Figma styles tagged for round-trip updates, with variable aliases bound natively to subfields (`fontFamily`, `fontSize`, `fontWeight`, `letterSpacing`, `lineHeight`, shadow `color`/`radius`/`spread`/`offsetX`/`offsetY`, and gradient stop colors).
- **Direct layer properties:** **`border`** and **`strokeStyle`** tokens apply natively to layer stroke color/weight variables and `dashPattern` / `strokeCap` properties.

To avoid destroying richer source definitions:

- Whole-token aliases remain native Figma aliases and export as token path references.
- Unmapped composite types, inheritance (`$extends`), JSON Pointers, unknown `$extensions`, BOMs, and line endings stay intact in source files.
- Source formatting (such as inline token objects vs. multiline objects) is preserved on leaf updates.
- Native float32 storage precision is normalized against source baselines so opening an unmodified file produces zero false edits. Values that cannot round-trip at float32 retain user input with a prompt to edit in TokenFoundry's source editor.
- Percentage-mapped tokens (such as Sevan opacities scaled 0–1 to 0–100% in Figma) use a per-variable migration journal and prompt explicitly if an interrupted edit is ambiguous.

## Local recovery

- **Browser:** TokenFoundry saves open workspace files, baseline snapshots, pinned GitHub metadata, and unfinished forms (token, bulk, metadata, raw source, and conflict inputs) to IndexedDB. Use **File → Recover local work…** or export a JSON recovery file (stripped of Figma secrets) if local storage is unavailable.
- **Plugin:** Pull operations journal snapshots across two storage slots before mutating native variables. If Figma closes mid-pull, **Resume interrupted pull** completes the baseline update and preserves intervening local edits for review. Failed device form saves can also be exported and reopened under **Connect → Manual link and files → Offline snapshots and edits**.

## Hosted relay architecture

Hosted environments split editor traffic, plugin sync, and SQLite persistence across three routes/workers:

1. **Editor API (`/git/workspaces*`):** Authenticated via Cloudflare Access and GitHub repository write permissions. Creates and updates shared workspaces, approves plugin pairing requests (`/git/workspaces/:id/pair`), issues manual file grants (`/git/workspaces/:id/documents`), and revokes device access (`/git/workspaces/:id/revoke`).
2. **Plugin sync relay (`/figma/pairing/:id` and `/figma/workspaces/:workspace/files/:grant`):** Accepts CORS requests from Figma's opaque plugin sandbox (`Origin: null`), authenticates file requests via HMAC-SHA-256 256-bit bearer capability, and forwards no browser cookies or Access identity headers.
3. **Private SQLite state (`SharedWorkspaceStore` and `WorkspaceRegistry` Durable Objects):** Enforces source-generation writes before advancing revision pointers, receipt monotonic ordering, submission de-duplication, and source validation via TokenFoundry's DTCG engine before committing updates.
