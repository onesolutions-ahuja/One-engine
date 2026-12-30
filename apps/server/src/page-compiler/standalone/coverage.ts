/**
 * What the standalone converter covers, in one place, so a gap is a failing test
 * (apps/server/test/standaloneQualityGate.test.ts) instead of a broken exported app:
 *
 *  - every `$.` function the page generator can emit (page-compiler/code/*.ts),
 *  - every formula of formulaDictionary.ts,
 *  - every component of apps/web/src/component-libraries (tags.ts).
 *
 * A `$.` function's plain version is named here, and the test proves the name exists in
 * the standalone sources (data.ts, page.logic.ts, or the plain helpers).
 */
import {formulaEntry} from '../code/formulaDictionary.js';
import {hasHelper} from './helpers.js';
import {PLAIN_COMPONENTS} from './tags.js';
import {PLAIN_AGGREGATES,PLAIN_DATA_STEPS,PLAIN_HELPER_CALLS,PLAIN_INLINE,PLAIN_SPECIAL}
 from './plainFormulas.js';

/**
 * Every `$.name(` the page generator emits -> how the exported app does the same thing.
 * `where` names the generated file: data.ts, the page's page.logic.ts, or a plain helper.
 */
export type PlainScope={plain:string;where:'data.ts'|'page.logic.ts'|'helpers.ts'};
export const PLAIN_SCOPES:Readonly<Record<string,PlainScope>>=Object.freeze({
 // The page and what it is drawn for.
 state:{plain:'value(ctx.page, key): the page\'s React state; "recordId" is the record in the '
  +'address (/pages/<page>?recordId=…), read by data.ts pageRecordId() for a set\'s filter',
  where:'page.logic.ts'},
 pageValue:{plain:'value(ctx.page, "<Component>.<Key>"): the value the component\'s action saved',
  where:'page.logic.ts'},
 componentState:{plain:'value(ctx.page, "<Component>.<Field>"): the tab/selection it holds',
  where:'page.logic.ts'},
 component:{plain:'value(ctx.page, "<Component>.<Key>"): its live value (typed text, tapped row)',
  where:'page.logic.ts'},
 property:{plain:'value(ctx.page, "<Component>.<Property>"): Disabled/Visible/Caption it set',
  where:'page.logic.ts'},
 event:{plain:'ctx.event: {value, recordId, index, label, record} of the tap or the change',
  where:'page.logic.ts'},
 carried:{plain:'the action\'s own variables: AS(x) becomes a const in the same function',
  where:'page.logic.ts'},
 // Who and where.
 session:{plain:'data.ts sessionOf() / sessionValue(): the signed-in user, the tenant, the '
  +'page session (pageSessionId)',where:'data.ts'},
 tenant:{plain:'data.ts tenantValue(name): the tenant\'s settings, then the Company record',
  where:'data.ts'},
 permission:{plain:'ctx.permissions.includes(name), from /auth/me (loadSession)',
  where:'page.logic.ts'},
 till:{plain:'data.ts valueOf("till:Field"): this device\'s NamedDevice (POS Terminal, active, '
  +'DeviceId = the saved till key)',where:'data.ts'},
 device:{plain:'data.ts valueOf("device:Key") = the saved till key; "device:MirrorKey" = the '
  +'till a customer display follows (mirrorKey)',where:'data.ts'},
 timeZone:{plain:'the browser\'s own clock: today()/nowValue()/timePart() read the device time',
  where:'helpers.ts'},
 // Rows and fields.
 f:{plain:'field(row, name) / lookup(row, path): helpers.ts',where:'helpers.ts'},
 m:{plain:'lookup(row, path): a value reached through a lookup hop',where:'helpers.ts'},
 agg:{plain:'countRows / sumRows / averageRows / minRows / maxRows over the page\'s rows',
  where:'helpers.ts'},
 // COUNTIFS -> $.count(…), SUMIFS -> $.sum(…): the name is built in generateCode
 // (AGGREGATE_METHODS), so it is listed here rather than only found by reading the source.
 count:{plain:'countRows(rows, criteria)',where:'helpers.ts'},
 sum:{plain:'sumRows(rows, field, criteria)',where:'helpers.ts'},
 average:{plain:'averageRows(rows, field, criteria)',where:'helpers.ts'},
 min:{plain:'minRows(rows, field, criteria)',where:'helpers.ts'},
 max:{plain:'maxRows(rows, field, criteria)',where:'helpers.ts'},
 // Reads and writes.
 getRecord:{plain:'data.ts getRecord(object, criteria)',where:'data.ts'},
 list:{plain:'data.ts list(object, criteria): every page of the server\'s list',where:'data.ts'},
 create:{plain:'data.ts create(object, values): one record, in its own transaction',
  where:'data.ts'},
 update:{plain:'data.ts update(object, id, values)',where:'data.ts'},
 remove:{plain:'data.ts remove(object, id)',where:'data.ts'},
 createFrom:{plain:'the plain loop of the same action: queueCreate(object, values) per row '
  +'(all of them in the action\'s ONE transaction)',where:'data.ts'},
 updateWhere:{plain:'the plain loop of the same action: queueUpdate(object, id, values) per row',
  where:'data.ts'},
 removeWhere:{plain:'the plain loop of the same action: queueRemove(object, id) per row',
  where:'data.ts'},
 // The screen.
 setValue:{plain:'ctx.page.set(component, "Value", value)',where:'page.logic.ts'},
 setState:{plain:'ctx.page.set(component, key, value)',where:'page.logic.ts'},
 setProperty:{plain:'ctx.page.set(component, property, value)',where:'page.logic.ts'},
 ui:{plain:'the browser steps: go() (SCREEN/CLOSESCREEN), alert/confirm (INFO/CONFIRMSCREEN), '
  +'printTemplate (PRINT), pairDisplay/pairGuest, lockScreen (LOCKSCREEN)',
  where:'page.logic.ts'},
 service:{plain:'data.ts step functions: callout, createPdf, sendEmail/WhatsApp/SMS, guestLink, '
  +'pageValue, runOnPage, deviceCommand, runFlow, waitFor',where:'data.ts'},
 verifyPin:{plain:'data.ts verifyPin(pin, user): the PIN is checked on the server',
  where:'data.ts'},
 changePin:{plain:'data.ts changePin(old, new, what): the staff member at work changes their own PIN',
  where:'data.ts'},
 pinStatus:{plain:'data.ts pinStatus(person, what): why a PIN does not work, asked of the server',
  where:'data.ts'},
 connected:{plain:'data.ts isConnected(name), from the connections read at sign-in',
  where:'data.ts'}
});

export type PlainSupport='converted'|'missing';
/**
 * A formula of formulaDictionary.ts -> does the standalone converter run it?
 * pure: a plain helper; inline: JavaScript; aggregate: the rows the page holds;
 * page/action: a case of its own or a data.ts step.
 */
export function plainFormulaSupport(name:string):PlainSupport{
 const entry=formulaEntry(name);
 if(!entry)return 'missing';
 if(entry.kind==='pure'){
  const helper=PLAIN_HELPER_CALLS[name];
  return helper&&hasHelper(helper)?'converted':'missing';
 }
 if(entry.kind==='inline')return PLAIN_INLINE.has(name)?'converted':'missing';
 if(entry.kind==='aggregate'){
  const helper=PLAIN_AGGREGATES[name];
  return helper&&hasHelper(helper)?'converted':'missing';
 }
 // page and action: a data.ts call, or a case in expression()/steps().
 return PLAIN_SPECIAL.has(name)||Boolean(PLAIN_DATA_STEPS[name])?'converted':'missing';
}

/** The formulas of the dictionary the exported app could not run (empty when covered). */
export function missingFormulas(names:Iterable<string>):string[]{
 return [...names].filter(name=>plainFormulaSupport(name)==='missing').sort();
}

/** A component library the Builder offers -> does the exported app have a plain element? */
export type ComponentCoverage={covered:string[];missing:string[]};
/**
 * Every component library (a `smart_*` folder of apps/web/src/component-libraries) -> the
 * element the exported app writes for it. A library with no element is named, so the gate is
 * a failing test rather than an app that cannot draw a screen.
 */
export function componentCoverage(libraries:Iterable<string>):ComponentCoverage{
 const covered:string[]=[],missing:string[]=[];
 for(const library of [...new Set([...libraries].map(String))].sort()){
  const key=library.replace(/^smart_/,'');
  if(PLAIN_COMPONENTS[key])covered.push(key);
  else missing.push(library);
 }
 return {covered,missing};
}
