/** data/index.ts of a converted app: the one module a page imports. */
export const INDEX=`/**
 * The one place a page talks to the server: records, the values reads filter on, writes,
 * the session, actions, screens and the live stream, each in its own file.
 */
export * from './auth';
export * from './records';
export * from './queries';
export * from './values';
export * from './writes';
export * from './actions';
export * from './screens';
export * from './dialog';
export * from './popup';
export * from './live';
`;
