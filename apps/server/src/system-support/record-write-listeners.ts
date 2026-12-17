import type {PoolClient} from 'pg';
/** Told of every record write (tenant, Object), before it commits (record-engine lockObjectForWrite).
 * For small caches only: a listener must be quick and never throw. */
export const recordWriteListeners=new Set<(tenantId:string,objectApi:string)=>void>();
/** Asked before every record write, inside its transaction; a guard that throws stops the save. */
export type RecordWriteGuard=(client:PoolClient,tenantId:string,objectApi:string)=>Promise<void>;
export const recordWriteGuards=new Set<RecordWriteGuard>();
/** Told after a record of one Object was saved, inside its transaction (throwing undoes the save).
 * An Object with a saved hook is always saved one record at a time. */
export type RecordSavedHook=(client:PoolClient,tenantId:string,recordId:string,values:Readonly<Record<string,unknown>>)=>Promise<void>;
export const recordSavedHooks=new Map<string,RecordSavedHook>();
