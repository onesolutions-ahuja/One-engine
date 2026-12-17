/** quidtill was renamed from SMARTTILL (all lowercase now); old saved references still resolve. */
export const renamedAppId=(appId:string):string=>appId.toLowerCase()==='smarttill'?'quidtill':appId;

/** Pure short app entry resolver used by the shared router and Node tests.
 * This only resolves an app name; tenant licence and RBAC are server-enforced.
 */
export function shortAppEntry(pathname: string): string | null {
  const segments=pathname.split('/').filter(Boolean);
  if(segments.length!==1)return null;
  const slug=segments[0];
  // Case-insensitive: /Quidtill and /SMARTTILL (typed, bookmarked, old links) open
  // the same app as /quidtill; reserved words stay reserved in any casing.
  if(!/^[A-Za-z][A-Za-z0-9]*$/.test(slug) ||
    ['login','logout','oauth','api','une','index','s'].includes(slug.toLowerCase()))return null;
  // quidtill is all lowercase, ID included; its old address still opens it.
  if(slug.toLowerCase()==='quidtill'||slug.toLowerCase()==='smarttill')return 'quidtill';
  return slug[0].toUpperCase()+slug.slice(1);
}
