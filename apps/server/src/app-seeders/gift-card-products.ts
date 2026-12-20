import type {PoolClient} from 'pg';
import {writeNativeValues} from '../system-files/native-values.js';
import type {RecordStoredValue} from '../system-files/record-value-write.js';
import {loadNativeFields,nativeTableSql,nativeValueSql,
 type NativeFieldsMetadata} from '../system-files/native-object-query.js';

export const GIFT_CARD_AMOUNTS=[10,20,50,100,200] as const;
export const GIFT_CARD_CATEGORY='Gift Cards';
export const giftCardProductsReceipt=(tenantId:string)=>'gift-card-products-v1:'+tenantId;

const base={value_text:null,reference_record_id:null,is_unique:false,case_sensitive:false};
const text=(value:string):RecordStoredValue=>({...base,value_text:value});
const number=(value:number):RecordStoredValue=>({...base,value_number:String(value)});
const flag=(value:boolean):RecordStoredValue=>({...base,value_boolean:value});
const reference=(value:string):RecordStoredValue=>({...base,reference_record_id:value});

async function createRecord(client:PoolClient,tenantId:string,objectApi:string,
 ownerId:string|undefined,values:Map<string,RecordStoredValue>):Promise<string>{
 const {rows}=await client.query<{id:string}>(`INSERT INTO md_records
  (tenant_id,object_api,record_type_id,owner_id,owner_queue_id,is_clone)
  VALUES($1,$2,NULL,$3,NULL,false) RETURNING id`,[tenantId,objectApi,ownerId??null]);
 await writeNativeValues(client,tenantId,objectApi,rows[0].id,values);
 return rows[0].id;
}

async function findByText(client:PoolClient,tenantId:string,objectApi:string,
 meta:NativeFieldsMetadata,field:string,value:string):Promise<string|null>{
 const {rows}=await client.query<{id:string}>(`SELECT r.id FROM md_records r
  JOIN ${nativeTableSql(meta)} nr ON nr.tenant_id=r.tenant_id AND nr.id=r.id
  WHERE r.tenant_id=$1 AND r.object_api=$2 AND r.is_deleted=false
   AND ${nativeValueSql(meta,field,'nr',true)}=$3 ORDER BY r.created_at,r.id LIMIT 1`,
  [tenantId,objectApi,value]);
 return rows[0]?.id??null;
}

/** Once per tenant, when a till app is installed: the "Gift Cards" category and one
 * sellable gift-card product per denomination (£10/20/50/100/200), so no tenant has
 * to create them. They are ordinary records the tenant can edit, hide or delete;
 * the receipt means a deleted one is never brought back on reinstall/upgrade.
 * An existing gift-card product at a denomination is kept as the tenant made it
 * (only put in the category when it has none). Apps without the till catalogue
 * fields wait: no receipt, so installing the till app later still seeds. */
export async function seedGiftCardProducts(client:PoolClient,tenantId:string,
 ownerId?:string):Promise<'seeded'|'done'|'waiting'>{
 const receipt=giftCardProductsReceipt(tenantId);
 if((await client.query('SELECT 1 FROM md_system_migrations WHERE version=$1',[receipt])).rowCount)
  return 'done';
 const native=await client.query<{object_api:string}>(`SELECT object_api FROM md_native_objects
  WHERE tenant_id=$1 AND object_api IN ('Product','ProductCategory')`,[tenantId]);
 if(native.rowCount!==2)return 'waiting';
 const product=await loadNativeFields(client,tenantId,'Product');
 const category=await loadNativeFields(client,tenantId,'ProductCategory');
 const needed=['Name','ItemType','Price','Category'];
 if(needed.some(field=>!product.fields.has(field))||!category.fields.has('Name'))
  return 'waiting';

 let categoryId=await findByText(client,tenantId,'ProductCategory',category,'Name',GIFT_CARD_CATEGORY);
 if(!categoryId){
  const values=new Map<string,RecordStoredValue>([['Name',text(GIFT_CARD_CATEGORY)]]);
  if(category.fields.has('Active'))values.set('Active',flag(true));
  if(category.fields.has('AvailableOnPOS'))values.set('AvailableOnPOS',flag(true));
  if(category.fields.has('AvailableOnKiosk'))values.set('AvailableOnKiosk',flag(false));
  if(category.fields.has('AvailableOnline'))values.set('AvailableOnline',flag(false));
  if(category.fields.has('SortOrder'))values.set('SortOrder',number(999));
  categoryId=await createRecord(client,tenantId,'ProductCategory',ownerId,values);
 }

 for(const amount of GIFT_CARD_AMOUNTS){
  const {rows:existing}=await client.query<{id:string;category:string|null}>(`SELECT r.id,
    ${nativeValueSql(product,'Category','nr',true)} AS category
   FROM md_records r JOIN ${nativeTableSql(product)} nr
    ON nr.tenant_id=r.tenant_id AND nr.id=r.id
   WHERE r.tenant_id=$1 AND r.object_api='Product' AND r.is_deleted=false
    AND ${nativeValueSql(product,'ItemType','nr',true)}='Gift card'
    AND ${nativeValueSql(product,'Price','nr')}=$2
   ORDER BY r.created_at,r.id LIMIT 1`,[tenantId,amount]);
  if(existing[0]){
   if(!existing[0].category)
    await writeNativeValues(client,tenantId,'Product',existing[0].id,
     new Map([['Category',reference(categoryId)]]));
   continue;
  }
  const values=new Map<string,RecordStoredValue>([
   ['Name',text('Gift card £'+amount)],
   ['ItemType',text('Gift card')],
   ['Price',number(amount)],
   ['Category',reference(categoryId)],
  ]);
  if(product.fields.has('GiftCardValue'))values.set('GiftCardValue',number(amount));
  if(product.fields.has('VatRate'))values.set('VatRate',text('0'));
  if(product.fields.has('Active'))values.set('Active',flag(true));
  if(product.fields.has('AvailableOnPOS'))values.set('AvailableOnPOS',flag(true));
  if(product.fields.has('AvailableOnKiosk'))values.set('AvailableOnKiosk',flag(false));
  if(product.fields.has('AvailableOnline'))values.set('AvailableOnline',flag(false));
  if(product.fields.has('VariablePrice'))values.set('VariablePrice',flag(false));
  if(product.fields.has('SellByWeight'))values.set('SellByWeight',flag(false));
  if(product.fields.has('SortOrder'))values.set('SortOrder',number(amount));
  await createRecord(client,tenantId,'Product',ownerId,values);
 }
 await client.query(`INSERT INTO md_system_migrations(version,checksum) VALUES($1,'tenant')
  ON CONFLICT(version) DO NOTHING`,[receipt]);
 return 'seeded';
}
