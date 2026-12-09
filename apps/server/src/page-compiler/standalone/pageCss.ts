/**
 * One stylesheet per page, written the way a person would keep it:
 *
 *  - every selector once: two rules for `.pay-button` are one rule, the later value of a
 *    property winning as it did in the cascade;
 *  - a colour, a radius, a font size, a weight or a space that is a value of the theme is the
 *    theme's variable (`#ffffff` -> `var(--color-surface)`);
 *  - a colour written twice or more is a variable of the page (`--billing-color-1`), declared
 *    once at the top.
 */

type Rule={selector:string;body:Map<string,string>}|{raw:string};

/** The theme's variables, by the kind of property they are for: value -> variable. */
export type ThemeValues=Map<string,Map<string,string>>;

/** The kind of value a property takes, as the theme groups its variables. */
function kindOf(property:string):string|null{
 if(/(^|-)color$|^background$|^background-color$|^border(-(top|right|bottom|left))?-color$|^fill$|^stroke$|^outline-color$/.test(property))return 'color';
 if(/^border(-(top|bottom)-(left|right))?-radius$/.test(property))return 'radius';
 if(property==='font-size')return 'font-size';
 if(property==='font-weight')return 'font-weight';
 if(/^(gap|row-gap|column-gap|padding|margin)(-(top|right|bottom|left))?$/.test(property))return 'space';
 return null;
}

/** theme.css -> its plain values by kind (`color` -> `#ffffff` -> `--color-surface`). */
export function themeValues(themeCss:string):ThemeValues{
 const out:ThemeValues=new Map();
 for(const match of String(themeCss??'').matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/g)){
  const name=match[1]!,value=match[2]!.trim().toLowerCase();
  const kind=name.startsWith('color-')?'color':name.startsWith('radius-')?'radius'
   :name.startsWith('font-size-')?'font-size':name.startsWith('font-weight-')?'font-weight'
    :name.startsWith('space-')?'space':null;
  if(!kind||/var\(|color-mix/.test(value))continue;
  const byValue=out.get(kind)??new Map<string,string>();
  // The first variable of a value is the one used (--color-surface before --color-surface-raised).
  if(!byValue.has(value))byValue.set(value,'--'+name);
  out.set(kind,byValue);
 }
 return out;
}

/** The rules of a stylesheet, in order; an at-rule or anything not a plain rule is kept whole. */
function parse(css:string):Rule[]{
 const rules:Rule[]=[];
 const text=String(css??'').replace(/\/\*[\s\S]*?\*\//g,'').replace(/^@import[^;]*;\s*$/gm,'');
 let at=0;
 while(at<text.length){
  const open=text.indexOf('{',at);
  if(open<0)break;
  const selector=text.slice(at,open).trim();
  let depth=0,close=open;
  for(;close<text.length;close++){
   if(text[close]==='{')depth++;
   else if(text[close]==='}'&&--depth===0)break;
  }
  const inner=text.slice(open+1,close);
  if(selector.startsWith('@')||inner.includes('{'))rules.push({raw:selector+' {'+inner+'}'});
  else if(selector){
   const body=new Map<string,string>();
   for(const declaration of inner.split(';')){
    const colon=declaration.indexOf(':');
    if(colon<0)continue;
    const property=declaration.slice(0,colon).trim(),value=declaration.slice(colon+1).trim();
    if(property&&value){body.delete(property);body.set(property,value);}
   }
   rules.push({selector:selector.replace(/\s+/g,' '),body});
  }
  at=close+1;
 }
 return rules;
}

const COLOR=/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g;

/**
 * The page's one stylesheet: its rules merged by selector, its theme values as variables, its
 * repeated colours as variables of the page. `comment` heads the file.
 */
/** A selector kept inside the page's root class (the root itself and :root stay as they are). */
const scoped=(selector:string,scope:string|undefined):string=>!scope?selector:selector.split(',')
 .map(part=>part.trim()).map(part=>part===scope||part.startsWith(scope+' ')||part.startsWith(scope+'.')
  ||part.startsWith(scope+':')||part.startsWith(':root')||part.startsWith('@')?part:scope+' '+part).join(', ');

export function pageStylesheet(input:{css:string;theme:ThemeValues;page:string;comment:string[];
 /** The page's own root class (.page-x): every rule is kept inside it, so two pages that use
  *  the same component name (a Clock on the till and on the customer display) never collide. */
 scope?:string}):string{
 const merged:Rule[]=[];
 const bySelector=new Map<string,Map<string,string>>();
 for(const rule of parse(input.css)){
  if('raw' in rule){merged.push(rule);continue;}
  const kept=bySelector.get(rule.selector);
  if(kept){for(const [property,value] of rule.body){kept.delete(property);kept.set(property,value);}continue;}
  bySelector.set(rule.selector,rule.body);
  merged.push(rule);
 }
 // A theme value is the theme's variable.
 for(const rule of merged){
  if('raw' in rule)continue;
  for(const [property,value] of rule.body){
   const kind=kindOf(property);
   const variable=kind?input.theme.get(kind)?.get(value.toLowerCase()):undefined;
   if(variable)rule.body.set(property,'var('+variable+')');
  }
 }
 // A colour written twice or more is a variable of the page.
 const counts=new Map<string,number>();
 for(const rule of merged)if(!('raw' in rule))for(const value of rule.body.values())
  for(const color of value.match(COLOR)??[])counts.set(color.toLowerCase(),(counts.get(color.toLowerCase())??0)+1);
 const prefix='--'+input.page.replace(/[^A-Za-z0-9]+/g,'-').replace(/^-|-$/g,'').toLowerCase()+'-color-';
 const names=new Map<string,string>();
 for(const [color,count] of counts)if(count>1)names.set(color,prefix+String(names.size+1));
 for(const rule of merged)if(!('raw' in rule))for(const [property,value] of rule.body)
  rule.body.set(property,value.replace(COLOR,color=>names.has(color.toLowerCase())?'var('+names.get(color.toLowerCase())+')':color));
 const lines=[...input.comment];
 if(names.size)lines.push('/* The colours this page uses more than once. */',':root {',
  ...[...names].map(([color,name])=>'  '+name+': '+color+';'),'}');
 for(const rule of merged){
  if('raw' in rule){lines.push(rule.raw);continue;}
  if(!rule.body.size)continue;
  lines.push(scoped(rule.selector,input.scope)+' { '+[...rule.body].map(([property,value])=>property+': '+value+';').join(' ')+' }');
 }
 return lines.join('\n')+'\n';
}
