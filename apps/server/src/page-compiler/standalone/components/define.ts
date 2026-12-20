/**
 * One reusable React component per page component type.
 *
 * The standalone converter writes a small React + TypeScript app. Instead of repeating
 * the same markup for every instance of a button, the app gets one component per type
 * (`components/Button.tsx`) and the page passes props to it. The definition below is what
 * the converter knows about such a component:
 *
 *  - the Une library it replaces (`button`),
 *  - the component it writes (`Button`),
 *  - the props it accepts, and the shape each prop is written as,
 *  - the Une properties that fill those props (`caption` -> `label`),
 *  - its own CSS file.
 *
 * A prop value handed over by page logic is a TypeScript expression (for example
 * `"Pay"`, `String(ctx.page.value)`, `items`). A value read straight off the saved
 * component is plain data and is written as a literal.
 */

/** How a prop is written in the generated JSX. */
export type PropKind =
  /** `label="Pay"` (plain data) or `label={expression}` (from page logic). */
  | 'text'
  /** `size={4}`. */
  | 'number'
  /** `disabled={true}` or `disabled={false}`: the saved value is always said. */
  | 'boolean'
  /** A list of choices or items: `options={options}`. */
  | 'options'
  /** A plain list of strings: `items={items}`. */
  | 'list'
  /** An event function: `onClick={() => void pay(ctx, go)}`. */
  | 'handler';

export type ComponentDefinition = {
  /** The Une library this component replaces (without the `smart_` prefix). */
  type: string;
  /** Other Une libraries that use the same component (`lookup` -> SelectField). */
  also?: readonly string[];
  /** The React component written to `components/<name>.tsx`. */
  name: string;
  /** The props the component takes. */
  props: Readonly<Record<string, PropKind>>;
  /** Une property -> the prop it fills (caption -> label). A prop's own name always works. */
  alias?: Readonly<Record<string, string>>;
  /** The component takes children (a layout box, a popup, a tab panel). */
  children?: boolean;
  /** It is written as `<Name … />`: an image, a switch, a text box. */
  empty?: boolean;
  /** The component's source, written to `components/<name>.tsx`. */
  tsx: string;
  /** The component's styles, written to `components/<name>.css`. */
  css: string;
};

/** What page logic gives a component: prop expressions and event handlers. */
export type ComponentBindings = {
  /** Prop name -> TypeScript expression. */
  props: Record<string, string>;
  /** Event prop (`onClick`, `onChange`) -> TypeScript expression for the function. */
  handlers: Record<string, string>;
};

export const defineComponent = (definition: ComponentDefinition): ComponentDefinition => definition;

/**
 * The stylesheet import a component's source starts with. It is built from the
 * component's name so no template carries a literal relative import path.
 */
export function cssImport(name: string): string {
  return "import './" + name + ".css';\n";
}

/** `PayButton` -> `pay-button`: the class a component instance is styled by. */
export function componentClassName(name: string): string {
  const kebab = String(name ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return kebab || 'component';
}

/** A literal as a JSX attribute value: `="Pay"`, `={4}`, or nothing for false. */
export function literalAttribute(kind: PropKind, value: unknown): string | null {
  if (value === undefined || value === null) return null;
  // A saved false is written too: a template whose default is on must see it.
  if (kind === 'boolean') return typeof value === 'boolean' ? '={' + String(value) + '}' : null;
  if (kind === 'number') return typeof value === 'number' && Number.isFinite(value) ? '={' + String(value) + '}' : null;
  // A JSX attribute string cannot hold a quote or a backslash escape (`text="say \"hi\""`
  // does not build): text with either, or a line break, goes in as an expression instead.
  if (kind === 'text') return typeof value === 'string'
    ? (/["\\\n\r]/.test(value) ? '={' + JSON.stringify(value) + '}' : '=' + JSON.stringify(value))
    : null;
  if (kind === 'options' || kind === 'list') return Array.isArray(value) ? '={' + JSON.stringify(value) + '}' : null;
  return null;
}

/** The import of a component that sits beside this one (`AssetImage`). */
export function siblingImport(name: string): string {
  return 'import ' + name + " from './" + name + "';\n";
}

/** The import of the app's data module, from `components/` (it is one folder up). */
export function dataImport(names: string): string {
  return 'import { ' + names + " } from '" + '..' + "/data';\n";
}

/** The picture every component with an image draws: its own file, written once. */
export const ASSET_IMAGE_TSX = dataImport('useAssetUrl') + `
export type AssetImageProps = {
  /** \`asset:<id>\`, a bare id, or a web address; a builder binding shows nothing. */
  src?: string | undefined;
  alt?: string | undefined;
  className?: string | undefined;
  width?: number | undefined;
  onClick?: (() => void) | undefined;
};

export default function AssetImage({ src, alt = '', className, width, onClick }: AssetImageProps) {
  const url = useAssetUrl(src, width);
  return url ? (
    <img className={className} src={url} alt={alt} onClick={onClick} />
  ) : (
    <span className={className} role="img" aria-label={alt} />
  );
}
`;
