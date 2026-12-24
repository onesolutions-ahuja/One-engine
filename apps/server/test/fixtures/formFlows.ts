/** Flows started from a button, most of them with forms. Used by publishGoParity.test.ts. */
type Config=Record<string,unknown>;
export type FlowStep={values?:unknown;outcome?:unknown;action?:string}|'later';
/** What a run is given, then every form's answer. '@Tea' is the Id of that item. */
export type FlowRun={flow:string;inputs?:unknown;steps?:FlowStep[]};

const flow=(apiName:string,elements:Array<[string,Config]>,connectors:Array<[number,number,string?,string?]>,resources:unknown[]=[],more:Config={})=>({
 apiName,label:apiName,flowType:'Screen Flow',status:'Active',resources,startConfig:{},tests:[],versions:[],
 elements:elements.map(([type,config],index)=>({id:index+1,type,label:type+(index+1),x:index*40,config})),
 connectors:connectors.map(([from,to,label='',kind='normal'],index)=>({id:String(index+1),from,to,kind,label})),...more});
const line=(count:number):Array<[number,number]>=>Array.from({length:count-1},(_,index)=>[index+1,index+2]);
const variable=(name:string,dataType='Text',more:Config={})=>({name,label:name,type:'Variable',dataType,isCollection:false,availableForInput:true,availableForOutput:true,...more});
const formula=(name:string,dataType:string,value:string,out=true)=>({name,label:name,type:'Formula',dataType,isCollection:false,availableForInput:false,availableForOutput:out,value});
const list=(name:string,dataType='Item',more:Config={})=>({name,label:name,type:'Record Collection',dataType,isCollection:true,availableForInput:true,availableForOutput:false,...more});
const field=(apiName:string,type='Text',more:Config={})=>({apiName,label:apiName,type,...more});
const auto={flowType:'Autolaunched Flow'};
const drinks=['Get Records',{object:'Item',conditions:[{field:'Kind',operator:'Equals',value:'Drink'}],sortField:'Name',sortOrder:'Ascending',recordLimit:'all',outputVariable:'Drinks'}] as [string,Config];
const save=(...values:Array<[string,unknown]>):[string,Config]=>['Create Records',{object:'Basket',fieldValues:values.map(([name,value])=>({field:name,value}))}];

/** Every value formula a flow can hold, made from Qty (number), Who (text), Yes (true/false), Day (date) and Tea (a record). */
const FORMULAS:Array<[string,string]>=[['Number','@Qty * 2'],['Number','@Qty + 0.1 + 0.2'],['Number','ROUND(@Qty / 3, 2)'],['Number','=@Qty - 1'],['Text','@Who & " x" & @Qty'],['Text','IF(@Qty > 3, "big", "small")'],
 ['Checkbox','AND(@Qty > 1, @Yes)'],['Checkbox','ISBLANK(@Who)'],['Text','UPPER(LEFT(@Who, 2)) & LOWER(@Who)'],['Number','LEN(@Who)'],['Text','TEXT(@Qty)'],['Number','VALUE("12.5") + 1'],
 ['Text','BLANKVALUE(@Nothing, "none")'],['Number','@Tea.Price * @Qty'],['Text','@Tea.Name & "/" & @Tea.Kind'],['Checkbox','@Tea.Active'],['Text','@Tea.Made'],['Number','MAX(1, @Qty, 3)'],
 ['Text','TEXT(YEAR(DATEVALUE(@Day))) & "-" & MONTH(DATEVALUE(@Day))'],['Date','ADDDAYS(DATEVALUE(@Day), 3)'],['Checkbox','CONTAINS(@Who, "am")'],['Number','IF(ISBLANK(@Nothing), 0, 1)'],['Checkbox','NOT(@Yes)'],['Text','@F1 & "|" & @F6'],
 ['Text','$User.Email'],['Text','$User.Name & $User.TimeZone & $User.Locale'],['Checkbox','$User.Id = $User.Id'],['Text','$Organization.Name'],['Checkbox','$Permission.Mix_Right'],['Text','BLANKVALUE($Profile.Name, "no profile")'],['Checkbox','ISNUMBER("5")'],['Number','FIND("m", @Who)'],['Checkbox','OR(@Qty = 5, @Who = "Ann")'],['Text','FORMAT(1234.5, "£#,##0.00")'],['Number','DAY(DATEVALUE(@Day))']];

/** What Get Records can ask: [conditions, more settings]. */
const FINDS:Array<[unknown[],Config?]>=[[[['Kind','Equals','Drink']]],[[['Kind','Equals',null]]],[[['Kind','Not Equals',null]]],[[['Kind','Not Equals','Drink']]],[[['Kind','Is Null']]],[[['Kind','Is Not Null']]],[[['Name','Contains','TEA']]],[[['Name','Starts With','t']]],
 [[['Name','Ends With','e']]],[[['Name','Does Not Contain','tea']]],[[['Name','Contains','_']]],[[['Price','Greater Than',3]]],[[['Price','Greater Than Or Equal To','3.2']]],[[['Price','Less Than',4]]],[[['Price','Less Than Or Equal To',4]]],[[['Price','Equals','4.00']]],[[['Price','Equals','abc']]],
 [[['Active','Equals',true]]],[[['Active','Not Equals',true]]],[[['Active','Equals','false']]],[[['Made','Greater Than','2026-12-01']]],[[['Made','Equals','2026-12-24']]],[[['Sold','Less Than','2026-12-24']]],[[['Name','Greater Than','D']]],[[['Name','Contains',5]]],[[['Price','Contains','4']]],[[['Name','Like','x']]],[[['Nope','Equals','x']]],
 [[['Price','Less Than',null]]],[[['Id','Equals','@Tea']]],[[['Id','Not Equals','@Tea']]],[[['OwnerId','Is Not Null']]],[[['Name','Equals','{!Word}']]],[[['Name','Equals','{!Unset}']]],[[['Name','equals','Tea'],['Price','greater_than',3],['Kind','=','x']]],
 [[['Kind','Equals','Drink'],['Price','Greater Than',3]],{conditionLogic:'All'}],[[['Kind','Equals','Food'],['Price','Less Than',3]],{conditionLogic:'Any'}],[[['Kind','Equals','Drink'],['Price','Greater Than',5],['Name','Contains','tea']],{conditionLogic:'1 AND (2 OR 3)'}],[[['Kind','Equals','Drink'],['Price','Greater Than',5]],{conditionLogic:'1 or 2'}],
 [[['Kind','Equals','Drink']],{conditionLogic:'1 AND 2'}],[[['Kind','Equals','Drink']],{conditionLogic:'(1'}],[[['Kind','Equals','Drink']],{conditionLogic:'1 XOR 1'}],[[['Kind','Equals','Drink']],{conditionLogic:''}],
 ...['Name','Price','Stock','Active','Made','Sold','Id','CreatedAt','LastModifiedDate','OwnerId'].flatMap(sortField=>['Ascending','desc'].map(sortOrder=>[[],{sortField,sortOrder,recordLimit:'3'}] as [unknown[],Config])),[[],{sortField:'Nope'}],[[],{fields:['Name','Kind']}],[[],{fields:'all',recordLimit:2}],[[],{ownerScope:'own'}],[[],{ownerScope:'direct'}],[[['Name','Equals','none']],{requireNonEmpty:true}]];
const CHOICES:Array<[unknown,string,unknown?]>=[['{!Who}','Equals','Sam'],['{!Who}','Not Equals','Sam'],['{!Qty}','Equals',5],['{!Qty}','Equals','5'],['{!Qty}','Greater Than',4],['{!Qty}','Greater Than','4'],['{!Qty}','Greater Than Or Equal To',5],['{!Qty}','Less Than',6],['{!Qty}','Less Than Or Equal To',5],
 ['{!Who}','Is Null'],['{!Who}','Is Not Null'],['{!Who}','Contains','a'],['{!Who}','Contains','A'],['{!Who}','Starts With','S'],['{!Who}','Ends With','m'],['{!Who}','Does Not Contain','z'],['{!Qty}','Contains','5'],['{!Yes}','Equals',true],['{!Yes}','Equals','true'],
 ['{!Tea.Price}','Greater Than','{!Qty}'],['{!Tea.Name}','Equals','Tea'],['@Who','Equals','@Who'],['plain','Equals','plain'],['{!Tea.Active}','Equals',true]];
const looked=(name:string,config:Config)=>flow(name,[['Start',{}],['Get Records',{object:'Item',recordLimit:'all',outputVariable:'Found',...config}],['Loop',{collection:'Found',loopVariable:'One'}],['Assignment',{variable:'Names',operator:'Add At End',value:'{!One.Name}'}],['Assignment',{variable:'Names',operator:'Add At End',value:name==='Find0'?'{!Text}':', '}],['End',{}]],
 [[1,2],[2,3],[3,4,'For Each'],[4,5],[5,3],[3,6,'After Last']],[list('Found'),variable('Names'),variable('Word'),variable('Unset'),{name:'Text',type:'Text Template',dataType:'Text',value:'{!One.Name}, '}],auto);

export const formFlows=()=>[
 ...FINDS.map(([conditions,more],index)=>looked('Find'+index,{conditions:(conditions as unknown[][]).map(([name,operator,value])=>({field:name,operator,...(value===undefined?{}:{value})})),...more})),
 flow('Choose',[['Start',{}],['Get Records',{object:'Item',conditions:[{field:'Name',operator:'Equals',value:'Tea'}],outputVariable:'Tea'}],...CHOICES.flatMap(([left,operator,right],index):Array<[string,Config]>=>[['Decision',{outcomes:[{label:'Yes',conditions:[{field:left,operator,...(right===undefined?{}:{value:right})}]}]}],
  ['Assignment',{variable:'Names',operator:'Add At End',value:index+' '}]]),['End',{}]],[[1,2],[2,3],...CHOICES.flatMap((_,index):Array<[number,number,string?]>=>[[3+index*2,4+index*2,'Yes'],[3+index*2,5+index*2,'Default'],[4+index*2,5+index*2]])],
  [variable('Names'),variable('Who'),variable('Qty','Number'),variable('Yes','Checkbox'),variable('Unset'),{name:'Tea',type:'Record',dataType:'Item',isCollection:false,availableForInput:false,availableForOutput:false}],auto),
 flow('Order',[['Start',{}],['Screen',{layout:'Two Columns',fields:[field('Who','Text',{required:true}),field('Qty','Number',{required:true,defaultValue:1}),field('Kind','Picklist',{choices:['Drink','Food']}),
   field('Size','Picklist',{choiceSetResource:'Sizes'}),field('Yes','Checkbox'),field('Note','Long Text'),field('Twice','Display'),field('Hello','Display Text',{text:'{!Hi} @Twice'}),{apiName:'Head',type:'Section',columns:2}],
   outcomes:[{name:'Save',label:'Save it'},{name:'Skip',label:'Skip'}]}],
  ['Decision',{outcomes:[{label:'Many',conditions:[{field:'Qty',operator:'Greater Than',value:3}]},{label:'Sure',conditions:[{field:'Yes',operator:'Equals',value:true},{field:'Kind',operator:'Is Not Null'}],conditionLogic:'All'}]}],
  ['Assignment',{variable:'Total',operator:'Assign',value:'{!Twice}'}],['Assignment',{variable:'Total',operator:'Add',value:0.5}],
  save(['Name','{!Hi}'],['Total','{!Total}'],['Open','{!Yes}']),['Screen',{fields:[field('Total','Number'),field('Hi','Display'),field('Again')]}],['End',{}]],
  [[1,2],[2,3,'Save it'],[2,8,'Skip'],[3,4,'Many'],[3,6,'Sure'],[3,7,'Default'],[4,5],[5,6],[6,7],[7,8]],
  [variable('Who'),variable('Qty','Number'),variable('Kind'),variable('Size'),variable('Yes','Checkbox'),variable('Note'),variable('Total','Number'),variable('Again'),formula('Twice','Number','@Qty * 2'),
   {name:'Sizes',type:'Choice Set',dataType:'Text',value:'Small\nMedium\r\n Large '},{name:'Hi',type:'Text Template',dataType:'Text',value:'Hello {!Who}, {!Qty} of {!Kind} {!Yes} {!Note}!',availableForOutput:true},
   {name:'Shop',type:'Constant',dataType:'Text',value:'Corner',availableForOutput:true},{name:'Rate',type:'Constant',dataType:'Number',value:'0.2',availableForOutput:true}]),
 flow('Pages',[['Start',{}],['Screen',{fields:[field('A','Text',{required:true})]}],['Screen',{fields:[field('B')]}],['Assignment',{variable:'Both',operator:'Assign',value:'{!A}'}],['Assignment',{variable:'Both',operator:'Add At End',value:'{!B}'}],
  ['Screen',{fields:[field('Both'),field('C')]}],['End',{}]],line(7),[variable('A'),variable('B'),variable('C'),variable('Both')]),
 flow('PickMany',[['Start',{}],drinks,['Screen',{fields:[field('Table','Data Table',{collection:'Drinks',multiselect:true,selectedRowsResource:'Picked',minimumSelections:1,maximumSelections:2,columns:['Name','Price']}),field('Why')]}],
  ['Loop',{collection:'Picked',loopVariable:'One',direction:'Last to first'}],save(['Name','{!One.Name}'],['Total','{!One.Price}'],['SessionKey','{!Why}']),['Screen',{fields:[field('Table','Data Table',{collection:'Picked',multiselect:true,selectedRowsResource:'Drinks'})]}],['End',{}]],
  [[1,2],[2,3],[3,4],[4,5,'For Each'],[5,4],[4,6,'After Last'],[6,7]],[list('Drinks'),list('Picked'),variable('Why')]),
 flow('PickOne',[['Start',{}],drinks,['Screen',{fields:[field('Row','Data Table',{collection:'Drinks',selectedRowsResource:'Picked'}),field('Look','Choice Lookup',{objectApiName:'Item',selectedRowsResource:'Seen',required:true}),field('Free','Choice Lookup',{objectApiName:'Item'})]}],
  save(['Name','{!Row}{!Look}'],['SessionKey','{!Look}']),['Screen',{fields:[field('Row'),field('Look'),field('Free')]}],['End',{}]],line(6),[list('Drinks'),list('Picked'),list('Seen'),variable('Row'),variable('Look'),variable('Free')]),
 flow('PickSave',[['Start',{}],drinks,['Screen',{fields:[field('Table','Data Table',{collection:'Drinks',multiselect:true,selectedRowsResource:'Picked',maximumSelections:2}),field('Why')]}],
  ['Loop',{collection:'Picked',loopVariable:'One',direction:'Last to first'}],save(['Name','{!One.Name}'],['Total','{!One.Price}'],['SessionKey','{!Why}']),['End',{}]],[[1,2],[2,3],[3,4],[4,5,'For Each'],[5,4],[4,6,'After Last']],[list('Drinks'),list('Picked'),variable('Why')]),
 flow('LookSave',[['Start',{}],['Screen',{fields:[field('Look','Choice Lookup',{objectApiName:'Item',selectedRowsResource:'Seen',required:true}),field('More','Choice Lookup',{objectApiName:'Item',selectedRowsResource:'Rest',multipleSelections:true})]}],
  ['Loop',{collection:'Rest',loopVariable:'One'}],['Update Records',{object:'Item',recordId:'{!One.Id}',fieldValues:[{field:'Kind',value:'picked'}]}],save(['Name','{!Look}']),['End',{}]],[[1,2],[2,3],[3,4,'For Each'],[4,3],[3,5,'After Last'],[5,6]],[list('Seen'),list('Rest'),variable('Look')]),
 ...(['First to last','Last to first'] as const).map((direction,index)=>flow('Each'+index,[['Start',{}],['Get Records',{object:'Item',conditions:[{field:'Price',operator:'Less Than',value:5}],sortField:'Price',sortOrder:'Descending',recordLimit:3,outputVariable:'Some'}],
  ['Loop',{collection:'Some',loopVariable:'One',direction}],['Assignment',{variable:'Label',operator:'Assign',value:'{!One.Name}'}],['Screen',{fields:[field('Label','Display'),field('Count','Number')]}],
  ['Update Records',{object:'Item',recordId:'{!One.Id}',fieldValues:[{field:'Stock',value:'{!Count}'}]}],['End',{}]],
  [[1,2],[2,3],[3,4,'For Each'],[4,5],[5,6],[6,3],[3,7,'After Last']],[list('Some'),variable('Label'),variable('Count','Number')])),
 flow('OneRecord',[['Start',{}],['Get Records',{object:'Item',conditions:[{field:'Name',operator:'Equals',value:'{!Name}'}],outputVariable:'It'}],['Screen',{fields:[field('Price','Number'),field('Shown','Display')]}],
  ['Decision',{outcomes:[{label:'Dearer',conditions:[{field:'It.Price',operator:'Less Than',value:'{!Price}'}]}]}],['Update Records',{object:'Item',recordId:'{!It.Id}',fieldValues:[{field:'Price',value:'{!Price}'}]}],['Screen',{fields:[field('Shown','Display')]}],['End',{}]],
  [[1,2],[2,3],[3,4],[4,5,'Dearer'],[4,6,'Default'],[5,6],[6,7]],[variable('Name'),variable('Price','Number'),formula('Shown','Text','@It.Name & " " & @It.Price & " " & @It.Made'),{name:'It',type:'Record',dataType:'Item',isCollection:false,availableForInput:false,availableForOutput:false}]),
 flow('Stops',[['Start',{}],['Screen',{fields:[field('X','Number')]}],save(['Name','lost'],['Total','{!Half}']),['End',{}]],line(4),[variable('X','Number'),formula('Half','Number','10 / @X')]),
 flow('Faulty',[['Start',{}],['Screen',{fields:[field('X')]}],save(['Name','kept']),save(['Name','{!X}'],['Total','not a number']),['Assignment',{variable:'Why',operator:'Assign',value:'{!$Flow.FaultMessage}'}],['Screen',{fields:[field('Why'),field('X')]}],['End',{}]],
  [[1,2],[2,3],[3,4],[4,7],[4,5,'','fault'],[5,6],[6,7]],[variable('X'),variable('Why')]),
 flow('Loose',[['Start',{}],['Screen',{fields:[field('X')],outcomes:[{name:'Go',label:'Go on'},{name:'Lost',label:'Nowhere'}]}],['End',{}]],[[1,2],[2,3,'Go']],[variable('X')]),
 flow('Later',[['Start',{}],['Screen',{fields:[field('X')]}],['Wait',{waitType:'Duration',amount:2,unit:'Minutes'}],save(['Name','{!X}'],['Total',2.5]),['Screen',{fields:[field('X')]}],save(['Name','after']),['End',{}]],line(7),[variable('X')]),
 flow('Undo',[['Start',{}],['Screen',{fields:[field('X')]}],save(['Name','{!X}']),['Roll Back Records',{}],save(['Name','second']),['Screen',{fields:[field('X')]}],['End',{}]],line(7),[variable('X')]),
 flow('Nothing',[['Start',{}],['Get Records',{object:'Item',conditions:[{field:'Name',operator:'Equals',value:'no such'}],recordLimit:'all',outputVariable:'Drinks'}],['Screen',{fields:[field('Table','Data Table',{collection:'Drinks',multiselect:true,selectedRowsResource:'Picked'})]}],
  ['Screen',{fields:[field('Table','Data Table',{collection:'Picked'})]}],['End',{}]],line(5),[list('Drinks'),list('Picked')]),
 // no form
 flow('Sums',[['Start',{}],['Get Records',{object:'Item',conditions:[{field:'Name',operator:'Equals',value:'Tea'}],outputVariable:'Tea'}],['End',{}]],line(3),
  [variable('Qty','Number'),variable('Who'),variable('Yes','Checkbox'),variable('Day','Date'),{...variable('Nothing'),value:'x'},{name:'Tea',type:'Record',dataType:'Item',isCollection:false,availableForInput:false,availableForOutput:false},
   ...FORMULAS.map(([dataType,value],index)=>formula('F'+(index+1),dataType,value))],auto),
 ...([['Number','@Who'],['Number','@Nothing'],['Checkbox','@Qty'],['Text','@Qty * 2'],['Number','1 / 0'],['Text','IF(TRUE, "a", @Nothing)'],['Text','IFERROR(1 / 0, "none")'],['Number','1 / @Qty / 0'],['Number','@Who & 1'],['Text','VALUE("abc")']] as const).map(([dataType,value],index)=>
  flow('Bad'+index,[['Start',{}],save(['Name','x'],['SessionKey','{!F}']),['End',{}]],line(3),[variable('Qty','Number'),variable('Who'),variable('Nothing'),formula('F',dataType,value)],auto)),
 flow('Lists',[['Start',{}],drinks,['Collection Filter',{collection:'Given',outputCollection:'Dear',conditions:[{field:'Price',operator:'Greater Than',value:3}]}],['Collection Sort',{collection:'Dear',outputCollection:'Dear2',sortField:'Name',sortOrder:'Descending'}],
  ['Transform',{collection:'Dear2',outputCollection:'Rows',mappings:[{sourceField:'Name',targetField:'Name'},{sourceField:'Price',targetField:'Total'}]}],['Create Records',{object:'Basket',recordSource:'collection',collection:'Rows',resultVariable:'Made'}],
  ['Loop',{collection:'Drinks',loopVariable:'One'}],['Assignment',{variable:'Names',operator:'Add At End',value:'{!One.Name}'}],['Assignment',{variable:'Given',operator:'Add',value:'{!One}'}],['Loop',{collection:'Given',loopVariable:'Two',direction:'Last to first'}],
  ['Assignment',{variable:'Names',operator:'Add At Beginning',value:'{!Two.Name}'}],['End',{}]],
  [[1,2],[2,3],[3,4],[4,5],[5,6],[6,7],[7,8,'For Each'],[8,9],[9,7],[7,10,'After Last'],[10,11,'For Each'],[11,10],[10,12,'After Last']],
  [list('Drinks'),list('Given'),list('Dear'),list('Dear2'),list('Rows','Basket'),list('Made','Basket'),variable('Names')],auto),
 flow('Parent',[['Start',{}],['Subflow',{flowApiName:'Child',inputValues:'In={!Who}\nTimes={!Qty}',outputValues:'Out=Back'}],['Screen',{fields:[field('Back')]}],['Subflow',{flowApiName:'Child',inputValues:'In={!Back}\nTimes=x'}],['End',{}]],line(5),[variable('Who'),variable('Qty','Number'),variable('Back')]),
 flow('Child',[['Start',{}],save(['Name','{!In}'],['Total','{!Times}']),['End',{}]],line(3),[variable('In'),variable('Times','Number'),formula('Out','Text','@In & "!"')],auto),
 flow('AsksInside',[['Start',{}],['Subflow',{flowApiName:'Sleeps',inputValues:'',outputValues:''}],['End',{}]],line(3)),
 flow('Sleeps',[['Start',{}],['Wait',{waitType:'Duration',amount:1,unit:'Hours'}],['End',{}]],line(3),[],auto),
 flow('Booking',[['Start',{}],save(['Name','{!From}']),['End',{}]],line(3),[variable('From'),variable('To')],{...auto,startConfig:{businessCalendarGuard:{startInput:'From',endInput:'To'}}}),
 flow('Restricted',[['Start',{}],save(['Name','sold']),['End',{}]],line(3),[variable('Checked','Checkbox'),list('Lines','BasketLine')],{...auto,startConfig:{recordAttestationGuard:{collectionInput:'Lines',recordObject:'Item',idInputField:'Item',restrictedField:'Active',attestedInput:'Checked',eventName:'AgeChecked'}}}),
 flow('MyPin',[['Start',{}],['End',{}]],line(2),[variable('pin')],{...auto,startConfig:{securityOperation:'VerifyCurrentUserTillPin'}}),
];

const values=(given:unknown,outcome?:unknown):FlowStep=>({values:given,...(outcome===undefined?{}:{outcome})}),back:FlowStep={action:'back'};
const request=(end:string)=>'11111111-1111-4111-8111-1111111111'+end;
/** The first form of Order shows a formula of Qty, so a run without Qty does not open. */
export const formRuns:FlowRun[]=[{flow:'Order'},...([
 {flow:'Order',steps:[values({Who:'Sam',Qty:5,Kind:'Drink',Size:'Large',Yes:true,Note:'"5" x\n<b>'},'Save it'),values({Total:99,Again:'x'})]},
 {flow:'Order',steps:[values({Who:'Sam',Qty:2,Kind:'Food',Yes:true},'Save'),back,values({})]},
 {flow:'Order',steps:[values({Who:'Ann',Qty:2},'Save'),back,values({Who:'Bob',Qty:4,Yes:false},'Save'),values({Again:null})]},
 {flow:'Order',inputs:{Who:'Given',Qty:3},steps:[values({},'Skip')]},
 {flow:'Order',inputs:{inputs:{Who:'Wrapped'}},steps:[values({Qty:0,Who:''},'Skip'),values({Qty:1},'Skip')]},
 {flow:'Order',steps:[values({Qty:1},'Save'),values({Who:'x',Qty:null},'Save'),values({Who:'x',Qty:''},'Save'),values({Who:'x',Qty:1},'Nope'),values({Who:'x',Qty:1},7),values({Who:'x',Qty:1,Other:'y'},'Save'),values({Who:'x',Qty:[1]},'Save'),
  values({Who:'x'.repeat(4097),Qty:1},'Save'),values({Who:'x',Qty:{a:1}},'Save'),values({Who:'fine',Qty:1.25,Twice:2},'Save'),values({Hi:'made up'}),values({})]},
 {flow:'Order',steps:[values({Who:'x',Qty:1,Kind:'Wine'},'Save'),values({Who:'x',Qty:1},'Save')]},
 {flow:'Order',steps:[values({Who:'x',Qty:1,Size:'Huge'},'Save')]},
 {flow:'Order',steps:[values({Who:'x',Qty:1})]},{flow:'Order',steps:[values('no')]},{flow:'Order',steps:[values([1])]},{flow:'Order',steps:[back]},{flow:'Order',steps:[values(null,'Skip')]},
 {flow:'Order',steps:[values({Who:'x',Qty:'5'},'Save'),values({})]},{flow:'Order',steps:[values({Who:'x',Qty:4,Yes:'yes'},'Save')]},
 {flow:'Pages',steps:[values({}),values({A:'one'}),values({B:'two'}),back,back,values({A:'1'}),values({}),values({C:'end',Both:'changed'})]},
 {flow:'Pages',steps:[values({A:'one'}),back,back]},{flow:'Pages',inputs:{A:'given'},steps:[values({}),values({B:null}),values({})]},
 {flow:'Pages',inputs:{'a b':1}},{flow:'Pages',inputs:{A:{x:1}}},{flow:'Pages',inputs:{A:'x'.repeat(4097)}},{flow:'Pages',inputs:{A:[1]}},{flow:'Pages',inputs:Object.fromEntries(Array.from({length:101},(_,index)=>['I'+index,1]))},
 {flow:'PickMany',steps:[values({Table:[]}),values({Table:'x'}),values({Table:['@Cake']}),values({Table:['@Tea','@Tea']}),values({Table:['@Tea',5]}),values({Table:5}),values({}),values({Table:['@Tea','@Coffee'],Why:'thirsty'}),values({Table:['@Tea']})]},
 {flow:'PickMany',steps:[values({Table:'@Tea'}),back,values({Table:[]})]},
 {flow:'PickMany',steps:[values({Table:['@Tea','@Coffee'],Why:'x'}),values({Table:['@Tea']})]},
 {flow:'PickSave',steps:[values({Table:['@Tea','@Coffee'],Why:'thirsty'})]},{flow:'PickSave',steps:[values({Table:['@Coffee','@Tea','@Cake'],Why:''}),values({Table:'@Coffee',Why:''})]},{flow:'PickSave',steps:[values({Table:[],Why:''})]},{flow:'PickSave',steps:[values({Table:null,Why:''})]},
 {flow:'LookSave',steps:[values({Look:'@Cake',More:['@Tea','@50% off_pie']})]},{flow:'LookSave',steps:[values({Look:'@Cake'})]},{flow:'LookSave',steps:[values({Look:['@Cake'],More:[]}),values({Look:'@Cake',More:[]})]},
 {flow:'PickOne',steps:[values({}),values({Look:''}),values({Look:'@Cake',Row:['@Tea']}),values({Look:'@Cake',Row:'@Cake'}),values({Look:'00000000-0000-4000-8000-000000000000'})]},
 {flow:'PickOne',steps:[values({Look:'@Cake',Row:'@Tea',Free:'anything'}),values({Row:'x'})]},{flow:'PickOne',steps:[values({Look:'@Cake',Row:''}),values({})]},
 {flow:'Each0',steps:[values({Count:1}),values({Count:2.0}),values({Count:'3'})]},{flow:'Each1',steps:[values({Count:1}),back,values({}),values({})]},
 {flow:'OneRecord',inputs:{Name:'Tea'},steps:[values({Price:9.99}),values({})]},{flow:'OneRecord',inputs:{Name:'Tea'},steps:[values({Price:1}),back,values({Price:3}),values({})]},{flow:'OneRecord',inputs:{Name:'no such'}},
 {flow:'Stops',steps:[values({X:4})]},{flow:'Stops',steps:[values({X:0}),values({X:4})]},{flow:'Stops',steps:[values({})]},
 {flow:'Faulty',steps:[values({X:'a'}),back,values({X:'b'})]},
 {flow:'Loose',steps:[values({X:'a'},'Lost'),values({X:'a'},'Go')]},{flow:'Loose',steps:[values({X:'a'},'Go on')]},
 {flow:'Later',steps:[values({X:'tea'}),values({X:'too early'}),'later',values({X:'now'})]},
 {flow:'Undo',steps:[values({X:'gone'}),values({})]},{flow:'Nothing',steps:[values({Table:[]}),values({})]},
 {flow:'Sums',inputs:{Qty:5,Who:'Sam',Yes:true,Day:'2026-12-24'}},{flow:'Sums',inputs:{Qty:5,Who:'Sam',Yes:true,Day:'2026-12-24',Nothing:null}},{flow:'Sums',inputs:{Qty:2.5,Who:'Ann',Yes:false,Day:'2026-02-28',Nothing:''}},
 ...FINDS.map((_,index)=>({flow:'Find'+index,inputs:{Names:'',Word:'Cake'}})),{flow:'Choose',inputs:{Names:'',Who:'Sam',Qty:5,Yes:true}},{flow:'Choose',inputs:{Names:'',Who:null,Qty:1.5,Yes:false}},
 ...Array.from({length:10},(_,index)=>({flow:'Bad'+index,inputs:{Qty:5,Who:'Sam',Nothing:null}})),
 {flow:'Lists',inputs:{Names:'',Given:[{Name:'a',Price:4},{Name:'b',Price:2},{Name:'c',Price:3.5}]}},{flow:'Lists',inputs:{Names:'',Given:[]}},{flow:'Lists',inputs:{Given:[{Id:'x'}]}},{flow:'Lists',inputs:{Given:[{}]}},{flow:'Lists',inputs:{Given:['x']}},
 {flow:'Lists',inputs:{Given:[{Name:{}}]}},{flow:'Lists',inputs:{Made:[{Name:'x'.repeat(4097)}]}},{flow:'Lists',inputs:{Given:Array.from({length:201},()=>({Name:'x'}))}},{flow:'Lists',inputs:{Names:'x'}},
 {flow:'Parent',inputs:{Who:'Sam',Qty:2},steps:[values({}),values({})]},{flow:'Parent',inputs:{Who:'Sam',Qty:'2'}},{flow:'AsksInside'},{flow:'Child',inputs:{In:'direct',Times:1}},{flow:'Sleeps',steps:['later']},
 {flow:'Child',inputs:{In:'once',Times:1,requestId:request('01')}},{flow:'Child',inputs:{In:'once',Times:1,requestId:request('01')}},{flow:'Child',inputs:{In:'other',Times:1,requestId:request('01')}},{flow:'Child',inputs:{requestId:'x'}},
 {flow:'Bad0',inputs:{Who:'x',requestId:request('02')}},{flow:'Bad0',inputs:{Who:'x',requestId:request('02')}},
 {flow:'Pages',inputs:{A:'x',requestId:request('03')},steps:[values({}),values({}),values({})]},{flow:'Pages',inputs:{A:'x',requestId:request('03')}},{flow:'Pages',inputs:{A:'x',requestId:request('04')}},{flow:'Pages',inputs:{A:'x',requestId:request('04')}},
 ...[['2026-12-23T10:00','2026-12-23T11:00'],['2026-12-23T08:00','2026-12-23T09:30'],['2026-12-25T10:00','2026-12-25T11:00'],['2026-12-27T10:00','2026-12-27T11:00'],['2026-12-23T11:00','2026-12-23T10:00'],['2026-12-23T11:00','2026-12-24T10:00'],['x','y'],[5,6],
  ['2026-12-23T10:00:00Z','2026-12-23T11:00:00+00:00']].map(([From,To])=>({flow:'Booking',inputs:{From,To}})),
 {flow:'Restricted',inputs:{Lines:[{Item:'@Cake'}]}},{flow:'Restricted',inputs:{Lines:[{Item:'@Tea'}]}},{flow:'Restricted',inputs:{Lines:[{Item:'@Tea'},{Item:'@Cake'},{Item:'@Tea'}],Checked:true}},{flow:'Restricted',inputs:{Lines:[]}},{flow:'Restricted',inputs:{}},
 {flow:'Restricted',inputs:{Lines:[{Item:'x'}]}},{flow:'Restricted',inputs:{Lines:[{Item:'00000000-0000-4000-8000-000000000000'}],Checked:true}},
 {flow:'MyPin',inputs:{pin:'4321'}},{flow:'MyPin',inputs:{pin:'1111'}},{flow:'MyPin',inputs:{}},
 {flow:'NoSuchFlow'},
] as FlowRun[]).map(run=>run.flow==='Order'&&!run.inputs?{...run,inputs:{Qty:1}}:run)];
