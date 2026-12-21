// VB-style action code -> converted action steps.
// Mirrors runtime VbCode.ts mapping:
//   If/ElseIf/Else/End If -> guarded steps; For Each -> FOREACH;
//   For i = 1 To n -> LOOP; Dim x = GETRECORD/CREATERECORD/UPDATERECORD
//   -> AS(x); Dim x = value / x = value -> LET; Do While/Until, While/Wend
//   -> WHILE; FORMULA(...) -> that formula; MsgBox -> INFOSCREEN,
//   If MsgBox(...,vbYesNo)=vbYes -> CONFIRMSCREEN; Exit For/Do/Sub;
//   UCase/LCase/CStr/Val/Replace/IsEmpty/Now -> UPPER/LOWER/TEXT/VALUE/
//   SUBSTITUTE/ISBLANK/NOW(); Sub calls inlined; comments ignored.
// Unknown VB construct = blocked with line number, never dropped.
import { parseFormula } from './parser.mjs';
import { convertActionSteps, convertExpression, convertFormula, FormulaBlocked } from './convert.mjs';

const blocked = (msg, line) => { throw new FormulaBlocked(line ? `VB line ${line}: ${msg}` : msg); };

// Strip ' comment outside strings (VB rule from runtime).
export function stripVbComment(text) {
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) {
        if (text[i + 1] === quote) { i++; continue; }
        quote = '';
      }
      continue;
    }
    if (ch === '"') { quote = ch; continue; }
    if (ch === "'") {
      // A '...' pair closing on the line is text; unclosed starts comment.
      const close = text.indexOf("'", i + 1);
      if (close === -1) return text.slice(0, i);
      i = close;
    }
  }
  return text;
}

// VB expression aliases -> runtime formula names, outside strings.
export function vbExpression(text) {
  const parts = String(text).split(/("(?:[^"\\]|\\.|"")*"|'(?:[^'\\]|\\.|'')*')/g);
  return parts.map((part, i) => {
    if (i % 2 === 1) return part;
    return part
      .replace(/\bUCase\s*\(/gi, 'UPPER(')
      .replace(/\bLCase\s*\(/gi, 'LOWER(')
      .replace(/\bCStr\s*\(/gi, 'TEXT(')
      .replace(/\bVal\s*\(/gi, 'VALUE(')
      .replace(/\bReplace\s*\(/gi, 'SUBSTITUTE(')
      .replace(/\bIsEmpty\s*\(/gi, 'ISBLANK(')
      .replace(/\b(?:CInt|CLng)\s*\(/gi, 'INT(')
      .replace(/\b(?:CDbl|CSng|CCur)\s*\(/gi, 'VALUE(')
      .replace(/\bIsNumeric\s*\(/gi, 'ISNUMBER(')
      .replace(/\b(?:LTrim|RTrim)\s*\(/gi, 'TRIM(')
      .replace(/\bvbNullString\b/gi, '""')
      .replace(/(?<!\.)\bNow\b(?!\s*\()/gi, 'NOW()')
      .replace(/(?<!\.)\bvbYesNo\b/gi, '"vbYesNo"')
      .replace(/(?<!\.)\bvbYes\b/gi, '"vbYes"')
      .replace(/(?<!\.)\bvbNo\b/gi, '"vbNo"')
      .replace(/(?<!\.)\bvbOKOnly\b/gi, '"vbOKOnly"')
      .replace(/(?<!\.)\bvbCritical\b/gi, '"vbCritical"')
      .replace(/(?<!\.)\bvbExclamation\b/gi, '"vbExclamation"');
  }).join('');
}

function logicalLines(code) {
  const out = [];
  let pending = null;
  String(code).split(/\r?\n/).forEach((raw, i) => {
    // Same as runtime VbCode.ts: a line starting with ' is a whole-line comment,
    // even when a later apostrophe (StockCommon's) would close a '...' pair.
    let text = raw.trim().startsWith("'") ? '' : stripVbComment(raw).trim();
    if (/^Rem\b/i.test(text) || /^Option\s+Explicit$/i.test(text)) text = '';
    text = text.replace(/^Else\s+If\b/i, 'ElseIf').replace(/^EndIf$/i, 'End If');
    if (pending) { text = pending.text + ' ' + text; }
    const openParens = (text.replace(/"[^"]*"/g, '').match(/\(/g) ?? []).length
      - (text.replace(/"[^"]*"/g, '').match(/\)/g) ?? []).length;
    if (/\s_$/.test(text) || text === '_' || openParens > 0) {
      pending = { line: pending?.line ?? i + 1, text: text.replace(/\s*_$/, '') };
      return;
    }
    pending = null;
    if (text) {
      // Single-line If: If cond Then stmt [Else stmt]
      const single = /^If\s+(.+?)\s+Then\s+(\S.*)$/i.exec(text);
      if (single && !/^(?:If|For|Do|While)\b/i.test(single[2])) {
        const elseAt = findTopLevelElse(single[2]);
        out.push({ line: i + 1, text: `If ${single[1]} Then` });
        out.push({ line: i + 1, text: elseAt >= 0 ? single[2].slice(0, elseAt).trim() : single[2] });
        if (elseAt >= 0) {
          out.push({ line: i + 1, text: 'Else' });
          out.push({ line: i + 1, text: single[2].slice(elseAt + 4).trim() });
        }
        out.push({ line: i + 1, text: 'End If' });
      } else out.push({ line: i + 1, text });
    }
  });
  if (pending?.text) out.push(pending);
  return out;
}

function findTopLevelElse(text) {
  let depth = 0; let quote = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) { if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (depth === 0 && /^\sElse\s/i.test(text.slice(i))) return i + 1;
  }
  return -1;
}

// Split top-level comma arguments.
export function splitArgs(text) {
  const args = [];
  let depth = 0; let quote = ''; let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) { if (text[i + 1] === quote) i++; else quote = ''; }
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) { args.push(text.slice(start, i).trim()); start = i + 1; }
  }
  args.push(text.slice(start).trim());
  return args.filter((a) => a !== '');
}

// Parse Sub/Function blocks from general code.
export function parseSubs(code) {
  const lines = logicalLines(code);
  const subs = new Map();
  let current = null;
  for (const { line, text } of lines) {
    const head = /^(?:(Private|Public)\s+)?(Sub|Function)\s+([A-Za-z][A-Za-z0-9_]*)\s*(?:\((.*)\))?(?:\s+As\s+\w+)?$/i.exec(text);
    if (head && !current) {
      const params = head[4] ? splitArgs(head[4]).map((p) => {
        const m = /^(?:Optional\s+)?(?:ByVal\s+|ByRef\s+)?([A-Za-z][A-Za-z0-9_]*)(?:\s+As\s+\w+)?(?:\s*=\s*(.+))?$/i.exec(p.trim());
        if (!m) blocked(`Invalid Sub parameter ${p}`, line);
        return { name: m[1], optional: /^Optional/i.test(p.trim()), fallback: m[2] };
      }) : [];
      current = {
        name: head[3], kind: head[2].toLowerCase(), params,
        visibility: (head[1] ?? 'Public').toLowerCase(), line, body: [],
      };
      continue;
    }
    if (/^End\s+(Sub|Function)$/i.test(text)) {
      if (!current) blocked('End Sub without Sub', line);
      // Runtime auto-numbers duplicate Subs instead of blocking.
      let key = current.name.toLowerCase(); let n = 2;
      while (subs.has(key)) { current.name = `${current.name}_${n++}`; key = current.name.toLowerCase(); }
      subs.set(key, current);
      current = null;
      continue;
    }
    if (current) current.body.push({ line, text });
    else if (text) blocked(`Code outside a Sub: ${text.slice(0, 60)}`, line);
  }
  if (current) blocked(`Sub ${current.name} has no End Sub`, current.line);
  return subs;
}

const DIM_CALLS = new Set(['GETRECORD', 'CREATERECORD', 'UPDATERECORD']);

// Convert VB lines to steps. subs: Map lowercase name -> sub (for calls).
export function convertVbLines(lines, stats, subs = new Map(), depth = 0, stack = []) {
  if (depth > 200) blocked('Sub call nesting too deep (cycle?)');
  let pos = 0;
  let hoisted = [];
  const exprOf = (text, line) => {
    // Function-sub calls anywhere in an expression: run first, read the
    // return variable (runtime hoists the same way). Balanced-paren scan
    // so nested args and multiple calls work.
    let exprText = String(text);
    for (const key of subs.keys()) {
      for (;;) {
        const m = new RegExp(`\\b(${key})\\s*\\(`, 'i').exec(exprText);
        if (!m) break;
        let depth = 0; let end = -1;
        for (let i = m.index + m[0].length - 1; i < exprText.length; i++) {
          if (exprText[i] === '(') depth++;
          else if (exprText[i] === ')' && --depth === 0) { end = i; break; }
        }
        if (end < 0) break;
        const argsText = exprText.slice(m.index + m[0].length, end);
        hoisted.push(...callSub(m[1], argsText, line));
        exprText = exprText.slice(0, m.index) + m[1] + exprText.slice(end + 1);
      }
    }
    try { return convertExpression(parseFormula(vbExpression(exprText)), stats); }
    catch (e) { blocked(e.message, line); }
  };
  const drainHoisted = (steps) => { if (hoisted.length) { steps.unshift(...hoisted); hoisted = []; } };
  const actionOf = (text, line) => {
    try {
      const expr = vbExpression(text);
      if (/^\s*@[A-Za-z][A-Za-z0-9_.]*\s*:=/.test(expr))
        return convertFormula(expr, { context: 'action', stats }).steps;
      return convertActionSteps(parseFormula(expr), stats);
    } catch (e) { blocked(e.message, line); }
  };

  function parseBlock(stops) {
    const steps = [];
    while (pos < lines.length) {
      const { line, text } = lines[pos];
      if (stops.some((re) => re.test(text))) break;
      pos++;
      let m;
      const before = steps.length;
      if ((m = /^If\s+(.+?)\s+Then$/i.exec(text))) {
        steps.push(...parseIf(m[1], line));
      } else if ((m = /^For\s+Each\s+([A-Za-z][A-Za-z0-9_]*)\s+In\s+(.+)$/i.exec(text))) {
        const body = parseBlock([/^Next\b/i]);
        expectNext(line);
        // FOREACH(source..., AS(x), body) via formula conversion of a
        // synthetic call is not possible (body is steps), build directly:
        const sourceText = vbExpression(m[2]);
        let sourceAst;
        try { sourceAst = parseFormula(`FOREACH(${sourceText}, AS(${m[1]}), CLOSESCREEN())`); }
        catch (e) { blocked(e.message, line); }
        const [step] = convertActionSteps(sourceAst, stats);
        steps.push({ ...step, body });
      } else if ((m = /^For\s+([A-Za-z][A-Za-z0-9_]*)\s*=\s*(.+?)\s+To\s+(.+)$/i.exec(text))) {
        const body = parseBlock([/^Next\b/i]);
        expectNext(line);
        const start = exprOf(m[2], line);
        const isOne = start.kind === 'literal' && start.value === 1;
        if (!isOne) blocked('For loop must start at 1 (runtime LOOP)', line);
        steps.push({
          name: 'LOOP', object: '', source: exprOf(m[3], line), alias: m[1], body,
        });
        if (stats) stats.commands.LOOP = (stats.commands.LOOP ?? 0) + 1;
      } else if ((m = /^Do\s+(While|Until)\s+(.+)$/i.exec(text))) {
        const body = parseBlock([/^Loop\b/i]);
        expectLoop(line);
        steps.push(whileStep(m[2], /^until$/i.test(m[1]), body, line));
      } else if (/^Do$/i.test(text)) {
        const body = parseBlock([/^Loop\b/i]);
        const end = lines[pos];
        const lm = end && /^Loop\s+(While|Until)\s+(.+)$/i.exec(end.text);
        if (!lm) blocked('Do loop has no While or Until, so it never stops', line);
        pos++;
        // Runs once first: body, then WHILE(cond, body).
        steps.push(...body, whileStep(lm[2], /^until$/i.test(lm[1]), body, line));
      } else if ((m = /^While\s+(.+)$/i.exec(text))) {
        const body = parseBlock([/^Wend$/i]);
        if (!lines[pos] || !/^Wend$/i.test(lines[pos].text)) blocked('While without Wend', line);
        pos++;
        steps.push(whileStep(m[1], false, body, line));
      } else if ((m = /^Dim\s+(.+)$/i.exec(text))) {
        steps.push(...dimSteps(m[1], line));
      } else if ((m = /^Exit\s+(For|Do|Sub|Function)$/i.exec(text))) {
        const name = /^(For|Do)$/i.test(m[1]) ? 'EXITLOOP' : 'EXITSUB';
        steps.push({ name, object: '' });
        if (stats) stats.commands[name] = (stats.commands[name] ?? 0) + 1;
      } else if (/^Select\s+Case\s+(.+)$/i.test(text)) {
        steps.push(...parseSelect(text.match(/^Select\s+Case\s+(.+)$/i)[1], line));
      } else if (/^(GoTo|ReDim|Set)\b/i.test(text)) {
        blocked(`VB construct not supported by runtime: ${text.split(/\s/)[0]}`, line);
      } else {
        steps.push(...statementSteps(text, line));
      }
      if (hoisted.length) { steps.splice(before, 0, ...hoisted); hoisted = []; }
    }
    return steps;
  }
  function expectNext(line) {
    if (!lines[pos] || !/^Next\b/i.test(lines[pos].text)) blocked('For without Next', line);
    pos++;
  }
  function expectLoop(line) {
    if (!lines[pos] || !/^Loop\b/i.test(lines[pos].text)) blocked('Do without Loop', line);
    pos++;
  }
  function whileStep(condText, until, body, line) {
    if (stats) stats.commands.WHILE = (stats.commands.WHILE ?? 0) + 1;
    const cond = exprOf(condText, line);
    return {
      name: 'WHILE', object: '',
      values: [until ? { kind: 'unary', operator: 'NOT', value: cond } : cond],
      body,
    };
  }
  function parseSelect(subject, line) {
    const branches = []; let elseBody = [];
    for (;;) {
      const next = lines[pos];
      if (!next) blocked('Select Case without End Select', line);
      if (/^End\s+Select$/i.test(next.text)) { pos++; break; }
      const cm = /^Case\s+(.+)$/i.exec(next.text);
      if (!cm) blocked(`Expected Case in Select Case: ${next.text.slice(0, 60)}`, next.line);
      pos++;
      const body = parseBlock([/^Case\b/i, /^End\s+Select$/i]);
      if (/^Else$/i.test(cm[1].trim())) elseBody = body;
      else branches.push({ cond: caseCondition(subject, cm[1], line), body });
    }
    // Chain as nested IF steps, subject evaluated per branch condition
    // (runtime generates the same IF chain).
    let steps = elseBody;
    for (let i = branches.length - 1; i >= 0; i--) {
      if (stats) stats.commands.IF = (stats.commands.IF ?? 0) + 1;
      steps = [{ name: 'IF', object: '', values: [exprOf(branches[i].cond, line)], body: branches[i].body, elseBody: steps }];
    }
    return steps;
  }
  function caseCondition(subject, spec, line) {
    return splitArgs(spec).map((part) => {
      const range = /^(.+?)\s+To\s+(.+)$/i.exec(part);
      if (range) return `((${subject}) >= (${range[1]}) AND (${subject}) <= (${range[2]}))`;
      const is = /^Is\s*(>=|<=|<>|>|<|=)\s*(.+)$/i.exec(part);
      if (is) return `((${subject}) ${is[1]} (${is[2]}))`;
      return `((${subject}) = (${part}))`;
    }).join(' OR ');
  }
  function parseIf(condText, line) {
    const branches = [];
    let cond = condText;
    for (;;) {
      const body = parseBlock([/^ElseIf\b/i, /^Else$/i, /^End\s+If$/i]);
      branches.push({ cond, body });
      const next = lines[pos];
      if (!next) blocked('If without End If', line);
      const em = /^ElseIf\s+(.+?)\s+Then$/i.exec(next.text);
      if (em) { pos++; cond = em[1]; continue; }
      if (/^Else$/i.test(next.text)) {
        pos++;
        const elseBody = parseBlock([/^End\s+If$/i]);
        if (!lines[pos]) blocked('If without End If', line);
        pos++;
        return ifSteps(branches, elseBody, line);
      }
      pos++; // End If
      return ifSteps(branches, [], line);
    }
  }
  function ifSteps(branches, elseBody, line) {
    const box = /^MsgBox\s*\((.*)\)\s*=\s*(vbYes|vbNo|vbOK|vbCancel)$/i.exec(branches[0].cond.trim());
    if (box && branches.length === 1) {
      const args = splitArgs(box[1]);
      const style = args[1] && /vbCritical|vbExclamation/i.test(args[1]) ? 'danger' : '';
      if (/^vbOK$/i.test(box[2])) {
        if (stats) stats.commands.INFOSCREEN = (stats.commands.INFOSCREEN ?? 0) + 1;
        return [{ name: 'INFOSCREEN', object: '', message: exprOf(args[0], line),
          ...(style ? { style: { kind: 'literal', value: style } } : {}), body: branches[0].body }];
      }
      if (stats) stats.commands.CONFIRMSCREEN = (stats.commands.CONFIRMSCREEN ?? 0) + 1;
      const yes = /^vbYes$/i.test(box[2]);
      return [{
        name: 'CONFIRMSCREEN', object: '', message: exprOf(args[0], line),
        ...(style ? { style: { kind: 'literal', value: style } } : {}),
        body: yes ? branches[0].body : elseBody,
        elseBody: yes ? elseBody : branches[0].body,
      }];
    }
    let steps = elseBody;
    for (let i = branches.length - 1; i >= 0; i--) {
      if (stats) stats.commands.IF = (stats.commands.IF ?? 0) + 1;
      steps = [{ name: 'IF', object: '', values: [exprOf(branches[i].cond, line)],
        body: branches[i].body, elseBody: steps }];
    }
    return steps;
  }
  function dimSteps(rest, line) {
    const steps = [];
    for (const part of splitArgs(rest)) {
      const m = /^([A-Za-z][A-Za-z0-9_]*)(?:\s+As\s+(\w+))?(?:\s*=\s*(.+))?$/i.exec(part.trim());
      if (!m) blocked(`Invalid Dim: ${part}`, line);
      const [, name, dimType, value] = m;
      if (value === undefined) {
        const numeric = /^(Integer|Long|Double|Single|Currency|Decimal|Byte|Number)$/i.test(dimType ?? '');
        steps.push({ name: 'LET', object: name, values: [{ kind: 'literal', value: numeric ? 0 : '' }] });
        if (stats) stats.commands.LET = (stats.commands.LET ?? 0) + 1;
        continue;
      }
      const call = /^([A-Za-z][A-Za-z0-9_]*)\s*\((.*)\)$/s.exec(value.trim());
      if (call && DIM_CALLS.has(call[1].toUpperCase())) {
        steps.push(...actionOf(`${call[1].toUpperCase()}(${call[2]}, AS(${name}))`, line));
      } else if (call && (subs.has(call[1].toLowerCase()) || subs.has(call[1].split('.').pop().toLowerCase()))
        && !/[+\-*/^&<>]/.test(call[2].replace(/\([^()]*\)/g, ''))) {
        steps.push(...callSub(call[1], call[2], line));
        steps.push({ name: 'LET', object: name, values: [{ kind: 'reference', scope: 'variable', path: [call[1].split('.').pop()], raw: call[1].split('.').pop() }] });
      } else {
        steps.push({ name: 'LET', object: name, values: [exprOf(value, line)] });
        if (stats) stats.commands.LET = (stats.commands.LET ?? 0) + 1;
      }
    }
    return steps;
  }
  function callSub(name, argsText, line) {
    const sub = subs.get(name.toLowerCase()) ?? subs.get(name.split('.').pop().toLowerCase());
    if (!sub) blocked(`Unknown Sub: ${name}`, line);
    const args = argsText ? splitArgs(argsText) : [];
    const steps = [];
    // Rename params per call site so inlining never overwrites caller vars.
    const suffix = `_${depth + 1}_${Math.abs([...name].reduce((a, c) => a + c.charCodeAt(0), 0))}`;
    const rename = new Map(sub.params.map((param) => [param.name, `${param.name}${suffix}`]));
    sub.params.forEach((param, i) => {
      const value = args[i] ?? param.fallback;
      if (value === undefined) blocked(`Sub ${name} needs ${param.name}`, line);
      steps.push({ name: 'LET', object: rename.get(param.name), values: [exprOf(value, line)] });
    });
    const body = sub.body.map(({ line: l, text }) => ({
      line: l,
      text: [...rename].reduce((t, [from, to]) =>
        t.replace(new RegExp(`\\b${from}\\b`, 'g'), to), text),
    }));
    if (stack.includes(name.toLowerCase())) blocked(`Sub call cycle: ${name}`, line);
    steps.push(...convertVbLines(body, stats, subs, depth + 1, [...stack, name.toLowerCase()]));
    return steps;
  }
  function statementSteps(text, line) {
    let m;
    if ((m = /^FORMULA\s*\((.*)\)$/is.exec(text))) return actionOf(m[1], line);
    if ((m = /^MsgBox\s*(?:\((.*)\)|\s+(.+))$/i.exec(text))) {
      const args = splitArgs(m[1] ?? m[2]);
      const style = args[1] && /vbCritical|vbExclamation/i.test(args[1]) ? 'danger' : '';
      if (stats) stats.commands.INFOSCREEN = (stats.commands.INFOSCREEN ?? 0) + 1;
      return [{
        name: 'INFOSCREEN', object: '', message: exprOf(args[0], line),
        ...(style ? { style: { kind: 'literal', value: style } } : {}), body: [],
      }];
    }
    if ((m = /^Call\s+([A-Za-z][A-Za-z0-9_.]*)\s*(?:\((.*)\))?$/i.exec(text))) {
      return callSub(m[1].split('.').pop(), m[2] ?? '', line);
    }
    if ((m = /^([A-Za-z][A-Za-z0-9_]*)\s*\((.*)\)$/s.exec(text)) && subs.has(m[1].toLowerCase())) {
      return callSub(m[1], m[2], line);
    }
    if ((m = /^[A-Za-z][A-Za-z0-9_]*\.([A-Za-z][A-Za-z0-9_]*)\s*\((.*)\)$/s.exec(text))
      && subs.has(m[1].toLowerCase())) {
      return callSub(m[1], m[2], line);
    }
    if ((m = /^[A-Za-z][A-Za-z0-9_]*\.([A-Za-z][A-Za-z0-9_]*)\s+(?!=)(.+)$/.exec(text))
      && subs.has(m[1].toLowerCase())) {
      return callSub(m[1], m[2], line);
    }
    if ((m = /^([A-Za-z][A-Za-z0-9_]*)$/.exec(text)) && subs.has(m[1].toLowerCase())) {
      return callSub(m[1], '', line);
    }
    if ((m = /^([A-Za-z][A-Za-z0-9_]*)\s+(?!=)(.+)$/.exec(text)) && subs.has(m[1].toLowerCase())) {
      return callSub(m[1], m[2], line);
    }
    if (/^@Pages\.[A-Za-z][A-Za-z0-9_]*\.[A-Za-z][A-Za-z0-9_]*\s*=/.test(text)
      || /^@(?:ThisPage|navigate|filter)\.[A-Za-z0-9_.]+\s*=/.test(text)) {
      return actionOf(text.replace(/\s*=\s*/, ' := '), line);
    }
    if ((m = /^(?:Call\s+)?@Pages\.([A-Za-z][A-Za-z0-9_]*)\.([A-Za-z][A-Za-z0-9_]*)(?:\(\))?$/i.exec(text))) {
      return actionOf(`RUNONPAGE(${m[1]}, ${m[2]})`, line);
    }
    // Assignment to a plain variable -> LET (runtime mapping).
    if ((m = /^([A-Za-z][A-Za-z0-9_]*)\s*=\s*(.+)$/.exec(text))
      && !/^(If|For|While)$/i.test(m[1])) {
      if (stats) stats.commands.LET = (stats.commands.LET ?? 0) + 1;
      return [{ name: 'LET', object: m[1], values: [exprOf(m[2], line)] }];
    }
    // Any other line is an action formula step (SCREEN(...), assignment...).
    return actionOf(text, line);
  }

  const steps = parseBlock([]);
  if (pos < lines.length) blocked(`Unexpected VB line: ${lines[pos].text.slice(0, 60)}`, lines[pos].line);
  return steps;
}

// Convert event VB code (no Sub wrapper) to steps.
export function convertVbCode(code, stats, subs = new Map()) {
  // Event code may carry a Sub wrapper; runtime skips Sub/End lines.
  const lines = logicalLines(code).filter(({ text }) =>
    !/^(?:(Private|Public)\s+)?(Sub|Function)\s+[A-Za-z][A-Za-z0-9_]*\s*(?:\(.*\))?(?:\s+As\s+\w+)?$/i.test(text)
    && !/^End\s+(Sub|Function)$/i.test(text));
  return convertVbLines(lines, stats, subs);
}

// Convert general code: {subs: {Name: {kind, visibility, params, steps}}}
export function convertGeneralCode(code, stats, knownSubs) {
  const subs = new Map([...(knownSubs ?? []), ...parseSubs(code)]);
  const out = {};
  for (const sub of parseSubs(code).values()) {
    // A never-called Sub with an unsupported construct must not block
    // publish of an app that runs; mark it, keep converting the rest.
    let steps; let blockedReason;
    try { steps = convertVbLines(sub.body, stats, subs); }
    catch (e) { steps = []; blockedReason = e.message; }
    out[sub.name] = {
      kind: sub.kind, visibility: sub.visibility,
      params: sub.params.map((p) => p.name),
      steps, ...(blockedReason ? { blocked: blockedReason } : {}),
    };
  }
  return out;
}
