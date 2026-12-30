/**
 * The page steps a server action runs for ITSELF, on the server.
 *
 * A converted action used to hand a step to the browser, which then called one endpoint for it
 * (data.ts: verifyPin). A step here is a named call of the page.server.js action instead
 * (`db.verifyPin(...)`), through the SAME service the endpoint uses:
 *
 *   VERIFYPIN  -> TillPinService (system-support/till-pin-service.ts): the stored scrypt hash, the
 *                 5 wrong tries, the 15-minute lock and the security event. TRUE when it matches.
 *                 A Staff Member of this company is checked by StaffPinService in the same way,
 *                 whichever login is on the device.
 *   PINSTATUS  -> StaffPinService.status: why a PIN does not work.
 *                 The failure count and the lock COMMIT ON THEIR OWN CONNECTION, so they are not
 *                 rolled back with the action that asked (SqlPersistence.transactionIsolated).
 *
 * The tenant and the person are the ACTION's (the actor it runs as), never a value the page
 * sends. A user the page names is checked to be an enabled member of that tenant first.
 *
 * The steps that are NOT here, and why:
 *
 *  CALLOUT      runs OUTSIDE the action's transaction: it rolls back, the connector answers, and
 *               the action starts again with that answer (serverActionRuntime.ts's post-commit
 *               list; system-support/page-code-runtime.ts:869-886, 893-903).
 *  EMAIL, WHATSAPP, SMS, FLOW
 *               run AFTER the action's transaction commits, from that same list: nothing of them
 *               happens inside the transaction, and the browser makes no request for them.
 *  CREATEPDF, GUESTLINK
 *               run INSIDE the action (serverActionRuntime.ts's db.createPdf / db.guestLink) and
 *               return the real result, because the formula uses it: GUESTLINK's x.Url is
 *               printed as a QR code (formulaDictionary.ts:131-132). A rolled back action leaves
 *               no link: the guest service joins the action's transaction.
 *  The rest are browser steps (serverActions.ts BROWSER_STEPS); each one's reason is below.
 *  SIGNIN       A staff sign-in makes THIS DEVICE's session: TillDeviceService.unlock returns the
 *               session the browser keeps as its cookie (system-support/till-device-service.ts:37-72,
 *               system-files/authentication.ts:126-131), and an action's answer is `{effects,
 *               changes}` only (serverActionRuntime.ts:26-32). A PIN checked in here cannot sign
 *               the device in, so the step stays where it can.
 *  DEVICE       Opens the till's own ports: USB, Serial and Bluetooth devices are written with
 *               `navigator.usb` / `navigator.serial` / `navigator.bluetooth`
 *               (expression-engine/ActionDevices.ts:117-120, 195-215). Only a Network device is a
 *               server job, and the server cannot know which one this tap means before it runs.
 *  PAIRDISPLAY  The pairing box and its camera (appFiles.ts pairDisplay / pairGuest.tsx).
 *  PAIRGUEST
 *  RUNONPAGE    Another paired screen's box (appFiles.ts runOnPage / pageValue).
 *  PAGEVALUE
 *   WAIT         The rest of the formula is saved as a scheduled job by the page-code runtime
 *                (page-code-runtime.ts:606-617); the standalone converter does not split it.
 *
 * LOCKSCREEN, PRINT and LOCATION are not steps of this list: they are effects the browser applies
 * (`{lockscreen: true}`, `{print: …}` — the print frame draws the receipt in this browser,
 * appFiles.ts printTemplate) or a question only the device answers (`needs`, LOCATION).
 */
import type {RecordEngine} from '../../system-files/record-engine.js';
import type {SqlPersistence} from '../../system-files/sql-persistence.js';
import {TillPinService,StaffPinService,isGuestSession,pinStatusValue} from '../../system-support/till-pin-service.js';
import {auditContext} from '../../system-support/audit-context.js';

export type ServerStepActor={tenant_id:string;user_id:string};
/** What a page may call on the server in its action: `db.<step>(...)`. */
export type ServerSteps=Record<string,(...args:unknown[])=>Promise<unknown>>;

/**
 * A step that stays in the browser, and the reason it cannot be a server call. Every step the
 * server can do — the PIN here, a PDF and a guest link in the action, a callout outside it, a
 * message and a Flow after the save (serverActionRuntime.ts) — is NOT in this map any more.
 */
export const BROWSER_STEP_REASONS:Readonly<Record<string,string>>=Object.freeze({
 SIGNIN:'it makes this device\'s session (its cookie), which an action\'s answer cannot carry',
 DEVICE:'it writes the till\'s USB, Serial or Bluetooth device, which only the browser can open',
 PAIRDISPLAY:'the pairing box (and its camera) is drawn in this browser',
 PAIRGUEST:'the pairing box (and its camera) is drawn in this browser',
 RUNONPAGE:'it drives another paired screen, from this browser',
 PAGEVALUE:'it drives another paired screen, from this browser',
 WAIT:'the rest of the formula is saved as a scheduled job, which the converter does not split',
});

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * The record engine is made with the tenant's own SqlPersistence and RbacEngine
 * (system-support/server.ts:301,311,314), so a step asks the same service the
 * /action-formulas/verify-pin route asks, in the transaction the action already holds
 * (SqlPersistence.transaction joins it as a savepoint).
 */
export function serverSteps(records:RecordEngine,actor:ServerStepActor):ServerSteps{
 const engine=records as unknown as {db?:SqlPersistence};
 const database=():SqlPersistence=>{
  if(!engine.db)throw Error('This step needs the database the action runs in');
  return engine.db;
 };
 /** The person the page named, after checking they are an enabled member of THIS tenant, or one
  * of its Staff Members. */
 const memberOf=async(given:unknown):Promise<{id:string;staff?:boolean}>=>{
  const id=String(given??'').trim();
  if(!uuid.test(id))throw Error('VERIFYPIN needs the user Id of the person');
  if(id.toLowerCase()===actor.user_id.toLowerCase())return {id};
  const {rows}=await database().query<{id:string}>(
   'SELECT id FROM md_users WHERE tenant_id=$1 AND id=$2 AND enabled=true',
   [actor.tenant_id,id]);
  if(rows[0])return {id};
  if(!await new StaffPinService(database()).person(actor.tenant_id,id))throw Error('That user is not part of this company');
  return {id,staff:true};
 };
 return {
  /**
   * VERIFYPIN([user,] pin): TRUE when the PIN matches that person's stored hash.
   *
   * The failure counter and the 15-minute lock are written on their OWN connection, in their
   * own transaction, so they are NOT rolled back with the action: an action that throws after a
   * wrong PIN must still count that try (5 wrong tries lock the person, till-pin-service.ts:88-103).
   * The action request guard is kept the same way (serverActionRuntime.ts:186-208).
   */
  async verifyPin(pin,user){
   const who=user===undefined||user===null||user===''
    ?{id:actor.user_id}
    :await memberOf(user);
   if(who.staff&&await isGuestSession(database(),actor.tenant_id,auditContext()?.sessionFamily))return false;
   const own=(client:Parameters<Parameters<SqlPersistence['transactionIsolated']>[0]>[0])=>
    ({
     query:(sql:string,params:readonly unknown[]=[])=>client.query(sql,params as never[]),
     // The service runs its own savepoint: on this connection it IS the transaction.
     transaction:(run:(c:unknown)=>Promise<unknown>)=>run(client),
    } as unknown as SqlPersistence);
   return database().transactionIsolated(async client=>who.staff
    ?await new StaffPinService(own(client)).check(actor.tenant_id,who.id,pin,actor.user_id)==='ok'
    :new TillPinService(own(client)).verify(actor.tenant_id,who.id,pin,actor.user_id));
  },
  /** PINSTATUS(person [, what]): blank for a guest's screen and for people of other companies. */
  async pinStatus(person,what){
   const id=String(person??'').trim();
   const known=uuid.test(id)&&!await isGuestSession(database(),actor.tenant_id,auditContext()?.sessionFamily);
   return pinStatusValue(known?await new StaffPinService(database()).status(actor.tenant_id,id):{reason:''},what);
  },
 };
}
