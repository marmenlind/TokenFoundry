import { convertColor } from '../../lib/color-preview.ts';
import type { JsonObject, JsonValue } from '../../lib/json.ts';
import { el } from './primitives.ts';

export interface ColorPickerOutput {
  r: number;
  g: number;
  b: number;
  alpha: number;
}

export interface ColorPickerOptions {
  color: JsonObject;
  colorSpace: string | undefined;
  disabled?: boolean;
  alphaEditable?: boolean;
  onChange: (next: ColorPickerOutput) => void;
}

export interface ColorPickerHandle {
  element: HTMLDivElement;
  setColor: (color: JsonObject, colorSpace: string | undefined, alphaEditable?: boolean) => void;
  setDisabled: (disabled: boolean) => void;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function normalizeHue(hue: number): number {
  if (!Number.isFinite(hue)) return 0;
  const mod = hue % 360;
  return mod < 0 ? mod + 360 : mod;
}

export function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const hue = normalizeHue(h);
  const sat = clamp01(s);
  const val = clamp01(v);
  const chroma = val * sat;
  const x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - chroma;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hue < 60) [r1, g1, b1] = [chroma, x, 0];
  else if (hue < 120) [r1, g1, b1] = [x, chroma, 0];
  else if (hue < 180) [r1, g1, b1] = [0, chroma, x];
  else if (hue < 240) [r1, g1, b1] = [0, x, chroma];
  else if (hue < 300) [r1, g1, b1] = [x, 0, chroma];
  else [r1, g1, b1] = [chroma, 0, x];
  return [r1 + m, g1 + m, b1 + m];
}

export function rgbToHsv(r: number, g: number, b: number, fallbackHue = 0): { h: number; s: number; v: number } {
  const rn = clamp01(r);
  const gn = clamp01(g);
  const bn = clamp01(b);
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const s = max === 0 ? 0 : delta / max;
  const v = max;
  if (delta < 1e-6) {
    return { h: normalizeHue(fallbackHue), s, v };
  }
  let h = 0;
  if (max === rn) h = 60 * (((gn - bn) / delta) % 6);
  else if (max === gn) h = 60 * ((bn - rn) / delta + 2);
  else h = 60 * ((rn - gn) / delta + 4);
  return { h: normalizeHue(h), s, v };
}

function numericChannel(value: JsonValue | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function extractSrgb(color: JsonObject, space: string | undefined): ColorPickerOutput | undefined {
  const rawComponents = color['components'];
  if (!Array.isArray(rawComponents) || rawComponents.length !== 3) return undefined;
  const alpha = typeof color['alpha'] === 'number' && Number.isFinite(color['alpha']) ? clamp01(color['alpha']) : 1;
  if (space === 'srgb') {
    return {
      r: clamp01(numericChannel(rawComponents[0])),
      g: clamp01(numericChannel(rawComponents[1])),
      b: clamp01(numericChannel(rawComponents[2])),
      alpha,
    };
  }
  if (!space) return undefined;
  const converted = convertColor({ ...color, colorSpace: space, alpha: 1 }, 'srgb');
  if (!converted || converted.components.length !== 3) return undefined;
  return {
    r: clamp01(numericChannel(converted.components[0])),
    g: clamp01(numericChannel(converted.components[1])),
    b: clamp01(numericChannel(converted.components[2])),
    alpha,
  };
}

function rgbCss(r: number, g: number, b: number, alpha = 1): string {
  const r8 = Math.round(clamp01(r) * 255);
  const g8 = Math.round(clamp01(g) * 255);
  const b8 = Math.round(clamp01(b) * 255);
  return alpha >= 1 ? `rgb(${r8}, ${g8}, ${b8})` : `rgba(${r8}, ${g8}, ${b8}, ${Number(clamp01(alpha).toFixed(3))})`;
}

export function createColorPicker(options: ColorPickerOptions): ColorPickerHandle {
  let disabled = options.disabled === true;
  let alphaEditable = options.alphaEditable !== false;
  const initialSrgb = extractSrgb(options.color, options.colorSpace) ?? { r: 0, g: 0, b: 0, alpha: 1 };
  const initialHsv = rgbToHsv(initialSrgb.r, initialSrgb.g, initialSrgb.b, 210);
  let hue = initialHsv.h;
  let sat = initialHsv.s;
  let val = initialHsv.v;
  let alpha = initialSrgb.alpha;

  const svThumb = el('span', { class: 'color-picker-thumb', 'aria-hidden': 'true' });
  const svArea = el(
    'div',
    {
      class: 'color-picker-sv',
      role: 'slider',
      tabindex: disabled ? '-1' : '0',
      'aria-label': 'Color saturation and brightness',
      'aria-valuemin': '0',
      'aria-valuemax': '100',
    },
    svThumb,
  );

  const hueThumb = el('span', { class: 'color-picker-track-thumb', 'aria-hidden': 'true' });
  const hueBar = el(
    'div',
    {
      class: 'color-picker-slider color-picker-hue',
      role: 'slider',
      tabindex: disabled ? '-1' : '0',
      'aria-label': 'Hue',
      'aria-valuemin': '0',
      'aria-valuemax': '360',
    },
    hueThumb,
  );

  const alphaGradient = el('span', { class: 'color-picker-alpha-gradient', 'aria-hidden': 'true' });
  const alphaThumb = el('span', { class: 'color-picker-track-thumb', 'aria-hidden': 'true' });
  const alphaBar = el(
    'div',
    {
      class: 'color-picker-slider color-picker-alpha',
      role: 'slider',
      tabindex: disabled || !alphaEditable ? '-1' : '0',
      'aria-label': 'Opacity',
      'aria-valuemin': '0',
      'aria-valuemax': '100',
    },
    el('span', { class: 'color-picker-alpha-bg', 'aria-hidden': 'true' }),
    alphaGradient,
    alphaThumb,
  );

  const root = el(
    'div',
    {
      class: 'color-picker',
      ...(disabled ? { 'data-disabled': 'true' } : {}),
    },
    svArea,
    el('div', { class: 'color-picker-tracks' }, hueBar, alphaBar),
  );

  function syncVisuals() {
    const [r, g, b] = hsvToRgb(hue, sat, val);
    const pureCss = `hsl(${Math.round(hue)} 100% 50%)`;
    const colorCss = rgbCss(r, g, b, 1);
    svArea.style.backgroundImage = `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${pureCss})`;
    svThumb.style.left = `${(sat * 100).toFixed(2)}%`;
    svThumb.style.top = `${((1 - val) * 100).toFixed(2)}%`;
    svThumb.style.backgroundColor = colorCss;
    svArea.setAttribute('aria-valuenow', String(Math.round(sat * 100)));
    svArea.setAttribute('aria-valuetext', `Saturation ${Math.round(sat * 100)}%, Brightness ${Math.round(val * 100)}%`);

    hueThumb.style.left = `${((hue / 360) * 100).toFixed(2)}%`;
    hueThumb.style.backgroundColor = pureCss;
    hueBar.setAttribute('aria-valuenow', String(Math.round(hue)));

    alphaGradient.style.backgroundImage = `linear-gradient(to right, transparent, ${colorCss})`;
    alphaThumb.style.left = `${(alpha * 100).toFixed(2)}%`;
    alphaThumb.style.backgroundColor = rgbCss(r, g, b, alpha);
    alphaBar.setAttribute('aria-valuenow', String(Math.round(alpha * 100)));
    alphaBar.setAttribute('aria-valuetext', `${Math.round(alpha * 100)}%`);

    if (disabled) {
      root.setAttribute('data-disabled', 'true');
      svArea.setAttribute('aria-disabled', 'true');
      svArea.tabIndex = -1;
      hueBar.setAttribute('aria-disabled', 'true');
      hueBar.tabIndex = -1;
      alphaBar.setAttribute('aria-disabled', 'true');
      alphaBar.tabIndex = -1;
    } else {
      root.removeAttribute('data-disabled');
      svArea.removeAttribute('aria-disabled');
      svArea.tabIndex = 0;
      hueBar.removeAttribute('aria-disabled');
      hueBar.tabIndex = 0;
      if (alphaEditable) {
        alphaBar.removeAttribute('data-disabled');
        alphaBar.removeAttribute('aria-disabled');
        alphaBar.tabIndex = 0;
      } else {
        alphaBar.setAttribute('data-disabled', 'true');
        alphaBar.setAttribute('aria-disabled', 'true');
        alphaBar.tabIndex = -1;
      }
    }
  }

  function emit() {
    syncVisuals();
    const [r, g, b] = hsvToRgb(hue, sat, val);
    options.onChange({ r, g, b, alpha });
  }

  function bindPointer(target: HTMLElement, updateAt: (x: number, y: number) => void, isDisabled: () => boolean) {
    let dragging = false;
    const handlePoint = (event: PointerEvent) => {
      const rect = target.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const x = clamp01((event.clientX - rect.left) / rect.width);
      const y = clamp01((event.clientY - rect.top) / rect.height);
      updateAt(x, y);
      emit();
    };
    target.addEventListener('pointerdown', event => {
      if (event.button !== 0 || isDisabled()) return;
      event.preventDefault();
      dragging = true;
      target.focus({ preventScroll: true });
      if (typeof target.setPointerCapture === 'function') {
        try {
          target.setPointerCapture(event.pointerId);
        } catch {
          /* Synthetic test events may lack an active pointer ID. */
        }
      }
      handlePoint(event);
    });
    target.addEventListener('pointermove', event => {
      if (!dragging || isDisabled()) return;
      handlePoint(event);
    });
    const stop = (event: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      if (typeof target.releasePointerCapture === 'function') {
        try {
          target.releasePointerCapture(event.pointerId);
        } catch {
          /* Ignore release if not captured. */
        }
      }
    };
    target.addEventListener('pointerup', stop);
    target.addEventListener('pointercancel', stop);
  }

  bindPointer(
    svArea,
    (x, y) => {
      sat = x;
      val = 1 - y;
    },
    () => disabled,
  );

  bindPointer(
    hueBar,
    x => {
      hue = x >= 1 ? 359.9 : x * 360;
    },
    () => disabled,
  );

  bindPointer(
    alphaBar,
    x => {
      alpha = Math.round(x * 100) / 100;
    },
    () => disabled || !alphaEditable,
  );

  svArea.addEventListener('keydown', event => {
    if (disabled) return;
    const step = event.shiftKey ? 0.1 : 0.02;
    if (event.key === 'ArrowLeft') sat = clamp01(sat - step);
    else if (event.key === 'ArrowRight') sat = clamp01(sat + step);
    else if (event.key === 'ArrowUp') val = clamp01(val + step);
    else if (event.key === 'ArrowDown') val = clamp01(val - step);
    else return;
    event.preventDefault();
    emit();
  });

  hueBar.addEventListener('keydown', event => {
    if (disabled) return;
    const step = event.shiftKey ? 18 : 3;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') hue = normalizeHue(hue - step);
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') hue = normalizeHue(hue + step);
    else if (event.key === 'Home') hue = 0;
    else if (event.key === 'End') hue = 359;
    else return;
    event.preventDefault();
    emit();
  });

  alphaBar.addEventListener('keydown', event => {
    if (disabled || !alphaEditable) return;
    const step = event.shiftKey ? 0.1 : 0.02;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') alpha = clamp01(Math.round((alpha - step) * 100) / 100);
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') alpha = clamp01(Math.round((alpha + step) * 100) / 100);
    else if (event.key === 'Home') alpha = 0;
    else if (event.key === 'End') alpha = 1;
    else return;
    event.preventDefault();
    emit();
  });

  syncVisuals();

  return {
    element: root,
    setColor(color: JsonObject, colorSpaceName: string | undefined, nextAlphaEditable?: boolean) {
      if (nextAlphaEditable !== undefined) alphaEditable = nextAlphaEditable;
      const next = extractSrgb(color, colorSpaceName);
      if (next) {
        const hsv = rgbToHsv(next.r, next.g, next.b, hue);
        hue = hsv.h;
        sat = hsv.s;
        val = hsv.v;
        alpha = next.alpha;
      }
      syncVisuals();
    },
    setDisabled(nextDisabled: boolean) {
      disabled = nextDisabled;
      syncVisuals();
    },
  };
}
