import {readFileSync,existsSync} from 'node:fs';

/**
 * An SQL migration as tests knew it. The old per-feature migrations were merged into the
 * 20261107 core baseline, which keeps each one between "-- BEGIN/END ORIGINAL MIGRATION <name>"
 * lines: tests read that section (a file that still exists is read as it is).
 */
const folder=new URL('../../../server/src/system-support/migrations/',import.meta.url);
export function originalMigration(name){
 const direct=new URL(name,folder);
 if(existsSync(direct))return readFileSync(direct,'utf8');
 const all=readFileSync(new URL('20261107-core-baseline.sql',folder),'utf8');
 const start=all.indexOf('-- BEGIN ORIGINAL MIGRATION '+name);
 if(start<0)throw Error('Migration not found in the baseline: '+name);
 const end=all.indexOf('-- END ORIGINAL MIGRATION '+name,start);
 return all.slice(start,end<0?undefined:end);
}
