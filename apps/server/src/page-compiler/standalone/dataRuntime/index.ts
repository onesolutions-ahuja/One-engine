/**
 * data/ of a converted app: the one place its pages talk to the server, one file per concern
 * and an index the pages import as "../../data".
 */
import {ACTIONS} from './actions.js';
import {AUTH} from './auth.js';
import {LIVE} from './live.js';
import {QUERIES} from './queries.js';
import {RECORDS} from './records.js';
import {SCREENS} from './screens.js';
import {DIALOG} from './dialog.js';
import {POPUP} from './popup.js';
import {VALUES} from './values.js';
import {WRITES} from './writes.js';
import {INDEX} from './index-file.js';

export const DATA_FILES:ReadonlyArray<{path:string;content:string}>=[
 {path:'data/index.ts',content:INDEX},
 {path:'data/auth.ts',content:AUTH},
 {path:'data/records.ts',content:RECORDS},
 {path:'data/queries.ts',content:QUERIES},
 {path:'data/values.ts',content:VALUES},
 {path:'data/writes.ts',content:WRITES},
 {path:'data/actions.ts',content:ACTIONS},
 {path:'data/screens.ts',content:SCREENS},
 {path:'data/dialog.ts',content:DIALOG},
 {path:'data/popup.ts',content:POPUP},
 {path:'data/live.ts',content:LIVE},
];
