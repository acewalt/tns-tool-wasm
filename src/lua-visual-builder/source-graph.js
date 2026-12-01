import {parse} from '../../vendor/luaparse/index.js';
import {astChildren,luaName,luaLiteral} from './semantic-ir.js';

const options={luaVersion:'5.1',ranges:true,locations:true,scope:true,encodingMode:'none'};
const arithmetic=['+','-','*','/','%','^','..'];
const comparison=['==','~=','<','>','<=','>='];
const boolean=['and','or'];
const precedence={or:1,and:2,'==':3,'~=':3,'<':3,'>':3,'<=':3,'>=':3,'..':4,'+':5,'-':5,'*':6,'/':6,'%':6,'^':8};
const categories={Identifier:'Get Variable',NumericLiteral:'Constant',StringLiteral:'Text',BooleanLiteral:'Boolean',NilLiteral:'Nil',LocalStatement:'Local Variable',AssignmentStatement:'Set Variable',ReturnStatement:'Return',IfStatement:'If / Else',ForNumericStatement:'For Loop',ForGenericStatement:'For Each',WhileStatement:'While Loop',RepeatStatement:'Repeat Until',TableConstructorExpression:'Create Table',IndexExpression:'Get Table Value',MemberExpression:'Get Property',FunctionDeclaration:'Function',BreakStatement:'Break',Chunk:'Program initialization',DoStatement:'Do Block',TableKey:'Table Entry',TableKeyString:'Named Table Entry',TableValue:'Table Value',VarargLiteral:'Varargs'};
// Index the entire original source once. Only one program and a small number
// of requested graphs are cached; no fixed limit on discovered function count.
const CHUNK_ID='chunk';
let lastIndex;
function sourceIndex(source){
 if(lastIndex?.source===source)return lastIndex;
 const ast=parse(source,options),functions=[],nodes=new Map([[CHUNK_ID,ast]]);
 const stack=[{node:ast,owner:CHUNK_ID}];
 while(stack.length){
  const {node:n,owner}=stack.pop();let nextOwner=owner;
  if(n.type==='FunctionDeclaration'){
   const id='fn_'+n.range[0];nextOwner=id;nodes.set(id,n);
   functions.push({id,name:luaName(n.identifier)||'callback@'+n.loc.start.line,start:n.range[0],end:n.range[1],line:n.loc.start.line,endLine:n.loc.end.line,parameters:n.parameters.map(p=>p.name||'...'),owner});
  }
  const children=astChildren(n);for(let i=children.length-1;i>=0;i--)stack.push({node:children[i],owner:nextOwner});
 }
 const chunk={id:CHUNK_ID,name:'Program initialization',start:0,end:source.length,line:1,endLine:source.split(/\r?\n/).length,parameters:[],owner:null};
 lastIndex={source,ast,functions,nodes,chunk,graphs:new Map()};return lastIndex;
}
const copyUnit=u=>({...u,parameters:[...u.parameters]});
export function sourceFunctions(source){return sourceIndex(source).functions.map(copyUnit);}
export function sourceProgramUnits(source){const index=sourceIndex(source);return [copyUnit(index.chunk),...index.functions.map(copyUnit)];}

// Every executable field points into the pristine Lua AST. Export changes only
// these tokens; Lua itself retains closures, lvalues, short-circuiting and the
// multiple-return adjustment rules. The graph is not a JS evaluator.
export function sourceFunctionGraph(source,id){
 const index=sourceIndex(source),fn=index.nodes.get(id);if(!fn)throw Error('Source unit no longer exists: '+id);
 if(index.graphs.has(id))return index.graphs.get(id);
 const nodes=[],edges=[];let instructions=0,retained=0;
 const field=(n,kind,value,choices)=>({id:n.range.join(':'),start:n.range[0],end:n.range[1],kind,value,choices});
 const nodeId=n=>'s_'+(n===index.ast?'chunk':n.range[0]+'_'+n.range[1]+'_'+n.type);
 const withSource=(node,n)=>({...node,start:n===index.ast?0:n.range[0],end:n===index.ast?source.length:n.range[1],get code(){return source.slice(this.start,this.end);}});
 function walk(n,parent=null,branch='body',level=0){
  if(n!==fn&&n.type==='FunctionDeclaration'){const node=withSource({id:nodeId(n),kind:'Function',category:'function',label:luaName(n.identifier)||'Closure',line:n.loc.start.line,fields:[],depth:level,branch,subgraph:'fn_'+n.range[0]},n);nodes.push(node);if(parent)edges.push({from:parent,to:node.id,kind:'execution',label:branch});return node.id;}
  let kind=categories[n.type],category='data',fields=[];
  if(n.type==='BinaryExpression'||n.type==='LogicalExpression'){
   kind=arithmetic.includes(n.operator)?'Math':comparison.includes(n.operator)?'Compare':'Boolean';category=kind.toLowerCase();
   const start=n.left.range[1],end=n.right.range[0],between=source.slice(start,end),at=between.indexOf(n.operator);
   if(at>=0&&!between.includes('--'))fields.push({...field({range:[start+at,start+at+n.operator.length]},'operator',n.operator,arithmetic.includes(n.operator)?arithmetic:comparison.includes(n.operator)?comparison:boolean),grouping:[n.range,n.left.range,n.right.range].map(r=>[...r])});
  }else if(n.type==='UnaryExpression'){kind=n.operator==='not'?'Boolean':'Math';category='math';}
  else if(n.type==='CallStatement')return walk(n.expression,parent,branch,level);
  else if(['CallExpression','StringCallExpression','TableCallExpression'].includes(n.type)){
   const name=luaName(n.base);kind=/^gc:drawString$/.test(name)?'Draw Text':/^gc:(draw|fill)/.test(name)?'Draw Shape':/^math\.(eval|evalStr)$/.test(name)?'CAS Expression':n.base?.indexer===':'?'Call Method':'Call Function';category=/^Draw/.test(kind)?'drawing':'function';
  }
  if(!kind&&/Clause$/.test(n.type)){let previous=parent;if(n.condition)walk(n.condition,parent,n.type==='ElseifClause'?'Else If':'True',level);for(const child of n.body||[])previous=walk(child,previous,n.type==='ElseClause'?'False':branch,level)||previous;return previous;}
  if(!kind){kind='Source Lua';category='custom';retained++;}
  if(n.type==='NumericLiteral')fields.push(field(n,'number',n.value));
  if(n.type==='StringLiteral')fields.push(field(n,'string',luaLiteral(n)));
  if(n.type==='BooleanLiteral')fields.push(field(n,'boolean',n.value,['true','false']));
  if(n.type==='Identifier'&&!n.isLocal)fields.push(field(n,'identifier',n.name));
  if(['IfStatement','WhileStatement','RepeatStatement','ForNumericStatement','ForGenericStatement'].includes(n.type))category='control';
  if(['LocalStatement','AssignmentStatement'].includes(n.type)){category='variable';if(n.variables.some(v=>v.type==='IndexExpression'))kind='Set Table Value';else if(n.variables.some(v=>v.type==='MemberExpression'))kind='Set Property';}
  if(n.type==='ReturnStatement'||n.type==='FunctionDeclaration'||n.type==='Chunk')category='function';
  if(n.type==='DoStatement'||n.type==='BreakStatement')category='control';
  if(n!==fn)instructions++;
  const node=withSource({id:nodeId(n),kind,category,label:luaName(n.base)||luaName(n)||n.operator||kind,line:n.loc?.start.line||1,fields,depth:level,branch},n);nodes.push(node);
  if(parent)edges.push({from:parent,to:node.id,kind:['control','variable','function','drawing','custom'].includes(category)?'execution':'data',label:branch});
  if(n.type==='IfStatement'){for(const clause of n.clauses)walk(clause,node.id,clause.type==='ElseClause'?'False':'True',level+1);}
  else {let prev=node.id;for(const c of astChildren(n)){if(c===n.identifier||n.parameters?.includes(c))continue;const result=walk(c,['body'].some(k=>n[k]?.includes(c))?prev:node.id,n.body?.includes(c)?'Next':'Value',level+1);if(n.body?.includes(c))prev=result||prev;}}
  return node.id;
 }
 walk(fn);const graph={id,name:id===CHUNK_ID?index.chunk.name:luaName(fn.identifier)||'Closure',parameters:(fn.parameters||[]).map(p=>p.name||'...'),line:fn.loc?.start.line||1,nodes,edges,instructions,retained,status:nodes.some(n=>n.fields.length)?retained?'Partially editable':'Source linked':'Structural only'};
 index.graphs.set(id,graph);if(index.graphs.size>4)index.graphs.delete(index.graphs.keys().next().value);return graph;
}

export function setSourceField(project,field,value){
 const original=project.imported.original;let replacement;
 if(field.kind==='number'){if(String(value).trim()===''||!Number.isFinite(Number(value)))throw Error('Enter a finite Lua number');replacement=Number(value)<0?'('+String(Number(value))+')':String(Number(value));}
 else if(field.kind==='string')replacement='"'+String(value).replace(/["\\\x00-\x1f]/g,c=>c==='"'?'\\"':c==='\\'?'\\\\':'\\'+c.charCodeAt(0).toString().padStart(3,'0'))+'"';
 else if(field.kind==='operator'){if(!field.choices.includes(value))throw Error('Invalid Lua operator');replacement=value;}
 else if(field.kind==='boolean'){if(!['true','false'].includes(String(value)))throw Error('Invalid boolean');replacement=String(value);}
 else {if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value))throw Error('Invalid Lua identifier');replacement=value;}
 const patches=(project.imported.semanticPatches||[]).filter(p=>p.start!==field.start||p.end!==field.end);
 if(original.slice(field.start,field.end)!==replacement){
  const patch={start:field.start,end:field.end,replacement,kind:field.kind,value};
  // Keep the selected AST operation and its operands intact if an edit changes
  // Lua precedence/associativity. Grouping insertions compose with child edits.
  if(field.kind==='operator'&&precedence[field.value]!==precedence[value]){
   if(!Array.isArray(field.grouping))throw Error('Reopen the source graph before changing operator precedence');
   patch.wrap=field.grouping.map(r=>[...r]);
  }
  patches.push(patch);
 }
 applySourcePatches(original,patches);project.imported.semanticPatches=patches;
}
export function applySourcePatches(original,patches){
 const unique=new Map(),wraps=new Map();
 for(const p of patches){
  if(!Number.isInteger(p.start)||!Number.isInteger(p.end)||p.start<0||p.end>original.length||(p.start>p.end||p.start===p.end&&p.kind!=='structure-insert')||typeof p.replacement!=='string')throw Error('Invalid source binding');
  const key=p.start+':'+p.end;if(unique.has(key)&&unique.get(key).replacement!==p.replacement)throw Error('Conflicting shared source edits');unique.set(key,p);
  if(p.wrap!==undefined){
   if(p.kind!=='operator'||!Array.isArray(p.wrap)||p.wrap.length!==3)throw Error('Invalid operator grouping');
   for(const range of p.wrap){
    if(!Array.isArray(range)||range.length!==2||!range.every(Number.isInteger)||range[0]<0||range[1]>original.length||range[0]>=range[1])throw Error('Invalid operator grouping range');
    wraps.set(range.join(':'),range);
   }
  }
 }
 const list=[...unique.values()].sort((a,b)=>a.start-b.start||a.end-b.end);
 for(let i=1;i<list.length;i++)if(list[i].start<list[i-1].end)throw Error('Overlapping source edits; reset the enclosing expression before editing its child');
 const events=new Map();
 const at=pos=>{if(!events.has(pos))events.set(pos,{open:0,close:0,insert:'',patch:null});return events.get(pos);};
 for(const [start,end]of wraps.values()){at(start).open++;at(end).close++;}
 for(const p of list)if(p.start===p.end)at(p.start).insert=p.replacement;else at(p.start).patch=p;
 let cursor=0;const parts=[];
 for(const [pos,event]of [...events].sort((a,b)=>a[0]-b[0])){
  if(pos<cursor)throw Error('Operator grouping overlaps a source edit; reset the enclosing expression before editing its child');
  parts.push(original.slice(cursor,pos),')'.repeat(event.close),'('.repeat(event.open),event.insert);cursor=pos;
  if(event.patch){parts.push(event.patch.replacement);cursor=event.patch.end;}
 }
 parts.push(original.slice(cursor));const source=parts.join('');parse(source,options);return source;
}
export function reconstructionCoverage(project){
 const components=project.pages.flatMap(p=>p.components),functions=sourceFunctions(project.imported.original),fields=components.flatMap(c=>[...Object.values(c.sourceBinding?.properties||{}).filter(b=>b.literal||b.offset),...Object.values(c.sourceBinding?.styles||{}).flat()]);
 const graphEntries=Object.entries(project.graphs||{}).filter(([,g])=>!g.imported),graphs=graphEntries.map(([,g])=>g),eventKeys=new Set(graphEntries.map(([key])=>key));
 const addEvents=(owner,prefix)=>{for(const [event,actions]of Object.entries(owner.events||{}))if(actions.length)eventKeys.add(prefix+event);};addEvents(project,'app:');for(const p of project.pages){addEvents(p,p.id+':');for(const c of p.components.filter(c=>c.hybridNative))addEvents(c,p.id+':'+c.id+':');}
 const transitions=project.imported.capture?.transitions||[];let statements=0,editableTokens=0;
 const walk=n=>{if(/Statement$/.test(n.type))statements++;if(['NumericLiteral','StringLiteral','BooleanLiteral','BinaryExpression','LogicalExpression'].includes(n.type))editableTokens++;astChildren(n).forEach(walk);};walk(sourceIndex(project.imported.original).ast);
 return {confirmedScreens:project.pages.filter(p=>p.captureFrame).length,nativePages:project.pages.filter(p=>!p.captureFrame&&!p.sourceState).length,detectedComponents:components.filter(c=>c.captureBinding||c.sourceBinding).length,editableComponents:components.filter(c=>c.hybridNative||c.sourceBinding&&!c.locked).length,editableProperties:fields.length,functions:functions.length,sourceUnits:functions.length+1,sourceLinkedFunctions:functions.filter(f=>(project.imported.semanticPatches||[]).some(p=>p.start>=f.start&&p.end<=f.end)).length,nativeConvertedFunctions:0,originalStatements:statements,editableSourceTokens:editableTokens,semanticEdits:(project.imported.semanticPatches||[]).length,nativeComponents:components.filter(c=>c.hybridNative).length,editableEvents:eventKeys.size,observedTransitions:transitions.length,editableNativeTransitions:graphs.reduce((sum,g)=>sum+g.nodes.filter(n=>n.type==='navigate').length,0),preservedSourceCharacters:project.imported.original.length};
}
