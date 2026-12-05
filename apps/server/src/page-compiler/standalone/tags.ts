/**
 * The exported app is plain React: every Une component becomes an ordinary element.
 * Nothing here imports '@une/ui': a Button is <button>, a Text is <span>, a Card Grid
 * is a mapped <div> grid, and so on. A component type with no mapping becomes <div>
 * (still plain React), so a new component can never break an export.
 */
export type DomTag={
 /** The element written in the .tsx. */
 tag:string;
 /** The Une properties whose text is the element's child, not an attribute (a button's caption). */
 text?:readonly string[];
 /** Une property -> DOM attribute (imageSource -> src). */
 attrs?:Record<string,string>;
 /** The element takes no children: <img />, <input />. */
 empty?:boolean;
};

/** Attributes every element has, whatever its tag. */
const UNIVERSAL=new Set(['id','name','title','role','tabIndex']);
/** The attributes each element really has: anything else is written as data-…, so React
 * never receives a prop the element does not accept (placeholder on a <span>, say). */
const NATIVE:Record<string,readonly string[]>={input:['type','value','placeholder','disabled','checked',
 'readOnly','min','max','step','autoComplete','inputMode','maxLength','required'],
 select:['value','disabled','multiple','required'],textarea:['value','placeholder','disabled','readOnly','rows',
 'maxLength'],button:['type','disabled'],img:['src','alt','width','height'],a:['href','target','rel'],
 video:['src','controls','autoPlay','loop','muted'],form:['action','method'],label:['htmlFor']};

/** Every component library (apps/web/src/component-libraries) and the element it becomes.
 * The standalone coverage test reads this map: a library with no entry here has no plain
 * version. */
export const PLAIN_COMPONENTS:Record<string,DomTag>={
 container:{tag:'div'},button:{tag:'button',text:['caption','label','text']},
 // A Text keeps its words in label (Page Builder); older pages used textSource / text.
 text:{tag:'span',text:['label','textSource','text']},
 label:{tag:'label',text:['label','text']},image:{tag:'img',empty:true,attrs:{imageSource:'src'}},
 icon:{tag:'span',attrs:{iconName:'data-icon'}},textbox:{tag:'input',empty:true},
 toggle:{tag:'input',empty:true,attrs:{checked:'checked'}},selector:{tag:'select'},
 lookup:{tag:'select'},search:{tag:'input',empty:true},tabs:{tag:'nav'},
 multipage:{tag:'section'},card_grid:{tag:'div'},table:{tag:'table'},chart:{tag:'figure'},
 video:{tag:'video'},qr:{tag:'div'},numpad:{tag:'div'},keyboard:{tag:'div'},dock:{tag:'nav'},
 navigation:{tag:'nav'},calendar:{tag:'div'},cart:{tag:'section'},line_items:{tag:'table'},
 ticket_board:{tag:'div'},profile_grid:{tag:'div'},id_card:{tag:'div'},paired_screens:{tag:'div'},
 spacemap:{tag:'div'}
};

/** "Custom:smart_card_grid" -> "card_grid" (the part the map is keyed by). */
export function baseType(type:string):string{
 return String(type??'').replace(/^[^:]*:/,'').replace(/^smart_/,'').toLowerCase();
}

export function domTag(type:string):DomTag{
 const base=baseType(type);
 return Object.prototype.hasOwnProperty.call(PLAIN_COMPONENTS,base)?PLAIN_COMPONENTS[base]:{tag:'div'};
}

/** Une property -> the attribute it is written as: src for an image, data-… for the rest. */
export function attributeFor(prop:string,tag:DomTag):string{
 const mapped=tag.attrs?.[prop];
 if(mapped)return mapped;
 if(UNIVERSAL.has(prop)||NATIVE[tag.tag]?.includes(prop))return prop;
 return 'data-'+prop.replace(/([a-z0-9])([A-Z])/g,'$1-$2').toLowerCase();
}

/** A property whose value is TRUE/FALSE in the browser, not text. */
export const isBooleanAttribute=(prop:string):boolean=>
 prop==='disabled'||prop==='checked'||prop==='readOnly'||prop==='required'||prop==='multiple'||prop==='muted';

/** A text property of this element? Its value is written inside the element, not as a prop. */
export const isTextProperty=(prop:string,tag:DomTag):boolean=>Boolean(tag.text?.includes(prop));
