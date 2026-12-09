# Figma Token Assignment, Composite Styles, and Creation Spec

This specification defines how TokenFoundry projects, syncs, creates, and assigns DTCG tokens inside Figma while keeping TokenFoundry as the source of truth and Figma's native Variables and Styles as the runtime representation.

## 1. Core Principles

1. **Native bindings only:** Every canvas assignment binds real Figma Variables (`setBoundVariable`, `setBoundVariableForPaint`, `setBoundVariableForEffect`) or native Figma Styles (`setTextStyleIdAsync`, `setEffectStyleIdAsync`, `setFillStyleIdAsync`, `setStrokeStyleIdAsync`). Never store runtime-only `pluginData` bindings on canvas nodes, so Variable Modes, Library publishing, and Figma Dev Mode continue working with the plugin closed.
2. **Library vs. Concept permissions:**
   - **Token definition mutations** (`edit-source`, `+ New token`, variable adoption, `restore-preview`, pull resolution of token definitions) remain restricted to **Library** files.
   - **Canvas layer actions** (`apply-token`, `swap-token`, `detach-binding`, `select-token-layers`) only mutate canvas nodes in the active document and are allowed in **both Library and Concept** files.
3. **Single-step Figma Undo:** Canvas mutations wrap their edits with `figma.commitUndo()` so a designer can revert an apply, swap, or detach in one `Ctrl/Cmd+Z` step.
4. **Dynamic-page async compliance & UI responsiveness:** All node/style/variable lookups use async Figma APIs (`getStyleByIdAsync`, `getVariableByIdAsync`, `getLocalTextStylesAsync`, etc.), and multi-node scans/writes yield periodically (`setTimeout(0)`) so the UI never freezes.
5. **TS ↔ KMP contract parity:** Extensions to `FigmaBundle` remain additive and backward-compatible on `version: 1`, implemented identically in [contract.ts](../integrations/figma/contract.ts), [projection.ts](../integrations/figma/projection.ts), and [FigmaProjection.kt](../kmp/core/engine/src/commonMain/kotlin/com/lindstruct/foundry/engine/runtime/FigmaProjection.kt).

---

## 2. Configurable Variable Scopes & Publishing (`$extensions["com.figma"]`)

### 2.1 Policy: Visible by Default
- Hardcoded brand-specific curation (`sevan.*`) and automatic `ref.*` hiding are retired.
- Every projected variable is **publishable by default** (`hiddenFromPublishing = false`) unless explicitly opted out via `$extensions["com.figma"].hiddenFromPublishing = true`.
- Explicit `$extensions["com.figma"].scopes` takes precedence (including `[]` to intentionally hide a token from native pickers).

### 2.2 `$extensions["com.figma"]` Schema
```json
{
  "$type": "dimension",
  "$value": { "value": 16, "unit": "px" },
  "$extensions": {
    "com.figma": {
      "scopes": ["GAP", "WIDTH_HEIGHT"],
      "hiddenFromPublishing": true
    }
  }
}
```
- Supported `TokenVariableScope` values match Figma's `VariableScope` union:
  `ALL_SCOPES`, `TEXT_CONTENT`, `CORNER_RADIUS`, `WIDTH_HEIGHT`, `GAP`, `ALL_FILLS`, `FRAME_FILL`, `SHAPE_FILL`, `TEXT_FILL`, `STROKE_COLOR`, `STROKE_FLOAT`, `EFFECT_FLOAT`, `EFFECT_COLOR`, `OPACITY`, `COLOR_OPACITY`, `FONT_FAMILY`, `FONT_STYLE`, `FONT_WEIGHT`, `FONT_SIZE`, `LINE_HEIGHT`, `LETTER_SPACING`, `PARAGRAPH_SPACING`, `PARAGRAPH_INDENT`.
- **Generic fallback (`variableScopes(row)`):** When `row.scopes` is omitted:
  - `COLOR` → `['ALL_FILLS', 'STROKE_COLOR']`
  - `STRING` (`fontFamily`) → `['FONT_FAMILY']`
  - `BOOLEAN`, `TIMING`, `EASING` → `[]`
  - `FLOAT`: `fontWeight` → `['FONT_WEIGHT']`; path matching `opacity` → `['OPACITY']`; `line-height` → `['LINE_HEIGHT']`; `font-size` / typescale `.size` → `['FONT_SIZE']`; `tracking` / `letter-spacing` → `['LETTER_SPACING']`; `shape` / `corner` / `radius` (excluding `radius-ratio`) → `['CORNER_RADIUS']`; `outline.width` / `border.width` / `thickness` / `stroke` → `['STROKE_FLOAT', 'WIDTH_HEIGHT']`; `spacing` / `space` / `gap` / `padding` / `margin` / `inset` → `['GAP', 'WIDTH_HEIGHT']`; fallback → `['WIDTH_HEIGHT']`.

### 2.3 Bundle & Import Parity
- `VariableRow` adds optional `scopes?: TokenVariableScope[]` and `hiddenFromPublishing?: boolean`.
- `import-native.ts` preserves non-default Figma `scopes` and `hiddenFromPublishing: true` under `$extensions["com.figma"]` when importing or adopting native variables.

---

## 3. Composite DTCG → Native Figma Styles Sync

### 3.1 Supported Composite Types
Because Figma Variables cannot represent structured multi-property composites, projected styles carry composite tokens natively and bind their aliased subfields to projected Figma Variables so Styles respond to Variable Modes automatically.

| DTCG `$type` | Figma Style Type | Applied Native Fields | Subfield Variable Bindings (when aliased) |
|---|---|---|---|
| `typography` | `TextStyle` (`TEXT`) | `fontName`, `fontSize`, `lineHeight` (`%` or `PIXELS`), `letterSpacing` (`PIXELS`) | `fontFamily`, `fontSize`, `fontWeight`, `lineHeight`, `letterSpacing` |
| `shadow` | `EffectStyle` (`EFFECT`) | Array of `DROP_SHADOW` / `INNER_SHADOW` (`color`, `offset`, `radius`, `spread`) | `color`, `offsetX`, `offsetY`, `radius` (from `blur`), `spread` per layer index |
| `gradient` | `PaintStyle` (`PAINT`) | `GRADIENT_LINEAR` stops sorted by clamped `[0, 1]` position | `stop.<index>.color` → `ColorStop.boundVariables.color` |

### 3.2 `StyleRow` Contract (`FigmaBundle.styles?: StyleRow[]`)
```ts
export interface StyleRow {
  path: string;
  name: string;
  file: string;
  description: string;
  sourceType: 'typography' | 'shadow' | 'gradient';
  styleType: 'TEXT' | 'EFFECT' | 'PAINT';
  hiddenFromPublishing?: boolean;
  value: JsonValue;
  bindings?: Record<string, string>;
  rootFontSize?: number;
}
```
- Managed styles are tagged with `style.setPluginData('foundry-style-path', row.path)` so token renames update styles in place without breaking layer links.
- Untouched hand-authored styles in the Figma file are never deleted or overwritten unless matched by `foundry-style-path` or exact untagged style name adoption.
- Missing local/Figma fonts record a clear per-style warning without aborting the rest of the sync.

---

## 4. Actionable Selection Inspector (`inspectSelection` & Canvas Refactoring)

1. **Inspection (`SelectionBinding` + `SelectionNode`):**
   - `inspectSelection()` inspects both top-level/paint/effect `boundVariables` (`kind: 'variable'`) and applied style IDs (`fillStyleId`, `strokeStyleId`, `textStyleId`, `effectStyleId` → `kind: 'style'`), resolving path via `foundry-token-path` / `foundry-style-path` or item name.
   - Each `SelectionNode` exposes node capability booleans (`canFill`, `canStroke`, `canText`, `canAutoLayout`, `canCornerRadius`, `canEffects`) for UI target filtering.
2. **Multi-Selection Aggregation & Actions:**
   - Identical bindings across selected layers group by `(kind, field, path, id)` with layer counts, `$deprecated` indicators, and broken/unlinked markers.
   - Supported actions:
     - **Swap (`swap-token`)**: rebinds matching slots across `selection`, `subtree`, or `page` to a compatible target token/style (local or published remote library).
     - **Detach (`detach-binding`)**: removes variable binding or clears style ID across selected layers while keeping visual properties intact.
     - **Select matching layers (`select-token-layers`)**: selects all layers on the current page (or within the current selection) referencing a variable or style and scrolls them into view.

---

## 5. Token Browser "Apply to Selection" & `border` / `strokeStyle` Support

1. **Context-Filtered Property Menu (`apply-token`):**
   - Compatible token rows in the plugin browser surface an **Apply** control when compatible layers (or children when `"Apply to nested"` is enabled) are selected:
     - `color`: `fill` (update first fill or add solid fill), `stroke`, `add-fill`, `shadow-color`
     - `dimension`: `padding-all`, `padding-x`, `padding-y`, `paddingTop`, `paddingRight`, `paddingBottom`, `paddingLeft`, `itemSpacing`, `counterAxisSpacing`, `corner-all`, `topLeftRadius`, `topRightRadius`, `bottomLeftRadius`, `bottomRightRadius`, `width`, `height`, `size-both`, `minWidth`, `maxWidth`, `minHeight`, `maxHeight`, `strokeWeight`, `fontSize`, `lineHeight`, `letterSpacing` (prioritized by the token's Figma scopes)
     - `number`: `opacity` (scaled cleanly to `0..100` for Figma), `lineHeight`, `width`, `height`, `itemSpacing`
     - `fontFamily` / `fontWeight`: text font binding (loading required font first)
     - `typography` / `shadow` / `gradient`: native `TextStyle` / `EffectStyle` / `PaintStyle` (`fill-style` or `stroke-style`)
2. **Multi-Property `border` & `strokeStyle` Assignment:**
   - `border`: atomically binds stroke paint (`strokes[0]`, variable-bound if `border.color` aliases a projected variable), `strokeWeight` (variable-bound if `border.width` aliases a projected variable), and `dashPattern` / `strokeCap` derived from `border.style`.
   - `strokeStyle`: writes `dashPattern` and `strokeCap` onto stroked layers.
3. **Concept-File Remote Library Resolution:**
   - When binding/swapping a variable or style in a Concept file, resolve local variables/styles first, then import published library variables (`teamLibrary.getAvailableLibraryVariableCollectionsAsync()` + `getVariablesInLibraryCollectionAsync()` → `importVariableByKeyAsync()`) and published styles (`importStyleByKeyAsync()`) cached by session. Missing/unpublished targets surface an explicit prompt to publish the Library file.

---

## 6. Creating & Adopting Tokens in Library Files

1. **Structured `+ New token` Form (Library only):**
   - Reuses [token-edit-form.ts](../figma/views/token-edit-form.ts) with `draft.create = true`, allowing target file selection, dot-delimited group/token path, DTCG `$type`, `$value` / alias picker, `$description`, and optional `$extensions["com.figma"]` scopes/publishing, routed through standard source diff review → apply → variable/style sync.
2. **Opt-In Local Variable Adoption (`unmappedVariables`):**
   - During `inspect()` in Library files with managed collections, unmapped non-remote local variables inside managed collections are reported cleanly (never auto-imported).
   - The Changes tab displays an opt-in **"New Figma variables (N)"** panel allowing selective multi-variable import into a chosen source file and optional group prefix, preserving Figma `scopes` and `hiddenFromPublishing` under `$extensions["com.figma"]`.
