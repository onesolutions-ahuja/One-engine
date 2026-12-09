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
      if (mode === 'second') {
        ctx.issues.push(issue('action.second-screen', ctx.where,
          'Showing ' + page + ' on the paired second screen needs the Une screen link: the plain app opens it here.'));
        return [`// TODO: show on the paired customer display\nopenPage(${JSON.stringify(page)});`];
      }
      return [`openPage(${JSON.stringify(page)});`];
    }
    case 'CLOSESCREEN': return ['closePopup();'];
    case 'INFOSCREEN': case 'ERRORSCREEN': case 'MSGBOX': case 'MESSAGEBOX':
      return args.length ? [`toast(${emit(args[0]!, ctx)});`] : ['closePopup();'];
    case 'PAIRDISPLAY':
      ctx.issues.push(issue('action.pair-display', ctx.where,
        'PAIRDISPLAY() needs the Une screen pairing service: the plain app does nothing here.'));
      return ['// TODO: pairing a customer display needs the Une screen service'];
    case 'SETTAB': {
      const page = pageName(args[0], ctx);
      return [`goTab(${JSON.stringify(page)}, ${literal(args[1]) ? JSON.stringify(literal(args[1])) : 'undefined'}, ${args[2] ? emit(args[2], ctx) : '0'});`];
    }
    default: return null;
  }
}

export type { GoIssue };
