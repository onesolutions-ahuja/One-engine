/** Types shared by every step of the Go converter. */

/** One thing the converter could not do, or did differently (never thrown: always collected). */
export type GoIssue = { code: string; message: string; where: string };

export type GoActionFlow = { actionType?: string; formula?: string; code?: string };

export type GoPosition = { x: number; y: number; width: number; height: number };

export type GoComponent = {
  id: string;
  /** The full Une type, e.g. "Custom:smart_text". */
  type: string;
  /** The component library id used to choose the React file, e.g. "smart_text". */
  library: string;
  label: string;
  visible: boolean;
  position: GoPosition;
  properties: Record<string, unknown>;
  actionFlows: Record<string, GoActionFlow>;
};

export type GoPage = {
  /** "<pageApi>.<Layout>", the key of the input file. */
  key: string;
  pageApi: string;
  layout: string;
  label: string;
  pageType: string;
  devices: string[];
  canvasWidth: number;
  canvasHeight: number;
  canvasFillColor: string;
  layoutMode: string;
  customTargetEnabled: boolean;
  customTargetMinWidth: number;
  customTargetMaxWidth: number;
  components: GoComponent[];
};

/** One item of the app menu, as App Studio saved it. */
export type GoMenuItem = { type: string; apiName: string };

/** The app's own Settings: what the design says about the app as a whole. */
export type GoAppSettings = {
  apiName: string;
  label: string;
  description: string;
  /** The page each kind of screen opens first. */
  homePages: { desktop: string; tablet: string; phone: string; custom: string };
  /** A lock screen after the app has been idle this many minutes (0: never). */
  signIn: { enabled: boolean; idleMinutes: number };
  /** The colour the app is drawn in. */
  brandColor: string;
  /** A page anyone may open without signing in. */
  guestAccess: { enabled: boolean; pageApiName: string };
  /** The app menu, in order: "App Page" items are pages of this app. */
  navigationOrder: GoMenuItem[];
};

/** A key of the design and what the generated app does with it. */
export type GoPropertyUse = {
  component: string;
  property: string;
  /** "css": a rule of the page's stylesheet. "behaviour": a prop of the component. */
  used: 'css' | 'behaviour' | 'data' | 'layout' | 'not implemented' | 'not used';
  /** What it becomes in the generated app, or why nothing happens. */
  effect: string;
};

export type GoInput = { pages: GoPage[]; app: GoAppSettings; issues: GoIssue[] };

/** A tree node of one page: components linked by properties.layoutParentId. */
export type GoNode = GoComponent & { children: GoNode[] };

/** A file of the generated plain React app, path relative to the project root. */
export type GoFile = { path: string; content: string };

/** The result of running every step: the app's files and everything worth reporting. */
export type GoRun = {
  files: GoFile[];
  issues: GoIssue[];
  appApi: string;
  zipName: string;
  /** What every property of the design became (see properties.ts). */
  properties: GoPropertyUse[];
};

/** A record as the generated app sees it: Une field API names kept as they are. */
export type GoRecord = { Id: string } & Record<string, unknown>;

/** Everything the generated app needs to know about one Object it reads. */
export type GoObjectData = { apiName: string; records: GoRecord[] };

/** Tenant and user values the pages read with @ThisTenant. */
export type GoTenantData = { tenant: Record<string, string | number | boolean>; user: Record<string, unknown> };

export const issue = (code: string, where: string, message: string): GoIssue => ({ code, where, message });

/** The app a Go run creates: "<APP_API>_GO" (SMARTTILL → SMARTTILL_GO). */
export const goAppApi = (appApi: string): string => {
  const clean = appApi.toUpperCase().replace(/[^A-Z0-9_]/g, '_').replace(/_+/g, '_')
    .replace(/^_|_$/g, '').replace(/_GO$/, '');
  return (clean + '_GO').slice(0, 80);
};

export const LIBRARY_PREFIX = 'Custom:';
export const libraryOf = (type: string): string =>
  (type.startsWith(LIBRARY_PREFIX) ? type.slice(LIBRARY_PREFIX.length) : type).toLowerCase();
