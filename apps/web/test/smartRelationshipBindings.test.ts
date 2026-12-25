import test from 'node:test';
import assert from 'node:assert/strict';
import type {ObjectMetadata} from '../src/core/metadata/Definitions/metadata';
import {relationshipFormulaFields} from '../src/core/builders/PageBuilder/relationshipFormulaFields';
import {runFormulaText} from '../src/core/pages/PageCompiler/formulaText';
const shown=(formula:string,row:Record<string,unknown>,rowObject:string)=>{const result=runFormulaText(formula,row,{rowObject});return result.error?'':String(result.value??'');};
import {
 mentionGroups,resolveCollectionMentionRows
} from '../src/component-libraries/shared/primitives/SmartFieldInput/smartFieldMentions';

test('arbitrary three-object lookup path resolves per row and caches duplicate IDs',async()=>{
 const objects=[
  {apiName:'Entry',label:'Entry',fields:[{
    apiName:'ReferenceId',label:'Reference',dataType:'Lookup(Catalog)',
    relationship:{type:'Lookup',targetObject:'Catalog',relationshipName:'Reference',childRelationshipName:'Entries'}
  }]},
  {apiName:'Catalog',label:'Catalog',fields:[
    {apiName:'ImageUrl',label:'Image URL',dataType:'URL'},
    {apiName:'OwnerId',label:'Owner',dataType:'Lookup(Person)',
     relationship:{type:'Lookup',targetObject:'Person',relationshipName:'Owner',childRelationshipName:'Catalogs'}}
  ]},
  {apiName:'Person',label:'Person',fields:[
    {apiName:'Photo',label:'Photo',dataType:'URL'}
  ]}
 ] as unknown as ObjectMetadata[];
 const candidates=mentionGroups(objects,'Entry');
 assert.ok(candidates.some(group=>group.fields.some(field=>
   field.reference==='@Entry.Reference.Owner.Photo')));
 const records=[
  {Id:'a',ReferenceId:'item-1'},
  {Id:'b',ReferenceId:'item-1'},
  {Id:'c',ReferenceId:'missing'}
 ];
 let reads=0;
 const saved:Record<string,Record<string,unknown>>={
  'Catalog:item-1':{Id:'item-1',ImageUrl:'https://example.com/1.png',OwnerId:'person-1'},
  'Person:person-1':{Id:'person-1',Photo:'https://example.com/2.png'}
 };
 const rows=await resolveCollectionMentionRows(objects,'Entry',records,{
  imageSource:'@Entry.Reference.ImageUrl',
  textSource:'@Entry.Reference.Owner.Photo'
 },async(object,id)=>{
  reads++;
  return saved[object+':'+id];
 });
 assert.equal(rows.length,3);
 for(const row of rows.slice(0,2)){
  const mentions=row.__mentionValues as Record<string,unknown>;
  assert.equal(mentions['@Entry.Reference.ImageUrl'],'https://example.com/1.png');
  assert.equal(mentions['@Entry.Reference.Owner.Photo'],'https://example.com/2.png');
 }
 assert.equal((rows[2].__mentionValues as Record<string,unknown>)['@Entry.Reference.ImageUrl'],'');
 assert.equal(reads,3,'two rows sharing one lookup must not fetch it twice');
});
test('lookup suggestions are based on metadata, not special Product/User names',()=>{
 const objects=[
  {apiName:'Transaction',label:'Transaction',fields:[{
   apiName:'MemberId',label:'Member',dataType:'Lookup(Member)',
   relationship:{type:'Lookup',targetObject:'Member',relationshipName:'Member',childRelationshipName:'Transactions'}
  }]},
  {apiName:'Member',label:'Member',fields:[{apiName:'Avatar',label:'Avatar',dataType:'URL'}]}
 ] as unknown as ObjectMetadata[];
 const groups=mentionGroups(objects,'Transaction',[],'','image');
 assert.ok(groups.flatMap(g=>g.fields).some(f=>f.reference==='@Transaction.Member.Avatar'));
});

test('all formula pickers can traverse metadata lookups without business-object names',()=>{
 const objects=[
  {apiName:'Activity',label:'Activity',fields:[
   {apiName:'Duration',label:'Duration',dataType:'Number'},
   {apiName:'TicketId',label:'Ticket',dataType:'Lookup(Ticket)',
    relationship:{type:'Lookup',targetObject:'Ticket',relationshipName:'Ticket',childRelationshipName:'Activities'}}
  ]},
  {apiName:'Ticket',label:'Ticket',fields:[
   {apiName:'Banner',label:'Banner',dataType:'URL'},
   {apiName:'Priority',label:'Priority',dataType:'Number'}
  ]}
 ] as unknown as ObjectMetadata[];
 const fields=relationshipFormulaFields(objects,['Activity'],'Activity.Ticket');
 assert.ok(fields.some(f=>f.reference==='@Activity.Ticket.Banner'));
 assert.ok(fields.some(f=>f.reference==='@Activity.Ticket.Priority'));
 assert.ok(relationshipFormulaFields(objects,['Activity'],'Ticket.Banner','image')
  .some(f=>f.reference==='@Activity.Ticket.Banner'));
 assert.ok(!relationshipFormulaFields(objects,['Activity'],'','text',true)
  .some(f=>f.reference.includes('.')));
});
test('universal evaluator preserves typed lookup values and quoted formula text',()=>{
 const row={Quantity:3,__mentionValues:{
  '@Activity.Ticket.Priority':5,
  '@Activity.Ticket.Banner':'https://example.com/banner.png',
  '@Activity.Ticket.Enabled':true
 }};
 assert.equal(shown('@Activity.Quantity * @Activity.Ticket.Priority',row,'Activity'),'15');
 assert.equal(shown('@Activity.Ticket.Banner',row,'Activity'),'https://example.com/banner.png');
 assert.equal(shown('IF(@Activity.Ticket.Enabled, "Yes", "No")',row,'Activity'),'Yes');
 assert.equal(shown('"@Activity.Ticket.Priority" & @Activity.Quantity',row,'Activity'),'@Activity.Ticket.Priority3');
 assert.equal(shown('@Activity.Ticket.Secret',row,'Activity'),'');
});
