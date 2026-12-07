/**
 * The generated app is linted with no warnings, so nothing it declares may go unused: an
 * import nobody reads, a value a hook fetched but the page never shows, a handler argument.
 * The pass asks the TypeScript compiler which names are never read and removes or marks them.
 * Where TypeScript is not installed (it is a build tool, not a server dependency) the files
 * are returned as they were.
 */
import {createRequire} from 'node:module';
import type {AppFile} from './appFiles.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Ts=any;
const UNUSED=new Set([6133,6192,6196,6198]);
const load=createRequire(import.meta.url);

function typescript():Ts|undefined{
 try{return load('typescript');}catch{return undefined;}
}

type Edit={start:number;end:number;text:string};

function editsFor(ts:Ts,path:string,text:string):Edit[]{
 const source=ts.createSourceFile(path,text,ts.ScriptTarget.ES2022,true,
  path.endsWith('x')?ts.ScriptKind.TSX:ts.ScriptKind.TS);
 const options={noUnusedLocals:true,noUnusedParameters:true,noResolve:true,noLib:true,
  jsx:ts.JsxEmit.Preserve,target:ts.ScriptTarget.ES2022,types:[]};
 const host=ts.createCompilerHost(options);
 const original=host.getSourceFile.bind(host);
 host.getSourceFile=(name:string,...rest:unknown[])=>name===path?source:original(name,...rest);
 const program=ts.createProgram([path],options,host);
 const edits:Edit[]=[];
 const taken=(start:number,end:number)=>edits.some(edit=>start<edit.end&&end>edit.start);
 const lineEnd=(position:number)=>{
  let end=position;
  while(end<text.length&&text[end]!=='\n')end+=1;
  return end<text.length?end+1:end;
 };
 for(const diagnostic of program.getSemanticDiagnostics(source)){
  if(!UNUSED.has(diagnostic.code)||diagnostic.start===undefined)continue;
  const start=diagnostic.start as number;
  const end=start+(diagnostic.length as number);
  let node:Ts=source;
  const find=(child:Ts):void=>{
   if(child.getStart(source)<=start&&child.getEnd()>=end){node=child;ts.forEachChild(child,find);}
  };
  find(source);
  // The diagnostic points at an identifier, an import clause or a whole import statement.
  const kinds=ts.SyntaxKind;
  let target:Ts=node;
  while(target&&![kinds.ImportSpecifier,kinds.ImportDeclaration,kinds.VariableDeclaration,
   kinds.Parameter,kinds.BindingElement,kinds.ImportClause,kinds.NamespaceImport].includes(target.kind))
   target=target.parent;
  if(!target)continue;
  if(target.kind===kinds.ImportClause)target=target.parent;
  if(target.kind===kinds.ImportDeclaration){
   const from=target.getFullStart();
   const to=target.getEnd();
   if(!taken(from,to))edits.push({start:target.getStart(source),end:lineEnd(to-1)>to?lineEnd(to-1):to,text:''});
   continue;
  }
  if(target.kind===kinds.ImportSpecifier){
   const clause=target.parent.parent;
   const members=target.parent.elements;
   if(members.length===1&&!clause.name){
    const declaration=clause.parent;
    if(!taken(declaration.getStart(source),declaration.getEnd()))
     edits.push({start:declaration.getStart(source),end:lineEnd(declaration.getEnd()-1),text:''});
   }else{
    const index=members.indexOf(target);
    const from=index>0?members[index-1].getEnd():target.getStart(source);
    const to=index>0?target.getEnd():(members[index+1]?members[index+1].getStart(source):target.getEnd());
    if(!taken(from,to))edits.push({start:from,end:to,text:''});
   }
   continue;
  }
  if(target.kind===kinds.VariableDeclaration&&target.name.kind===kinds.Identifier){
   const list=target.parent;
   const statement=list.parent;
   if(/\bawait\b|\bnew\b/.test(target.initializer?.getText(source)??''))continue;
   if(list.declarations.length===1&&statement.kind===kinds.VariableStatement){
    if(!taken(statement.getStart(source),statement.getEnd()))
     edits.push({start:statement.getStart(source),end:lineEnd(statement.getEnd()-1),text:''});
   }
   continue;
  }
  if(target.kind===kinds.Parameter&&target.name.kind===kinds.Identifier){
   if(!taken(target.name.getStart(source),target.name.getEnd()))
    edits.push({start:target.name.getStart(source),end:target.name.getStart(source),text:'_'});
   continue;
  }
  if(target.kind===kinds.BindingElement&&target.name.kind===kinds.Identifier){
   const name=target.name;
   const pattern=target.parent;
   const inParameter=pattern.parent.kind===kinds.Parameter||
    (pattern.parent.kind===kinds.BindingElement&&pattern.parent.parent.parent.kind===kinds.Parameter);
   if(taken(name.getStart(source),name.getEnd()))continue;
   if(inParameter){
    const alias=pattern.kind===kinds.ObjectBindingPattern&&!target.propertyName
     ?name.getText(source)+': _':'_';
    edits.push({start:name.getStart(source),end:name.getEnd(),text:alias+name.getText(source)});
   }else if(pattern.kind===kinds.ObjectBindingPattern&&pattern.elements.length>1){
    const members=pattern.elements;
    const index=members.indexOf(target);
    const from=index>0?members[index-1].getEnd():target.getStart(source);
    const to=index>0?target.getEnd():members[index+1].getStart(source);
    if(!taken(from,to))edits.push({start:from,end:to,text:''});
   }
  }
 }
 return edits;
}

/** A `let` that is given a value once and never changed is a `const` (the lint rule prefer-const). */
function constEdits(ts:Ts,path:string,text:string):Edit[]{
 const source=ts.createSourceFile(path,text,ts.ScriptTarget.ES2022,true,
  path.endsWith('x')?ts.ScriptKind.TSX:ts.ScriptKind.TS);
 const options={noResolve:true,noLib:true,jsx:ts.JsxEmit.Preserve,target:ts.ScriptTarget.ES2022,types:[]};
 const host=ts.createCompilerHost(options);
 const original=host.getSourceFile.bind(host);
 host.getSourceFile=(name:string,...rest:unknown[])=>name===path?source:original(name,...rest);
 const checker=ts.createProgram([path],options,host).getTypeChecker();
 const kinds=ts.SyntaxKind;
 const changed=new Set<unknown>();
 const changing=(node:Ts):void=>{
  const target=node.kind===kinds.BinaryExpression
   &&node.operatorToken.kind>=kinds.FirstAssignment&&node.operatorToken.kind<=kinds.LastAssignment?node.left
   :(node.kind===kinds.PrefixUnaryExpression||node.kind===kinds.PostfixUnaryExpression)
    &&(node.operator===kinds.PlusPlusToken||node.operator===kinds.MinusMinusToken)?node.operand
   :(node.kind===kinds.ForInStatement||node.kind===kinds.ForOfStatement)
    &&node.initializer.kind!==kinds.VariableDeclarationList?node.initializer:undefined;
  if(target){
   const roots:Ts[]=[target];
   // Destructuring assignment: every name in the pattern is written.
   const walk=(inner:Ts):void=>{if(inner.kind===kinds.Identifier)roots.push(inner);ts.forEachChild(inner,walk);};
   walk(target);
   for(const root of roots){
    if(root.kind!==kinds.Identifier)continue;
    changed.add(checker.getSymbolAtLocation(root));
   }
  }
  ts.forEachChild(node,changing);
 };
 changing(source);
 const edits:Edit[]=[];
 const visit=(node:Ts):void=>{
  if(node.kind===kinds.VariableDeclarationList&&(node.flags&ts.NodeFlags.Let)
   &&node.parent.kind===kinds.VariableStatement&&node.declarations.length===1){
   const declaration=node.declarations[0];
   if(declaration.initializer&&declaration.name.kind===kinds.Identifier
    &&!changed.has(checker.getSymbolAtLocation(declaration.name))){
    edits.push({start:node.getStart(source),end:node.getStart(source)+3,text:'const'});
   }
  }
  ts.forEachChild(node,visit);
 };
 visit(source);
 return edits;
}

function prune(ts:Ts,path:string,content:string):string{
 let text=content;
 for(let round=0;round<6;round+=1){
  let edits:Edit[];
  try{edits=editsFor(ts,path,text);}catch{return text;}
  if(!edits.length)break;
  edits.sort((a,b)=>b.start-a.start);
  for(const edit of edits)text=text.slice(0,edit.start)+edit.text+text.slice(edit.end);
 }
 try{
  const edits=constEdits(ts,path,text).sort((a,b)=>b.start-a.start);
  for(const edit of edits)text=text.slice(0,edit.start)+edit.text+text.slice(edit.end);
 }catch{/* the file stays as it is */}
 return text;
}

export function pruneUnusedFiles(files:readonly AppFile[]):AppFile[]{
 const ts=typescript();
 if(!ts)return [...files];
 return files.map(file=>/\.tsx?$/.test(file.path)?{path:file.path,content:prune(ts,file.path,file.content)}:file);
}
