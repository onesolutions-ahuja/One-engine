// Phase 2 function/formula converter.
// Formula text -> structured converted expression/action tree for the shell
// package (functions.json). Every runtime command converts properly:
// pure/data functions as typed calls, action commands as structured steps
// (mirroring runtime compileActionPlan in ActionFormulas.ts).
// @references stay typed references (data phase resolves them).
// Unknown command / wrong argument count / parse failure = blocked,
// never silently dropped. No defaults are baked in: missing stays missing.
import { readFileSync } from 'node:fs';
import { parseFormula } from './parser.mjs';

const CATALOG = JSON.parse(readFileSync(new URL('../formula-catalog.json', import.meta.url), 'utf8'));
export const FUNCTIONS = CATALOG.functions;   // 73: universal + data
export const ACTIONS = CATALOG.actions;       // 35 action commands (incl. AS)
export const SCREEN_MODES = CATALOG.screenModes;
const REMOVED = { CASHMOVE: 'CASHMOVE was removed: use CREATERECORD' };
const ACTION_NAMES = new Set(Object.keys(ACTIONS).filter((n) => n !== 'AS'));

export class FormulaBlocked extends Error {
  constructor(reason, command) { super(reason); this.command = command ?? null; }
}
const blocked = (reason, command) => { throw new FormulaBlocked(reason, command); };

// ---- typed references -------------------------------------------------------
export function typedReference(raw) {
  const path = String(raw).split('.');
  const root = path[0];
  let scope = 'object';
  if (/^ThisPage$/i.test(root)) scope = 'ThisPage';
  else if (/^ThisTenant$/i.test(root)) scope = 'ThisTenant';
  else if (/^Pages$/i.test(root)) scope = 'Pages';
  else if (/^Reports$/i.test(root)) scope = 'Reports';
  else if (/^event$/i.test(root)) scope = 'event';
  else if (/^state$/i.test(root)) scope = 'state';
  else if (/^session$/i.test(root)) scope = 'session';
  else if (/^navigate$/i.test(root)) scope = 'navigate';
  else if (/^filter$/i.test(root)) scope = 'filter';
  else if (/^recordId$|^value$|^index$|^label$|^record$/i.test(root)) scope = 'event';
  else if (path.length === 1) scope = 'variable';
  if (path.some((p) => /^(?:__proto__|prototype|constructor)$/.test(p))) {
    blocked(`Invalid reference @${raw}`);
  }
  // Validate ThisPage/ThisTenant shape like runtime parsePageReference.
  if (scope === 'ThisTenant') {
    const ok = (path.length >= 3 && /^(User|Company)$/i.test(path[1]))
      || (/^Permission$/i.test(path[1]) && path.length >= 3 && path.length <= 5);
    if (!ok) blocked(`Unknown tenant value @${raw}`);
  }
  if (scope === 'ThisPage' && path.length < 3) blocked(`Incomplete page value @${raw}`);
  if (path.some((seg) => !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(seg))) blocked(`Invalid reference @${raw}`);
  return { kind: 'reference', scope, path, raw: String(raw) };
}

// ---- expression conversion --------------------------------------------------
export function convertExpression(node, stats) {
  switch (node.kind) {
    case 'literal': return { kind: 'literal', value: node.value };
    case 'reference': {
      const ref = typedReference(node.value);
      if (stats) stats.references[ref.scope] = (stats.references[ref.scope] ?? 0) + 1;
      return ref;
    }
    case 'unary': return { kind: 'unary', operator: node.operator, value: convertExpression(node.value, stats) };
    case 'binary':
      return {
        kind: 'binary', operator: node.operator,
        left: convertExpression(node.left, stats), right: convertExpression(node.right, stats),
      };
    case 'call': {
      const name = node.name.toUpperCase();
      if (REMOVED[name]) blocked(REMOVED[name], name);
      // TENANT("key") tenant setting + FLOW(name) nested in a value:
      // runtime accepts both (plainFormulas / normalizeFlowCalls).
      if (name === 'TENANT' || name === 'FLOW') {
        if (node.args.length !== 1) blocked(`${name} requires one argument`, name);
        if (stats) stats.commands[name] = (stats.commands[name] ?? 0) + 1;
        return { kind: 'call', name, category: 'data',
          args: node.args.map((a) => convertExpression(a, stats)) };
      }
      const def = FUNCTIONS[name];
      if (!def) {
        if (ACTION_NAMES.has(name) || name === 'AS') blocked(`${name} is an action command, not a value function`, name);
        blocked(`Unknown formula function: ${name}`, name);
      }
      if (node.args.length < def.min || node.args.length > def.max) {
        blocked(`Invalid argument count for ${name} (expected ${def.min}-${def.max}, got ${node.args.length})`, name);
      }
      if (stats) stats.commands[name] = (stats.commands[name] ?? 0) + 1;
      return {
        kind: 'call', name, category: def.category,
        args: node.args.map((a) => convertExpression(a, stats)),
      };
    }
    default: return blocked(`Unsupported expression kind ${node.kind}`);
  }
}

const isActionCall = (node) => node?.kind === 'call' && ACTION_NAMES.has(node.name.toUpperCase());
export function containsAction(node) {
  if (!node) return false;
  if (node.kind === 'call' && node.name.toUpperCase() === 'FLOW') return false;
  if (node.kind === 'call') return isActionCall(node) || node.args.some(containsAction);
  if (node.kind === 'binary') return containsAction(node.left) || containsAction(node.right);
  if (node.kind === 'unary') return containsAction(node.value);
  return false;
}
// Runtime isActionPlan: action command at root, or IF containing one,
// or an assignment step.
export function isActionFormula(source) {
  if (/^\s*=?\s*@[A-Za-z][A-Za-z0-9_.]*\s*:=/.test(String(source))) return true;
  let ast;
  try { ast = parseFormula(source); } catch { return false; }
  return isActionNode(ast);
}
function isActionNode(node) {
  if (isActionCall(node)) return true;
  if (node.kind === 'call' && node.name === 'IF') return containsAction(node);
  if (node.kind === 'binary' && node.operator === '=') {
    return Boolean(assignedTarget(node, new Set()));
  }
  return false;
}

// ---- action steps (mirror runtime compileActionPlan) ------------------------
const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]{0,79}$/;
const FIELD_PATH = /^[A-Za-z][A-Za-z0-9_]{0,79}(?:\.[A-Za-z][A-Za-z0-9_]{0,79})?$/;
const UI_PROPERTIES = ['Caption', 'Disabled', 'Visible', 'BackgroundColor', 'TextColor',
  'BorderColor', 'IconColor', 'Icon', 'UnderlineColor'];
const RESERVED_ALIASES = ['state', 'event', 'session', 'constructor', 'prototype'];

function nameOf(node, label) {
  const name = node?.kind === 'reference' ? node.value
    : node?.kind === 'literal' ? node.value : null;
  if (typeof name !== 'string' || !IDENTIFIER.test(name)) blocked(`Invalid ${label}`);
  return name;
}
function assignedTarget(node, aliases) {
  if (node.kind !== 'binary' || node.operator !== '=' || node.left?.kind !== 'reference') return null;
  const path = node.left.value.replace(/^@/, '');
  const nav = /^(navigate|filter)\.([A-Za-z][A-Za-z0-9_]{0,63})$/i.exec(path);
  if (nav) return { name: nav[1].toUpperCase(), object: nav[2] };
  const page = /^ThisPage\.([A-Za-z_][A-Za-z0-9_]{0,79})\.([A-Za-z][A-Za-z0-9_]*)$/i.exec(path);
  if (page && !/^Session$/i.test(page[1])) {
    const prop = UI_PROPERTIES.find((p) => p.toLowerCase() === page[2].toLowerCase());
    if (prop) return { name: 'PROPERTY', object: `${page[1]}.${prop}` };
    if (/^(value|text)$/i.test(page[2])) return { name: 'VALUE', object: page[1] };
    return { name: 'PROPERTY', object: `${page[1]}.${page[2]}` };
  }
  const pages = /^Pages\.([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*)$/i.exec(path);
  if (pages) return { name: 'PAGEVALUE', object: `${pages[1]}.${pages[2]}.${pages[3]}` };
  const bare = /^([A-Za-z][A-Za-z0-9_]{0,79})\.(value|text)$/i.exec(path);
  if (bare && !aliases.has(bare[1]) && !/^(event|record|ThisPage|ThisTenant)$/i.test(bare[1])) {
    return { name: 'VALUE', object: bare[1] };
  }
  return null;
}

// A name typed in the formula, or one that comes from a value (a setting, a variable,
// a nested formula): the same rule as the runtime (expression-engine/nameArgument.ts).
export function isNameValue(node, aliases) {
  if (!node) return false;
  if (node.kind === 'call' || node.kind === 'binary') return true;
  if (node.kind !== 'reference') return false;
  const path = String(node.value).replace(/^@/, '').split('.');
  return aliases.has(path[0]) || /^This(?:Page|Tenant)$/i.test(path[0]) || path.length > 2;
}
const literalText = (value) => ({ kind: 'literal', value });
const joinNames = (parts) => parts.reduce((left, right) => ({ kind: 'binary', operator: '&',
  left: { kind: 'binary', operator: '&', left, right: literalText('.') }, right }));

function screenStep(args, stats, aliases) {
  // SCREEN(Page, [mode|record|MultiPage,tab,seconds] any order, blanks skipped)
  const byValue = isNameValue(args[0], aliases);
  const page = byValue ? '' : nameOf(args[0], 'SCREEN page API name');
  const nameValue = byValue ? { nameValue: convertExpression(args[0], stats) } : {};
  const rest = args.slice(1);
  if (rest.length > 5) blocked('SCREEN takes the page and up to 5 more: mode, record, MultiPage, tab and seconds', 'SCREEN');
  let mode; let record; let multiPage; let tab; let seconds;
  const whole = (n) => {
    const v = n?.kind === 'literal' ? n.value : null;
    const num = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,4}$/.test(v) ? Number(v) : NaN;
    return Number.isInteger(num) && num >= 0 ? num : null;
  };
  const plainName = (n) => {
    const v = n?.kind === 'reference' ? String(n.value)
      : n?.kind === 'literal' && typeof n.value === 'string' ? n.value : '';
    return /^[A-Za-z][A-Za-z0-9_]*$/.test(v) && !SCREEN_MODES.includes(v.toLowerCase()) ? v : null;
  };
  // Names and numbers that come from values go by position:
  // [mode], [record], MultiPage, tab, [seconds] (runtime screenTarget.ts byPosition).
  const byPosition = () => {
    let word;
    const given = rest.filter((arg) => {
      if (arg.kind === 'literal' && arg.value === null) return false;
      const text = arg.kind === 'reference' || (arg.kind === 'literal' && typeof arg.value === 'string')
        ? String(arg.value).toLowerCase() : '';
      if (!word && SCREEN_MODES.includes(text)) { word = text; return false; }
      return true;
    });
    if (given.length < 2 || given.length > 4) blocked('SCREEN takes the page, then mode, record, MultiPage, tab and seconds', 'SCREEN');
    const [row, section, opened, time] = given.length === 2 ? [undefined, ...given] : given;
    const typed = plainName(section); const number = whole(opened); const shown = whole(time);
    if (shown !== null && (shown < 1 || shown > 60)) blocked('SCREEN seconds are 1-60', 'SCREEN');
    const read = (node) => convertExpression(node, stats);
    return {
      name: 'SCREEN', object: page, ...nameValue,
      screen: {
        page, mode: word ?? 'current', modeGiven: Boolean(word),
        ...(row ? { record: read(row) } : {}),
        ...(typed ? { multiPage: typed } : { multiPageValue: read(section) }),
        ...(number !== null ? { tab: number } : { tabValue: read(opened) }),
        ...(shown !== null ? { seconds: shown } : time ? { secondsValue: read(time) } : {}),
      },
    };
  };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg.kind === 'literal' && arg.value === null) continue;
    const name = plainName(arg);
    const next = whole(rest[i + 1]);
    if (name && next !== null && multiPage === undefined) {
      multiPage = name; tab = next; i++;
      const after = whole(rest[i + 1]);
      if (after !== null) {
        if (after < 1 || after > 60) blocked('SCREEN seconds are 1-60', 'SCREEN');
        seconds = after; i++;
      }
      continue;
    }
    const asMode = (arg.kind === 'reference' || (arg.kind === 'literal' && typeof arg.value === 'string'))
      && SCREEN_MODES.includes(String(arg.value).toLowerCase()) ? String(arg.value).toLowerCase() : null;
    if (asMode) {
      if (mode) blocked('SCREEN has two modes', 'SCREEN');
      mode = asMode; continue;
    }
    if (whole(arg) !== null && !record) blocked('SCREEN needs the MultiPage name before the tab number', 'SCREEN');
    if (record) return byPosition();
    record = convertExpression(arg, stats);
  }
  if (seconds !== undefined && mode && mode !== 'current') blocked('SCREEN seconds only switch a tab where the page shows', 'SCREEN');
  return {
    name: 'SCREEN', object: page, ...nameValue,
    screen: {
      page, mode: mode ?? 'current', modeGiven: Boolean(mode),
      ...(record ? { record } : {}),
      ...(multiPage !== undefined ? { multiPage, tab } : {}),
      ...(seconds !== undefined ? { seconds } : {}),
    },
  };
}

export function convertActionSteps(ast, stats) {
  const aliases = new Set();
  const takeAlias = (node, label) => {
    if (node?.kind !== 'call' || node.name !== 'AS' || node.args.length !== 1) blocked(label, 'AS');
    const alias = nameOf(node.args[0], 'result variable');
    if (RESERVED_ALIASES.includes(alias)) blocked(`Reserved result variable ${alias}`, 'AS');
    aliases.add(alias);
    if (stats) stats.commands.AS = (stats.commands.AS ?? 0) + 1;
    return alias;
  };
  const expr = (n) => convertExpression(n, stats);
  const named = (node, label) => (isNameValue(node, aliases)
    ? { object: '', nameValue: expr(node) } : { object: nameOf(node, label) });
  const fieldsOf = (args, label, allowDuplicate = false) => {
    if (args.length % 2) blocked(`${label} expects field and value pairs`);
    const fields = [];
    const seen = new Set();
    for (let i = 0; i < args.length; i += 2) {
      const field = nameOf(args[i], `${label} field API name`);
      if (seen.has(field) && !allowDuplicate) blocked(`Duplicate field ${field}`);
      seen.add(field);
      fields.push({ field, value: expr(args[i + 1]) });
    }
    return fields;
  };
  const criteriaOf = (args, label) => {
    if (!args.length || args.length % 2) blocked(`${label} requires field and value pairs`);
    const fields = [];
    const seen = new Set();
    for (let i = 0; i < args.length; i += 2) {
      const node = args[i];
      const field = node?.kind === 'reference' || node?.kind === 'literal' ? node.value : null;
      if (typeof field !== 'string' || !FIELD_PATH.test(field)) blocked(`Invalid ${label} field ${String(field)}`);
      if (seen.has(field)) blocked(`Duplicate field ${field}`);
      seen.add(field);
      fields.push({ field, value: expr(args[i + 1]) });
    }
    return fields;
  };

  function add(steps, node, guards, loop) {
    if (node.kind === 'literal' && (node.value === '' || node.value === null)) return;
    if (node.kind === 'call' && node.name === 'IF') {
      if (node.args.length < 2 || node.args.length > 3) blocked('IF requires condition and true action, false action optional', 'IF');
      const condition = expr(node.args[0]);
      if (stats) stats.commands.IF = (stats.commands.IF ?? 0) + 1;
      // One IF step: condition evaluated once (runtime), not guard-flattened
      // per step (earlier steps could change what later guards read).
      const body = []; add(body, node.args[1], [], loop);
      const elseBody = []; if (node.args[2]) add(elseBody, node.args[2], [], loop);
      steps.push({ name: 'IF', object: '', values: [condition], body, elseBody,
        ...(guards?.length ? { guards } : {}) });
      return;
    }
    const target = assignedTarget(node, aliases);
    if (target && node.kind === 'binary') {
      steps.push({ ...target, values: [expr(node.right)], ...(guards?.length ? { guards } : {}) });
      return;
    }
    if (node.kind !== 'call') blocked('Expected an action formula');
    const name = node.name.toUpperCase();
    if (REMOVED[name]) blocked(REMOVED[name], name);
    if (!ACTION_NAMES.has(name)) {
      if (FUNCTIONS[name]) blocked(`${name} is a value function, not an action command`, name);
      blocked(`Unknown action command: ${name}`, name);
    }
    if (stats) stats.commands[name] = (stats.commands[name] ?? 0) + 1;
    const args = [...node.args];
    const step = (s) => steps.push({ ...s, ...(guards?.length ? { guards } : {}) });
    const bodyOf = (arg, inLoop = loop) => {
      const body = [];
      if (arg) add(body, arg, [], inLoop);
      return body;
    };

    switch (name) {
      case 'ACTIONS': {
        // ACTIONS() empty: runtime plain converter accepts; no-op step list.
        args.forEach((a) => add(steps, a, guards, loop));
        return;
      }
      case 'SCREEN': step(screenStep(args, stats, aliases)); return;
      case 'FLOW': {
        if (args.length !== 1) blocked('FLOW requires one Flow API name', name);
        step({ name, ...named(args[0], 'Flow API name') });
        return;
      }
      case 'CLOSESCREEN': case 'LOCKSCREEN': {
        const second = name === 'CLOSESCREEN' && args.length === 1
          && nameOf(args[0], 'CLOSESCREEN target').toLowerCase() === 'second';
        if (args.length && !second) blocked(`${name} takes no arguments (CLOSESCREEN also accepts "second")`, name);
        step({ name, object: second ? 'second' : '' });
        return;
      }
      case 'INFOSCREEN': case 'CONFIRMSCREEN': {
        const confirm = name === 'CONFIRMSCREEN';
        if (args.length < 1 || args.length > (confirm ? 5 : 4)) blocked(`${name} argument count`, name);
        const look = args.slice(confirm ? 3 : 2);
        const literal = (a) => (a?.kind === 'literal' ? String(a.value ?? '').trim().toLowerCase() : null);
        const style = literal(look[0]); const size = literal(look[1]);
        // Style/size literals pass through exactly as saved (runtime
        // generateCode/plain accept any); shell decides rendering.
        step({
          name, object: '', message: expr(args[0]),
          ...(look[0] ? { style: expr(look[0]) } : {}),
          ...(look[1] ? { size: expr(look[1]) } : {}),
          body: bodyOf(args[1]),
          ...(confirm ? { elseBody: bodyOf(args[2]) } : {}),
        });
        return;
      }
      case 'PAGEVALUE': case 'RUNONPAGE': {
        const value = name === 'PAGEVALUE';
        if (args.length !== (value ? 4 : 2)) blocked(`${name} argument count`, name);
        const parts = args.slice(0, value ? 3 : 2);
        const label = (i) => `${name} ${['page', value ? 'component' : 'Sub', 'property'][i]}`;
        const target = parts.some((a, i) => i < 2 && isNameValue(a, aliases))
          ? { object: '', nameValue: expr(joinNames(parts.map((a, i) => (i < 2 && isNameValue(a, aliases) ? a : literalText(nameOf(a, label(i))))))) }
          : { object: parts.map((a, i) => nameOf(a, label(i))).join('.') };
        step({ name, ...target, values: value ? [expr(args[3])] : [] });
        return;
      }
      case 'PAIRDISPLAY': {
        if (args.length !== 1) blocked('PAIRDISPLAY needs the page the screen shows', name);
        step({ name, ...named(args[0], 'PAIRDISPLAY page') });
        return;
      }
      case 'PAIRGUEST': {
        if (args.length !== 2) blocked('PAIRGUEST needs the app and the record', name);
        step({ name, ...named(args[0], 'PAIRGUEST app'), values: [expr(args[1])] });
        return;
      }
      case 'SIGNIN': {
        if (args.length !== 2 && args.length !== 3) blocked('SIGNIN needs the person and their PIN or password', name);
        step({
          name, ...(args.length === 3 ? named(args[2], 'SIGNIN page') : { object: '' }),
          values: [expr(args[0]), expr(args[1])],
        });
        return;
      }
      case 'WAIT': {
        if (loop) blocked('WAIT cannot run inside FOREACH', name);
        if (args.length !== 2) blocked('WAIT requires minutes and seconds', name);
        step({ name, object: '', values: args.map(expr) });
        return;
      }
      case 'STATE': {
        // Runtime action plan accepts STATE(key, value); convert as step.
        if (args.length !== 2) blocked('STATE requires a key and a value', name);
        step({ name, object: nameOf(args[0], 'STATE key'), values: [expr(args[1])] });
        return;
      }
      case 'LET': {
        if (args.length !== 2) blocked('LET requires a name and a value', name);
        const varName = nameOf(args[0], 'LET name');
        if (RESERVED_ALIASES.includes(varName)) blocked(`Reserved variable ${varName}`, name);
        aliases.add(varName);
        step({ name, object: varName, values: [expr(args[1])] });
        return;
      }
      case 'LOCATION': {
        if (args.length !== 1) blocked('LOCATION requires AS(variable)', name);
        step({ name, object: '', alias: takeAlias(args[0], 'LOCATION requires AS(variable)') });
        return;
      }
      case 'GUESTLINK': {
        const alias = takeAlias(args.at(-1), 'GUESTLINK requires AS(variable) for the link');
        args.pop();
        if (args.length !== 2) blocked('GUESTLINK requires the app and the record Id', name);
        step({ name, ...named(args[0], 'GUESTLINK app'), values: [expr(args[1])], alias });
        return;
      }
      case 'FOREACH': {
        const bodyArg = args.pop();
        if (!bodyArg) blocked('FOREACH requires an action', name);
        const alias = takeAlias(args.pop(), 'FOREACH requires AS(item) before the action');
        const body = bodyOf(bodyArg, true);
        if (args[0]?.kind === 'call') {
          if (args.length !== 1) blocked('FOREACH over a collection takes the collection, AS(item) and an action', name);
          step({ name, object: '', source: expr(args[0]), alias, body });
        } else {
          const object = nameOf(args.shift(), 'FOREACH object API name');
          step({ name, object, fields: args.length ? criteriaOf(args, 'FOREACH') : [], alias, body });
        }
        return;
      }
      case 'WHILE': {
        if (args.length !== 2) blocked('WHILE requires a condition and an action', name);
        const body = bodyOf(args[1], true);
        step({ name, object: '', values: [expr(args[0])], body });
        return;
      }
      case 'LOOP': {
        if (args.length !== 3) blocked('LOOP requires Times, AS(item) and an action', name);
        const alias = takeAlias(args[1], 'LOOP requires AS(item) after Times');
        const body = bodyOf(args[2], true);
        step({ name, object: '', source: expr(args[0]), alias, body });
        return;
      }
      case 'REPEAT': {
        if (loop) blocked('REPEAT cannot be nested inside FOREACH, LOOP or REPEAT', name);
        if (args.length < 2 || args.length > 4) blocked('REPEAT requires Action and Until condition, Every seconds and Max times optional', name);
        const body = bodyOf(args[0], true);
        step({ name, object: '', values: args.slice(1).map(expr), body });
        return;
      }
      case 'EXITLOOP': case 'EXITSUB': {
        if (args.length) blocked(`${name} takes no inputs`, name);
        if (name === 'EXITLOOP' && !loop) blocked('Exit For / Exit Do must be inside a loop', name);
        step({ name, object: '' });
        return;
      }
      case 'DEVICE': {
        if (args.length < 2 || args.length > 3) blocked('DEVICE requires a device, a command and optional text', name);
        step({ name, object: '', values: args.map(expr) });
        return;
      }
      case 'CALLOUT': {
        const target = args.shift();
        const byValue = isNameValue(target, aliases);
        const operation = !byValue && (target?.kind === 'literal' || target?.kind === 'reference') ? String(target.value) : '';
        if (!byValue && !/^[A-Za-z][A-Za-z0-9_]{0,79}\.[A-Za-z][A-Za-z0-9_]{0,79}$/.test(operation)) {
          blocked("CALLOUT needs 'Connector.Operation'", name);
        }
        let alias;
        if (args.at(-1)?.kind === 'call' && args.at(-1).name === 'AS') alias = takeAlias(args.pop(), 'AS requires one variable');
        step({ name, object: operation, ...(byValue ? { nameValue: expr(target) } : {}), fields: fieldsOf(args, 'CALLOUT', true), ...(alias ? { alias } : {}) });
        return;
      }
      case 'EMAIL': case 'WHATSAPP': case 'SMS': {
        const bounds = { EMAIL: [3, 23], WHATSAPP: [2, 22], SMS: [2, 2] }[name];
        let alias;
        if (name !== 'SMS' && args.at(-1)?.kind === 'call' && args.at(-1).name === 'AS')
          alias = takeAlias(args.pop(), 'AS requires one variable');
        // First arg is the named credential (object), rest are values.
        if (args.length - 1 < bounds[0] || args.length - 1 > bounds[1]) blocked(`Invalid ${name} arguments`, name);
        const credential = named(args.shift(), `${name} named credential`);
        step({ name, ...credential, values: args.map(expr), ...(alias ? { alias } : {}) });
        return;
      }
      case 'GETRECORD': {
        const object = nameOf(args.shift(), 'object API name');
        const alias = takeAlias(args.at(-1), 'GETRECORD requires AS(variable) for the found record');
        args.pop();
        step({ name, object, fields: criteriaOf(args, 'GETRECORD'), alias });
        return;
      }
      case 'CREATERECORD': case 'UPDATERECORD': case 'DELETERECORD':
      case 'PRINT': case 'CREATEPDF': {
        const target = ['PRINT', 'CREATEPDF'].includes(name)
          ? named(args.shift(), 'Print Template') : { object: nameOf(args.shift(), 'object API name') };
        const id = name === 'CREATERECORD' ? undefined : args.shift();
        if (name !== 'CREATERECORD' && !id) blocked('Record ID is required', name);
        let alias;
        if (args.at(-1)?.kind === 'call' && args.at(-1).name === 'AS') alias = takeAlias(args.pop(), 'AS requires one variable');
        // PRINT(template, record, printer): the Named Device chosen in the app settings.
        const printer = name === 'PRINT' && args.length ? args.shift() : undefined;
        if (['PRINT', 'CREATEPDF', 'DELETERECORD'].includes(name) && args.length) {
          blocked(`Unexpected extra arguments for ${name}`, name);
        }
        if (name === 'PRINT' && alias) blocked('PRINT does not capture a result; use CREATEPDF', name);
        if (!['PRINT', 'CREATEPDF', 'DELETERECORD'].includes(name)
          && (args.length % 2 || (!args.length && name === 'UPDATERECORD'))) {
          blocked('Expected field and value pairs', name);
        }
        step({
          name, ...target,
          ...(id ? { id: expr(id) } : {}),
          ...(printer ? { values: [expr(printer)] } : {}),
          fields: fieldsOf(args, name),
          ...(alias ? { alias } : {}),
        });
        return;
      }
      default:
        blocked(`Action command not converted: ${name}`, name);
    }
  }
  const steps = [];
  add(steps, ast, [], false);
  return steps;
}

// Convert one formula string. context: 'value' | 'action' | 'filter'.
// Returns {kind:'expression', expression} or {kind:'action', steps}.
export function convertFormula(source, { context = 'value', stats } = {}) {
  const text = String(source);
  if (text.trim() === '' || text.trim() === '=') {
    return { kind: 'expression', expression: { kind: 'literal', value: null }, blank: true };
  }
  // Runtime assignment form: @ThisPage.X.Prop := value, @navigate.page := …,
  // @filter.key := … (pageCompilerSupport.parseActionFormulaAssignment).
  const assign = /^\s*=?\s*(@[A-Za-z][A-Za-z0-9_.]*)\s*:=\s*([\s\S]+)$/.exec(text);
  if (assign) {
    let rhs;
    try { rhs = parseFormula(assign[2]); } catch (e) { blocked(e.message); }
    const node = { kind: 'binary', operator: '=', left: { kind: 'reference', value: assign[1].slice(1) }, right: rhs };
    if (!assignedTarget(node, new Set())) blocked(`Invalid assignment target ${assign[1]}`);
    return { kind: 'action', steps: convertActionSteps(node, stats) };
  }
  let ast;
  try { ast = parseFormula(text); } catch (e) { blocked(e.message); }
  // In a setting `@ThisPage.A = @ThisPage.B` compares; only an action sets.
  const compares = ast.kind === 'binary' && ast.operator === '=';
  const action = context === 'action' || (context === 'value' && !compares && isActionNode(ast));
  if (action) return { kind: 'action', steps: convertActionSteps(ast, stats) };
  if (containsAction(ast)) blocked('Action command inside a value formula');
  return { kind: 'expression', expression: convertExpression(ast, stats) };
}

export function newStats() { return { commands: {}, references: {} }; }
