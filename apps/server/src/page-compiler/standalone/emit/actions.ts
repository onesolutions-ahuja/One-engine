/**
 * A page's actions: one function per component event, in one file, over the page's state.
 *
 *   export function useTillActions(state: TillState) {
 *     const go = useGo();
 *     return {
 *       payButtonClick: (event?: PageEvent) =>
 *         runAction(actionInput(state.page, 'till', event), 'till', 'payButton.click', 'Cart', go),
 *     };
 *   }
 *
 * The action itself runs on the server, in one transaction; the page only says what was tapped.
 */
const q=(value:unknown)=>JSON.stringify(value);

/** One handler the page's components call. */
export type ActionHandler={name:string;key:string;event:string;object:string;server:boolean};

export type ActionsInput={
 /** The page's api name, as the server names it (`till`). */
 page:string;
 dataPath:string;
 /** The state hook's type, and where it is written. */
 stateType:string;
 statePath:string;
 handlers:ReadonlyArray<ActionHandler>;
};

/** The actions file of a page: only the handlers that reach the server. */
export function emitActions(input:ActionsInput):{path:string;content:string}|null{
 const handlers=input.handlers.filter(handler=>handler.server);
 if(!handlers.length)return null;
 const page=input.page;
 // `stock_list` -> `StockList`: the same name the page's state hook uses.
 const name=page.replace(/[^A-Za-z0-9]+(.)?/g,(_match,next:string|undefined)=>
  next?next.toUpperCase():'').replace(/^([a-z])/,(letter)=>letter.toUpperCase());
 const path=page+'.actions.ts';
 const lines=[
  '/**',
  ' * The actions of this screen: what each tap does. The work itself runs on the server, in',
  ' * one transaction; the screen only says which record was tapped, and where to go after.',
  ' */','',
  "import { useNavigate } from 'react-router-dom';",
  'import { actionInput, runAction, type PageEvent } from '+q(input.dataPath)+';',
  'import type { '+input.stateType+' } from '+q(input.statePath)+';','',
  'export function use'+name+'Actions(state: '+input.stateType+') {',
  '  const navigate = useNavigate();',
  '  const go = (to: string | number): void => {',
  '    if (typeof to === \'number\') navigate(to);',
  '    else navigate(to);',
  '  };','',
  '  return {',
  ...handlers.map(handler=>{
   const key=handler.name.replace(/^handle/,'')||handler.name;
   return [
   '    /** '+key+': one server call, one transaction, then its effects in order. */',
   '    '+key+': (event?: PageEvent) =>',
   '      runAction(',
   '        actionInput(state.page, '+q(page)+', event),',
   '        '+q(page)+',',
   '        '+q(handler.key)+',',
   '        '+q(handler.object)+',',
   '        go,',
   '      ),'].join('\n');
  }),
  '  };','}',''
 ];
 return {path,content:lines.join('\n')};
}
