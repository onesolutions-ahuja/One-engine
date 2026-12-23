import {Resolver} from 'node:dns/promises';

/** What a customer adds at their DNS provider so mail for their domain arrives and is trusted. */
export type MailDnsRecord={purpose:'receive'|'spf'|'dkim'|'dmarc';type:'MX'|'TXT'|'CNAME';host:string;value:string;
 priority?:number;state:'ok'|'missing'|'change'|'unknown'|'unavailable';note?:string};
type Dns=Pick<Resolver,'resolveMx'|'resolveTxt'|'resolveCname'>;
export const MAIL_HOST='mail.unesolutions.co.uk';
const SPF_INCLUDE='include:eu.rp.oracleemaildelivery.com';
const NOT_FOUND=new Set(['ENOTFOUND','ENODATA','NOTFOUND','NODATA']);
const publicDns=():Dns=>{
 const resolver=new Resolver({timeout:4000,tries:2});
 resolver.setServers(['1.1.1.1','8.8.8.8']);
 return resolver;
};
const plain=(name:string)=>name.toLowerCase().replace(/\.$/,'');
export async function mailDnsRecords(domain:string,dkim:{name?:string;value?:string}|null,dns:Dns=publicDns()):Promise<MailDnsRecord[]>{
 // null: the lookup itself failed, so nothing is claimed about the record.
 const look=async<T>(find:()=>Promise<T[]>):Promise<T[]|null>=>{
  try{return await find();}catch(error){return NOT_FOUND.has((error as {code?:string}).code??'')?[]:null;}
 };
 const dkimName=dkim?.name?plain(dkim.name):'',dkimValue=dkim?.value?plain(dkim.value):'';
 const [mx,txt,policy,key]=await Promise.all([
  look(()=>dns.resolveMx(domain)),look(()=>dns.resolveTxt(domain)),look(()=>dns.resolveTxt('_dmarc.'+domain)),
  dkimName?look(()=>dns.resolveCname(dkimName)):Promise.resolve(null)]);
 const spf=txt?.map(parts=>parts.join('')).find(value=>/^v=spf1(\s|$)/i.test(value));
 const here=mx?.some(record=>plain(record.exchange)===MAIL_HOST);
 const others=(mx??[]).filter(record=>record.exchange&&plain(record.exchange)!==MAIL_HOST).map(record=>plain(record.exchange));
 return [
  {purpose:'receive',type:'MX',host:'@',priority:10,value:MAIL_HOST,
   state:!mx?'unknown':here&&!others.length?'ok':others.length?'change':'missing',
   ...(others.length?{note:'Mail for this domain also goes to '+others.slice(0,3).join(', ')+'. Remove that record when you are ready to move your mail here.'}:{})},
  {purpose:'spf',type:'TXT',host:'@',value:spf&&!spf.includes(SPF_INCLUDE)?spf.replace(/^v=spf1/i,'v=spf1 '+SPF_INCLUDE):'v=spf1 '+SPF_INCLUDE+' ~all',
   state:!txt?'unknown':!spf?'missing':spf.includes(SPF_INCLUDE)?'ok':'change',
   ...(spf&&!spf.includes(SPF_INCLUDE)?{note:'You already have this kind of record. Change it to the value shown; do not add a second one.'}:{})},
  dkimName&&dkimValue
   ?{purpose:'dkim',type:'CNAME',host:dkimName.endsWith('.'+domain)?dkimName.slice(0,-domain.length-1):dkimName,value:dkimValue,
     state:!key?'unknown':key.some(value=>plain(value)===dkimValue)?'ok':key.length?'change':'missing'}
   :{purpose:'dkim',type:'CNAME',host:'',value:'',state:'unavailable'},
  {purpose:'dmarc',type:'TXT',host:'_dmarc',value:'v=DMARC1; p=none',
   state:!policy?'unknown':policy.some(parts=>/^v=DMARC1/i.test(parts.join('')))?'ok':'missing'}
 ];
}
