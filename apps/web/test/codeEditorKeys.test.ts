import test from 'node:test';
import assert from 'node:assert/strict';
import {renderToStaticMarkup} from 'react-dom/server';
import {createElement} from 'react';
import {codeEdit,findAll} from '../src/core/builders/PageBuilder/codeEditor/codeKeys';
import {CodeLine} from '../src/core/builders/PageBuilder/codeEditor/vbHighlight';

test('Enter keeps the indent, goes one step in after If/For/Sub and adds the missing End line',()=>{
 const text='Private Sub A_Click()\n  If x > 1 Then\nEnd Sub';
 const at=text.indexOf('Then')+4;
 const change=codeEdit(text,at,at,'enter')!;
 assert.equal(change.text,'Private Sub A_Click()\n  If x > 1 Then\n    \n  End If\nEnd Sub');
 assert.equal(change.caret,at+5);
 assert.equal(codeEdit('Sub X()',7,7,'enter')!.text,'Sub X()\n  \nEnd Sub');
 // Already closed: nothing added.
 assert.equal(codeEdit('If a Then\n  x\nEnd If',9,9,'enter')!.text,'If a Then\n  \n  x\nEnd If');
 assert.equal(codeEdit('For Each x In Cart\n',18,18,'enter')!.text,'For Each x In Cart\n  \nNext\n');
 assert.equal(codeEdit('  FLOW(A)',9,9,'enter')!.text,'  FLOW(A)\n  ');
});

test('Tab and Shift+Tab move the line or every selected line',()=>{
 assert.equal(codeEdit('  a\n  b',0,7,'outdent')!.text,'a\nb');
 assert.equal(codeEdit('a\nb',0,3,'indent')!.text,'  a\n  b');
 assert.deepEqual(codeEdit('    x',6,6,'outdent'),{text:'  x',caret:4});
});

test('Find is not case sensitive',()=>{
 assert.deepEqual(findAll('Dim x\nDIM y','dim'),[0,6]);
});

test('VB6 colours: keywords, text in quotes, comments and @references',()=>{
 const html=renderToStaticMarkup(createElement(CodeLine,{text:'If @ThisPage.A.Value = "x" Then \' note',error:false}));
 assert.match(html,/<span class="vb-keyword">If<\/span>/);
 assert.match(html,/<span class="vb-ref">@ThisPage\.A\.Value<\/span>/);
 assert.match(html,/<span class="vb-string">&quot;x&quot;<\/span>/);
 assert.match(html,/<span class="vb-comment">&#x27; note<\/span>/);
});
