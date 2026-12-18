/**
 * The exported app is plain React: every Une component becomes an ordinary element AND a
 * reusable React component (`components/Button.tsx`). Nothing here imports '@une/ui'.
 *
 *  - `PLAIN_COMPONENTS` says which element a type becomes (`button` -> `<button>`) and
 *    which React component it is written as (`Button`). The standalone coverage test
 *    reads this map: a library with no entry here has no plain version.
 *  - `baseType` turns `Custom:smart_card_grid` into `card_grid`.
 *  - `templateName` gives the component file for a type.
 */
export type DomTag = {
  /** The element the component draws (its outer element). */
  tag: string;
  /** The React component written to `components/<Name>.tsx`. */
  component?: string;
  /** The Une properties whose text is the element's child, not an attribute. */
  text?: readonly string[];
  /** Une property -> DOM attribute (imageSource -> src). */
  attrs?: Record<string, string>;
  /** The element takes no children: <img />, <input />. */
  empty?: boolean;
};

/** Attributes every element has, whatever its tag. */
const UNIVERSAL = new Set(['id', 'name', 'title', 'role', 'tabIndex']);
/** The attributes each element really has: anything else is written as data-…, so React
 * never receives a prop the element does not accept (placeholder on a <span>, say). */
const NATIVE: Record<string, readonly string[]> = {
  input: ['type', 'value', 'placeholder', 'disabled', 'checked',
    'readOnly', 'min', 'max', 'step', 'autoComplete', 'inputMode', 'maxLength', 'required'],
  select: ['value', 'disabled', 'multiple', 'required'],
  textarea: ['value', 'placeholder', 'disabled', 'readOnly', 'rows',
    'maxLength'],
  button: ['type', 'disabled'],
  img: ['src', 'alt', 'width', 'height'],
  a: ['href', 'target', 'rel'],
  video: ['src', 'controls', 'autoPlay', 'loop', 'muted'],
  form: ['action', 'method'],
  label: ['htmlFor'],
};

/**
 * Every component library (apps/web/src/component-libraries) and what it becomes.
 * `component` names the reusable React component written to `components/<Name>.tsx`.
 * `page` and `popup` are the page shell and the overlay: they are not libraries, they
 * are the two boxes a screen is drawn in.
 */
export const PLAIN_COMPONENTS: Record<string, DomTag> = {
  container: {tag: 'div', component: 'Container'},
  button: {tag: 'button', component: 'Button'},
  text: {tag: 'span', component: 'Text'},
  label: {tag: 'label', component: 'FieldLabel'},
  image: {tag: 'img', component: 'Image', empty: true, attrs: {imageSource: 'src'}},
  icon: {tag: 'span', component: 'Icon', attrs: {iconName: 'data-icon'}},
  textbox: {tag: 'input', component: 'TextField', empty: true},
  toggle: {tag: 'input', component: 'Switch', empty: true, attrs: {checked: 'checked'}},
  selector: {tag: 'select', component: 'SelectField'},
  lookup: {tag: 'select', component: 'SelectField'},
  search: {tag: 'input', component: 'SearchField', empty: true},
  tabs: {tag: 'nav', component: 'Tabs'},
  multipage: {tag: 'section', component: 'MultiPage'},
  card_grid: {tag: 'div', component: 'CardGrid'},
  table: {tag: 'table', component: 'Table'},
  chart: {tag: 'figure', component: 'Chart'},
  video: {tag: 'video', component: 'Video'},
  qr: {tag: 'div', component: 'QrCode'},
  // A scanner becomes a search box: USB/Bluetooth scanners type into it and press Enter.
  scanner: {tag: 'input', component: 'SearchField', empty: true},
  numpad: {tag: 'div', component: 'Numpad'},
  keyboard: {tag: 'div', component: 'Keyboard'},
  dock: {tag: 'nav', component: 'Dock'},
  navigation: {tag: 'nav', component: 'Navigation'},
  calendar: {tag: 'div', component: 'Calendar'},
  cart: {tag: 'section', component: 'Cart'},
  line_items: {tag: 'table', component: 'LineItems'},
  ticket_board: {tag: 'div', component: 'TicketBoard'},
  profile_grid: {tag: 'div', component: 'ProfileGrid'},
  id_card: {tag: 'div', component: 'IdCard'},
  paired_screens: {tag: 'div', component: 'PairedScreens'},
  spacemap: {tag: 'div', component: 'Spacemap'},
  report_builder: {tag: 'section', component: 'ReportView'},
  page: {tag: 'div', component: 'Page'},
  popup: {tag: 'div', component: 'Popup'},
};

/** "Custom:smart_card_grid" -> "card_grid" (the part the map is keyed by). */
export function baseType(type: string): string {
  return String(type ?? '').replace(/^[^:]*:/, '').replace(/^smart_/, '').toLowerCase();
}

export function domTag(type: string): DomTag {
  const base = baseType(type);
  return Object.prototype.hasOwnProperty.call(PLAIN_COMPONENTS, base) ? PLAIN_COMPONENTS[base] : {tag: 'div'};
}

/** The reusable React component a type is written as (`Button`). */
export function templateName(type: string): string {
  return domTag(type).component ?? 'Container';
}

/** A popup is drawn over the page, never in its flex flow. */
export function isOverlayType(type: string): boolean {
  return baseType(type) === 'popup';
}

/** Une property -> the attribute it is written as (information for the plain tag map). */
export function attributeFor(prop: string, tag: DomTag): string {
  const mapped = tag.attrs?.[prop];
  if (mapped) return mapped;
  if (UNIVERSAL.has(prop) || NATIVE[tag.tag]?.includes(prop)) return prop;
  return 'data-' + prop.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

/** A property whose value is TRUE/FALSE in the browser, not text. */
export const isBooleanAttribute = (prop: string): boolean =>
  prop === 'disabled' || prop === 'checked' || prop === 'readOnly' || prop === 'required'
  || prop === 'multiple' || prop === 'muted';

/** A text property of this element? Its value is written inside the element, not as a prop. */
export const isTextProperty = (prop: string, tag: DomTag): boolean => Boolean(tag.text?.includes(prop));
