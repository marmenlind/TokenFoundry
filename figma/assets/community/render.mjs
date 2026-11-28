import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const here = new URL('.', import.meta.url);
const png = async (name) => 'data:image/png;base64,' + (await readFile(new URL(name, here))).toString('base64');
const vector = async (name) => 'data:image/svg+xml;base64,' + (await readFile(new URL(name, here))).toString('base64');

function makeScallopPath(cx, cy, outerR, innerR, petals = 12, steps = 360) {
  const mid = (outerR + innerR) / 2;
  const amp = (outerR - innerR) / 2;
  const pts = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const r = mid + amp * Math.cos(petals * t);
    const x = cx + r * Math.cos(t);
    const y = cy + r * Math.sin(t);
    pts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(2)} ${y.toFixed(2)}`);
  }
  pts.push('Z');
  return pts.join(' ');
}

const weights = [400, 500, 700];
const [editor, plugin, github, ...fonts] = await Promise.all([
  png('foundry-editor.png'),
  png('plugin-tokens.png'),
  vector('github.svg'),
  ...['Regular', 'Medium', 'Bold'].map((weight) => readFile(new URL('fonts/NotoSans-' + weight + '.woff2', here))),
]);

const fontFaces = fonts
  .map(
    (font, index) =>
      `@font-face{font-family:"Noto Sans";src:url(data:font/woff2;base64,${font.toString('base64')}) format("woff2");font-weight:${weights[index]};font-style:normal}`,
  )
  .join('');

const scallopPath = makeScallopPath(1056, 955, 250, 206, 12, 360);

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 1920 1080" role="img" aria-labelledby="title description">
<title id="title">TokenFoundry — Design token editor for Figma</title>
<desc id="description">Open-source web editor and Figma plugin for DTCG tokens, aliases, and GitHub diffs, shown with public example tokens alongside Figma variables, DTCG 2025.10, and GitHub sync.</desc>
<defs>
  <style>${fontFaces}svg{font-family:"Noto Sans",Arial,sans-serif}</style>
  <filter id="mdElevation" x="-6%" y="-6%" width="112%" height="116%">
    <feDropShadow dx="0" dy="14" stdDeviation="20" flood-color="#041E49" flood-opacity="0.11"/>
    <feDropShadow dx="0" dy="2" stdDeviation="6" flood-color="#041E49" flood-opacity="0.06"/>
  </filter>
  <clipPath id="clipStage"><rect x="48" y="384" width="1824" height="648" rx="48"/></clipPath>
  <clipPath id="clipEditor"><rect x="96" y="432" width="940" height="558.12" rx="24"/></clipPath>
  <clipPath id="clipPlugin"><rect x="1076" y="432" width="340" height="555.77" rx="28"/></clipPath>
</defs>

<rect width="1920" height="1080" fill="#FFFFFF"/>

<!-- Top Editorial Header Band -->
<g transform="translate(84 64) scale(0.20253)">
  <g transform="translate(24 22)">
    <rect width="268" height="272" rx="52" fill="#1673f9"/>
    <rect x="25" y="25" width="218" height="222" rx="27" fill="#fff"/>
    <path d="M80 136 C126 136 126 74 182 74 M80 136 H182 M80 136 C126 136 126 198 182 198"
          fill="none" stroke="#475569" stroke-width="12" stroke-linecap="round"/>
    <circle cx="80" cy="136" r="24" fill="#1673f9"/>
    <rect x="159" y="51" width="46" height="46" rx="12" fill="#ef3c30"/>
    <polygon points="0,-19 21.94,19 -21.94,19" transform="translate(182 139)"
             fill="#ffbf16" stroke="#ffbf16" stroke-width="9.5" stroke-linejoin="round"/>
    <polygon points="-23,0 -11.5,-19.92 11.5,-19.92 23,0 11.5,19.92 -11.5,19.92"
             transform="translate(182 198)" fill="#16a34a" stroke="#16a34a"
             stroke-width="6" stroke-linejoin="round"/>
  </g>
</g>
<text x="166" y="106" font-size="30" font-weight="700" fill="#1F1F1F" letter-spacing="-0.5">TokenFoundry</text>
<text x="1836" y="106" text-anchor="end" font-size="19" font-weight="500" fill="#5F6368">foundry.lindstruct.com</text>

<text x="84" y="232" font-size="84" font-weight="700" fill="#1F1F1F" letter-spacing="-2.6">Design token editor for Figma</text>
<text x="84" y="298" font-size="25" font-weight="400" fill="#444746">Open-source web editor and Figma plugin for DTCG tokens, aliases, and GitHub diffs.</text>

<!-- Bottom Stage -->
<rect x="48" y="384" width="1824" height="648" rx="48" fill="#E8F0FE"/>
<g clip-path="url(#clipStage)">
  <circle cx="160" cy="450" r="240" fill="#D3E3FD"/>
  <path d="${scallopPath}" fill="#FDE293"/>
  <rect x="1400" y="340" width="260" height="420" rx="130" fill="#C4EED0"/>
  <rect x="1620" y="790" width="290" height="290" rx="72" fill="#F9DEDC"/>
</g>

<!-- Web Editor UI -->
<g filter="url(#mdElevation)">
  <rect x="96" y="432" width="940" height="558.12" rx="24" fill="#FFFFFF"/>
  <g clip-path="url(#clipEditor)">
    <image href="${editor}" x="96" y="432" width="940" height="558.12" preserveAspectRatio="xMidYMid slice"/>
  </g>
</g>

<!-- Figma Plugin UI -->
<g filter="url(#mdElevation)">
  <rect x="1076" y="432" width="340" height="555.77" rx="28" fill="#FFFFFF"/>
  <g clip-path="url(#clipPlugin)">
    <image href="${plugin}" x="1076" y="432" width="340" height="555.77" preserveAspectRatio="xMidYMid slice"/>
  </g>
</g>

<!-- Right Tonal Shape Stack -->
<rect x="1460" y="432" width="364" height="170" rx="36" fill="#FCE8E6"/>
<svg x="1621" y="462" width="42" height="42" viewBox="0 0 24 24" fill="none">
  <line x1="3" y1="6" x2="21" y2="6" stroke="#B3261E" stroke-width="2.2" stroke-linecap="round"/>
  <circle cx="9" cy="6" r="2.6" fill="#FCE8E6" stroke="#B3261E" stroke-width="2.2"/>
  <line x1="3" y1="12" x2="21" y2="12" stroke="#B3261E" stroke-width="2.2" stroke-linecap="round"/>
  <circle cx="16" cy="12" r="2.6" fill="#FCE8E6" stroke="#B3261E" stroke-width="2.2"/>
  <line x1="3" y1="18" x2="21" y2="18" stroke="#B3261E" stroke-width="2.2" stroke-linecap="round"/>
  <circle cx="8" cy="18" r="2.6" fill="#FCE8E6" stroke="#B3261E" stroke-width="2.2"/>
</svg>
<text x="1642" y="538" text-anchor="middle" font-size="22" font-weight="700" fill="#1F1F1F" letter-spacing="-0.3">Figma variables</text>
<text x="1642" y="566" text-anchor="middle" font-size="16" font-weight="400" fill="#444746">Two-way mode sync</text>

<rect x="1460" y="625" width="364" height="170" rx="85" fill="#FEF7E0"/>
<svg x="1621" y="653" width="42" height="46" viewBox="23 15 31 34" fill="none">
  <path opacity="0.25" d="M25.25 24.5L38.5 17V24.25L33.5 26.25L31 31.25L32 35.75L25.25 39.5V24.5Z" fill="#2B5CF2"/>
  <path opacity="0.5" d="M52 24.25L38.5 16.75V24.25L44 26.5L46 31.25L45 35.75L52 39.5V24.25Z" fill="#2B5CF2"/>
  <path opacity="0.75" d="M38.5 47.25L25.25 39.75L31.75 36L34.75 38.5L38.5 39.75L42.25 38.5L45.25 36L51.75 39.75L38.5 47.25Z" fill="#2B5CF2"/>
  <path d="M38 16.3663C38.3277 16.2817 38.6723 16.2817 39 16.3663V16.3673C39.17 16.4112 39.3357 16.478 39.4922 16.5675L51.4922 23.4239C51.6517 23.5151 51.7951 23.6268 51.9209 23.754H51.9219C51.9302 23.7624 51.9381 23.7718 51.9463 23.7803C52.2962 24.1475 52.4999 24.6399 52.5 25.1612V38.8389C52.4999 39.5565 52.1152 40.2202 51.4922 40.5762L39.4922 47.4327C39.3359 47.522 39.1698 47.586 39 47.63V47.6319C38.9422 47.6468 38.8838 47.6584 38.8252 47.668C38.8109 47.6704 38.7965 47.6719 38.7822 47.6739C38.7189 47.6829 38.6555 47.6895 38.5918 47.6925C38.5749 47.6932 38.558 47.6941 38.541 47.6944C38.4775 47.6957 38.414 47.6933 38.3506 47.6886C38.331 47.6871 38.3115 47.6857 38.292 47.6837C38.2311 47.6773 38.1706 47.6683 38.1104 47.6563C38.0881 47.6519 38.0661 47.6469 38.0439 47.6417C38.0294 47.6383 38.0145 47.6357 38 47.6319V47.629C37.8722 47.596 37.7458 47.554 37.625 47.4952L37.5078 47.4327L25.5078 40.5762C24.8848 40.2202 24.5001 39.5565 24.5 38.8389V25.1612C24.5 24.9755 24.5262 24.7933 24.5752 24.6192C24.5773 24.6117 24.5798 24.6043 24.582 24.5968C24.5904 24.5682 24.5997 24.5399 24.6094 24.5118C24.613 24.5011 24.6163 24.4902 24.6201 24.4796C24.6283 24.4569 24.6375 24.4345 24.6465 24.4122C24.671 24.3513 24.6982 24.2916 24.7285 24.2335C24.7357 24.2197 24.7434 24.2061 24.751 24.1925C24.7831 24.1342 24.8177 24.0773 24.8555 24.0225C24.8637 24.0106 24.8724 23.9991 24.8809 23.9874C24.9211 23.9317 24.9638 23.8777 25.0098 23.8262C25.1219 23.7009 25.2505 23.5891 25.3936 23.4942L25.5078 23.4239L37.5078 16.5675C37.6643 16.478 37.83 16.4112 38 16.3673V16.3663ZM26.0107 39.712L38 46.5616V39.9825C35.413 39.8229 33.1599 38.4351 31.8154 36.3936L26.0107 39.712ZM45.1826 36.3946C43.838 38.4352 41.5864 39.823 39 39.9825V46.5616L50.9883 39.712L45.1826 36.3946ZM32.1875 28.9688C31.7463 29.8859 31.5 30.9143 31.5 32.0001C31.5 33.1858 31.7951 34.3026 32.3154 35.2813C32.3818 35.406 32.4519 35.5284 32.5254 35.6485C33.6737 37.5249 35.6807 38.8168 38 38.9805V32.2901L32.1875 28.9688ZM39 32.2901V38.9805C41.3151 38.8171 43.3185 37.5292 44.4678 35.6583C44.5633 35.5025 44.6519 35.3423 44.7354 35.1788C45.2227 34.2246 45.5 33.1451 45.5 32.0001C45.5 30.914 45.252 29.8861 44.8105 28.9688L39 32.2901ZM25.5 38.8507L31.3184 35.5255C30.7952 34.4617 30.5 33.2656 30.5 32.0001C30.5 30.7337 30.7945 29.5361 31.3184 28.4718L25.5 25.1475V38.8507ZM45.6807 28.4718C46.2047 29.5362 46.5 30.7335 46.5 32.0001C46.5 33.2657 46.2039 34.4616 45.6807 35.5255L51.499 38.8507C51.4991 38.8469 51.5 38.8427 51.5 38.8389V25.1612C51.5 25.1567 51.4991 25.152 51.499 25.1475L45.6807 28.4718ZM38.5 25.0001C38.3318 25.0001 38.1652 25.0079 38 25.0196C35.7854 25.1759 33.855 26.3603 32.6855 28.1007L38.5 31.4229L44.3135 28.0997C43.0567 26.2302 40.922 25.0001 38.5 25.0001ZM26.0107 24.2872L31.8164 27.6036C33.1611 25.5635 35.414 24.1762 38 24.0167V17.4376L26.0107 24.2872ZM39 24.0167C41.5858 24.1762 43.8379 25.5637 45.1826 27.6036L50.9873 24.2872L39 17.4376V24.0167Z" fill="#2B5CF2"/>
</svg>
<text x="1642" y="731" text-anchor="middle" font-size="22" font-weight="700" fill="#1F1F1F" letter-spacing="-0.3">DTCG 2025.10</text>
<text x="1642" y="759" text-anchor="middle" font-size="16" font-weight="400" fill="#444746">Standard JSON format</text>

<rect x="1460" y="818" width="364" height="170" rx="36" fill="#E6F4EA"/>
<image href="${github}" x="1622" y="849" width="40" height="40"/>
<text x="1642" y="924" text-anchor="middle" font-size="22" font-weight="700" fill="#1F1F1F" letter-spacing="-0.3">GitHub sync</text>
<text x="1642" y="952" text-anchor="middle" font-size="16" font-weight="400" fill="#444746">Branches &amp; diffs</text>
</svg>`;

const output = new URL('TokenFoundry-cover.svg', here);
await writeFile(output, svg);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await page.goto(output.href);
  await page.evaluate(() => document.fonts.ready);
  console.log('Cover fonts:', await page.evaluate(() => [...document.fonts].map((font) => ({ family: font.family, weight: font.weight, status: font.status }))));
  await page.screenshot({ path: new URL('TokenFoundry-cover.png', here).pathname.replace(/^\/(?=[A-Z]:)/u, '') });
  console.log('Saved 1920 × 1080 PNG and self-contained SVG.');
} finally {
  await browser.close();
}
