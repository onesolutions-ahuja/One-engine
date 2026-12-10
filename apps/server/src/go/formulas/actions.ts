import type { GoIssue } from '../types.js';
import { issue } from '../types.js';
import type { DataNode, DataContext, DataEmit } from './data.js';

export type ActionNode = DataNode;
export type ActionContext = DataContext;
export type ActionEmit = DataEmit;

const literal = (node: ActionNode | undefined): string | null => {
  if (!node) return null;
  if (node.k === 'str') return node.v;
  if (node.k === 'path' && !node.at && node.parts.length === 1) return node.parts[0]!;
  return null;
};

/** A name written bare (an app, a template) is its own text; anything else is a value. */
const text = (node: ActionNode | undefined, ctx: ActionContext, emit: ActionEmit): string => {
  const name = literal(node);
  return name !== null ? JSON.stringify(name) : node ? emit(node, ctx) : '""';
};

/** The trailing AS(name) of a step, as "name = " (the page declares the variable). */
const withAlias = (args: ActionNode[], ctx: ActionContext): { rest: ActionNode[]; alias: string } => {
  const last = args[args.length - 1];
  if (last && last.k === 'call' && last.name === 'AS') {
    const raw = last.args[0] && last.args[0].k === 'path' ? last.args[0].parts[0]! : '';
    if (raw) return { rest: args.slice(0, -1), alias: (ctx.rename?.[raw] ?? raw) + ' = ' };
  }
  return { rest: args, alias: '' };
};

/** The mode words of SCREEN (Une's screenTarget.ts SCREEN_MODES). */
const isMode = (word: string | null): boolean =>
  !!word && ['current', 'popup', 'fullscreen', 'newwindow', 'second'].includes(word.toLowerCase());

const pageName = (node: ActionNode | undefined, ctx: ActionContext): string => {
  const name = literal(node);
  if (!name) {
    ctx.issues.push(issue('action.page', ctx.where, 'SCREEN() with a computed page name is not supported.'));
    return '';
  }
  return name;
};

/**
 * The screen actions, as plain statements:
 *   SCREEN(page)                          openPage('page')
 *   SCREEN(page, popup, recordId)         openPopup('page', recordId)
 *   SCREEN(page, current, Tabs, 2)        goTab('page', 'Tabs', 2)
 *   SCREEN(page, Tabs, 2)                 tab 2 where the page shows, here and on paired screens
 *   SCREEN(page, second)                  the page on the second monitor
 *   CLOSESCREEN()                         closePopup()
 *   INFOSCREEN(text) / MSGBOX(text)       toast(text)
 */
export function actionStatements(name: string, args: ActionNode[], ctx: ActionContext, emit: ActionEmit): string[] | null {
  switch (name) {
    case 'SCREEN': {
      const page = pageName(args[0], ctx);
      const mode = literal(args[1]);
      if (mode === 'popup') {
        const record = args[2] ? emit(args[2], ctx) : 'undefined';
        return [`openPopup(${JSON.stringify(page)}, ${record});`];
      }
      if (mode === 'current') {
        const tabs = literal(args[2]) ?? '';
        const index = args[3] ? emit(args[3], ctx) : '0';
        return [`goTab(${JSON.stringify(page)}, ${JSON.stringify(tabs)}, ${index});`];
      }
      // SCREEN(page, second): the page in one window on the second monitor; newwindow: a new window.
      if (mode === 'second' || mode === 'newwindow') {
        return [`openWindow(${JSON.stringify(page)}, ${JSON.stringify(mode)});`];
      }
      // SCREEN(page, MultiPage, n), as Une does it: tab n shows wherever the page already shows
      // (this window and the screens paired with this till); the till itself never moves.
      const multi = args[1] && args[1].k !== 'num' && args[2] && !isMode(mode) ? literal(args[1]) : null;
      if (multi) {
        const tab = emit(args[2]!, ctx);
        return [`showTabHere(${JSON.stringify(page)}, ${tab});`,
          `await showOnScreens(${JSON.stringify(page)}, ${JSON.stringify(multi)}, ${tab});`];
      }
      // Anything else (SCREEN(page), SCREEN(page, 0), a record) opens the page here, at its first tab.
      return [`openPage(${JSON.stringify(page)});`];
    }
    case 'CLOSESCREEN': return ['closePopup();'];
    case 'INFOSCREEN': case 'ERRORSCREEN': case 'MSGBOX': case 'MESSAGEBOX':
      return args.length ? [`toast(${emit(args[0]!, ctx)});`] : ['closePopup();'];
    case 'PAIRDISPLAY': return [`pairDisplayScreen(${JSON.stringify(pageName(args[0], ctx))});`];
    case 'PAIRGUEST': return [`pairGuestScreen(${text(args[0], ctx, emit)}, ${args[1] ? emit(args[1], ctx) : '""'});`];
    case 'SIGNIN': {
      // SIGNIN(user, pin, [page]): the Une staff sign-in; a page after it opens when it works.
      const lines = [`await signIn(${args[0] ? emit(args[0], ctx) : '""'}, ${args[1] ? emit(args[1], ctx) : '""'});`];
      if (args[2]) lines.push(`openPage(${JSON.stringify(pageName(args[2], ctx))});`);
      return lines;
    }
    case 'DEVICE': return [`await deviceCommand(${args.map(arg => emit(arg, ctx)).join(', ')});`];
    case 'CALLOUT': {
      const { rest, alias } = withAlias(args, ctx);
      const operation = literal(rest[0]) ?? '';
      const pairs: string[] = [];
      for (let i = 1; i + 1 < rest.length; i += 2) {
        const field = literal(rest[i]);
        if (field) pairs.push(`${JSON.stringify(field)}: ${emit(rest[i + 1]!, ctx)}`);
      }
      return [`${alias}await callout(${JSON.stringify(operation)}, { ${pairs.join(', ')} });`];
    }
    case 'EMAIL': case 'WHATSAPP': case 'SMS': {
      const { rest, alias } = withAlias(args, ctx);
      const fn = name === 'EMAIL' ? 'sendEmail' : name === 'SMS' ? 'sendSms' : 'sendWhatsApp';
      const values = [JSON.stringify(literal(rest[0]) ?? ''), ...rest.slice(1).map(arg => emit(arg, ctx))];
      return [`${alias}await ${fn}(${values.join(', ')});`];
    }
    case 'CREATEPDF': {
      const { rest, alias } = withAlias(args, ctx);
      return [`${alias}await createPdf(${text(rest[0], ctx, emit)}, ${rest[1] ? emit(rest[1], ctx) : '""'});`];
    }
    case 'GUESTLINK': {
      const { rest, alias } = withAlias(args, ctx);
      return [`${alias}await guestLink(${text(rest[0], ctx, emit)}, ${rest[1] ? emit(rest[1], ctx) : '""'});`];
    }
    case 'SETTAB': {
      const page = pageName(args[0], ctx);
      return [`goTab(${JSON.stringify(page)}, ${literal(args[1]) ? JSON.stringify(literal(args[1])) : 'undefined'}, ${args[2] ? emit(args[2], ctx) : '0'});`];
    }
    default: return null;
  }
}

export type { GoIssue };
