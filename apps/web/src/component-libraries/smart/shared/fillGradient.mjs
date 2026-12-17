// Gradient fills for every component and every part.
//
// A fill property (backgroundColor, headerBodyColor, badgeBodyColor,
// customButton1Fill, numpadKeyFill, …) keeps its flat colour exactly as
// before. A gradient is saved beside it in a companion key:
//   headerBodyColor: '#2b3d55'                      (flat fallback, unchanged)
//   headerBodyColorGradient: '180:#2b3d55:#101a28'  (angle:from:to)
// No companion key = solid, exactly as pages saved before gradients existed.
// Choosing Solid or No fill in the picker removes the companion key.
//
// Rendering substitutes the gradient CSS for the flat value (applyFillGradients),
// so every part that paints `background: p.<fillKey>` shows the gradient and
// nothing else in the component code changes.

const HEX = /^#[0-9a-f]{6}$/i;
export const GRADIENT_ANGLES = [180, 135, 90, 45];

/** Companion key that holds the gradient for a fill property. */
export const gradientKeyOf = key => key + 'Gradient';

/**
 * True when a colour property paints a surface (a fill), so the picker offers
 * Solid | Gradient for it. Text, label, value and border colours stay flat,
 * as does the icon glyph colour and shadow colours.
 */
export function isFillPropertyKey(key) {
  if (typeof key !== 'string' || !key || key.endsWith('Gradient')) return false;
  if (/border/i.test(key)) return false;
  if (key === 'iconFillColor' || key === 'imageIconColor') return false;
  if (/iconcolor$/i.test(key)) return false; // multiPageIconColor, multiPageSelectedIconColor
  if (/shadowcolor$/i.test(key)) return false; // calendarShadowColor
  if (/label|text|value/i.test(key)) return false;
  return /(fill|backgroundcolor|bodycolor|tabcolor|cardcolor|rowcolor|accentcolor|eventcolor|freecolor|blockedcolor)$/i.test(key)
    || /^chartColor\d+$/.test(key)
    || key === 'backgroundColor';
}

/** Parse a saved gradient ('180:#2b3d55:#101a28') or return null. */
export function parseFillGradient(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{1,3}):(#[0-9a-f]{6}):(#[0-9a-f]{6})$/i.exec(value.trim());
  if (!match) return null;
  const angle = Number(match[1]);
  if (!GRADIENT_ANGLES.includes(angle)) return null;
  return { angle, from: match[2].toLowerCase(), to: match[3].toLowerCase() };
}

/** The saved form of a gradient, or null when either stop is not a hex colour. */
export function formatFillGradient(gradient) {
  if (!gradient || !HEX.test(gradient.from ?? '') || !HEX.test(gradient.to ?? '')) return null;
  const angle = GRADIENT_ANGLES.includes(Number(gradient.angle)) ? Number(gradient.angle) : 180;
  return angle + ':' + gradient.from.toLowerCase() + ':' + gradient.to.toLowerCase();
}

/** CSS background value for a saved gradient, or null. */
export function fillGradientCss(value) {
  const gradient = parseFillGradient(value);
  return gradient ? 'linear-gradient(' + gradient.angle + 'deg,' + gradient.from + ',' + gradient.to + ')' : null;
}

/**
 * Properties as drawn: every fill key with a saved gradient companion reads as
 * the gradient CSS, so canvas, preview and the published page paint it.
 * The saved properties themselves are never changed; with no gradient keys
 * the same object comes back.
 */
export function applyFillGradients(properties) {
  if (!properties || typeof properties !== 'object') return properties;
  let next = properties;
  for (const key of Object.keys(properties)) {
    if (!key.endsWith('Gradient')) continue;
    const base = key.slice(0, -'Gradient'.length);
    if (!isFillPropertyKey(base)) continue;
    const css = fillGradientCss(properties[key]);
    if (!css) continue;
    if (next === properties) next = { ...properties };
    next[base] = css;
  }
  return next;
}

/**
 * What the picker writes for one fill property: the flat colour (the first
 * stop, so anything that cannot draw a gradient still shows a real colour)
 * and the companion gradient, or null to clear it (Solid / No fill).
 */
export function fillWrite(flatColour, gradient) {
  const saved = gradient ? formatFillGradient(gradient) : null;
  if (saved) return { colour: parseFillGradient(saved).from, gradient: saved };
  return { colour: flatColour, gradient: null };
}

/** Style for one fill value: flat colours keep backgroundColor (exactly as
 * before gradients), a gradient value paints through background. */
export function fillStyle(value) {
  return typeof value === 'string' && value.startsWith('linear-gradient')
    ? { background: value }
    : { backgroundColor: value };
}
