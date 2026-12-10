import type { GoComponent, GoIssue, GoPage } from '../types.js';
import { issue } from '../types.js';
import { OWN_BORDER_WIDTH, effectiveProperties, isLiteral, lookFor, varName } from '../properties.js';

/** Step 5's result: the class name every component gets, and the page's stylesheet. */
export type GoCss = { classes: Map<string, string>; css: string };

/** A class name keeps the component's own name, so the stylesheet reads like the design. */
const clean = (text: string): string => {
  const ascii = text.replace(/[^A-Za-z0-9]+/g, '').trim();
  if (!ascii) return 'item';
  return /^[0-9]/.test(ascii) ? 'c' + ascii : ascii;
};

const colour = (value: unknown): string => {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(text)) return text;
  if (/^rgba?\([\d\s.,%]+\)$/.test(text)) return text;
  if (/^var\(--[\w-]+\)$/.test(text)) return text;
  if (['transparent', 'white', 'black', 'inherit'].includes(text.toLowerCase())) return text;
  return '';
};

const px = (value: unknown): string => {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value) + 'px';
  if (typeof value === 'string' && /^\d+(\.\d+)?(px|rem|em|%)?$/.test(value.trim()))
    return /^\d+(\.\d+)?$/.test(value.trim()) ? Math.round(Number(value)) + 'px' : value.trim();
  return '';
};

/** Une stores shadows as tokens or CSS; both become a CSS shadow (never invalid CSS). */
export function shadowCss(value: unknown): string {
  if (typeof value !== 'string' || !value || value.toLowerCase() === 'none') return '';
  const text = value.trim();
  if (/(px|rgba?\(|#)/.test(text) && text.includes(' ')) return text;
  const tokens: Record<string, string> = {
    small: '0 1px 4px rgba(0, 0, 0, .2)',
    medium: '0 3px 9px rgba(0, 0, 0, .2)',
    large: '0 8px 20px rgba(0, 0, 0, .2)',
    sm: '0 1px 2px rgba(15, 23, 42, .10)',
    soft: '0 2px 8px rgba(15, 23, 42, .08)',
    card: '0 4px 14px rgba(15, 23, 42, .10)',
    md: '0 6px 18px rgba(15, 23, 42, .12)',
    lg: '0 12px 32px rgba(15, 23, 42, .16)',
    strong: '0 10px 28px rgba(15, 23, 42, .20)'
  };
  return tokens[text.toLowerCase()] ?? '';
}

const align = (value: unknown): string => {
  const text = String(value ?? '').toLowerCase();
  if (text === 'center' || text === 'centre' || text === 'middle') return 'center';
  if (text === 'right' || text === 'end') return 'right';
  if (text === 'left' || text === 'start') return 'left';
  return '';
};

/** The CSS value of a saved look, or '' when the value cannot be one. */
export function lookValue(style: string, raw: unknown): string {
  switch (style) {
    case 'fill':
    case 'ink':
    case 'border':
    case 'cellFill':
    case 'cellInk':
    case 'headFill':
      return colour(raw);
    case 'radius':
    case 'size':
    case 'height':
    case 'width':
    case 'pad':
    case 'iconSize':
      return px(raw);
    case 'borderWidth':
      return px(raw);
    case 'shadow':
      return shadowCss(raw);
    case 'bold':
      return raw === true ? '700' : raw === false ? '400' : '';
    case 'align':
      return align(raw);
    case 'wrap':
      return raw === false ? 'nowrap' : raw === true ? 'pre-wrap' : '';
    default:
      return '';
  }
}

/** The part rules of the base stylesheet read these; a var on the instance overrides them. */
const BODY_STYLE: Readonly<Record<string, [string, string]>> = {
  fill: ['background', ''],
  ink: ['color', ''],
  size: ['font-size', ''],
  align: ['text-align', ''],
  radius: ['border-radius', ''],
  bold: ['font-weight', ''],
  shadow: ['box-shadow', ''],
  wrap: ['white-space', ''],
  pad: ['padding', '']
};

/**
 * The look of one component: its place and size, the look of its own box, and one CSS custom
 * property for every look it saves for a part of itself (`--go-header-fill`, `--go-row-size`).
 */
function declarations(component: GoComponent): string[] {
  // What the builder draws: the saved values, and its own default for what is not typed.
  const p = effectiveProperties(component);
  const out: string[] = [];
  const push = (property: string, value: string) => { if (value) out.push(property + ':' + value); };
  push('left', px(component.position.x));
  push('top', px(component.position.y));
  push('width', px(component.position.width));
  push('height', px(component.position.height));
  // The builder draws a border of 1px whenever a border colour is set. Only the text, label, image and card
  // components read a Border width of their own (0 takes the border away); a button has none.
  const border = colour(p.borderColor);
  const typedWidth = OWN_BORDER_WIDTH.has(component.library) && p.borderWidth !== undefined && p.borderWidth !== null && p.borderWidth !== '';
  const borderWidth = typedWidth ? px(p.borderWidth) : border ? '1px' : '';
  if (border && borderWidth && borderWidth !== '0px') push('border', borderWidth + ' solid ' + border);
  if (p.transparent === true) push('background', 'transparent');
  if (p.layoutContainer === true) out.push('--go-container:1');

  const vars = new Map<string, string>();
  for (const [key, raw] of Object.entries(p)) {
    if (!isLiteral(raw) || key === 'borderWidth') continue;
    const target = lookFor(component.library, key);
    if (!target) continue;
    const value = lookValue(target.style, raw);
    if (!value) continue;
    // The Page Builder paints every card of a card grid with the grid's own colour and radius,
    // and the grid's own box keeps them too.
    if (component.library === 'smart_card_grid' && (key === 'backgroundColor' || key === 'radius')) {
      vars.set(key === 'radius' ? '--go-cardBody-radius' : '--go-cardBody-fill', value);
    }
    if (target.part === 'body' && BODY_STYLE[target.style]) {
      push(BODY_STYLE[target.style]![0], value);
      continue;
    }
    vars.set(varName(target), value);
  }
  for (const [name, value] of vars) out.push(name + ':' + value);
  // The shape of the component, as the builder draws it (SmartShapeAppearance.js): an oval and a circle are
  // round, a rounded rectangle has a radius of at least 14, a rectangle keeps the radius of the design.
  // It is drawn last, so it wins over the radius of the design where the builder lets it.
  const shape = typeof p.shapeId === 'string' ? p.shapeId.trim().toLowerCase() : '';
  const radius = Number.isFinite(Number(p.radius)) && p.radius !== '' ? Number(p.radius) : 12;
  // A circle stays round in any box, centred and as big as the shorter side (the builder masks it with
  // preserveAspectRatio "meet"); an oval fills the box.
  if (shape === 'shape:circle') out.push('border-radius:0', 'clip-path:circle(closest-side at 50% 50%)');
  else if (shape === 'shape:oval') out.push('border-radius:50%');
  else if (shape === 'shape:round-rectangle') out.push('border-radius:' + Math.max(14, Math.round(radius)) + 'px');
  return out;
}

/**
 * Step 5: one stylesheet per page. Every position, colour, size, radius and shadow of the
 * design becomes a rule for that component's own class, so the TSX stays about behaviour.
 */
export function convertCss(page: GoPage, issues: GoIssue[] = []): GoCss {
  const classes = new Map<string, string>();
  const used = new Set<string>();
  // The page is part of every class name: two pages may name a component the same ("Clock"),
  // and the app loads every page's stylesheet, so a bare name would let one page restyle the other.
  const pagePart = clean(page.pageApi);
  for (const component of page.components) {
    const base = 'c-' + pagePart + '-' + clean(String(component.properties.navigatorName ?? '') || component.label);
    let name = base;
    let suffix = 2;
    while (used.has(name)) name = base + '-' + suffix++;
    used.add(name);
    classes.set(component.id, name);
  }
  const rules: string[] = [];
  for (const component of page.components) {
    const className = classes.get(component.id)!;
    const body = declarations(component);
    if (!body.length) issues.push(issue('css.empty', page.key, component.label + ' has no size or look.'));
    rules.push('.' + className + ' {\n  ' + body.join(';\n  ') + ';\n}');
  }
  const header = '/* ' + page.pageApi + ' · ' + page.layout + ' — generated by Go. */\n';
  return { classes, css: header + rules.join('\n\n') + '\n' };
}

/** The file the stylesheet is written to. */
export const cssPath = (pageApi: string, layout: string): string =>
  'src/styles/' + clean(pageApi) + (layout === 'Custom' ? '' : '-' + clean(layout)) + '.css';
