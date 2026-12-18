import {deflateRawSync} from 'node:zlib';
import type {ReportResult} from './report-runner.js';

/**
 * A report as a file: Excel (.xlsx, numbers stay numbers) or CSV. The header row, every row,
 * then a Total row for the columns that have totals.
 */
type Cell=string|number|null;
function table(result:ReportResult):Cell[][]{
 const header=result.columns.map(column=>column.label);
 const body=result.rows.map(row=>result.columns.map(column=>{
  const value=row[column.key];
  if(value===null||value===undefined)return null;
  if(column.type==='number'){const n=Number(value);return Number.isFinite(n)?n:String(value);}
  if(typeof value==='boolean')return value?'Yes':'No';
  return String(value);
 }));
 const hasTotals=result.columns.some(column=>result.totals[column.key]!==undefined);
 if(!hasTotals)return [header,...body];
 const totals=result.columns.map((column,index)=>{
  const value=result.totals[column.key];
  if(value!==undefined&&value!==null&&Number.isFinite(Number(value)))return Number(value);
  return index===0?'Total':null;
 });
 return [header,...body,totals];
}

/* ---------------- CSV ---------------- */
/** Text a spreadsheet would run as a formula is written as text (CSV injection). */
const safeText=(text:string)=>/^[=+\-@\t\r]/.test(text)?"'"+text:text;
export function reportCsv(result:ReportResult):string{
 const cell=(value:Cell)=>{
  if(value===null)return '';
  if(typeof value==='number')return String(value);
  const text=safeText(value);
  return /[",\r\n]/.test(text)?'"'+text.replace(/"/g,'""')+'"':text;
 };
 // BOM: Excel opens the file as UTF-8 (£, accents).
 return '\ufeff'+table(result).map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n';
}

/* ---------------- XLSX ---------------- */
const escapeXml=(value:string)=>value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'')
 .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const columnName=(n:number)=>{let name='';for(n++;n>0;n=Math.floor((n-1)/26))name=String.fromCharCode(65+(n-1)%26)+name;return name;};
const crcTable=Array.from({length:256},(_,i)=>{let n=i;for(let j=0;j<8;j++)n=(n&1)?(0xedb88320^(n>>>1)):(n>>>1);return n>>>0;});
function crc32(bytes:Buffer){let n=0xffffffff;for(const byte of bytes)n=crcTable[(n^byte)&255]^(n>>>8);return (n^0xffffffff)>>>0;}
function zip(entries:Array<{name:string;data:Buffer}>):Buffer{
 const parts:Buffer[]=[];const directory:Buffer[]=[];let offset=0;
 for(const entry of entries){
  const name=Buffer.from(entry.name,'utf8'),plain=entry.data,body=deflateRawSync(plain),crc=crc32(plain);
  const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0x800,6);
  local.writeUInt16LE(8,8);local.writeUInt32LE(crc,14);local.writeUInt32LE(body.length,18);local.writeUInt32LE(plain.length,22);
  local.writeUInt16LE(name.length,26);
  parts.push(local,name,body);
  const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);
  central.writeUInt16LE(0x800,8);central.writeUInt16LE(8,10);central.writeUInt32LE(crc,16);central.writeUInt32LE(body.length,20);
  central.writeUInt32LE(plain.length,24);central.writeUInt16LE(name.length,28);central.writeUInt32LE(offset,42);
  directory.push(central,name);
  offset+=local.length+name.length+body.length;
 }
 const directoryBytes=Buffer.concat(directory);
 const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);
 end.writeUInt32LE(directoryBytes.length,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...parts,directoryBytes,end]);
}
/** Excel sheet names: at most 31 characters, none of : \ / ? * [ ]. */
const sheetName=(name:string)=>(name.replace(/[:\\/?*[\]]/g,' ').trim()||'Report').slice(0,31);
export function reportXlsx(result:ReportResult):Buffer{
 const rows=table(result);
 const last=rows.length-1;
 const hasTotals=result.columns.some(column=>result.totals[column.key]!==undefined);
 const sheet=rows.map((cells,r)=>{
  // Header and Total rows are bold (style 1).
  const style=r===0||(hasTotals&&r===last)?' s="1"':'';
  return '<row r="'+(r+1)+'">'+cells.map((value,c)=>{
   if(value===null||value==='')return '';
   const ref=columnName(c)+(r+1);
   if(typeof value==='number')return '<c r="'+ref+'"'+style+'><v>'+value+'</v></c>';
   return '<c r="'+ref+'"'+style+' t="inlineStr"><is><t xml:space="preserve">'+escapeXml(value)+'</t></is></c>';
  }).join('')+'</row>';
 }).join('');
 const root='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
 const widths=result.columns.map((column,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'
  +Math.min(48,Math.max(10,column.label.length+2))+'" customWidth="1"/>').join('');
 const entries=[
  {name:'[Content_Types].xml',xml:root+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
   +'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
   +'<Default Extension="xml" ContentType="application/xml"/>'
   +'<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
   +'<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
   +'<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'},
  {name:'_rels/.rels',xml:root+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
   +'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'},
  {name:'xl/workbook.xml',xml:root+'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
   +'<sheets><sheet name="'+escapeXml(sheetName(result.label||result.name))+'" sheetId="1" r:id="rId1"/></sheets></workbook>'},
  {name:'xl/_rels/workbook.xml.rels',xml:root+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
   +'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
   +'<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'},
  {name:'xl/styles.xml',xml:root+'<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
   +'<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
   +'<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
   +'<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>'
   +'<cellXfs count="2"><xf fontId="0"/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>'},
  {name:'xl/worksheets/sheet1.xml',xml:root+'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
   +'<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
   +(widths?'<cols>'+widths+'</cols>':'')+'<sheetData>'+sheet+'</sheetData></worksheet>'}
 ];
 return zip(entries.map(entry=>({name:entry.name,data:Buffer.from(entry.xml,'utf8')})));
}
/** A file name from the report label: letters, digits, spaces, . _ - only. */
export function reportFileName(result:ReportResult,format:'xlsx'|'csv'):string{
 const base=(result.label||result.name).replace(/[^\p{L}\p{N} ._-]+/gu,' ').replace(/\s+/g,' ').trim().slice(0,80)||'Report';
 return base+'.'+format;
}
