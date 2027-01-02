/**
 * Records a tap needed that the page did not hold (Pay reads the table of the last paid sale). Such a
 * tap waits for the server: Pay after a sale opened 1.5 s late, every time. The page remembers which
 * taps those were and, in a quiet moment, tries them out without showing or saving anything, and reads
 * what they miss. A saved record forgets the reads it may belong to, and they are read again. The
 * server still decides every tap; a record that is missing only makes the tap wait, as before.
 */
type Row=Record<string,unknown>;
type Criteria=ReadonlyArray<readonly [string,unknown]>;
/** `ids`: every record of `object` the same step needs (the products of all the cart's lines). */
type Missed={object:string;criteria:Criteria;ids?:readonly string[];
 /** Where `ids` came from: the rows of this Object, by this lookup. */
 via?:readonly [object:string,lookup:string]};
/** A read that was needed before, without the record it was for: {of} is the one record of that set now. */
type Need={object:string;criteria?:Array<[string,unknown]>;via?:readonly [string,string];
 /** Names a record that is in no such set (this till): only needed every time when it was needed twice. */
 once?:boolean};
const ofSet=(value:unknown):string|undefined=>value&&typeof value==='object'?String((value as {of?:unknown}).of??''):undefined;
export type ReadAheadHost={
 /** All rows of `object` with these values (a list: any of them), or null when there are more than one page of them. */
 read(object:string,criteria:Criteria):Promise<Row[]|null>;
 /** Try the tap `key` out: the lookup it missed, or null (it ran, or cannot run here). */
 attempt(key:string):Promise<Missed|null>;
 /** The set that got the record `id` last (the open sale, the last paid one), and the few records
  * such a set got last now. */
 setOf?(id:string):string|undefined;
 recordsOf?(set:string):string[];
 /** The records the rows of `object` on this page point at by `lookup`. */
 pointedAt?(object:string,lookup:string):string[];
 /** A tap is being saved (what was needed before may be read while the page still gets its sets). */
 saving?():boolean;
 /** A tap is being saved: not now. */
 busy():boolean;
 /** Kept between visits under this name. */
 name:string;
};
const WAIT_MS=200,LOOKUPS=12,TAPS=8,IDS=100,NEEDS=24;
const recordId=(value:unknown)=>typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
/** Plain values only: a list, a comparison or a wildcard stays with the server. */
const plain=(value:unknown)=>typeof value==='number'||typeof value==='boolean'
 ||typeof value==='string'&&value!==''&&!/^[<>=]|[*?~]/.test(value);
/** This saved value is surely not the one asked for. Not sure (a provisional Id, another kind): false. */
const differs=(asked:unknown,now:unknown):boolean=>{
 if(Array.isArray(asked))return asked.every(one=>differs(one,now));
 if(recordId(asked))return recordId(now)&&!/^f{8}-/i.test(now as string)?String(asked).toLowerCase()!==String(now).toLowerCase():now===''||now===null;
 if(typeof asked==='boolean')return typeof now==='boolean'&&asked!==now;
 return typeof asked==='string'&&typeof now==='string'&&isNaN(Number(asked))&&asked.trim().toLowerCase()!==now.trim().toLowerCase();
};
export function createReadAhead(host:ReadAheadHost){
 const held=new Map<string,{object:string;criteria:Criteria;rows:Row[]}>();
 /** Reads on their way; `stale`: a record they may bring was saved meanwhile. */
 const asked=new Set<{object:string;criteria:Criteria;stale:boolean}>();
 const read=async(object:string,criteria:Criteria):Promise<Row[]|null>=>{
  const one={object,criteria,stale:false};
  asked.add(one);
  try{const rows=await host.read(object,criteria);return one.stale?null:rows;}
  finally{asked.delete(one);}
 };
 const keyOf=(object:string,criteria:Criteria)=>JSON.stringify([object,criteria]);
 const storage=()=>{try{return typeof window==='undefined'?undefined:window.localStorage;}catch{return undefined;}};
 const stored='une.readAhead.'+host.name;
 const taps=new Set<string>();
 try{for(const key of JSON.parse(storage()?.getItem(stored)??'[]') as unknown[])if(typeof key==='string')taps.add(key);}catch{/* none kept */}
 // What those taps read, so that the next sale's are all read together instead of one after another.
 let needs:Need[]=[];
 try{const kept=JSON.parse(storage()?.getItem(stored+'.needs')??'[]') as unknown;if(Array.isArray(kept))needs=kept.filter(item=>item&&typeof item.object==='string');}catch{/* none kept */}
 const needed=(need:Need)=>{
  const text=JSON.stringify(need);
  if(needs.some(item=>JSON.stringify(item)===text))return;
  if(need.once){
   const {once:_once,...always}=need,known=JSON.stringify(always);
   if(needs.some(item=>JSON.stringify(item)===known))return;
  }
  needs=[...needs,need];
  while(needs.length>NEEDS){const at=needs.findIndex(item=>item.once);needs.splice(Math.max(at,0),1);}
  try{storage()?.setItem(stored+'.needs',JSON.stringify(needs));}catch{/* full: this visit only */}
 };
 const learn=(object:string,criteria:Criteria)=>{
  const given:Array<[string,unknown]>=[];
  let fixed=false;
  for(const [field,value] of criteria){
   if(!recordId(value)){given.push([field,value]);continue;}
   const of=host.setOf?.(value as string);
   // One record of many (a product): it says nothing of the next sale.
   if(!of&&field==='Id')return;
   if(!of)fixed=true;
   given.push([field,of?{of}:value]);
  }
  const need={object,criteria:given},before=JSON.stringify({...need,once:true});
  if(fixed&&!needs.some(item=>JSON.stringify(item)===before)){needed({...need,once:true});return;}
  needs=needs.filter(item=>JSON.stringify(item)!==before);
  needed(need);
 };
 const holdIds=(object:string,ids:readonly string[],rows:Row[])=>{
  for(const id of new Set(ids)){const criteria:Criteria=[['Id',id]];held.set(keyOf(object,criteria),{object,criteria,rows:rows.filter(row=>row.Id===id)});}
 };
 /** Everything needed before and not held now, in one go. */
 const readNeeds=async()=>{
  await Promise.all(needs.filter(need=>!need.once).map(async({object,criteria,via})=>{
   if(via){
    const ids=(host.pointedAt?.(via[0],via[1])??[]).filter(id=>!held.has(keyOf(object,[['Id',id]]))).slice(0,IDS);
    if(!ids.length)return;
    const rows=await read(object,[['Id',ids]]);
    if(rows)holdIds(object,ids,rows);
    return;
   }
   let all:Array<Array<[string,unknown]>>=criteria?.length?[[]]:[];
   for(const [field,value] of criteria??[]){
    const of=ofSet(value),values=of===undefined?[value]:host.recordsOf?.(of)??[];
    all=all.flatMap(one=>values.map((id):Array<[string,unknown]>=>[...one,[field,id]]));
   }
   await Promise.all(all.slice(0,4).map(async now=>{
    if(held.has(keyOf(object,now)))return;
    const rows=await read(object,now);
    if(rows)held.set(keyOf(object,now),{object,criteria:now,rows});
   }));
  }));
 };
 let timer:ReturnType<typeof setTimeout>|undefined,running=false,again=false;
 const soon=(wait=WAIT_MS)=>{
  if(!taps.size)return;
  if(running){again=true;return;}
  clearTimeout(timer);
  timer=setTimeout(()=>void run(),wait);
 };
 const run=async()=>{
  const busy=host.busy();
  if(busy&&(!needs.length||host.saving?.()!==false)){soon();return;}
  running=true;again=false;
  try{
   await readNeeds();
   if(busy)again=true;
   else
   for(const key of taps){
    for(let count=0;count<LOOKUPS&&!host.busy();count++){
     const found=await host.attempt(key);
     // One across a lookup (the lines whose product is a kitchen item): the lines are read, the tap picks.
     const missed=found&&{...found,criteria:found.criteria.filter(([field])=>!field.includes('.'))};
     if(!missed||!missed.criteria.length||!missed.criteria.every(([,value])=>plain(value)))break;
     // Only across lookups and a word like Open would be half the shop.
     if(missed.criteria.length<found.criteria.length&&!missed.criteria.some(([,value])=>recordId(value)))break;
     const at=keyOf(missed.object,missed.criteria);
     if(held.has(at))break;
     const {object,criteria}=missed;
     const hold=(criteria:Criteria,rows:Row[])=>held.set(keyOf(object,criteria),{object,criteria,rows});
     const ids=missed.ids?.slice(0,IDS)??[];
     if(ids.length>1){
      // A full basket in one trip, not one for each line.
      const rows=await read(object,[['Id',ids]]);
      if(!rows)break;
      holdIds(object,ids,rows);
      if(missed.via)needed({object,via:missed.via});
      if(!ids.includes(String(criteria[0][1])))break;
      continue;
     }
     // One line of a sale by its name: the next step wants the next line, so all lines of that sale.
     const owner=criteria.length>1?criteria.find(([field,value])=>field!=='Id'&&recordId(value)):undefined;
     if(owner&&!held.has(keyOf(object,[owner]))){
      const rows=await read(object,[owner]);
      if(rows){hold([owner],rows);learn(object,[owner]);continue;}
     }
     const rows=await read(object,criteria);
     // None: too many, or something changed while it was read and these may be the rows from before.
     if(!rows)break;
     hold(criteria,rows);learn(object,criteria);
    }
   }
  }catch{/* offline: the tap asks the server itself */}
  finally{running=false;if(again)soon();}
 };
 return {
  /** This tap had to wait for the server. `ownRow`: it was made on a row, and says nothing of the next one. */
  missed(key:string,ownRow:boolean){
   if(ownRow)return;
   taps.delete(key);taps.add(key);
   while(taps.size>TAPS)taps.delete(taps.values().next().value as string);
   try{storage()?.setItem(stored,JSON.stringify([...taps]));}catch{/* full: this visit only */}
   soon();
  },
  /** May hold more than asked for (all lines of a sale): the caller picks by `criteria`. */
  rows(object:string,criteria:Criteria):readonly Row[]|undefined{
   if(!held.size)return undefined;
   const exact=held.get(keyOf(object,criteria));
   if(exact)return exact.rows;
   for(const item of held.values())if(item.object===object&&item.criteria.length<criteria.length
    &&item.criteria.every(([field,value])=>criteria.some(([f,v])=>f===field&&v===value)))return item.rows;
   return undefined;
  },
  row(object:string,id:string):Row|undefined{
   for(const item of held.values())if(item.object===object){const row=item.rows.find(one=>one.Id===id);if(row)return row;}
   return undefined;
  },
  /** Records of these Objects changed (all of them without a list). */
  forget(objects?:ReadonlySet<string>){
   const gone=(item:{object:string})=>!objects||objects.has(item.object.toLowerCase());
   for(const [key,item] of held)if(gone(item))held.delete(key);
   for(const one of asked)if(gone(one))one.stale=true;
   soon();
  },
  /** These records of `object` were saved (null: deleted), with the values given: only reads that
   * hold them, or may hold them now, are forgotten. A line added to the sale is nothing to the last one's. */
  saved(object:string,records:Iterable<readonly [id:string,row:Row|null]>){
   const name=object.toLowerCase(),list=[...records];
   // A link that is not given was not written (or is blank): a record the read did not bring has not joined it.
   const given=(row:Row,field:string)=>Object.prototype.hasOwnProperty.call(row,field);
   const may=(criteria:Criteria)=>list.some(([id,row])=>criteria.every(([field,value])=>
    field==='Id'?!differs(value,id):row!==null&&(given(row,field)?!differs(value,row[field]):!recordId(value))));
   for(const [key,item] of held)if(item.object.toLowerCase()===name
    &&(may(item.criteria)||list.some(([id])=>item.rows.some(row=>row.Id===id))))held.delete(key);
   // What is still on its way may bring any of them.
   for(const one of asked)if(one.object.toLowerCase()===name&&(may(one.criteria)||list.some(([,row])=>row===null)))one.stale=true;
   soon();
  },
  /** A tap is over (cash was typed), or the page opens: the others may get further now, and need more. */
  look(wait?:number){soon(wait);},
  /** The page is closed: nothing is read for it any more. */
  stop(){clearTimeout(timer);}
 };
}
