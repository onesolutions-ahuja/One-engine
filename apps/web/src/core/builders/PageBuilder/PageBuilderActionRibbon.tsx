import type {ScreenPickerApps} from './screenPickerTree';
import {useState,useEffect} from 'react';
import {Trash2, Eye, EyeOff} from 'lucide-react';
import type {FlowDefinitionMetadata,ObjectMetadata} from '../../metadata/Definitions/metadata';
import {metadataSelection} from '../../metadata/Definitions/metadataReferences';
import {supportsSmartActionEvent,dockItemEvents} from './SmartEventActionsRibbon';
import type {PageStateChoice} from './pageStateChoices';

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
/** One metadata-driven no-code action selector. Formulas and Flows are the only
 * choices for NEW actions. Legacy actions are retained and remain executable
 * until a user deliberately converts them; no business metadata is deleted.
 * Flow declarations belong to Flow Builder; existing action bindings remain intact.
 */

/** One short line of an event's code for its row (the first step). */
const codeSummary=(code:string)=>{
 const first=code.split('\n').map(line=>line.trim()).find(line=>line&&!line.startsWith("'"))??'';
 return first.length>34?first.slice(0,33)+'…':first||'Code';
};

export default function PageBuilderActionRibbon({
 actions,eventDefinitions,flows,selectedEvent:parentEvent,onSelectEvent,onChange,
 api='',selectedApis,mixedEventIds=[],mixedButtonVisibilityKeys=[],objects=[],pages=[],request,dataFields=[],disabled=false,
 buttonVisibility,onButtonVisibilityChange,stateOptions=[],ownerName='',dockItems=[],screenApps,onOpenCode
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
 /** Opens the Code Editor on this event (the same as double-clicking the component). */
 onOpenCode?:(event:string)=>void;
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
 const eventLabels=new Map(eventDefinitions.map(item=>[item.apiName,item.label]));
 const members=selectedApis?.length?selectedApis:[api];
 const isCartSelection=members.length>0&&members.every(member=>member==='smart_cart');
  const hasCustomButtons=members.length>0&&members.every(member=>
   member==='smart_cart'||member==='smart_card_grid'||member==='smart_numpad'||member==='smart_table');
 // An event the component declares itself (a Card Grid's "When a card is selected") is supported
 // too: before, a Smart component's own declared events showed "Not supported" and could not be opened.
 const declared=(key:string)=>eventDefinitions.some(item=>item.apiName===key);
 const supports=(key:string)=>members.every(member=>member.startsWith('smart_')
   ?supportsSmartActionEvent(member,key)||declared(key)
   :declared(key));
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
 const slotPicker=(slot:{key:string;label:string})=>{
   const saved=asBinding(actions[slot.key]);
   const type=String(saved.actionType??(saved.flowApiName?'Flow':''));
   const flow=metadataSelection(flows,saved.flowApiName);
   const flowName=String(flow?.apiName??saved.flowApiName??'');
   const available=supports(slot.key)&&!disabled;
   const isSelected=selectedEvent===slot.key;
   return <div key={slot.key} className={'pa-row page-action-slot'+(isSelected?' is-selected':'')+(available?'':' is-disabled')}
     data-action-event={slot.key}>
     <label className="pa-label" htmlFor={'page-action-'+slot.key}>{slot.label}</label>
     {/* Actions are written in the Code Editor; the row shows what the event does and opens it. */}
     <button type="button" className="pa-select pa-code-button" id={'page-action-'+slot.key}
       aria-label={slot.label+' code'} disabled={!available||!onOpenCode}
       title={!onOpenCode?'Select one component to edit its code':available?'Open the Code Editor on '+slot.label:'Not supported by this component'}
       onClick={()=>{onSelectEvent(slot.key);onOpenCode?.(slot.key);}}>
       {mixedEventIds.includes(slot.key)?'Mixed':!type?'Add code…':
        typeof saved.code==='string'?codeSummary(saved.code):
        type==='Flow'&&flowName?'FLOW('+flowName+')':type==='Formula'?codeSummary(String(saved.formula??'')):(legacyLabels[type]??type)}
     </button>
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
 // Same panel style as Design: a heading per section, one row per event (label left, what it
 // does on the right). Its code is written in the Code Editor (a row's button, or double-click).
 return <div className="pa-panel page-action-ribbon-workspace" aria-label="Actions">
   <section className="pa-section" aria-label="Events">
     <div className="pa-heading">Events<small>double-click a component to open its code</small></div>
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