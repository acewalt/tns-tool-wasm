// Structural editing of source-backed Lua. Original offsets remain immutable so
// Design bindings, captured screens, undo, and original export stay compatible.
import {parse} from '../../vendor/luaparse/index.js';
import {astChildren,luaName,luaLiteral} from './semantic-ir.js';
import {applySourcePatches} from './source-graph.js';

const opts={luaVersion:'5.1',ranges:true,locations:true,scope:true,encodingMode:'none'};
const binary=new Set(['+','-','*','/','%','^','..','==','~=','<','>','<=','>=','and','or']);
const unary=new Set(['-','not','#']);
const keywords=new Set('and break do else elseif end false for function if in local nil not or repeat return then true until while'.split(' '));
const isName=s=>typeof s==='string'&&/^[A-Za-z_][A-Za-z0-9_]*$/.test(s)&&!keywords.has(s);
const isPath=s=>typeof s==='string'&&s.split('.').every(isName);
const isBinary=n=>['BinaryExpression','LogicalExpression'].includes(n.type);
const singleResult=new Set(['NumericLiteral','StringLiteral','BooleanLiteral','NilLiteral','Identifier','IndexExpression','MemberExpression','TableConstructorExpression','BinaryExpression','LogicalExpression','UnaryExpression']);
function isExpression(n,p){
 if(!p)return false;
 const scalar=isBinary(p)&&(p.left===n||p.right===n)||p.type==='UnaryExpression'&&p.argument===n||p.condition===n||p.type==='ForNumericStatement'&&[p.start,p.end,p.step].includes(n)||p.type==='IndexExpression'&&p.index===n||p.type==='TableKey'&&p.key===n||['TableKey','TableKeyString'].includes(p.type)&&p.value===n;
 const list=['AssignmentStatement','LocalStatement'].includes(p.type)?p.init:['ReturnStatement','CallExpression','StringCallExpression','TableCallExpression'].includes(p.type)?p.arguments:p.type==='ForGenericStatement'?p.iterators:null;
 const rvalue=scalar||Array.isArray(list)&&list.includes(n)||p.type==='TableValue'&&p.value===n;
 if(!rvalue)return false;
 // Last call/vararg in a list can yield several results. Do not turn that
 // slot into a single-value expression graph implicitly.
 return singleResult.has(n.type)||(scalar||Array.isArray(list)&&list.indexOf(n)>=0&&list.indexOf(n)<list.length-1)&&['CallExpression','StringCallExpression','TableCallExpression','VarargLiteral'].includes(n.type);
}
const clone=x=>JSON.parse(JSON.stringify(x));
const overlap=(a,b)=>a.start<b.end&&b.start<a.end;
const key=t=>[t.kind,t.start,t.end].join(':');
const nodeId=n=>'s_'+n.range[0]+'_'+n.range[1]+'_'+n.type;
const statementId=n=>nodeId(n.type==='CallStatement'?n.expression:n);
let indexCache;
function index(source){
 if(indexCache?.source===source)return indexCache;
 const ast=parse(source,opts),units=new Map([['chunk',ast]]),stack=[ast];
 while(stack.length){
  const n=stack.pop();if(n.type==='FunctionDeclaration')units.set('fn_'+n.range[0],n);
  stack.push(...astChildren(n));
 }
 return indexCache={source,units,targets:new Map()};
}
export function sourceStructureTargets(source,unitId){
 const i=index(source);if(i.targets.has(unitId))return i.targets.get(unitId);
 const root=i.units.get(unitId);if(!root)throw Error('Source unit does not exist');
 const byNode=new Map(),all=new Map();
 const target=(kind,start,end,label)=>{
  const t={kind,start,end,label,unitId};all.set(key(t),t);return t;
 };
 const bodyTarget=(body,label)=>body?.length?target('block',body[0].range[0],body.at(-1).range[1],label):null;
 const block=bodyTarget(root.body,'Program / function body');
 function visit(n,parent=null){
  if(isExpression(n,parent))byNode.set(nodeId(n),target('expression',...n.range,'Expression L'+n.loc.start.line));
  if(n!==root&&n.type==='FunctionDeclaration')return;
  if(Array.isArray(n.body))for(const s of n.body){
   byNode.set(statementId(s),target('block',...s.range,'Statement L'+s.loc.start.line));
  }
  for(const c of astChildren(n))visit(c,n);
 }
 visit(root);
 // Clause bodies are traversed too. Prefer expression targets for expression
 // nodes and statement targets for call statements, never a call argument.
 const result={block,byNode,all};i.targets.set(unitId,result);if(i.targets.size>4)i.targets.delete(i.targets.keys().next().value);return result;
}
function resolve(source,t){
 const actual=sourceStructureTargets(source,t.unitId).all.get(key(t));
 if(!actual)throw Error('Structural target no longer exists');return actual;
}
function currentRegion(project,t){
 const original=project.imported.original,actual=resolve(original,t),patches=project.imported.semanticPatches||[];
 const exact=patches.find(p=>p.kind==='structure'&&p.start===actual.start&&p.end===actual.end);
 const inside=[];
 for(const p of patches){
  const spans=[p,...(p.wrap||[]).map(([start,end])=>({start,end}))];
  if(!spans.some(s=>overlap(s,actual)))continue;
  if(spans.some(s=>s.start<actual.start||s.end>actual.end))throw Error('This region overlaps an enclosing source edit. Reopen the enclosing region instead.');
  inside.push(p);
 }
 // Fold contained token or structural edits into the larger region. This
 // retains their actual Lua instead of reverting earlier changes.
 const edited=inside.length?applySourcePatches(original,inside):original;
 const fragment=edited.slice(actual.start,actual.end+edited.length-original.length);
 return {actual,exact,inside,fragment,version:JSON.stringify(inside)};
}
function parseExpression(source){
 const prefix='return ',ast=parse(prefix+source,{...opts,comments:true});
 if(ast.body.length!==1||ast.body[0].type!=='ReturnStatement'||ast.body[0].arguments.length!==1)throw Error('Expected one Lua expression');
 return {root:ast.body[0].arguments[0],text:prefix+source,comments:ast.comments||[]};
}
function quote(value){return '"'+String(value).replace(/["\\\x00-\x1f\x7f]/g,c=>c==='"'?'\\"':c==='\\'?'\\\\':'\\'+c.charCodeAt(0).toString().padStart(3,'0'))+'"';}
function expressionTree(source){
 const {root,text,comments}=parseExpression(source),nodes=[];let serial=0;
 const add=(type,value,inputs=[])=>{const id='n'+(++serial);nodes.push({id,type,value,inputs});return id;};
 function visit(n){
  if(isBinary(n))return add('binary',n.operator,[visit(n.left),visit(n.right)]);
  if(n.type==='UnaryExpression')return add('unary',n.operator,[visit(n.argument)]);
  if(n.type==='NumericLiteral')return add('number',String(n.value));
  if(n.type==='StringLiteral')return add('text',luaLiteral(n));
  if(n.type==='BooleanLiteral')return add('boolean',String(n.value));
  if(n.type==='NilLiteral')return add('nil','');
  if(n.type==='Identifier')return add('variable',n.name);
  if(n.type==='IndexExpression')return add('index','',[visit(n.base),visit(n.index)]);
  if(n.type==='MemberExpression'&&n.indexer==='.')return add('member',n.identifier.name,[visit(n.base)]);
  if(n.type==='CallExpression'&&isPath(luaName(n.base))&&n.arguments.length<=8){
   const args=n.arguments,last=args.at(-1),before=last?text.slice(args.length>1?args.at(-2).range[1]:n.base.range[1],last.range[0]):'';
   // The last argument may produce multiple Lua values. Only convert calls
   // whose final argument is scalar or explicitly parenthesized in source.
   const scalarLast=!last||singleResult.has(last.type)||(args.length>1?/[,][\s(]*\(/.test(before):/\(\s*\(/.test(before));
   if(scalarLast)return add('call',luaName(n.base),args.map(visit));
  }
  // Method receivers, varargs, table constructors and other constructs with
  // uncertain arity remain exact Lua leaves rather than guessed equivalents.
  return add('retained',text.slice(...n.range));
 }
 // Comments in an expression are preserved as a single source-backed leaf.
 const rootId=comments.length?add('retained',source):visit(root);
 return {kind:'expression',root:rootId,nodes,nextId:serial};
}
export const expressionNodeTypes=['number','text','boolean','nil','variable','binary','unary','call','index','member'];
export const binaryOperators=[...binary];
export const unaryOperators=[...unary];
export function addExpressionNode(model,type){
 if(!expressionNodeTypes.includes(type))throw Error('Unknown expression node type');
 const defaults={number:'0',text:'',boolean:'true',nil:'',variable:'x',binary:'+',unary:'-',call:'math.abs',index:'',member:'value'};
 const id='n'+(++model.nextId);model.nodes.push({id,type,value:defaults[type],inputs:Array(type==='binary'||type==='index'?2:type==='unary'||type==='call'||type==='member'?1:0).fill('')});return id;
}
export function connectExpression(model,target,slot,source){
 const node=model.nodes.find(n=>n.id===target);
 if(!node||!Number.isInteger(slot)||slot<0||slot>=node.inputs.length||source&&!model.nodes.some(n=>n.id===source))throw Error('Invalid expression socket');
 const old=node.inputs[slot];node.inputs[slot]=source;
 try{checkExpressionTopology(model,false);}catch(e){node.inputs[slot]=old;throw e;}
}
export function removeExpressionNode(model,id){
 model.nodes=model.nodes.filter(n=>n.id!==id);for(const n of model.nodes)n.inputs=n.inputs.map(v=>v===id?'':v);if(model.root===id)model.root='';
}
function checkExpressionTopology(model,complete=true){
 if(!Array.isArray(model.nodes)||model.nodes.length>2000)throw Error('Expression graph exceeds 2000 nodes');
 const nodes=new Map(model.nodes.map(n=>[n.id,n]));if(nodes.size!==model.nodes.length)throw Error('Duplicate expression node');
 const uses=new Map(),active=new Set(),done=new Set();
 function visit(id,depth=0){
  if(depth>200)throw Error('Expression nesting exceeds 200');
  if(active.has(id))throw Error('Expression cycle');
  if(done.has(id))return;
  const n=nodes.get(id);if(!n)throw Error('Missing expression node');
  if(!Array.isArray(n.inputs))throw Error('Invalid expression sockets');
  active.add(id);
  for(const v of n.inputs){
   if(!v){if(complete)throw Error('Connect every input socket');continue;}
   uses.set(v,(uses.get(v)||0)+1);if(uses.get(v)>1)throw Error('An expression output cannot be reused: Lua would evaluate it twice. Duplicate the node explicitly.');
   visit(v,depth+1);
  }
  active.delete(id);done.add(id);
 }
 for(const id of nodes.keys())visit(id);
 if(complete){
  if(!nodes.has(model.root))throw Error('Select a result node');
  if(uses.has(model.root))throw Error('The result node cannot also feed another node');
  const reached=new Set(),stack=[model.root];while(stack.length){const id=stack.pop();if(reached.has(id))continue;reached.add(id);stack.push(...nodes.get(id).inputs);}
  if(reached.size!==nodes.size)throw Error('Remove unused nodes or connect them to the result');
 }
 return nodes;
}
export function pruneExpressionNodes(model){
 const map=new Map(model.nodes.map(n=>[n.id,n])),used=new Set(),stack=[model.root];
 while(stack.length){const id=stack.pop();if(!map.has(id)||used.has(id))continue;used.add(id);stack.push(...map.get(id).inputs);}
 model.nodes=model.nodes.filter(n=>used.has(n.id));
}
export function compileExpressionGraph(model){
 const nodes=checkExpressionTopology(model),emit=id=>{
  const n=nodes.get(id),v=n.value,a=n.inputs.map(emit),arity=k=>{if(a.length!==k)throw Error('Invalid '+n.type+' sockets');};
  switch(n.type){
   case 'number':arity(0);if(String(v).trim()===''||!Number.isFinite(Number(v)))throw Error('Enter a finite number');return '('+Number(v)+')';
   case 'text':arity(0);return quote(v);
   case 'boolean':arity(0);if(!['true','false'].includes(v))throw Error('Invalid Boolean');return v;
   case 'nil':arity(0);return 'nil';
   case 'variable':arity(0);if(!isName(v))throw Error('Invalid Lua variable');return v;
   case 'binary':arity(2);if(!binary.has(v))throw Error('Invalid binary operation');return '('+a[0]+' '+v+' '+a[1]+')';
   case 'unary':arity(1);if(!unary.has(v))throw Error('Invalid unary operation');return '('+v+' '+a[0]+')';
   case 'call':if(!isPath(v)||a.length>8)throw Error('Invalid function path or too many arguments');return '('+v+'('+a.join(', ')+'))';
   case 'index':arity(2);return '(('+a[0]+')['+a[1]+'])';
   case 'member':arity(1);if(!isName(v))throw Error('Invalid field name');return '(('+a[0]+').'+v+')';
   case 'retained':arity(0);parseExpression(v);return '('+v+'\n)';
   default:throw Error('Unsupported expression node');
  }
 };
 const out=emit(model.root);parseExpression(out);return out;
}

const blockPrefix='function __tns_edit__(...) while true do\n',blockSuffix='\nend end';
function parseBlock(source){return parse(blockPrefix+source+blockSuffix,opts).body[0].body[0].body;}
export const statementTypes=['local','assign','return','call','if','while','do','break','for','repeat'];
function blockTree(source){
 const nodes=parseBlock(source),items=[];let last=0,serial=0;
 const slice=n=>source.slice(n.range[0]-blockPrefix.length,n.range[1]-blockPrefix.length);
 for(const n of nodes){
  const start=n.range[0]-blockPrefix.length,end=n.range[1]-blockPrefix.length;
  const item={id:'i'+(++serial),type:'retained',code:source.slice(start,end),before:source.slice(last,start)};
  // Simple statements are typed; retain the exact original syntax until edited.
  if(['LocalStatement','AssignmentStatement'].includes(n.type)&&n.variables.length===1&&n.variables[0].type==='Identifier'&&n.init.length===1&&/^\s*=/.test(source.slice(n.variables[0].range[1]-blockPrefix.length,end))){
   item.type=n.type==='LocalStatement'?'local':'assign';item.name=n.variables[0].name;item.expression=source.slice(n.variables[0].range[1]-blockPrefix.length,end).replace(/^\s*=\s*/,'');
  }else if(n.type==='ReturnStatement'){item.type='return';item.expression=item.code.replace(/^return\s*/,'');}
  else if(n.type==='BreakStatement')item.type='break';
  else if(n.type==='CallStatement'&&n.expression.type==='CallExpression'&&isPath(luaName(n.expression.base))){
   const name=luaName(n.expression.base),tail=source.slice(n.expression.base.range[1]-blockPrefix.length,end),match=/^\s*\(([\s\S]*)\)$/.exec(tail);
   if(match){item.type='call';item.name=name;item.expression=match[1];}
  }else if(n.type==='DoStatement'){item.type='do';item.body=item.code.slice(2,-3);}
  else if(n.type==='ForNumericStatement'){
   const tail=source.slice((n.step||n.end).range[1]-blockPrefix.length,end),match=/^\s*\)*\s*do\b/.exec(tail);
   if(match){item.type='for';item.name=n.variable.name;item.from=slice(n.start);item.to=slice(n.end);item.step=n.step?slice(n.step):'';item.body=tail.slice(match[0].length,-3);}
  }else if(n.type==='RepeatStatement'){
   const before=source.slice(start+6,n.condition.range[0]-blockPrefix.length),match=/\buntil\s*\(*\s*$/.exec(before);
   if(match&&!match[0].includes('--')){item.type='repeat';item.expression=slice(n.condition);item.body=before.slice(0,match.index);}
  }
  else if(n.type==='WhileStatement'||n.type==='IfStatement'&&n.clauses.length===1){
   const condition=n.type==='WhileStatement'?n.condition:n.clauses[0].condition;
   const tail=source.slice(condition.range[1]-blockPrefix.length,end),match=(n.type==='WhileStatement'?/^\s*\)*\s*do\b/:/^\s*\)*\s*then\b/).exec(tail);
   if(match){item.type=n.type==='WhileStatement'?'while':'if';item.expression=slice(condition);item.body=tail.slice(match[0].length,-3);}
  }
  // Complex original statements still retain exact source and execution.
  item.initial=statementSignature(item);
  items.push(item);last=end;
 }
 return {kind:'block',items,nextId:serial,after:source.slice(last)};
}
export function addStatement(model,type,index=model.items.length){
 if(!statementTypes.includes(type))throw Error('Unknown statement type');
 const item={id:'i'+(++model.nextId),type,name:type==='call'?'print':type==='for'?'i':'x',expression:['if','while','repeat'].includes(type)?'true':type==='call'?'""':'0',body:'-- Add instructions here',from:'1',to:'10',step:'',before:''};
 model.items.splice(Math.max(0,Math.min(index,model.items.length)),0,item);return item.id;
}
const statementSignature=n=>JSON.stringify({type:n.type,name:n.name,expression:n.expression,body:n.body,from:n.from,to:n.to,step:n.step});
function statementCode(n){
 if(n.code!==undefined&&n.initial===statementSignature(n))return n.code;
 if(n.type==='retained'){parseBlock(n.code);return n.code;}
 const expr=()=>{parseExpression(n.expression);return n.expression;};
 if(n.type==='local'||n.type==='assign'){if(!isName(n.name))throw Error('Invalid assignment variable');return (n.type==='local'?'local ':'')+n.name+' = '+expr();}
 const list=()=>{const ast=parse('return '+n.expression,opts);if(ast.body.length!==1||ast.body[0].type!=='ReturnStatement')throw Error('Expected Lua expression list');return n.expression;};
 if(n.type==='return')return 'return '+list();
 if(n.type==='call'){if(!isPath(n.name))throw Error('Invalid function path');return n.name+'('+list()+')';}
 if(n.type==='if'||n.type==='while'){parseBlock(n.body);return n.type+' '+expr()+(n.type==='if'?' then\n':' do\n')+n.body+'\nend';}
 if(n.type==='do'){parseBlock(n.body);return 'do\n'+n.body+'\nend';}
 if(n.type==='repeat'){parseBlock(n.body);return 'repeat\n'+n.body+'\nuntil '+expr();}
 if(n.type==='for'){if(!isName(n.name))throw Error('Invalid loop variable');parseExpression(n.from);parseExpression(n.to);if(n.step.trim())parseExpression(n.step);parseBlock(n.body);return 'for '+n.name+' = '+n.from+', '+n.to+(n.step.trim()?', '+n.step:'')+' do\n'+n.body+'\nend';}
 if(n.type==='break')return 'break';
 throw Error('Invalid statement type');
}
export function compileStatementGraph(model){
 if(!Array.isArray(model.items)||model.items.length>10000)throw Error('Block exceeds 10000 statements');
 if(new Set(model.items.map(n=>n.id)).size!==model.items.length)throw Error('Duplicate statement node');
 // Separate statements explicitly; preserve inter-statement comments. A
 // leading semicolon belonged to the previous original statement.
 const code=model.items.map(n=>String(n.before||'').replace(/^(\s*);/,'$1')+'\n'+statementCode(n)).join('\n')+String(model.after||'').replace(/^(\s*);/,'$1');
 // A no-op handles empty regions followed by an existing Lua 5.1 semicolon.
 const out=model.items.length?code:'do end\n'+code;parseBlock(out);return out;
}
// Used by a statement's expression socket editor. It has no original offsets;
 // the surrounding block owns and validates the resulting source patch.
export function openExpressionDraft(source,{scalarContext=false}={}){
 const {root,text}=parseExpression(source);
 if(!scalarContext&&!singleResult.has(root.type)&&!/^\s*\(/.test(text.slice(7,root.range[0])))throw Error('This expression can return multiple values. Keep the expression list or explicitly group the scalar result.');
 const model=expressionTree(source);
 return {...model,fragment:source,baseline:JSON.stringify(model),foldedEdits:0};
}
export function openBlockDraft(source){const model=blockTree(source);return {...model,fragment:source,baseline:JSON.stringify(model),foldedEdits:0};}
export function openSourceStructure(project,target){
 const {actual,fragment,version,inside}=currentRegion(project,target);
 const model=actual.kind==='expression'?expressionTree(fragment):blockTree(fragment);
 return {...model,target:actual,fragment,version,foldedEdits:inside.length,baseline:JSON.stringify(model)};
}
function snapshot(model){
 const {target,fragment,baseline,version,foldedEdits,...draft}=model;return JSON.stringify(draft);
}
export function previewSourceStructure(model){
 return snapshot(model)===model.baseline?model.fragment:model.kind==='expression'?'('+compileExpressionGraph(model)+')':compileStatementGraph(model);
}
export function saveSourceStructure(project,model){
 const {actual,fragment,inside,version}=currentRegion(project,model.target);
 if(fragment!==model.fragment||version!==model.version)throw Error('Source region changed; reopen the structural editor');
 const original=project.imported.original,replacement=previewSourceStructure(model);
 if(snapshot(model)===model.baseline)return applySourcePatches(original,project.imported.semanticPatches||[]);
 const patches=(project.imported.semanticPatches||[]).filter(p=>!inside.includes(p));
 if(replacement!==original.slice(actual.start,actual.end))patches.push({start:actual.start,end:actual.end,replacement,kind:'structure',value:actual.kind});
 // Validate the entire program before mutation, including original scopes,
 // break/return placement and the other source token patches.
 const generated=applySourcePatches(original,patches);project.imported.semanticPatches=patches;return generated;
}
export function resetSourceStructure(project,target){
 const {actual,exact}=currentRegion(project,target);if(!exact)return false;
 const patches=(project.imported.semanticPatches||[]).filter(p=>p!==exact);
 applySourcePatches(project.imported.original,patches);project.imported.semanticPatches=patches;return true;
}
