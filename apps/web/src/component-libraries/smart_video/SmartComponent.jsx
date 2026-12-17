import {applyFillGradients} from "../smart/shared/fillGradient.mjs";
import {runComponentFormula} from "../shared/formulaCodeLookup.js";
import {hiddenByShowWhen} from "../shared/showWhen.js";
import {videoList} from "./videoList.mjs";

/** Smart Video: like Smart Image, the source is metadata — a URL, a record field
 * (@Product.VideoUrl) or a formula. Several URLs separated by ";" (or new lines) play one
 * after another. Image Fill decides fit (fill = cover, fit = whole video, stretch).
 * Plays muted and on a loop unless the page says otherwise (browsers only autoplay muted). */
const fitFor=fill=>fill==="fit"?"contain":fill==="stretch"?"fill":"cover";
const off=value=>value===false||value==="false"||value===0||value==="0";

export default function SmartComponent(rawProps){const p=applyFillGradients(rawProps);
 const [index,setIndex]=React.useState(0);
 const records=Array.isArray(p.records)?p.records:Array.isArray(p.items)?p.items:[];
 const row=records[0]||p.record||{};
 const source=p.imageSource;
 let value=source;
 if(typeof source==="string"&&/^\s*=|^\s*@/.test(source)){
  value=runComponentFormula(p,source,row).value;
 }
 const list=videoList(value);
 const key=list.join(";");
 React.useEffect(()=>setIndex(0),[key]);
 if(hiddenByShowWhen(p))return <span data-smart-hidden="true" hidden/>;
 const design=p.editing||p.designMode||p.builderPreview;
 const box={borderRadius:p.radius,border:p.borderColor?"1px solid "+p.borderColor:undefined,
  background:p.backgroundColor||undefined,
  boxShadow:p.shadow==='large'?'0 8px 20px #0003':p.shadow==='medium'?'0 3px 9px #0003':p.shadow==='small'?'0 1px 4px #0002':undefined};
 if(!list.length)return design?<div className="smart-video smart-video-empty" style={box}>
  <span>Video: set Image Source to a video URL or field</span></div>:null;
 const current=list[Math.min(index,list.length-1)];
 const many=list.length>1;
 const ended=()=>{
  if(typeof p.onAction==="function"&&!design)void Promise.resolve(p.onAction({event:"ended",value:current})).catch(()=>{});
  if(many)setIndex(i=>(i+1)%list.length);
 };
 return <div className="smart-video" style={box}>
  <video key={current} src={current} style={{objectFit:fitFor(p.imageFill)}}
   autoPlay={!design&&!off(p.videoAutoplay)} muted={!off(p.videoMuted)} playsInline
   loop={!many&&!off(p.videoLoop)} controls={p.videoControls===true||p.videoControls==="true"}
   preload={design?"metadata":"auto"} onEnded={ended}/>
 </div>;
}
