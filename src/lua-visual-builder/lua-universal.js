// Lossless Lua 5.1 syntax graph. Edges are grammar sockets, not a speculative
// execution graph. Every parsed construct has a typed node; evaluation stays in Lua.
import {parse} from '../../vendor/luaparse/index.js';
import {applySourcePatches} from './source-graph.js';

const opts={luaVersion:'5.1',ranges:true,locations:true,scope:true,comments:true,preserveParens:true,encodingMode:'none'};
const copy=v=>JSON.parse(JSON.stringify(v));
const expr=['Identifier','StringLiteral','NumericLiteral','BooleanLiteral','NilLiteral','VarargLiteral','BinaryExpression','LogicalExpression','UnaryExpression','MemberExpression','IndexExpression','CallExpression','TableCallExpression','StringCallExpression','TableConstructorExpression','FunctionDeclaration'];
const stmt=['AssignmentStatement','LocalStatement','CallStatement','FunctionDeclaration','ReturnStatement','IfStatement','WhileStatement','RepeatStatement','DoStatement','ForNumericStatement','ForGenericStatement','BreakStatement'];
const call=['CallExpression','TableCallExpression','StringCallExpression'];
const schema={
 Chunk:{body:'statement[]'},
 AssignmentStatement:{variables:'lvalue[]',init:'expression[]'},LocalStatement:{variables:'name[]',init:'expression[]'},
 CallStatement:{expression:'call'},FunctionDeclaration:{identifier:'functionName?',parameters:'parameter[]',body:'statement[]'},
 ReturnStatement:{arguments:'expression[]'},IfStatement:{clauses:'clause[]'},
 IfClause:{condition:'expression',body:'statement[]'},ElseifClause:{condition:'expression',body:'statement[]'},ElseClause:{body:'statement[]'},
 WhileStatement:{condition:'expression',body:'statement[]'},RepeatStatement:{body:'statement[]',condition:'expression'},DoStatement:{body:'statement[]'},
 ForNumericStatement:{variable:'name',start:'expression',end:'expression',step:'expression?',body:'statement[]'},
 ForGenericStatement:{variables:'name[]',iterators:'expression[]',body:'statement[]'},BreakStatement:{},
 Identifier:{},StringLiteral:{},NumericLiteral:{},BooleanLiteral:{},NilLiteral:{},VarargLiteral:{},
 BinaryExpression:{left:'expression',right:'expression'},LogicalExpression:{left:'expression',right:'expression'},UnaryExpression:{argument:'expression'},
 MemberExpression:{base:'prefix',identifier:'name'},IndexExpression:{base:'prefix',index:'expression'},
 CallExpression:{base:'callee',arguments:'expression[]'},TableCallExpression:{base:'callee',arguments:'table'},StringCallExpression:{base:'callee',argument:'string'},
 TableConstructorExpression:{fields:'field[]'},TableKey:{key:'expression',value:'expression'},TableKeyString:{key:'name',value:'expression'},TableValue:{value:'expression'}
};
export const luaSyntaxKinds=Object.freeze(Object.keys(schema));
const templates={
 AssignmentStatement:'x = 0',LocalStatement:'local x = 0',CallStatement:'print()',FunctionDeclaration:'function f() end',ReturnStatement:'return 0',
 IfStatement:'if true then end',WhileStatement:'while false do end',RepeatStatement:'repeat until true',DoStatement:'do end',
 ForNumericStatement:'for i=1,10 do end',ForGenericStatement:'for k,v in pairs(t) do end',BreakStatement:'break',
 IfClause:'if true then',ElseifClause:'elseif true then',ElseClause:'else',
 Identifier:'x',StringLiteral:'""',NumericLiteral:'0',BooleanLiteral:'true',NilLiteral:'nil',VarargLiteral:'...',
 BinaryExpression:'a + b',LogicalExpression:'a and b',UnaryExpression:'not a',MemberExpression:'t.x',IndexExpression:'t[x]',
 CallExpression:'f()',TableCallExpression:'f {}',StringCallExpression:'f ""',TableConstructorExpression:'{}',
 TableKey:'[x] = 0',TableKeyString:'x = 0',TableValue:'0'
};
const binary=new Set(['+','-','*','/','%','^','..','==','~=','<','>','<=','>=','and','or']);
const unary=new Set(['-','not','#']);
const reserved=new Set('and break do else elseif end false for function if in local nil not or repeat return then true until while'.split(' '));
const validName=s=>/^[A-Za-z_][A-Za-z0-9_]*$/.test(s)&&!reserved.has(s);
const roleBase=s=>s.replace(/(?:\[\]|\?)$/,'');
const roles={
 statement:stmt,expression:expr,lvalue:['Identifier','MemberExpression','IndexExpression'],name:['Identifier'],
 functionName:['Identifier','MemberExpression'],parameter:['Identifier','VarargLiteral'],call,clause:['IfClause','ElseifClause','ElseClause'],
 prefix:expr,callee:expr,table:['TableConstructorExpression'],string:['StringLiteral'],field:['TableKey','TableKeyString','TableValue']
};
export function socketTypes(role){return [...(roles[roleBase(role)]||[])];}
export function nodeSockets(node){return Object.entries(schema[node.type]||{}).map(([name,role])=>({name,role,list:role.endsWith('[]'),optional:role.endsWith('?')}));}
const span=n=>n.type==='Chunk'?n.range:(n.parens?.at(-1)||n.range);
const signature=n=>JSON.stringify([n.type,n.fields,n.slots,n.grouped]);
function parseModel(source){
 const ast=parse(source,opts);ast.range=[0,source.length];
 const nodes={},origins={},comments=ast.comments||[];let serial=0;
 function visit(n,parent=null,socket=null){
  if(!schema[n.type])throw Error('Unrecognized Lua 5.1 node '+n.type);
  const id='n'+(++serial),[start,end]=span(n),[coreStart,coreEnd]=n.range;
  const fields={};
  if(n.type==='Identifier')fields.name=n.name;
  if(['NumericLiteral','StringLiteral','BooleanLiteral'].includes(n.type))fields.literal=n.raw;
  if(n.operator!==undefined)fields.operator=n.operator;
  if(n.indexer!==undefined)fields.indexer=n.indexer;
  if(n.type==='FunctionDeclaration')fields.local=!!n.isLocal;
  const node={id,type:n.type,fields,slots:{},grouped:!!n.parens?.length,parent,socket,start,end,line:n.loc?.start.line||1};
  nodes[id]=node;
  for(const {name,list}of nodeSockets(node)){
   const v=n[name];node.slots[name]=list?v.map(c=>visit(c,id,name)):v?visit(v,id,name):null;
  }
  const children=Object.values(node.slots).flat().filter(Boolean).map(k=>nodes[k]).sort((a,b)=>a.start-b.start||a.end-b.end);
  let pos=start;for(const child of children){if(child.start<pos||child.end>end)throw Error('Overlapping parser ranges at '+n.type);pos=child.end;}
  // Preserve comments outside child ranges if this node must be regenerated.
  // They remain comments, not executable code. On unchanged shape all bytes,
  // including whitespace and explicit grouping, are preserved in place.
  // Binary search avoids scanning all comments for each node.
  let lo=0,hi=comments.length;while(lo<hi){const m=(lo+hi)>>1;if(comments[m].range[0]<start)lo=m+1;else hi=m;}
  const own=[];let ci=0;
  for(let j=lo;j<comments.length&&comments[j].range[1]<=end;j++){
   const c=comments[j];while(ci<children.length&&children[ci].end<=c.range[0])ci++;
   if(!children[ci]||children[ci].start>c.range[0]||children[ci].end<c.range[1])own.push(c.raw);
  }
  origins[id]={start,end,coreStart,coreEnd,children:children.map(c=>c.id),signature:signature(node),comments:own,groupCount:n.parens?.length||0};
  return id;
 }
 const root=visit(ast);return {source,nodes,origins,root,nextId:serial};
}
export function parseLuaSyntaxGraph(source){return parseModel(source);}
function flatten(n){return Object.values(n.slots).flat().filter(Boolean);}
function validateGraph(m){
 const seen=new Set(),active=new Set();
 function walk(id,role,parent=null,socket=null){
  const n=m.nodes[id];if(!n||!schema[n.type])throw Error('Missing or invalid syntax node '+id);
  if(active.has(id))throw Error('Syntax graph cycle');
  if(seen.has(id))throw Error('A syntax node cannot have two owners; duplicate it explicitly');
  if(n.parent!==parent||n.socket!==socket)throw Error('Invalid socket ownership');
  if(role&&!socketTypes(role).includes(n.type))throw Error(n.type+' cannot connect to '+role);
  active.add(id);seen.add(id);
  for(const s of nodeSockets(n)){
   const v=n.slots[s.name];
   if(s.list){if(!Array.isArray(v))throw Error('Expected list '+s.name);for(const child of v)walk(child,s.role,id,s.name);}
   else if(v)walk(v,s.role,id,s.name);else if(!s.optional)throw Error('Required socket '+s.name);
  }
  active.delete(id);
 }
 if(m.nodes[m.root]?.type!=='Chunk')throw Error('Program root must be Chunk');
 walk(m.root,null);return seen;
}
function scalarLiteral(n){
 const raw=n.fields.literal;
 const a=parse('return '+raw,opts).body;
 if(a.length!==1||a[0].type!=='ReturnStatement'||a[0].arguments.length!==1||a[0].arguments[0].type!==n.type||a[0].arguments[0].parens?.length||a[0].arguments[0].range[1]!==7+raw.length)throw Error('Invalid '+n.type+' literal');
 return raw;
}
const isPrefix=n=>['Identifier','MemberExpression','IndexExpression',...call].includes(n.type)||n.grouped;
// Syntax validity alone is not enough: a lost parenthesis can turn two
// statements into one call or alter the number of returned values. Compare
// the reparsed grammar against the actual edited sockets before accepting.
function verifyStructure(model,ast){
 const stack=[{id:model.root,ast,arity:false}];
 while(stack.length){
  const {id,ast:n,arity}=stack.pop(),m=model.nodes[id];
  const type=['LogicalExpression','BinaryExpression'].includes(m.type)?(['and','or'].includes(m.fields.operator)?'LogicalExpression':'BinaryExpression'):m.type;
  if(!n||n.type!==type)throw Error('Generated Lua changes the requested syntax at '+m.type);
  if(m.fields.name!==undefined&&m.fields.name!==n.name||m.fields.literal!==undefined&&m.fields.literal!==n.raw||m.fields.operator!==undefined&&m.fields.operator!==n.operator||m.fields.indexer!==undefined&&m.fields.indexer!==n.indexer||m.fields.local!==undefined&&m.fields.local!==!!n.isLocal)throw Error('Generated Lua changes a node field at '+m.type);
  if(arity&&[...call,'VarargLiteral'].includes(m.type)&&m.grouped!==!!n.parens?.length)throw Error('Generated Lua changes multiple-return grouping');
  for(const s of nodeSockets(m)){
   const value=m.slots[s.name],actual=n[s.name];
   if(s.list){
    if(!Array.isArray(actual)||actual.length!==value.length)throw Error('Generated Lua changes list '+s.name);
    for(let i=0;i<value.length;i++)stack.push({id:value[i],ast:actual[i],arity:s.role==='expression[]'&&i===value.length-1});
   }else if(value){
    if(!actual)throw Error('Generated Lua loses socket '+s.name);
    stack.push({id:value,ast:actual,arity:m.type==='TableValue'&&s.name==='value'});
   }else if(actual)throw Error('Generated Lua adds unexpected socket '+s.name);
  }
 }
}
function compileTree(m){
 validateGraph(m);const dirty=[];
 function emit(id,collect=true){
  const n=m.nodes[id],o=m.origins[id];
  if(o&&o.signature===signature(n)){
   let at=o.start,out='';
   for(const child of o.children){const c=m.origins[child];out+=m.source.slice(at,c.start)+emit(child,collect);at=c.end;}
   return out+m.source.slice(at,o.end);
  }
  const get=(name)=>n.slots[name]?emit(n.slots[name],false):'';
  const list=(name,sep=', ')=>n.slots[name].map(k=>emit(k,false)).join(sep);
  const block=name=>n.slots[name].map(k=>emit(k,false)).join(';\n');
  const scalar=name=>'('+get(name)+')';
  const prefix=name=>{const c=m.nodes[n.slots[name]],s=get(name);return isPrefix(c)?s:'('+s+')';};
  let out;const f=n.fields;
  switch(n.type){
   case 'Chunk':out=block('body');break;
   case 'Identifier':if(!validName(f.name))throw Error('Invalid identifier '+f.name);out=f.name;break;
   case 'NumericLiteral':case 'StringLiteral':case 'BooleanLiteral':out=scalarLiteral(n);break;
   case 'NilLiteral':out='nil';break;case 'VarargLiteral':out='...';break;
   case 'BinaryExpression':case 'LogicalExpression':if(!binary.has(f.operator))throw Error('Invalid binary operator');out='('+scalar('left')+' '+f.operator+' '+scalar('right')+')';break;
   case 'UnaryExpression':if(!unary.has(f.operator))throw Error('Invalid unary operator');out='('+f.operator+' '+scalar('argument')+')';break;
   case 'MemberExpression':if(!['.',':'].includes(f.indexer))throw Error('Invalid member access');out=prefix('base')+f.indexer+get('identifier');break;
   case 'IndexExpression':out=prefix('base')+'['+get('index')+']';break;
   case 'CallExpression':out=prefix('base')+'('+list('arguments')+')';break;
   case 'TableCallExpression':out=prefix('base')+' '+get('arguments');break;
   case 'StringCallExpression':out=prefix('base')+' '+get('argument');break;
   case 'TableConstructorExpression':out='{'+list('fields')+'}';break;
   case 'TableKey':out='['+get('key')+'] = '+get('value');break;
   case 'TableKeyString':out=get('key')+' = '+get('value');break;
   case 'TableValue':out=get('value');break;
   case 'LocalStatement':out='local '+list('variables')+(n.slots.init.length?' = '+list('init'):'');break;
   case 'AssignmentStatement':out=list('variables')+' = '+list('init');break;
   case 'CallStatement':out=get('expression');break;
   case 'ReturnStatement':out='return'+(n.slots.arguments.length?' '+list('arguments'):'');break;
   case 'BreakStatement':out='break';break;
   case 'FunctionDeclaration':out=(f.local?'local ':'')+'function'+(n.slots.identifier?' '+get('identifier'):'')+'('+list('parameters')+')\n'+block('body')+'\nend';break;
   case 'IfStatement':out=list('clauses','\n')+'\nend';break;
   case 'IfClause':case 'ElseifClause':out=(n.type==='IfClause'?'if ':'elseif ')+get('condition')+' then\n'+block('body');break;
   case 'ElseClause':out='else\n'+block('body');break;
   case 'WhileStatement':out='while '+get('condition')+' do\n'+block('body')+'\nend';break;
   case 'RepeatStatement':out='repeat\n'+block('body')+'\nuntil '+get('condition');break;
   case 'DoStatement':out='do\n'+block('body')+'\nend';break;
   case 'ForNumericStatement':out='for '+get('variable')+' = '+get('start')+', '+get('end')+(n.slots.step?', '+get('step'):'')+' do\n'+block('body')+'\nend';break;
   case 'ForGenericStatement':out='for '+list('variables')+' in '+list('iterators')+' do\n'+block('body')+'\nend';break;
   default:throw Error('Unsupported syntax '+n.type);
  }
  // Explicit parentheses are semantically significant for calls and varargs.
  // Preserve grouping count when a node is changed; binary/unary are scalar.
  if(n.grouped)out='('.repeat(o?.groupCount||1)+out+')'.repeat(o?.groupCount||1);
  if(o?.comments.length)out=o.comments.join('\n')+'\n'+out;
  if(collect&&o)dirty.push({start:o.start,end:o.end,replacement:out});
  return out;
 }
 const source=emit(m.root);
 // Reparse the entire result. Check the actual grammar, not just node types.
 verifyStructure(m,parse(source,opts));
 return {source,dirty};
}
export function compileLuaSyntaxGraph(m){return compileTree(m).source;}

// Parse a small grammar template, then copy its subtree into the destination.
// Source is detached deliberately: inserting it causes a parent to regenerate.
function templateTree(type,role){
 let code=templates[type],pick;
 if(type==='FunctionDeclaration'&&['expression','prefix','callee'].includes(roleBase(role)))code='function() end';
 if(roleBase(role)==='statement'){code='while true do\n'+code+'\nend';pick=m=>m.nodes[m.nodes[m.root].slots.body[0]].slots.body[0];}
 else if(roleBase(role)==='clause'){
  code=type==='IfClause'?'if true then end':type==='ElseifClause'?'if true then elseif true then end':'if true then else end';
  pick=m=>m.nodes[m.nodes[m.root].slots.body[0]].slots.clauses.at(-1);
 }else if(roleBase(role)==='field'){
  code='return {'+code+'}';pick=m=>m.nodes[m.nodes[m.nodes[m.root].slots.body[0]].slots.arguments[0]].slots.fields[0];
 }else if(roleBase(role)==='parameter'){
  code='return function('+code+') end';pick=m=>m.nodes[m.nodes[m.nodes[m.root].slots.body[0]].slots.arguments[0]].slots.parameters[0];
 }else if(roleBase(role)==='functionName'){
  code='function '+code+'() end';pick=m=>m.nodes[m.nodes[m.root].slots.body[0]].slots.identifier;
 }else{
  code='return '+code;pick=m=>m.nodes[m.nodes[m.root].slots.body[0]].slots.arguments[0];
 }
 const m=parseModel(code),id=pick(m);if(m.nodes[id]?.type!==type)throw Error('Template does not match '+type);return {m,id};
}
function transplant(model,other,id,parent,socket){
 const src=other.nodes[id],newId='n'+(++model.nextId),n={id:newId,type:src.type,fields:copy(src.fields),slots:{},grouped:src.grouped,parent,socket,start:null,end:null,line:null};
 model.nodes[newId]=n;
 for(const s of nodeSockets(src)){const v=src.slots[s.name];n.slots[s.name]=s.list?v.map(k=>transplant(model,other,k,newId,s.name)):v?transplant(model,other,v,newId,s.name):null;}
 return newId;
}
function erase(m,id){if(!id)return;for(const c of flatten(m.nodes[id]))erase(m,c);delete m.nodes[id];delete m.origins[id];}
function socket(m,parent,name){const n=m.nodes[parent],s=nodeSockets(n).find(s=>s.name===name);if(!s)throw Error('Unknown socket');return {n,s};}
export function insertSyntaxNode(m,parent,name,type,index){
 const {n,s}=socket(m,parent,name);if(!socketTypes(s.role).includes(type))throw Error('Incompatible socket type');
 const t=templateTree(type,s.role),id=transplant(m,t.m,t.id,parent,name);
 if(s.list){const a=n.slots[name];a.splice(index===undefined?a.length:Math.max(0,Math.min(a.length,index)),0,id);}
 else {erase(m,n.slots[name]);n.slots[name]=id;}
 return id;
}
export function removeSyntaxNode(m,id){
 const n=m.nodes[id];if(!n||!n.parent)throw Error('Cannot remove the program root');
 const {n:p,s}=socket(m,n.parent,n.socket);
 if(s.list)p.slots[s.name]=p.slots[s.name].filter(k=>k!==id);else if(s.optional)p.slots[s.name]=null;else throw Error('Required socket: replace its node instead');
 erase(m,id);
}
export function moveSyntaxNode(m,id,direction){
 const n=m.nodes[id],{n:p,s}=socket(m,n.parent,n.socket);if(!s.list)throw Error('Only ordered sockets can be reordered');
 const a=p.slots[s.name],i=a.indexOf(id),j=i+direction;if(j<0||j>=a.length)return;[a[i],a[j]]=[a[j],a[i]];
}
export function replaceSyntaxNode(m,id,type){
 const n=m.nodes[id];if(!n?.parent)throw Error('Cannot replace root');
 const {n:p,s}=socket(m,n.parent,n.socket);
 if(!socketTypes(s.role).includes(type))throw Error('Incompatible socket type');
 const t=templateTree(type,s.role),newId=transplant(m,t.m,t.id,p.id,s.name);
 if(s.list)p.slots[s.name][p.slots[s.name].indexOf(id)]=newId;else p.slots[s.name]=newId;
 erase(m,id);return newId;
}
export function duplicateSyntaxNode(m,sourceId,parent,name,index){
 const {n,s}=socket(m,parent,name),source=m.nodes[sourceId];if(!source||!socketTypes(s.role).includes(source.type))throw Error('Incompatible socket type');
 // Copy, never alias a live AST node. This is an explicit repeated evaluation.
 const id=transplant(m,m,sourceId,parent,name);
 if(s.list)n.slots[name].splice(index===undefined?n.slots[name].length:index,0,id);else{erase(m,n.slots[name]);n.slots[name]=id;}
 return id;
}

// Keep existing immutable original offsets. Build a piece table that includes
// old token edits and grouping insertions; only changed ranges become patches.
function sourcePieces(original,patches){
 const events=new Map(),unique=new Map(),wraps=new Map();
 const at=i=>{if(!events.has(i))events.set(i,{close:0,open:0,insert:'',patch:null});return events.get(i);};
 for(const p of patches){unique.set(p.start+':'+p.end,p);for(const r of p.wrap||[])wraps.set(r.join(':'),r);}
 for(const [s,e]of wraps.values()){at(s).open++;at(e).close++;}
 for(const p of unique.values())if(p.start===p.end)at(p.start).insert=p.replacement;else at(p.start).patch=p;
 const pieces=[];let cursor=0;
 const add=text=>{if(text)pieces.push({text});};
 for(const [pos,e]of [...events].sort((a,b)=>a[0]-b[0])){
  if(pos>cursor)pieces.push({start:cursor,end:pos});cursor=pos;
  add(')'.repeat(e.close)+'('.repeat(e.open)+e.insert);
  if(e.patch){if(e.patch.replacement)pieces.push({text:e.patch.replacement,originalStart:e.patch.start,originalEnd:e.patch.end});cursor=e.patch.end;}
 }
 if(cursor<original.length)pieces.push({start:cursor,end:original.length});
 return pieces;
}
const pieceLength=p=>p.text!==undefined?p.text.length:p.end-p.start;
const pieceText=(original,p)=>p.text!==undefined?p.text:original.slice(p.start,p.end);
function slicePieces(pieces,start,end){
 const out=[];let pos=0;
 for(const p of pieces){const len=pieceLength(p),a=Math.max(0,start-pos),b=Math.min(len,end-pos);if(a<b)out.push(p.text!==undefined?{text:p.text.slice(a,b)}:{start:p.start+a,end:p.start+b});pos+=len;if(pos>=end)break;}
 return out;
}
function patchPieces(original,pieces,previous){
 let cursor=0,pending='';const result=[];
 const flush=end=>{if(end===cursor&&!pending)return;if(original.slice(cursor,end)!==pending){
  const old=previous.find(p=>!p.wrap&&p.start===cursor&&p.end===end&&p.replacement===pending);
  result.push(old||{start:cursor,end,replacement:pending,kind:cursor===end?'structure-insert':'structure',value:'universal'});
 }pending='';cursor=end;};
 for(const p of pieces){if(p.text!==undefined)pending+=p.text;else {flush(p.start);cursor=p.end;}}
 flush(original.length);return result;
}
export function openUniversalLua(project){
 const original=project.imported.original,previous=project.imported.semanticPatches||[],source=applySourcePatches(original,previous);
 const pieces=sourcePieces(original,previous);
 if(pieces.map(p=>pieceText(original,p)).join('')!==source)throw Error('Source mapping does not match existing edits');
 return {...parseModel(source),original,pieces,previous:copy(previous),version:JSON.stringify(previous)};
}
export function saveUniversalLua(project,m){
 if(project.imported.original!==m.original||JSON.stringify(project.imported.semanticPatches||[])!==m.version)throw Error('Source changed; reopen the universal editor');
 const {source,dirty}=compileTree(m);if(source===m.source)return source;
 let cursor=0;const pieces=[];
 for(const d of dirty.sort((a,b)=>a.start-b.start)){
  if(d.start<cursor)throw Error('Overlapping structural edits');
  // Trim identical edges to keep Design bindings outside the actual change.
  const old=m.source.slice(d.start,d.end),replacement=d.replacement;
  let pre=0,suf=0;while(pre<Math.min(old.length,replacement.length)&&old[pre]===replacement[pre])pre++;
  while(suf<Math.min(old.length,replacement.length)-pre&&old[old.length-1-suf]===replacement[replacement.length-1-suf])suf++;
  pieces.push(...slicePieces(m.pieces,cursor,d.start+pre));
  const text=replacement.slice(pre,replacement.length-suf);if(text)pieces.push({text});cursor=d.end-suf;
 }
 pieces.push(...slicePieces(m.pieces,cursor,m.source.length));
 const patches=patchPieces(m.original,pieces,m.previous),generated=applySourcePatches(m.original,patches);
 if(generated!==source)throw Error('Structural patch did not reproduce the edited program');
 project.imported.semanticPatches=patches;return generated;
}


// Resolve an original source range into the edited syntax graph only when its
// boundaries remain unambiguous. A deleted/replaced enclosing region cannot be
// guessed from the captured text or a stale line number.
export function findSyntaxNodeForOriginalRange(model,range){
 if(!Number.isInteger(range?.start)||!Number.isInteger(range?.end)||range.start>=range.end)return null;
 let pos=0,starts=[],ends=[];
 for(const piece of model.pieces){
  if(piece.text===undefined){
   if(range.start>=piece.start&&range.start<piece.end)starts.push(pos+range.start-piece.start);
   if(range.end>piece.start&&range.end<=piece.end)ends.push(pos+range.end-piece.start);
  }else if(piece.originalStart!==undefined){
   if(range.start===piece.originalStart)starts.push(pos);
   if(range.end===piece.originalEnd)ends.push(pos+pieceLength(piece));
  }
  pos+=pieceLength(piece);
 }
 if(starts.length!==1||ends.length!==1||starts[0]>=ends[0])return null;
 const start=starts[0],end=ends[0];
 // Prefer an exact match, including the core of a grouped expression.
 const nodes=Object.values(model.nodes);
 const exact=nodes.find(n=>n.start===start&&n.end===end)||nodes.find(n=>model.origins[n.id]?.coreStart===start&&model.origins[n.id]?.coreEnd===end);
 return exact?.id||null;
}
