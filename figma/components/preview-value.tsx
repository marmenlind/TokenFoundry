import type { ResolvedPreview } from '../ui-types.ts';

export function PreviewValue({ preview, prefix }: { preview: ResolvedPreview; prefix?: string }) {
  return (
    <span className="token-value-inline">
      {prefix && <span>{prefix}{' '}</span>}
      {preview.aliasTarget && <span className="token-value">→ {preview.aliasTarget}{preview.resolvedText ? ' · ' : ''}</span>}
      {(!preview.aliasTarget || preview.resolvedText) && <span className="token-color-value">
        {preview.colorHex && <span className="token-swatch" style={{ backgroundColor: preview.colorHex }} aria-hidden="true" />}
        <span className="token-value">{preview.aliasTarget ? preview.resolvedText : preview.text}</span>
      </span>}
    </span>
  );
}

