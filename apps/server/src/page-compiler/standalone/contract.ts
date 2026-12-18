/**
 * The contract between the three halves of the standalone converter. Every half imports
 * these types, so a signature cannot drift between them:
 *
 *  - A (components)  `standalone/components/index.ts`
 *      componentTemplates()  renderComponent()  layoutTree()  themeCss()
 *  - B (logic)       `standalone/pageLogic.ts`
 *      pageLogicSource()  sharedServerSource()
 *  - C (this half)   `standalone/naming.ts`, `models.ts`, `pageFiles.ts`,
 *                    `appFiles.ts`, `standaloneApp.ts`
 *      componentNames()  modelTypes()  and the files both halves land in
 *
 * A and B import from here; C calls both. Nothing in this file has behaviour (only the
 * version number), so it can land on day 1, before either half exists: `standaloneApp.ts`
 * reads the two modules when they are there and falls back to its own renderer until then.
 *
 * A handler string is a JSX attribute value written by A into the component, so the names it
 * may use are fixed here: `ctx` (the page context), `go` (the router), `page` (the page state)
 * and `rows` (the page's rows) are in scope in every page.
 */
import type {PageCode} from '../code/pageCode.js';
import type {PageComponentLike} from '../source/generatePageSource.js';

export type {PageCode, PageComponentLike};

/**
 * What one component is given: its text/look properties as JSX attribute values (`label:
 * '"Pay"'`, `disabled: 'Boolean(ctx.page.values["Pay.Disabled"])'`), and its event handlers
 * (`onClick: '() => void pay(ctx, go)'`). Both maps hold JSX expressions, never JSX elements.
 */
export type ComponentBindings = {
  props: Record<string, string>;
  handlers: Record<string, string>;
};

/**
 * One Object of the app -> the TypeScript type of its rows. `fields` is field name ->
 * TypeScript type ("string", "number", "boolean", "Status[]"), so a page can be typed
 * without reading the record set again.
 */
export type ModelIndex = Map<string, {typeName: string; fields: Record<string, string>;
  /** A lookup field (or its relationship name) -> the Object its value is the Id of. */
  targets?: Record<string, string>;
  /** A relationship name -> the lookup field that holds the Id (Owner -> OwnerId). */
  lookupFields?: Record<string, string>}>;

/** An Object of the app as the converter reads it (`appPackageObjects`). */
export type AppObject = {
  apiName: string;
  label?: string;
  fields?: ReadonlyArray<{apiName: string; dataType?: string; label?: string;
    /** A lookup: the Object its value is the Id of. */
    relationship?: {targetObject?: string; relationshipName?: string} | null}>;
};

/**
 * The layout A infers from the positions: rows (side by side), columns (one under another),
 * overlays (on top: popups, docks, pinned bars) and the components themselves. A component
 * node names its component and the name C gave it, so a component file is imported once.
 */
export type LayoutNode =
  | {kind: 'component'; component: PageComponentLike; name?: string; children: LayoutNode[]}
  | {kind: 'row' | 'column' | 'overlay' | 'canvas'; children: LayoutNode[]; gap?: number}
  /** The tabs of one MultiPage: drawn in tab order, one at a time, never stacked. */
  | {kind: 'panels'; children: LayoutNode[]};

/** One file of the exported app. */
export type GeneratedFile = {path: string; content: string};

/** What B is given to write one page's logic. */
export type PageLogicInput = {
  /** The page's API name (its server actions are called by it). */
  page: string;
  components: PageComponentLike[];
  pageCode: PageCode;
  /** Component id -> the name C gave it (`PayButton`). */
  names: Map<string, string>;
  /** The app's models: an object -> its interface, so its rows are typed. */
  models: ModelIndex;
  /** The Objects' fields, so a number stays a number in the plain code. */
  objects?: ReadonlyArray<AppObject>;
  /** Where data.ts is from here (a layout folder sits one deeper than a page folder). */
  dataPath?: string;
};

/** What B gives back for one page. */
export type PageLogicOutput = {
  /** `pages/<page>/<page>.logic.ts`, complete. */
  logic: string;
  /** Component id -> what its component file is given (props and handlers). */
  bindings: Map<string, ComponentBindings>;
  /** The page's server steps: `<page>.server.ts` entries, no runtime copied in. */
  serverActions: Array<{key: string; code: string}>;
  /** `use<PageName>State.ts`: the values the page keeps, as typed state. */
  state?: {path: string; content: string};
  /** The variable each page value is kept in, by the component and property it names. */
  stateValues?: Array<{variable: string; setter: string; component: string; property: string;
    type?: string; initial?: string}>;
  /** One entry per component event: its name, the server action it runs, and its record. */
  handlers?: Array<{name: string; key: string; event: string; object: string; server: boolean;
   /** The component whose event it is. */
   componentId: string;
   /** A screen-only action's steps, already compiled. */
   lines?: string[]}>;
  /** The formula helpers this page imports from the app's lib/formulas.ts. */
  helpers?: string[];
  /** What the page reads when it opens: its Objects with the criteria of their record sets. */
  sources?: Array<{object: string; criteria?: Record<string, unknown>; parent?: {object: string; field: string}}>;
  /** The totals the server adds up with the page's rows. */
  totals?: Array<{kind: string; object: string; field: string; criteria: Record<string, unknown>}>;
  /** The Objects the page itself reads, for a value it draws once. */
  reads?: string[];
  /** Anything the half could not write: reported, never dropped silently. */
  issues?: string[];
};

/** What A and B export, as C calls it. Both halves land in the same shape. */
export type StandaloneWiring = {
  /**
   * One component file per TYPE the app uses (`components/Button.tsx`); `usedTypes` holds the
   * types as the components carry them (`smart_button`), and A decides the file's name.
   */
  componentTemplates(usedTypes: Set<string>): GeneratedFile[];
  /**
   * The JSX of one component: `name` is the instance's own name (`PayButton`, the class its
   * CSS positions), `children` the JSX C already rendered, `props` what B gave it. It is
   * written as text, so it must be valid JSX in a page where `ctx`, `go`, `page` and `rows`
   * are in scope, and its first tag names the component file it comes from.
   */
  renderComponent(c: PageComponentLike, name: string, children: string, props: ComponentBindings): string;
  /** One instance's own class (`pay-button`): the class the page's CSS positions. */
  componentClassName(name: string): string;
  /**
   * A page's saved looks, as CSS rules for its own stylesheet, one rule per instance. The
   * designed width/height of each box is kept, scaled with the page when the canvas is wider.
   */
  pageLookCss(components: readonly PageComponentLike[],
   classes: ReadonlyMap<PageComponentLike, string>, designWidth?: number): string;
  layoutTree(components: PageComponentLike[], designWidth?: number): LayoutNode[];
  themeCss(tenantBrand: Record<string, string>): string;
  pageLogicSource(input: PageLogicInput): PageLogicOutput;
  sharedServerSource(): string;
};

/**
 * The version A, B and C merge on. A change to a signature above bumps it, so a half built
 * against another number refuses to wire itself in instead of writing a broken app.
 */
export const CONTRACT_VERSION = 1;
