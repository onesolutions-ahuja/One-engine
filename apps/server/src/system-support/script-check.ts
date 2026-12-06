/**
 * The check that runs on page code BEFORE anything runs it: parsed with acorn, every name,
 * member read and property key inspected. Nothing here touches the server, a native module or
 * Node: it is imported by pageCode.ts, which the browser bundle also loads (the Page Builder's
 * code editor), so the whole file must stay plain JavaScript + acorn.
 *
 * (Moved out of script-sandbox.ts, which needs isolated-vm and node:async_hooks.)
 */
import {parse} from 'acorn';

/**
 * Names a module may never mention. `module` and `exports` stay allowed: they are the module
 * wrapper's own objects, made INSIDE the isolate by the generated code itself.
 */
const BANNED=new Set(['process','global','globalThis','require','eval','Function','constructor',
 'prototype','__proto__','Reflect','Proxy']);

type Node={type:string;[key:string]:unknown};

export const refuse=(what:string):never=>{
 throw new Error('This code cannot run on the server: it uses '+what);
};

/**
 * The sandbox's own names (`__une_call`, `__une_input`, …) may not be named by page code. The
 * ONE exception is the slot the generated module writes its own exports into: it is the
 * module's own object, and naming it cannot reach the server.
 */
const sandboxName=(name:string):boolean=>name.startsWith('__une_')&&name!=='__une_exports';

/** Names that are safe when read as a property (`x.length`), refused as an identifier. */
const bannedKey=(node:Node|undefined):string=>{
 if(!node)return '';
 if(node.type==='Identifier'&&BANNED.has(String(node.name)))return String(node.name);
 if(node.type==='Literal'&&typeof node.value==='string'&&BANNED.has(node.value))return node.value;
 return '';
};

/**
 * A computed key must be plain: a variable, a number, or a string literal that is not one of
 * the names above. A key BUILT by an expression (`["con" + "structor"]`, a template, a call) is
 * refused, which is what stops a banned name being assembled out of pieces.
 */
function computedKeyIsPlain(node:Node|undefined,scopes:Scopes):boolean{
 if(!node)return false;
 // A name that was BUILT somewhere (`k = "con" + "structor"`) may never be a key.
 if(node.type==='Identifier')return !isTainted(scopes,String(node.name));
 if(node.type==='Literal')return typeof node.value==='number'||
  (typeof node.value==='string'&&!BANNED.has(node.value));
 if(node.type==='UnaryExpression'&&node.operator==='-')
  return (node.argument as Node|undefined)?.type==='Literal'
   &&typeof (node.argument as Node).value==='number';
 return false;
}

/** `Object.prototype` and nothing else: the compiler's own module wrapper uses it. */
function ownPrototypeOfObject(object:Node|undefined):boolean{
 return object?.type==='Identifier'&&object.name==='Object';
}

/** One scope's names: true when the value there was built, false when it came in whole. */
type Scope=Map<string,boolean>;
type Scopes=Scope[];
const FUNCTIONS=new Set(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression']);

/** A value that is not built by an expression: a plain name, a literal, or nothing. */
const isPlainValue=(node:Node|undefined):boolean=>
 !node||node.type==='Identifier'||node.type==='Literal';

/** The names of one function (or of the module): its parameters, and what its own code builds. */
function scopeOf(params:ReadonlyArray<Node>,body:Node|undefined):Scope{
 const scope:Scope=new Map();
 for(const param of params)if(param.type==='Identifier')scope.set(String(param.name),false);
 const declare=(id:unknown,built:boolean)=>
  {const target=id as Node|undefined;
   if(target?.type==='Identifier')scope.set(String(target.name),built);};
 const visit=(value:unknown,depth=0):void=>{
  if(!value||typeof value!=='object'||depth>200)return;
  if(Array.isArray(value)){for(const item of value)visit(item,depth+1);return;}
  const node=value as Node;
  // A nested function has names of its own: they are its scope's business.
  if(FUNCTIONS.has(node.type))return;
  if(node.type==='VariableDeclarator')declare(node.id,!isPlainValue(node.init as Node|undefined));
  else if(node.type==='AssignmentExpression')
   declare(node.left,!isPlainValue(node.right as Node|undefined));
  else if(node.type==='ForOfStatement'||node.type==='ForInStatement'){
   // `for (const k of Object.keys(x))` is a name from a call; `of [a + b]` is a built one.
   const right=node.right as Node|undefined;
   const whole=right&&['Identifier','MemberExpression','CallExpression'].includes(right.type);
   const declaration=node.left as Node|undefined;
   const names=declaration?.type==='VariableDeclaration'
    ?((declaration.declarations as Node[]|undefined)??[]):[];
   for(const item of names)declare(item.id,!whole);
  }else if(node.type==='CatchClause'){
   const param=node.param as Node|undefined;
   if(param?.type==='Identifier')scope.set(String(param.name),false);
  }
  for(const [name,child] of Object.entries(node))
   if(name!=='type'&&name!=='start'&&name!=='end'&&name!=='loc')visit(child,depth+1);
 };
 visit(body);
 return scope;
}

/** The name's value in the innermost scope that declares it. */
function isTainted(scopes:Scopes,name:string):boolean{
 for(let at=scopes.length-1;at>=0;at--){
  const scope=scopes[at]!;
  if(scope.has(name))return scope.get(name)===true;
 }
 return false;
}

function walk(value:unknown,scopes:Scopes,depth=0):void{
 if(!value||typeof value!=='object'||depth>200)return;
 if(Array.isArray(value)){for(const item of value)walk(item,scopes,depth+1);return;}
 const node=value as Node;
 switch(node.type){
  case 'Identifier':
   if(BANNED.has(String(node.name)))refuse('"'+String(node.name)+'"');
   // The sandbox's own names are not the code's business: no `__une_*` anywhere, except the
   // one slot the generated module writes its own exports into.
   if(sandboxName(String(node.name)))refuse('the sandbox name "'+String(node.name)+'"');
   break;
  case 'Literal':
   // A banned name written as a string is refused wherever it is (a key, an argument to a
   // helper that reads a field, …).
   if(typeof node.value==='string'&&BANNED.has(node.value))refuse('"'+node.value+'"');
   if(typeof node.value==='string'&&sandboxName(node.value))
    refuse('the sandbox name "'+node.value+'"');
   break;
  case 'ThisExpression':refuse('"this"');
  case 'Super':refuse('"super"');
  case 'MetaProperty':refuse('import.meta / new.target');
  case 'ImportExpression':refuse('"import"');
  case 'FunctionDeclaration':case 'FunctionExpression':case 'ArrowFunctionExpression':{
   const params=[...((node.params as Node[]|undefined)??[])];
   scopes.push(scopeOf(params,node.body as Node|undefined));
   for(const param of params)walk(param,scopes,depth+1);
   if(node.body)walk(node.body,scopes,depth+1);
   scopes.pop();
   return;
  }
  case 'MemberExpression':{
   const computed=node.computed===true;
   const property=node.property as Node|undefined;
   if(computed){if(!computedKeyIsPlain(property,scopes))refuse('a computed member read');}
   else{
    const name=bannedKey(property);
    // The ONE exception, and it is harmless: the module wrapper the compiler writes reads
    // `Object.prototype.hasOwnProperty`. `.constructor` is still refused, so this cannot be
    // turned into a Function, and every computed key is checked too.
    if(name&&!(name==='prototype'&&ownPrototypeOfObject(node.object as Node|undefined)))
     refuse('.'+name);
   }
   break;
  }
  case 'Property':{
   const computed=node.computed===true;
   const key=node.key as Node|undefined;
   if(computed){if(!computedKeyIsPlain(key,scopes))refuse('a computed property key');}
   else{
    const name=bannedKey(key);
    if(name)refuse('the property "'+name+'"');
   }
   break;
  }
 }
 // A member's name and an object literal's key are checked above (as names, not as identifiers):
 // they are not walked again, so `x.prototype` is judged by the member rule alone.
 const keyName=node.type==='MemberExpression'?'property'
  :node.type==='Property'||node.type==='MethodDefinition'||node.type==='PropertyDefinition'
   ?'key':'';
 for(const [name,child] of Object.entries(node))
  if(name!=='type'&&name!=='start'&&name!=='end'&&name!=='loc'&&name!==keyName)
   walk(child,scopes,depth+1);
}

/**
 * Refuse code before it is compiled: it is parsed (acorn), and every name, member read and
 * property key is checked. Throws with the reason; returns nothing when the code may run.
 */
export function checkScriptCode(code:string,filename='page code'):void{
 let tree:unknown;
 try{
  tree=parse(code,{ecmaVersion:'latest',sourceType:'script',allowHashBang:false});
 }catch(error){
  throw new Error('The code of '+filename+' does not parse: '
   +(error instanceof Error?error.message:String(error)));
 }
 const program=tree as Node;
 walk(program,[scopeOf([],program.type==='Program'?program:undefined)],0);
}
