import {applyFillGradients} from "../smart/shared/fillGradient.mjs";
import {hiddenByShowWhen} from "../shared/showWhen.js";
import {FORMATS,cameraSupported,keyWedge,nativeReader,repeatGuard} from "./scannerCore.mjs";
import jsQR from "./jsqr.vendor.js";

/**
 * Smart Scanner: reads barcodes and QR codes.
 * - Camera: the browser's own barcode reader (fast, no download). Back camera, about 8 reads a
 *   second; the same code is only sent again after 1.5 s. A beep and a short buzz on each read.
 *   Browsers without it (iPhone/iPad Safari) read QR codes with the bundled jsQR reader.
 * - USB / Bluetooth scanner: works on the page with no tap (fast keys ending in Enter), unless
 *   someone is typing in a text box.
 * Each code fires "Code scanned" with @event.value.
 * Properties: Scanner keeps camera on (scannerContinuous, else it stops after one code) and
 * Scanner starts camera (scannerAutoStart). Label = the start button text.
 */
let audio=null;
function beep(){
 try{
  audio=audio||new (globalThis.AudioContext||globalThis.webkitAudioContext)();
  const osc=audio.createOscillator(),gain=audio.createGain();
  osc.frequency.value=1800;gain.gain.value=0.08;osc.connect(gain);gain.connect(audio.destination);
  osc.start();osc.stop(audio.currentTime+0.07);
 }catch{/* no sound is fine */}
 try{navigator.vibrate?.(40);}catch{/* no buzz is fine */}
}

export default function SmartComponent(rawProps){const p=applyFillGradients(rawProps);
 const live=!p.builderPreview&&!p.previewOnly&&!p.editing&&!p.designMode;
 const continuous=p.scannerContinuous!==false;
 const [on,setOn]=React.useState(false);
 const [hit,setHit]=React.useState(false);
 const [last,setLast]=React.useState("");
 const [problem,setProblem]=React.useState("");
 const video=React.useRef(null);
 const root=React.useRef(null);
 const guard=React.useRef(repeatGuard());
 const fireRef=React.useRef(null);
 fireRef.current=code=>{
  if(!guard.current(code))return false;
  setLast(code);setHit(true);setTimeout(()=>setHit(false),250);beep();
  if(typeof p.onAction==="function")void Promise.resolve(p.onAction({event:"scan",value:code})).catch(()=>{});
  return true;
 };

 // Hardware scanner: listens on the whole page (not while typing in a box).
 React.useEffect(()=>{
  if(!live||p.disabled===true)return;
  const feed=keyWedge(code=>fireRef.current(code));
  const onKey=event=>{
   // On a page or tab that is not open.
   if(root.current&&!root.current.getClientRects().length)return;
   const t=event.target;
   if(t instanceof Element&&t.closest("input,textarea,select,[contenteditable='true'],[contenteditable='']"))return;
   if(event.ctrlKey||event.metaKey||event.altKey)return;
   if(feed(event.key))event.preventDefault();
  };
  window.addEventListener("keydown",onKey,true);
  return ()=>window.removeEventListener("keydown",onKey,true);
 },[live,p.disabled]);

 // Start the camera when asked (or at once with Scanner starts camera on).
 React.useEffect(()=>{if(live&&p.scannerAutoStart===true&&cameraSupported())setOn(true);},[live,p.scannerAutoStart]);

 React.useEffect(()=>{
  if(!on||!live)return;
  let stream,stopped=false,timer;
  const native=nativeReader()?new globalThis.BarcodeDetector({formats:FORMATS}):null;
  // jsQR reads a small copy of the frame (640 px wide is plenty for a QR, and fast on a phone).
  const canvas=native?null:document.createElement("canvas");
  const context=canvas?.getContext("2d",{willReadFrequently:true});
  const read=async el=>{
   if(native)return (await native.detect(el).catch(()=>[]))[0]?.rawValue;
   const scale=Math.min(1,640/(el.videoWidth||640));
   const w=Math.round((el.videoWidth||640)*scale),h=Math.round((el.videoHeight||480)*scale);
   if(!w||!h)return undefined;
   canvas.width=w;canvas.height=h;context.drawImage(el,0,0,w,h);
   const image=context.getImageData(0,0,w,h);
   return jsQR(image.data,w,h,{inversionAttempts:"dontInvert"})?.data||undefined;
  };
  (async()=>{
   try{
    stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:"environment"},
     width:{ideal:1280},height:{ideal:720},advanced:[{focusMode:"continuous"}]}});
    if(stopped)return;
    const el=video.current;el.srcObject=stream;await el.play();
    const tick=async()=>{
     if(stopped)return;
     if(el.readyState>=2){
      const code=await read(el);
      if(code&&fireRef.current(code)&&!continuous){setOn(false);return;}
     }
     timer=setTimeout(tick,120);
    };
    tick();
   }catch(error){
    if(!stopped){setOn(false);setProblem(error?.name==="NotAllowedError"?"Allow the camera for this site, then try again."
     :"The camera could not start.");}
   }
  })();
  // A hidden page (tab switched, screen off) frees the camera.
  const onHide=()=>{if(document.hidden)setOn(false);};
  document.addEventListener("visibilitychange",onHide);
  return ()=>{stopped=true;clearTimeout(timer);stream?.getTracks().forEach(t=>t.stop());document.removeEventListener("visibilitychange",onHide);};
 },[on,live,continuous]);

 if(hiddenByShowWhen(p))return <span data-smart-hidden="true" hidden/>;
 const style={borderRadius:p.radius,border:p.borderColor?"1px solid "+p.borderColor:undefined};
 const startText=typeof p.label==="string"&&p.label?p.label:"Scan with camera";
 if(!on)return <div className="smart-scanner" style={style} ref={root}>
  <div className="smart-scanner-idle" style={{background:p.backgroundColor||undefined,color:p.labelColor||undefined}}>
   {cameraSupported()||!live
    ?<button type="button" disabled={!live||p.disabled===true} onClick={()=>{setProblem("");setOn(true);}}>{startText}</button>
    :<span>This browser has no camera access. A USB or Bluetooth scanner still works.</span>}
   {problem&&<span>{problem}</span>}
   {live&&cameraSupported()&&!nativeReader()&&<span>On this device the camera reads QR codes; use a scanner for product barcodes.</span>}
   {last&&<span className="smart-scanner-last">Last: {last}</span>}
  </div>
 </div>;
 return <div className="smart-scanner" style={style} ref={root}>
  <video ref={video} muted playsInline/>
  <div className={"smart-scanner-frame"+(hit?" hit":"")}/>
  <div className="smart-scanner-bar">
   <span className="smart-scanner-last">{last?"Last: "+last:"Point at a barcode or QR"}</span>
   <button type="button" onClick={()=>setOn(false)}>Stop</button>
  </div>
 </div>;
}
