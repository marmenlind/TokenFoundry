import { iconLink2 } from './icons.ts';
import { el } from './primitives.ts';
import type { ResolvedPreview } from '../ui-types.ts';
import { colorHex } from '../../lib/color.ts';
import { referenceLabel } from '../../lib/document.ts';
import { isJsonObject } from '../../lib/json.ts';
import type { JsonValue } from '../../lib/json.ts';
import { isColor, isDimension, isTypography } from '../../lib/token-types.ts';
import { definitionValue } from '../source-review.ts';

export function renderPreviewValue(preview: ResolvedPreview, prefix?: string): HTMLSpanElement {
  return el(
    'span',
    { class: 'token-value-inline' },
    prefix ? el('span', undefined, `${prefix} `) : undefined,
    preview.aliasTarget
      ? el(
          'span',
          { class: 'token-value' },
          `→ ${preview.aliasTarget}${preview.resolvedText ? ' · ' : ''}`,
        )
      : undefined,
    !preview.aliasTarget || preview.resolvedText
      ? el(
          'span',
          { class: 'token-color-value' },
          preview.colorHex
            ? el('span', {
                class: 'token-swatch',
                style: `background-color: ${preview.colorHex}`,
                'aria-hidden': 'true',
              })
            : undefined,
          el(
            'span',
            { class: 'token-value' },
            preview.aliasTarget ? preview.resolvedText : preview.text,
          ),
        )
      : undefined,
  );
}

export function describeTokenValue(value: JsonValue | undefined): string {
  if (value === undefined) return '—';
  if (isDimension(value)) return `${value.value} ${value.unit}`;
  if (isTypography(value)) {
    return [value.fontFamily, describeTokenValue(value.fontSize), value.fontWeight].join(' · ');
  }
  if (isJsonObject(value)) {
    const { fontFamily, fontSize, fontWeight } = value;
    if (fontFamily !== undefined && fontSize !== undefined) {
      return [fontFamily, fontSize, fontWeight]
        .filter(part => part !== undefined)
        .map(describeTokenValue)
        .join(' · ');
    }
  }
  if (isColor(value) && value.colorSpace === 'srgb') return colorHex(value);
  if (Array.isArray(value)) {
    return value.map(part => (typeof part === 'string' ? part : JSON.stringify(part))).join(', ');
  }
  return value !== null && typeof value === 'object' ? JSON.stringify(value) : String(value);
}

export function formatColorAlpha(value: JsonValue | undefined): string {
  const text = describeTokenValue(value);
  const alpha = isColor(value) ? value.alpha ?? 1 : 1;
  return alpha < 1 ? `${text} · ${Math.round(alpha * 100)}%` : text;
}

export function createColorSwatch(color: string, alpha = 1, className = 'swatch-sm'): HTMLSpanElement {
  return el(
    'span',
    {
      'aria-hidden': 'true',
      class: `token-swatch token-swatch-alpha ${className} shrink-0 rounded-sm border`,
    },
    el('span', {
      class: 'token-swatch-fill',
      style: `background-color: ${color}; opacity: ${alpha}`,
    }),
  );
}

export function extractDisplayValue(node: JsonValue | undefined): JsonValue | undefined {
  return definitionValue(node);
}

export function formatChangeValueText(node: JsonValue | undefined, emptyLabel = 'Not set'): string {
  const value = definitionValue(node);
  if (value === undefined) return emptyLabel;
  const reference = referenceLabel(value);
  if (reference) return reference;
  return formatColorAlpha(value);
}

export function formatTokenChangeSummary(
  beforeNode: JsonValue | undefined,
  afterNode: JsonValue | undefined,
): string {
  if (beforeNode === undefined) return `Added · ${formatChangeValueText(afterNode, 'Defined')}`;
  if (afterNode === undefined) return `Removed · ${formatChangeValueText(beforeNode, 'Removed')}`;
  const beforeText = formatChangeValueText(beforeNode, 'Not set');
  const afterText = formatChangeValueText(afterNode, 'Removed');
  if (beforeText !== afterText) return `${beforeText} → ${afterText}`;
  return 'Metadata modified';
}

export function renderTokenValue(options: {
  value: JsonValue | undefined;
  swatch?: boolean;
  authored?: boolean;
  containsReferences?: boolean;
  wrap?: boolean;
}): HTMLSpanElement {
  const { value, swatch = false, authored = false, containsReferences = false, wrap = false } = options;
  const reference = authored ? referenceLabel(value) : undefined;
  const text = reference ?? describeTokenValue(value);
  const alpha = !reference && isColor(value) ? value.alpha ?? 1 : 1;
  const label = alpha < 1 ? `${text} · ${Math.round(alpha * 100)}%` : text;
  return el(
    'span',
    {
      class: `flex min-w-0 items-center gap-space75 code-text copy-small ${reference ? 'copy-emphasis tone-primary' : ''}`,
      title: containsReferences && !reference ? `Contains references · ${label}` : label,
    },
    reference || containsReferences ? iconLink2(13, 'shrink-0 tone-primary') : undefined,
    swatch && /^#[0-9A-F]{6}$/iu.test(text) ? createColorSwatch(text, alpha) : undefined,
    el('span', { class: wrap ? 'wrap-anywhere whitespace-pre-wrap' : 'truncate' }, label),
  );
}
