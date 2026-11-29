/** Action-only names and parameter metadata. Evaluation remains in ActionFormulas. */
export const ACTION_FORMULA_DECLARATIONS=[
 {name:'ACTIONS',parameters:['Action1','Action2']},
 {name:'SCREEN',parameters:['PageApiName','Mode']},
 {name:'FLOW',parameters:['FlowApiName']},
 {name:'CREATERECORD',parameters:['Object','Field1','Value1','AS(variable)']},
 {name:'UPDATERECORD',parameters:['Object','RecordId','Field1','Value1','AS(variable)']},
 {name:'DELETERECORD',parameters:['Object','RecordId']},
 {name:'EMAIL',parameters:['NamedCredential','To','Subject','Body','Attachment1']},
 {name:'WHATSAPP',parameters:['NamedCredential','Recipient','Message','Attachment1']},
 {name:'SMS',parameters:['NamedCredential','To','Message']},
 {name:'PRINT',parameters:['TemplateApiName','RecordId']},
 {name:'CREATEPDF',parameters:['TemplateApiName','RecordId','AS(variable)']},
 {name:'WAIT',parameters:['Minutes','Seconds']},
 {name:'GETRECORD',parameters:['Object','Field1','Value1','AS(variable)']},
 {name:'STATE',parameters:['Key','Value']},
 {name:'LOCATION',parameters:['AS(variable)']},
 {name:'CASHMOVE',parameters:['Direction','Amount','Reason','TillSession','AS(variable)']},
 {name:'GUESTLINK',parameters:['App','RecordId','AS(variable)']},
 {name:'FOREACH',parameters:['Object','Field1','Value1','AS(item)','Action']},
 {name:'LOOP',parameters:['Times','AS(item)','Action']},
 {name:'REPEAT',parameters:['Action','UntilCondition','EverySeconds','MaxTimes']},
 {name:'DEVICE',parameters:['DeviceType','Command','Text']},
 {name:'CALLOUT',parameters:['Connector.Operation','Field1','Value1','AS(variable)']},
 {name:'CLOSESCREEN',parameters:[]},
 {name:'INFOSCREEN',parameters:['Message','ActionsAfterOk','Style','Size']},
 {name:'CONFIRMSCREEN',parameters:['Message','ActionsAfterYes','ActionsAfterNo','Style','Size']},
 {name:'LOCKSCREEN',parameters:[]},
 {name:'PAIRDISPLAY',parameters:['Page']},
 {name:'PAIRGUEST',parameters:['App','RecordId']},
 {name:'AS',parameters:['variable']}
] as const;
export const ACTION_FORMULA_FUNCTIONS:ReadonlySet<string>=
 new Set(ACTION_FORMULA_DECLARATIONS.map(item=>item.name));
