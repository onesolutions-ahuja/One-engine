import {smartShapeAppearance} from "../smart/shared/SmartShapeAppearance.js";
import {applyNumpadKey,normalizeNumpadValue,numpadSettings} from "./numpadValue.mjs";
import {behindPopup,numpadKeyAction,onNumpadSelection,registerAlwaysNumpad,registerNumpad,takesKeys,typingElsewhere} from "./numpadKeyboard.mjs";
let numpadIds=0;
const BackspaceIcon=()=><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 5a2 2 0 0 0-1.344.519l-6.328 5.74a1 1 0 0 0 0 1.481l6.328 5.741A2 2 0 0 0 10 19h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2z"/><path d="m12 9 6 6"/><path d="m18 9-6 6"/></svg>;
const size=(value,defaultValue,min=0,max=2000)=>{
 const n=Number(value);
 return Number.isFinite(n)?Math.max(min,Math.min(max,n)):defaultValue;
};
const shadow=value=>value==="large"?"0 8px 20px #0003":value==="medium"?"0 3px 9px #0003":"none";
/** The browser draws the dots itself, so a PIN box is no password box: Chrome filled its saved
 * password into those, and the PIN typed after it was "Wrong PIN". */
const pinDots=()=>typeof CSS!=="undefined"&&typeof CSS.supports==="function"&&CSS.supports("-webkit-text-security","disc");
const labels=["7","8","9","4","5","6","1","2","3","C","0","backspace"];
// PIN mode: phone / card machine order (1-2-3 on top).
const pinLabels=["1","2","3","4","5","6","7","8","9","C","0","backspace"];
// Decimal mode (money, weights): "." takes the place of C; hold ⌫ to clear.
const decimalLabels=["7","8","9","4","5","6","1","2","3",".","0","backspace"];
export default function SmartNumpad({p,fire,sourceValue,buttonLabels,given}){
 const settings=numpadSettings(p);
 const serial=JSON.stringify(settings);
 const [value,setValue]=React.useState(()=>normalizeNumpadValue(sourceValue,settings));
 const valueRef=React.useRef(value);
 const dirty=React.useRef(false);
 const sourceRef=React.useRef(String(sourceValue??""));
 const [focusedKey,setFocusedKey]=React.useState("");
 const inputRef=React.useRef(null);
 const holdTimer=React.useRef(null);
 const heldClear=React.useRef(false);
 React.useEffect(()=>()=>clearTimeout(holdTimer.current),[]);
 React.useEffect(()=>{
  const incoming=normalizeNumpadValue(sourceValue,settings);
  const prior=sourceRef.current;
  // A newly evaluated formula must not silently replace an actively edited value,
  // but a value an action gives (e.g. clear after "Cash in") always does.
  if(given||!dirty.current||valueRef.current===prior){
   valueRef.current=incoming;
   setValue(incoming);
   dirty.current=false;
  }
  sourceRef.current=incoming;
 },[sourceValue,serial,given]);
 const update=(next,event)=>{
  if(p.disabled||p.readonly===true||p.previewOnly===true)return;
  valueRef.current=next;dirty.current=true;setValue(next);
  // The shared Page Runtime publishes the edited value and invokes any
  // configured On Change action once. Never dispatch an unconfigured Flow.
  // The page always learns the new value (@ThisPage.amt.Value); the page only runs
  // an On Change action when one is configured.
  if(!p.builderPreview&&typeof p.onChange==="function")p.onChange(next);
  else fire("change",next);
  if(event&&p.actionFlows?.[event])fire(event,next);
 };
 const press=key=>{
  if(p.disabled||p.readonly===true)return;
  const event=key==="C"?"clear":key==="backspace"?"backspace":null;
  update(applyNumpadKey(valueRef.current,key,settings),event);
 };
 // Physical keyboard: only while this numpad is the selected one (last tapped).
 const [numpadId]=React.useState(()=>"numpad-"+(++numpadIds));
 const rootRef=React.useRef(null);
 const [isSelected,setSelected]=React.useState(false);
 React.useEffect(()=>onNumpadSelection(id=>setSelected(id===numpadId)),[numpadId]);
 const pressRef=React.useRef(null);
 pressRef.current=key=>{
  if(key==="enter"){if(p.actionFlows?.click)fire("click",valueRef.current);return;}
  press(key);
 };
 // Keyboard without tap: this numpad takes keys while no other numpad is tapped. A PIN keypad in
 // a popup box (the till's lock) always does: the ones behind it are out of reach.
 React.useEffect(()=>{
  if(p.builderPreview||p.previewOnly)return;
  const isLive=()=>{
   const root=rootRef.current;
   return !!root&&root.isConnected&&!root.closest("[inert]")&&root.getClientRects().length>0&&!behindPopup(root);
  };
  const forget=registerNumpad(numpadId,isLive);
  const stop=p.numpadKeyboardAlways===true||settings.mode==="pin"&&rootRef.current?.closest(".layer-popup-popup")
   ?registerAlwaysNumpad(numpadId,isLive):null;
  return ()=>{forget();stop?.();};
 },[numpadId,p.builderPreview,p.previewOnly,p.numpadKeyboardAlways,settings.mode]);
 React.useEffect(()=>{
  if(p.builderPreview||p.previewOnly)return;
  const onKey=event=>{
   if(!takesKeys(numpadId)||event.ctrlKey||event.metaKey||event.altKey)return;
   const root=rootRef.current;
   // Disabled (property or Disabled formula, which makes the frame inert) ignores keys.
   if(!root||!root.isConnected||root.closest("[inert]")||p.disabled===true||p.readonly===true)return;
   // On a tab that is not open.
   if(!root.getClientRects().length)return;
   // Its own box types natively; another text box keeps its keys.
   if(event.target===inputRef.current&&event.key!=="Enter")return;
   if(typingElsewhere(event.target,inputRef.current))return;
   const action=numpadKeyAction(event.key,settings.mode);
   if(!action)return;
   event.preventDefault();
   pressRef.current(action);
  };
  window.addEventListener("keydown",onKey);
  return ()=>window.removeEventListener("keydown",onKey);
 },[numpadId,p.builderPreview,p.previewOnly,p.disabled,p.readonly,settings.mode]);
 const isPin=settings.mode==="pin"||p.numpadMask===true;
 const headerAlign=["left","center","right"].includes(p.headerAlignment)?p.headerAlignment:"right";
 const headerStyle={
  width:p.numpadHeaderWidth?size(p.numpadHeaderWidth,100,50,100)+"%":"100%",height:size(p.headerBoxHeight,60,30,300),
  background:p.headerBodyColor||"#fff",border:"1px solid "+(p.headerBorderColor||"#cbd5e1"),
  borderRadius:size(p.numpadHeaderRadius,8,0,128),boxShadow:shadow(p.numpadHeaderShadow),
  color:p.headerTextColor||"#0f172a",fontSize:size(p.headerTextSize,26,10,96),
  fontWeight:p.headerBold===false?400:700,textAlign:headerAlign,
  minWidth:0,padding:"8px "+(p.numpadSuffix?"42px":"12px")+" 8px "+(p.numpadPrefix?"42px":"12px"),boxSizing:"border-box"
 };
 const baseKey={
  background:p.numpadKeyFill||"#f1f5f9",border:"1px solid "+(p.numpadKeyBorderColor||"#cbd5e1"),
  color:p.numpadKeyTextColor||"#0f172a",fontSize:size(p.numpadKeyTextSize,20,10,96),
  fontWeight:p.numpadKeyBold===true?700:400,
  borderRadius:size(p.numpadKeyRadius,9,0,128),boxShadow:shadow(p.numpadKeyShadow),
  height:size(p.numpadKeyHeight,52,28,200),
  width:p.numpadKeyWidth?size(p.numpadKeyWidth,100,20,400)+"px":"100%",maxWidth:"100%",
  justifySelf:"center",minWidth:0,justifyContent:p.numpadKeyAlignment==="left"?"flex-start":p.numpadKeyAlignment==="right"?"flex-end":"center",
  ...smartShapeAppearance(p.numpadKeyShape||"shape:rectangle",size(p.numpadKeyRadius,9,0,128))
 };
 // Round keys (lock-pad look): with no key width set, an oval key is a circle.
 const round=p.numpadKeyShape==="shape:oval"&&!p.numpadKeyWidth;
 if(round){baseKey.width=baseKey.height+"px";baseKey.aspectRatio="1";}
 // On round keys, ⌫ / C / . are plain text keys (no fill), like the lock pad.
 const textKey=round?{...baseKey,background:"transparent",border:"1px solid transparent",boxShadow:"none"}:baseKey;
 const focusStyle={
  background:p.numpadFocusedFill||"#dbeafe",
  // Full border, like baseKey: React drops a lone borderColor without restoring the key's own colour.
  border:"1px solid "+(p.numpadFocusedBorderColor||"#2563eb"),
  color:p.numpadFocusedTextColor||"#1d4ed8",
  boxShadow:shadow(p.numpadFocusedShadow),
  borderRadius:size(p.numpadFocusedRadius,9,0,128),
  fontSize:size(p.numpadFocusedTextSize,20,10,96),fontWeight:p.numpadFocusedBold===true?700:400
 };
 // PIN keys never show the pressed look, so nobody can read the PIN off the keypad.
 const sharedButton=(key,label,style,onClick,custom=false)=><button
  key={key} type="button" className="smart-numpad-key"
  disabled={p.disabled===true||p.readonly===true||p.previewOnly===true}
  aria-label={key==="backspace"?"Backspace (hold to clear)":key==="C"?"Clear":key==="."?"Decimal point":custom?label:key}
  data-numpad-key={key} data-numpad-custom={custom?"true":undefined}
  data-design-area={p.builderPreview?(custom?"Button "+(Number(String(key).slice(-1))+1):"Button"):undefined}
  data-md-bind={p.builderPreview&&custom?key+"Label":undefined}
  data-md-bind-titles={p.builderPreview&&custom?"Custom button label":undefined}
  onFocus={()=>setFocusedKey(key)} onBlur={()=>setFocusedKey(previous=>previous===key?"":previous)}
  onPointerDown={()=>{setFocusedKey(key);
   // Hold ⌫ for a moment to clear everything (decimal keypads have no C key).
   if(key==="backspace"){clearTimeout(holdTimer.current);
    holdTimer.current=setTimeout(()=>{heldClear.current=true;press("C");},600);}}}
  onPointerUp={()=>clearTimeout(holdTimer.current)}
  onPointerLeave={()=>{clearTimeout(holdTimer.current);setFocusedKey(previous=>previous===key?"":previous);}}
  onClick={onClick}
  style={{...style,...(focusedKey===key&&(custom||!isPin)?focusStyle:{})}}>{label}</button>;
 // Prefer the shared Gap setting; keep old saved Numpad Gap values readable.
 const gap=size(p.gap??p.numpadGap,8,0,48);
 const bodyStyle={
  background:p.backgroundColor||"transparent",border:p.borderColor?"1px solid "+p.borderColor:"none",
  borderRadius:size(p.radius,12,0,128),boxShadow:shadow(p.shadow),
  gap,padding:size(p.numpadPadding,10,0,80)
 };
 const customStyle=index=>{
  const prefix="customButton"+index;
  return {
   ...baseKey,
   background:p[prefix+"Fill"]||baseKey.background,
   border:"1px solid "+(p[prefix+"BorderColor"]||p.numpadKeyBorderColor||"#cbd5e1"),
   borderRadius:size(p[prefix+"Radius"],9,0,128),
   height:size(p[prefix+"Height"],52,28,200),
   width:p[prefix+"Width"]?size(p[prefix+"Width"],100,20,400)+"px":"100%",maxWidth:"100%",
   color:p[prefix+"TextColor"]||baseKey.color,
   fontSize:size(p[prefix+"TextSize"],16,10,96),
   fontWeight:p[prefix+"Bold"]===true?700:400,
   boxShadow:shadow(p[prefix+"Shadow"]),
   justifyContent:p[prefix+"Alignment"]==="left"?"flex-start":p[prefix+"Alignment"]==="right"?"flex-end":"center",
   ...smartShapeAppearance(p[prefix+"Shape"]||"shape:rectangle",size(p[prefix+"Radius"],9,0,128))
  };
 };
 return <div ref={rootRef} className={"smart-numpad"+(isSelected?" is-selected":"")} style={bodyStyle}
  aria-label="Numeric keypad" data-numpad-id={numpadId}>
  <div data-design-area={p.builderPreview?"Header":undefined} className="smart-numpad-input-wrap" style={{position:"relative"}}>
   {p.numpadPrefix&&!isPin&&<span className="smart-numpad-prefix" aria-hidden="true">{p.numpadPrefix}</span>}
   <input ref={inputRef} type={isPin&&!pinDots()?"password":"text"}
    className="smart-numpad-input" style={isPin&&value?{...headerStyle,WebkitTextSecurity:"disc"}:headerStyle}
    data-md-bind={p.builderPreview?"textSource":undefined}
    data-md-bind-titles={p.builderPreview?"Initial input value":undefined}
    inputMode={settings.mode==="decimal"?"decimal":"numeric"} autoComplete={isPin?"one-time-code":"off"}
    data-1p-ignore={isPin?"true":undefined} data-lpignore={isPin?"true":undefined} data-bwignore={isPin?"true":undefined}
    aria-label={isPin?"PIN input":"Numpad input"}
    placeholder={String(p.numpadPlaceholder||(settings.mode==="date"?"DD/MM/YYYY":"Enter number"))}
    value={value}
    disabled={p.disabled===true||p.readonly===true||p.previewOnly===true}
    onChange={event=>update(normalizeNumpadValue(event.target.value,settings))}
    onKeyDown={event=>{if(event.key==="Enter"){event.preventDefault();
     if(p.actionFlows?.click)fire("click",valueRef.current);}}}/>
   {p.numpadSuffix&&!isPin&&<span className="smart-numpad-suffix" aria-hidden="true">{p.numpadSuffix}</span>}
  </div>
  <div className="smart-numpad-grid" style={{gap:gap}}>
   {(settings.mode==="decimal"?decimalLabels:settings.mode==="pin"?pinLabels:labels).map(key=>sharedButton(key,key==="backspace"?(round?<BackspaceIcon/>:"⌫"):key,
    /^[0-9]$/.test(key)?baseKey:textKey,()=>{
    if(heldClear.current){heldClear.current=false;return;}
    press(key);
   }))}
  </div>
  <div className="smart-numpad-custom-row" style={{gap:gap}}>
   {[1,2,3].filter(index=>p["customButton"+index+"Visible"]!==false).map(index=>sharedButton("customButton"+index,
    String(buttonLabels[index-1]||"Custom "+index),customStyle(index),
    ()=>{const event="customButton"+index;
     if(p.actionFlows?.[event])fire(event,valueRef.current);},true))}
  </div>
 </div>;
}
