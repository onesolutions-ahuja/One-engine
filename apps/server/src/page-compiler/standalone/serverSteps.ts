/**
 * The page steps a server action runs for ITSELF, on the server, inside its one transaction.
 *
 * A converted action used to hand a step to the browser, which then called one endpoint for it
 * (data.ts: verifyPin). A step here is a named call of the page.server.js action instead
 * (`db.verifyPin(...)`), run through the SAME service the endpoint uses, in the SAME transaction:
 *
 *   VERIFYPIN  -> TillPinService (system-support/till-pin-service.ts): the stored scrypt hash, the
 *                 5 wrong tries, the 15-minute lock and the security event. TRUE when it matches.
 *
 * The tenant and the person are the ACTION's (the actor it runs as), never a value the page
 * sends. A user the page names is checked to be an enabled member of that tenant first.
 *
 * The steps that are NOT here, and why (each one is a browser step in serverActions.ts):
 *
 *  CALLOUT      Must run AFTER the save, outside the action's transaction: page-code-runtime runs
 *               a callout after rolling the transaction back and starts the action again with its
 *               answer (system-support/page-code-runtime.ts:869-886). A page.server action has no
 *               hook after its transaction — the sandbox runs inside `deps.db.transaction(...)`
 *               and the only post-commit code is the tap guard's own bookkeeping
 *               (page-compiler/standalone/serverActionRuntime.ts:141-166, 175-200). Its answer is
 *               also a record the formula branches on, and the retry after a rollback can carry a
 *               confirmation only (serverActionRuntime.ts:65-84). Running it in here would hold
 *               the transaction open across a connector's HTTP answer.
 *  EMAIL        Same, and its delivery must follow the commit: page-code-runtime collects the
 *  WHATSAPP     message in the transaction and sends it after it (page-code-runtime.ts:893-903).
 *  SMS          No post-commit hook exists here, so it stays the browser's step, which already
 *               sends after the save (appFiles.ts sendEmail → /action-formulas/communication).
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
 *  CREATEPDF    Drawn by the print service, which the action's record API does not have
 *   GUESTLINK    (system-support/page-code-runtime.ts:618-628 needs the guest service there too).
 *   FLOW
 *   WAIT         The rest of the formula is saved as a scheduled job by the page-code runtime
 *                (page-code-runtime.ts:606-617); the standalone converter does not split it.
 *
 * LOCKSCREEN, PRINT and LOCATION are not steps of this list: they are effects the browser applies
 * (`{lockscreen: true}`, `{print: …}` — the print frame draws the receipt in this browser,
 * appFiles.ts printTemplate) or a question only the device answers (`needs`, LOCATION).
 */
import type {RecordEngine} from '../../system-files/record-engine.js';
import type {SqlPersistence} from '../../system-files/sql-persistence.js';
import {TillPinService} from '../../system-support/till-pin-service.js';

export type ServerStepActor={tenant_id:string;user_id:string};
/** What a page may call on the server in its action: `db.<step>(...)`. */
export type ServerSteps=Record<string,(...args:unknown[])=>Promise<unknown>>;

/** A step that stays in the browser, and the reason it cannot be a server call. */
export const BROWSER_STEP_REASONS:Readonly<Record<string,string>>=Object.freeze({
 CALLOUT:'it must run after the save, outside the transaction, and its answer is the formula\'s',
 EMAIL:'the message is sent after the save commits, not inside the transaction',
 WHATSAPP:'the message is sent after the save commits, not inside the transaction',
 SMS:'the message is sent after the save commits, not inside the transaction',
 SIGNIN:'it makes this device\'s session (its cookie), which an action\'s answer cannot carry',
 DEVICE:'it writes the till\'s USB, Serial or Bluetooth device, which only the browser can open',

 PAIRDISPLAY:'the pairing box (and its camera) is drawn in this browser',
 PAIRGUEST:'the pairing box (and its camera) is drawn in this browser',
 RUNONPAGE:'it drives another paired screen, from this browser',
 PAGEVALUE:'it drives another paired screen, from this browser',
 CREATEPDF:'the print service draws the PDF; the action has only the record API',
 GUESTLINK:'the guest service makes the link; the action has only the record API',
 FLOW:'it runs a Flow, which the action\'s record API does not have',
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
 /** The person the page named, after checking they are an enabled member of THIS tenant. */
 const memberOf=async(given:unknown):Promise<string>=>{
  const id=String(given??'').trim();
  if(!uuid.test(id))throw Error('VERIFYPIN needs the user Id of the person');
  if(id.toLowerCase()===actor.user_id.toLowerCase())return id;
  const {rows}=await database().query<{id:string}>(
   'SELECT id FROM md_users WHERE tenant_id=$1 AND id=$2 AND enabled=true',
   [actor.tenant_id,id]);
  if(!rows[0])throw Error('That user is not part of this company');
  return id;
 };
 return {
  /** VERIFYPIN([user,] pin): TRUE when the PIN matches that person's stored hash. */
  async verifyPin(pin,user){
   const who=user===undefined||user===null||user===''
    ?actor.user_id
    :await memberOf(user);
   return new TillPinService(database()).verify(actor.tenant_id,who,pin,actor.user_id);
  },
 };
}
