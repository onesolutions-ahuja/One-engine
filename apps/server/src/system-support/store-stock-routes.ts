import type {Express,NextFunction,Request,Response} from 'express';
import type {RbacEngine} from '../system-files/rbac-engine.js';
import type {SqlPersistence} from '../system-files/sql-persistence.js';
import {objectNativeFields} from '../system-files/object-save-setup.js';
import {nativeTableSql,nativeTypedValueSql,nativeValueSql,type NativeFieldsMetadata} from '../system-files/native-object-query.js';

type Actor={tenant_id:string;user_id:string};
type AuthRequest=Request&{actor?:Actor};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const route=(fn:(req:AuthRequest,res:Response)=>Promise<void>)=>
 (req:Request,res:Response,next:NextFunction)=>{void fn(req as AuthRequest,res).catch(next);};

/**
 * OneTill stock per store: the Product roll-ups, split by Location.
 *
 * stock(store S) = Opening Stock (only for the default store) + Purchased Qty + Adjusted Qty
 * - Sold Qty, each sum taken over the lines of store S with exactly the roll-ups' own filters:
 *  - Purchased Qty: SUM PurchaseLine.Quantity (Purchase.Location = S)
 *  - Adjusted Qty: SUM StockAdjustment.Quantity (StockAdjustment.Location = S)
 *  - Sold Qty: SUM InvoiceLine.Quantity where LineType is blank, "Sale" or "Return"
 *    (Invoice.Location = S); a return line is negative, so it adds stock back.
 * The default store is the first active Location by Name; a line with no Location counts to it.
 * Lookup values are compared as text (native storage keeps a lookup as uuid or as text).
 */
export function registerStoreStockRoutes(app:Express,db:SqlPersistence,rbac:RbacEngine){
 app.get('/api/onetill/store-stock',route(async(req,res)=>{
  const actor=req.actor;
  if(!actor?.tenant_id||!actor?.user_id)throw Error('Authenticated tenant required');
  // Signed in, and allowed to read Product (the catalogue these figures belong to).
  await rbac.require(actor.tenant_id,actor.user_id,'Product','read');
  const location=typeof req.query.location==='string'?req.query.location.trim():'';
  if(location&&!uuid.test(location))throw Error('Invalid Location');
  res.setHeader('Cache-Control', 'private, no-store');

  const native=async(objectApi:string):Promise<NativeFieldsMetadata|null>=>{
   try{return await objectNativeFields(db,actor.tenant_id,objectApi);}
   catch(error){
    // An Object with no native table has no records: the answer is then an empty stock map.
    if(error instanceof Error&&error.message==='Object has no native table')return null;
    throw error;
   }
  };
  const [product,purchase,purchaseLine,adjustment,invoice,invoiceLine,store]=await Promise.all(
   ['Product','Purchase','PurchaseLine','StockAdjustment','Invoice','InvoiceLine','Location'].map(native));
  if(!product||!purchase||!purchaseLine||!adjustment||!invoice||!invoiceLine||!store){
   res.json({stock:{}});
   return;
  }

  const ref=(meta:NativeFieldsMetadata,fieldApi:string,alias:string)=>nativeValueSql(meta,fieldApi,alias,true);
  const num=(meta:NativeFieldsMetadata,fieldApi:string,alias:string)=>nativeTypedValueSql(meta,fieldApi,'numeric',alias);
  const bool=(meta:NativeFieldsMetadata,fieldApi:string,alias:string)=>nativeTypedValueSql(meta,fieldApi,'boolean',alias);
  const text=(meta:NativeFieldsMetadata,fieldApi:string,alias:string)=>nativeValueSql(meta,fieldApi,alias);
  const pTable=nativeTableSql(product),puTable=nativeTableSql(purchase),plTable=nativeTableSql(purchaseLine);
  const aTable=nativeTableSql(adjustment),ivTable=nativeTableSql(invoice),ilTable=nativeTableSql(invoiceLine);
  const lTable=nativeTableSql(store);

  if(location){
   const found=await db.query(
    `SELECT 1 FROM ${lTable} l WHERE l.tenant_id=$1 AND l.id::text=$2 AND NOT l.is_deleted`,
    [actor.tenant_id,location]);
   if(!found.rows.length)throw Error('Unknown Location');
  }

  const {rows}=await db.query<{product:string;stock:number}>(`
   WITH d AS (
    SELECT l.id::text AS id FROM ${lTable} l
    WHERE l.tenant_id=$1 AND NOT l.is_deleted AND COALESCE(${bool(store,'Active','l')},true)
    ORDER BY ${text(store,'Name','l')}, l.id LIMIT 1
   ),
   w AS (SELECT COALESCE($2::text,(SELECT id FROM d)) AS id),
   purchased AS (
    SELECT ${ref(purchaseLine,'Product','pl')} AS product,
      COALESCE(${ref(purchase,'Location','pu')},d.id) AS store,
      SUM(${num(purchaseLine,'Quantity','pl')}) AS qty
    FROM ${plTable} pl
    LEFT JOIN ${puTable} pu ON pu.tenant_id=pl.tenant_id AND pu.id::text=${ref(purchaseLine,'Purchase','pl')}
    LEFT JOIN d ON true
    WHERE pl.tenant_id=$1 AND NOT pl.is_deleted
    GROUP BY 1,2
   ),
   adjusted AS (
    SELECT ${ref(adjustment,'Product','a')} AS product,
      COALESCE(${ref(adjustment,'Location','a')},d.id) AS store,
      SUM(${num(adjustment,'Quantity','a')}) AS qty
    FROM ${aTable} a
    LEFT JOIN d ON true
    WHERE a.tenant_id=$1 AND NOT a.is_deleted
    GROUP BY 1,2
   ),
   sold AS (
    SELECT ${ref(invoiceLine,'Product','il')} AS product,
      COALESCE(${ref(invoice,'Location','iv')},d.id) AS store,
      SUM(${num(invoiceLine,'Quantity','il')}) AS qty
    FROM ${ilTable} il
    LEFT JOIN ${ivTable} iv ON iv.tenant_id=il.tenant_id AND iv.id::text=${ref(invoiceLine,'Invoice','il')}
    LEFT JOIN d ON true
    WHERE il.tenant_id=$1 AND NOT il.is_deleted
      AND (${text(invoiceLine,'LineType','il')} IS NULL OR ${text(invoiceLine,'LineType','il')} IN ('Sale','Return'))
    GROUP BY 1,2
   )
   SELECT pr.id::text AS product,
    (CASE WHEN w.id=(SELECT id FROM d) THEN COALESCE(${num(product,'OpeningStock','pr')},0) ELSE 0 END
     + COALESCE((SELECT SUM(p.qty) FROM purchased p WHERE p.product=pr.id::text AND p.store=w.id),0)
     + COALESCE((SELECT SUM(x.qty) FROM adjusted x WHERE x.product=pr.id::text AND x.store=w.id),0)
     - COALESCE((SELECT SUM(s.qty) FROM sold s WHERE s.product=pr.id::text AND s.store=w.id),0)
    )::float8 AS stock
   FROM ${pTable} pr
   LEFT JOIN w ON true
   WHERE pr.tenant_id=$1 AND NOT pr.is_deleted AND COALESCE(${bool(product,'TrackStock','pr')},false)
   ORDER BY pr.id
  `,[actor.tenant_id,location||null]);

  res.json({stock:Object.fromEntries(rows.map(row=>[row.product,Number(row.stock)]))});
 }));
}
