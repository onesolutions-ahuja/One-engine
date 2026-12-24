// Server flow carry-through (GO Publish task 3): full flow definitions
// into functions.json, converted with the existing formula converter,
// plus their trigger subscriptions. A flow definition is the builder
// document the runtime executes (FlowEngineCore.loadEditor):
// { elements: [{id,type,label,config}], connectors, resources,
//   startConfig }. Element types are the runtime's legacy-allowed set
// (FlowValidator) plus Screen; an unknown element type or an
// unconvertible formula in a config blocks publish. A name-only flow
// (old export shape, no builder document in the input) stays name-only
// with a warning -- nothing is invented for it.
// What the runtime reads as plain settings stays exactly as it was typed: only a
// Formula resource is a formula there ("{!Name}" and "@Name" are looked up as it runs).
import { convertFormula } from './formula/convert.mjs';

const KNOWN_ELEMENT_TYPES = new Set([
  'Start', 'Assignment', 'Decision', 'Create Records', 'CreateRecord',
  'HTTP Callout', 'Action', 'End', 'Get Records', 'Get Available Slots',
  'Update Records', 'Delete Records', 'Loop', 'Collection Filter',
  'Collection Sort', 'Transform', 'Parse JSON', 'Get Context',
  'Set Context', 'Clear Context', 'Subflow', 'Wait', 'Roll Back Records',
  'Custom Error', 'Publish Platform Event', 'Orchestration Stage',
  'Screen',
]);

// Checks a save step can carry that only the main server has: double bookings, staff hours, payments
// and the totals of quotation and invoice lines. A flow without its check must not run.
const MAIN_ONLY_CHECKS = ['businessCalendarGuard', 'overlapGuard', 'uniqueInputGuard', 'availabilityGuard',
  'documentConversion', 'sourceLinkGuard', 'manualPaymentGuard', 'cashReversalGuard', 'documentIssue',
  'documentLineTotals'];
const SAVE_STEPS = new Set(['Create Records', 'CreateRecord', 'Update Records', 'Delete Records']);
const mainOnlyCheck = (element) => !SAVE_STEPS.has(element.type) ? undefined
  : MAIN_ONLY_CHECKS.find((name) => element.config?.[name] !== undefined && element.config[name] !== null)
    ?? (['QuotationLine', 'InvoiceLine'].includes(element.config?.object) ? 'line totals' : undefined);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Convert supplied flows. Returns { flows, blocked, warnings }:
 * flows entries are full definitions (or {apiName} name-only),
 * blocked entries are {key, reason} publish blockers.
 */
export function convertFlows(flows, stats) {
  const out = [];
  const blocked = [];
  const warnings = [];
  for (const flow of flows ?? []) {
    const apiName = typeof flow === 'string' ? flow : flow?.apiName ?? flow?.name;
    if (!apiName) {
      blocked.push({ key: 'flow:?', reason: 'flow without apiName cannot be packaged' });
      continue;
    }
    const builder = isObj(flow) ? flow.builder ?? flow : null;
    const elements = builder?.elements;
    if (!Array.isArray(elements)) {
      warnings.push(`flow ${apiName}: name only in input, no definition to package`);
      out.push({ apiName });
      continue;
    }
    const convertedElements = [];
    const before = blocked.length;
    for (const element of elements) {
      if (!isObj(element) || !KNOWN_ELEMENT_TYPES.has(element.type)) {
        blocked.push({
          key: `flow:${apiName}`,
          reason: `unknown flow element type ${JSON.stringify(element?.type ?? null)} in flow ${apiName}`,
        });
        continue;
      }
      const check = mainOnlyCheck(element);
      if (check) {
        blocked.push({
          key: `flow:${apiName}`,
          reason: `flow ${apiName} step ${element.label ?? element.type} uses a check (${check}) GO does not have yet; the main server runs this flow`,
        });
        continue;
      }
      // A form goes back to the page as it was drawn.
      convertedElements.push(element.type === 'Screen' ? { ...element, config: element.config ?? {} } : {
        id: element.id, type: element.type,
        ...(element.label !== undefined ? { label: element.label } : {}),
        config: element.config ?? {},
      });
    }
    const resources = [];
    for (const resource of builder.resources ?? []) {
      if (resource?.type !== 'Formula' || typeof resource.value !== 'string' || !resource.value.trim()) {
        resources.push(resource);
        continue;
      }
      try {
        resources.push({ ...resource, value: convertFormula(resource.value, { stats }) });
      } catch (error) {
        blocked.push({ key: `flow:${apiName}`, reason: `flow ${apiName} formula ${resource.name} blocked: ${error.message}` });
      }
    }
    // Never half a flow: only its name stays, so using it is a clear error.
    if (blocked.length > before) {
      out.push({ apiName });
      continue;
    }
    out.push({
      apiName,
      ...(flow.label !== undefined ? { label: flow.label } : {}),
      ...(flow.flowType !== undefined ? { flowType: flow.flowType } : {}),
      ...(flow.version !== undefined ? { version: flow.version } : {}),
      ...(flow.active !== undefined ? { active: flow.active } : {}),
      elements: convertedElements,
      connectors: Array.isArray(builder.connectors) ? builder.connectors : [],
      resources,
      startConfig: builder.startConfig ?? {},
      ...(typeof builder.appApiName === 'string' ? { appApiName: builder.appApiName } : {}),
      triggerSubscriptions: Array.isArray(flow.triggerSubscriptions)
        ? flow.triggerSubscriptions : [],
    });
  }
  return { flows: out, blocked, warnings };
}

/**
 * Scheduled jobs = Schedule-Triggered Flows (runtime:
 * flow-engine/types/ScheduledFlowRuntime.ts). The schedule lives on the
 * Start element config {object, startDate, startTime, timeZone,
 * frequency Once|Daily|Weekly|Monthly}; the dispatcher throws on an
 * invalid schedule, so conversion blocks the same way.
 * Returns {scheduledJobs, blocked}.
 */
export function scheduledJobs(flows) {
  const jobs = [];
  const blocked = [];
  for (const flow of flows ?? []) {
    if (flow.flowType !== 'Schedule-Triggered Flow') continue;
    const start = (flow.elements ?? []).find((e) => e.type === 'Start');
    const config = start?.config ?? {};
    const job = {
      flowApiName: flow.apiName,
      object: config.object, startDate: config.startDate,
      startTime: config.startTime, timeZone: config.timeZone ?? 'UTC',
      frequency: config.frequency,
    };
    const valid = /^[A-Za-z][A-Za-z0-9_]*$/.test(String(job.object ?? ''))
      && /^\d{4}-\d{2}-\d{2}$/.test(String(job.startDate ?? ''))
      && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(job.startTime ?? ''))
      && ['Once', 'Daily', 'Weekly', 'Monthly'].includes(job.frequency);
    if (!valid) {
      blocked.push({
        key: `flow:${flow.apiName}`,
        reason: `scheduled flow ${flow.apiName} has invalid schedule `
          + '(object/startDate/startTime/frequency), runtime dispatcher would throw',
      });
      continue;
    }
    jobs.push(job);
  }
  return { scheduledJobs: jobs, blocked };
}
