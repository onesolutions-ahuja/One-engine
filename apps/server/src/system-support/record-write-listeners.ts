/** Told of every record write (tenant, Object), before it commits (record-engine lockObjectForWrite).
 * For small caches only: a listener must be quick and never throw. */
export const recordWriteListeners=new Set<(tenantId:string,objectApi:string)=>void>();
