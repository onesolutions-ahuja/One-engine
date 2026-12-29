import type {PoolClient} from 'pg';
import {encodeMetadataValue} from '../system-files/component-runtime.js';
import {PROPERTY_KIND_CODES} from './page-property-storage.js';

/**
 * The components of one page design, written in two statements however many there are. One statement
 * per property made a large page thousands of round trips, on every save.
 */
type Node=Record<string,unknown>&{id?:unknown;type?:unknown;label?:unknown;region?:unknown;visible?:unknown;properties?:unknown};
const OWN=['id','type','label','region','visible','properties'];
export type PageNodeTables={nodes:string;properties:string;
 /** What the rows belong to: column, its SQL type and value (tenant, page, and for a version its layout). */
 key:ReadonlyArray<readonly [column:string,type:string,value:unknown]>};

/** Every setting of the components as one row: component, path, kind and text, in the order it was saved. */
function settingRows(components:readonly Node[]){
 const ids:unknown[]=[],paths:string[]=[],kinds:string[]=[],texts:Array<string|null>=[],places:number[]=[];
 for(const c of components){
  const rows:Array<{path:string;kind:string;text:string|null}>=[];
  encodeMetadataValue(c.properties??{},'/props',rows);
  encodeMetadataValue(Object.fromEntries(Object.entries(c).filter(([name])=>!OWN.includes(name))),'/extra',rows);
  for(const [place,row] of rows.entries()){
   if(row.path.length>1024)throw new Error('Invalid Page property path');
   ids.push(c.id);paths.push(row.path);kinds.push(row.kind);texts.push(row.text);places.push(place);
  }
 }
 return {ids,paths,kinds,texts,places};
}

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
 const {ids,paths,kinds,texts}=settingRows(components);
 await client.query(`INSERT INTO ${tables.properties}
  (${columns},component_key,property_path,value_kind,value_text)
  SELECT ${given},p.id,p.path,p.kind,p.value
  FROM unnest(${at(1)}::text[],${at(2)}::text[],${at(3)}::text[],${at(4)}::text[]) p(id,path,kind,value)`,
  [...values,ids,paths,kinds,texts]);
}

/** The components of one saved page version: as insertPageNodes, into the compact tables of
 * page-property-storage.ts (a number for the component and one for the setting name). */
export async function insertPageVersionNodes(client:Pick<PoolClient,'query'>,
 at:{tenant:string;page:string;variant:string;version:number},components:readonly Node[]):Promise<void>{
 if(!components.length)return;
 const inserted=await client.query<{component_key:string;node_id:number}>(`INSERT INTO md_page_layout_version_nodes
  (tenant_id,page_id,variant,version,component_key,component_type,label,region,visible,sort_order)
  SELECT $1::uuid,$2::uuid,$3::text,$4::integer,n.id,n.type,n.label,n.region,n.visible,n.place-1
  FROM unnest($5::text[],$6::text[],$7::text[],$8::text[],$9::boolean[]) WITH ORDINALITY n(id,type,label,region,visible,place)
  ORDER BY n.place RETURNING component_key,node_id`,[at.tenant,at.page,at.variant,at.version,
  components.map(c=>c.id),components.map(c=>c.type),components.map(c=>c.label),
  components.map(c=>c.region??'main'),components.map(c=>c.visible!==false)]);
 const nodes=new Map(inserted.rows.map(row=>[row.component_key,row.node_id]));
 const {ids,paths,kinds,texts,places}=settingRows(components);
 const names=[...new Set(paths)].sort();
 // Only names nobody used before are written; sorted, so two saves never wait for each other in a circle.
 await client.query(`INSERT INTO md_page_property_names(property_path)
  SELECT w.path FROM unnest($1::text[]) w(path)
  WHERE NOT EXISTS(SELECT 1 FROM md_page_property_names n WHERE n.property_path=w.path)
  ORDER BY 1 ON CONFLICT(property_path) DO NOTHING`,[names]);
 await client.query(`INSERT INTO md_page_layout_property_values(node_id,name_id,place,value_kind,value_text)
  SELECT v.node,n.name_id,v.place,v.kind::"char",v.value
  FROM unnest($1::integer[],$2::text[],$3::smallint[],$4::text[],$5::text[]) v(node,path,place,kind,value)
  JOIN md_page_property_names n ON n.property_path=v.path ORDER BY v.node,v.place`,
  [ids.map(id=>nodes.get(String(id))),paths,places,kinds.map(kind=>PROPERTY_KIND_CODES[kind]),texts]);
}
