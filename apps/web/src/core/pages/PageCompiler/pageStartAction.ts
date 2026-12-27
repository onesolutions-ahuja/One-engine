/**
 * A page's start action and its page state across runtime rebuilds.
 *
 * Live and Preview first draw the page before its page code has loaded, then
 * build the runtime again when the code arrives (and again on a metadata
 * reload). Two things must survive that:
 *  - a Formula start action (e.g. @ThisPage.Till.sk = @ThisPage.Session.Id) runs as
 *    page code, so it waits for the code instead of failing once and never
 *    running again;
 *  - the page state of the same page session (sk, picked tabs...) is kept,
 *    so lists filtered by it do not lose their value.
 */
type State=Record<string,unknown>;

/** The page session this start action is for, or '' while it must wait. */
export function pageStartKey(sessionId:string,start:unknown,pageCodeReady:boolean):string{
 if(!sessionId||!start||typeof start!=='object'||Array.isArray(start))return '';
 if((start as {actionType?:unknown}).actionType==='Formula'&&!pageCodeReady)return '';
 return sessionId;
}

export type CarriedPageState={session:()=>string;state:()=>State};

/** State for a rebuilt runtime: the previous runtime's state when it is the same page
 * session, then the host's own initial values (a screen's inputs) on top. */
export function carriedPageState(previous:CarriedPageState|null,session:string,initial?:State):State{
 const kept=previous&&previous.session()===session?previous.state():undefined;
 return {...(kept??{}),...(initial??{})};
}
type Acting={sessionId():string;giveValue:unknown;setProperties:unknown;broadcastState:unknown;store:{select:unknown};
 data:{stateChanged:unknown;saved:unknown}};
/**
 * The page was made anew (its settings arrived, a new version) while a button's work, or its own
 * Page Load, was still being answered: what that work gives belongs on the page people see now. It
 * went to the one just put away: a till started without its lock, one start in five.
 */
export function handOver<R extends Acting>(old:R,now:R):void{
 if(old===now||old.sessionId()!==now.sessionId())return;
 old.giveValue=now.giveValue;old.setProperties=now.setProperties;old.broadcastState=now.broadcastState;
 old.store.select=now.store.select;
 old.data.stateChanged=now.data.stateChanged;old.data.saved=now.data.saved;
}
