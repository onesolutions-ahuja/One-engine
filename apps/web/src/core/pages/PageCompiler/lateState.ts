/**
 * The server's answer to a tap comes after the tap is on screen, and people go on tapping: Pay, then
 * Exact. Only what the answer adds may still change the screen: not a value the tap showed already,
 * and not one a later tap set since (the cash given went back to nothing).
 */
type Values=Record<string,unknown>;
const map=(value:unknown):value is Values=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value);
/** Kept per name: the values (`componentValues`) and the looks (`componentProperties`) of named components. */
const depthOf=(key:string)=>key==='componentValues'?1:key==='componentProperties'?3:0;
const same=(a:unknown,b:unknown)=>a===b||JSON.stringify(a)===JSON.stringify(b);

export function createLateState(){
 let taps=0;
 const setBy=new Map<string,number>();
 const note=(tap:number,values:Values,depth=-1,path=''):void=>{
  for(const [key,value] of Object.entries(values)){
   const at=path+'\u0000'+key,left=depth<0?depthOf(key):depth-1;
   if(left>0&&map(value))note(tap,value,left,at);
   else setBy.set(at,Math.max(tap,setBy.get(at)??0));
  }
 };
 const rest=(tap:number,answer:Values,shown:Values|undefined,depth=-1,path=''):Values=>{
  const out:Values={};
  for(const [key,value] of Object.entries(answer)){
   const at=path+'\u0000'+key,left=depth<0?depthOf(key):depth-1,before=shown&&Object.hasOwn(shown,key)?shown[key]:undefined;
   if(left>0&&map(value)){
    const some=rest(tap,value,map(before)?before:undefined,left,at);
    if(Object.keys(some).length)out[key]=some;
   }else if((setBy.get(at)??0)<=tap&&!(before!==undefined&&same(before,value)))out[key]=value;
  }
  return out;
 };
 return {
  /** A tap begins: its place in the order. */
  begin:()=>++taps,
  /** What the tap showed at once. */
  shown:(tap:number,state:Values)=>note(tap,state),
  /** What of its answer still has to be put on screen. */
  answered(tap:number,answer:Values,shown?:Values):Values{const left=rest(tap,answer,shown);note(tap,left);return left;}
 };
}
