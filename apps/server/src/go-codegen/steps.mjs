// Converted action steps -> readable Go statements.
// Handlers call only engine.Services (apps/go-runtime/engine, Agent 2).
// Screen/info/confirm/flow/device/print steps become result effects
// for the client shell after save, exactly as the main runtime does;
// what follows an answer registers as an event of its own on the same
// binding key (click__box1__yes, numbered as in the engine). Location and immediate CREATEPDF pause with NeedsInput. A step this generator cannot
// represent exactly fails with a clear reason.
import { goExpression } from './expressions.mjs';
import { NameRegistry, fail, goString } from './names.mjs';

export const SUPPORTED_STEPS = new Set([
  'ACTIONS', 'IF', 'LET', 'STATE', 'REPEAT', 'VALUE', 'PROPERTY', 'PAGEVALUE',
  'RUNONPAGE', 'NAVIGATE', 'FILTER', 'SCREEN', 'CLOSESCREEN',
  'LOCKSCREEN', 'INFOSCREEN', 'CONFIRMSCREEN', 'GETRECORD',
  'CREATERECORD', 'UPDATERECORD', 'DELETERECORD', 'FOREACH', 'WHILE',
  'LOOP', 'EXITLOOP', 'EXITSUB', 'FLOW', 'EMAIL', 'WHATSAPP', 'SMS',
  'PRINT', 'CREATEPDF', 'DEVICE', 'CALLOUT', 'WAIT', 'LOCATION',
  'PAIRDISPLAY', 'PAIRGUEST', 'SIGNIN', 'GUESTLINK',
]);

const pad = (level) => '\t'.repeat(level);

export class StepWriter {
  constructor(where, options = {}) {
    this.where = where;
    this.options = options;
    this.names = new NameRegistry();
    for (const taken of ['ctx', 'services', 'session', 'inputs', 'values', 'result', 'err']) {
      this.names.claim(taken);
    }
    this.needsCount = 0;
    this.prelude = [];
    this.branches = [];
    this.boxCount = 0;
  }

  expr(node) {
    return goExpression(node, this.where, {
      aggregateFor: this.options.aggregateFor,
      connected: (args) => {
        const name = this.names.claim('connectedNames');
        this.prelude.push(
          `\t${name}, err := services.Credentials.ConnectedNames(ctx, session)`,
          '\tif err != nil {', '\t\treturn result, err', '\t}');
        return `formula.Contains(${name}, ${this.expr(args[0])})`;
      },
      verifyPin: (args) => {
        if (args.length !== 2) fail('VERIFYPIN needs pin and role/permission', this.where);
        const name = this.names.claim('pinVerified');
        const role = args[1].kind === 'literal' ? goString(String(args[1].value))
          : `formula.TextValue(${this.expr(args[1])})`;
        this.prelude.push(
          `\t${name}, err := services.Permissions.VerifyPersonPIN(ctx, session, formula.TextValue(${this.expr(args[0])}), ${role})`,
          '\tif err != nil {', '\t\treturn result, err', '\t}');
        return name;
      },
    });
  }

  // Look of a message box, and the events its answers run as.
  boxFields(step) {
    const look = (value) => (typeof value === 'object'
      ? `formula.TextValue(${this.expr(value)})` : goString(value));
    const name = `${this.options.event ?? 'run'}__box${++this.boxCount}`;
    const fields = [];
    if (step.style) fields.push(`Style: ${look(step.style)}`);
    if (step.size) fields.push(`Size: ${look(step.size)}`);
    for (const [answer, field, steps] of [['yes', 'Yes', step.body], ['no', 'No', step.elseBody]]) {
      if (!steps?.length) continue;
      const event = `${name}__${answer}`;
      this.branches.push({ event, steps });
      fields.push(`${field}: ${goString(event)}`);
    }
    return fields;
  }

  fieldsMap(fields) {
    // Duplicate keys are a Go compile error; last value wins, as saved.
    const byField = new Map();
    for (const entry of fields ?? []) byField.set(entry.field, entry.value);
    if (!byField.size) return 'map[string]engine.Value{}';
    const entries = [...byField.entries()]
      .map(([field, value]) => `${goString(field)}: ${this.expr(value)}`);
    return `map[string]engine.Value{${entries.join(', ')}}`;
  }

  criteria(fields) {
    const parts = (fields ?? []).map((entry) => {
      const path = String(entry.field).split('.');
      const field = path.at(-1);
      const relationship = path.slice(0, -1);
      const relationshipPart = relationship.length
        ? `RelationshipPath: []string{${relationship.map(goString).join(', ')}}, `
        : '';
      return `{Field: ${goString(field)}, ${relationshipPart}Value: ${this.expr(entry.value)}}`;
    });
    return `[]engine.Criterion{${parts.join(', ')}}`;
  }

  effect(level, fields) {
    return [`${pad(level)}result.Effects = append(result.Effects, engine.Effect{${fields.join(', ')}})`];
  }

  callWithError(level, call, alias, valueName) {
    const lines = [];
    if (alias) {
      const name = this.names.claim(valueName);
      lines.push(`${pad(level)}${name}, err := ${call}`);
      lines.push(`${pad(level)}if err != nil {`);
      lines.push(`${pad(level + 1)}return result, err`);
      lines.push(`${pad(level)}}`);
      lines.push(`${pad(level)}values[${goString(alias)}] = ${name}`);
    } else {
      lines.push(`${pad(level)}if _, err := ${call}; err != nil {`);
      lines.push(`${pad(level + 1)}return result, err`);
      lines.push(`${pad(level)}}`);
    }
    return lines;
  }

  errorOnly(level, call) {
    return [
      `${pad(level)}if err := ${call}; err != nil {`,
      `${pad(level + 1)}return result, err`,
      `${pad(level)}}`,
    ];
  }

  writeSteps(steps, level) {
    const lines = [];
    for (const step of steps ?? []) {
      const stepLines = this.writeStep(step, level);
      lines.push(...stepLines);
      // A step that returns unconditionally ends this block; later
      // steps are unreachable (main runtime: box must be at the end).
      if (stepLines.at(-1) === `${pad(level)}return result, nil`) break;
    }
    return lines;
  }

  writeStep(step, level) {
    const start = this.prelude.length;
    const lines = this.writeStepInner(step, level);
    const prelude = this.prelude.splice(start)
      .map((line) => pad(level - 1) + line);
    return [...prelude, ...lines];
  }

  writeStepInner(step, level) {
    const name = String(step?.name ?? '').toUpperCase();
    if (!SUPPORTED_STEPS.has(name)) {
      fail(`unsupported action step ${name || '(unnamed)'}`, this.where);
    }
    const guards = step.guards ?? [];
    if (guards.length) {
      const conditions = guards.map((guard) =>
        `formula.Bool(${this.expr(guard.condition ?? guard)})`);
      return [
        `${pad(level)}if ${conditions.join(' && ')} {`,
        ...this.writeStep({ ...step, guards: [] }, level + 1),
        `${pad(level)}}`,
      ];
    }
    const values = (step.values ?? []).map((value) => this.expr(value));
    const object = String(step.object ?? '');
    // A typed name, or the value it comes from (a setting, a variable, a nested formula).
    const named = step.nameValue
      ? `engine.StepName(${this.expr(step.nameValue)})` : goString(object);
    switch (name) {
      case 'ACTIONS':
        return this.writeSteps(step.body, level);
      case 'IF': {
        const lines = [`${pad(level)}if formula.Bool(${values[0]}) {`];
        lines.push(...this.writeSteps(step.body, level + 1));
        if (step.elseBody?.length) {
          lines.push(`${pad(level)}} else {`);
          lines.push(...this.writeSteps(step.elseBody, level + 1));
        }
        lines.push(`${pad(level)}}`);
        return lines;
      }
      case 'LET':
        return [`${pad(level)}values[${goString(object)}] = ${values[0]}`];
      case 'STATE':
        return [`${pad(level)}result.Values["state"] = formula.SetState(values, ${goString(object)}, ${values[0]})`];
      case 'REPEAT': {
        // Runtime: run body, stop when until is true, wait between
        // tries, max clamped 1..200 (default 10), 55s in all at most.
        const tries = this.names.claim('tries');
        const most = this.names.claim('most');
        const started = this.names.claim('repeatStarted');
        const every = values[1] ?? '2';
        const max = values[2] ?? '10';
        return [
          `${pad(level)}${most} := formula.RepeatLimit(${max})`,
          `${pad(level)}${started} := time.Now()`,
          `${pad(level)}for ${tries} := 0; ${tries} < ${most}; ${tries}++ {`,
          ...this.writeSteps(step.body, level + 1),
          `${pad(level + 1)}if formula.Bool(${values[0]}) {`,
          `${pad(level + 2)}break`,
          `${pad(level + 1)}}`,
          `${pad(level + 1)}if ${tries} < ${most}-1 {`,
          `${pad(level + 2)}wait := time.Duration(formula.Number(${every}) * float64(time.Second))`,
          `${pad(level + 2)}if time.Since(${started})+wait > 55*time.Second {`,
          `${pad(level + 3)}break`,
          `${pad(level + 2)}}`,
          `${pad(level + 2)}select {`,
          `${pad(level + 2)}case <-ctx.Done():`,
          `${pad(level + 3)}return result, ctx.Err()`,
          `${pad(level + 2)}case <-time.After(wait):`,
          `${pad(level + 2)}}`,
          `${pad(level + 1)}}`,
          `${pad(level)}}`,
        ];
      }
      case 'VALUE':
        // The rest of the action reads the new value.
        return this.effect(level, [
          'Kind: engine.EffectSetValue',
          `Component: ${goString(object)}`,
          `Value: engine.SetPageValue(values, ${goString(object)}, ${values[0]})`,
        ]);
      case 'PROPERTY': {
        const [component, ...rest] = object.split('.');
        return this.effect(level, [
          'Kind: engine.EffectSetProperty',
          `Component: ${goString(component)}`,
          `Property: ${goString(rest.join('.'))}`,
          `Value: engine.SetPageProperty(values, ${goString(component)}, ${goString(rest.join('.'))}, ${values[0]})`,
        ]);
      }
      case 'PAGEVALUE': {
        if (step.nameValue) {
          const target = this.names.claim('pageTarget');
          return [
            `${pad(level)}${target} := engine.PageTarget(${named})`,
            ...this.effect(level, ['Kind: engine.EffectPageValue', `Page: ${target}[0]`,
              `Component: ${target}[1]`, `Property: ${target}[2]`, `Value: ${values[0]}`]),
          ];
        }
        const parts = object.split('.');
        return this.effect(level, [
          'Kind: engine.EffectPageValue',
          `Page: ${goString(parts[0] ?? '')}`,
          `Component: ${goString(parts[1] ?? '')}`,
          `Property: ${goString(parts.slice(2).join('.'))}`,
          `Value: ${values[0]}`,
        ]);
      }
      case 'RUNONPAGE':
        return this.effect(level, [
          'Kind: engine.EffectRunOnPage',
          `Component: ${named}`,
        ]);
      case 'NAVIGATE':
      case 'FILTER':
        return this.effect(level, [
          `Kind: engine.${name === 'NAVIGATE' ? 'EffectNavigate' : 'EffectFilter'}`,
          `Component: ${goString(object)}`,
          `Value: ${values[0]}`,
        ]);
      case 'SCREEN': {
        const screen = step.screen ?? { page: object };
        const fields = [
          'Kind: engine.EffectScreen',
          `Page: ${step.nameValue ? named : goString(screen.page ?? object)}`,
        ];
        // SCREEN(Page, Pages, 3) only switches the tab where Page is open;
        // a blank mode says so.
        const switchOnly = (screen.multiPage || screen.multiPageValue) && screen.modeGiven === false;
        if (!switchOnly) fields.push(`Mode: ${goString(screen.mode || 'current')}`);
        const read = (node) => `formula.TextValue(${this.expr(node)})`;
        if (screen.multiPageValue) fields.push(`Component: ${read(screen.multiPageValue)}`);
        else if (screen.multiPage) fields.push(`Component: ${goString(screen.multiPage)}`);
        if (screen.tabValue) fields.push(`Tab: ${read(screen.tabValue)}`);
        else if (screen.tab !== undefined && screen.tab !== null) fields.push(`Tab: ${goString(String(screen.tab))}`);
        if (screen.record) {
          fields.push(`RecordID: formula.TextValue(${this.expr(screen.record)})`);
        }
        if (screen.secondsValue) fields.push(`Seconds: formula.Int(${this.expr(screen.secondsValue)})`);
        else if (screen.seconds !== undefined) {
          fields.push(`Seconds: ${Number(screen.seconds)}`);
        }
        return this.effect(level, fields);
      }
      case 'CLOSESCREEN':
        return this.effect(level, [
          'Kind: engine.EffectCloseScreen',
          ...(object ? [`Mode: ${goString(object)}`] : []),
        ]);
      case 'LOCKSCREEN':
        return this.effect(level, ['Kind: engine.EffectLockScreen']);
      case 'INFOSCREEN': {
        // Shown after the save; the other steps go on.
        const fields = [
          'Kind: engine.EffectInfoScreen',
          `Message: formula.TextValue(${this.expr(step.message)})`,
          ...this.boxFields(step),
        ];
        return this.effect(level, fields);
      }
      case 'CONFIRMSCREEN': {
        const fields = [
          'Kind: engine.EffectConfirmScreen',
          `Message: formula.TextValue(${this.expr(step.message)})`,
        ];
        fields.push(...this.boxFields(step));
        return this.effect(level, fields);
      }
      case 'LOCATION': {
        const key = step.alias ?? `location${++this.needsCount}`;
        const answer = this.names.claim('locationAnswer');
        return [
          `${pad(level)}${answer}, answered := inputs.Answers[${goString(key)}]`,
          `${pad(level)}if !answered {`,
          `${pad(level + 1)}result.Needs = &engine.NeedsInput{Kind: engine.NeedsLocation, Key: ${goString(key)}}`,
          `${pad(level + 1)}return result, nil`,
          `${pad(level)}}`,
          `${pad(level)}values[${goString(key)}] = ${answer}`,
        ];
      }
      case 'PAIRDISPLAY':
        return this.effect(level, [
          'Kind: engine.EffectPairDisplay',
          `Page: ${named}`,
        ]);
      case 'PAIRGUEST':
        return this.effect(level, [
          'Kind: engine.EffectPairGuest',
          `Page: ${named}`,
          `RecordID: formula.TextValue(${values[0]})`,
        ]);
      case 'GETRECORD': {
        const record = this.names.claim('record');
        const lines = [
          `${pad(level)}${record}, _, err := services.Data.First(ctx, session, ${goString(object)}, ${this.criteria(step.fields)})`,
          `${pad(level)}if err != nil {`,
          `${pad(level + 1)}return result, err`,
          `${pad(level)}}`,
        ];
        if (step.alias) lines.push(`${pad(level)}values[${goString(step.alias)}] = ${record}`);
        return lines;
      }
      case 'CREATERECORD':
        return this.callWithError(level,
          `services.Records.Create(ctx, session, ${goString(object)}, ${this.fieldsMap(step.fields)})`,
          step.alias, 'createdRecord');
      case 'UPDATERECORD':
        return this.callWithError(level,
          `services.Records.Update(ctx, session, ${goString(object)}, formula.TextValue(${this.expr(step.id)}), ${this.fieldsMap(step.fields)}, engine.UpdateOptions{})`,
          step.alias, 'updatedRecord');
      case 'DELETERECORD':
        return this.errorOnly(level,
          `services.Records.Delete(ctx, session, ${goString(object)}, formula.TextValue(${this.expr(step.id)}))`);
      case 'FOREACH': {
        const records = this.names.claim('records');
        const item = this.names.claim('item');
        const lines = [];
        if (object) {
          const queryResult = this.names.claim('queryResult');
          lines.push(`${pad(level)}${queryResult}, err := services.Data.Query(ctx, session, engine.Query{`);
          lines.push(`${pad(level + 1)}Object: ${goString(object)},`);
          lines.push(`${pad(level + 1)}AllFields: true,`);
          const criteria = step.fields ?? [];
          if (criteria.length) {
            const filters = criteria.map((entry) =>
              `&engine.Filter{Operator: engine.FilterEqual, Field: ${goString(String(entry.field).split('.').at(-1))}, Value: ${this.expr(entry.value)}}`);
            const filter = filters.length === 1
              ? filters[0]
              : `&engine.Filter{Operator: engine.FilterAnd, Children: []*engine.Filter{${filters.join(', ')}}}`;
            lines.push(`${pad(level + 1)}Filter: ${filter},`);
          }
          lines.push(`${pad(level)}})`);
          lines.push(`${pad(level)}if err != nil {`);
          lines.push(`${pad(level + 1)}return result, err`);
          lines.push(`${pad(level)}}`);
          lines.push(`${pad(level)}${records} := ${queryResult}.Records`);
        } else {
          lines.push(`${pad(level)}${records} := formula.Records(${this.expr(step.source)})`);
        }
        lines.push(`${pad(level)}for _, ${item} := range ${records} {`);
        if (step.alias) {
          lines.push(`${pad(level + 1)}values[${goString(step.alias)}] = ${item}`);
        }
        lines.push(...this.writeSteps(step.body, level + 1));
        lines.push(`${pad(level)}}`);
        return lines;
      }
      case 'WHILE': {
        const lines = [`${pad(level)}for formula.Bool(${values[0]}) {`];
        lines.push(...this.writeSteps(step.body, level + 1));
        lines.push(`${pad(level)}}`);
        return lines;
      }
      case 'LOOP': {
        const index = this.names.claim('index');
        const lines = [
          `${pad(level)}for ${index} := 0; ${index} < formula.Int(${this.expr(step.source)}); ${index}++ {`,
        ];
        if (step.alias) {
          lines.push(`${pad(level + 1)}values[${goString(step.alias)}] = ${index}`);
        }
        lines.push(...this.writeSteps(step.body, level + 1));
        lines.push(`${pad(level)}}`);
        return lines;
      }
      case 'EXITLOOP':
        return [`${pad(level)}break`];
      case 'EXITSUB':
        return [`${pad(level)}return result, nil`];
      case 'FLOW':
        // Main runtime: FLOW is a client effect after save.
        return this.effect(level, [
          'Kind: engine.EffectFlow',
          `FlowAPI: ${named}`,
        ]);
      case 'EMAIL':
      case 'WHATSAPP':
      case 'SMS': {
        const channel = { EMAIL: 'ChannelEmail', WHATSAPP: 'ChannelWhatsApp', SMS: 'ChannelSMS' }[name];
        // object is the named credential; the secret is resolved by the
        // Go server, never present in generated code.
        const args = values.map((value) => `formula.TextValue(${value})`);
        return this.callWithError(level,
          `services.Credentials.SendMessage(ctx, session, engine.${channel}, ${named}, []string{${args.join(', ')}}, inputs.RequestID)`,
          step.alias, 'messageStatus');
      }
      case 'PRINT':
        return this.effect(level, [
          'Kind: engine.EffectPrint',
          `Template: ${named}`,
          `RecordID: formula.TextValue(${this.expr(step.id)})`,
          // The Named Device to print on; without one the print window opens.
          ...(values[0] ? [`Device: engine.DeviceRef(${values[0]})`] : []),
        ]);
      case 'CREATEPDF': {
        // Main runtime: immediate CREATEPDF is a browser device step;
        // the action re-runs with the uploaded {FileId, AssetRef}.
        const key = step.alias ?? `createPdf${++this.needsCount}`;
        const answer = this.names.claim('pdfAnswer');
        return [
          `${pad(level)}${answer}, answered := inputs.Answers[${goString(key)}]`,
          `${pad(level)}if !answered {`,
          `${pad(level + 1)}result.Needs = &engine.NeedsInput{Kind: engine.NeedsCreatePDF, Key: ${goString(key)}, Template: ${named}, RecordID: formula.TextValue(${this.expr(step.id)})}`,
          `${pad(level + 1)}return result, nil`,
          `${pad(level)}}`,
          `${pad(level)}values[${goString(key)}] = ${answer}`,
        ];
      }
      case 'DEVICE': {
        const fields = ['Kind: engine.EffectDevice'];
        if (values[0]) fields.push(`Device: engine.DeviceRef(${values[0]})`);
        if (values[1]) fields.push(`DeviceCommand: formula.TextValue(${values[1]})`);
        if (values[2]) fields.push(`Text: formula.TextValue(${values[2]})`);
        return this.effect(level, fields);
      }
      case 'CALLOUT':
        return this.callWithError(level,
          `services.Credentials.Callout(ctx, session, ${named}, ${this.fieldsMap(step.fields)}, inputs.RequestID)`,
          step.alias, 'calloutResult');
      case 'WAIT':
        return fail('WAIT inside IF/loop is not supported yet; top-level WAIT generates a WaitRequest continuation', this.where);
      case 'SIGNIN': {
        const personSession = this.names.claim('personSession');
        const personTokens = this.names.claim('personTokens');
        const lines = [
          `${pad(level)}${personSession}, ${personTokens}, err := services.Sessions.SignInPerson(ctx, session, formula.TextValue(${values[0]}), formula.TextValue(${values[1]}))`,
          `${pad(level)}if err != nil {`,
          `${pad(level + 1)}return result, err`,
          `${pad(level)}}`,
          `${pad(level)}session = ${personSession}`,
          `${pad(level)}result.Values["sessionTokens"] = ${personTokens}`,
        ];
        // Older packages keep the page as a third value.
        const saved = step.values?.[2];
        const page = object || step.nameValue ? named
          : saved?.kind === 'literal' ? goString(String(saved.value)) : '';
        if (page) {
          lines.push(...this.effect(level, [
            'Kind: engine.EffectScreen',
            `Page: ${page}`,
          ]));
        }
        return lines;
      }
      case 'GUESTLINK':
        return this.callWithError(level,
          `services.Guests.GuestLink(ctx, session, ${named}, formula.TextValue(${values[0]}))`,
          step.alias, 'guestLink');
      default:
        return fail(`unsupported action step ${name}`, this.where);
    }
  }
}
