import {useState,useRef,useEffect,useLayoutEffect,type ChangeEvent,type CSSProperties,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {AlignLeft,AlignCenter,AlignRight,Bold,WrapText,ArrowLeftRight,ArrowUpDown,ImagePlus,SlidersHorizontal,Eye,EyeOff,ChevronDown,Plus,X,
  PaintBucket,SquareDashed,Copy,Shapes,PanelTop,Baseline,ALargeSmall,MoveHorizontal,MoveVertical,Scan,Columns2,Image as ImageIcon,Crop,LayoutGrid,Hash,Star} from 'lucide-react';
import {RibbonTextSizeIcon,RibbonCornerRadiusIcon} from './SmartRibbonIcons';
import {FONT_CHOICES,isTextArea,partFonts} from '../../components/Properties/fontChoices';
import type {ObjectMetadata} from '../../metadata/Definitions/metadata';
import type {BuilderRibbonProperty,BuilderTab,Design2Slot,Design2SlotRule} from './builderPropertyInventory';
import {HIDDEN_RIBBON_PROPERTY_KEYS,hasDesign2LayoutEquivalent} from './layoutRibbonVisibility';
import RibbonColorPalette from './RibbonColorPalette';
import {gradientKeyOf,isFillPropertyKey} from '../../../component-libraries/smart/shared/fillGradient.mjs';
import {uploadTenantImageFile} from '../ComponentProperties/TenantMediaPicker';
import {scopedFieldRule,type ScopedFieldFilter} from '../../pages/PageRuntime/fieldScopedRecordFilters';
import RecordFilterEditor from '../../../component-libraries/shared/primitives/RecordFilterEditor/RecordFilterEditor';
import SmartFormulaField from './SmartFormulaField';
import {bindingDisplayLabel,readCanvasBinding,writeCanvasBinding,type CanvasBindingTarget} from './canvasDataBindingTargets';
import {validateRecordFilterFormula} from '../../pages/PageRuntime/recordFilterFormula';
import {sessionCollectionFields} from '../../pages/PageRuntime/pageCollectionListBinding';
import {pageStateChoices} from './pageStateChoices';
import {namedCollectionName,namedCollectionNames} from '../../pages/PageRuntime/pageCollectionSession';
import {formulaCollectionReferenceKey} from '../../../../../server/src/expression-engine/FormulaCollection.js';
import SmartIconDropdown from './SmartIconDropdown';
import Design2IconDropdown from './Design2IconDropdown';
import SmartMultiSelect from './SmartMultiSelect';
import SmartIconGallery from './SmartIconGallery';
import Design2CanvasActions from './Design2CanvasActions';
import BuilderNumberInput from './BuilderNumberInput';
import {renderedPartNumber} from './ribbonRenderedValue';
import {smartTabsHaveDataSource} from './smartTabsCountSource';
import type {ArrangeRibbonProps} from './ArrangeRibbon';
import './SmartRibbon.css';
import './SmartRibbonApprovedThreeRow.css';
import './SmartRibbonDataFormula.css';
import './SmartRibbonDesign2.css';
type Position={x:number;y:number;width:number;height:number};
type Props={tab:BuilderTab;api:string;definitions:readonly BuilderRibbonProperty[];properties:Record<string,unknown>;
 onChange:(next:Record<string,unknown>,editedKeys?:readonly string[])=>void;objects:readonly ObjectMetadata[];pageObjectApiName?:string;
 position?:Position;onPositionChange?:(next:Position,editedFields?:readonly (keyof Position)[])=>void;layoutMode:string;
 /** For grouped/multiple components, expose only the intersection of SQL properties. */
 sharedPropertyIds?:readonly string[];mixedPropertyIds?:readonly string[];selectedApis?:readonly string[];
 pageComponents?:readonly {id:string;properties:Record<string,unknown>}[];componentId?:string;
 canvasBinding?:CanvasBindingTarget|null;
 design2Slots?:readonly Design2Slot[];design2SlotRules?:readonly Design2SlotRule[];componentVisible?:boolean;
 onVisibleChange?:(visible:boolean)=>void;
 design2Arrange?:ArrangeRibbonProps;
 inspectorSection?:string|null;
 onInspectorSectionChange?:(section:string|null)=>void;
 openDesignSection?:string|null;onToggleDesignSection?:(section:string)=>void;
 selectedCartColumn?:number|null;
 /** Pick a Cart column from the Part > Number chips (same state a canvas column click sets). */
 onSelectCartColumn?:(column:number|null)=>void;
 /** Data only: 'formulaBar' renders just the Formula Bar (topbar); 'source' just the
  * Source object selectors (end of Design). Both reuse this single Data engine. */
 part?:'formulaBar'|'source'|'designTail';
 /** New property panel: SmartRibbon supplies only the property data (values, writes,
  * enabled rules, parts); the panel draws everything itself. */
 renderPanel?:(model:PropertyPanelModel)=>ReactNode;};
export type PropertyState={id:string;label:string;kind:string;enabled:boolean;value:unknown;
 options:readonly string[];write:(value:unknown)=>void;min?:number;max?:number;
 /** Fill properties only: saved gradient companion and its writer (see fillGradient.mjs). */
 gradient?:string|null;writeGradient?:(colour:string,gradient:string|null)=>void};
export type PropertyPanelModel={
 kind:'design';api:string;
 parts:string[];activePart:string;choosePart:(area:string)=>void;
 cartColumn:number|null;chooseCartColumn:(column:number)=>void;
 slot:(area:string,slotKey:string)=>PropertyState|null;
 areaExtras:(area:string)=>PropertyState[];
 more:PropertyState[];featureGroups:{name:string;items:PropertyState[]}[];
 /** Conditional formatting (only a component that has colourFormula / borderFormula, i.e. Space Map). */
 conditional:{fill:PropertyState|null;border:PropertyState|null;objectName:string;
  fields:{apiName:string;label:string}[];write:(values:Record<string,string>)=>void}|null;
 padding:PropertyState|null;gap:PropertyState|null;count:{options:{key:string;label:string}[];key:string;choose:(key:string)=>void;state:PropertyState|null};
 font:{show:boolean;value:string;choose:(key:string)=>void};
 position:{x?:number;y?:number;width?:number;height?:number;set?:(field:'x'|'y'|'width'|'height',value:number)=>void};
 visible:{shown:boolean;set?:(shown:boolean)=>void};
 arrange?:ArrangeRibbonProps;
}|{
 kind:'source';api:string;objects:readonly ObjectMetadata[];
 entries:{index:number;state:PropertyState}[];canAdd:boolean;add:()=>void;remove:(index:number)=>void;
};
const weekdays=[['sun','Sun'],['mon','Mon'],['tue','Tue'],['wed','Wed'],['thu','Thu'],['fri','Fri'],['sat','Sat']] as const;
const fallback=(value:unknown)=>typeof value==='string'?value:'';
const cartSummaryLabels:Record<string,{key:string;slot:string}>={
 subtotalValue:{key:'subtotalLabel',slot:'Summary 1'},
 totalValue:{key:'totalLabel',slot:'Summary 2'},
 taxValue:{key:'taxLabel',slot:'Summary 3'},
 discountValue:{key:'discountLabel',slot:'Summary 4'}
};
// Left/right side of buttons inside a row; also set by dragging the button on the canvas.
const partSidePropertyIds=['cardButtonPlacement','customButton1Placement','customButton2Placement',
 'customButton3Placement','customButton4Placement','qtyIncreasePlacement','qtyDecreasePlacement',
 // Smart Button icon side: left / top / right / bottom of the caption.
 'iconPlacement'];

/** Any "…Shape" setting whose choices are shapes (cart +/− buttons, custom buttons, table and
 * ticket row buttons…) uses the same shape gallery as a Button, never a short dropdown.
 * Settings named Shape with their own words (map seats, MultiPage tabs) keep their list. */
export function usesShapeGallery(p:{id:string;choices?:unknown}):boolean{
 if(!/Shape$/.test(p.id)||p.id==='shapeId'||p.id==='numpadKeyShape'||p.id==='footerShape')return false;
 const choices=Array.isArray(p.choices)?p.choices.map(String):[];
 return choices.length>0&&choices.every(choice=>choice.startsWith('shape:'));
}

/** Collection names on the page, worked out once per components array (the ribbon draws
 * several times per click; scanning every property of every component each time was slow). */
type PageCollectionIndex={ownName:Map<string,string|undefined>;any:boolean};
const pageCollectionIndexes=new WeakMap<readonly unknown[],PageCollectionIndex>();
function pageCollectionIndex(components:readonly {id:string;properties:Record<string,unknown>}[]):PageCollectionIndex{
 const cached=pageCollectionIndexes.get(components);
 if(cached)return cached;
 const ownName=new Map<string,string|undefined>();
 let any=false;
 for(const item of components){
  ownName.set(item.id,namedCollectionName(item.properties.collectionFormula));
  if(!any&&Object.values(item.properties).some(value=>namedCollectionNames(value).length>0))any=true;
 }
 const result={ownName,any};
 pageCollectionIndexes.set(components,result);
 return result;
}
/** First definition per id (same result as definitions.find(p=>p.id===id)), built once per list. */
const definitionIndexes=new WeakMap<readonly BuilderRibbonProperty[],Map<unknown,BuilderRibbonProperty>>();
function definitionById(definitions:readonly BuilderRibbonProperty[]):Map<unknown,BuilderRibbonProperty>{
 let index=definitionIndexes.get(definitions);
 if(!index){
  index=new Map();
  for(const item of definitions)if(!index.has(item.id))index.set(item.id,item);
  definitionIndexes.set(definitions,index);
 }
 return index;
}

export default function SmartRibbon({tab,api,definitions,properties,onChange,objects,pageObjectApiName='',position,onPositionChange,layoutMode,sharedPropertyIds,mixedPropertyIds,selectedApis,pageComponents=[],componentId='',canvasBinding=null,design2Slots=[],design2SlotRules=[],componentVisible=true,onVisibleChange,design2Arrange,inspectorSection,onInspectorSectionChange,openDesignSection,onToggleDesignSection,selectedCartColumn=null,onSelectCartColumn,part,renderPanel}:Props){
 const uploadInput=useRef<HTMLInputElement>(null);
 const [uploadBusy,setUploadBusy]=useState(false);
 const [uploadError,setUploadError]=useState('');
 const selectLocalImage=async(event:ChangeEvent<HTMLInputElement>)=>{
   const file=event.target.files?.[0];
   event.target.value='';
   if(!file)return;
   setUploadBusy(true);setUploadError('');
   try{
     const imageSource=await uploadTenantImageFile(file);
     onChange({...properties,imageSourceMode:'upload',imageSource},['imageSource']);
   }catch(reason){
     setUploadError(reason instanceof Error?reason.message:'Image upload failed');
   }finally{setUploadBusy(false);}
 };
 const stateOptions=pageStateChoices(pageComponents);
 const definitionIndex=definitionById(definitions);
 const pageCollections=pageCollectionIndex(pageComponents);
 const duplicateCollectionName=(()=>{
  const name=namedCollectionName(properties.collectionFormula);
  if(!name)return '';
  return pageComponents.some(item=>item.id!==componentId
   &&pageCollections.ownName.get(item.id)?.toLowerCase()===name.toLowerCase())
    ?'Duplicate collection name on this page: '+name:'';
 })();
 const validateCollection=(next:string):string|null=>{
  const names=namedCollectionNames(next);
  if(!names.length)return null;
  for(const name of names){
   const alias=formulaCollectionReferenceKey(name).toLowerCase();
   if(pageComponents.some(item=>item.id!==componentId&&Object.values(item.properties)
     .some(value=>namedCollectionNames(value).some(other=>
       formulaCollectionReferenceKey(other).toLowerCase()===alias))))
    return 'Duplicate Collection name: '+name;
  }
  if(/"(?:[^"]|"")*"\s*@([A-Za-z])/i.test(next))
   return 'Missing comma before the field reference';
  // Empty strings are valid explicit Field/Criteria placeholders.
  if(/,\s*(?:,|\))/.test(next))return 'Enter a value after the comma';
  return null;
 };

 const expandedInspector=inspectorSection===undefined?'Body':inspectorSection;
 const chooseInspectorSection=(section:string)=>onInspectorSectionChange?.(expandedInspector===section?null:section);
 // The Page Builder owns a single initially closed accordion. Canvas area
 // selection (inspectorSection) remains independent of this open-section state.
 const designSectionOpen=(section:string)=>openDesignSection===section;
 const toggleDesignSection=(section:string)=>onToggleDesignSection?.(section);
 const [countKey,setCountKey]=useState('cardsPerRow');
 // More properties: which number is picked in each numbered set (Button 1–5…). View state only.
 const [numberedPick,setNumberedPick]=useState<Record<string,number>>({});
 // Fixed panel sections start open; the chevron folds one away (view state only).
 const [foldedSections,setFoldedSections]=useState<Record<string,boolean>>({});
 const [filtersOpen,setFiltersOpen]=useState(false);
 const [filterTarget,setFilterTarget]=useState('Record');
 const [filterFieldId,setFilterFieldId]=useState<string|null>(null);
 const [selectedDataField,setSelectedDataField]=useState<string|null>('__record_filter__');
 const formulaInputHost=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{
  if(tab!=='Data'||canvasBinding?.componentId!==componentId||
    selectedDataField!==canvasBinding.propertyKey)return;
  formulaInputHost.current?.querySelector<HTMLInputElement>('.smart-formula input')?.focus();
 },[tab,componentId,selectedDataField,canvasBinding?.requestId]);
 const [daysOpen,setDaysOpen]=useState(false);
 const daysButton=useRef<HTMLButtonElement>(null);
 const daysMenu=useRef<HTMLDivElement>(null);
 const [daysPosition,setDaysPosition]=useState({top:0,left:0});
 useLayoutEffect(()=>{
  // Select the clicked Data binding before the Formula Bar paints or focuses.
  setDaysOpen(false);setFiltersOpen(false);
  setSelectedDataField(tab==='Data'&&canvasBinding?.componentId===componentId
   ?canvasBinding.propertyKey:'__record_filter__');
 },[tab,api,componentId,canvasBinding?.requestId]);
 useEffect(()=>{
   if(!filtersOpen)return;
   const close=(event:globalThis.KeyboardEvent)=>{if(event.key==='Escape')setFiltersOpen(false);};
   document.addEventListener('keydown',close);
   return()=>document.removeEventListener('keydown',close);
 },[filtersOpen]);
 useLayoutEffect(()=>{
   if(!daysOpen)return;
   const position=()=>{
     const rect=daysButton.current?.getBoundingClientRect();
     if(!rect){setDaysOpen(false);return;}
     setDaysPosition({top:Math.max(6,Math.min(rect.bottom+3,window.innerHeight-242)),
       left:Math.max(6,Math.min(rect.left,window.innerWidth-180))});
   };
   const outside=(event:PointerEvent)=>{
     const target=event.target as Node;
     if(!daysButton.current?.contains(target)&&!daysMenu.current?.contains(target))setDaysOpen(false);
   };
   const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')setDaysOpen(false);};
   position();
   window.addEventListener('resize',position);
   window.addEventListener('scroll',position,true);
   document.addEventListener('pointerdown',outside);
   document.addEventListener('keydown',escape);
   return()=>{
     window.removeEventListener('resize',position);
     window.removeEventListener('scroll',position,true);
     document.removeEventListener('pointerdown',outside);
     document.removeEventListener('keydown',escape);
   };
 },[daysOpen]);
 // Explicit selections only: the page object must not silently supply field suggestions.
 const sourceObjectKeys=Object.keys(properties).filter(key=>/^objectApiName(?:[2-9]|[1-9][0-9]+)?$/.test(key))
  .sort((a,b)=>(a==='objectApiName'?1:Number(a.slice(13)))-
    (b==='objectApiName'?1:Number(b.slice(13))));
 const sourceObjectNames=sourceObjectKeys
  .map(key=>fallback(properties[key])).filter((name,index,all)=>name&&all.indexOf(name)===index);
 const sourceCount=Math.min(100,Math.max(1,Number(properties.objectSourceCount)||1,
  ...sourceObjectKeys.filter(key=>fallback(properties[key])).map(key=>
    key==='objectApiName'?1:Number(key.slice(13)))));
 const sourceBaseProperty=definitions.find(item=>item.id==='objectApiName'&&item.tab==='Data');
 const additionalSourceProperty=definitions.find(item=>item.id==='objectApiName2'&&item.tab==='Data');
 const canAddSources=Boolean(additionalSourceProperty?.components.includes(api)&&
  (!sharedPropertyIds||sharedPropertyIds.includes('objectApiName2')));
 const sourceKey=(index:number)=>index===1?'objectApiName':'objectApiName'+index;
 const updateSourceCount=(next:number)=>onChange({...properties,objectSourceCount:next,
   [sourceKey(next)]:properties[sourceKey(next)]??''},['objectSourceCount',sourceKey(next)]);
 const removeSource=(index:number)=>{
  const next={...properties};
  const values=Array.from({length:sourceCount},(_,offset)=>fallback(properties[sourceKey(offset+1)]))
    .filter((_,offset)=>offset!==index-1);
  for(let n=1;n<=sourceCount;n++)delete next[sourceKey(n)];
  values.forEach((name,offset)=>{next[sourceKey(offset+1)]=name;});
  next.objectSourceCount=values.length;
  onChange(next,['objectSourceCount',...Array.from({length:sourceCount},(_,i)=>sourceKey(i+1))]);
 };
 const sourceObjects=objects.filter(item=>sourceObjectNames.includes(item.apiName))
  .sort((a,b)=>sourceObjectNames.indexOf(a.apiName)-sourceObjectNames.indexOf(b.apiName));
 const objectName=sourceObjectNames[0]??'';
 const object=objects.find(o=>o.apiName===objectName);
 const canFilterSessionCollection=pageCollections.any;
 const availableFilterFields=object?.fields??(canFilterSessionCollection?[...sessionCollectionFields]:[]);
 const update=(key:string,value:unknown)=>onChange({...properties,[key]:value},[key]);
 // Filter target comes from the originating button, not a second modal selector.
 const openFilters=(target:string,fieldId:string|null=null)=>{
  setFilterTarget(target);setFilterFieldId(fieldId);setFiltersOpen(true);
 };
 const storedFieldFilters=properties.dataFieldFilters;
 const fieldFilterRule=(id:string)=>scopedFieldRule(storedFieldFilters,id);
 const updateFieldFilter=(id:string,patch:Partial<ScopedFieldFilter>)=>{
   if(!/^[A-Za-z][A-Za-z0-9_]{0,127}$/.test(id))return;
   const existing=storedFieldFilters&&typeof storedFieldFilters==='object'&&!Array.isArray(storedFieldFilters)
     ?storedFieldFilters as Record<string,unknown>:{};
   const previous=fieldFilterRule(id)??{filters:[],filterLogic:'AND',filterFormula:''};
   onChange({...properties,dataFieldFilters:{...existing,[id]:{...previous,...patch}}},['dataFieldFilters']);
 };
 const filterCount=Array.isArray(properties.filters)?properties.filters.length:0;
 // Keep the global property inventory visible for every selected component.
 // Unsupported controls are disabled by the per-property `supported` check below.
 const compactDesign=true;
 // These components declare exactly their editable areas through SQL mapping rows.
 // Independent SQL-planned view over shared controls and persisted property keys.
 // A null property key displays the fallback glyph, always disabled.
 // SQL supplies the shared area order. Retired aliases cannot return from
 // an older cached catalog during rolling deployment.
 const retiredDesign2Areas=new Set(['Tabs','Card Grid',
   'Custom Button 1','Custom Button 2','Calendar']);
 // Keep the shared slot inventory intact for existing components. The
 // Numpad declares exactly its seven editable areas through SQL mapping rows.
 const design2Areas=[...new Map(design2Slots
   .filter(slot=>!retiredDesign2Areas.has(slot.area))
   .map(slot=>[slot.area,slot.areaOrder] as const)).entries()]
   .sort((a,b)=>a[1]-b[1]).map(([area])=>area);
 // Keep the shared area declaration stable; Card Body is an additional
 // selectable card-shell area, not a replacement for Body.
 if(['smart_card_grid','smart_id_card','smart_profile_grid'].includes(api)&&design2Areas.includes('Body')&&!design2Areas.includes('Card Body')){
   design2Areas.splice(design2Areas.indexOf('Body')+1,0,'Card Body');
 }
 // Focused/Others/Extras are not places on the canvas; they live in Others.
 const nonCanvasDesign2Areas=new Set(['Focused','Others','Extras']);
 const canvasDesign2Areas=design2Areas.filter(area=>!nonCanvasDesign2Areas.has(area));
 // Focused is chosen from the Part list like Body/Header (it is not a place on the canvas).
 const activeDesign2Area=expandedInspector&&(canvasDesign2Areas.includes(expandedInspector)||
   (expandedInspector==='Focused'&&design2Areas.includes('Focused')))?expandedInspector:'Body';
 const approvedMatrixAreas=new Set(design2SlotRules.map(rule=>rule.area));
 // A SINGLE, fixed Design scaffold for all sections and selected components.
 // Image placement and fill participate in the shared Position/Typography rows.
 // SQL still owns every semantic property binding and enabled/disabled rule.
 // Focused and Extras are canonical sections, not component-specific overlays.
 // Fixed VISUAL order, shared across all Design areas and components.
 // SQL continues to own bindings, persisted property keys and eligibility.
 // The Focused accordion already contains the focus editor; omit its duplicate icon.
 const design2DockColumns:Record<string,number>={
   '1:fill':1,'1:border':2,'1:shape':3,'1:shapeFill':4,'1:orientation':5,'1:radius':6,
   '2:height':1,'2:width':2,'2:shadow':3,'2:placement':4,
   '3:text':1,'3:alignment':2,'3:bold':3,'3:wrap':4,'3:imageFill':5,'3:size':6
 };
 const design2DockNumericSlots=new Set(['radius','height','width','size']);
 const design2TemplateSlots=[
   ...design2Slots.filter(slot=>slot.area==='Body'&&!slot.slotKey.startsWith('extra_')),
   ...design2Slots.filter(slot=>slot.area==='Image'&&
     (slot.slotKey==='placement'||slot.slotKey==='imageFill'))
 ].filter(slot=>slot.slotKey!=='focused')
   .map(slot=>({...slot,
     order:design2DockColumns[slot.row+':'+slot.slotKey]??slot.order,
     width:design2DockNumericSlots.has(slot.slotKey)?60:slot.width}))
   .sort((a,b)=>a.row-b.row||a.order-b.order);
 const design2RenderedSlots:Design2Slot[]=design2Areas.flatMap(area=>{
  const areaSlots=design2Slots.filter(slot=>slot.area===area);
  return design2TemplateSlots.map(template=>{
   const actual=areaSlots.find(slot=>slot.slotKey===template.slotKey);
   const cardBodyKey=area==='Card Body'&&['smart_card_grid','smart_id_card','smart_profile_grid'].includes(api)
     ?({fill:'backgroundColor',border:'borderColor',radius:'radius',shadow:'shadow',height:'cardBodyHeight',width:'cardBodyWidth'} as Record<string,string>)[template.slotKey]
     :undefined;
   const bodyImagePlacement=area==='Body'&&template.slotKey==='placement'&&
    ['smart_card_grid','smart_id_card','smart_profile_grid','smart_image','smart_cart'].includes(api);
   return {...template,area,
    propertyKey:cardBodyKey??(area==='Card Body'?null:bodyImagePlacement?'imagePlacement':actual?.propertyKey??null),
    fallbackKey:actual?.fallbackKey??template.fallbackKey};
  });
 });
 const design2Properties=tab==='Design2'?design2RenderedSlots
   .map(slot=>{
     const approved=design2SlotRules.find(rule=>
       rule.componentApi===api&&rule.area===slot.area&&rule.slotKey===slot.slotKey);
     // In specified areas ONLY the explicit Yes cells may be enabled.
     // A missing Yes rule leaves an inert glyph occupying the SAME R/C position.
     const imageApi=['smart_card_grid','smart_id_card','smart_profile_grid','smart_image','smart_cart'].includes(api);
     const migratedBodyKey=slot.area==='Body'&&api==='smart_tabs'&&
       (slot.slotKey==='width'||slot.slotKey==='height')
         ?(slot.slotKey==='width'?'tabWidth':'tabHeight'):
       slot.area==='Body'&&slot.slotKey==='placement'&&imageApi?'imagePlacement':
       slot.area==='Image'&&imageApi&&slot.slotKey==='height'?'imageHeight':
        slot.area==='Image'&&imageApi&&slot.slotKey==='width'?'imageWidth':
       slot.area==='Image'&&imageApi&&slot.slotKey==='placement'?'imagePlacement':
       slot.area==='Image'&&['smart_card_grid','smart_id_card','smart_profile_grid','smart_image','smart_cart','smart_navigation'].includes(api)&&
         slot.slotKey==='imageFill'?'imageFill':
       slot.area==='Header'&&imageApi&&slot.slotKey==='height'?'headerBoxHeight':
       slot.area==='Header Supporting'&&api==='smart_cart'&&slot.slotKey==='height'?'supportingBoxHeight':null;
     const propertyKey=slot.area==='Card Body'?slot.propertyKey:migratedBodyKey??(approvedMatrixAreas.has(slot.area)
       ?approved?.propertyKey:slot.propertyKey);
     const assigned=propertyKey?definitionIndex.get(propertyKey):undefined;
     const fallbackDefinition=definitionIndex.get(slot.fallbackKey);
     const fallbackKind:BuilderRibbonProperty['kind']=
       ['fill','border','focused','text','shapeFill','shape_fill'].includes(slot.slotKey)?'color':
       slot.slotKey==='alignment'?'align':
       slot.slotKey==='shadow'?'shadow':
       ['bold','wrap'].includes(slot.slotKey)?'boolean':
       ['selection','shape','textMode','orientation','placement','imageFill'].includes(slot.slotKey)?'choice':'number';
     const original:BuilderRibbonProperty=assigned??fallbackDefinition??{
       id:slot.fallbackKey,label:slot.slotKey,tab:'Design2',group:slot.area,
       kind:fallbackKind,components:[]
     };
     return {...original,label:slot.slotKey==='focused'?'Focused Color':original.label,
       tab:'Design2' as const,group:slot.area,
       components:assigned?assigned.components:[],
       designRow:slot.row,designOrder:slot.order,
       designWidth:slot.width,designHeight:slot.height,designCaptionWidth:0,
       designDisplay:original.kind==='align'||original.kind==='shadow'?'dropdown' as const:original.designDisplay};
   }):[];
 // Independent properties stay editable below the 16-icon shared matrix.
 // Count, Padding and supplemental Card Grid properties live in Extras at
 // fixed positions; all retain their original keys, types and eligibility.
 const design2SupplementalProperties:BuilderRibbonProperty[]=tab==='Design2'?design2Slots
   .filter(slot=>slot.area==='Extras'&&
     ['extra_cardGap','extra_selectionMode'].includes(slot.slotKey))
   .sort((a,b)=>a.order-b.order)
   .flatMap(slot=>{
     // Use this component's rule, else any component's rule for the same slot,
     // so the property is still listed (disabled) when this component lacks it.
     const rule=design2SlotRules.find(item=>item.componentApi===api&&
       item.area===slot.area&&item.slotKey===slot.slotKey)??
       design2SlotRules.find(item=>item.area===slot.area&&item.slotKey===slot.slotKey);
     const property=definitionIndex.get(rule?.propertyKey);
     // Always listed; controls() disables it when this component lacks it.
     return property?[{...property,
       tab:'Design2' as const,group:'Extras',designRow:slot.row,designOrder:slot.order,
       designWidth:slot.width,designHeight:slot.height,designCaptionWidth:0}]:[];
   }):[];
 // Generic SQL-defined controls belonging to a particular Design area.
 // Do not create component-specific editor widgets or a parallel settings tab.
 const design2AreaExtraProperties:BuilderRibbonProperty[]=tab==='Design2'?design2Slots
   .filter(slot=>slot.area!=='Extras'&&slot.slotKey.startsWith('extra_'))
   .sort((a,b)=>a.areaOrder-b.areaOrder||a.order-b.order)
   .flatMap(slot=>{
     const rule=design2SlotRules.find(item=>item.componentApi===api&&
       item.area===slot.area&&item.slotKey===slot.slotKey)??
       design2SlotRules.find(item=>item.area===slot.area&&item.slotKey===slot.slotKey);
     const fixed=slot.area==='Others'||slot.slotKey.startsWith('extra_calendar');
     const property=definitionIndex.get((fixed?slot.propertyKey:rule?.propertyKey));
     // Fixed Body/Header/Focused/Others rows persist for every component selection.
     // SQL property rules decide the enabled/disabled state, never row visibility.
     // Always listed for every selection; controls() enables/disables it.
     return property?[{...property,
       tab:'Design2' as const,group:slot.area,
       designRow:slot.row,designOrder:slot.order,
       designWidth:slot.width,designHeight:slot.height,designCaptionWidth:0}]:[];
   }):[];
 // Physical dock placement only: fixed six/four/six columns use 60px
 // numeric editors and existing 40px icon editors. SQL property bindings,
 // values and enable/disable states do not depend on those dimensions.
 const design2GridColumns=(row:number)=>{
   const slots=design2TemplateSlots.filter(slot=>slot.row===row);
   return Array.from({length:row===2?4:6},(_,index)=>{
     const slot=slots.find(item=>item.order===index+1);
     // Fixed across every dropdown, including disabled/unsupported cells.
     // The Image Placement slot is 40px wide at R2C5, adjacent to Width.
     return (slot?.width??(index>=2&&index<=4?80:40))+'px';
   }).join(' ');
 };
 const visible=definitions.filter(p=>p.tab===tab);
 const contextualVisible=tab==='Design2'?design2Properties:visible;
 // Keep active-record scope metadata and persisted settings intact, but do not
 // surface its automatic binding switch in any visible ribbon section.
 // A formula-created Collection now owns every tab; retired synthetic
 // leading-tab controls must not appear even with an older metadata snapshot.
 const retiredTabs=new Set(['firstTabCustom','firstTabCaption','firstTabValue']);
 // Design 2 owns shared design/position properties. Remove Layout duplicates
 // only where every selected component has an enabled, reachable Design control.
 const selectedComponentApis=selectedApis?.length?selectedApis:[api];
 const displayProperties=contextualVisible.filter(p=>!retiredTabs.has(p.id)&&
   // imageBorderColor stays retired except for a component with an enabled
   // Image-border rule for it (its api is in the definition's components list):
   // six components save an image border value, so their box must show.
   (!HIDDEN_RIBBON_PROPERTY_KEYS.has(p.id)||(p.id==='imageBorderColor'&&p.components.includes(api)))&&
   p.id!=='autoRecordScope'&&p.id!=='collectionFormula'&&
   !(tab==='Data'&&p.id==='contextApiName')&&
   !(tab==='Layout'&&hasDesign2LayoutEquivalent(
     p.id,selectedComponentApis,p.components,design2Slots,design2SlotRules)));
 const groups=[...new Set(displayProperties.map(p=>p.group))];
 const groupOrder=tab==='Design2'?design2Areas
  :tab==='Data'?['Source','Values','Cart','Cart columns','Cart totals','Card Grid']
  :tab==='Design'?['Body','Shape','Typography','Tabs','Header','Badge','Header Supporting','Button',
    'Table','Row','Summary','Summary 2','Card Grid']
  :tab==='Layout'?['Size & Position','Tabs','Cards','Navigation','Calendar','Image','Icon']
  :[];
 const sections=[...groupOrder.filter(group=>groups.includes(group)),
  ...groups.filter(group=>!groupOrder.includes(group))];
 const sectionRow=(group:string,row:number)=>displayProperties
   .filter(p=>p.group===group&&((p.designRow??2)>=1&&(p.designRow??2)<=3?p.designRow??2:2)===row)
   .sort((a,b)=>(a.designOrder??999)-(b.designOrder??999));
 // Keep the metadata Data rows intact; never merge row three into row two.
 const dataSectionRow=(group:string,row:number)=>tab==='Data'&&group!=='Source'&&row===2
   ?[...sectionRow(group,2),...sectionRow(group,3)]:sectionRow(group,row);
 const isDataFormula=(p:BuilderRibbonProperty)=>p.group!=='Source'&&
   (p.kindOverrides?.[api]??p.kind)==='expression';
 // The same visible ƒx editor can edit a display binding or the source filter.
 // The source filter is an explicit mode, never inferred from the caption text.
 const filterFormulaSelected=tab==='Data'&&selectedDataField==='__record_filter__';
 const hasItemsSource=definitions.some(p=>p.id==='collectionFormula'&&
  p.tab==='Data'&&p.components.includes(api)&&(p.kindOverrides?.[api]??p.kind)==='expression');
 const activeDataProperty=tab==='Data'
   ?definitions.find(p=>p.tab==='Data'&&p.id===selectedDataField&&
     p.components.includes(api)&&(p.kindOverrides?.[api]??p.kind)==='expression'):undefined;
 const activeDataKey=activeDataProperty?.valueKeys?.[api]??activeDataProperty?.id??'';
 const selectedFieldRule=activeDataProperty?fieldFilterRule(activeDataProperty.id):undefined;
 // Record filtering and output-only visibility are different operations.
 const scopedFilterId=filterFieldId&&activeDataProperty?.id===filterFieldId?filterFieldId:null;
 const modalFieldRule=scopedFilterId?fieldFilterRule(scopedFilterId):undefined;
 const selectedFieldFilterCount=selectedFieldRule?.filters.length??0;
 const activeDataEnabled=Boolean(activeDataProperty&&activeDataProperty.components.includes(api)&&
   (!sharedPropertyIds||sharedPropertyIds.includes(activeDataProperty.id)));
 const activeDataValue=activeDataProperty
   ?readCanvasBinding(properties,activeDataProperty.id==='tabCaptionFormula'&&
     canvasBinding?.componentId===componentId?canvasBinding:
     {propertyKey:activeDataProperty.id},activeDataKey)
     ||String(activeDataProperty.defaultsOverrides?.[api]??activeDataProperty.default??''):'';
 const changeRecordFilterFormula=(next:string)=>{
   if(!object)return;
   const formula=next.trimStart().startsWith('=')?next.trimStart().slice(1):next;
   // Keep ordinary saved data conditions active alongside the authored formula.
   onChange({...properties,filterFormula:formula,filterMode:undefined},['filterFormula','filterMode']);
 };
 const changeActiveDataFormula=(next:string)=>{
   if(!activeDataEnabled||!activeDataProperty)return;
   onChange(writeCanvasBinding(properties,activeDataProperty.id==='tabCaptionFormula'&&
     canvasBinding?.componentId===componentId?canvasBinding:
     {propertyKey:activeDataProperty.id},next,activeDataKey),[activeDataKey]);
 };
 // Geometry only. Keep every property, icon, dropdown and persisted value;
 // fit their existing three rows without reserving space for empty columns.
 const controlWidth=(p:BuilderRibbonProperty)=>{
   // Design 2 slot dimensions are exact SQL instructions, never normalized to 64px.
   if(tab==='Design2'&&p.designWidth!==undefined)return p.designWidth;
   // Reserve the exact SQL 30px input track; a separate 45px caption is added.
   if(p.id==='tabIndex')return p.designWidth??30;
   // Shape's 94px SQL width is exact, unlike other compact choice tracks.
   if(p.id==='shapeId')return p.designWidth??94;
   if(usesShapeGallery(p))return p.designWidth??94;
   // Shadow/Alignment icon dropdowns must remain at least 35px wide.
   if(p.designDisplay==='dropdown'&&(p.kind==='shadow'||p.kind==='align'))
     return Math.max(35,p.designWidth??0);
   const width=p.designWidth??(p.kind==='shadow'||p.kind==='align'?84:
     p.kind==='color'?40:p.kind==='number'||p.kind==='position'?64:
     p.kind==='boolean'?28:99);
   // Data retains its previous 64px numeric controls and full SQL formula widths.
   // Only the Design/Layout icon and spinner tracks get more compact.
   if(tab!=='Design'&&tab!=='Layout'&&p.designWidth&&
     (p.kind==='number'||p.kind==='position'))return 64;
   if(tab==='Design'||tab==='Layout'){
     if(p.kind==='number'||p.kind==='position')return Math.max(54,Math.min(width,58));
     if(p.kind==='choice'&&width>=80&&width<=110)return width-8;
   }
   return width;
 };
 // Match the actual Data chip spacing (2px), while preserving the 4px
 // spacing used by the other tabs and the three-row Source selectors.
 // SQL supplies each control width, including Column Visibility's native dropdown.
 const sectionWidth=(group:string)=>Math.ceil(Math.max(
   Math.max(0,...(tab==='Data'&&group!=='Source'?[1,2]:[1,2,3]).map(row=>{
     const properties=dataSectionRow(group,row);
     return properties.reduce((sum,p)=>sum+controlWidth(p)+
       (tab==='Data'&&isDataFormula(p)?0:(p.designCaptionWidth??0)),0)
       +Math.max(0,properties.length-1)*(tab==='Data'&&group!=='Source'?2:4);
   }))+15,
   group.length*5.5+16
 ));
 // Property state for the new panel: same value / write / enabled rules as controls().
 const propertyState=(property:BuilderRibbonProperty):PropertyState=>{
   const slotPlacement=tab==='Design2'?design2RenderedSlots.find(slot=>
     slot.area===property.group&&slot.row===property.designRow&&slot.order===property.designOrder):undefined;
   const sharedKey=tab==='Data'&&/^objectApiName(?:[4-9]|[1-9][0-9]+)$/.test(property.id)
    ?'objectApiName2':property.id;
   const supported=property.components.includes(api)&&(!sharedPropertyIds||
     sharedPropertyIds.includes(property.id)||sharedPropertyIds.includes(sharedKey));
   const cartColumnNumber=/^cartColumn([1-5])(?:Width|HeaderFill|HeaderTextColor|CellFill|CellTextColor|TextSize|Bold|Alignment)$/.exec(property.id);
   const kind=api==='smart_calendar'&&property.id==='shadow'
     ? 'shadow' : property.kindOverrides?.[api]??property.kind;
   const key=api==='smart_calendar'&&property.id==='shadow'?'shadow':property.valueKeys?.[api]??property.id;
   const isSize=property.id==='width'||property.id==='height';
   const useCanvasPosition=layoutMode==='free-canvas'&&Boolean(position&&onPositionChange);
   const condition=property.enabledWhenOverrides?.[api]??property.enabledWhen;
   const conditionValue=condition?properties[condition.property]??(
     definitionIndex.get(condition.property)?.defaultsOverrides?.[api]??
     definitionIndex.get(condition.property)?.default
   ):undefined;
   const primaryOptions=property.choicesOverrides?.[api]??property.choices??[];
   const options=selectedApis&&selectedApis.length>1
     ?primaryOptions.filter(option=>selectedApis.every(member=>{
       const choices=property.choicesOverrides?.[member]??property.choices??[];
       return choices.length===0||choices.includes(option);
     })):primaryOptions;
   const enabled=supported&&(!cartColumnNumber||Number(cartColumnNumber[1])===selectedCartColumn)&&
     (kind!=='position'||isSize||useCanvasPosition)&&
     (!condition||condition.in.includes(String(conditionValue??'')))&&
     (kind!=='choice'||!sharedPropertyIds||options.length>0);
   // Components saved before Style existed render Classic; show that, not the new-insert default.
   // Legacy Key Gap values remain readable for pages not yet edited with shared Gap.
   const legacyGap=property.id==='gap'&&
     ['smart_numpad','smart_keyboard','smart_dock'].includes(api)
       ?properties.numpadGap:undefined;
   const canvasValue=kind==='position'&&useCanvasPosition&&position&&
      (property.id==='x'||property.id==='y'||property.id==='width'||property.id==='height')
      ?position[property.id as keyof Position]:undefined;
    const value=mixedPropertyIds?.includes(property.id)?'':canvasValue??properties[key]??legacyGap??
    (property.id==='visualStyle'?'Classic':property.defaultsOverrides?.[api]??property.default??'');
   const write=(v:unknown)=>{
    if(!enabled)return;
    if(kind==='position'&&useCanvasPosition&&position&&onPositionChange&&typeof v==='number'){
     onPositionChange({...position,[property.id]:v},[property.id as keyof Position]);
    }else if(kind==='position'&&isSize&&typeof v==='number')update(key,v);
    else if(kind!=='position')update(key,v);
   };
   const fillGradient=kind==='color'&&isFillPropertyKey(key)
    ?(typeof properties[gradientKeyOf(key)]==='string'?properties[gradientKeyOf(key)] as string:null):undefined;
   const writeGradient=fillGradient===undefined?undefined:(colour:string,gradient:string|null)=>{
    if(enabled)onChange({...properties,[key]:colour,[gradientKeyOf(key)]:gradient??undefined},
     [key,gradientKeyOf(key)]);
   };
   return {id:property.id,label:property.label,kind,enabled,value,options,write,min:property.min,max:property.max,
    gradient:fillGradient,writeGradient};
 };
 // clean: the new property panel. Same value, same write, same enabled rules; only a
 // simpler control (colour square, number box, select, small icon buttons).
 const controls=(property:BuilderRibbonProperty,clean=false)=>{
   const slotPlacement=tab==='Design2'?design2RenderedSlots.find(slot=>
     slot.area===property.group&&slot.row===property.designRow&&slot.order===property.designOrder):undefined;
   const sharedKey=tab==='Data'&&/^objectApiName(?:[4-9]|[1-9][0-9]+)$/.test(property.id)
    ?'objectApiName2':property.id;
   const supported=property.components.includes(api)&&(!sharedPropertyIds||
     sharedPropertyIds.includes(property.id)||sharedPropertyIds.includes(sharedKey));
   const cartColumnNumber=/^cartColumn([1-5])(?:Width|HeaderFill|HeaderTextColor|CellFill|CellTextColor|TextSize|Bold|Alignment)$/.exec(property.id);
   const kind=api==='smart_calendar'&&property.id==='shadow'
     ? 'shadow' : property.kindOverrides?.[api]??property.kind;
   const key=api==='smart_calendar'&&property.id==='shadow'?'shadow':property.valueKeys?.[api]??property.id;
   const isSize=property.id==='width'||property.id==='height';
   const useCanvasPosition=layoutMode==='free-canvas'&&Boolean(position&&onPositionChange);
   const condition=property.enabledWhenOverrides?.[api]??property.enabledWhen;
   const conditionValue=condition?properties[condition.property]??(
     definitionIndex.get(condition.property)?.defaultsOverrides?.[api]??
     definitionIndex.get(condition.property)?.default
   ):undefined;
   const primaryOptions=property.choicesOverrides?.[api]??property.choices??[];
   const options=selectedApis&&selectedApis.length>1
     ?primaryOptions.filter(option=>selectedApis.every(member=>{
       const choices=property.choicesOverrides?.[member]??property.choices??[];
       return choices.length===0||choices.includes(option);
     })):primaryOptions;
   const enabled=supported&&(!cartColumnNumber||Number(cartColumnNumber[1])===selectedCartColumn)&&
     (kind!=='position'||isSize||useCanvasPosition)&&
     (!condition||condition.in.includes(String(conditionValue??'')))&&
     (kind!=='choice'||!sharedPropertyIds||options.length>0);
   // Components saved before Style existed render Classic; show that, not the new-insert default.
   // Legacy Key Gap values remain readable for pages not yet edited with shared Gap.
   const legacyGap=property.id==='gap'&&
     ['smart_numpad','smart_keyboard','smart_dock'].includes(api)
       ?properties.numpadGap:undefined;
   const canvasValue=kind==='position'&&useCanvasPosition&&position&&
      (property.id==='x'||property.id==='y'||property.id==='width'||property.id==='height')
      ?position[property.id as keyof Position]:undefined;
    const value=mixedPropertyIds?.includes(property.id)?'':canvasValue??properties[key]??legacyGap??
    (property.id==='visualStyle'?'Classic':property.defaultsOverrides?.[api]??property.default??'');
   const write=(v:unknown)=>{
    if(!enabled)return;
    if(kind==='position'&&useCanvasPosition&&position&&onPositionChange&&typeof v==='number'){
     onPositionChange({...position,[property.id]:v},[property.id as keyof Position]);
    }else if(kind==='position'&&isSize&&typeof v==='number')update(key,v);
    else if(kind!=='position')update(key,v);
   };
   // Fill properties (every component, every part) also save a gradient companion
   // beside the flat colour; text/border/icon colours never get one.
   const fillGradient=kind==='color'&&isFillPropertyKey(key)
    ?(typeof properties[gradientKeyOf(key)]==='string'?properties[gradientKeyOf(key)] as string:null):undefined;
   const writeGradient=fillGradient===undefined?undefined:(colour:string,gradient:string|null)=>{
    if(enabled)onChange({...properties,[key]:colour,[gradientKeyOf(key)]:gradient??undefined},
     [key,gradientKeyOf(key)]);
   };
   const title=property.label;
   const summaryLabel=api==='smart_cart'?cartSummaryLabels[property.id]:undefined;
   // Presentation-only shortening: metadata keys, persisted values and full
   // accessible names are retained. Unsupported properties stay disabled.
   const labelOverrides:Record<string,string>={
     badgeAlignment:'Position',imagePlacement:'Place',imageFill:'Fit',
     navigationDirection:'Direction',tabCount:'Tabs',firstDay:'First day'
   };
   const shortLabel=compactDesign?(property.designCaption??labelOverrides[property.id]??title):title;
   if(tab==='Data'&&isDataFormula(property)){
     const selected=selectedDataField===property.id;
     return <div key={property.id} data-property={property.id} data-kind={kind}
       data-supported={supported} className={'smart-property smart-data-field'+(!enabled?' disabled':'')}
       style={{'--smart-control-width':controlWidth(property)+'px',
         '--smart-caption-width':'0px','--smart-control-height':'26px'} as CSSProperties}>
       <span className="smart-data-field-pair">
         <button type="button" className="smart-data-field-name" disabled={!enabled}
           aria-label={'Select formula for '+title} onClick={()=>setSelectedDataField(property.id)}>{shortLabel}</button>
         <button type="button" disabled={!enabled} aria-pressed={selected}
           aria-label={'Formula for '+title} title={'Edit '+title+' formula'}
           className={'smart-data-field-fx'+(selected?' is-selected':'')}
           onClick={()=>setSelectedDataField(property.id)}>ƒx</button>
       </span>
     </div>;
   }
   // One icon per property everywhere (every component, every part, every ribbon layout):
   // any ...TextSize is text size, any ...Radius is corner, any ...Width/...Height is size.
   const isTextSize=/^(textSize|placeholderSize)$|TextSize$/.test(property.id);
   const isCorner=/radius$/i.test(property.id);
   const isWidth=/width$/i.test(property.id);
   const isHeight=/height$/i.test(property.id);
   const isCanvasAxis=tab==='Design2'&&property.designRow===0&&
     (property.id==='x'||property.id==='y');
   const hasNumericIcon=(kind==='number'||kind==='position')&&
     (isTextSize||isCorner||isWidth||isHeight||isCanvasAxis);
   const isTabIndex=property.id==='tabIndex';
   // Saved number, or blank ("auto", "100%", unset): blank then shows the canvas's current size as a hint.
   const numberShown:number|''=kind==='position'&&useCanvasPosition?(position?.[property.id as keyof Position] as number|undefined)??'':
    typeof value==='string'?(Number.isNaN(Number.parseFloat(value))?'':Number.parseFloat(value)):
    typeof value==='number'&&Number.isFinite(value)?value:'';
   let editor;
   if(/^dockItem(?:[1-9]|1[0-2])Icon$/.test(property.id))editor=<SmartIconGallery value={String(value||'house')}
     disabled={!enabled} allowIcons onChange={write}/>;
   // MultiPage tab icon (on each tab/page): any library icon.
   // MultiPage tab icon, and a card's Image Icon (shown when there is no photo): any library icon.
   else if(property.id==='pageIcon'||property.id==='imageIcon')editor=<SmartIconGallery value={String(value||'')}
     disabled={!enabled} allowIcons onChange={write}/>;
   else if(property.id==='shapeId'||property.id==='numpadKeyShape'||(tab==='Design2'&&property.id==='footerShape'))editor=<SmartIconGallery value={String(value||'shape:rectangle')}
     disabled={!enabled} allowIcons={property.id==='footerShape'?false:(selectedApis?.length?selectedApis:[api]).every(member=>
       (property.choicesOverrides?.[member]??property.choices??[]).includes('icons'))}
     onChange={write}/>;
   else if(usesShapeGallery(property))editor=<SmartIconGallery
     value={String(value||'shape:round-rectangle')} disabled={!enabled}
     allowIcons={false} onChange={write}/>;
   else if(property.id==='imageSource'&&supported){
     // The source is always editable: any direct or nested lookup reference
     // is resolved by the shared metadata engine, never by an image-name list.
     editor=<div className="smart-formula-filter smart-image-source-editor">
       <span className="smart-formula-prefix" title={title}>{shortLabel}</span>
       <SmartFormulaField value={String(value)} label={title} disabled={!enabled}
         fields={object?.fields??[]} objects={objects} rootObjectApiName={objectName}
         selectedSourceObjects={sourceObjects} mentionKind="image" stateOptions={stateOptions}
         onChange={source=>{if(enabled)onChange({...properties,imageSource:source,imageSourceMode:'field'},['imageSource']);}}/>
       {api==='smart_image'&&<button type="button" className="smart-filter-trigger"
         title="Upload image from this computer" aria-label="Upload image" disabled={uploadBusy||!enabled}
         onClick={()=>uploadInput.current?.click()}><ImagePlus size={16}/></button>}
     </div>;
   }else if(tab==='Design2'&&['numpadPlaceholder','calendarTimeZone'].includes(property.id))editor=
     <input type="text" className="smart-simple-text-input" aria-label={title}
       disabled={!enabled} value={String(value??'')}
       placeholder={property.id==='calendarTimeZone'?'e.g. Europe/London':'Enter placeholder'}
       onChange={event=>write(event.target.value)}/>;
   else if(kind==='expression')editor=<div className="smart-formula-filter">
     {summaryLabel?<input type="text" className="smart-summary-label"
       aria-label={summaryLabel.slot+' cart label'} title={summaryLabel.slot+' displayed cart label'}
       placeholder={summaryLabel.slot} maxLength={64} spellCheck={false}
       disabled={!enabled} value={fallback(properties[summaryLabel.key])}
       onChange={event=>{if(enabled)update(summaryLabel.key,event.target.value);}}/>:
       <span className="smart-formula-prefix" title={title}>{shortLabel}</span>}
     <SmartFormulaField value={String(value)} onChange={write}
       validate={validateCollection} stateOptions={stateOptions}
       label={title} disabled={!enabled}
       singleFieldOnly={api==='smart_toggle'&&property.id==='textSource'}
       fields={api==='smart_toggle'&&property.id==='textSource'
         ?(object?.fields??[]).filter(field=>['Checkbox','Boolean'].includes(field.dataType))
         :object?.fields??[]}
       objects={objects} rootObjectApiName={objectName}
        selectedSourceObjects={sourceObjects} />
     {property.id==='collectionFormula'&&duplicateCollectionName&&
       <span role="alert" className="smart-collection-error">{duplicateCollectionName}</span>}
   </div>;
   else if(tab==='Design'&&property.id==='badgeAlignment')editor=
     <div className="smart-inline-caption-select">
       <span aria-hidden="true">Alignment</span>
       <select className="smart-select" aria-label={title} title={title}
         disabled={!enabled} value={String(value)}
         onChange={event=>write(event.target.value)}>
         <option value="">Select</option>
         {options.map(option=><option key={option} value={option}>
           {option.replaceAll('-',' ')}
         </option>)}
       </select>
     </div>;
   else if(kind==='object')editor=<select className="smart-select" aria-label={title} disabled={!enabled} value={String(value)}
     onChange={e=>write(e.target.value)}><option value="">Select Object</option>
     {objects.map(o=><option key={o.apiName} value={o.apiName}>{o.label}</option>)}</select>;
   else if(kind==='color')editor=<RibbonColorPalette variant="property"
     kind={/border/i.test(property.id)?'border':property.id==='iconFillColor'||/label|text|value/i.test(property.id)?'text':'fill'}
     iconVariant={tab==='Design2'&&(property.id==='shapeFill'||slotPlacement?.slotKey==='shape_fill')?'shape':
       tab==='Design2'&&(slotPlacement?.slotKey==='focused'||/^focus/i.test(property.id))?'focus':undefined}
     label={title} value={String(value)} disabled={!enabled} onChange={write}
     gradient={fillGradient} onGradientChange={writeGradient}/>;
   else if(tab==='Layout'&&['cardsPerRow','cardsPerColumn'].includes(property.id))
     editor=<select className="smart-select" aria-label={title} disabled={!enabled}
       value={String(Number(value)||1)} onChange={event=>write(Number(event.target.value))}>
       {Array.from({length:6},(_,i)=>i+1).map(n=><option key={n} value={n}>
         {property.id==='cardsPerRow'?'Columns ':'Rows '}{n}
       </option>)}
     </select>;
   else if(kind==='number'||kind==='position')editor=<span className="smart-numeric">
     {isTextSize?<span className="smart-property-glyph" title={title}><RibbonTextSizeIcon/></span>:
      isCorner?<span className="smart-property-glyph" title={title}><RibbonCornerRadiusIcon/></span>:
      isWidth?<span className="smart-property-glyph" title={title}><ArrowLeftRight size={17} aria-hidden="true"/></span>:
      isHeight?<span className="smart-property-glyph" title={title}><ArrowUpDown size={17} aria-hidden="true"/></span>:
      isCanvasAxis?<span className="smart-property-glyph" title={title}>
        {property.id==='x'?<ArrowLeftRight size={17} aria-hidden="true"/>:
          <ArrowUpDown size={17} aria-hidden="true"/>}
      </span>:
      property.id==='width'?<ArrowLeftRight size={15}/>:property.id==='height'?<ArrowUpDown size={15}/>:null}
     <BuilderNumberInput key={componentId+':'+property.id}
       className="smart-office-number" aria-label={title} disabled={!enabled}
       min={property.min??0} max={property.max} step={isTabIndex?1:undefined}
       integer={isTabIndex}
       placeholder={numberShown===''&&enabled?String(renderedPartNumber(componentId,property.group,property.id)??''):undefined}
       value={numberShown}
       onValueChange={n=>write(isTabIndex?Math.max(0,Math.trunc(n)):n)}/>
   </span>;
   else if(kind==='shadow'&&compactDesign&&property.designDisplay==='dropdown')editor=<SmartIconDropdown kind="shadow" value={String(value)} label={title} disabled={!enabled} onChange={write}/>;
   else if(kind==='shadow')editor=<div className="smart-icons" role="group" aria-label={title}>
     {['none','medium','large'].map((opt,i)=><button key={opt} type="button" disabled={!enabled} title={opt}
       aria-label={title+' '+opt} aria-pressed={value===opt} onClick={()=>write(opt)}><span
         style={{boxShadow:i===0?'none':i===1?'1px 2px 3px #64748b':'2px 4px 8px #64748b'}}/></button>)}
   </div>;
   else if(kind==='align'&&compactDesign&&property.designDisplay==='dropdown')editor=<SmartIconDropdown kind="align" value={String(value)} label={title} disabled={!enabled} onChange={write}/>;
   else if(kind==='align')editor=<div className="smart-icons" role="group" aria-label={title}>
     {([['left',AlignLeft],['center',AlignCenter],['right',AlignRight]] as const).map(([opt,Icon])=>
       <button type="button" key={opt} disabled={!enabled} title={opt}
        aria-label={title+' '+opt} aria-pressed={value===opt} onClick={()=>write(opt)}><Icon size={15}/></button>)}
   </div>;
   else if(property.id==='boundField'){
     // Field: the Object field this box edits (Customer.Email). Drives Required and access.
     const [boundObject='',boundApi='']=String(value||'').split('.');
     const target=objects.find(o=>o.apiName===boundObject);
     editor=<span className="smart-bound-field" style={{display:'inline-flex',gap:4}}>
       <select className="smart-select" aria-label="Field object" disabled={!enabled} value={boundObject}
         onChange={e=>write(e.target.value?e.target.value+'.':'')}>
         <option value="">No field</option>
         {objects.map(o=><option key={o.apiName} value={o.apiName}>{o.label}</option>)}
       </select>
       {boundObject?<select className="smart-select" aria-label={title} disabled={!enabled} value={boundApi}
         onChange={e=>write(boundObject+'.'+e.target.value)}>
         <option value="">Choose field</option>
         {(target?.fields??[]).filter(field=>!/^(formula|rollup|autonumber)$/i.test(field.dataType))
           .map(field=><option key={field.apiName} value={field.apiName}>{(field.label||field.apiName)+(field.required?' *':'')}</option>)}
       </select>:null}
     </span>;
   }
   else if(kind==='boolean'&&property.id==='mandatory'){
     // Object Manager's Required wins: shown ticked and locked, it cannot be switched off here.
     const [boundObject='',boundApi='']=String(properties.boundField||'').split('.');
     const locked=Boolean(objects.find(o=>o.apiName===boundObject)?.fields?.find(f=>f.apiName===boundApi)?.required);
     editor=<input type="checkbox" aria-label={title} disabled={!enabled||locked}
       title={locked?'Required in Object Manager':undefined}
       checked={locked||value===true} onChange={e=>write(e.target.checked)}/>;
   }
   else if(kind==='boolean'){
     if(compactDesign&&property.id==='badgeVisible'){
       const Icon=value===true?Eye:EyeOff;
       editor=<button type="button" className="smart-visible-toggle" disabled={!enabled}
         role="switch" aria-label={title} title={title} aria-checked={value===true}
         onClick={()=>write(value!==true)}><Icon size={16} aria-hidden="true"/></button>;
     }else if(/^(bold|wrapText)$|(Bold|TextWeight|WrapText)$/.test(property.id)){
       // Same icon button for every Bold / Wrap text property of every part (never a checkbox).
       const Icon=/wrap/i.test(property.id)?WrapText:Bold;
       editor=<button className="smart-icon-toggle" type="button" disabled={!enabled}
         aria-label={title} title={title} aria-pressed={value===true} onClick={()=>write(value!==true)}><Icon size={17}/></button>;
     }else editor=<input type="checkbox" aria-label={title} disabled={!enabled}
       checked={value===true} onChange={e=>write(e.target.checked)}/>;
   }else if(kind==='weekdays')editor=<div className="smart-weekdays">
     <button ref={daysButton} type="button" disabled={!enabled} onClick={()=>setDaysOpen(v=>!v)}
       aria-label={title} aria-expanded={daysOpen}>Days ▾</button>
     {daysOpen&&createPortal(<div ref={daysMenu} className="smart-weekday-popup" role="dialog"
       aria-label="Choose calendar days" style={{top:daysPosition.top,left:daysPosition.left}}>
       {weekdays.map(([day,label])=><label key={day}>
         <input type="checkbox" checked={Array.isArray(value)&&value.includes(day)}
           onChange={e=>write(e.target.checked?[...(Array.isArray(value)?value:[]),day]:
             (Array.isArray(value)?value:[]).filter(x=>x!==day))}/>{label}</label>)}
     </div>,document.body)}
   </div>;
   else if(property.id==='defaultCheck')editor=<button type="button" role="switch"
     className="smart-default-check-switch" aria-label={title}
     aria-checked={value===true||value==='true'} disabled={!enabled}
     onClick={()=>write(!(value===true||value==='true'))}>
     <span className="smart-default-check-thumb" aria-hidden="true"/>
   </button>;
   // The R3C2 alignment and R2C6/R3C6 image controls in the approved
   // Design 2 matrix are ICON dropdowns. Legacy Design remains unchanged.
   else if(tab==='Design2'&&kind==='choice'&&property.id==='badgeAlignment')
     editor=<SmartIconDropdown kind="badgeAlignment" value={String(value)} label={title} disabled={!enabled} onChange={write}/>;
   else if(tab==='Design2'&&kind==='choice'&&
     (['imageFill','imagePlacement','tabOrientation','navigationDirection'].includes(property.id)||
      partSidePropertyIds.includes(property.id)))
     editor=<Design2IconDropdown
       mode={property.id==='imagePlacement'||partSidePropertyIds.includes(property.id)?'placement':
         property.id==='imageFill'?'imageFill':'orientation'}
       value={String(value)} label={title} disabled={!enabled} allowed={options} onChange={write}/>;
   else if(kind==='choice'&&Array.isArray(value))editor=<SmartMultiSelect
      label={title} choices={options} value={value.filter((item):item is string=>typeof item==='string')}
      disabled={!enabled} onChange={write}/>;
    else if(kind==='choice')editor=<select className="smart-select" aria-label={title}
     title={value?title+': '+String(value):title} disabled={!enabled}
     value={String(value)} onChange={e=>write(e.target.value)}><option value="">Select</option>
     {options.map(s=><option value={s} key={s}>{s.replaceAll('-',' ')}</option>)}</select>;
   if(clean){
     if(kind==='color')editor=<RibbonColorPalette variant="swatch"
       kind={/border/i.test(property.id)?'border':property.id==='iconFillColor'||/label|text|value/i.test(property.id)?'text':'fill'}
       label={title} value={String(value)} disabled={!enabled} onChange={write}
       gradient={fillGradient} onGradientChange={writeGradient}/>;
     else if(kind==='number'||kind==='position')editor=<BuilderNumberInput key={componentId+':'+property.id}
       className="cc-number" aria-label={title} disabled={!enabled}
       min={property.min??0} max={property.max} step={isTabIndex?1:undefined} integer={isTabIndex}
       placeholder={numberShown===''&&enabled?String(renderedPartNumber(componentId,property.group,property.id)??''):'—'}
       value={enabled?numberShown:''}
       onValueChange={n=>write(isTabIndex?Math.max(0,Math.trunc(n)):n)}/>;
     else if(kind==='shadow')editor=<select className="cc-select" aria-label={title} disabled={!enabled}
       value={enabled?String(value||'none'):''} onChange={event=>write(event.target.value)}>
       {!enabled&&<option value="">—</option>}
       {['none','small','medium','large'].map(level=><option key={level} value={level}>{level[0].toUpperCase()+level.slice(1)}</option>)}
     </select>;
     else if(kind==='align')editor=<span className="cc-seg" role="group" aria-label={title}>
       {([['left',AlignLeft],['center',AlignCenter],['right',AlignRight]] as const).map(([opt,Icon])=>
         <button type="button" key={opt} disabled={!enabled} title={title+': '+opt}
           aria-label={title+' '+opt} aria-pressed={enabled&&value===opt} onClick={()=>write(opt)}><Icon size={14}/></button>)}
     </span>;
     else if(kind==='boolean'&&/^(bold|wrapText)$|(Bold|TextWeight|WrapText)$/.test(property.id)){
       const Icon=/wrap/i.test(property.id)?WrapText:Bold;
       editor=<button className="cc-icon" type="button" disabled={!enabled}
         aria-label={title} title={title} aria-pressed={enabled&&value===true} onClick={()=>write(value!==true)}><Icon size={14}/></button>;
     }
     else if(kind==='boolean')editor=<button type="button" role="switch" className="cc-switch" aria-label={title} title={title}
       disabled={!enabled} aria-checked={enabled&&(value===true||value==='true')}
       onClick={()=>write(!(value===true||value==='true'))}><span aria-hidden="true"/></button>;
     else if(kind==='choice'&&!Array.isArray(value)&&property.id!=='shapeId')editor=<select className="cc-select"
       aria-label={title} title={title} disabled={!enabled} value={enabled?String(value):''} onChange={e=>write(e.target.value)}>
       <option value="">{enabled?'Select':'—'}</option>
       {options.map(s=><option value={s} key={s}>{s.replaceAll('-',' ')}</option>)}</select>;
     // text, expression and object keep their existing editor.
     return <span key={property.id+':'+(property.designOrder??'')} className={'cc-control'+(!enabled?' is-disabled':'')}
       data-property={property.id} data-kind={kind}
       title={!enabled?'Applies to: '+property.components.map(api=>api.replace(/^smart_/,'' )).join(', '):title}>{editor}</span>;
   }
   return <div key={slotPlacement?slotPlacement.area+':'+slotPlacement.slotKey:property.id}
       className={'smart-property'+(!enabled?' disabled':'')} data-property={property.id}
       data-design-slot={slotPlacement?.slotKey}
       data-design-column={tab==='Design2'&&property.designRow===0?property.designOrder:slotPlacement?.order}
       data-supported={supported} data-kind={kind} data-numeric-icon={hasNumericIcon?'true':'false'}
       data-design-caption={compactDesign&&Boolean(property.designCaptionWidth)?'true':'false'}
       style={compactDesign?{'--smart-control-width':controlWidth(property)+'px',
         '--smart-caption-width':(property.designCaptionWidth??0)+'px',
         '--smart-control-height':(property.designHeight??26)+'px',
         ...(slotPlacement?{'--smart-slot-column':slotPlacement.order}: {})} as CSSProperties:undefined}
       title={!enabled?'Applies to: '+property.components.map(api=>api.replace(/^smart_/,'' )).join(', '):title}>
       <span className="smart-label">{shortLabel}</span>{editor}</div>;
 };
 const design2CountEditor=(
          <div className="smart-design2-extras-cell">
            {(()=>{
            // Select existing persisted property keys; no duplicate count state.
            const options=api==='smart_card_grid'||api==='smart_profile_grid'
            ?[{key:'cardsPerRow',label:'Columns'},{key:'cardsPerColumn',label:'Rows'}]:
            api==='smart_id_card'
            ?[{key:'cardsPerRow',label:'Columns'},{key:'cardsPerColumn',label:'Rows'},
              {key:'idCardFieldCount',label:'Fields'},{key:'idCardFieldColumns',label:'Field columns'}]:
            api==='smart_tabs'
            ?[{key:'tabCount',label:'Count'},{key:'tabIndex',label:'Default tab'}]:
            api==='smart_cart'?[{key:'cardsPerRow',label:'Count'}]:
            api==='smart_dock'?[{key:'dockItemCount',label:'Count'}]:[];
            const key=options.some(option=>option.key===countKey)?countKey:(options[0]?.key??'');
            const property=definitionIndex.get(key);
            const supported=Boolean(property?.components.includes(api)&&
            (!sharedPropertyIds||sharedPropertyIds.includes(key)));
            const sourceBound=api==='smart_tabs'&&key==='tabCount'&&smartTabsHaveDataSource(properties);
            const enabled=supported&&!sourceBound;
            const raw=properties[property?.valueKeys?.[api]??key]??
            property?.defaultsOverrides?.[api]??property?.default;
            const numeric=Number(raw);
            const value=Number.isFinite(numeric)?Math.trunc(numeric):key==='tabIndex'?0:1;
            const title=sourceBound?'Number of tabs is determined by its data source':
            options.find(option=>option.key===key)?.label??property?.label??'Count';
            const minimum=property?.min??(key==='tabIndex'?0:1);
            const maximum=property?.max??(key==='tabIndex'?99:api==='smart_tabs'?20:99);
            const selectedDays=Array.isArray(raw)?raw.filter((day):day is string=>typeof day==='string'):[];
            return <div className="smart-design2-count" role="group"
            aria-label="Appearance value controls" data-supported={enabled?'true':'false'}
            data-source-bound={sourceBound?'true':'false'}>
            <span className="smart-design2-count-field" title={title}>
            <select className="smart-design2-count-choice" aria-label="Appearance property"
            title="Choose appearance property" disabled={options.length<2}
            value={key} onChange={event=>{setCountKey(event.target.value);setDaysOpen(false);}}>
            {options.length?options.map(option=>
            <option key={option.key} value={option.key}>{option.label}</option>):
            <option value="">Count</option>}
            </select>
            {key==='showDays'?<>
            <button ref={daysButton} type="button" className="smart-design2-days-trigger"
            aria-label="Show Days" aria-expanded={daysOpen} disabled={!enabled}
            onClick={()=>setDaysOpen(open=>!open)}>{selectedDays.length}/7</button>
            {daysOpen&&createPortal(<div ref={daysMenu} className="smart-weekday-popup"
            role="dialog" aria-label="Choose calendar days"
            style={{top:daysPosition.top,left:daysPosition.left}}>
            {weekdays.map(([day,label])=><label key={day}>
            <input type="checkbox" checked={selectedDays.includes(day)}
            onChange={event=>{if(!enabled)return;
            onChange({...properties,showDays:event.target.checked
            ?[...selectedDays,day]:selectedDays.filter(item=>item!==day)},['showDays']);
            }}/>{label}</label>)}
            </div>,document.body)}
            </>:
            key==='firstDay'?<select className="smart-design2-day-choice"
            aria-label="First Day" title="First Day" disabled={!enabled}
            value={String(raw??'mon')} onChange={event=>{
            if(enabled)onChange({...properties,[property!.valueKeys?.[api]??key]:event.target.value},[property!.valueKeys?.[api]??key]);
            }}>{(property?.choices??['sun','mon','tue','wed','thu','fri','sat']).map(day=>
            <option key={day} value={day}>{day.slice(0,3)}</option>)}</select>:
            <BuilderNumberInput key={componentId+':'+key}
            className="smart-office-number" step={1} integer
            aria-label={api==='smart_tabs'&&key==='tabCount'?'Number of tabs':title}
            title={title} min={minimum} max={maximum}
            disabled={!enabled} value={supported?value:''}
            onValueChange={next=>{
            if(enabled)onChange({...properties,[property!.valueKeys?.[api]??key]:next},[property!.valueKeys?.[api]??key]);
            }}/>}
            </span>
            </div>;
            })()}
          </div>
 );
 const design2PaddingEditor=(
          <div className="smart-design2-extras-cell">
            {(()=>{
            // Same Padding editor, choosing the original component-specific saved key.
            const basePaddingKey=api==='smart_card_grid'?'cardPadding':'numpadPadding';
            // Cart: Padding is the item table's left/right inset (header and rows).
            // ID Card reuses the Card Grid's Card Padding.
            const paddingKey=api==='smart_cart'?'tableSidePadding':basePaddingKey==='numpadPadding'&&(api==='smart_id_card'||api==='smart_profile_grid')?'cardPadding':basePaddingKey;
            const property=definitionIndex.get(paddingKey);
            const enabled=Boolean(property?.components.includes(api))&&
            (!sharedPropertyIds||sharedPropertyIds.includes(paddingKey));
            const raw=properties[paddingKey]??property?.defaultsOverrides?.[api]??property?.default;
            const value=raw===undefined||raw===null||raw===''?'':Number(raw);
            return <div className="smart-design2-padding" role="group"
            aria-label="Padding controls" data-supported={enabled?'true':'false'}>
            <select aria-label="Position spacing property" title="Padding"
            disabled={!enabled} value={paddingKey} onChange={()=>{}}>
            <option value={paddingKey}>Padding</option>
            </select>
            <BuilderNumberInput key={componentId+':'+paddingKey}
            className="smart-office-number" aria-label="Padding"
            title="Padding" min={property?.min??0} max={property?.max??160}
            disabled={!enabled} value={enabled?value:''}
            onValueChange={next=>{
            if(enabled)onChange({...properties,[paddingKey]:next},[paddingKey]);
            }}/>
            </div>;
            })()}
          </div>
 );

 // A fixed inventory for every component. Only enabled state varies by component.
 const design2OtherProperties=(()=>{
   const seen=new Set<string>();
   return [...design2AreaExtraProperties,...design2SupplementalProperties]
     .filter(property=>property.group!=='Focused'&&!/^focused/i.test(property.id))
     .filter(property=>!['numpadGap','numpadPadding','dockItemCount',
       'numpadPrefix','numpadSuffix','tableSidePadding','visualStyle'].includes(property.id))
     .filter(property=>!seen.has(property.id)&&Boolean(seen.add(property.id)))
     .map(property=>property.id==='gap'?{...property,label:'Gap'}:property);
 })();
 const designOtherCategory=(id:string)=>{
   if(id.startsWith('calendar')||id==='showDays'||id==='firstDay')return 'Calendar';
   if(id.startsWith('keyboard'))return 'Keyboard';
   if(id.startsWith('dock'))return 'Dock';
   if(id.startsWith('chart'))return 'Chart';
   if(id==='gap')return 'Spacing';
   if(id.startsWith('numpad')||id==='inputRows')return 'Input & Text';
   return 'General';
 };
 // Cart column N: all eight properties in two compact rows (Header and Cell
 // colours, then Bold, text size, alignment and width) instead of eight
 // labelled rows. Each icon keeps its own tooltip, key and enabled state.
 const cartColumnNumber=(id:string)=>Number(/^cartColumn(\d+)(?:Width|HeaderFill|HeaderTextColor|CellFill|CellTextColor|TextSize|Bold|Alignment)$/.exec(id)?.[1]??0);
 const renderCartColumnGroups=(properties:BuilderRibbonProperty[])=>{
   const columns=[...new Set(properties.map(property=>cartColumnNumber(property.id)).filter(Boolean))].sort((a,b)=>a-b);
   const pick=(column:number,suffix:string)=>properties.find(property=>property.id==='cartColumn'+column+suffix);
   const cell=(label:string,column:number,suffixes:string[])=>{
     const items=suffixes.map(suffix=>pick(column,suffix)).filter((item):item is BuilderRibbonProperty=>Boolean(item));
     return items.length?<div className="smart-column-cell" data-column-cell={label}>
       {label&&<span className="smart-column-cell-label">{label}</span>}
       <div className="smart-column-cell-controls">{items.map(item=>
         <div className="smart-column-control" key={item.id} data-others-property={item.id}>{controls(item,true)}</div>)}</div>
     </div>:null;
   };
   return columns.map(column=><div className="smart-column-group" key={column} role="group"
     aria-label={'Column '+column} data-cart-column={column}>
     <div className="smart-column-group-heading">Column {column}</div>
     <div className="smart-column-row">
       {cell('Header',column,['HeaderFill','HeaderTextColor'])}
       {cell('Cell',column,['CellFill','CellTextColor'])}
     </div>
     <div className="smart-column-row">
       {cell('Bold',column,['Bold'])}
       {cell('Text',column,['TextSize','Alignment'])}
       {cell('Width',column,['Width'])}
     </div>
   </div>);
 };
 const renderDesignGroup=(group:string,showHeading:boolean)=>{
   const groupProperties=design2OtherProperties.filter(property=>designOtherCategory(property.id)===group);
   const columnProperties=groupProperties.filter(property=>cartColumnNumber(property.id)>0);
   return <div className="smart-others-property-group" key={group} role="group"
     aria-label={group} data-others-group={group}>
     {showHeading&&<div className="smart-others-property-heading">{group}</div>}
     <div className="smart-design2-supplemental">
       {group==='General'&&design2CountEditor}
       {group==='Spacing'&&design2PaddingEditor}
       {groupProperties.filter(property=>cartColumnNumber(property.id)===0)
         .map(property=><div className="smart-design2-supplemental-setting"
           key={property.id} data-others-property={property.id}>
           <span className="smart-design2-supplemental-label" title={property.label}>{property.label}</span>
           {controls(property)}
         </div>)}
     </div>
     {columnProperties.length>0&&<div className="smart-column-groups">{renderCartColumnGroups(columnProperties)}</div>}
   </div>;
 };
 // ---- Fixed property panel (Nov 2026): same sections, same order for every part. ----
 // Which slot (fill, border, size…) a Design property sits in, from its fixed row/column.
 const slotOf=(property:BuilderRibbonProperty)=>design2TemplateSlots.find(slot=>
   slot.row===property.designRow&&slot.order===property.designOrder)?.slotKey??'';
 const partProperties=tab==='Design2'?[1,2,3].flatMap(row=>sectionRow(activeDesign2Area,row)):[];
 const partSlot=(...keys:string[])=>keys.flatMap(key=>partProperties.filter(property=>slotOf(property)===key));
 // Numbered parts share one Part entry: Button 1–5, Field 1–10, Summary 1–2, Column 1–5.
 const partName=(area:string)=>{
   if(area==='Cart columns')return {base:'Column',n:0};
   const match=/^(Button|Field|Summary)(?: (\d+))?$/.exec(area);
   return match?{base:match[1],n:Number(match[2]??1)}:{base:area,n:0};
 };
 const partBases=[...new Set([...canvasDesign2Areas,...(design2Areas.includes('Focused')?['Focused']:[])].map(area=>partName(area).base))];
 const activePart=partName(activeDesign2Area);
 const partNumbers=activePart.base==='Column'?[1,2,3,4,5]
   :canvasDesign2Areas.filter(area=>partName(area).base===activePart.base&&partName(area).n>0)
     .map(area=>partName(area).n).sort((a,b)=>a-b);
 const numbered=partNumbers.length>1;
 const activeNumber=activePart.base==='Column'?selectedCartColumn??0:activePart.n;
 const areaFor=(base:string,n:number)=>canvasDesign2Areas.find(area=>partName(area).base===base&&partName(area).n===n)??base;
 const pickPart=(base:string)=>{
   if(base==='Column'){onInspectorSectionChange?.('Cart columns');onSelectCartColumn?.(selectedCartColumn??1);return;}
   const area=base==='Focused'?'Focused':canvasDesign2Areas.find(item=>partName(item).base===base);
   if(area)onInspectorSectionChange?.(area);
 };
 const pickNumber=(n:number)=>{
   if(activePart.base==='Column'){onSelectCartColumn?.(n);return;}
   onInspectorSectionChange?.(areaFor(activePart.base,n));
 };
 // Button N icon / shows (were in Others) belong to the Button part.
 const buttonExtras=(n:number)=>design2AreaExtraProperties.filter(property=>
   property.id==='customButton'+n+'Icon'||property.id==='customButton'+n+'Display');
 const placeholderCell=(label:string,key:string,icon?:ReactNode)=><div className="smart-compact-cell is-unused" key={key}>
   <span className="smart-compact-label">{icon&&<span className="smart-compact-icon" aria-hidden="true">{icon}</span>}{label}</span>
   <span className="smart-compact-empty" aria-hidden="true">—</span></div>;
 // Short label + icon per slot, as in the approved panel (same controls underneath).
 // Icons are ready-made elements (15px), so any icon component type fits.
 const slotLook:Record<string,[string,ReactNode]>={
   fill:['Fill',<PaintBucket size={15}/>],border:['Border',<SquareDashed size={15}/>],radius:['Radius',<RibbonCornerRadiusIcon/>],
   shadow:['Shadow',<Copy size={15}/>],shape:['Shape',<Shapes size={15}/>],shapeFill:['Shape fill',<PaintBucket size={15}/>],orientation:['Placement',<PanelTop size={15}/>],
   text:['Colour',<Baseline size={15}/>],size:['Size',<ALargeSmall size={15}/>],alignment:['Align',<AlignLeft size={15}/>],bold:['Bold',<Bold size={15}/>],wrap:['Wrap',<WrapText size={15}/>],
   width:['Width',<MoveHorizontal size={15}/>],height:['Height',<MoveVertical size={15}/>],placement:['Place',<ImageIcon size={15}/>],imageFill:['Fit',<Crop size={15}/>]
 };
 const compactCell=(property:BuilderRibbonProperty,label?:string,icon?:ReactNode)=>{
   const look=tab==='Design2'&&!label?slotLook[slotOf(property)]:undefined;
   const shown=label??look?.[0]??property.label;
   const mark=icon??look?.[1];
   return <div className="smart-compact-cell"
     key={property.id+':'+(property.designRow??'')+':'+(property.designOrder??'')}
     data-others-property={property.id} data-kind={property.kind}>
     <span className="smart-compact-label" title={property.label}>
       {mark&&<span className="smart-compact-icon" aria-hidden="true">{mark}</span>}{shown}</span>{controls(property,true)}</div>;
 };
 const fixedSection=(title:string,body:ReactNode,key=title)=>{
   const open=!foldedSections[key];
   return <section className="smart-inspector-section smart-fixed-section" data-fixed-section={key} key={key}>
     <button type="button" className="smart-fixed-heading" aria-expanded={open}
       onClick={()=>setFoldedSections(old=>({...old,[key]:open}))}>
       <span>{title}</span><ChevronDown size={15} aria-hidden="true"/></button>
     {open&&<div className="smart-inspector-section-content">{body}</div>}</section>;
 };
 // More properties: numbered sets, Show (on/off), Settings, Formulas. Same controls as before.
 const renderCompactProperties=(list:BuilderRibbonProperty[],extra?:ReactNode)=>{
   const sets=new Map<string,Map<number,BuilderRibbonProperty[]>>();
   const rest:BuilderRibbonProperty[]=[];
   for(const property of list){
     const match=/^(.*?)\s*(\d+)(?:\s+(.+))?$/.exec(property.label);
     if(!match||!match[1]){rest.push(property);continue;}
     const base=match[1].trim();
     const numbers=sets.get(base)??new Map<number,BuilderRibbonProperty[]>();
     numbers.set(Number(match[2]),[...(numbers.get(Number(match[2]))??[]),property]);
     sets.set(base,numbers);
   }
   for(const [base,numbers] of [...sets]){
     if(numbers.size<2){rest.push(...[...numbers.values()].flat());sets.delete(base);}
   }
   const shows=rest.filter(property=>property.kind==='boolean');
   const formulas=rest.filter(property=>property.kind==='expression');
   const settings=rest.filter(property=>property.kind!=='boolean'&&property.kind!=='expression');
   return <div className="smart-compact-groups">
     {[...sets].map(([base,numbers])=>{
       const all=[...numbers.entries()].sort((a,b)=>a[0]-b[0]);
       if(all.every(([,items])=>items.length===1))return <div className="smart-compact-group" key={base}>
         <div className="smart-compact-heading">{base}{all[0][1][0].label.replace(/^.*?\d+\s*/,'')?' '+all[0][1][0].label.replace(/^.*?\d+\s*/,''):''}</div>
         <div className="smart-compact-strip">{all.map(([n,items])=><div className="smart-compact-strip-item" key={n}
           data-others-property={items[0].id} title={items[0].label}>{controls(items[0],true)}<small>{n}</small></div>)}</div>
       </div>;
       const picked=numbers.has(numberedPick[base]??0)?numberedPick[base]:all[0][0];
       return <div className="smart-compact-group" key={base}>
         <div className="smart-compact-heading">{base}</div>
         <div className="smart-number-chips" role="radiogroup" aria-label={base+' number'}>
           {all.map(([n])=><button type="button" key={n} role="radio" aria-checked={n===picked}
             className={n===picked?'is-on':''} onClick={()=>setNumberedPick(old=>({...old,[base]:n}))}>{n}</button>)}
         </div>
         <div className="smart-compact-grid">{(numbers.get(picked)??[]).map(property=>compactCell(property,
           property.label.replace(/^.*?\d+\s*/,'')||property.label))}</div>
       </div>;
     })}
     {(shows.length>0)&&<div className="smart-compact-group"><div className="smart-compact-heading">Show</div>
       <div className="smart-compact-grid">{shows.map(property=>compactCell(property,property.label))}</div></div>}
     {(settings.length>0||extra)&&<div className="smart-compact-group"><div className="smart-compact-heading">Settings</div>
       <div className="smart-compact-grid">{extra}{settings.map(property=>compactCell(property,property.label))}</div></div>}
     {formulas.length>0&&<div className="smart-compact-group"><div className="smart-compact-heading">Formulas</div>
       <div className="smart-compact-grid is-wide">{formulas.map(property=>compactCell(property,property.label))}</div></div>}
   </div>;
 };
 // These sections follow Conditional Visibility in the parent editor, not Others.
 if(renderPanel&&tab==='Data'&&part==='source'){
   return <>{renderPanel({kind:'source',api,objects,canAdd:canAddSources&&sourceCount<100,
     add:()=>updateSourceCount(sourceCount+1),remove:removeSource,
     entries:sourceBaseProperty?Array.from({length:sourceCount},(_,i)=>{
       const index=i+1;
       const declared=definitions.find(item=>item.id===sourceKey(index)&&item.tab==='Data');
       return {index,state:propertyState({...(declared??sourceBaseProperty),id:sourceKey(index),
         components:declared?.components??(index>3&&canAddSources?sourceBaseProperty.components:[]),
         label:'Object '+index,default:'',valueKeys:undefined,defaultsOverrides:undefined})};
     }):[]})}</>;
 }
 if(renderPanel&&tab==='Design2'){
   const isButtonPart=(area:string)=>/^Button(?: \d+)?$/.test(area);
   const buttonNumber=(area:string)=>Number(/^Button (\d+)$/.exec(area)?.[1]??1);
   // Part list: only the parts this component has, i.e. a part with at least one property this
   // component supports (same test as propertyState). Body and the part being edited always stay.
   const supportedHere=(property:BuilderRibbonProperty)=>property.components.includes(api)&&
     (!sharedPropertyIds||sharedPropertyIds.includes(property.id));
   const partHasProperties=(area:string)=>area==='Body'||area===activeDesign2Area||[
     ...[1,2,3].flatMap(row=>sectionRow(area,row)),
     ...design2AreaExtraProperties.filter(item=>item.group===area||(isButtonPart(area)&&
       (item.id==='customButton'+buttonNumber(area)+'Icon'||item.id==='customButton'+buttonNumber(area)+'Display'))),
     ...(area==='Cart columns'?design2OtherProperties.filter(item=>cartColumnNumber(item.id)>0):[])
   ].some(supportedHere);
   const parts=[...canvasDesign2Areas,...(design2Areas.includes('Focused')?['Focused']:[])].filter(partHasProperties);
   const slotState=(area:string,slotKey:string)=>{
     const property=[1,2,3].flatMap(row=>sectionRow(area,row)).find(item=>slotOf(item)===slotKey);
     return property?propertyState(property):null;
   };
   const paddingKey=api==='smart_cart'?'tableSidePadding':api==='smart_card_grid'||api==='smart_id_card'||api==='smart_profile_grid'?'cardPadding':'numpadPadding';
   const paddingDefinition=definitionIndex.get(paddingKey);
   const gapDefinition=design2OtherProperties.find(item=>item.id==='gap');
   const countOptions=api==='smart_card_grid'||api==='smart_profile_grid'
     ?[{key:'cardsPerRow',label:'Columns'},{key:'cardsPerColumn',label:'Rows'}]:
     api==='smart_id_card'
     ?[{key:'cardsPerRow',label:'Columns'},{key:'cardsPerColumn',label:'Rows'},
       {key:'idCardFieldCount',label:'Fields'},{key:'idCardFieldColumns',label:'Field columns'}]:
     api==='smart_tabs'?[{key:'tabCount',label:'Count'},{key:'tabIndex',label:'Default tab'}]:
     api==='smart_cart'?[{key:'cardsPerRow',label:'Count'}]:
     api==='smart_dock'?[{key:'dockItemCount',label:'Count'}]:[];
   const countKeyNow=countOptions.some(option=>option.key===countKey)?countKey:(countOptions[0]?.key??'');
   const countDefinition=definitionIndex.get(countKeyNow);
   const bodyFont=activeDesign2Area==='Body';
   const fontParts=partFonts(properties);
   // Conditional formatting: Space Map's per-seat colour and border formulas, edited as rules in
   // their own section (same saved keys, so pages and the runtime are unchanged), not in More properties.
   const conditionalIds=['colourFormula','borderFormula'];
   const conditionalDefinition=(id:string)=>design2OtherProperties.find(item=>item.id===id&&supportedHere(item));
   const conditionalFill=conditionalDefinition('colourFormula');
   const conditionalBorder=conditionalDefinition('borderFormula');
   const conditional=conditionalFill||conditionalBorder?(()=>{
     const fill=conditionalFill?propertyState(conditionalFill):null;
     const border=conditionalBorder?propertyState(conditionalBorder):null;
     const keyOf=(property:BuilderRibbonProperty)=>property.valueKeys?.[api]??property.id;
     return {fill,border,objectName,
       fields:(object?.fields??[]).map(field=>({apiName:field.apiName,label:field.label})),
       write:(values:Record<string,string>)=>{
         const next:Record<string,string>={};
         if(conditionalFill&&fill?.enabled&&'colourFormula' in values)next[keyOf(conditionalFill)]=values.colourFormula;
         if(conditionalBorder&&border?.enabled&&'borderFormula' in values)next[keyOf(conditionalBorder)]=values.borderFormula;
         if(Object.keys(next).length)onChange({...properties,...next},Object.keys(next));
       }};
   })():null;
   const more=design2OtherProperties.filter(property=>
     ['General','Input & Text'].includes(designOtherCategory(property.id))&&cartColumnNumber(property.id)===0&&
     !conditionalIds.includes(property.id)&&
     !(canvasDesign2Areas.some(isButtonPart)&&/^customButton\d+(Icon|Display)$/.test(property.id)));
   return <>{renderPanel({kind:'design',api,parts,activePart:activeDesign2Area,
     choosePart:area=>onInspectorSectionChange?.(area),
     cartColumn:selectedCartColumn,chooseCartColumn:column=>onSelectCartColumn?.(column),
     slot:slotState,
     areaExtras:area=>{
       const extras=design2AreaExtraProperties.filter(item=>item.group===area&&item.id!=='tableSidePadding');
       const columns=area==='Cart columns'?design2OtherProperties.filter(item=>cartColumnNumber(item.id)>0):[];
       const buttons=isButtonPart(area)?design2AreaExtraProperties.filter(item=>
         item.id==='customButton'+buttonNumber(area)+'Icon'||item.id==='customButton'+buttonNumber(area)+'Display'):[];
       const seen=new Set<string>();
       return [...buttons,...extras,...columns].filter(item=>!seen.has(item.id)&&Boolean(seen.add(item.id))).map(propertyState);
     },
     more:more.map(propertyState),
     conditional,
     featureGroups:['Calendar','Keyboard','Dock','Chart'].map(name=>({name,
       items:design2OtherProperties.filter(item=>designOtherCategory(item.id)===name).map(propertyState)}))
       .filter(group=>group.items.length>0),
     padding:paddingDefinition?propertyState({...paddingDefinition,label:'Padding'}):null,
     gap:gapDefinition?propertyState({...gapDefinition,label:'Gap'}):null,
     count:{options:countOptions,key:countKeyNow,choose:setCountKey,
       state:countDefinition?propertyState({...countDefinition,label:countOptions.find(o=>o.key===countKeyNow)?.label??countDefinition.label}):null},
     font:{show:isTextArea(activeDesign2Area),
       value:bodyFont?(typeof properties.fontFamily==='string'?properties.fontFamily:''):fontParts[activeDesign2Area]??'',
       choose:key=>{
         if(bodyFont){const next={...properties};if(key)next.fontFamily=key;else delete next.fontFamily;onChange(next,['fontFamily']);return;}
         const nextParts={...fontParts};
         if(key)nextParts[activeDesign2Area]=key;else delete nextParts[activeDesign2Area];
         const next={...properties};
         if(Object.keys(nextParts).length)next.partFonts=nextParts;else delete next.partFonts;
         onChange(next,['partFonts']);
       }},
     position:{...position,set:layoutMode==='free-canvas'&&position&&onPositionChange
       ?(field,value)=>onPositionChange({...position,[field]:value},[field]):undefined},
     visible:{shown:componentVisible,set:onVisibleChange},
     arrange:design2Arrange})}</>;
 }
 if(tab==='Design2'&&part==='designTail')return <div
     className="smart-ribbon smart-design2-ribbon smart-design2-tail"
     data-smart-tab={tab} data-smart-api={api} data-smart-part={part}>
   {['Calendar','Keyboard','Dock','Chart'].map(group=>
     <section className="smart-inspector-section page-builder-dock-section smart-design2-feature-section"
       key={group} data-design-area={group} aria-label={group}>
       <button type="button" className="smart-inspector-section-toggle"
         aria-expanded={designSectionOpen(group)} onClick={()=>toggleDesignSection(group)}>
         <ChevronDown size={15} aria-hidden="true"/>{group}
       </button>
       {designSectionOpen(group)&&<div className="smart-inspector-section-content">
         {renderCompactProperties(design2OtherProperties.filter(property=>designOtherCategory(property.id)===group))}
       </div>}
     </section>)}
 </div>;
 return <div className={'smart-ribbon'+(tab==='Design2'?' smart-design2-ribbon':'')+
   (part==='formulaBar'?' smart-topbar-formula':part==='source'?' smart-design-source':'')}
  data-smart-tab={tab} data-smart-api={api} data-smart-part={part}
  data-compact-design={compactDesign?'true':'false'}
  data-three-row={compactDesign?'true':'false'} aria-label="Smart shared property ribbon">
  <input ref={uploadInput} className="smart-hidden-upload" type="file"
    accept="image/png,image/jpeg,image/gif,image/webp" aria-label="Select local image"
    onChange={event=>void selectLocalImage(event)} />
  {uploadError&&<div className="smart-upload-error" role="alert" title={uploadError}>{uploadError}</div>}
  {tab==='Design2'?<section className="smart-ribbon-group smart-design2-group"
      data-design-three-row="true" data-smart-tab="Design2" aria-label="Design 2 contextual properties">
    <div className="smart-design2-workbench">
      <section className="smart-inspector-section smart-design2-dimensions-section">
        <button type="button" className="smart-inspector-section-toggle"
          aria-expanded={!foldedSections.Layout}
          onClick={()=>setFoldedSections(old=>({...old,Layout:!old.Layout}))}>
          <ChevronDown size={15} aria-hidden="true"/>Layout
        </button>
        {!foldedSections.Layout&&<div className="smart-inspector-section-content">
      <div className="smart-design2-context" data-design-row={0}>
        {/* X, Y, W, H boxes (same canvas position as before) and the show/hide eye. */}
        <div className="smart-design2-dimensions cc-xywh" role="group" aria-label="Dimensions">
        {(['x','y','width','height'] as const).map(id=>{
          const property=definitionIndex.get(id);
          const letter={x:'X',y:'Y',width:'W',height:'H'}[id];
          return <label key={id} className="cc-box">
            <span className="cc-box-letter">{letter}</span>
            {property&&property.components.includes(api)
              ?controls({...property,tab:'Design2',group:'Position',designRow:0,designOrder:id==='x'?3:id==='y'?4:5,
                  designWidth:80,designHeight:26,designCaptionWidth:0},true)
              :<span className="cc-box-empty">—</span>}
          </label>;
        })}
        {(()=>{
          const shown=componentVisible;
          const toggle=onVisibleChange?()=>onVisibleChange(!componentVisible):undefined;
          return <button type="button" className="cc-icon smart-design2-visibility"
            aria-label="Component visibility" title="Show / hide component"
            aria-pressed={shown} disabled={!toggle} onClick={toggle}>
            {shown?<Eye size={14}/>:<EyeOff size={14}/>}
          </button>;
        })()}
        </div>
        {([['alignment','Align',<AlignLeft size={15}/>],['arrangement','Arrange',<Copy size={15}/>],
          ['dimensions','Size',<MoveHorizontal size={15}/>]] as const).map(([section,label,icon])=>
          <div className="smart-compact-row cc-actions-row" key={section}>
            <span className="smart-compact-label"><span className="smart-compact-icon" aria-hidden="true">{icon}</span>{label}</span>
            <Design2CanvasActions area={activeDesign2Area} arrange={design2Arrange} section={section}/>
          </div>)}
      </div>
        </div>}
      </section>
      <div className="smart-design2-area-list">
      {/* Fixed panel: Part, Appearance, Text, Size & spacing, Image. Always shown, always this
          order; choosing a part only enables/disables controls (SQL rules decide, as before). */}
      <div className="smart-fixed-panel" data-design-area={activeDesign2Area}>
      {fixedSection('Part',<>
        <div className="smart-compact-row">
          <span className="smart-compact-label"><span className="smart-compact-icon" aria-hidden="true"><LayoutGrid size={15}/></span>Part</span>
          <select className="cc-select smart-part-select" aria-label="Part" title="Part of the component to design (or click it on the canvas)"
            value={activePart.base} onChange={event=>pickPart(event.target.value)}>
            {partBases.map(base=><option key={base} value={base}>{base==='Cart columns'?'Column':base}</option>)}
          </select>
        </div>
        <div className={'smart-compact-row'+(numbered?'':' is-unused')}>
          <span className="smart-compact-label"><span className="smart-compact-icon" aria-hidden="true"><Hash size={15}/></span>Number</span>
          <div className="smart-number-chips" role="radiogroup" aria-label="Part number">
            {(numbered?partNumbers:[1,2,3,4,5]).map(n=><button type="button" key={n} role="radio"
              aria-checked={numbered&&n===activeNumber} disabled={!numbered}
              className={numbered&&n===activeNumber?'is-on':''} onClick={()=>pickNumber(n)}>{n}</button>)}
          </div>
        </div>
        <div className="smart-compact-grid">
          {(()=>{const extras=activePart.base==='Button'?buttonExtras(activeNumber||1):[];
            return extras.length?extras.map(property=>property.id.endsWith('Icon')?compactCell(property,'Icon',<Star size={15}/>):compactCell(property,'Shows',<Eye size={15}/>))
              :[placeholderCell('Icon','icon',<Star size={15}/>),placeholderCell('Shows','shows',<Eye size={15}/>)];})()}
        </div>
      </>,'Part')}
      {fixedSection('Appearance',<div className="smart-compact-grid">
        {partSlot('fill','border','radius','shadow','shape','shapeFill','orientation').map(property=>compactCell(property))}
        {activeDesign2Area==='Focused'&&design2AreaExtraProperties.filter(property=>property.group==='Focused').map(property=>compactCell(property,property.label))}
      </div>)}
      {fixedSection('Text',<>
        <div className="smart-compact-grid">{partSlot('text','size').map(property=>compactCell(property))}</div>
        <div className="smart-compact-row smart-style-row">
          <span className="smart-compact-label"><span className="smart-compact-icon" aria-hidden="true"><AlignLeft size={15}/></span>Style</span>
          <div className="smart-style-controls">{partSlot('bold','alignment','wrap').map(property=>
            <span key={property.id+':'+property.designOrder} data-others-property={property.id} title={property.label}>{controls(property,true)}</span>)}</div>
        </div>
          {isTextArea(activeDesign2Area)&&(()=>{
            // Font of the part being designed (Body = the whole component; other parts inherit it).
            const body=activeDesign2Area==='Body';
            const parts=partFonts(properties);
            const value=body?(typeof properties.fontFamily==='string'?properties.fontFamily:''):parts[activeDesign2Area]??'';
            const choose=(key:string)=>{
              if(body){
                const next={...properties};
                if(key)next.fontFamily=key;else delete next.fontFamily;
                onChange(next,['fontFamily']);return;
              }
              const nextParts={...parts};
              if(key)nextParts[activeDesign2Area]=key;else delete nextParts[activeDesign2Area];
              const next={...properties};
              if(Object.keys(nextParts).length)next.partFonts=nextParts;else delete next.partFonts;
              onChange(next,['partFonts']);
            };
            return <div className="smart-design2-supplemental" role="group" aria-label="Font">
              <div className="smart-design2-supplemental-setting" data-others-property="fontFamily">
                <span className="smart-design2-supplemental-label" title="Font">Font</span>
                <select aria-label={'Font ('+activeDesign2Area+')'} value={value}
                  title={body?'Font of the whole component':'Font of '+activeDesign2Area+' only'}
                  onChange={event=>choose(event.target.value)}>
                  <option value="">{body?'Page default (System)':'Same as component'}</option>
                  {FONT_CHOICES.map(choice=><option key={choice.key} value={choice.key}>{choice.label} — {choice.from}</option>)}
                </select>
              </div>
            </div>;
          })()}
      </>)}
      {fixedSection('Size & spacing',<div className="smart-compact-grid">
        {partSlot('width','height').map(property=>compactCell(property))}
        <div className="smart-compact-cell" data-others-property="padding"><span className="smart-compact-label">
          <span className="smart-compact-icon" aria-hidden="true"><Scan size={15}/></span>Padding</span>{design2PaddingEditor}</div>
        {(()=>{const gap=design2OtherProperties.find(property=>property.id==='gap');
          return gap?compactCell(gap,'Gap',<Columns2 size={15}/>):placeholderCell('Gap','gap',<Columns2 size={15}/>);})()}
      </div>)}
      {fixedSection('Image',<div className="smart-compact-grid">
        {partSlot('placement','imageFill').map(property=>compactCell(property))}
      </div>)}
      {activeDesign2Area==='Cart columns'&&selectedCartColumn&&
            <div className="smart-design2-supplemental" role="group"
              aria-label={`Column ${selectedCartColumn} properties`}>
              {renderCartColumnGroups(design2AreaExtraProperties.filter(property=>
                property.group==='Cart columns'&&cartColumnNumber(property.id)===selectedCartColumn))}
            </div>}
          {activeDesign2Area==='Table'&&design2AreaExtraProperties.some(property=>property.group==='Table'&&property.id!=='tableSidePadding')&&
            <div className="smart-design2-supplemental" role="group" aria-label="Table properties">
              <div className="smart-compact-grid">{design2AreaExtraProperties.filter(property=>property.group==='Table'&&property.id!=='tableSidePadding')
                .map(property=>compactCell(property,property.label))}</div>
            </div>}
      </div>

      <section className="smart-inspector-section smart-design2-area-section smart-design2-others-section" data-design-area="Others">
        <button type="button" className="smart-inspector-section-toggle"
          aria-expanded={designSectionOpen('Others')} onClick={()=>toggleDesignSection('Others')}>
          <ChevronDown size={15} aria-hidden="true"/>More properties
        </button>
        {designSectionOpen('Others')&&<div className="smart-inspector-section-content">
          <div className="smart-others-groups">
            {renderCompactProperties(design2OtherProperties.filter(property=>
              ['General','Input & Text'].includes(designOtherCategory(property.id))&&
              cartColumnNumber(property.id)===0&&
              !(canvasDesign2Areas.some(area=>partName(area).base==='Button')&&/^customButton\d+(Icon|Display)$/.test(property.id))),
              design2CountEditor)}
          </div>
        </div>}
      </section>
      </div>
    </div>
  </section>:tab==='Data'?<>
    {part!=='formulaBar'&&sections.filter(group=>group==='Source').map(section=>
      <section className="smart-inspector-section smart-source-section" key={section} aria-label="Object Source">
        <div className="smart-source-heading">
          <button type="button" className="smart-inspector-section-toggle"
            aria-expanded={designSectionOpen('Object Source')} onClick={()=>toggleDesignSection('Object Source')}>
            <ChevronDown size={15} aria-hidden="true"/>Object Source ({sourceObjectNames.length})
          </button>
        </div>
        {designSectionOpen('Object Source')&&<div className="smart-inspector-section-content">
          <div className="smart-source-entries">
            {sourceBaseProperty&&Array.from({length:sourceCount},(_,i)=>{
              const index=i+1;
              const declared=definitions.find(item=>item.id===sourceKey(index)&&item.tab==='Data');
              const objectProperty:BuilderRibbonProperty={...(declared??sourceBaseProperty),id:sourceKey(index),
                components:declared?.components??(index>3&&canAddSources?sourceBaseProperty.components:[]),
                label:'Object '+index,designCaption:'Object '+index,
                designWidth:150,designCaptionWidth:52,default:'',
                valueKeys:undefined,defaultsOverrides:undefined};
              return <div className="smart-source-entry smart-compact-cell" key={index}>
                <span className="smart-compact-label">Object {index}</span>
                {controls(objectProperty,true)}
                {index>1&&<button type="button" className="smart-source-remove"
                  title={'Remove Object '+index} aria-label={'Remove Object '+index}
                  onClick={()=>removeSource(index)}><X size={14} aria-hidden="true"/></button>}
              </div>;
            })}
          </div>
          <button type="button" className="smart-source-add-label"
            disabled={!canAddSources||sourceCount>=100}
            onClick={()=>updateSourceCount(sourceCount+1)}><Plus size={14} aria-hidden="true"/> Add Object</button>
        </div>}
      </section>)}
    {part!=='source'&&<div className="smart-data-workspace">
      <div className="smart-data-formula-bar" aria-label="Data expression or record filter formula">
        {/* An optional collection is a SOURCE of records, edited in this same bar. */}
        {hasItemsSource&&<button type="button" className="smart-data-items-source"
          aria-label="Select items source formula"
          title="Items source: optional formula supplying the component's records"
          aria-pressed={selectedDataField==='collectionFormula'}
          onClick={()=>{setSelectedDataField('collectionFormula');
            requestAnimationFrame(()=>formulaInputHost.current?.querySelector('input')?.focus());}}>
          Items
        </button>}
        <span className="smart-data-fx-prefix" aria-hidden="true">ƒx</span>
        <button type="button" className="smart-data-filter-button"
          aria-label="Configure record filters"
          title="Configure filters visually (same record filtering engine as the Formula Bar)"
          disabled={!object&&!canFilterSessionCollection}
          onClick={()=>{setSelectedDataField('__record_filter__');openFilters('Record');}}
          aria-haspopup="dialog">
          <SlidersHorizontal size={16}/>{filterCount>0&&
            <span className="smart-filter-count">{filterCount}</span>}
        </button>
        <button type="button" className="smart-data-image-upload"
          disabled={uploadBusy||!activeDataEnabled||activeDataProperty?.id!=='imageSource'||api!=='smart_image'}
          title={activeDataProperty?.id==='imageSource'&&api==='smart_image'?'Upload image':'Select an image field to enable upload'}
          aria-label="Upload image"
          onClick={()=>uploadInput.current?.click()}><ImagePlus size={17}/></button>
        <span className="smart-data-active-binding" aria-live="polite">
          {activeDataProperty?.id==='collectionFormula'?'Items source':activeDataProperty?canvasBinding?.componentId===componentId&&canvasBinding.propertyKey===activeDataProperty.id&&canvasBinding.displayLabel?canvasBinding.displayLabel:bindingDisplayLabel(api,activeDataProperty.id,activeDataProperty.label):'Record filter'}
        </span>
        <div ref={formulaInputHost} className="smart-data-formula-input">
          {filterFormulaSelected?<SmartFormulaField key="__record_filter__"
            label="Record filter formula" value={typeof properties.filterFormula==='string'?properties.filterFormula:''}
            disabled={!object&&!canFilterSessionCollection} onChange={changeRecordFilterFormula}
            validate={value=>validateRecordFilterFormula(value.trimStart().replace(/^=\s*/,''),availableFilterFields)}
            stateOptions={stateOptions}
            fields={availableFilterFields} objects={objects} rootObjectApiName={objectName}
            selectedSourceObjects={sourceObjects}/>:
          activeDataProperty?<SmartFormulaField key={activeDataProperty.id+':'+(canvasBinding?.itemId??canvasBinding?.itemIndex??'')}
            label={activeDataProperty.id==='collectionFormula'?'Items source':canvasBinding?.componentId===componentId&&canvasBinding.propertyKey===activeDataProperty.id&&canvasBinding.displayLabel?canvasBinding.displayLabel:bindingDisplayLabel(api,activeDataProperty.id,activeDataProperty.label)} value={activeDataValue}
            disabled={!activeDataEnabled} onChange={changeActiveDataFormula}
            validate={validateCollection} stateOptions={stateOptions}
            singleFieldOnly={api==='smart_toggle'&&activeDataProperty.id==='textSource'}
            fields={api==='smart_toggle'&&activeDataProperty.id==='textSource'
              ?(object?.fields??[]).filter(field=>['Checkbox','Boolean'].includes(field.dataType))
              :object?.fields??[]}
            objects={objects} rootObjectApiName={objectName} selectedSourceObjects={sourceObjects}
            mentionKind={activeDataProperty.id==='imageSource'?'image':'text'}/>:
            <input type="text" disabled aria-label="Formula (select a field first)"
              placeholder="Select a field's Fx button to edit its formula"/>}
        </div>

      </div>

    </div>}
  </>:sections.map(section=><section className="smart-ribbon-group" key={section}
     data-design-three-row={compactDesign?'true':undefined} data-smart-tab={tab} aria-label={section}
     style={compactDesign?{'--smart-section-width':sectionWidth(section)+'px'} as CSSProperties:undefined}>
   <div className="smart-ribbon-items">
     {compactDesign?<>{[1,2,3].map(row=><div className="smart-ribbon-row" key={row}
       data-design-row={row}>{sectionRow(section,row).map(property=>controls(property))}</div>)}</>:
       visible.filter(p=>p.group===section).map(property=>controls(property))}
   </div>
   <span className="smart-ribbon-caption">{section}</span>
  </section>)}
  {filtersOpen&&createPortal(<div className="smart-dialog-backdrop smart-filter-backdrop"
       role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setFiltersOpen(false);}}>
    <section className="smart-dialog smart-filter-dialog smart-record-filter-dialog" role="dialog" aria-modal="true"
      aria-label="Record filters" onKeyDown={e=>{if(e.key==='Escape')setFiltersOpen(false);}}>
     <header><div><strong>Filter Records</strong>
       <span>{object?.label??'Session Collection'} · {scopedFilterId?filterTarget+' only':'All records'}</span></div>
       <button type="button" autoFocus onClick={()=>setFiltersOpen(false)}>Done</button></header>
     <div className="smart-filter-dialog-body">
       {(object||canFilterSessionCollection)?<RecordFilterEditor compact title={scopedFilterId?filterTarget+' value':(object?.label??'Session Collection')+' records'} fields={availableFilterFields} objects={objects} rootObjectApiName={objectName}
         stateOptions={stateOptions}
         filters={scopedFilterId?(modalFieldRule?.filters??[]):Array.isArray(properties.filters)?properties.filters:[]}
         formula={scopedFilterId?(modalFieldRule?.filterFormula??''):typeof properties.filterFormula==='string'?properties.filterFormula:''}
         mode={scopedFilterId
           ?(modalFieldRule?.filterMode??((modalFieldRule?.filterFormula??'').trim()?'Formula':'Field'))
           :(properties.filterMode==='Field'||properties.filterMode==='Formula'?properties.filterMode
             :typeof properties.filterFormula==='string'&&properties.filterFormula.trim()?'Formula':'Field')}
         onModeChange={filterMode=>scopedFilterId
           ?updateFieldFilter(scopedFilterId,{filterMode})
           :onChange({...properties,filterMode},['filterMode'])}
         onFormulaChange={filterFormula=>scopedFilterId?updateFieldFilter(scopedFilterId,{filterFormula}):onChange({...properties,filterFormula},['filterFormula'])}
         logic={scopedFilterId?(modalFieldRule?.filterLogic??'AND'):properties.filterLogic==='OR'?'OR':'AND'}
         onLogicChange={filterLogic=>scopedFilterId?updateFieldFilter(scopedFilterId,{filterLogic}):onChange({...properties,filterLogic},['filterLogic'])}
         onChange={filters=>scopedFilterId?updateFieldFilter(scopedFilterId,{filters}):onChange({...properties,filters},['filters'])}/>:
         <p>Choose an Object or bind a named Collection to configure filters.</p>}
       {object&&!scopedFilterId?<div className="smart-record-sort" role="group" aria-label="Record order">
         <label>Sort records by
          <select className="form-control" value={typeof properties.sortField==='string'?properties.sortField:''}
            onChange={e=>onChange({...properties,sortField:e.target.value||undefined},['sortField'])}>
           <option value="">Default (oldest first)</option>
           {(object.fields??[]).map(field=><option key={field.apiName} value={field.apiName}>{field.label||field.apiName}</option>)}
          </select></label>
         <label>Direction
          <select className="form-control" value={properties.sortDirection==='desc'?'desc':'asc'}
            disabled={typeof properties.sortField!=='string'||!properties.sortField}
            onChange={e=>onChange({...properties,sortDirection:e.target.value},['sortDirection'])}>
           <option value="asc">Ascending</option><option value="desc">Descending</option>
          </select></label>
       </div>:null}
     </div>
    </section></div>,document.body)}
 </div>;
}
