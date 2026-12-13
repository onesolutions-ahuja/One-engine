/**
 * `theme.css`: the one place a colour, a radius or a font size is written.
 *
 * Every component stylesheet uses `var(--…)`. The theme file defines those variables
 * once, from the tenant's brand settings, so the same page looks right for every tenant
 * and a change of brand colour is a change in one file. The widths are handled here too:
 * a tablet or a phone gets smaller display text, tighter page padding and a full-width
 * button, through media queries — the layout is never scaled with a transform.
 */

export type TenantBrand = Record<string, string>;

/** The look of an app that has no brand settings of its own. */
const DEFAULT_BRAND = {
  brand: '#2563eb',
  accent: '#7c3aed',
  surface: '#ffffff',
  surfaceMuted: '#f4f6fa',
  text: '#101828',
  textMuted: '#667085',
  border: '#e4e7ec',
  success: '#079455',
  warning: '#dc6803',
  danger: '#d92d20',
  radius: 10,
  fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  fontSize: 16,
} as const;

/** `<key>` compared without case, spaces or punctuation: PrimaryColour == primary colour. */
const keyOf = (key: string): string => key.toLowerCase().replace(/[^a-z0-9]/g, '');

const COLOR = /^(#[0-9a-f]{3,8}|(?:rgb|rgba|hsl|hsla)\([0-9.,%\s/]+\)|[a-z]{3,24})$/i;
const SIZE = /^-?\d+(?:\.\d+)?px?$/;
const FONT = /^[A-Za-z0-9 ,'"\-_.]+$/;

/** The first value the tenant gives for any of these names, when it is safe in CSS. */
function valueOf(brand: TenantBrand, names: readonly string[], valid: (value: string) => boolean): string | undefined {
  const wanted = new Set(names.map(keyOf));
  for (const [key, value] of Object.entries(brand ?? {})) {
    if (!wanted.has(keyOf(key))) continue;
    const text = String(value ?? '').trim();
    if (text && valid(text)) return text;
  }
  return undefined;
}

const isColor = (value: string): boolean => COLOR.test(value) && !/[;{}<>]/.test(value);
const isSize = (value: string): boolean => SIZE.test(value) && !/[;{}<>]/.test(value);
const isFont = (value: string): boolean => FONT.test(value) && !/[;{}<>]/.test(value);

/** #rgb / #rrggbb -> its relative luminance (0 dark … 1 light). */
function luminance(color: string): number | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(color)?.[1];
  if (!hex) return null;
  const full = hex.length <= 4 ? hex.split('').map(part => part + part).join('') : hex;
  const channels = [full.slice(0, 2), full.slice(2, 4), full.slice(4, 6)]
    .map(part => parseInt(part, 16) / 255)
    .map(channel => (channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4)));
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

/** The text that reads on the brand colour. */
function onBrand(brand: string): string {
  const level = luminance(brand);
  if (level === null) return '#ffffff';
  return level > 0.6 ? '#101828' : '#ffffff';
}

/** A branded size as a number of pixels: "14px", "14" and 14 all mean 14. */
const pixels = (value: string | undefined, fallback: number): number => {
  if (!value) return fallback;
  const number = Number(value.replace(/px$/, '').trim());
  return Number.isFinite(number) && number >= 0 ? number : fallback;
};

/**
 * The variables of the app, as name -> value. Exported so a caller can read one back
 * (or check a brand colour) without parsing the CSS.
 */
export function themeVariables(tenantBrand: TenantBrand = {}): Record<string, string> {
  const brand = valueOf(tenantBrand, ['brandColor', 'brandColour', 'primaryColor', 'primaryColour',
    'themeColor', 'accentColor', 'accentColour', 'brand', 'color'], isColor) ?? DEFAULT_BRAND.brand;
  const accent = valueOf(tenantBrand, ['accentColor', 'accentColour', 'secondaryColor', 'secondaryColour',
    'highlightColor', 'accent'], isColor) ?? DEFAULT_BRAND.accent;
  const surface = valueOf(tenantBrand, ['surfaceColor', 'surfaceColour', 'backgroundColor', 'background',
    'cardColor', 'surface'], isColor) ?? DEFAULT_BRAND.surface;
  const surfaceMuted = valueOf(tenantBrand, ['surfaceMuted', 'mutedSurface', 'panelColor', 'bodyColor',
    'canvasColor'], isColor) ?? DEFAULT_BRAND.surfaceMuted;
  const text = valueOf(tenantBrand, ['textColor', 'textColour', 'foregroundColor', 'foreground',
    'fontColor', 'text'], isColor) ?? DEFAULT_BRAND.text;
  const textMuted = valueOf(tenantBrand, ['textMuted', 'mutedColor', 'mutedTextColor',
    'secondaryTextColor', 'subtleTextColor'], isColor) ?? DEFAULT_BRAND.textMuted;
  const border = valueOf(tenantBrand, ['borderColor', 'borderColour', 'lineColor', 'border'], isColor)
    ?? DEFAULT_BRAND.border;
  const success = valueOf(tenantBrand, ['successColor', 'successColour', 'success'], isColor) ?? DEFAULT_BRAND.success;
  const warning = valueOf(tenantBrand, ['warningColor', 'warningColour', 'warning'], isColor) ?? DEFAULT_BRAND.warning;
  const danger = valueOf(tenantBrand, ['dangerColor', 'dangerColour', 'errorColor', 'error'], isColor)
    ?? DEFAULT_BRAND.danger;
  const radius = pixels(valueOf(tenantBrand, ['radius', 'cornerRadius', 'borderRadius', 'rounding'], isSize),
    DEFAULT_BRAND.radius);
  const fontSize = pixels(valueOf(tenantBrand, ['fontSize', 'baseFontSize', 'fontBaseSize', 'textSize'], isSize),
    DEFAULT_BRAND.fontSize);
  const fontFamily = valueOf(tenantBrand, ['fontFamily', 'fontName', 'font', 'typeface'], isFont)
    ?? DEFAULT_BRAND.fontFamily;
  return {
    '--color-brand': brand,
    '--color-brand-strong': 'color-mix(in srgb, var(--color-brand) 82%, black)',
    '--color-brand-soft': 'color-mix(in srgb, var(--color-brand) 12%, white)',
    '--color-on-brand': onBrand(brand),
    '--color-accent': accent,
    '--color-surface': surface,
    '--color-surface-raised': surface,
    '--color-surface-muted': surfaceMuted,
    '--color-text': text,
    '--color-text-muted': textMuted,
    '--color-text-subtle': textMuted,
    '--color-border': border,
    '--color-border-strong': 'color-mix(in srgb, var(--color-border) 70%, var(--color-text))',
    '--color-success': success,
    '--color-warning': warning,
    '--color-danger': danger,
    '--color-danger-soft': 'color-mix(in srgb, var(--color-danger) 12%, white)',
    '--radius-sm': Math.max(0, Math.round(radius / 2)) + 'px',
    '--radius-md': radius + 'px',
    '--radius-lg': Math.round(radius * 1.6) + 'px',
    '--radius-pill': '999px',
    '--font-family': fontFamily,
    '--font-size-xs': Math.round(fontSize * 0.75) + 'px',
    '--font-size-sm': Math.round(fontSize * 0.875) + 'px',
    '--font-size-md': fontSize + 'px',
    '--font-size-lg': Math.round(fontSize * 1.25) + 'px',
    '--font-size-xl': Math.round(fontSize * 1.5) + 'px',
    '--font-size-display': Math.round(fontSize * 2) + 'px',
    '--font-weight-regular': '400',
    '--font-weight-medium': '500',
    '--font-weight-bold': '700',
    '--line-height-tight': '1.25',
    '--line-height-body': '1.5',
    '--space-1': '4px',
    '--space-2': '8px',
    '--space-3': '12px',
    '--space-4': '16px',
    '--space-5': '24px',
    '--space-6': '32px',
    '--control-height': '44px',
    '--control-height-sm': '36px',
    '--shadow-sm': '0 1px 2px rgb(16 24 40 / 6%)',
    '--shadow-md': '0 8px 24px rgb(16 24 40 / 10%)',
    '--shadow-overlay': '0 24px 48px rgb(16 24 40 / 18%)',
    '--transition-fast': '120ms ease',
    '--page-max-width': '1280px',
    '--page-padding': '24px',
  };
}

const declarations = (variables: Record<string, string>, indent = '  '): string =>
  Object.entries(variables).map(([name, value]) => indent + name + ': ' + value + ';').join('\n');

/**
 * `theme.css`. The tenant's brand fills the variables; the tablet and phone widths
 * adjust only the scale (sizes, padding), never a transform of the page.
 */
export function themeCss(tenantBrand: TenantBrand = {}): string {
  const base = themeVariables(tenantBrand);
  return [
    '/* Theme: the colours, radii and sizes every component reads. */',
    ':root {',
    declarations(base),
    '}',
    '',
    '/* Tablet: slightly smaller display text, tighter page padding. */',
    '@media (max-width: 1024px) {',
    '  :root {',
    '    --font-size-display: 28px;',
    '    --font-size-xl: 22px;',
    '    --page-padding: 18px;',
    '    --control-height: 42px;',
    '  }',
    '}',
    '',
    '/* Phone: the page padding shrinks again and controls stay finger-sized. */',
    '@media (max-width: 768px) {',
    '  :root {',
    '    --font-size-display: 24px;',
    '    --font-size-xl: 20px;',
    '    --font-size-lg: 18px;',
    '    --page-padding: 12px;',
    '    --space-5: 20px;',
    '    --space-6: 24px;',
    '    --control-height: 44px;',
    '  }',
    '}',
    '',
    '*,',
    '*::before,',
    '*::after {',
    '  box-sizing: border-box;',
    '}',
    '',
    'html,',
    'body {',
    '  margin: 0;',
    '  padding: 0;',
    '}',
    '',
    'body {',
    '  background: var(--color-surface-muted);',
    '  color: var(--color-text);',
    '  font-family: var(--font-family);',
    '  font-size: var(--font-size-md);',
    '  line-height: var(--line-height-body);',
    '  -webkit-font-smoothing: antialiased;',
    '}',
    '',
    '/* Changing screen (SCREEN, a dock tap): the old screen fades into the new one (softGo). */',
    '::view-transition-old(root),',
    '::view-transition-new(root) {',
    '  animation-duration: 180ms;',
    '}',
    '',
  ].join('\n');
}
