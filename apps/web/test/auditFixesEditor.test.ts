/**
 * Audit fixes (Dec 2026): Page Builder never loses work (draft backup, code kept across Design/Code,
 * no self-reload with unsaved edits), one Save, Select Case, duplicate Subs and VB comments.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

// A browser-like storage for the stores under test.
const memory=new Map<string,string>();
const storage={getItem:(key:string)=>memory.get(key)??null,setItem:(key:string,value:string)=>{memory.set(key,value);},
 removeItem:(key:string)=>{memory.delete(key);}};
(globalThis as Record<string,unknown>).window??={localStorage:storage};
const read=(path:string)=>readFileSync(new URL(path,import.meta.url),'utf8');

test('unsaved page edits are kept in the browser and offered back (F1, F2)',async()=>{
 const {writeDraftBackup,readDraftBackup,clearDraftBackup,restoreMessage}=await import('../src/core/builders/PageBuilder/editor/management/draftBackup');
 const page={apiName:'till',label:'Till',layoutVariant:'Desktop',components:[{id:'a'}]} as never;
 writeDraftBackup(page,4,'SMARTTILL',1000);
 const backup=readDraftBackup('till','Desktop','SMARTTILL',2000);
 assert.equal(backup?.baseRevision,4);
 assert.match(restoreMessage(backup!,5),/saved since then/);
 assert.equal(readDraftBackup('till','Desktop','OTHER',2000),null,'kept per app');
 assert.equal(readDraftBackup('till','Desktop','SMARTTILL',1000+8*24*3600*1000),null,'older than a week is dropped');
 writeDraftBackup(page,4,'SMARTTILL',1000);
 clearDraftBackup('till','Desktop','SMARTTILL');
 assert.equal(readDraftBackup('till','Desktop','SMARTTILL',2000),null);
 const layout=read('../src/core/builders/PageBuilder/editor/management/usePageLayoutActions.tsx');
 assert.match(layout,/writeDraftBackup\(page/);
 assert.match(layout,/restoreMessage\(backup/);
 assert.match(layout,/setUndoStack\(kept\.undo\?\.length\?kept\.undo:\[kept\.saved\]\)/,'kept app edits keep their undo history (F11)');
});

test('typed code survives Back to Design and the ribbon Save saves it (F4, F5)',async()=>{
 const store=await import('../src/core/builders/PageBuilder/codeEditor/codeDraftStore');
 const key=store.pageDraftKey('SMARTTILL','till');
 store.writeCodeDraft(key,"Private Sub B_Click()\n  SCREEN(A)\nEnd Sub");
 assert.equal(store.readCodeDraft(key),"Private Sub B_Click()\n  SCREEN(A)\nEnd Sub");
 assert.equal(store.hasCodeDrafts(),true);
 let saved=0;
 const stop=store.registerCodeSave(async()=>{saved++;return true;},()=>true);
 await store.pendingCodeSave()?.();
 assert.equal(saved,1);
 stop();
 assert.equal(store.pendingCodeSave(),null);
 store.clearCodeDraft(key);
 assert.equal(store.hasCodeDrafts(),false);
 const editor=read('../src/core/builders/PageBuilder/codeEditor/PageCodeEditor.tsx');
 assert.doesNotMatch(editor,/Code not saved\. Leave without saving\?/,'Back to Design never throws code away');
 assert.doesNotMatch(editor,/<Save size=\{15\}\/>/,'one Save button: the ribbon');
 assert.match(read('../src/core/builders/PageBuilder/editor/management/usePageManagement.tsx'),/pendingCodeSave\(\)/);
});

test('a deploy never reloads a tab with unsaved edits by itself (F2)',async()=>{
 const {recoverMissingDynamicChunk}=await import('../src/core/workspace/Bootstrap/dynamicChunkRecovery');
 let moved='';
 (globalThis as Record<string,unknown>).document={body:{dataset:{unsavedEdits:'1'}}};
 const win=globalThis.window as unknown as Record<string,unknown>;
 win.location={href:'https://example.test/une/setup',pathname:'/une/setup',replace:(url:string)=>{moved=url;}};
 win.sessionStorage=storage;
 assert.equal(recoverMissingDynamicChunk(new Error('Failed to fetch dynamically imported module')),false);
 assert.equal(moved,'');
 delete (globalThis as Record<string,unknown>).document;
 const surface=read('../src/core/builders/PageBuilder/editor/PageDesignSurface.tsx');
 for(const name of ['Ribbon','Canvas','Properties','Code Editor'])
  assert.match(surface,new RegExp('<PanelErrorBoundary name="'+name+'">'),name+' has its own error box (F1)');
 assert.match(surface,/loadCodeEditor\(\)\.catch/,'the code editor is fetched when the builder opens');
});

test('Select Case, duplicate Subs, comments after code and plain Dim (F8, F20)',async()=>{
 const {vbCodeToFormula,formulaToVbCode}=await import('../../server/src/expression-engine/VbCode');
 const select=vbCodeToFormula(['Select Case @ThisPage.A.Value','Case 1','  SCREEN(One)','Case 2, 3','  SCREEN(Few)',
  'Case 4 To 9','  SCREEN(Some)','Case Is > 20','  SCREEN(Many)','Case Else','  SCREEN(Other)','End Select'].join('\n'));
 assert.deepEqual(select.issues,[]);
 assert.equal(select.formula,'IF((@ThisPage.A.Value) = 1, SCREEN(One), IF((@ThisPage.A.Value) = 2 OR (@ThisPage.A.Value) = 3, SCREEN(Few), '
  +'IF(((@ThisPage.A.Value) >= 4 AND (@ThisPage.A.Value) <= 9), SCREEN(Some), IF((@ThisPage.A.Value) > 20, SCREEN(Many), SCREEN(Other)))))');
 assert.match(vbCodeToFormula('Select Case x\nCase 1\n SCREEN(A)').issues[0].message,/no End Select/);
 const comment=vbCodeToFormula(`MSGBOX("it's done") ' tell the cashier`);
 assert.deepEqual(comment.issues,[]);
 assert.equal(comment.formula,`INFOSCREEN("it's done")`);
 assert.equal(formulaToVbCode(vbCodeToFormula('Dim x\nx = 5').formula),'Dim x\nx = 5');
 const model=read('../src/core/builders/PageBuilder/codeEditor/codeEditorModel.ts');
 assert.match(model,/Duplicate of "\+block\.name/,'a second Button1_Click is kept as a comment, never dropped');
});

test('Save never makes a page live; screens change only from their till (F3, F13)',()=>{
 const setup=read('../src/core/workspace/SetupShell/setupAppShell.tsx');
 const save=setup.slice(setup.indexOf('const savePageFromBuilder'),setup.indexOf('const publishPageFromBuilder'));
 assert.doesNotMatch(save,/\/publish`/);
 const routes=read('../../server/src/api/PageScriptController.ts');
 assert.match(routes,/await mayChangeScreen\(actor,body\);/);
 assert.match(routes,/await mayChangeScreen\(actor,\(req\.body\?\?\{\}\)/);
});
