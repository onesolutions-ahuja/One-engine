// FlowDefinition (functions.json) -> readable Go state machine.
// One file per flow; elements run in connector order like the runtime
// (max 200 element steps), variables live in values, outputs are the
// resources marked availableForOutput. Element types this generator
// cannot represent exactly fail with a clear reason.
import { goExpression } from './expressions.mjs';
import { fail, goLiteral, goString } from './names.mjs';

const pad = (level) => '\t'.repeat(level);

// A converted config value -> Go expression.
export function configValue(value, where) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    if (value.kind === 'expression') return goExpression(value.expression, where);
    if (value.kind === 'data-value') return goLiteral(value.value ?? null, where);
    if (value.kind === 'data-reference') return goExpression(value.reference, where);
    const entries = Object.entries(value)
      .map(([key, item]) => `${goString(key)}: ${configValue(item, where)}`);
    return `map[string]any{${entries.join(', ')}}`;
  }
  if (Array.isArray(value)) {
    return `[]any{${value.map((item) => configValue(item, where)).join(', ')}}`;
  }
  return goLiteral(value ?? null, where);
}

function conditionGo(condition, where) {
  const operator = String(condition.operator ?? 'Equals')
    .toLowerCase().replace(/[\s_-]+/g, '');
  const actual = configValue(condition.field, where);
  const expected = configValue(condition.value, where);
  switch (operator) {
    case 'equals': case 'equal': return `formula.Equal(${actual}, ${expected})`;
    case 'notequals': case 'notequal': return `formula.NotEqual(${actual}, ${expected})`;
    case 'greater': case 'greaterthan': return `formula.Greater(${actual}, ${expected})`;
    case 'greaterthanorequalto': case 'greaterthanorequal':
      return `formula.GreaterOrEqual(${actual}, ${expected})`;
    case 'less': case 'lessthan': return `formula.Less(${actual}, ${expected})`;
    case 'lessthanorequalto': case 'lessthanorequal':
      return `formula.LessOrEqual(${actual}, ${expected})`;
    case 'isnull': return `formula.IsBlank(${actual})`;
    case 'isnotnull': return `!formula.IsBlank(${actual})`;
    case 'contains': return `formula.Contains(${actual}, ${expected})`;
    case 'startswith': return `formula.StartsWith(${actual}, ${expected})`;
    case 'endswith': return `formula.EndsWith(${actual}, ${expected})`;
    default:
      return fail(`unsupported Decision operator ${JSON.stringify(condition.operator)}`, where);
  }
}

function conditionsFilter(conditions, logic, where) {
  const parts = (conditions ?? []).map((condition) => {
    const operator = String(condition.operator ?? 'Equals')
      .toLowerCase().replace(/[\s_-]+/g, '');
    const op = {
      equals: 'eq', equal: 'eq', notequals: 'ne', greaterthan: 'gt',
      greaterthanorequalto: 'gte', lessthan: 'lt',
      lessthanorequalto: 'lte', contains: 'contains',
      startswith: 'startsWith', isnull: 'isBlank', isnotnull: 'isNotBlank',
    }[operator];
    if (!op) fail(`unsupported flow condition operator ${JSON.stringify(condition.operator)}`, where);
    return `&engine.Filter{Operator: engine.FilterOperator(${goString(op)}), Field: ${goString(condition.field)}, Value: ${configValue(condition.value, where)}}`;
  });
  if (!parts.length) return null;
  if (parts.length === 1) return parts[0];
  const joiner = String(logic ?? 'AND').toUpperCase() === 'OR' ? 'FilterOr' : 'FilterAnd';
  return `&engine.Filter{Operator: engine.${joiner}, Children: []*engine.Filter{${parts.join(', ')}}}`;
}

export function flowBody(flow, where) {
  const elements = flow.elements ?? [];
  const byId = new Map(elements.map((element) => [element.id, element]));
  const connectors = flow.connectors ?? [];
  const start = elements.find((element) => element.type === 'Start') ?? elements[0];
  if (!start) fail(`flow ${flow.apiName} has no elements`, where);
  const next = (from, label) => {
    const edges = connectors.filter((edge) => edge.from === from && edge.kind !== 'fault');
    const edge = label
      ? edges.find((item) => item.label === label)
      : edges.find((item) => !item.label || item.label === 'Default' || item.label === 'Next')
        ?? edges[0];
    return edge?.to;
  };
  const lines = [
    '\tresult := engine.ActionResult{Values: map[string]engine.Value{}}',
    `\tcurrent := ${Number(start.id)}`,
    '\tif inputs.Continuation != "" {',
    '\t\tcurrent = formula.Int(formula.Get(values, "__flowResume"))',
    '\t}',
    '\tfor step := 0; step < 200; step++ {',
    '\t\tswitch current {',
  ];
  const endLines = (level) => {
    const out = [];
    for (const resource of flow.resources ?? []) {
      if (resource.availableForOutput && resource.name) {
        out.push(`${pad(level)}result.Values[${goString(resource.name)}] = values[${goString(resource.name)}]`);
      }
    }
    out.push(`${pad(level)}return result, nil`);
    return out;
  };
  const goNext = (from, label, level) => {
    const target = next(from, label);
    if (target === undefined) return endLines(level);
    return [`${pad(level)}current = ${Number(target)}`];
  };
  for (const element of elements) {
    const config = element.config ?? {};
    lines.push(`\t\tcase ${Number(element.id)}: // ${element.type}${element.label ? ` ${element.label}` : ''}`);
    const level = 3;
    switch (element.type) {
      case 'Start':
        lines.push(...goNext(element.id, null, level));
        break;
      case 'End':
        lines.push(...endLines(level));
        break;
      case 'Assignment': {
        const variable = String(config.variable ?? '');
        if (!variable) fail(`flow ${flow.apiName} Assignment ${element.id} needs a variable`, where);
        const value = configValue(config.value, where);
        const operator = String(config.operator ?? 'Assign');
        const target = variable.startsWith('$Record.')
          ? `formula.SetState(values, ${goString(variable)}, ${value})`
          : null;
        if (target && operator === 'Assign') {
          lines.push(`${pad(level)}result.Values["state"] = ${target}`);
        } else if (operator === 'Assign') {
          lines.push(`${pad(level)}values[${goString(variable)}] = ${value}`);
        } else if (['Add', 'Subtract', 'Multiply', 'Divide'].includes(operator)) {
          const helper = { Add: 'Add', Subtract: 'Subtract', Multiply: 'Multiply', Divide: 'Divide' }[operator];
          lines.push(`${pad(level)}values[${goString(variable)}] = formula.${helper}(values[${goString(variable)}], ${value})`);
        } else {
          fail(`flow ${flow.apiName} Assignment operator ${operator} is not supported yet`, where);
        }
        lines.push(...goNext(element.id, null, level));
        break;
      }
      case 'Decision': {
        const outcomes = config.outcomes ?? [];
        let wrote = false;
        for (const outcome of outcomes) {
          const label = outcome.name ?? outcome.label;
          const conditions = outcome.conditions ?? [];
          if (!conditions.length) continue;
          const test = conditions.map((condition) => conditionGo(condition, where)).join(' && ');
          lines.push(`${pad(level)}${wrote ? '} else ' : ''}if ${test} {`);
          lines.push(...goNext(element.id, label, level + 1));
          wrote = true;
        }
        if (wrote) {
          lines.push(`${pad(level)}} else {`);
          lines.push(...goNext(element.id, 'Default', level + 1));
          lines.push(`${pad(level)}}`);
        } else {
          lines.push(...goNext(element.id, 'Default', level));
        }
        break;
      }
      case 'Get Records': {
        const object = String(config.object ?? '');
        if (!object) fail(`flow ${flow.apiName} Get Records ${element.id} needs an object`, where);
        const output = String(config.outputVariable ?? `record${element.id}`);
        const limit = Number(config.recordLimit ?? 1) || 1;
        const filter = conditionsFilter(config.conditions, config.conditionLogic, where);
        const fields = Array.isArray(config.fields) && config.fields.length
          ? `Fields: []engine.FieldRef{${config.fields.map((field) => `{Field: ${goString(field)}}`).join(', ')}}, `
          : 'AllFields: true, ';
        const sort = config.sortField
          ? `Sort: []engine.SortField{{Field: ${goString(config.sortField)}, Descending: ${String(config.sortOrder ?? '').toLowerCase().startsWith('desc')}}}, `
          : '';
        lines.push(`${pad(level)}queryResult, err := services.Data.Query(ctx, session, engine.Query{Object: ${goString(object)}, ${fields}${sort}Limit: ${limit}${filter ? `, Filter: ${filter}` : ''}})`);
        lines.push(`${pad(level)}if err != nil {`, `${pad(level + 1)}return result, err`, `${pad(level)}}`);
        lines.push(limit === 1
          ? `${pad(level)}values[${goString(output)}] = formula.FirstRecord(queryResult.Records)`
          : `${pad(level)}values[${goString(output)}] = queryResult.Records`);
        lines.push(...goNext(element.id, null, level));
        break;
      }
      case 'Create Records':
      case 'CreateRecord': {
        const object = String(config.object ?? config.objectApi ?? '');
        if (!object) fail(`flow ${flow.apiName} Create Records ${element.id} needs an object`, where);
        if (config.recordSource === 'collection') {
          lines.push(`${pad(level)}created, err := services.Records.CreateMany(ctx, session, ${goString(object)}, formula.RecordMaps(values[${goString(String(config.collection ?? ''))}]))`);
          lines.push(`${pad(level)}if err != nil {`, `${pad(level + 1)}return result, err`, `${pad(level)}}`);
          if (config.resultVariable) {
            lines.push(`${pad(level)}values[${goString(config.resultVariable)}] = created`);
          }
        } else {
          const fields = (config.fieldValues ?? []).map((item) =>
            `${goString(item.field ?? item.apiName)}: ${configValue(item.value, where)}`);
          lines.push(`${pad(level)}createdRecord, err := services.Records.Create(ctx, session, ${goString(object)}, map[string]engine.Value{${fields.join(', ')}})`);
          lines.push(`${pad(level)}if err != nil {`, `${pad(level + 1)}return result, err`, `${pad(level)}}`);
          if (config.resultVariable) {
            lines.push(`${pad(level)}values[${goString(config.resultVariable)}] = createdRecord`);
          }
        }
        lines.push(...goNext(element.id, null, level));
        break;
      }
      case 'Update Records': {
        const object = String(config.object ?? config.objectApi ?? '');
        const fields = (config.fieldValues ?? []).map((item) =>
          `${goString(item.field ?? item.apiName)}: ${configValue(item.value, where)}`);
        const recordVariable = String(config.recordVariable ?? config.collection ?? '');
        if (!object || !recordVariable) {
          fail(`flow ${flow.apiName} Update Records ${element.id} needs object and record variable`, where);
        }
        lines.push(`${pad(level)}for _, record := range formula.Records(values[${goString(recordVariable)}]) {`);
        lines.push(`${pad(level + 1)}if _, err := services.Records.Update(ctx, session, ${goString(object)}, formula.TextValue(record["Id"]), map[string]engine.Value{${fields.join(', ')}}, engine.UpdateOptions{}); err != nil {`);
        lines.push(`${pad(level + 2)}return result, err`, `${pad(level + 1)}}`, `${pad(level)}}`);
        lines.push(...goNext(element.id, null, level));
        break;
      }
      case 'Delete Records': {
        const object = String(config.object ?? config.objectApi ?? '');
        const recordVariable = String(config.recordVariable ?? config.collection ?? '');
        if (!object || !recordVariable) {
          fail(`flow ${flow.apiName} Delete Records ${element.id} needs object and record variable`, where);
        }
        lines.push(`${pad(level)}for _, record := range formula.Records(values[${goString(recordVariable)}]) {`);
        lines.push(`${pad(level + 1)}if err := services.Records.Delete(ctx, session, ${goString(object)}, formula.TextValue(record["Id"])); err != nil {`);
        lines.push(`${pad(level + 2)}return result, err`, `${pad(level + 1)}}`, `${pad(level)}}`);
        lines.push(...goNext(element.id, null, level));
        break;
      }
      case 'Loop': {
        const collection = String(config.collection ?? '');
        const loopVariable = String(config.loopVariable ?? '');
        if (!collection || !loopVariable) {
          fail(`flow ${flow.apiName} Loop ${element.id} needs collection and loopVariable`, where);
        }
        const indexKey = `__loop${element.id}`;
        lines.push(`${pad(level)}loopRecords := formula.Records(values[${goString(collection)}])`);
        lines.push(`${pad(level)}loopIndex := formula.Int(values[${goString(indexKey)}])`);
        lines.push(`${pad(level)}if loopIndex >= len(loopRecords) {`);
        lines.push(`${pad(level + 1)}delete(values, ${goString(indexKey)})`);
        lines.push(...goNext(element.id, 'After Last', level + 1));
        lines.push(`${pad(level)}} else {`);
        lines.push(`${pad(level + 1)}values[${goString(loopVariable)}] = loopRecords[loopIndex]`);
        lines.push(`${pad(level + 1)}values[${goString(indexKey)}] = loopIndex + 1`);
        lines.push(...goNext(element.id, 'For Each', level + 1));
        lines.push(`${pad(level)}}`);
        break;
      }
      case 'Subflow': {
        const subflow = String(config.flowApiName ?? config.flow ?? config.subflow ?? '');
        if (!subflow) fail(`flow ${flow.apiName} Subflow ${element.id} needs a flow name`, where);
        lines.push(`${pad(level)}subflowValues, err := services.Flows.RunFlow(ctx, session, ${goString(subflow)}, values)`);
        lines.push(`${pad(level)}if err != nil {`, `${pad(level + 1)}return result, err`, `${pad(level)}}`);
        lines.push(`${pad(level)}for key, value := range subflowValues { values[key] = value }`);
        lines.push(...goNext(element.id, null, level));
        break;
      }
      case 'Wait': {
        const seconds = config.seconds !== undefined
          ? `formula.Int(${configValue(config.seconds, where)})`
          : `formula.Int(${configValue(config.minutes ?? 0, where)})*60`;
        const target = next(element.id, null);
        lines.push(`${pad(level)}values["__flowResume"] = ${Number(target ?? element.id)}`);
        lines.push(`${pad(level)}for key, value := range values { result.Values[key] = value }`);
        lines.push(`${pad(level)}result.Wait = &engine.WaitRequest{Seconds: ${seconds}, ResumeStep: ${goString(`flow-${target ?? element.id}`)}}`);
        lines.push(`${pad(level)}return result, nil`);
        break;
      }
      case 'Screen': {
        lines.push(`${pad(level)}result.Effects = append(result.Effects, engine.Effect{Kind: engine.EffectScreen, Page: ${goString(String(config.page ?? config.screen ?? element.label ?? ''))}})`);
        lines.push(`${pad(level)}return result, nil`);
        break;
      }
      case 'Custom Error': {
        lines.push(`${pad(level)}return result, &engine.Error{Code: "flow_error", Message: formula.TextValue(${configValue(config.message ?? 'Flow error', where)})}`);
        break;
      }
      case 'HTTP Callout': {
        const operation = String(config.operation ?? config.connectorOperation ?? '');
        if (!operation) fail(`flow ${flow.apiName} HTTP Callout ${element.id} needs an operation`, where);
        lines.push(`${pad(level)}calloutResult, err := services.Credentials.Callout(ctx, session, ${goString(operation)}, map[string]engine.Value{}, inputs.RequestID)`);
        lines.push(`${pad(level)}if err != nil {`, `${pad(level + 1)}return result, err`, `${pad(level)}}`);
        if (config.outputVariable) {
          lines.push(`${pad(level)}values[${goString(config.outputVariable)}] = calloutResult.Body`);
        }
        lines.push(...goNext(element.id, null, level));
        break;
      }

      case 'Collection Filter': {
        const output = String(config.outputCollection ?? '');
        const collection = String(config.collection ?? '');
        if (!output || !collection) fail(`flow ${flow.apiName} Collection Filter ${element.id} needs collection and outputCollection`, where);
        const conditions = (config.conditions ?? []).map((condition) =>
          conditionGo({ ...condition, field: { kind: 'data-reference', reference: { kind: 'reference', scope: 'variable', path: ['__item', condition.field], raw: `__item.${condition.field}` } } }, where));
        const joiner = String(config.conditionLogic ?? 'AND').toUpperCase() === 'OR' ? ' || ' : ' && ';
        lines.push(`${pad(level)}filtered := []formula.Record{}`);
        lines.push(`${pad(level)}for _, item := range formula.Records(values[${goString(collection)}]) {`);
        lines.push(`${pad(level + 1)}values["__item"] = item`);
        lines.push(`${pad(level + 1)}if ${conditions.join(joiner) || 'true'} {`);
        lines.push(`${pad(level + 2)}filtered = append(filtered, item)`);
        lines.push(`${pad(level + 1)}}`, `${pad(level)}}`);
        lines.push(`${pad(level)}delete(values, "__item")`);
        lines.push(`${pad(level)}values[${goString(output)}] = filtered`);
        lines.push(...goNext(element.id, null, level));
        break;
      }
      case 'Collection Sort': {
        const output = String(config.outputCollection ?? '');
        lines.push(`${pad(level)}values[${goString(output)}] = formula.SortRecords(values[${goString(String(config.collection ?? ''))}], ${goString(String(config.sortField ?? ''))}, ${config.sortOrder === 'Descending'})`);
        lines.push(...goNext(element.id, null, level));
        break;
      }
      case 'Transform': {
        const mappings = (config.mappings ?? []).map((mapping) =>
          `${goString(mapping.sourceField)}: ${goString(mapping.targetField)}`).join(', ');
        lines.push(`${pad(level)}values[${goString(String(config.outputCollection ?? ''))}] = formula.TransformRecords(values[${goString(String(config.collection ?? ''))}], map[string]string{${mappings}})`);
        lines.push(...goNext(element.id, null, level));
        break;
      }
      case 'Parse JSON': {
        for (const assignment of config.assignments ?? []) {
          lines.push(`${pad(level)}values[${goString(assignment.outputVariable)}] = formula.ParseJSONValue(${configValue(config.source, where)}, ${goString(assignment.path)})`);
        }
        lines.push(...goNext(element.id, null, level));
        break;
      }
      case 'Get Context':
      case 'Set Context':
      case 'Clear Context': {
        const action = element.type.split(' ')[0].toLowerCase();
        const recordId = element.type === 'Set Context'
          ? `formula.TextValue(${configValue(config.recordId, where)})` : '""';
        lines.push(`${pad(level)}contextRecordID, err := services.Flows.BusinessContext(ctx, session, ${goString(action)}, ${goString(String(config.contextApiName ?? ''))}, ${recordId})`);
        lines.push(`${pad(level)}if err != nil {`, `${pad(level + 1)}return result, err`, `${pad(level)}}`);
        if (element.type === 'Get Context' && config.outputVariable) {
          lines.push(`${pad(level)}values[${goString(config.outputVariable)}] = contextRecordID`);
        }
        lines.push(...goNext(element.id, null, level));
        break;
      }
      case 'Get Available Slots': {
        lines.push(`${pad(level)}slots, err := services.Flows.AvailableSlots(ctx, session, map[string]engine.Value{${Object.entries(config).map(([key, value]) => `${goString(key)}: ${configValue(value, where)}`).join(', ')}}, values)`);
        lines.push(`${pad(level)}if err != nil {`, `${pad(level + 1)}return result, err`, `${pad(level)}}`);
        if (config.outputVariable) {
          lines.push(`${pad(level)}values[${goString(config.outputVariable)}] = slots`);
        }
        lines.push(...goNext(element.id, null, level));
        break;
      }
      case 'Action': {
        const actionType = String(config.actionType ?? '');
        if (actionType === 'Send Email' || actionType === 'Email') {
          lines.push(`${pad(level)}if _, err := services.Credentials.SendMessage(ctx, session, engine.ChannelEmail, ${goString(String(config.credential ?? config.namedCredential ?? ''))}, []string{formula.TextValue(values["to"]), formula.TextValue(values["subject"]), formula.TextValue(values["body"])}, inputs.RequestID); err != nil {`);
          lines.push(`${pad(level + 1)}return result, err`, `${pad(level)}}`);
        } else {
          lines.push(`${pad(level)}actionResult, err := services.Flows.ExecuteAction(ctx, session, engine.App{}, ${goString(actionType || 'Action')}, "", engine.ActionInputs{Values: values, RequestID: inputs.RequestID})`);
          lines.push(`${pad(level)}if err != nil {`, `${pad(level + 1)}return result, err`, `${pad(level)}}`);
          lines.push(`${pad(level)}for key, value := range actionResult.Values { values[key] = value }`);
        }
        lines.push(...goNext(element.id, null, level));
        break;
      }
      case 'Publish Platform Event': {
        lines.push(`${pad(level)}if err := services.Flows.PublishEvent(ctx, session, ${goString(String(config.eventApiName ?? ''))}, values); err != nil {`);
        lines.push(`${pad(level + 1)}return result, err`, `${pad(level)}}`);
        lines.push(...goNext(element.id, null, level));
        break;
      }
      case 'Roll Back Records': {
        lines.push(`${pad(level)}if err := services.Transactions.Rollback(ctx, session); err != nil {`);
        lines.push(`${pad(level + 1)}return result, err`, `${pad(level)}}`);
        lines.push(...goNext(element.id, null, level));
        break;
      }
      case 'Orchestration Stage': {
        lines.push(`${pad(level)}stageStatus, err := services.Flows.OrchestrationStage(ctx, session, ${goString(String(element.label ?? element.id))}, values)`);
        lines.push(`${pad(level)}if err != nil {`, `${pad(level + 1)}return result, err`, `${pad(level)}}`);
        if (config.statusVariable) {
          lines.push(`${pad(level)}values[${goString(config.statusVariable)}] = stageStatus`);
        }
        lines.push(`${pad(level)}if stageStatus == "Approved" {`);
        lines.push(...goNext(element.id, 'Approved', level + 1));
        lines.push(`${pad(level)}} else if stageStatus == "Rejected" {`);
        lines.push(...goNext(element.id, 'Rejected', level + 1));
        lines.push(`${pad(level)}} else {`);
        lines.push(...goNext(element.id, null, level + 1));
        lines.push(`${pad(level)}}`);
        break;
      }
      default:
        fail(`flow ${flow.apiName} element ${element.id} type ${JSON.stringify(element.type)} is not supported by codegen yet`, where);
    }
  }
  lines.push(
    '\t\tdefault:',
    '\t\t\treturn result, &engine.Error{Code: "flow_error", Message: "invalid flow element"}',
    '\t\t}',
    '\t}',
    '\treturn result, &engine.Error{Code: "flow_error", Message: "flow step limit reached"}',
  );
  return lines;
}
