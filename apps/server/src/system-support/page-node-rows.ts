import type {PoolClient} from 'pg';
import {encodeMetadataValue} from '../system-files/component-runtime.js';

/**
 * The components of one page design, written in two statements however many there are. One statement
 * per property made a large page thousands of round trips, on every save.
 */
type Node=Record<string,unknown>&{id?:unknown;type?:unknown;label?:unknown;region?:unknown;visible?:unknown;properties?:unknown};
const OWN=['id','type','label','region','visible','properties'];
export type PageNodeTables={nodes:string;properties:string;
 /** What the rows belong to: column, its SQL type and value (tenant, page, and for a version its layout). */
 key:ReadonlyArray<readonly [column:string,type:string,value:unknown]>};

export async function insertPageNodes(client:Pick<PoolClient,'query'>,tables:PageNodeTables,
 components:readonly Node[]):Promise<void>{
 if(!components.length)return;
 const {key}=tables,values=key.map(item=>item[2]);
 const columns=key.map(item=>item[0]).join(','),given=key.map((item,index)=>'$'+(index+1)+'::'+item[1]).join(',');
 const at=(offset:number)=>'$'+(key.length+offset);
 await client.query(`INSERT INTO ${tables.nodes}
  (${columns},component_key,component_type,label,region,visible,sort_order)
  SELECT ${given},n.id,n.type,n.label,n.region,n.visible,n.place-1
  FROM unnest(${at(1)}::text[],${at(2)}::text[],${at(3)}::text[],${at(4)}::text[],${at(5)}::boolean[])
   WITH ORDINALITY n(id,type,label,region,visible,place)`,[...values,
  components.map(c=>c.id),components.map(c=>c.type),components.map(c=>c.label),
  components.map(c=>c.region??'main'),components.map(c=>c.visible!==false)]);
 const ids:unknown[]=[],paths:string[]=[],kinds:string[]=[],texts:Array<string|null>=[];
 for(const c of components){
  const rows:Array<{path:string;kind:string;text:string|null}>=[];
  encodeMetadataValue(c.properties??{},'/props',rows);
  encodeMetadataValue(Object.fromEntries(Object.entries(c).filter(([name])=>!OWN.includes(name))),'/extra',rows);
  for(const row of rows){
   if(row.path.length>1024)throw new Error('Invalid Page property path');
   ids.push(c.id);paths.push(row.path);kinds.push(row.kind);texts.push(row.text);
  }
 }
 await client.query(`INSERT INTO ${tables.properties}
  (${columns},component_key,property_path,value_kind,value_text)
  SELECT ${given},p.id,p.path,p.kind,p.value
  FROM unnest(${at(1)}::text[],${at(2)}::text[],${at(3)}::text[],${at(4)}::text[]) p(id,path,kind,value)`,
  [...values,ids,paths,kinds,texts]);
}
