/**
 * Code stays open when another page is picked in the Code tree (VB6: the project's next code
 * window opens). Page Builder loads the other page afresh, so the request is kept here until
 * that page's editor starts.
 */
type CodeTarget={componentId:string;event?:string};
let pending:{page:string;target:CodeTarget}|null=null;

export function openCodeOnPage(page:string,target:CodeTarget):void{pending={page,target};}
/** The code to show on this page when it opens (once). */
export function takeCodeOnPage(page:string):CodeTarget|null{
 if(!pending||pending.page!==page)return null;
 const {target}=pending;
 pending=null;
 return target;
}
