/** Small pieces the page runtime needs from the compiler, kept apart so the runtime does not
 * download the compiler itself (it runs only when a page is published). */
export const PURE_ACTION_FUNCTIONS:ReadonlySet<string>=new Set(['IF','AND','OR','NOT','ROUND','ROUNDUP','ROUNDDOWN','ABS','MIN','MAX',
 'TEXT','VALUE','LEN','UPPER','LOWER','TRIM','CONCAT','CONCATENATE','LEFT','RIGHT','MID','ISBLANK',
 'BLANKVALUE','NULLVALUE','IFERROR','MOD','RANDBETWEEN','INT','FLOOR','CEILING','SUBSTITUTE','FIND','CONTAINS','BEGINS']);

export function filtersByDevice(filters:unknown):boolean{
 if(filters===undefined||filters===null)return false;
 const text=typeof filters==='string'?filters:JSON.stringify(filters);
 return /@ThisPage\.Device\.MirrorKey\b/i.test(text);
}
