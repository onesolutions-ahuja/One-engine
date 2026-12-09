/** data/queries.ts of a converted app: the one-off reads a page's code makes. */
export const QUERIES=`/**
 * The one-off reads a page's code makes: a list, one record, how many match, a total - each
 * filtered and counted by the server.
 */
import { request } from './auth';
import { filtersFor, PAGE, queryOf } from './records';
import type { ListPage, Row, Where } from './records';
import { criteriaFilters, resolvedFilters } from './values';
import { flushWrites } from './writes';


/** One read of an object: its rows and how many match in all (the server counts). */
export async function read(object: string, criteria: Where, limit: number): Promise<{ rows: Row[]; total: number }> {
  await flushWrites();
  const filters = await resolvedFilters(criteriaFilters(criteria));
  const answer = (await request('/records/' + encodeURIComponent(object) + '?' + queryOf(filters, limit))) as ListPage | undefined;
  const found = answer && Array.isArray(answer.records) ? answer.records : [];
  return { rows: found, total: Number(answer?.total ?? found.length) };
}

/** The first page of the rows that match. */
export async function list(object: string, criteria: Where = {}): Promise<Row[]> {
  return (await read(object, criteria, PAGE)).rows;
}

/** The first row that matches, or undefined. */
export async function getRecord(object: string, criteria: Where = {}): Promise<Row | undefined> {
  return (await read(object, criteria, 1)).rows[0];
}

/** How many match: the list's own total, counted by the server. */
export async function count(object: string, criteria: Where = {}): Promise<number> {
  return (await read(object, criteria, 1)).total;
}

/** The total of one field, worked out by the database (no rows are loaded here). */
export async function sum(object: string, field: string, criteria: Where = {}): Promise<number> {
  await flushWrites();
  const target = '/records/' + encodeURIComponent(object);
  const filters = await resolvedFilters(criteriaFilters(criteria));
  const answer = (filters.length
    ? await request(target + '/aggregate?field=' + encodeURIComponent(field) + '&filters=' + filtersFor(filters))
    : await request(target + '/typed-aggregate/' + encodeURIComponent(field))) as
    { sum?: number | string | null } | undefined;
  const total = Number(answer?.sum ?? 0);
  return Number.isFinite(total) ? total : 0;
}
`;
