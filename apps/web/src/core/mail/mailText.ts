/** The bare addresses of a From/To/Cc line, without the names. */
export function addressesIn(value:string){
 return value.match(/[^\s<>,;"']+@[^\s<>,;"']+/g)??[];
}
/** A designed mail, shut in its own frame: no scripts, no forms, and nothing loaded from outside until asked. */
export function mailPage(html:string,pictures:boolean){
 return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; font-src data:; img-src data:'
  +(pictures?' https:':'')+'"><meta name="referrer" content="no-referrer"><base target="_blank"><style>body{margin:12px;font:14px/1.6 Arial,sans-serif;color:#202124;overflow-wrap:anywhere}img{max-width:100%;height:auto}</style>'+html;
}
export const hasOutsidePictures=(html:string)=>/(?:src|background)\s*=\s*["']?\s*https?:|url\(\s*["']?https?:/i.test(html);
