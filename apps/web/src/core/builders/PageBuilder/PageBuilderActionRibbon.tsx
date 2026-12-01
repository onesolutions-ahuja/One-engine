import {loadScreenTargets} from './screenTargets';
import type {ScreenPickerApps} from './screenPickerTree';
import {modernizeFormula} from '../../../../../server/src/expression-engine/PageReferences.js';
import {isActionPlan} from '../../../../../server/src/expression-engine/ActionFormulas.js';
import {useState,useEffect} from 'react';
import {Trash2, Eye, EyeOff} from 'lucide-react';
import type {FlowDefinitionMetadata,ObjectMetadata} from '../../metadata/Definitions/metadata';
import {metadataReference,metadataSelection} from '../../metadata/Definitions/metadataReferences';
import {supportsSmartActionEvent,dockItemEvents} from './SmartEventActionsRibbon';
import SmartFormulaField from './SmartFormulaField';
import type {PageStateChoice} from './pageStateChoices';
import {isFlowActionFormula,validateFlowActionFormula} from '../../pages/PageRuntime/actionFlowFormula';

type Binding=Record<string,unknown>;
type EventOption={apiName:string;label:string};
const asBinding=(value:unknown):Binding=>
  value&&typeof value==='object'&&!Array.isArray(value)?value as Binding:{};
const eventSlots=[
 {key:'click',label:'On Click'},
 {key:'change',label:'On Change'},
 {key:'start',label:'On Session Start'}
] as const;
const componentSlots=[
 {key:'qtyIncrease',label:'+ Icon'},
 {key:'qtyDecrease',label:'− Icon'},
 {key:'customButton1',label:'Custom Button 1'},
 {key:'customButton2',label:'Custom Button 2'},
 {key:'customButton3',label:'Custom Button 3'},
 {key:'customButton4',label:'Custom Button 4'}
] as const;
type CartButtonKey=(typeof componentSlots)[number]['key'];
const legacyLabels:Record<string,string>={
 Navigate:'Open another page',SetFilter:'Filter a list',
 PageState:'Update page value',AdjustNumber:'Change number'
};
/** Convert legacy settings only when a user explicitly changes that event to
 * Formula. No migration runs on load, so published metadata remains stable. */
const legacyFormula=(binding:Binding,eventName:string,field:string,owner:string):string=>{
 const type=String(binding.actionType??'');
 const quoted=(value:string)=>JSON.stringify(value);
 if(type==='SetFilter'){
   const key=String(binding.filterKey??'category');
   return /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key)
     ?'@filter.'+key+' := @event.value':'';
 }
 if(type==='PageState'){
   const key=String(binding.stateKey??'');
   const original=String(binding.value??'$event.value');
   const expression=original==='$session'?'@ThisPage.Session.Id':
     original==='$event'?'@event.value':
     original.startsWith('$event.')?'@event.'+original.slice(7):
     original.startsWith('$')?modernizeFormula(original,()=>owner):quoted(original);
   // The value is saved by (and read from) this component: @ThisPage.<Me>.<key>.
   return /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key)&&owner
     ?'@ThisPage.'+owner+'.'+key+' := '+expression:'';
 }
 if(type==='Navigate'){
   const mode=String(binding.navigationTargetType??'Record List');
   const app=String(binding.navigationAppId??'');
   const page=String(binding.navigationPageApiName??'');
   const object=String(binding.navigationObjectApiName??'');
   if(mode==='App Page'&&app&&page)
     return '@navigate.page := '+quoted(app+'/'+page);
   if(mode==='App Home'&&app)return '@navigate.home := '+quoted(app);
   if(mode==='Record List'&&object)return '@navigate.list := '+quoted(object);
   return '';
 }
 if(type==='AdjustNumber'||eventName==='qtyIncrease'||eventName==='qtyDecrease'){
   return String(binding.formula??
     (eventName==='qtyDecrease'?binding.decrementFormula:binding.incrementFormula)??
     (field?'@'+field+(eventName==='qtyDecrease'?' - 1':' + 1'):''));
 }
 return String(binding.formula??'');
};

/** One metadata-driven no-code action selector. Formulas and Flows are the only
 * choices for NEW actions. Legacy actions are retained and remain executable
 * until a user deliberately converts them; no business metadata is deleted.
 * Flow declarations belong to Flow Builder; existing action bindings remain intact.
 */

type CalloutChoice={apiName:string;label:string;fields?:string[];outputs?:string[]};
const ACTION_LIST_TTL=60_000;
const actionLists=new Map<string,{at:number;value:Promise<unknown[]>;settled?:unknown[]}>();
function cachedActionList<T>(path:string):T[]|undefined{
 const entry=actionLists.get(path);
 return entry&&Date.now()-entry.at<ACTION_LIST_TTL?entry.settled as T[]|undefined:undefined;
}
function loadActionList<T>(request:<R>(path:string)=>Promise<R>,path:string):Promise<T[]>{
 const entry=actionLists.get(path);
 if(entry&&Date.now()-entry.at<ACTION_LIST_TTL)return entry.value as Promise<T[]>;
 const value=request<unknown>(path).then(items=>Array.isArray(items)?items:[]).catch(()=>{actionLists.delete(path);return [];});
 const next={at:Date.now(),value} as {at:number;value:Promise<unknown[]>;settled?:unknown[]};
 void value.then(items=>{next.settled=items;});
 actionLists.set(path,next);
 return value as Promise<T[]>;
}
const sameJson=(a:unknown,b:unknown)=>a===b||JSON.stringify(a)===JSON.stringify(b);

export default function PageBuilderActionRibbon({
 actions,eventDefinitions,flows,selectedEvent:parentEvent,onSelectEvent,onChange,
 api='',selectedApis,mixedEventIds=[],mixedButtonVisibilityKeys=[],objects=[],pages=[],request,dataFields=[],disabled=false,
 buttonVisibility,onButtonVisibilityChange,stateOptions=[],ownerName='',dockItems=[],screenApps
}:{
 actions:Binding;eventDefinitions:EventOption[];flows:FlowDefinitionMetadata[];
 selectedEvent:string;onSelectEvent:(name:string)=>void;
 onChange:(next:Binding,editedEvents?:readonly string[])=>void;api?:string;selectedApis?:readonly string[];
 mixedEventIds?:readonly string[];mixedButtonVisibilityKeys?:readonly string[];
 pages?:readonly {apiName:string;label:string;pageType:string;status:string}[];
 request?:<T>(path:string)=>Promise<T>;
 /** SCREEN picker: which app each page is in (this app first). */
 screenApps?:()=>ScreenPickerApps;
 objects?:readonly ObjectMetadata[];
 dataFields?:Array<{apiName:string;label:string;dataType:string}>;disabled?:boolean;
 stateOptions?:readonly PageStateChoice[];
 /** This component's page name: the owner of values its actions save. */
 ownerName?:string;
 /** Smart Dock: its visible items (1..count) so On Click can be set per item. */
 dockItems?:readonly {index:number;label:string}[];
 buttonVisibility?:Partial<Record<CartButtonKey,boolean>>;
 onButtonVisibilityChange?:(key:CartButtonKey,visible:boolean)=>void;
 // Deprecated parameters remain optional for existing Page Builder integrations.
 showDetails?:boolean;onToggleDetails?:()=>void;
}) {
 // Smart Dock: the item picked in "Dock item" stays picked even before it has an action
 // (the parent otherwise falls back to the first item that already has one).
 const isDock=Boolean(api||selectedApis?.length)&&(selectedApis?.length?selectedApis:[api]).every(member=>member==='smart_dock');
 const dockKeys=dockItemEvents as readonly string[];
 const [dockChoice,setDockChoice]=useState('');
 // A different dock (or component) starts again from its own selection.
 useEffect(()=>{setDockChoice('');},[ownerName]);
 const dockEvent=dockChoice||(dockKeys.includes(parentEvent)||parentEvent==='click'?parentEvent:'dockItem1');
 const selectedEvent=isDock?dockEvent:parentEvent;
 const active=Boolean(selectedEvent&&Object.prototype.hasOwnProperty.call(actions,selectedEvent));
 // Fetched once per minute, not every time the Actions tab opens: each answer used to
 // arrive after the tab was drawn and redraw the whole Page Builder again.
 const [credentials,setCredentials]=useState<Array<{apiName:string;label:string}>>(()=>cachedActionList('/action-formulas/credentials')??[]);
 const [callouts,setCallouts]=useState<CalloutChoice[]>(()=>cachedActionList('/action-formulas/callouts')??[]);
 useEffect(()=>{
  let active=true;
  // Installed connector operations for CALLOUT('Connector.Operation', ...): names, blanks and reply fields.
  if(request)void loadActionList<{apiName:string;label:string}>(request,'/action-formulas/credentials')
   .then(items=>{if(active)setCredentials(current=>sameJson(current,items)?current:items);});
  if(request)void loadActionList<CalloutChoice>(request,'/action-formulas/callouts')
   .then(items=>{if(active)setCallouts(current=>sameJson(current,items)?current:items);});
  return ()=>{active=false;};
 },[request]);
 const selected=asBinding(actions[selectedEvent]);
 const numericFields=dataFields.filter(field=>
  /^(Number|Currency|Percent|Integer|Decimal|Double|Float|Long|Short|Int)(\(|$)/i.test(field.dataType));
 const formulaFields=numericFields.map(field=>({...field,required:false,unique:false}));
 // The Flow dropdown and the formula bar are one action: a chosen Flow shows as
 // FLOW(ApiName), and editing it (e.g. IF(..., FLOW(A), FLOW(B))) makes it a Formula.
 const selectedFlow=active&&selected.actionType==='Flow'?metadataSelection(flows,selected.flowApiName):undefined;
 const selectedFlowName=String(selectedFlow?.apiName??(active&&selected.actionType==='Flow'?selected.flowApiName??'':''));
 // Show a blank editor for mixed values: selecting the primary's existing
 // Formula or Flow must still be a deliberate bulk change.
 const formulaValue=!active||mixedEventIds.includes(selectedEvent)?'':
   selected.actionType==='Formula'?String(selected.formula??'')
  :selected.actionType==='Flow'&&/^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(selectedFlowName)?'=FLOW('+selectedFlowName+')':'';
 // A dock item with no action yet: typing in the bar gives it a Formula.
 const formulaEditable=active&&(selected.actionType==='Formula'||selected.actionType==='Flow')||
   isDock&&!active&&Boolean(selectedEvent)&&!disabled;
 const availableFlows=flows.filter(flow=>flow.status==='Active'&&
  ['Autolaunched Flow','Screen Flow','In-Screen Flow'].includes(flow.flowType));
 const eventLabels=new Map(eventDefinitions.map(item=>[item.apiName,item.label]));
 const members=selectedApis?.length?selectedApis:[api];
 const isCartSelection=members.length>0&&members.every(member=>member==='smart_cart');
  const hasCustomButtons=members.length>0&&members.every(member=>
   member==='smart_cart'||member==='smart_card_grid'||member==='smart_numpad'||member==='smart_table');
 const supports=(key:string)=>members.every(member=>member.startsWith('smart_')
   ?supportsSmartActionEvent(member,key)
   :eventDefinitions.some(item=>item.apiName===key));
 const otherEvents=[...new Set([
   ...eventDefinitions.map(item=>item.apiName),
   ...Object.keys(actions)
 ])].filter(key=>!eventSlots.some(slot=>slot.key===key)&&
   !componentSlots.some(slot=>slot.key===key)&&!(isDock&&dockKeys.includes(key)));
 const [otherEvent,setOtherEvent]=useState('');
 const selectedOther=otherEvents.includes(selectedEvent)?selectedEvent:
   otherEvents.includes(otherEvent)?otherEvent:otherEvents[0]??'';
 // Component buttons: the one being edited, else the first with an action, else the first this component has.
 const [buttonChoice,setButtonChoice]=useState('');
 const chosenButton=componentSlots.find(slot=>slot.key===selectedEvent)
   ??componentSlots.find(slot=>slot.key===buttonChoice)
   ??componentSlots.find(slot=>actions[slot.key])
   ??componentSlots.find(slot=>supports(slot.key))??componentSlots[0];
 const emit=(next:Binding,event:string)=>onChange(next,[event]);
 const patch=(change:Binding)=>{
   if(disabled||!active)return;
   emit({...actions,[selectedEvent]:{...selected,...change}},selectedEvent);
 };
 const choose=(key:string,option:string)=>{
   if(disabled||!supports(key))return;
   const saved=asBinding(actions[key]??(
    (key==='qtyIncrease'||key==='qtyDecrease')?actions.qtyIcon:undefined));
   // Switching to Formula/Flow drops the old "Open another page" settings (they are now the formula).
   const previous=Object.fromEntries(Object.entries(saved).filter(([name])=>!/^navigation/.test(name)));
   if(!option){
     const next={...actions};delete next[key];
     emit(next,key);onSelectEvent(key);return;
   }
   if(option==='formula'){
     const preferred=numericFields.find(field=>/^(Quantity|Qty)$/i.test(field.apiName))??numericFields[0];
     const field=String(previous.fieldApiName??preferred?.apiName??'');
     const previousFormula=legacyFormula(saved,key,field,ownerName);
     const formula=previousFormula||(
       (key==='qtyDecrease'||key==='qtyIncrease')&&field
        ?'@'+field+(key==='qtyDecrease'?' - 1':' + 1'):'');
     emit({...actions,[key]:{...previous,actionType:'Formula',formula,
       ...(field&&(key==='qtyIncrease'||key==='qtyDecrease')?{fieldApiName:field}:{}),
       ...(key==='qtyDecrease'||key==='qtyIncrease'?{
         deltaSource:'$event.delta',minValue:previous.minValue??0,
         deleteOnZero:previous.deleteOnZero??true
       }:{})}},key);
   }else if(option==='flow'){
     emit({...actions,[key]:{...previous,actionType:'Flow',
       flowApiName:'',inputs:asBinding(previous.inputs)}},key);
   }else if(option.startsWith('flow:')){
     const flow=availableFlows.find(item=>item.apiName===option.slice(5));
     if(!flow)return;
     emit({...actions,[key]:{...previous,actionType:'Flow',
       flowApiName:flow.id?metadataReference(flow.id):flow.apiName,
       flowType:flow.flowType,inputs:asBinding(previous.inputs)}},key);
   }else return;
   onSelectEvent(key);
 };
 const slotPicker=(slot:{key:string;label:string})=>{
   const saved=asBinding(actions[slot.key]);
   const type=String(saved.actionType??(saved.flowApiName?'Flow':''));
   const flow=metadataSelection(flows,saved.flowApiName);
   const flowName=String(flow?.apiName??saved.flowApiName??'');
   const savedValue=type==='Flow'?(flowName?'flow:'+flowName:'flow')
     :type==='Formula'?'formula':type?'legacy:'+type:'';
   const selectedValue=mixedEventIds.includes(slot.key)?'':savedValue;
   const available=supports(slot.key)&&!disabled;
   const isSelected=selectedEvent===slot.key;
   return <div key={slot.key} className={'pa-row page-action-slot'+(isSelected?' is-selected':'')+(available?'':' is-disabled')}
     data-action-event={slot.key}>
     <label className="pa-label" htmlFor={'page-action-'+slot.key}>{slot.label}</label>
     <select className="pa-select" id={'page-action-'+slot.key} aria-label={slot.label+' action'}
       value={selectedValue} disabled={!available}
       onFocus={()=>{if(saved.actionType)onSelectEvent(slot.key);}}
       onChange={event=>choose(slot.key,event.target.value)}>
       <option value="">Choose action…</option>
       <option value="formula">Formula</option>
       <option value="flow">Flow</option>
       {availableFlows.map(flow=><option key={flow.apiName} value={'flow:'+flow.apiName}>
         {flow.label}</option>)}
       {type&&type!=='Formula'&&type!=='Flow'&&
         <option value={'legacy:'+type}>Existing: {legacyLabels[type]??type}</option>}
       {type==='Flow'&&flowName&&!availableFlows.some(item=>item.apiName===flowName)&&
         <option value={'flow:'+flowName}>{flowName} (saved/unavailable)</option>}
     </select>
     {(isCartSelection||hasCustomButtons&&slot.key.startsWith('customButton'))&&componentSlots.some(item=>item.key===slot.key)&&
       <button type="button" className="pa-icon page-action-visibility-toggle"
         aria-label={(mixedButtonVisibilityKeys.includes(slot.key)||
           buttonVisibility?.[slot.key as CartButtonKey]===false?'Show ':'Hide ')+slot.label}
         aria-pressed={mixedButtonVisibilityKeys.includes(slot.key)?'mixed':
           buttonVisibility?.[slot.key as CartButtonKey]!==false}
         title={(mixedButtonVisibilityKeys.includes(slot.key)?'Mixed selection — show all ':
           buttonVisibility?.[slot.key as CartButtonKey]===false?'Show ':'Hide ')+slot.label}
         disabled={disabled||!available||!onButtonVisibilityChange}
         onClick={()=>onButtonVisibilityChange?.(slot.key as CartButtonKey,
           mixedButtonVisibilityKeys.includes(slot.key)||
             buttonVisibility?.[slot.key as CartButtonKey]===false)}>
         {buttonVisibility?.[slot.key as CartButtonKey]===false?<EyeOff size={15}/>:<Eye size={15}/>}
       </button>}
     {isSelected&&active&&<button className="pa-icon pa-remove page-action-icon-remove" type="button"
       aria-label={'Remove '+slot.label+' action'} title={'Remove '+slot.label+' action'}
       disabled={disabled} onClick={()=>{
         const next={...actions};delete next[slot.key];emit(next,slot.key);onSelectEvent('');
       }}><Trash2 size={15}/></button>}
   </div>;
 };
 // Same panel style as Design: a heading per section, one row per event (label left,
 // action on the right), the formula for the selected event in its own section.
 return <div className="pa-panel page-action-ribbon-workspace" aria-label="Actions">
   <section className="pa-section" aria-label="Events">
     <div className="pa-heading">Events</div>
     <div className="page-action-compact-event-rows">
       {isDock&&<div className="pa-row page-action-dock-item" data-action-event="dockItem">
         <label className="pa-label" htmlFor="page-action-dock-item">Dock item</label>
         <select className="pa-select" id="page-action-dock-item" aria-label="Dock item" disabled={disabled} value={dockEvent}
           onChange={event=>{setDockChoice(event.target.value);onSelectEvent(event.target.value);}}>
           <option value="click">Any item{actions.click?' ✓':''}</option>
           {(dockItems.length?dockItems:[1,2,3,4].map(index=>({index,label:''}))).map(item=>{
             const key='dockItem'+item.index;
             return <option key={key} value={key}>
               {'Item '+item.index+(item.label?' – '+item.label:'')+(actions[key]?' ✓':'')}</option>;
           })}
         </select>
       </div>}
       {eventSlots.map(slot=>isDock&&slot.key==='click'
         ?slotPicker({key:dockEvent,label:'On Click'}):slotPicker(slot))}
     </div>
   </section>
   <section className="pa-section" aria-label="Formula">
     <div className="pa-heading">Formula<small>{selectedEvent?(eventLabels.get(selectedEvent)??selectedEvent):'pick an event'}</small></div>
     <div className="pa-formula" role="group" aria-label="Actions formula bar">
       <span className="pa-fx" aria-hidden="true"
         title={'Formula: @CartLine.Quantity + 1; @ThisPage.'+(ownerName||'Button1')+'.key := @event.value; @filter.key := @event.value; @navigate.page := "App/Page"; IF(@ThisPage.Cart1.Total > 500, FLOW(ApplePay), FLOW(CardMachine))'}>ƒx</span>
       <SmartFormulaField label="Selected action formula" rows={8} fields={formulaFields} objects={objects} actionPages={pages} actionCredentials={credentials} actionCallouts={callouts}
         loadScreenTargets={request?page=>loadScreenTargets(request,page):undefined} screenApps={screenApps}
         stateOptions={stateOptions}
         flowReferences={availableFlows.map(flow=>({apiName:flow.apiName,label:flow.label}))}
         validate={value=>!isActionPlan(value)&&isFlowActionFormula(value)?validateFlowActionFormula(value,flows):null}
         disabled={disabled||!formulaEditable}
         value={formulaValue}
         onChange={value=>{
           if(value===formulaValue)return;
           if(isDock&&!active){if(value.trim())emit({...actions,[selectedEvent]:{actionType:'Formula',formula:value}},selectedEvent);return;}
           patch(selected.actionType==='Formula'?{formula:value}:{actionType:'Formula',formula:value});
         }}/>
     </div>
   </section>
   {/* Buttons a component does not have stay listed, disabled. */}
   <section className="pa-section pa-section-custom" aria-label="Component buttons">
     <div className="pa-heading">Component buttons</div>
     <div className="page-action-compact-custom-grid">
       {/* One picker for the six buttons, then the chosen button's action (Formula / Flow, hide, remove). */}
       <div className="pa-row page-action-button-choice">
         <label className="pa-label" htmlFor="page-action-component-button">Button</label>
         <select className="pa-select" id="page-action-component-button" aria-label="Choose component button"
           disabled={disabled} value={chosenButton.key}
           onChange={event=>{setButtonChoice(event.target.value);
             if(actions[event.target.value])onSelectEvent(event.target.value);}}>
           {componentSlots.map(slot=><option key={slot.key} value={slot.key} disabled={!supports(slot.key)}>
             {slot.label+(actions[slot.key]?' ✓':'')}</option>)}
         </select>
       </div>
       {slotPicker(chosenButton)}
     </div>
   </section>
   {otherEvents.length>0&&<section className="pa-section" aria-label="Other events">
     <div className="pa-heading">Other events</div>
     <div className="pa-rows">
       <div className="pa-row">
         <label className="pa-label" htmlFor="page-action-other-event">Event</label>
         <select className="pa-select" id="page-action-other-event" aria-label="Other supported event" disabled={disabled}
           value={selectedOther} onChange={event=>{setOtherEvent(event.target.value);onSelectEvent(event.target.value);}}>
           {otherEvents.map(key=><option key={key} value={key}>{eventLabels.get(key)??key}</option>)}
         </select>
       </div>
       {selectedOther&&slotPicker({key:selectedOther,label:'Action'})}
     </div>
   </section>}
 </div>;
}