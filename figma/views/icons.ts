const SVG_NS = 'http://www.w3.org/2000/svg';

export function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs?: Readonly<Record<string, string | number | undefined>>,
  ...children: SVGElement[]
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value !== undefined) element.setAttribute(key, String(value));
    }
  }
  for (const child of children) element.appendChild(child);
  return element;
}

function strokeIcon(paths: readonly string[], size = 20, className?: string): SVGSVGElement {
  return svgEl(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
      ...(className ? { class: className } : {}),
    },
    ...paths.map(d => svgEl('path', { d })),
  );
}

export function figmaIcon(filled = false): SVGSVGElement {
  return svgEl(
    'svg',
    {
      class: 'foundry-figma-icon',
      'aria-hidden': 'true',
      width: 24,
      height: 24,
      viewBox: '0 0 24 24',
      fill: 'currentColor',
      ...(filled ? { 'data-filled': '' } : {}),
    },
    svgEl('path', {
      'data-symbol-variant': 'outlined',
      d: 'M15.852 8.981h-4.588V0h4.588c2.476 0 4.49 2.014 4.49 4.49s-2.014 4.491-4.49 4.491zM12.735 7.51h3.117c1.665 0 3.019-1.355 3.019-3.019s-1.355-3.019-3.019-3.019h-3.117V7.51zm0 1.471H8.148c-2.476 0-4.49-2.014-4.49-4.49S5.672 0 8.148 0h4.588v8.981zm-4.587-7.51c-1.665 0-3.019 1.355-3.019 3.019s1.354 3.02 3.019 3.02h3.117V1.471H8.148zm4.587 15.019H8.148c-2.476 0-4.49-2.014-4.49-4.49s2.014-4.49 4.49-4.49h4.588v8.98zM8.148 8.981c-1.665 0-3.019 1.355-3.019 3.019s1.355 3.019 3.019 3.019h3.117V8.981H8.148zM8.172 24c-2.489 0-4.515-2.014-4.515-4.49s2.014-4.49 4.49-4.49h4.588v4.441c0 2.503-2.047 4.539-4.563 4.539zm-.024-7.51a3.023 3.023 0 0 0-3.019 3.019c0 1.665 1.365 3.019 3.044 3.019 1.705 0 3.093-1.376 3.093-3.068v-2.97H8.148zm7.704 0h-.098c-2.476 0-4.49-2.014-4.49-4.49s2.014-4.49 4.49-4.49h.098c2.476 0 4.49 2.014 4.49 4.49s-2.014 4.49-4.49 4.49zm-.097-7.509c-1.665 0-3.019 1.355-3.019 3.019s1.355 3.019 3.019 3.019h.098c1.665 0 3.019-1.355 3.019-3.019s-1.355-3.019-3.019-3.019h-.098z',
    }),
    svgEl('path', {
      'data-symbol-variant': 'filled',
      transform: 'translate(4 0) scale(0.0625)',
      d: 'M64,384 C99.328,384 128,355.328 128,320 L128,256 L64,256 C28.672,256 0,284.672 0,320 C0,355.328 28.672,384 64,384 Z M0,192 C0,156.672 28.672,128 64,128 L128,128 L128,256 L64,256 C28.672,256 0,227.328 0,192 Z M0,64 C0,28.672 28.672,0 64,0 L128,0 L128,128 L64,128 C28.672,128 0,99.328 0,64 Z M128,0 L192,0 C227.328,0 256,28.672 256,64 C256,99.328 227.328,128 192,128 L128,128 L128,0 Z M256,192 C256,227.328 227.328,256 192,256 C156.672,256 128,227.328 128,192 C128,156.672 156.672,128 192,128 C227.328,128 256,156.672 256,192 Z',
    }),
  );
}

export const iconArrowLeft = (size = 18) => strokeIcon(['M19 12H5', 'M12 19l-7-7 7-7'], size);
export const iconArrowRight = (size = 18) => strokeIcon(['M5 12h14', 'M12 5l7 7-7 7'], size);
export const iconArrowUp = (size = 16) => strokeIcon(['M12 19V5', 'M5 12l7-7 7 7'], size);
export const iconArrowDown = (size = 16) => strokeIcon(['M12 5v14', 'M19 12l-7 7-7-7'], size);
export const iconArrowRightLeft = (size = 18) =>
  strokeIcon(['M16 3l4 4-4 4', 'M20 7H4', 'M8 21l-4-4 4-4', 'M4 17h16'], size);
export const iconCheck = (size = 18) => strokeIcon(['M20 6L9 17l-5-5'], size);
export const iconChevronDown = (size = 18, className?: string) => strokeIcon(['M6 9l6 6 6-6'], size, className);
export const iconChevronLeft = (size = 18) => strokeIcon(['M15 18l-6-6 6-6'], size);
export const iconChevronRight = (size = 18) => strokeIcon(['M9 18l6-6-6-6'], size);
export const iconCopy = (size = 18) =>
  svgEl(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    },
    svgEl('rect', { x: 9, y: 9, width: 13, height: 13, rx: 2, ry: 2 }),
    svgEl('path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' }),
  );
export const iconDesktopCloud = (size = 18) =>
  svgEl(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    },
    svgEl('path', { d: 'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z' }),
  );
export const iconDownload = (size = 18) =>
  strokeIcon(['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'M7 10l5 5 5-5', 'M12 15V3'], size);
export const iconFileCode = (size = 18) =>
  strokeIcon(
    ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'M14 2v6h6', 'M10 13l-2 2 2 2', 'M14 17l2-2-2-2'],
    size,
  );
export const iconFileInput = (size = 18) =>
  strokeIcon(
    ['M4 22h14a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v4', 'M14 2v4a2 2 0 0 0 2 2h4', 'M2 15h10', 'M9 18l3-3-3-3'],
    size,
  );
export const iconFileText = (size = 18) =>
  strokeIcon(
    ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'M14 2v6h6', 'M16 13H8', 'M16 17H8', 'M10 9H8'],
    size,
  );
export const iconFolder = (size = 18) =>
  strokeIcon(
    ['M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z'],
    size,
  );
export const iconFolderOpen = (size = 18) =>
  strokeIcon(
    ['M6 14l1.45-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.55 6a2 2 0 0 1-1.94 1.5H4a2 2 0 0 1-2-2V5c0-1.1.9-2 2-2h3.93a2 2 0 0 1 1.66.9l.82 1.2a2 2 0 0 0 1.66.9H18a2 2 0 0 1 2 2v2'],
    size,
  );
export const iconGitCompareArrows = (size = 18) =>
  svgEl(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    },
    svgEl('circle', { cx: 5, cy: 6, r: 3 }),
    svgEl('path', { d: 'M12 6h5a2 2 0 0 1 2 2v7' }),
    svgEl('path', { d: 'M15 9l-3-3 3-3' }),
    svgEl('circle', { cx: 19, cy: 18, r: 3 }),
    svgEl('path', { d: 'M12 18H7a2 2 0 0 1-2-2V9' }),
    svgEl('path', { d: 'M9 15l3 3-3 3' }),
  );
export const iconLink2 = (size = 16, className?: string) =>
  strokeIcon(['M9 17H7A5 5 0 0 1 7 7h2', 'M15 7h2a5 5 0 1 1 0 10h-2', 'M8 12h8'], size, className);
export const iconMoreHorizontal = (size = 18) =>
  svgEl(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'currentColor',
      'aria-hidden': 'true',
    },
    svgEl('circle', { cx: 5, cy: 12, r: 1.8 }),
    svgEl('circle', { cx: 12, cy: 12, r: 1.8 }),
    svgEl('circle', { cx: 19, cy: 12, r: 1.8 }),
  );
export const iconPencil = (size = 18) =>
  strokeIcon(['M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z', 'M15 5l4 4'], size);
export const iconPlus = (size = 18) => strokeIcon(['M12 5v14', 'M5 12h14'], size);
export const iconRefreshCw = (size = 18) =>
  strokeIcon(
    [
      'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8',
      'M21 3v5h-5',
      'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16',
      'M3 21v-5h5',
    ],
    size,
  );
export const iconSearch = (size = 18) =>
  svgEl(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    },
    svgEl('circle', { cx: 11, cy: 11, r: 8 }),
    svgEl('path', { d: 'M21 21l-4.3-4.3' }),
  );
export const iconTokens = (size = 20) =>
  svgEl(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 -960 960 960',
      fill: 'currentColor',
      'aria-hidden': 'true',
    },
    svgEl('path', {
      d: 'M480-80 120-280v-400l360-200 360 200v400L480-80ZM364-590q23-24 53-37t63-13q33 0 63 13t53 37l120-67-236-131-236 131 120 67Zm76 396v-131q-54-14-87-57t-33-98q0-11 1-20.5t4-19.5l-125-70v263l240 133Zm96.5-229.5Q560-447 560-480t-23.5-56.5Q513-560 480-560t-56.5 23.5Q400-513 400-480t23.5 56.5Q447-400 480-400t56.5-23.5ZM520-194l240-133v-263l-125 70q3 10 4 19.5t1 20.5q0 55-33 98t-87 57v131Z',
    }),
  );
export const iconTrash2 = (size = 18) =>
  strokeIcon(['M3 6h18', 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6', 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'], size);
export const iconUndo2 = (size = 18) =>
  strokeIcon(['M9 14L4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11'], size);
export const iconX = (size = 18) => strokeIcon(['M18 6L6 18', 'M6 6l12 12'], size);
