import type { GoFile, GoIssue, GoNode, GoPage } from '../types.js';
import { issue } from '../types.js';
import type { GoDataPlan } from './3-resolve-data.js';
import { buildTree } from './2-build-tree.js';
import { convertPage, convertValue, type GoPageCode } from './4-convert-formulas.js';
import { convertCss, cssPath } from './5-convert-css.js';
import { pageComponentName } from './8-router-popups.js';
import { defaultOf } from '../properties.js';

/** The component file copied for each library type the design uses. */
const COMPONENTS: Record<string, string> = {
  smart_container: 'SmartContainer',
  smart_text: 'SmartText',
  smart_label: 'SmartLabel',
  smart_button: 'SmartButton',
  smart_icon: 'SmartIcon',
  smart_image: 'SmartImage',
  smart_card_grid: 'SmartCardGrid',
  smart_table: 'SmartTable',
  smart_search: 'SmartSearch',
  smart_selector: 'SmartSelector',
  smart_toggle: 'SmartToggle',
  smart_tabs: 'SmartTabs',
  smart_multipage: 'SmartMultiPage',
  smart_lookup: 'SmartLookup',
  smart_id_card: 'SmartIdCard',
  smart_ticket_board: 'SmartTicketBoard',
  smart_chart: 'SmartChart',
  smart_cart: 'SmartCart',
  smart_dock: 'SmartDock',
  smart_spacemap: 'SmartSpaceMap',
  smart_qr: 'SmartQr',
};

/** The helper names of src/lib/formula.ts, used to import only what a file calls. */
const FORMULA_HELPERS = [
  'text', 'num', 'value', 'len', 'lower', 'upper', 'proper', 'left', 'right', 'mid', 'trimText',
  'findText', 'lpad', 'rpad', 'charOf', 'substitute', 'joinText', 'contains', 'begins', 'isPickVal',
  'includes', 'cat', 'fld', 'field', 'add', 'sub', 'mul', 'div', 'modOf', 'round', 'roundUp',
  'roundDown', 'absOf', 'truncate', 'floorOf', 'ceilOf', 'randBetween', 'sum', 'minOf', 'maxOf',
  'now', 'today', 'timeNow', 'dateOf', 'dateValue', 'timeValue', 'dayOf', 'monthOf', 'yearOf',
  'hourOf', 'minuteOf', 'secondOf', 'weekdayOf', 'addDays', 'addMonths', 'formatValue', 'isBlank',
  'isNumber', 'blankValue', 'not', 'and', 'or', 'ifError', 'eq', 'ne', 'lt', 'gt', 'lte', 'gte',
  'connected', 'geo', 'dist', 'TODO_FUNCTION', 'runActions'
];
const APP_HELPERS = ['openPage', 'openPopup', 'closePopup', 'goTab', 'showTabHere', 'setPageTab', 'openWindow', 'toast', 'printMessage', 'pairDisplay'];
/** src/lib/server.ts (the Une server) and src/lib/actions.ts (loops, waits). */
const SERVER_HELPERS = ['callout', 'sendEmail', 'sendWhatsApp', 'sendSms', 'createPdf', 'guestLink', 'signIn',
  'deviceCommand', 'printTemplate', 'showOnScreens', 'pairDisplayScreen', 'pairGuestScreen'];
const ACTION_HELPERS = ['loopTimes', 'repeatTimes', 'repeatPause', 'pause', 'runAsync'];

const usedHelpers = (source: string, names: readonly string[]): string[] =>
  names.filter(name => new RegExp('\\b' + name + '\\s*\\(').test(source)).sort();

/** The shop and the signed-in user are plain objects: import the one a formula reads. */
const tenantImport = (source: string): string => {
  const used = ['tenant', 'user'].filter(name => new RegExp('\\b' + name + '\\[').test(source));
  return used.length ? `import { ${used.join(', ')} } from '${''}../data/tenant';` : '';
};

/** One layout of one page, converted: its tree, its code and its stylesheet. */
export type GoLayoutRender = {
  page: GoPage;
  code: GoPageCode;
  tree: GoNode[];
  classes: Map<string, string>;
  css: string;
  cssPath: string;
};

export function preparePage(page: GoPage, issues: GoIssue[]): GoLayoutRender {
  const tree = buildTree(page, issues);
  const code = convertPage(page);
  issues.push(...code.issues);
  const css = convertCss(page, issues);
  return { page, code, tree, classes: css.classes, css: css.css, cssPath: cssPath(page.pageApi, page.layout) };
}

type Context = {
  plan: GoDataPlan;
  issues: GoIssue[];
  used: Set<string>;
  handlers: Set<string>;
  starts: Set<string>;
  pageApi: string;
};

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');
const listOf = (value: unknown): string[] =>
  typeof value === 'string' ? value.split(',').map(item => item.trim()).filter(Boolean)
    : Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

/** COLLECTION("Name", "a", "b") — the list a tabs or selector design holds. */
function collectionValues(value: unknown): string[] {
  const text = textOf(value).trim();
  const match = /^=?COLLECTION\s*\(([\s\S]*)\)$/i.exec(text);
  if (!match) return [];
  return (match[1] ?? '').split(',').map(part => part.trim().replace(/^"|"$/g, '')).filter(Boolean).slice(1);
}

/** A formula that reads the clock: NOW(), TODAY() or TIMENOW(). */
const CLOCK = /\b(now|today|timeNow)\s*\(/;

const stateNameOf = (formula: string): string => {
  const match = /@ThisPage\.([A-Za-z_][A-Za-z0-9_]*)\.Value/.exec(formula);
  return match ? match[1]! : '';
};

/** One attribute line: name={expression}, or name="literal" when the text cannot break the quote. */
const attr = (name: string, value: string | undefined, literal = false): string => {
  if (value === undefined) return '';
  if (literal && !/["\n]/.test(value)) return ` ${name}="${value}"`;
  return ` ${name}={${literal ? JSON.stringify(value) : value}}`;
};

const indentLines = (lines: string[], by: number): string[] =>
  lines.map(line => ' '.repeat(by) + line);

/** A per-record formula: the Object's own record is `r`. */
const recordExpression = (text: string, object: string, ctx: Context, where: string,
  rename?: Record<string, string>): string => convertValue(text, where, ctx.issues, { object, name: 'r' }, rename);

/**
 * The page's AS(name) variables, declared once per function: a name is often read in another
 * branch, or in another action, from the one that created the record.
 */
const aliasDeclarations = (aliases: Iterable<string>, body: string): string[] =>
  [...new Set(aliases)]
    .filter(name => new RegExp('\\b' + name + '\\b').test(body)
      && !new RegExp('(?:const|let|var)\\s+' + name + '\\b').test(body))
    .sort()
    .map(name => `let ${name}: any;`);

function recordsExpression(node: GoNode, ctx: Context): string {
  const object = textOf(node.properties.objectApiName);
  if (object) return `d.records(${JSON.stringify(object)})`;
  const collection = textOf(node.properties.collectionFormula);
  if (collection && !/^=?COLLECTION\s*\(/i.test(collection)) {
    const named = /^=?@?([A-Z][A-Za-z0-9_]*)/.exec(collection.trim());
    if (named) return `d.records(${JSON.stringify(named[1])})`;
  }
  return '[]';
}

function filterExpression(render: GoLayoutRender, node: GoNode, ctx: Context): string | undefined {
  const filter = textOf(node.properties.filterFormula);
  if (!filter) return undefined;
  const object = textOf(node.properties.objectApiName);
  return recordExpression(filter, object, ctx, render.page.key + ' · ' + node.label + ' · filterFormula', render.code.rename);
}

/** The expression for a property: its formula, else the literal string of the design. */
function propertyExpression(render: GoLayoutRender, node: GoNode, property: string): string | undefined {
  const converted = render.code.values.get(node.id)?.get(property);
  if (converted) return converted;
  const raw = node.properties[property];
  if (typeof raw === 'string') return JSON.stringify(raw);
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
  return undefined;
}

function visibleAttribute(render: GoLayoutRender, node: GoNode): string {
  const formula = render.code.values.get(node.id)?.get('visibleFormula');
  if (formula) return attr('visible', formula);
  // A component hidden in the builder, or one whose own Visible property is off.
  return node.visible && node.properties.visible !== false ? '' : attr('visible', 'false');
}

/** A text the design saves as plain text (not a formula), else the builder's own default for it. */
function plainText(node: GoNode, key: string): string | undefined {
  const saved = textOf(node.properties[key]).trim();
  if (saved && !saved.startsWith('=')) return saved;
  const fallback = defaultOf(node.library, key);
  return typeof fallback === 'string' && fallback ? fallback : undefined;
}

const handlerName = (render: GoLayoutRender, node: GoNode, event: string): string | undefined =>
  render.code.handlers.get(node.id)?.get(event);

function callHandler(render: GoLayoutRender, node: GoNode, event: string, args: string, ctx: Context): string {
  const name = handlerName(render, node, event);
  if (!name) return '';
  ctx.handlers.add(name);
  return `actions.${name}(${args})`;
}

/** @ThisTenant.Company.Name → tenant["name"] (the company values the app carries), else ''. */
function tenantValue(source: string): string {
  const match = /^@ThisTenant\.Company\.([A-Za-z][A-Za-z0-9_]*)$/.exec(source.trim());
  return match ? 'tenant[' + JSON.stringify(match[1]!.toLowerCase()) + ']' : '';
}

/** Renders one node and everything under it. */
function renderNode(render: GoLayoutRender, node: GoNode, ctx: Context, depth: number): string[] {
  const library = node.library;
  const component = COMPONENTS[library];
  const className = render.classes.get(node.id);
  const where = render.page.key + ' · ' + node.label;
  const pad = '  '.repeat(depth);
  if (!component) {
    ctx.issues.push(issue('component.unsupported', where,
      'The component type "' + node.type + '" has no plain React version yet: it shows as a grey box.'));
    const box = `${pad}<div${attr('className', ((className ?? '') + ' go-component go-unsupported').trim(), true)}>${'{'}/* TODO: no plain React version of ${library} */${'}'}Not supported: ${library}</div>`;
    return [box];
  }
  ctx.used.add(library);

  const attributes: string[] = [];
  if (className) attributes.push(attr('className', className, true));
  const visible = visibleAttribute(render, node);
  if (visible) attributes.push(visible);
  let children: GoNode[] = [];
  let close = true;
  const record = (text: string) => recordExpression(text, textOf(node.properties.objectApiName), ctx, where, render.code.rename);

  switch (library) {
    case 'smart_container':
      children = node.children;
      break;
    case 'smart_text': {
      const text = render.code.values.get(node.id)?.get('textSource')
        ?? render.code.values.get(node.id)?.get('label')
        ?? JSON.stringify(textOf(node.properties.label));
      attributes.push(attr('text', text));
      // Only a text that reads the clock is drawn again as time passes.
      if (CLOCK.test(text)) attributes.push(attr('clock', 'true'));
      break;
    }
    case 'smart_label': {
      const text = render.code.values.get(node.id)?.get('textSource')
        ?? render.code.values.get(node.id)?.get('label')
        ?? JSON.stringify(textOf(node.properties.label));
      attributes.push(attr('text', text));
      if (CLOCK.test(text)) attributes.push(attr('clock', 'true'));
      break;
    }
    case 'smart_button': {
      attributes.push(attr('label', propertyExpression(render, node, 'label')));
      // The design names the icon of a button in shapeId: "pause", "plus", "printer".
      // A value of shape:circle or shape:rectangle is the shape, not an icon.
      const iconName = textOf(node.properties.shapeId).trim();
      if (iconName && !/^shape:/i.test(iconName)) {
        attributes.push(attr('icon', JSON.stringify(iconName)));
        const side = textOf(node.properties.labelAlignment).toLowerCase();
        attributes.push(attr('iconSide', JSON.stringify(side === 'left' ? 'end' : side === 'right' ? 'start' : 'inline')));
      }
      const disabled = render.code.values.get(node.id)?.get('disabledFormula');
      if (disabled) attributes.push(attr('disabled', disabled));
      const click = callHandler(render, node, 'click', 'p, d', ctx);
      if (click) attributes.push(attr('onClick', `() => ${click}`));
      break;
    }
    case 'smart_icon':
      attributes.push(attr('icon', JSON.stringify(textOf(node.properties.iconId))));
      attributes.push(attr('fill', JSON.stringify(textOf(node.properties.iconFillColor))));
      break;
    case 'smart_image': {
      const source = render.code.values.get(node.id)?.get('imageSource');
      attributes.push(attr('src', source ?? JSON.stringify(textOf(node.properties.imageSource))));
      attributes.push(attr('alt', textOf(node.label), true));
      const fill = textOf(node.properties.imageFill);
      if (fill) attributes.push(attr('fit', JSON.stringify(fill)));
      const imageRadius = Number(node.properties.imageRadius);
      if (node.properties.imageRadius !== undefined && Number.isFinite(imageRadius)) attributes.push(attr('radius', String(imageRadius)));
      // The text beside the image (textSource): a formula value, or the company's own value.
      const caption = render.code.values.get(node.id)?.get('textSource')
        ?? tenantValue(textOf(node.properties.textSource));
      if (caption) {
        attributes.push(attr('text', caption));
        attributes.push(attr('placement', JSON.stringify(textOf(node.properties.imagePlacement) || 'left')));
      }
      break;
    }
    case 'smart_card_grid': {
      attributes.push(attr('records', recordsExpression(node, ctx)));
      const filter = filterExpression(render, node, ctx);
      if (filter) attributes.push(attr('filter', `(r) => ${filter}`));
      const title = textOf(node.properties.textSource);
      if (title) attributes.push(attr('title', `(r) => ${record(title)}`));
      const subtitle = textOf(node.properties.cardValue);
      if (subtitle) attributes.push(attr('subtitle', `(r) => ${record(subtitle)}`));
      const image = textOf(node.properties.imageSource);
      if (image) attributes.push(attr('image', `(r) => ${record(image)}`));
      const state = textOf(node.properties.navigatorName) + '.Selected';
      attributes.push(attr('selectedId', `p.obj(${JSON.stringify(state)})?.Id`));
      const click = callHandler(render, node, 'click', 'p, d', ctx);
      attributes.push(attr('onSelect', `(row) => { p.setObj(${JSON.stringify(state)}, row);${click ? ' ' + click + ';' : ''} }`));
      attributes.push(attr('cardsPerRow', String(Number(node.properties.cardsPerRow) || 4)));
      if (Number(node.properties.cardsPerColumn) > 0)
        attributes.push(attr('cardsPerColumn', String(Number(node.properties.cardsPerColumn))));
      attributes.push(attr('gap', String(Number(node.properties.gap) || 12)));
      const placement = textOf(node.properties.imagePlacement);
      if (placement) attributes.push(attr('imagePlacement', JSON.stringify(placement)));
      // Overlay box: frosted glass and its blur; details shown always or on the selected card.
      if (node.properties.overlayFrosted === true || node.properties.overlayFrosted === 'true')
        attributes.push(attr('overlayFrosted', 'true'));
      if (Number.isFinite(Number(node.properties.overlayBlur)) && textOf(node.properties.overlayBlur) !== '')
        attributes.push(attr('overlayBlur', String(Number(node.properties.overlayBlur))));
      if (textOf(node.properties.detailsReveal) === 'selected')
        attributes.push(attr('detailsReveal', JSON.stringify('selected')));
      const badge = textOf(node.properties.badgeText);
      if (badge && node.properties.badgeVisible !== false)
        attributes.push(attr('badge', `(r) => ${record(badge)}`));
      const description = textOf(node.properties.cardDescription);
      if (description) attributes.push(attr('supporting', `(r) => ${record(description)}`));
      // The small buttons of a card: their label, their look and the action of that label.
      const cardButtons: string[] = [];
      for (const index of [1, 2]) {
        const label = textOf(node.properties['customButton' + index + 'Label']);
        if (!label || node.properties['customButton' + index + 'Visible'] === false) continue;
        const fill = textOf(node.properties['customButton' + index + 'Fill']);
        const ink = textOf(node.properties['customButton' + index + 'TextColor']);
        const radius = Number(node.properties['customButton' + index + 'Radius']) || 0;
        cardButtons.push(`{ name: ${JSON.stringify('customButton' + index)}, label: ${JSON.stringify(label)}`
          + (fill ? `, fill: ${JSON.stringify(fill)}` : '')
          + (ink ? `, ink: ${JSON.stringify(ink)}` : '')
          + (radius ? `, radius: ${Math.round(radius)}` : '') + ' }');
      }
      if (cardButtons.length) {
        attributes.push(attr('actions', `[${cardButtons.join(', ')}]`));
        const calls: string[] = [];
        for (const index of [1, 2]) {
          const name = handlerName(render, node, 'customButton' + index);
          if (!name) continue;
          ctx.handlers.add(name);
          calls.push(`if (name === ${JSON.stringify(textOf(node.properties['customButton' + index + 'Label']))})`
            + ` actions.${name}(p, d, undefined, { recordId: row.Id, record: row });`);
        }
        if (calls.length) attributes.push(attr('onAction', `(name, row) => { ${calls.join(' ')} }`));
      }
      break;
    }
    case 'smart_table': {
      attributes.push(attr('records', recordsExpression(node, ctx)));
      const filter = filterExpression(render, node, ctx);
      if (filter) attributes.push(attr('filter', `(r) => ${filter}`));
      // A table column is a heading and a value: the design saves the heading, the field and
      // the formula that shows the value.
      const savedFields = listOf(node.properties.tableColumns);
      const tableColumns: string[] = [];
      for (let index = 1; index <= 8; index++) {
        const header = textOf(node.properties['column' + index + 'Header']);
        const raw = textOf(node.properties['column' + index + 'Source']);
        const field = /@?[A-Za-z][A-Za-z0-9_]*\.([A-Za-z_][A-Za-z0-9_]*)$/.exec(raw.trim())?.[1]
          ?? savedFields[index - 1] ?? '';
        if (!header && !field) continue;
        const sourceExpr = /^[=@]/.test(raw.trim()) ? record(raw) : '';
        const align = textOf(node.properties['column' + index + 'Align']);
        const colourFormula = render.code.values.get(node.id)?.get('column' + index + 'Color');
        const colour = colourFormula ? '' : textOf(node.properties['column' + index + 'Color']);
        tableColumns.push(`{ field: ${JSON.stringify(field)}, header: ${JSON.stringify(header || field)}`
          + (align ? `, align: ${JSON.stringify(align)}` : '')
          + (colour ? `, color: ${JSON.stringify(colour)}` : '')
          + (sourceExpr ? `, source: (r) => ${sourceExpr}` : '') + ' }');
      }
      if (!tableColumns.length && savedFields.length) {
        for (const field of savedFields) tableColumns.push(`{ field: ${JSON.stringify(field)} }`);
      }
      if (tableColumns.length) attributes.push(attr('columns', `[${tableColumns.join(', ')}]`));
      const tableFill = textOf(node.properties.tableBackgroundColor);
      if (tableFill) attributes.push(attr('tableFill', JSON.stringify(tableFill)));
      const tableBorder = textOf(node.properties.tableBorderColor);
      if (tableBorder) attributes.push(attr('tableBorder', JSON.stringify(tableBorder)));
      // The table box uses the radius of the component itself, as the Page Builder draws
      // it; tableRadius is the inner grid and must not win over the design.
      const tableBoxRadius = Number(node.properties.radius) > 0
        ? Number(node.properties.radius) : Number(node.properties.tableRadius);
      if (tableBoxRadius > 0)
        attributes.push(attr('tableRadius', String(Math.round(tableBoxRadius))));
      if (Number(node.properties.headerBoxHeight) > 0)
        attributes.push(attr('headerHeight', String(Math.round(Number(node.properties.headerBoxHeight)))));
      if (node.properties.footerVisible === false) attributes.push(attr('footerVisible', 'false'));
      const sortText = textOf(node.properties.tableSort).trim();
      if (sortText) {
        const [field, order] = sortText.split(/\s+/);
        if (field) attributes.push(attr('sort', `{ field: ${JSON.stringify(field)}, desc: ${String(/^desc/i.test(order ?? ''))} }`));
      }
      const namedButtons: string[] = [];
      for (const index of [1, 2, 3, 4]) {
        const label = textOf(node.properties['customButton' + index + 'Label']);
        if (label && handlerName(render, node, 'customButton' + index))
          namedButtons.push(`{ name: ${JSON.stringify('customButton' + index)}, label: ${JSON.stringify(label)} }`);
      }
      if (namedButtons.length) attributes.push(attr('buttons', `[${namedButtons.join(', ')}]`));
      const state = textOf(node.properties.navigatorName) + '.Selected';
      attributes.push(attr('selectedId', `p.obj(${JSON.stringify(state)})?.Id`));
      const select = callHandler(render, node, 'rowSelect', 'p, d, undefined, { recordId: row.Id, record: row }', ctx);
      attributes.push(attr('onSelect', `(row) => { p.setObj(${JSON.stringify(state)}, row);${select ? ' ' + select + ';' : ''} }`));
      const buttons = [1, 2, 3, 4].filter(index => handlerName(render, node, 'customButton' + index));
      if (buttons.length) {
        attributes.push(attr('customButtons', `[${buttons.map(index => JSON.stringify('customButton' + index)).join(', ')}]`));
        const calls = buttons.map(index => {
          const name = handlerName(render, node, 'customButton' + index)!;
          ctx.handlers.add(name);
          return `if (name === 'customButton${index}') actions.${name}(p, d, undefined, { recordId: row.Id, record: row });`;
        }).join(' ');
        attributes.push(attr('onCustomButton', `(name, row) => { ${calls} }`));
      }
      attributes.push(attr('rowHeight', String(Number(node.properties.rowHeight) || 44)));
      break;
    }
    case 'smart_search': {
      const bound = textOf(node.properties.boundField) || textOf(node.properties.navigatorName);
      attributes.push(attr('value', `p.get(${JSON.stringify(bound)})`));
      attributes.push(attr('placeholder', textOf(node.properties.placeholder) || 'Search', true));
      // The builder only searches once this many letters are typed (3 unless the design says another).
      const minChars = Math.trunc(Number(node.properties.searchMinChars ?? defaultOf('smart_search', 'searchMinChars')));
      if (minChars > 0) attributes.push(attr('minChars', String(minChars)));
      const change = callHandler(render, node, 'change', 'p, d, next, { value: next }', ctx);
      attributes.push(attr('onChange', `(next) => { p.set(${JSON.stringify(bound)}, next);${change ? ' ' + change + ';' : ''} }`));
      break;
    }
    case 'smart_selector': {
      const options = collectionValues(node.properties.selectorOptionsFormula)
        .concat(listOf(node.properties.selectorOptions));
      attributes.push(attr('options', `[${options.map(option => `{ value: ${JSON.stringify(option)}, label: ${JSON.stringify(option)} }`).join(', ')}]`));
      // The box shows the Placeholder of the design, else its Label, else "Select" (as the builder does).
      const hint = plainText(node, 'placeholder') ?? plainText(node, 'label');
      if (hint) attributes.push(attr('placeholder', hint, true));
      const bound = textOf(node.properties.boundField) || textOf(node.properties.navigatorName);
      attributes.push(attr('value', `p.get(${JSON.stringify(bound)})`));
      const change = callHandler(render, node, 'change', 'p, d, next, { value: next }', ctx);
      attributes.push(attr('onChange', `(next) => { p.set(${JSON.stringify(bound)}, next);${change ? ' ' + change + ';' : ''} }`));
      break;
    }
    case 'smart_toggle': {
      const bound = textOf(node.properties.boundField) || textOf(node.properties.navigatorName);
      attributes.push(attr('checked', `p.get(${JSON.stringify(bound)})`));
      attributes.push(attr('label', textOf(node.properties.label), true));
      const change = callHandler(render, node, 'change', 'p, d, next, { value: next }', ctx);
      attributes.push(attr('onChange', `(next) => { p.set(${JSON.stringify(bound)}, next);${change ? ' ' + change + ';' : ''} }`));
      break;
    }
    case 'smart_tabs': {
      // The tabs are what the design binds them to: the records of an Object (one tab each,
      // named by textSource), a COLLECTION of names, a list, or the count alone.
      const object = textOf(node.properties.objectApiName);
      const textSource = textOf(node.properties.textSource);
      const boundField = /(?:@|^)([A-Z][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)$/.exec(textSource.trim());
      if (object && boundField) {
        const filter = textOf(node.properties.filterFormula);
        const kept = filter
          ? '.filter((r) => ' + recordExpression(filter, object, ctx,
            where + ' · filterFormula', render.code.rename) + ')'
          : '';
        attributes.push(attr('tabs', `d.records(${JSON.stringify(object)})${kept}`
          + `.map((r) => text(fld(r, ${JSON.stringify(boundField[2])}))).filter((name) => name !== '')`));
      } else {
        const tabs = collectionValues(node.properties.collectionFormula).concat(listOf(node.properties.tabs));
        const names = tabs.length ? tabs : Array.from({ length: Number(node.properties.tabCount) || 2 },
          (_, index) => 'Tab ' + (index + 1));
        attributes.push(attr('tabs', `[${names.map(name => JSON.stringify(name)).join(', ')}]`));
      }
      if (Number(node.properties.tabWidth) > 0)
        attributes.push(attr('tabWidth', String(Number(node.properties.tabWidth))));
      if (Number(node.properties.tabHeight) > 0)
        attributes.push(attr('tabHeight', String(Number(node.properties.tabHeight))));
      const first = textOf(node.properties.defaultValue);
      if (first) attributes.push(attr('initial', JSON.stringify(first)));
      const navigator = textOf(node.properties.navigatorName);
      const key = 'Tab:' + (navigator || node.id);
      attributes.push(attr('active', `p.get(${JSON.stringify(key)})`));
      const change = callHandler(render, node, 'change', 'p, d, next, { value: next }', ctx);
      // The chosen tab is also a record of the design's own state (@ThisPage.X.Selected.Text).
      const chosen = navigator
        ? ` p.setObj(${JSON.stringify(navigator + '.Selected')}, { Id: next, Name: next, Text: next });`
        : '';
      attributes.push(attr('onChange', `(next) => { p.set(${JSON.stringify(key)}, next);${chosen}${change ? ' ' + change + ';' : ''} }`));
      break;
    }
    case 'smart_multipage': {
      const pages = [...node.children].sort((a, b) =>
        (Number(a.properties.pageIndex) || 0) - (Number(b.properties.pageIndex) || 0));
      const names = pages.map(child => child.label);
      attributes.push(attr('tabs', `[${names.map(name => JSON.stringify(name)).join(', ')}]`));
      // The design numbers its tabs by pageIndex (BillingPages: 0, 1, 3, 5, 6, 7, 9, 10, 16),
      // and SCREEN(page, Tabs, n) uses that number. The tabs here are packed into positions
      // 0..n-1, so the number must travel with the tabs or Dashboard (5) lands on Cash Count.
      const indexes = pages.map(child => Number(child.properties.pageIndex) || 0);
      attributes.push(attr('tabIndexes', `[${indexes.join(', ')}]`));
      const boundFormula = textOf(node.properties.multiPageActive);
      const boundState = boundFormula ? stateNameOf(boundFormula) : '';
      const active = render.code.values.get(node.id)?.get('multiPageActive')
        ?? `p.get(${JSON.stringify(boundState || 'Tab:*')})`;
      attributes.push(attr('active', active));
      attributes.push(attr('tabBar', node.properties.multiPageTabBar === false ? 'false' : 'true'));
      const key = boundState || 'Tab:*';
      attributes.push(attr('onChange', `(next) => p.set(${JSON.stringify(key)}, next)`));
      children = pages.length ? pages : node.children;
      break;
    }
    case 'smart_lookup': {
      attributes.push(attr('records', recordsExpression(node, ctx)));
      const bound = textOf(node.properties.boundField) || textOf(node.properties.navigatorName);
      attributes.push(attr('value', `p.get(${JSON.stringify(bound)})`));
      attributes.push(attr('labelField', textOf(node.properties.selectorPicklistField) || 'Name', true));
      const lookupHint = plainText(node, 'placeholder');
      if (lookupHint) attributes.push(attr('placeholder', lookupHint, true));
      const change = callHandler(render, node, 'change', 'p, d, next, { value: next?.Id, recordId: next?.Id, record: next }', ctx);
      attributes.push(attr('onChange', `(row) => { p.set(${JSON.stringify(bound)}, row?.Id ?? '');${change ? ' ' + change + ';' : ''} }`));
      break;
    }
    case 'smart_id_card': {
      attributes.push(attr('records', recordsExpression(node, ctx)));
      const fields: string[] = [];
      for (let index = 1; index <= 4; index++) {
        const source = textOf(node.properties['field' + index + 'Source']);
        const label = textOf(node.properties['field' + index + 'Label']);
        const field = /@?([A-Za-z][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)$/.exec(source)?.[2];
        if (field) fields.push(`{ field: ${JSON.stringify(field)}, label: ${JSON.stringify(label || field)} }`);
      }
      if (fields.length) attributes.push(attr('fields', `[${fields.join(', ')}]`));
      const photo = textOf(node.properties.imageSource).trim();
      if (photo) {
        const leaf = /([A-Za-z][A-Za-z0-9_]*)$/.exec(photo)?.[1] ?? '';
        const record = render.code.values.get(node.id)?.get('imageSource');
        if (leaf) attributes.push(attr('image', record ? `(r) => ${record}` : `(r) => fld(r, ${JSON.stringify(leaf)})`));
        if (Number(node.properties.imageHeight) > 0)
          attributes.push(attr('imageHeight', String(Math.round(Number(node.properties.imageHeight)))));
      }
      for (const [key, name] of [['cardsPerRow', 'cardsPerRow'], ['cardsPerColumn', 'cardsPerColumn'],
        ['gap', 'gap'], ['headerBoxHeight', 'headerHeight'], ['idCardLabelSize', 'labelSize']] as const) {
        if (Number(node.properties[key]) > 0)
          attributes.push(attr(name, String(Math.round(Number(node.properties[key])))));
      }
      const labelInk = textOf(node.properties.idCardLabelColor);
      if (labelInk) attributes.push(attr('labelColor', JSON.stringify(labelInk)));
      const badgeFormula = textOf(node.properties.badgeText);
      if (badgeFormula && node.properties.badgeVisible !== false)
        attributes.push(attr('badge', `(r) => ${record(badgeFormula)}`));
      const selection = textOf(node.properties.selectionMode);
      if (selection) attributes.push(attr('selectionMode', JSON.stringify(selection)));
      const click = callHandler(render, node, 'click', 'p, d, undefined, { recordId: row.Id, record: row }', ctx);
      attributes.push(attr('onSelect', `(row) => {${click ? ' ' + click + ';' : ''} }`));
      break;
    }
    case 'smart_ticket_board': {
      attributes.push(attr('records', recordsExpression(node, ctx)));
      const filter = filterExpression(render, node, ctx);
      if (filter) attributes.push(attr('filter', `(r) => ${filter}`));
      // The title, the small lines, the supporting line, the badge and the description of a card.
      const titleSource = textOf(node.properties.textSource).trim();
      const titleLeaf = /([A-Za-z][A-Za-z0-9_]*)$/.exec(titleSource)?.[1];
      if (titleLeaf) attributes.push(attr('titleField', JSON.stringify(titleLeaf), true));
      const timeLeaf = /([A-Za-z][A-Za-z0-9_]*)$/.exec(textOf(node.properties.ticketTime).trim())?.[1];
      if (timeLeaf) attributes.push(attr('timeField', JSON.stringify(timeLeaf)));
      const groupField = textOf(node.properties.ticketGroupField);
      if (groupField) attributes.push(attr('sectionField', JSON.stringify(groupField)));
      const lines: string[] = [];
      for (const index of [2, 3, 4]) {
        const raw = textOf(node.properties['column' + index + 'Source']);
        const header = textOf(node.properties['column' + index + 'Header']);
        if (raw) lines.push(`{ header: ${JSON.stringify(header)}, source: (r) => ${record(raw)} }`);
      }
      if (lines.length) attributes.push(attr('columns', `[${lines.join(', ')}]`));
      const supportingText = textOf(node.properties.rowSupportingSource);
      if (supportingText) attributes.push(attr('supporting', `(r) => ${record(supportingText)}`));
      const badgeText = textOf(node.properties.badgeText);
      if (badgeText && node.properties.badgeVisible !== false)
        attributes.push(attr('badge', `(r) => ${record(badgeText)}`));
      const descriptionText = textOf(node.properties.cardDescription);
      if (descriptionText) attributes.push(attr('description', `(r) => ${record(descriptionText)}`));
      if (Number(node.properties.ticketColumnWidth) > 0)
        attributes.push(attr('columnWidth', String(Math.round(Number(node.properties.ticketColumnWidth)))));
      if (Number(node.properties.ticketMaxHeight) > 0)
        attributes.push(attr('maxHeight', String(Math.round(Number(node.properties.ticketMaxHeight)))));
      if (node.properties.ticketLineVisible === false) attributes.push(attr('lineVisible', 'false'));
      const cardButtons: string[] = [];
      for (const index of [1, 2]) {
        const label = textOf(node.properties['customButton' + index + 'Label']);
        if (label) cardButtons.push(`{ name: ${JSON.stringify('customButton' + index)}, label: ${JSON.stringify(label)} }`);
      }
      if (cardButtons.length) {
        attributes.push(attr('buttons', `[${cardButtons.join(', ')}]`));
        const calls: string[] = [];
        for (const index of [1, 2]) {
          const name = handlerName(render, node, 'customButton' + index);
          if (!name) continue;
          ctx.handlers.add(name);
          calls.push(`if (name === 'customButton${index}') actions.${name}(p, d, undefined, { recordId: row.Id, record: row });`);
        }
        if (calls.length) attributes.push(attr('onButton', `(name, row) => { ${calls.join(' ')} }`));
      }
      const open = callHandler(render, node, 'click', 'p, d, undefined, { recordId: row.Id, record: row }', ctx);
      if (open) attributes.push(attr('onSelect', `(row) => { ${open}; }`));
      break;
    }
    case 'smart_chart': {
      const object = textOf(node.properties.objectApiName);
      const labelField = textOf(node.properties.labelField) || 'Name';
      const valueField = textOf(node.properties.badgeFormula)
        || textOf(node.properties.valueField) || 'Total';
      if (object) {
        attributes.push(attr('series', `d.records(${JSON.stringify(object)}).map(r => ({ label: text(fld(r, ${JSON.stringify(labelField)})), value: num(fld(r, ${JSON.stringify(valueField)})) }))`));
      } else {
        attributes.push(attr('series', '[]'));
        ctx.issues.push(issue('chart.source', where,
          'This chart has no Object in its design, so the plain app draws no bars.'));
      }
      attributes.push(attr('type', JSON.stringify(textOf(node.properties.chartType) || 'bar')));
      attributes.push(attr('prefix', JSON.stringify(textOf(node.properties.chartValuePrefix))));
      attributes.push(attr('decimals', String(Number(node.properties.chartDecimals) || 0)));
      break;
    }
    case 'smart_cart': {
      attributes.push(attr('rows', recordsExpression(node, ctx)));
      const filter = filterExpression(render, node, ctx);
      if (filter) attributes.push(attr('filter', `(r) => ${filter}`));
      // A cart column is a heading and a field of the row: "Product" and @Name.
      // A heading the design leaves empty shows empty: only a heading the design does not
      // save at all gets the component's own name for that column.
      const headings = [0, 1, 2, 3, 4].map(index => {
        const raw = node.properties['cartColumn' + (index + 1) + 'Header'];
        return typeof raw === 'string' ? raw : undefined;
      });
      const aligns = [0, 1, 2, 3, 4].map(index => textOf(node.properties['cartColumn' + (index + 1) + 'Alignment']));
      const firstSource = textOf(node.properties.textSource);
      const sourceOf = (index: number): string => {
        const saved = index === 0 ? firstSource : textOf(node.properties['column' + (index + 1) + 'Source']);
        return /@?([A-Za-z][A-Za-z0-9_]*)$/.exec(saved.trim())?.[1] ?? '';
      };
      attributes.push(attr('columns', `[${headings.map((heading, index) =>
        '{ ' + (heading === undefined ? '' : `header: ${JSON.stringify(heading)}, `)
        + `field: ${JSON.stringify(sourceOf(index))}`
        + (aligns[index] ? `, align: ${JSON.stringify(aligns[index])}` : '') + ' }').join(', ')}]`));
      const widths = [1, 2, 3, 4, 5].map(index => Number(node.properties['cartColumn' + index + 'Width']) || 0);
      attributes.push(attr('widths', `[${widths.join(', ')}]`));
      const shown = listOf(node.properties.columnVisibility);
      if (shown.length) attributes.push(attr('visibleColumns', `[${shown.map(name => JSON.stringify(name)).join(', ')}]`));
      attributes.push(attr('rowHeight', String(Number(node.properties.rowHeight) || 64)));
      if (node.properties.qtyDecreaseVisible === false) attributes.push(attr('showDecrease', 'false'));
      if (node.properties.qtyIncreaseVisible === false) attributes.push(attr('showIncrease', 'false'));
      const title = textOf(node.properties.label);
      if (title) attributes.push(attr('title', JSON.stringify(title)));
      const supporting = render.code.values.get(node.id)?.get('cartSupportingSource')
        ?? (textOf(node.properties.cartSupportingSource) ? JSON.stringify(textOf(node.properties.cartSupportingSource)) : undefined);
      if (supporting) attributes.push(attr('supporting', supporting));
      // A small line under each row, for example "Age restricted 18+": the line reads its own
      // row, so @CartLine.Product.AgeRestricted is that line's product, not the first one.
      const rowSupporting = textOf(node.properties.rowSupportingSource).trim();
      if (rowSupporting) attributes.push(attr('rowSupporting', `(r) => ${record(rowSupporting)}`));
      const totals: string[] = [];
      const pairs: Array<[string, string]> = [
        ['subtotalLabel', 'subtotalValue'], ['discountLabel', 'discountValue'],
        ['taxLabel', 'taxValue'], ['totalLabel', 'totalValue']
      ];
      for (const [labelProp, valueProp] of pairs) {
        const value = render.code.values.get(node.id)?.get(valueProp);
        if (!value) continue;
        totals.push(`{ label: ${JSON.stringify(textOf(node.properties[labelProp]) || labelProp.replace('Label', ''))}, value: ${value} }`);
      }
      // Money: the design gives amounts as plain numbers; the cart shows them as GBP, as the
      // builder does (Intl.NumberFormat en-GB currency).
      if (totals.length) attributes.push(attr('totals', `[${totals.join(', ')}]`));
      // The photo of a line, the small buttons of a row, and the box of the table.
      const lineImage = textOf(node.properties.imageSource).trim();
      if (lineImage) {
        const leaf = /([A-Za-z][A-Za-z0-9_]*)$/.exec(lineImage)?.[1] ?? 'ImageUrl';
        const related = /^@([A-Za-z][A-Za-z0-9_]*)\./.exec(lineImage)?.[1] ?? '';
        attributes.push(attr('image', related && !/^(CartLine|Line|Row|record)$/i.test(related)
          ? `(row) => fld(row?.${related} ?? row, ${JSON.stringify(leaf)})`
          : `(row) => fld(row, ${JSON.stringify(leaf)})`));
        if (Number(node.properties.imageHeight) > 0)
          attributes.push(attr('imageHeight', String(Math.round(Number(node.properties.imageHeight)))));
      }
      const rowButtons: string[] = [];
      for (const index of [1, 2]) {
        const label = textOf(node.properties['customButton' + index + 'Label']);
        if (!label || node.properties['customButton' + index + 'Visible'] === false) continue;
        const fill = textOf(node.properties['customButton' + index + 'Fill']);
        const ink = textOf(node.properties['customButton' + index + 'TextColor']);
        const radius = Number(node.properties['customButton' + index + 'Radius']) || 0;
        const height = Number(node.properties['customButton' + index + 'Height']) || 0;
        rowButtons.push(`{ name: ${JSON.stringify('customButton' + index)}, label: ${JSON.stringify(label)}`
          + (fill ? `, fill: ${JSON.stringify(fill)}` : '')
          + (ink ? `, ink: ${JSON.stringify(ink)}` : '')
          + (radius ? `, radius: ${Math.round(radius)}` : '')
          + (height ? `, height: ${Math.round(height)}` : '') + ' }');
      }
      if (rowButtons.length) {
        attributes.push(attr('buttons', `[${rowButtons.join(', ')}]`));
        const buttonCalls: string[] = [];
        for (const index of [1, 2]) {
          const name = handlerName(render, node, 'customButton' + index);
          if (!name) continue;
          ctx.handlers.add(name);
          buttonCalls.push(`if (name === 'customButton${index}') actions.${name}(p, d, undefined, { recordId: row.Id, record: row });`);
        }
        if (buttonCalls.length) attributes.push(attr('onButton', `(name, row) => { ${buttonCalls.join(' ')} }`));
      }
      const cartFill = textOf(node.properties.tableBackgroundColor);
      if (cartFill) attributes.push(attr('tableFill', JSON.stringify(cartFill)));
      const cartBorder = textOf(node.properties.tableBorderColor);
      if (cartBorder) attributes.push(attr('tableBorder', JSON.stringify(cartBorder)));
      // The cart box uses the radius of the component itself, as the Page Builder draws
      // it; tableRadius is the inner grid and must not win over the design (same as a table).
      const cartBoxRadius = Number(node.properties.radius) > 0
        ? Number(node.properties.radius) : Number(node.properties.tableRadius);
      if (cartBoxRadius > 0)
        attributes.push(attr('tableRadius', String(Math.round(cartBoxRadius))));
      if (Number(node.properties.headerBoxHeight) > 0)
        attributes.push(attr('headerHeight', String(Math.round(Number(node.properties.headerBoxHeight)))));
      const cartState = textOf(node.properties.navigatorName) + '.Selected';
      attributes.push(attr('selectedId', `p.obj(${JSON.stringify(cartState)})?.Id`));
      const click = callHandler(render, node, 'click', 'p, d, undefined, { recordId: row.Id, record: row }', ctx);
      if (click) attributes.push(attr('onRowClick', `(row) => { ${click}; }`));
      break;
    }
    case 'smart_dock': {
      const items: string[] = [];
      const count = Number(node.properties.dockItemCount) || 9;
      for (let index = 1; index <= count; index++) {
        const visible = node.properties['dockItem' + index + 'Visible'];
        if (visible === false) continue;
        const label = textOf(node.properties['dockItem' + index + 'Label']);
        const icon = textOf(node.properties['dockItem' + index + 'Icon']);
        if (!label) continue;
        // A visibility formula the design saves: "=FALSE" hides the item, a condition is
        // written beside it so the app can still show or hide it at run time.
        const shown = render.code.values.get(node.id)?.get('dockItem' + index + 'Visible');
        const constant = typeof visible === 'string' && visible.trim().toUpperCase() === '=FALSE' ? false
          : typeof visible === 'string' && visible.trim().toUpperCase() === '=TRUE' ? true : undefined;
        if (constant === false) continue;
        items.push(`{ item: ${index}, label: ${JSON.stringify(label)}, icon: ${JSON.stringify(icon)}`
          + (shown ? `, visible: Boolean(${shown})` : '') + ' }');
      }
      attributes.push(attr('items', `[${items.join(', ')}]`));
      const dockLabel = textOf(node.properties.label);
      if (dockLabel) attributes.push(attr('label', JSON.stringify(dockLabel)));
      const iconSize = Number(node.properties.dockIconSize);
      if (iconSize > 0) attributes.push(attr('iconSize', String(Math.round(iconSize))));
      const active = render.code.values.get(node.id)?.get('dockActiveItem');
      if (active) attributes.push(attr('active', active));
      // Each item runs its own action (dockItem<n>), by the item's number in the design: hidden
      // items do not shift the others.
      const calls: string[] = [];
      for (let index = 1; index <= count; index++) {
        const call = callHandler(render, node, 'dockItem' + index, 'p, d, undefined, { value: item.label }', ctx);
        if (call) calls.push(`if (item.item === ${index}) ${call};`);
      }
      attributes.push(attr('onSelect', `(index, item) => { p.set("DockIndex", item.item ?? index + 1);${calls.length ? ' ' + calls.join(' ') : ''} }`));
      break;
    }
    case 'smart_spacemap': {
      attributes.push(attr('records', recordsExpression(node, ctx)));
      attributes.push(attr('labelField', textOf(node.properties.labelField) || 'Name', true));
      attributes.push(attr('xField', textOf(node.properties.xField) || 'x', true));
      attributes.push(attr('yField', textOf(node.properties.yField) || 'y', true));
      if (textOf(node.properties.mapBackground)) attributes.push(attr('mapBackground', textOf(node.properties.mapBackground), true));
      for (const [key, name] of [['widthField', 'widthField'], ['heightField', 'heightField'],
        ['rotationField', 'rotationField'], ['subLabelField', 'subLabelField'], ['mapMode', 'mapMode']] as const) {
        if (textOf(node.properties[key])) attributes.push(attr(name, JSON.stringify(textOf(node.properties[key])), true));
      }
      const click = callHandler(render, node, 'click', 'p, d, undefined, { recordId: row.Id, record: row }', ctx);
      if (click) attributes.push(attr('onSelect', `(row) => { ${click}; }`));
      break;
    }
    case 'smart_qr': {
      const value = render.code.values.get(node.id)?.get('textSource')
        ?? render.code.values.get(node.id)?.get('imageSource')
        ?? JSON.stringify(textOf(node.properties.defaultValue));
      attributes.push(attr('value', value));
      break;
    }
    default:
      close = false;
  }

  // What a list says when it has nothing to show: the design's Empty text, else the builder's own words.
  if (['smart_cart', 'smart_table', 'smart_card_grid', 'smart_ticket_board'].includes(library)) {
    const empty = plainText(node, 'emptyText');
    if (empty) attributes.push(attr('emptyText', empty, true));
  }

  const tag = component;
  const attributeText = attributes.filter(Boolean).join('');
  if (!children.length) return [`${pad}<${tag}${attributeText} />`];
  const lines = [`${pad}<${tag}${attributeText}>`];
  for (const child of children) lines.push(...renderNode(render, child, ctx, depth + 1));
  lines.push(`${pad}</${tag}>`);
  void close;
  return lines;
}

/** The actions of every layout of one page, as plain functions in one file. */
function actionsSource(pageApi: string, renders: GoLayoutRender[], ctx: Context): string | null {
  const seen = new Set<string>();
  const bodies: string[] = [];
  const pageAliases = renders.flatMap(render => render.code.aliases);
  for (const render of renders) {
    for (const action of render.code.actions) {
      if (seen.has(action.name)) continue;
      seen.add(action.name);
      const statements = action.statements;
      const declared = aliasDeclarations(pageAliases, statements.join('\n')).map(line => '  ' + line);
      // A step that waits for the server (CALLOUT, EMAIL, PRINT…) makes the action wait: it runs
      // inside runAsync, which shows a failure to the person and stops the steps after it.
      const waits = statements.some(line => /\bawait\b/.test(line));
      const body = waits
        ? ['  return runAsync(async () => {', ...statements.map(line => '    ' + line), '  });']
        : statements.map(line => '  ' + line);
      bodies.push(
        `/** ${action.event} of ${render.page.label} (${render.page.layout}). */\n` +
        `export function ${action.name}(p: PageApi, d: DataApi, eventValue?: any, event: EventContext = {}) {\n` +
        [...declared, ...body].join('\n') +
        '\n}'
      );
    }
  }
  if (!bodies.length) return null;
  const source = bodies.join('\n\n');
  const helpers = usedHelpers(source, FORMULA_HELPERS);
  const appHelpers = usedHelpers(source, APP_HELPERS);
  const serverHelpers = usedHelpers(source, SERVER_HELPERS);
  const actionHelpers = usedHelpers(source, ACTION_HELPERS);
  const imports = [
    "import type { DataApi, EventContext, PageApi } from '"+"../lib/types';",
    tenantImport(source),
    helpers.length ? `import { ${helpers.join(', ')} } from '${''}../lib/formula';` : '',
    appHelpers.length ? `import { ${appHelpers.join(', ')} } from '${''}../lib/app';` : '',
    serverHelpers.length ? `import { ${serverHelpers.join(', ')} } from '${''}../lib/server';` : '',
    actionHelpers.length ? `import { ${actionHelpers.join(', ')} } from '${''}../lib/actions';` : ''
  ].filter(Boolean).join('\n');
  return `/* Every action of the ${pageApi} page, as plain TypeScript functions. */\n${imports}\n\n${source}\n`;
}

/**
 * Step 6: the pages as plain React + TypeScript.
 * One .tsx per page (one view function per layout) and one .ts for its actions.
 */
export function writePage(pageApi: string, renders: GoLayoutRender[], plan: GoDataPlan): {
  files: GoFile[]; issues: GoIssue[]; used: Set<string>;
} {
  const ctx: Context = { plan, issues: [], used: new Set<string>(), handlers: new Set<string>(), starts: new Set<string>(), pageApi };
  const pageModule = pageComponentName(pageApi);

  const layoutFunctions: string[] = [];
  for (const render of renders) {
    const functionName = pageModule.replace(/Page$/, '') + render.page.layout.replace(/[^A-Za-z0-9]/g, '');
    const lines = render.tree.flatMap(node => renderNode(render, node, ctx, 3));
    const starts: string[] = [];
    for (const node of render.page.components) {
      const name = render.code.handlers.get(node.id)?.get('start');
      if (name) { ctx.handlers.add(name); starts.push(name); }
    }
    const effect = starts.length
      ? `\n  useEffect(() => {\n${starts.map(name => '    actions.' + name + '(p, d);').join('\n')}\n  }, []);\n`
      : '';
    layoutFunctions.push(
      `/** ${render.page.label} — ${render.page.layout} layout, ${render.page.canvasWidth}×${render.page.canvasHeight}. */\n` +
      `function ${functionName}() {\n` +
      `  const p = usePageState(${JSON.stringify(pageApi)});\n` +
      '  const d = useData();\n' +
      aliasDeclarations(render.code.aliases, lines.join('\n') + effect).map(line => '  ' + line).join('\n') +
      (render.code.aliases.some(name => lines.join('\n').includes(name)) ? '\n' : '') + effect + '\n' +
      '  return (\n' +
      `    <FitCanvas width={${render.page.canvasWidth}} height={${render.page.canvasHeight}} fill="${render.page.canvasFillColor}">\n` +
      lines.join('\n') + '\n' +
      '    </FitCanvas>\n' +
      '  );\n' +
      '}'
    );
    ctx.starts.add(functionName);
  }

  const actionsFile = actionsSource(pageApi, renders, ctx);

  const actionsName = pageModule + '.actions';
  const body = layoutFunctions.join('\n\n');
  const helpers = usedHelpers(body, FORMULA_HELPERS);
  const imports = [
    "import { useEffect } from 'react';",
    "import type { ComponentType } from 'react';",
    "import { FitCanvas } from '"+"../layouts/FitCanvas';",
    "import { useLayout } from '"+"../layouts/pickLayout';",
    "import { usePageState } from '"+"../lib/usePageState';",
    "import { useData } from '"+"../lib/data';",
    tenantImport(body),
    helpers.length ? `import { ${helpers.join(', ')} } from '${''}../lib/formula';` : '',
    actionsFile ? `import * as actions from '${''}./${actionsName}';` : '',
    ...[...ctx.used].sort().map(library => `import { ${COMPONENTS[library]} } from '${''}../components/${library}';`),
    ...renders.map(render => `import '${''}..${render.cssPath.replace(/^src/, '')}';`)
  ].filter(Boolean).join('\n');

  const custom = renders.find(render => render.page.layout === 'Custom');
  const map = renders.map(render =>
    `  ${JSON.stringify(render.page.layout)}: ${pageModule.replace(/Page$/, '')}${render.page.layout.replace(/[^A-Za-z0-9]/g, '')}`
  ).join(',\n');
  // How many components each layout draws: the picker falls back to a layout with
  // components when the width rule would pick an empty one (blank below 1200px).
  const counts = renders.map(render =>
    `  ${JSON.stringify(render.page.layout)}: ${render.page.components.length}`
  ).join(',\n');
  const source = `${imports}\n\n${body}\n\n/** The layout to draw: one layout is always used; more are picked by screen width. */\n` +
    `const layouts: Record<string, ComponentType> = {\n${map}\n};\n\n` +
    `const layoutCounts: Record<string, number> = {\n${counts}\n};\n\n` +
    `export default function ${pageModule}() {\n` +
    `  const layout = useLayout(Object.keys(layouts), ${custom?.page.customTargetMinWidth ?? 320}, ${custom?.page.customTargetMaxWidth ?? 10000}, layoutCounts);\n` +
    '  const View = layouts[layout] ?? layouts[Object.keys(layouts)[0] as string];\n' +
    '  return View ? <View /> : null;\n' +
    '}\n';

  const files: GoFile[] = [{ path: 'src/pages/' + pageModule + '.tsx', content: source }];
  if (actionsFile) files.push({ path: 'src/pages/' + actionsName + '.ts', content: actionsFile });
  for (const render of renders) files.push({ path: render.cssPath, content: render.css });
  return { files, issues: ctx.issues, used: ctx.used };
}
