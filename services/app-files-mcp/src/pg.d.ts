// Narrow runtime contract for the installed pg driver (the repo does not install @types/pg;
// apps/server declares the same small surface in system-support/pg-driver.d.ts).
declare module 'pg' {
  export interface QueryResultRow {
    [column: string]: unknown;
  }
  export interface QueryResult<T extends QueryResultRow> {
    rows: T[];
    rowCount: number | null;
  }
  export class PoolClient {
    query<T extends QueryResultRow = QueryResultRow>(statement: string, params?: unknown[]): Promise<QueryResult<T>>;
    release(destroy?: boolean | Error): void;
  }
  export class Pool {
    constructor(options: {connectionString?: string; max?: number; application_name?: string; [key: string]: unknown});
    query<T extends QueryResultRow = QueryResultRow>(statement: string, params?: unknown[]): Promise<QueryResult<T>>;
    connect(): Promise<PoolClient>;
    end(): Promise<void>;
  }
}
