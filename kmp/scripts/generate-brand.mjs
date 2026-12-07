import { readFile, mkdir, writeFile } from 'node:fs/promises';

const css = await readFile(new URL('../../brand/color-theme.css', import.meta.url), 'utf8');
const roles = 'primary onPrimary primaryContainer onPrimaryContainer inversePrimary secondary onSecondary secondaryContainer onSecondaryContainer tertiary onTertiary tertiaryContainer onTertiaryContainer background onBackground surface onSurface surfaceVariant onSurfaceVariant surfaceTint inverseSurface inverseOnSurface error onError errorContainer onErrorContainer outline outlineVariant scrim surfaceBright surfaceDim surfaceContainer surfaceContainerHigh surfaceContainerHighest surfaceContainerLow surfaceContainerLowest primaryFixed primaryFixedDim onPrimaryFixed onPrimaryFixedVariant secondaryFixed secondaryFixedDim onSecondaryFixed onSecondaryFixedVariant tertiaryFixed tertiaryFixedDim onTertiaryFixed onTertiaryFixedVariant'.split(' ');
const blocks = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
const schemes = [];
for (const mode of ['light', 'dark']) {
  const contrast = 'default';
  const block = blocks.find(([, selector]) => selector.includes(`[data-theme="${mode}"][data-contrast="${contrast}"]`));
  if (!block) throw new Error(`Missing brand scheme ${mode}/${contrast}`);
  const values = new Map([...block[2].matchAll(/--md-sys-color-([\w-]+):\s*#([\da-f]{6});/g)].map(([, key, value]) => [key, value.toUpperCase()]));
  const fields = roles.map(role => {
    const key = role.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());
    const value = values.get(key);
    if (!value) throw new Error(`Missing brand color ${mode}/${contrast}/${key}`);
    return `    ${role} = Color(0xFF${value}),`;
  });
  schemes.push(`private val ${mode}${contrast[0].toUpperCase() + contrast.slice(1)} = ${mode}ColorScheme(\n${fields.join('\n')}\n)`);
}
const source = `// Generated from brand/color-theme.css. Edit the brand source, then rebuild.\npackage com.lindstruct.foundry.designsystem\n\nimport androidx.compose.material3.ColorScheme\nimport androidx.compose.material3.darkColorScheme\nimport androidx.compose.material3.lightColorScheme\nimport androidx.compose.ui.graphics.Color\n\n${schemes.join('\n\n')}\n\nfun brandColorScheme(dark: Boolean): ColorScheme = if (dark) darkDefault else lightDefault\n`;
const directory = new URL('../core/designsystem/build/generated/brand/com/lindstruct/foundry/designsystem/', import.meta.url);
await mkdir(directory, { recursive: true });
await writeFile(new URL('BrandTheme.kt', directory), source);
