import {parse} from '../../vendor/luaparse/index.js';
import {astChildren,luaName,luaLiteral} from './semantic-ir.js';

const options={luaVersion:'5.1',ranges:true,locations:true,encodingMode:'none'};
const arithmetic=['+','-','*','/','%','^','..'];
const comparison=['==','~=','<','>','<=','>='];
const boolean=['and','or'];
const categories={Identifier:'Get Variable',NumericLiteral:'Constant',StringLiteral:'Text',BooleanLiteral:'Boolean',NilLiteral:'Nil',LocalStatement:'Local Variable',AssignmentStatement:'Set Variable',ReturnStatement:'Return',IfStatement:'If / Else',ForNumericStatement:'For Loop',ForGenericStatement:'For Each',WhileStatement:'While Loop',RepeatStatement:'Repeat Until',TableConstructorExpression:'Create Table',IndexExpression:'Get Table Value',MemberExpression:'Get Property',FunctionDeclaration:'Function',BreakStatement:'Break'};
export function sourceFunctions(source){
 const functions=[];const walk=n=>{if(n.type==='FunctionDeclaration')functions.push({id:'fn_'+n.range[0],name:luaName(n.identifier)||'callback@'+n.loc.start.line,start:n.range[0],end:n.range[1],line:n.loc.start.line,parameters:n.parameters.map(p=>p.name||'...')});astChildren(n).forEach(walk);};walk(parse(source,options));return functions;
}

// Every executable field points into the pristine Lua AST. Export changes only
// these tokens; Lua itself retains closures, lvalues, short-circuiting and the
// multiple-return adjustment rules. The graph is not a JS evaluator.
export function sourceFunctionGraph(source,id){
 let fn;const find=n=>{if(n.type==='FunctionDeclaration'&&'fn_'+n.range[0]===id)fn=n;else astChildren(n).forEach(find);};find(parse(source,options));if(!fn)throw Error('Function no longer exists: '+id);
 const nodes=[],edges=[];let instructions=0,retained=0;
 const field=(n,kind,value,choices)=>({id:n.range.join(':'),start:n.range[0],end:n.range[1],kind,value,choices});
 function walk(n,parent=null,branch='body',level=0){
  if(n!==fn&&n.type==='FunctionDeclaration'){const node={id:'s_'+n.range[0],kind:'Function',category:'function',label:luaName(n.identifier)||'Closure',code:source.slice(...n.range),line:n.loc.start.line,fields:[],depth:level,branch,subgraph:'fn_'+n.range[0]};nodes.push(node);if(parent)edges.push({from:parent,to:node.id,kind:'execution',label:branch});return node.id;}
  let kind=categories[n.type],category='data',fields=[];
  if(n.type==='BinaryExpression'||n.type==='LogicalExpression'){
   kind=arithmetic.includes(n.operator)?'Math':comparison.includes(n.operator)?'Compare':'Boolean';category=kind.toLowerCase();
   const start=n.left.range[1],end=n.right.range[0],between=source.slice(start,end),at=between.indexOf(n.operator);
   if(at>=0&&!between.includes('--'))fields.push(field({range:[start+at,start+at+n.operator.length]},'operator',n.operator,arithmetic.includes(n.operator)?arithmetic:comparison.includes(n.operator)?comparison:boolean));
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
  if(n.type==='ReturnStatement')category='function';
  if(n!==fn)instructions++;
  const node={id:'s_'+n.range[0]+'_'+n.type,kind,category,label:luaName(n.base)||luaName(n)||n.operator||kind,code:source.slice(...n.range),line:n.loc.start.line,fields,depth:level,branch};nodes.push(node);
  if(parent)edges.push({from:parent,to:node.id,kind:['control','variable','function','drawing','custom'].includes(category)?'execution':'data',label:branch});
  if(n.type==='IfStatement'){for(const clause of n.clauses)walk(clause,node.id,clause.type==='ElseClause'?'False':'True',level+1);}
  else {let prev=node.id;for(const c of astChildren(n)){if(c===n.identifier||n.parameters?.includes(c))continue;const result=walk(c,['body'].some(k=>n[k]?.includes(c))?prev:node.id,n.body?.includes(c)?'Next':'Value',level+1);if(n.body?.includes(c))prev=result||prev;}}
  return node.id;
 }
 walk(fn);return {id,name:luaName(fn.identifier)||'Closure',parameters:fn.parameters.map(p=>p.name||'...'),line:fn.loc.start.line,nodes,edges,instructions,retained,status:nodes.some(n=>n.fields.length)?retained?'Partially editable':'Source linked':'Structural only'};
}

export function setSourceField(project,field,value){
 const original=project.imported.original;let replacement;
 if(field.kind==='number'){if(String(value).trim()===''||!Number.isFinite(Number(value)))throw Error('Enter a finite Lua number');replacement=String(Number(value));}
 else if(field.kind==='string')replacement='"'+String(value).replace(/["\\\x00-\x1f]/g,c=>c==='"'?'\\"':c==='\\'?'\\\\':'\\'+c.charCodeAt(0).toString().padStart(3,'0'))+'"';
 else if(field.kind==='operator'){if(!field.choices.includes(value))throw Error('Invalid Lua operator');replacement=value;}
 else if(field.kind==='boolean'){if(!['true','false'].includes(String(value)))throw Error('Invalid boolean');replacement=String(value);}
 else {if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(value))throw Error('Invalid Lua identifier');replacement=value;}
 const patches=(project.imported.semanticPatches||[]).filter(p=>p.start!==field.start||p.end!==field.end);
 if(original.slice(field.start,field.end)!==replacement)patches.push({start:field.start,end:field.end,replacement,kind:field.kind,value});
 applySourcePatches(original,patches);project.imported.semanticPatches=patches;
}
export function applySourcePatches(original,patches){
 const unique=new Map();for(const p of patches){if(!Number.isInteger(p.start)||!Number.isInteger(p.end)||p.start<0||p.end>original.length||p.start>=p.end)throw Error('Invalid source binding');const k=p.start+':'+p.end;if(unique.has(k)&&unique.get(k).replacement!==p.replacement)throw Error('Conflicting shared source edits');unique.set(k,p);}
 const list=[...unique.values()].sort((a,b)=>b.start-a.start);for(let i=1;i<list.length;i++)if(list[i].end>list[i-1].start)throw Error('Overlapping source edits; reset the enclosing expression before editing its child');let source=original;for(const p of list)source=source.slice(0,p.start)+p.replacement+source.slice(p.end);parse(source,options);return source;
}
export function reconstructionCoverage(project){
 const components=project.pages.flatMap(p=>p.components),functions=sourceFunctions(project.imported.original),fields=components.flatMap(c=>[...Object.values(c.sourceBinding?.properties||{}).filter(b=>b.literal||b.offset),...Object.values(c.sourceBinding?.styles||{}).flat()]);
 const graphEntries=Object.entries(project.graphs||{}).filter(([,g])=>!g.imported),graphs=graphEntries.map(([,g])=>g),eventKeys=new Set(graphEntries.map(([key])=>key));
 const addEvents=(owner,prefix)=>{for(const [event,actions]of Object.entries(owner.events||{}))if(actions.length)eventKeys.add(prefix+event);};addEvents(project,'app:');for(const p of project.pages){addEvents(p,p.id+':');for(const c of p.components.filter(c=>c.hybridNative))addEvents(c,p.id+':'+c.id+':');}
 const transitions=project.imported.capture?.transitions||[];let statements=0,editableTokens=0;
 const walk=n=>{if(/Statement$/.test(n.type))statements++;if(['NumericLiteral','StringLiteral','BooleanLiteral','BinaryExpression','LogicalExpression'].includes(n.type))editableTokens++;astChildren(n).forEach(walk);};walk(parse(project.imported.original,options));
 return {confirmedScreens:project.pages.filter(p=>p.captureFrame).length,nativePages:project.pages.filter(p=>!p.captureFrame&&!p.sourceState).length,detectedComponents:components.filter(c=>c.captureBinding||c.sourceBinding).length,editableComponents:components.filter(c=>c.hybridNative||c.sourceBinding&&!c.locked).length,editableProperties:fields.length,functions:functions.length,sourceLinkedFunctions:functions.filter(f=>(project.imported.semanticPatches||[]).some(p=>p.start>=f.start&&p.end<=f.end)).length,nativeConvertedFunctions:0,originalStatements:statements,editableSourceTokens:editableTokens,semanticEdits:(project.imported.semanticPatches||[]).length,nativeComponents:components.filter(c=>c.hybridNative).length,editableEvents:eventKeys.size,observedTransitions:transitions.length,editableNativeTransitions:graphs.reduce((sum,g)=>sum+g.nodes.filter(n=>n.type==='navigate').length,0),preservedSourceCharacters:project.imported.original.length};
}
