import test from 'node:test';
import assert from 'node:assert/strict';
import {renameInText,renamePageComponent} from '../src/core/builders/PageBuilder/componentRename';

test('renaming a component renames @ThisPage.Old in every action, code, General code and formula',()=>{
 const components=[
  {id:'a',type:'Custom:smart_text',label:'A',properties:{navigatorName:'PrName'}},
  {id:'b',type:'Custom:smart_button',label:'B',properties:{navigatorName:'Save',generalCode:'Sub X()\n  @ThisPage.PrName.Value = ""\nEnd Sub',
   visibleFormula:'=NOT(ISBLANK(@ThisPage.PrName.Value))',
   actionFlows:{click:{actionType:'Formula',formula:'=@ThisPage.PrName.Value = "x"',code:'@ThisPage.PrName.Value = "x"\n@ThisPage.PrNameOther.Value = 1'}}}}];
 const next=renamePageComponent(components as never,'a','ProductName');
 assert.equal(next[0].properties.navigatorName,'ProductName');
 const b=next[1].properties as Record<string,any>;
 assert.match(b.generalCode,/@ThisPage\.ProductName\.Value/);
 assert.equal(b.visibleFormula,'=NOT(ISBLANK(@ThisPage.ProductName.Value))');
 assert.equal(b.actionFlows.click.formula,'=@ThisPage.ProductName.Value = "x"');
 // Another name that only starts the same is left alone.
 assert.match(b.actionFlows.click.code,/@ThisPage\.PrNameOther\.Value = 1/);
 assert.equal(renameInText('"@ThisPage.prname.Value"','PrName','X'),'"@ThisPage.X.Value"');
});
