type Row=Record<string,unknown>;
type Run=(row:Row,rows?:readonly Row[])=>unknown;
type Answer={run:Run;row:Row;rows?:readonly Row[];value:unknown;failed:boolean};

/** More than this is not kept: the component is then drawn again on every change, as before. */
const LIMIT=4000;
const NO_ROW:Row=Object.freeze({});
const isEmpty=(row:Row|undefined)=>{if(row)for(const _ in row)return false;return true;};
const reason=(error:unknown)=>error&&typeof error==='object'
 ?[(error as {notHeld?:unknown}).notHeld===true,(error as {hidden?:unknown}).hidden===true,String((error as {message?:unknown}).message??'')].join('|'):String(error);
const sameValue=(a:unknown,b:unknown):boolean=>{
 if(Object.is(a,b))return typeof a!=='object'||a===null||Object.isFrozen(a);
 if(!a||!b||typeof a!=='object'||typeof b!=='object')return false;
 return false;
};

/**
 * The answers a component's formulas gave as it was drawn. `same()` runs them again on the same
 * rows: true when every one still says what is on screen, so there is nothing to draw.
 * In doubt (too many, a list as an answer) it says false: drawn once too often, never too little.
 */
export function createDrawnAnswers(){
 const held=new Map<unknown,Map<unknown,Answer>>();
 let count=0,unsure=false;
 const keep=(own:unknown,run:Run,row:Row,rows:readonly Row[]|undefined,value:unknown,failed:boolean)=>{
  if(unsure)return;
  const of=isEmpty(row)?NO_ROW:row;
  let mine=held.get(own);
  if(!mine){mine=new Map();held.set(own,mine);}
  const key=rows??of,before=mine.get(key);
  // One list with two different rows beside it: not told apart here.
  if(before&&before.row!==of){unsure=true;held.clear();return;}
  if(!before&&++count>LIMIT){unsure=true;held.clear();return;}
  mine.set(key,{run,row:of,rows,value,failed});
 };
 return {
  note(own:unknown,run:Run,row:Row,rows:readonly Row[]|undefined,value:unknown){keep(own,run,row,rows,value,false);},
  failed(own:unknown,run:Run,row:Row,rows:readonly Row[]|undefined,error:unknown){keep(own,run,row,rows,reason(error),true);},
  same():boolean{
   if(unsure||!count)return false;
   for(const mine of held.values())for(const {run,row,rows,value,failed} of mine.values()){
    let now:unknown,wrong=false;
    try{now=run(row,rows);}catch(error){now=reason(error);wrong=true;}
    if(wrong!==failed||!sameValue(value,now))return false;
   }
   return true;
  }
 };
}
export type DrawnAnswers=ReturnType<typeof createDrawnAnswers>;
