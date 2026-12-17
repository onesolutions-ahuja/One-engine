import {applyFillGradients} from "../smart/shared/fillGradient.mjs";
import {runComponentFormula} from "../shared/formulaCodeLookup.js";
import SmartChart from "./SmartChart.jsx";
import {hiddenByShowWhen} from "../shared/showWhen.js";
import {chartServerPlan,serverChartRows} from "./chartData.mjs";
import {tenantCompanyValue} from "../shared/TenantBrand.js";

const businessZone=()=>{try{return String(tenantCompanyValue("Timezone")||"");}catch{return "";}};
const hasFieldRules=rules=>Array.isArray(rules)?rules.length>0:Boolean(rules&&typeof rules==="object"&&Object.keys(rules).length);

/** Totals per bar from the server over ALL matching rows (same filters as this chart's list).
 * null while not possible or not answered yet: the chart then groups the rows it has loaded
 * (the old in-browser grouping, kept only as this fallback). */
function useServerChartRows(p){
 const object=p.objectApiName;
 const fields=(Array.isArray(p.objects)?p.objects.find(item=>item.apiName===object)?.fields:null)??[];
 const usable=typeof p.loadGroups==="function"&&object&&!p.builderPreview&&!p.previewOnly
  &&!hasFieldRules(p.dataFieldFilters??p.properties?.dataFieldFilters);
 const plan=usable?chartServerPlan(p,fields):null;
 const zone=plan?.dateTime?businessZone():"";
 const request=plan?{...plan.request,...(zone?{timeZone:zone}:{})}:null;
 const key=request?JSON.stringify([object,request]):"";
 const [answer,setAnswer]=React.useState({key:"",rows:null});
 const loader=React.useRef(p.loadGroups);
 loader.current=p.loadGroups;
 React.useEffect(()=>{
  if(!key)return;
  let live=true;
  // Read again whenever the list is (viewRevision): a save or live change moves the totals.
  Promise.resolve().then(()=>loader.current(request)).then(result=>{
   if(live)setAnswer({key,rows:serverChartRows(result?.groups,plan)});
  }).catch(()=>{if(live)setAnswer({key,rows:null});});
  return ()=>{live=false;};
 },[key,p.viewRevision]);
 return key&&answer.key===key?answer.rows:null;
}

/** Independent lazy-loaded renderer; records, formulas and permissions use the shared Core. */
export default function SmartComponent(rawProps){const p=applyFillGradients(rawProps);
 const serverRows=useServerChartRows(p);
 if(hiddenByShowWhen(p))return <span data-smart-hidden="true" hidden/>;
 if(serverRows)return <SmartChart p={p} records={serverRows} labelOf={row=>row.label} valueOf={row=>row.value}/>;
 const records=Array.isArray(p.records)?p.records:Array.isArray(p.items)?p.items:[];
 // Page code: the converted function for this column formula (rows of this chart).
 const expression=(value,row)=>typeof value==='string'&&value?runComponentFormula(p,value,row).value:undefined;
 const allowed=key=>row=>typeof p.fieldAllowed!=='function'||p.fieldAllowed(key,row);
 const labelAllowed=allowed('textSource'),valueAllowed=allowed('column2Source');
 // Label = Text Source; Value = Column 2 Source. Blank sources fall back to Name / Value fields.
 const labelOf=row=>labelAllowed(row)?(expression(p.textSource,row)??row?.Name??row?.Label):'';
 const valueOf=row=>valueAllowed(row)?(expression(p.column2Source,row)??row?.Value):0;
 return <SmartChart p={p} records={records} labelOf={labelOf} valueOf={valueOf}/>;
}
