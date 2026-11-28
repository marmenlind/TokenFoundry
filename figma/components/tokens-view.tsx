import { useState } from 'react';
import { Button, Card, ConnectedButtonGroup, Disclosure, FilterChip, IconButton, List, ListItemButton, Loading, Select, SelectOption, TextField } from '@token-catalog/forge-react';
import { ArrowLeft, Check, FileInput, RefreshCw, Search, Tokens, X } from '../../editor/icons.tsx';
import { isFigmaColor, type FigmaBundle, type VariableRow } from '../../integrations/figma/contract.ts';
import { EasingField } from '../../integrations/figma/easing-field.tsx';
import { isRecord } from '../../lib/json.ts';
import type { TokenForm } from '../forms.ts';
import {
  composeHexOpacity,
  deriveTokenGroups,
  displayValue,
  formatColorSummary,
  formatResolvedPreview,
  hex,
  hslOpacityToHex8,
  parseColor,
  rgbOpacityToHex8,
  splitColorDraft,
  type ColorEditorFormat,
  type FileContext,
  type PluginWorkspace,
  type ResolvedPreview,
} from '../ui-types.ts';

function PreviewValue({ preview, prefix }: { preview: ResolvedPreview; prefix?: string }) {
  return (
    <span className="token-value-inline">
      {prefix && <span>{prefix}{' '}</span>}
      {preview.colorHex && <span className="token-swatch" style={{ backgroundColor: preview.colorHex }} aria-hidden="true" />}
      <span className="token-value">{preview.aliasTarget ? `→ ${preview.text}` : preview.text}</span>
    </span>
  );
}

function parseBoundedNumber(text: string, min: number, max: number): number | undefined {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return undefined;
  return parsed;
}

interface ColorDraftState {
  synced: string;
  hexText: string;
  opacityText: string;
  rgbText: [string, string, string];
  hslText: [string, string, string];
}

function buildColorDraft(value: string, fallbackValue: unknown): ColorDraftState {
  const parsed = splitColorDraft(value);
  const fallback = splitColorDraft(hex(fallbackValue));
  const opacity = parsed.valid ? parsed.opacityPercent : fallback.valid ? fallback.opacityPercent : 100;
  return {
    synced: value,
    hexText: parsed.valid ? parsed.sixDigitHex : value,
    opacityText: String(opacity),
    rgbText: parsed.valid ? [String(parsed.r), String(parsed.g), String(parsed.b)] : [String(fallback.r), String(fallback.g), String(fallback.b)],
    hslText: parsed.valid ? [String(parsed.h), String(parsed.s), String(parsed.l)] : [String(fallback.h), String(fallback.s), String(fallback.l)],
  };
}

function ColorEditor({ sourceColorSpace, fallbackValue, value, invalid, describedBy, onChange }: {
  sourceColorSpace?: string | undefined;
  fallbackValue: unknown;
  value: string;
  invalid: boolean;
  describedBy?: string | undefined;
  onChange: (next: string) => void;
}) {
  const [format, setFormat] = useState<ColorEditorFormat>('hex');
  const [draft, setDraft] = useState<ColorDraftState>(() => buildColorDraft(value, fallbackValue));
  const active = draft.synced === value ? draft : buildColorDraft(value, fallbackValue);
  const fallback = splitColorDraft(hex(fallbackValue));
  const parsedCurrent = splitColorDraft(value);
  const pickerHex = parsedCurrent.valid ? parsedCurrent.sixDigitHex : fallback.valid ? fallback.sixDigitHex : '#000000';

  function commit(nextDraft: ColorDraftState) {
    setDraft(nextDraft);
    onChange(nextDraft.synced);
  }

  function switchFormat(nextFormat: string) {
    const target: ColorEditorFormat = nextFormat === 'rgb' ? 'rgb' : nextFormat === 'hsl' ? 'hsl' : 'hex';
    if (parsedCurrent.valid) {
      setDraft(buildColorDraft(value, fallbackValue));
    }
    setFormat(target);
  }

  function updateRgbChannel(index: 0 | 1 | 2, raw: string) {
    const updated: [string, string, string] = [
      index === 0 ? raw : active.rgbText[0],
      index === 1 ? raw : active.rgbText[1],
      index === 2 ? raw : active.rgbText[2],
    ];
    const r = parseBoundedNumber(updated[0], 0, 255);
    const g = parseBoundedNumber(updated[1], 0, 255);
    const b = parseBoundedNumber(updated[2], 0, 255);
    const opacity = parseBoundedNumber(active.opacityText, 0, 100);
    if (r === undefined || g === undefined || b === undefined) {
      commit({ ...active, synced: 'invalid-rgb', rgbText: updated });
      return;
    }
    if (opacity === undefined) {
      commit({ ...active, synced: `opacity:${active.opacityText}`, rgbText: updated });
      return;
    }
    const nextHex8 = rgbOpacityToHex8(r, g, b, opacity);
    const parsed = splitColorDraft(nextHex8);
    commit({
      synced: nextHex8,
      hexText: parsed.valid ? parsed.sixDigitHex : active.hexText,
      opacityText: active.opacityText,
      rgbText: updated,
      hslText: parsed.valid ? [String(parsed.h), String(parsed.s), String(parsed.l)] : active.hslText,
    });
  }

  function updateHslChannel(index: 0 | 1 | 2, raw: string) {
    const updated: [string, string, string] = [
      index === 0 ? raw : active.hslText[0],
      index === 1 ? raw : active.hslText[1],
      index === 2 ? raw : active.hslText[2],
    ];
    const h = parseBoundedNumber(updated[0], 0, 360);
    const s = parseBoundedNumber(updated[1], 0, 100);
    const l = parseBoundedNumber(updated[2], 0, 100);
    const opacity = parseBoundedNumber(active.opacityText, 0, 100);
    if (h === undefined || s === undefined || l === undefined) {
      commit({ ...active, synced: 'invalid-hsl', hslText: updated });
      return;
    }
    if (opacity === undefined) {
      commit({ ...active, synced: `opacity:${active.opacityText}`, hslText: updated });
      return;
    }
    const nextHex8 = hslOpacityToHex8(h, s, l, opacity);
    const parsed = splitColorDraft(nextHex8);
    commit({
      synced: nextHex8,
      hexText: parsed.valid ? parsed.sixDigitHex : active.hexText,
      opacityText: active.opacityText,
      rgbText: parsed.valid ? [String(parsed.r), String(parsed.g), String(parsed.b)] : active.rgbText,
      hslText: updated,
    });
  }

  function updateOpacity(raw: string) {
    const opacity = parseBoundedNumber(raw, 0, 100);
    if (opacity === undefined) {
      commit({ ...active, synced: `opacity:${raw}`, opacityText: raw });
      return;
    }
    if (format === 'hex') {
      if (!/^#[a-f0-9]{6}$/iu.test(active.hexText.trim())) {
        commit({ ...active, synced: active.hexText, opacityText: raw });
        return;
      }
      const nextHex8 = composeHexOpacity(active.hexText, opacity);
      const parsed = splitColorDraft(nextHex8);
      commit({
        synced: nextHex8,
        hexText: active.hexText,
        opacityText: raw,
        rgbText: parsed.valid ? [String(parsed.r), String(parsed.g), String(parsed.b)] : active.rgbText,
        hslText: parsed.valid ? [String(parsed.h), String(parsed.s), String(parsed.l)] : active.hslText,
      });
      return;
    }
    if (format === 'rgb') {
      const r = parseBoundedNumber(active.rgbText[0], 0, 255);
      const g = parseBoundedNumber(active.rgbText[1], 0, 255);
      const b = parseBoundedNumber(active.rgbText[2], 0, 255);
      if (r === undefined || g === undefined || b === undefined) {
        commit({ ...active, synced: 'invalid-rgb', opacityText: raw });
        return;
      }
      const nextHex8 = rgbOpacityToHex8(r, g, b, opacity);
      const parsed = splitColorDraft(nextHex8);
      commit({
        synced: nextHex8,
        hexText: parsed.valid ? parsed.sixDigitHex : active.hexText,
        opacityText: raw,
        rgbText: active.rgbText,
        hslText: parsed.valid ? [String(parsed.h), String(parsed.s), String(parsed.l)] : active.hslText,
      });
      return;
    }
    const h = parseBoundedNumber(active.hslText[0], 0, 360);
    const s = parseBoundedNumber(active.hslText[1], 0, 100);
    const l = parseBoundedNumber(active.hslText[2], 0, 100);
    if (h === undefined || s === undefined || l === undefined) {
      commit({ ...active, synced: 'invalid-hsl', opacityText: raw });
      return;
    }
    const nextHex8 = hslOpacityToHex8(h, s, l, opacity);
    const parsed = splitColorDraft(nextHex8);
    commit({
      synced: nextHex8,
      hexText: parsed.valid ? parsed.sixDigitHex : active.hexText,
      opacityText: raw,
      rgbText: parsed.valid ? [String(parsed.r), String(parsed.g), String(parsed.b)] : active.rgbText,
      hslText: active.hslText,
    });
  }

  return (
    <div className="plugin-color-editor">
      <div className="plugin-color-header">
        <input
          type="color"
          className="plugin-color-picker"
          aria-label="Pick color"
          value={pickerHex}
          onChange={event => {
            const opacity = parseBoundedNumber(active.opacityText, 0, 100);
            const nextHex8 = composeHexOpacity(event.target.value, opacity ?? 100);
            const parsed = splitColorDraft(nextHex8);
            commit({
              synced: nextHex8,
              hexText: event.target.value.toLowerCase(),
              opacityText: opacity === undefined ? '100' : active.opacityText,
              rgbText: parsed.valid ? [String(parsed.r), String(parsed.g), String(parsed.b)] : active.rgbText,
              hslText: parsed.valid ? [String(parsed.h), String(parsed.s), String(parsed.l)] : active.hslText,
            });
          }}
        />
        <ConnectedButtonGroup
          label="Color format"
          size="xsmall"
          width="fill"
          value={format}
          options={[
            { value: 'hex', label: 'Hex' },
            { value: 'rgb', label: 'RGB' },
            { value: 'hsl', label: 'HSL' },
          ]}
          onChange={switchFormat}
        />
      </div>

      {format === 'hex' && (
        <div className="plugin-color-fields">
          <TextField
            label="Hex"
            containerClassName="plugin-color-hex-field"
            invalid={invalid}
            aria-describedby={describedBy}
            value={active.hexText}
            onChange={event => {
              const raw = event.target.value;
              if (!/^#[a-f0-9]{6}$/iu.test(raw.trim())) {
                commit({ ...active, synced: raw, hexText: raw });
                return;
              }
              const opacity = parseBoundedNumber(active.opacityText, 0, 100);
              if (opacity === undefined) {
                commit({ ...active, synced: `opacity:${active.opacityText}`, hexText: raw });
                return;
              }
              const nextHex8 = composeHexOpacity(raw, opacity);
              const parsed = splitColorDraft(nextHex8);
              commit({
                synced: nextHex8,
                hexText: raw,
                opacityText: active.opacityText,
                rgbText: parsed.valid ? [String(parsed.r), String(parsed.g), String(parsed.b)] : active.rgbText,
                hslText: parsed.valid ? [String(parsed.h), String(parsed.s), String(parsed.l)] : active.hslText,
              });
            }}
          />
          <TextField
            type="number"
            min={0}
            max={100}
            label="Opacity (%)"
            containerClassName="plugin-color-opacity-field"
            invalid={invalid}
            aria-describedby={describedBy}
            value={active.opacityText}
            onChange={event => updateOpacity(event.target.value)}
          />
        </div>
      )}

      {format === 'rgb' && (
        <div className="plugin-stack">
          <div className="plugin-color-channels">
            <TextField
              type="number"
              min={0}
              max={255}
              label="R"
              containerClassName="plugin-color-channel-field"
              invalid={invalid}
              aria-describedby={describedBy}
              value={active.rgbText[0]}
              onChange={event => updateRgbChannel(0, event.target.value)}
            />
            <TextField
              type="number"
              min={0}
              max={255}
              label="G"
              containerClassName="plugin-color-channel-field"
              invalid={invalid}
              aria-describedby={describedBy}
              value={active.rgbText[1]}
              onChange={event => updateRgbChannel(1, event.target.value)}
            />
            <TextField
              type="number"
              min={0}
              max={255}
              label="B"
              containerClassName="plugin-color-channel-field"
              invalid={invalid}
              aria-describedby={describedBy}
              value={active.rgbText[2]}
              onChange={event => updateRgbChannel(2, event.target.value)}
            />
          </div>
          <TextField
            type="number"
            min={0}
            max={100}
            label="Opacity (%)"
            containerClassName="plugin-color-opacity-field"
            invalid={invalid}
            aria-describedby={describedBy}
            value={active.opacityText}
            onChange={event => updateOpacity(event.target.value)}
          />
        </div>
      )}

      {format === 'hsl' && (
        <div className="plugin-stack">
          <div className="plugin-color-channels">
            <TextField
              type="number"
              min={0}
              max={360}
              label="H"
              containerClassName="plugin-color-channel-field"
              invalid={invalid}
              aria-describedby={describedBy}
              value={active.hslText[0]}
              onChange={event => updateHslChannel(0, event.target.value)}
            />
            <TextField
              type="number"
              min={0}
              max={100}
              label="S"
              containerClassName="plugin-color-channel-field"
              invalid={invalid}
              aria-describedby={describedBy}
              value={active.hslText[1]}
              onChange={event => updateHslChannel(1, event.target.value)}
            />
            <TextField
              type="number"
              min={0}
              max={100}
              label="L"
              containerClassName="plugin-color-channel-field"
              invalid={invalid}
              aria-describedby={describedBy}
              value={active.hslText[2]}
              onChange={event => updateHslChannel(2, event.target.value)}
            />
          </div>
          <TextField
            type="number"
            min={0}
            max={100}
            label="Opacity (%)"
            containerClassName="plugin-color-opacity-field"
            invalid={invalid}
            aria-describedby={describedBy}
            value={active.opacityText}
            onChange={event => updateOpacity(event.target.value)}
          />
        </div>
      )}

      {sourceColorSpace && sourceColorSpace !== 'srgb' && (
        <p className="copy-small tone-supporting">Source uses {sourceColorSpace}; Figma stores an sRGB approximation.</p>
      )}
    </div>
  );
}

function ReferencePicker({ rows, selected, currentAlias, value, local, choose }: {
  rows: readonly VariableRow[];
  selected: VariableRow;
  currentAlias?: string | undefined;
  value: string;
  local: ReadonlyMap<string, unknown>;
  choose: (path: string) => void;
}) {
  const [query, setQuery] = useState('');
  const matching = rows.filter(
    row => row.type === selected.type && row.path !== selected.path && row.path.toLowerCase().includes(query.toLowerCase()),
  );
  const selectedPreview = value ? formatResolvedPreview({ alias: value }, selected.unit, local) : undefined;

  return <section className="plugin-stack" aria-label="Reference token">
    <p className="copy-small tone-supporting token-value-summary">
      {value && selectedPreview ? (
        <>
          <span>Reference: {value}</span>
          {selectedPreview.resolvedText && (
            <PreviewValue
              preview={{
                text: selectedPreview.resolvedText,
                ...(selectedPreview.colorHex ? { colorHex: selectedPreview.colorHex } : {}),
              }}
              prefix="→"
            />
          )}
        </>
      ) : (
        'Choose a compatible token'
      )}
    </p>
    <TextField
      type="search"
      label="Find reference token"
      containerClassName="plugin-search-field"
      leading={<Search aria-hidden="true" />}
      trailing={query ? (
        <IconButton size="xsmall" label="Clear reference search" onClick={() => setQuery('')}>
          <X aria-hidden="true" />
        </IconButton>
      ) : undefined}
      value={query}
      onChange={event => setQuery(event.target.value)}
    />
    <List className="plugin-token-list">
      {matching.slice(0, 40).map(row => {
        const isSelected = value === row.path;
        const isBaseline = currentAlias === row.path;
        const preview = formatResolvedPreview(local.get(row.path) ?? row.value, row.unit, local);
        return (
          <li key={row.path}>
            <ListItemButton
              data-selected={isSelected ? 'true' : undefined}
              aria-current={isSelected ? 'true' : undefined}
              trailing={isSelected ? <Check aria-hidden="true" /> : undefined}
              supporting={<PreviewValue preview={preview} {...(isBaseline ? { prefix: 'Current ·' } : {})} />}
              onClick={() => choose(row.path)}
            >
              <span className="token-name">{row.path}</span>
            </ListItemButton>
          </li>
        );
      })}
    </List>
    {matching.length > 40 && (
      <p className="copy-small tone-supporting">Showing 40 of {matching.length}. Refine search to narrow results.</p>
    )}
  </section>;
}

function pendingChangePreview(
  selected: VariableRow,
  kind: 'value' | 'alias',
  value: string,
  local: ReadonlyMap<string, unknown>,
): { changed: boolean; preview: ResolvedPreview } {
  const currentLocal = local.get(selected.path);
  if (isRecord(currentLocal) && typeof currentLocal['alias'] === 'string') {
    if (kind === 'alias' && value === currentLocal['alias']) return { changed: false, preview: { text: '' } };
  } else if (kind === 'value') {
    if (selected.type === 'COLOR' && isFigmaColor(currentLocal)) {
      try {
        if (hex(parseColor(value)).toLowerCase() === hex(currentLocal).toLowerCase()) {
          return { changed: false, preview: { text: '' } };
        }
      } catch {
        return { changed: true, preview: { text: value || 'Incomplete color' } };
      }
    } else if (value === displayValue(currentLocal)) {
      return { changed: false, preview: { text: '' } };
    }
  }

  if (kind === 'alias') {
    return {
      changed: true,
      preview: value ? formatResolvedPreview({ alias: value }, selected.unit, local) : { text: 'Choose a reference token' },
    };
  }
  if (selected.type === 'COLOR') {
    try {
      const parsed = parseColor(value);
      return { changed: true, preview: { text: formatColorSummary(parsed), colorHex: hex(parsed) } };
    } catch {
      return { changed: true, preview: { text: value || 'Incomplete color' } };
    }
  }
  const trimmed = value.trim();
  const numeric = Number(trimmed);
  const suffix = selected.unit && trimmed && Number.isFinite(numeric) ? ` ${selected.unit}` : '';
  return { changed: true, preview: { text: (trimmed || 'Empty') + suffix } };
}

export function TokensView({
  bundle, local, workspace, fileContext, modifiedPaths,
  forms, formPaths, formAlternatives, formsReady, formStatus, formError,
  selected, value, kind, editProblem, editProblemAction, busy, refreshing = false, activeAction, canOpenSnapshot,
  query, filters, page, onQueryChange, onToggleFilter, onPageChange,
  onSelectRow, onBackToList, onRevertToken, onRefreshSelection,
  onRetainForm, onApplyEdit, onReviewBaseline, onDiscardForm,
  onRetrySaveForms, onDownloadForms, onResolveFormAlternative,
  onOpenWorkspace, onGoToConnect, onLoadExample, onOpenSnapshot,
}: {
  bundle?: FigmaBundle | undefined;
  local: ReadonlyMap<string, unknown>;
  workspace?: PluginWorkspace | undefined;
  fileContext: FileContext;
  modifiedPaths: ReadonlySet<string>;
  forms: readonly TokenForm[];
  formPaths: readonly string[];
  formAlternatives: readonly TokenForm[];
  formsReady: boolean;
  formStatus: string;
  formError: boolean;
  selected?: VariableRow | undefined;
  value: string;
  kind: 'value' | 'alias';
  editProblem: string;
  editProblemAction: 'none' | 'current' | 'foundry';
  busy: boolean;
  refreshing?: boolean;
  activeAction?: string | undefined;
  canOpenSnapshot: boolean;
  query: string;
  filters: readonly string[];
  page: number;
  onQueryChange: (next: string) => void;
  onToggleFilter: (key: string) => void;
  onPageChange: (next: number) => void;
  onSelectRow: (row: VariableRow) => void;
  onBackToList: () => void;
  onRevertToken: (row: VariableRow) => void;
  onRefreshSelection: () => void;
  onRetainForm: (text: string, kind?: 'value' | 'alias') => void;
  onApplyEdit: () => void;
  onReviewBaseline: () => void;
  onDiscardForm: (path: string) => void;
  onRetrySaveForms: () => void;
  onDownloadForms: () => void;
  onResolveFormAlternative: (form: TokenForm) => void;
  onOpenWorkspace: () => void;
  onGoToConnect: () => void;
  onLoadExample: () => void;
  onOpenSnapshot: () => void;
}) {
  const rowByPath = new Map(bundle?.variables.map(row => [row.path, row] as const) ?? []);
  const groups = bundle ? deriveTokenGroups(bundle.variables) : [];
  const segmentIndex = groups[0]?.segmentIndex ?? 0;
  const validKeys = new Set(groups.map(group => group.key));
  const activeGroups = filters.filter(key => validKeys.has(key));
  const modifiedCount = new Set([...modifiedPaths, ...formPaths]).size;
  const modifiedOnly = filters.includes('__modified__') && modifiedCount > 0;
  const matching = bundle?.variables.filter(row => {
    if (modifiedOnly && !modifiedPaths.has(row.path) && !formPaths.includes(row.path)) return false;
    if (activeGroups.length > 0 && !activeGroups.includes(row.path.split('.')[segmentIndex] ?? '')) return false;
    return row.path.toLowerCase().includes(query.toLowerCase());
  }) ?? [];

  const selectionWithBindings = fileContext.selection.filter(node => node.tokens.length > 0);
  const currentLocalValue = selected ? local.get(selected.path) : undefined;
  const currentBaselineAlias = isRecord(currentLocalValue) && typeof currentLocalValue['alias'] === 'string'
    ? currentLocalValue['alias']
    : undefined;
  const currentPreview = selected ? formatResolvedPreview(currentLocalValue, selected.unit, local) : undefined;
  const pending = selected ? pendingChangePreview(selected, kind, value, local) : { changed: false, preview: { text: '' } };
  const sourceColorSpace = selected && isRecord(selected.before) && typeof selected.before['colorSpace'] === 'string'
    ? selected.before['colorSpace']
    : undefined;

  return <section className={bundle && !selected ? 'plugin-section plugin-tokens-browse' : 'plugin-section'} aria-label="Tokens">
    {!!formAlternatives.length && (
      <section className="plugin-group" aria-label="Conflicting unfinished edits">
        <h3 className="plugin-section-heading">Choose an unfinished edit</h3>
        <p className="copy-small tone-supporting">More than one unsaved draft exists for this token.</p>
        <div className="plugin-card-group">
          {formAlternatives.map((form, index) => (
            <Card
              as="section"
              key={`${form.row.path}:${form.revision}:${form.kind}:${String(index)}`}
              variant="outlined"
              headline={form.row.path}
              supporting={`${form.kind === 'alias' ? 'Reference' : 'Value' + (form.row.unit ? ` (${form.row.unit})` : '')} · Before ${displayValue(form.before)}`}
              actions={<Button variant="outlined" onClick={() => onResolveFormAlternative(form)}>Resume this edit</Button>}
            >
              <pre className="code-text copy-small">{form.text}</pre>
            </Card>
          ))}
        </div>
      </section>
    )}

    {formError && !selected && <p role="alert" className="copy-small tone-error">{formStatus}</p>}

    {!bundle && selected && (
      <Card
        as="section"
        variant="outlined"
        aria-label="Saved token edit"
        headline={selected.path}
        supporting="Connect or open a snapshot to apply this saved edit."
        actions={<>
          <Button variant="outlined" data-snackbar-avoid="" onClick={onDownloadForms}>Download token edits</Button>
          <Button variant="text" data-snackbar-avoid="" onClick={() => onDiscardForm(selected.path)}>Cancel edit</Button>
        </>}
      >
        <TextField label="Saved input" value={value} readOnly />
        {formError && <p role="alert" className="copy-small tone-error">{formStatus}</p>}
      </Card>
    )}

    {!bundle && !selected && <>
      <Card
        variant="outlined"
        headline="Connect to Foundry"
        supporting="Sync this Figma file live with a DTCG token workspace and GitHub pull requests."
        actions={<Button variant="filled" onClick={onGoToConnect}>Connect workspace</Button>}
      />
      <section className="plugin-group" aria-label="Local options">
        <h3 className="plugin-section-heading">Or start locally</h3>
        <List data-variant="segmented">
          <li>
            <ListItemButton
              leading={<Tokens aria-hidden="true" />}
              trailing={busy && activeAction === 'load-example' ? <Loading scale={0.5} label="Loading example tokens" /> : undefined}
              supporting="Load sample color and spacing variables into this file."
              disabled={!canOpenSnapshot}
              onClick={onLoadExample}
            >
              Try with example tokens
            </ListItemButton>
          </li>
          <li>
            <ListItemButton
              leading={<FileInput aria-hidden="true" />}
              supporting="Open a .json snapshot exported from Foundry for offline editing."
              disabled={!canOpenSnapshot}
              onClick={onOpenSnapshot}
            >
              Import a snapshot file
            </ListItemButton>
          </li>
        </List>
      </section>
    </>}

    {bundle && selected && (
      <section className="plugin-section plugin-edit-region" aria-label="Edit token">
        <div className="plugin-back-row">
          <Button variant="text" size="small" onClick={onBackToList}>
            <ArrowLeft aria-hidden="true" />
            <span>All tokens</span>
          </Button>
        </div>

        <Card
          variant="outlined"
          headline={selected.path}
          supporting={selected.description || undefined}
        >
          {(selected.files?.length ?? 0) > 1 && <div className="copy-small tone-supporting">
            <p>Updates all source definitions:</p>
            <ul className="plugin-plain-list">{selected.files?.map(file => <li key={file}>{file}</li>)}</ul>
          </div>}
          {currentPreview && (
            <div className="plugin-edit-summary">
              <p className="copy-small tone-supporting token-value-summary">
                <span>Current value:{' '}</span>
                <PreviewValue preview={currentPreview} />
              </p>
              {pending.changed && (
                <p className="copy-small token-pending-row token-value-summary">
                  <span>Pending change:{' '}</span>
                  <PreviewValue preview={pending.preview} />
                </p>
              )}
            </div>
          )}

          <div className="plugin-stack" data-snackbar-avoid="">
            <Select
              label="Value kind"
              value={kind}
              onChange={event => onRetainForm('', event.target.value === 'alias' ? 'alias' : 'value')}
            >
              <SelectOption value="value">Value{selected.unit ? ` (${selected.unit})` : ''}</SelectOption>
              <SelectOption value="alias">Reference to another token</SelectOption>
            </Select>

            {kind === 'alias' ? (
              <ReferencePicker
                rows={bundle.variables}
                selected={selected}
                currentAlias={currentBaselineAlias}
                value={value}
                local={local}
                choose={next => onRetainForm(next)}
              />
            ) : selected.type === 'EASING' ? (
              <EasingField
                value={value}
                onChange={next => onRetainForm(next)}
                source={selected.value}
                invalid={!!editProblem}
                describedBy={editProblem ? 'token-edit-problem' : undefined}
              />
            ) : selected.type === 'BOOLEAN' ? (
              <Select label="Value" value={value} onChange={event => onRetainForm(event.target.value)}>
                <SelectOption value="true">True</SelectOption>
                <SelectOption value="false">False</SelectOption>
              </Select>
            ) : selected.type === 'COLOR' ? (
              <ColorEditor
                key={selected.path}
                sourceColorSpace={sourceColorSpace}
                fallbackValue={currentLocalValue}
                value={value}
                invalid={!!editProblem}
                describedBy={editProblem ? 'token-edit-problem' : undefined}
                onChange={next => onRetainForm(next)}
              />
            ) : (
              <TextField
                invalid={!!editProblem}
                aria-describedby={editProblem ? 'token-edit-problem' : undefined}
                label={'Value' + (selected.unit ? ` (${selected.unit})` : '')}
                value={value}
                onChange={event => onRetainForm(event.target.value)}
              />
            )}
          </div>

          <p className="copy-small tone-supporting" aria-live="polite">
            {formPaths.length ? formStatus || 'Draft saved on this device.' : 'No unsaved edits.'}
          </p>

          {formError && (
            <div className="plugin-actions">
              <Button variant="text" onClick={onRetrySaveForms}>Retry saving edits</Button>
              <Button variant="text" onClick={onDownloadForms}>Download edits</Button>
            </div>
          )}

          {editProblem && <p id="token-edit-problem" role="alert" className="copy-small tone-error">{editProblem}</p>}
          {!selected.editable && (
            <p className="copy-small tone-supporting">This token uses inheritance or a field reference. Edit it in Foundry.</p>
          )}
        </Card>

        <div className="plugin-edit-bar" data-snackbar-avoid="">
          <Button
            data-snackbar-avoid=""
            loading={busy && activeAction === 'apply-edit'}
            disabled={busy || !selected.editable || workspace?.role === 'concept'}
            onClick={onApplyEdit}
          >
            Apply in Figma
          </Button>
          {editProblem && editProblemAction === 'current' && (
            <Button variant="outlined" data-snackbar-avoid="" disabled={busy || workspace?.role === 'concept'} onClick={onReviewBaseline}>
              Review current value
            </Button>
          )}
          {editProblem && editProblemAction === 'foundry' && workspace && (
            <Button variant="outlined" data-snackbar-avoid="" onClick={onOpenWorkspace}>
              Open workspace in Foundry
            </Button>
          )}
          {modifiedPaths.has(selected.path) && selected.editable && workspace?.role !== 'concept' && (
            <Button variant="outlined" data-snackbar-avoid="" disabled={busy} onClick={() => onRevertToken(selected)}>
              Revert to source
            </Button>
          )}
          <Button variant="text" data-snackbar-avoid="" onClick={() => onDiscardForm(selected.path)}>Cancel edit</Button>
        </div>
      </section>
    )}

    {bundle && !selected && <>
      {fileContext.selection.length > 0 && (
        <Card
          as="section"
          variant="outlined"
          aria-label="Selection"
          headline={selectionWithBindings.length ? 'Selected layer tokens' : `Selected: ${fileContext.selection.map(node => node.name).join(', ')}`}
          supporting={selectionWithBindings.length
            ? (workspace?.role === 'concept' ? 'Concept files consume library tokens. Definitions stay read-only here.' : 'Select a bound token to view or edit it.')
            : 'No bound variables on this selection.'}
          actions={
            <IconButton size="small" label="Refresh selection" title="Refresh selection" loading={refreshing} disabled={busy} onClick={onRefreshSelection}>
              <RefreshCw aria-hidden="true" />
            </IconButton>
          }
        >
          {selectionWithBindings.map(node => (
            <div key={node.id} className="plugin-selection-node">
              <p className="copy-small copy-emphasis">{node.name} <span className="tone-supporting">· {node.type.toLowerCase()}</span></p>
              <List>
                {node.tokens.map(token => {
                  const row = rowByPath.get(token.path);
                  return (
                    <li key={node.id + ':' + token.field + ':' + token.path}>
                      <ListItemButton
                        disabled={!row || !formsReady}
                        supporting={`${token.field}${token.remote ? ' · Library' : ''}`}
                        onClick={() => { if (row) onSelectRow(row); }}
                      >
                        <span className="code-text token-name">{token.path}</span>
                      </ListItemButton>
                    </li>
                  );
                })}
              </List>
            </div>
          ))}
        </Card>
      )}

      <div className="plugin-filters">
        <TextField
          type="search"
          label="Find a token"
          containerClassName="plugin-search-field"
          leading={<Search aria-hidden="true" />}
          trailing={query ? (
            <IconButton size="xsmall" label="Clear token search" onClick={() => { onQueryChange(''); onPageChange(0); }}>
              <X aria-hidden="true" />
            </IconButton>
          ) : undefined}
          value={query}
          onChange={event => { onQueryChange(event.target.value); onPageChange(0); }}
        />
        {(groups.length > 1 || modifiedCount > 0) && (
          <fieldset className="plugin-filter-chips" aria-label="Filter tokens">
            {modifiedCount > 0 && (
              <FilterChip selected={modifiedOnly} onClick={() => onToggleFilter('__modified__')}>
                Modified ({modifiedCount})
              </FilterChip>
            )}
            {groups.map(group => (
              <FilterChip key={group.key} selected={activeGroups.includes(group.key)} onClick={() => onToggleFilter(group.key)}>
                {group.label}
              </FilterChip>
            ))}
          </fieldset>
        )}
      </div>

      <List className="plugin-token-list">
        {matching.slice(page * 40, page * 40 + 40).map(row => {
          const current = local.get(row.path);
          const hasDraft = formPaths.includes(row.path);
          const isModified = modifiedPaths.has(row.path);
          const preview = formatResolvedPreview(current, row.unit, local);
          return (
            <li key={row.path}>
              <ListItemButton
                disabled={!formsReady}
                supporting={
                  <span className="token-value-summary">
                    <PreviewValue preview={preview} />
                    {(hasDraft || isModified) && <span>{hasDraft ? '· Unfinished edit' : '· Modified'}</span>}
                  </span>
                }
                onClick={() => onSelectRow(row)}
              >
                <span className="token-name">{row.path}</span>
              </ListItemButton>
            </li>
          );
        })}
      </List>

      <div className="plugin-pagination">
        <Button variant="text" size="xsmall" disabled={!page} onClick={() => onPageChange(page - 1)}>Previous</Button>
        <span className="copy-small tone-supporting">{matching.length} matching tokens</span>
        <Button variant="text" size="xsmall" disabled={(page + 1) * 40 >= matching.length} onClick={() => onPageChange(page + 1)}>Next</Button>
      </div>

      {!!bundle.unsupported.length && (
        <Disclosure label="Preserved in source" summary={`${bundle.unsupported.length} source-only definitions`}>
          <div className="plugin-stack">
            <p className="copy-small tone-supporting">These values stay in source files and are not overwritten by Figma.</p>
            <ul className="plugin-plain-list copy-small">
              {bundle.unsupported.slice(0, 100).map(row => <li key={row.path} className="code-text">{row.path}: {row.reason}</li>)}
            </ul>
          </div>
        </Disclosure>
      )}
    </>}
    {forms.length > 0 && bundle && !selected && !formAlternatives.length && (
      <p className="copy-small tone-supporting">{forms.length} unfinished token {forms.length === 1 ? 'edit' : 'edits'} saved on this device.</p>
    )}
  </section>;
}
