import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceFunctions,sourceProgramUnits,sourceFunctionGraph,setSourceField,applySourcePatches} from '../src/lua-visual-builder/source-graph.js';
import {analyzeLuaImport,projectFromImport} from '../src/lua-visual-builder/importer.js';
import {generateLua} from '../src/lua-visual-builder/generator.js';
import {component,page,decodeProject} from '../src/lua-visual-builder/model.js';
import {setEventActions} from '../src/lua-visual-builder/semantics.js';
import {createLuaPreview} from '../src/lua/preview.js';
import {sessionFromProject,mergeCapturedProject,exploreScreens,parseExplorationSteps} from '../src/lua-visual-builder/capture-merge.js';
import {instrumentCaptureSource,projectFromCapture} from '../src/lua-visual-builder/capture.js';
import {synchronizeStyle} from '../src/lua-visual-builder/style-bindings.js';

test('source graph edits a math token while preserving closures, multireturn, nil, tables and short circuit evaluation',async()=>{
 const source=`local closed=5
function compute(a,b) return a*b+closed end
function untouched() local t={1,nil,3};local n=0;local function bump() n=n+1 return n,nil,3 end;local x=false and bump(); local y=0 or bump();return n,y,t[3],bump() end`;
 const p=projectFromImport(analyzeLuaImport(source)),fn=sourceFunctions(source).find(f=>f.name==='compute'),g=sourceFunctionGraph(source,fn.id),field=g.nodes.find(n=>n.kind==='Math'&&n.label==='*').fields[0];
 setSourceField(p,field,'/');const changed=generateLua(p,{metadata:false});assert.equal(changed,source.replace('a*b','a/b'));
 const runtime=await createLuaPreview(changed);try{assert.equal(runtime.call('compute',[12,3]).value,9);assert.deepEqual(Array.from(runtime.call('untouched').value),[0,0,3,1,null,3]);}finally{runtime.close();}
 assert.deepEqual(decodeProject(generateLua(p)).imported.semanticPatches,p.imported.semanticPatches);
});

test('hybrid native button paints above original, owns its click, navigates to a native page and returns without double callbacks',async()=>{
 const source='count=0\nfunction on.paint(gc) gc:drawString("Original",1,12,"top") end\nfunction on.enterKey() count=count+1 end\nfunction on.mouseDown() count=count+10 end\nfunction countValue() return count end\ncountValue()';
 const p=projectFromImport(analyzeLuaImport(source)),first=p.pages[0];first.components=[];
 const b={...component('Button',20,40),id:'extra',text:'Added',hybridNative:true},next=page('Native page');next.hybridNative=true;first.components.push(b);next.components.push({...component('Label',1,1),text:'Native result',hybridNative:true});p.pages.push(next);
 setEventActions(p,first.id+':extra:click',[{type:'navigate',page:next.id}]);
 const s=await createLuaPreview(generateLua(p));try{
  assert.equal(s.snapshot().runtimeOk,true,JSON.stringify(s.snapshot().errors));assert.ok(s.snapshot().texts.includes('Original'));assert.ok(s.snapshot().texts.includes('Added'));
  s.event('enterKey');assert.equal(s.call('countValue').value,1);
  s.event('mouseDown',[30,50]);s.event('mouseUp',[30,50]);assert.equal(s.call('countValue').value,1);assert.ok(s.snapshot().texts.includes('Native result'));
  s.event('escapeKey');assert.ok(s.snapshot().texts.includes('Original'));s.event('mouseDown',[300,180]);assert.equal(s.call('countValue').value,11);
 }finally{s.close();}
});

test('bounded explicit discovery records actual screens and exact event paths; merge retains source edits and native additions',async()=>{
 let state=0;const frames=[0,1].map(n=>({size:{width:320,height:212},operations:[{order:0,method:'drawString',args:[n?'Actual menu':'Welcome',0,0,'top'],style:{font:10,color:'#000000'}}]}));
 const observed=await exploreScreens({captureScreen:()=>structuredClone(frames[state])},{steps:[{type:'enterKey'}],sendEvent:()=>{state=1;},wait:async()=>{}});
 assert.equal(observed.screens.length,2);assert.deepEqual(observed.transitions[0].path,[{type:'enterKey'}]);
 const p=projectFromImport(analyzeLuaImport('function on.paint(gc) gc:drawString("Welcome",0,0,"top") end'));p.pages[0].captureFrame=frames[0];p.pages[0].captureGroup=observed.screens[0].id;p.pages[0].components.push({...component('Button'),hybridNative:true,id:'added'});p.imported.semanticPatches=[];
 const session={...sessionFromProject(p),screens:observed.screens,transitions:observed.transitions};const merged=mergeCapturedProject(p,session);assert.equal(merged.pages.length,2);assert.ok(merged.pages[0].components.some(c=>c.id==='added'));assert.equal(merged.pages[0].id,p.pages[0].id);assert.equal(merged.imported.capture.transitions.length,1);
});

test('captured shared RGB and font edits require consent and regenerate actual style calls',async()=>{
 const source='function on.paint(gc) gc:setColorRGB(10,20,30) gc:setFont("sansserif","r",12) gc:drawString("First",10,20,"top") gc:drawString("Second",10,40,"top") end';
 const sites=Object.values(instrumentCaptureSource(source).sites),operations=sites.map((site,i)=>({order:i,method:site.method,args:site.method==='setColorRGB'?[10,20,30]:site.method==='setFont'?['sansserif','r',12]:[i===2?'First':'Second',10,i===2?20:40,'top'],source:site,style:{font:12,color:'#0a141e',bold:false}}));
 const p=projectFromCapture(analyzeLuaImport(source),{screens:[{id:'actual',frame:{size:{width:320,height:212},operations}}]}),[a,b]=p.pages[0].components;
 a.foreground='#ff0000';assert.throws(()=>generateLua(p),/shared style/);
 a.sourceBinding.sharedAccepted=true;b.sourceBinding.sharedAccepted=true;synchronizeStyle(p,a,'foreground');a.font=15;synchronizeStyle(p,a,'font');
 const generated=generateLua(p,{metadata:false});assert.match(generated,/setColorRGB\(255,0,0\)/);assert.match(generated,/setFont\("sansserif","r",15\)/);
 const s=await createLuaPreview(generated);try{assert.equal(s.snapshot().runtimeOk,true);assert.ok(s.snapshot().texts.includes('Second'));}finally{s.close();}
});

const captureSource='function on.paint(gc) gc:drawString("Welcome",0,0,"top") end';
const captureFrame=(text,editorValue)=>({size:{width:320,height:212},operations:[{order:0,method:'drawString',args:[text,0,0,'top'],style:{font:10,color:'#000000'}},...(editorValue===undefined?[]:[{order:1,method:'D2Editor',args:[editorValue,5,30,100,24],style:{font:10,color:'#000000'}}])]});
const captured=(id,group,text)=>({id,group,name:text,frame:captureFrame(text)});
const captureSession=(screens,transitions=[])=>({format:'tns-lua-capture-session',version:1,original:captureSource,filename:'fixture.lua',screens,transitions});
const edge=(from,to,event='enterKey')=>({from,to,event:{type:event},confirmed:true,editable:false,evidence:'observed'});
const captureProject=(screens,transitions=[])=>projectFromCapture(analyzeLuaImport(captureSource),captureSession(screens,transitions));

test('capture-more preserves aliases, old transition endpoints, native pages and previous edits',()=>{
 const a=captured('a','welcome','Welcome'),alias=captured('a2','welcome','Welcome again'),b=captured('b','menu','Menu');
 const p=captureProject([a,alias,b],[edge('a2','b')]);
 const oldIds=p.pages.map(pg=>pg.id);
 p.pages[0].components[0].text='My earlier edit';p.pages[0].components.push({...component('Button'),id:'native-button',hybridNative:true});
 const native=page('Native page');native.hybridNative=true;p.pages.push(native);
 const restored=sessionFromProject(p);assert.equal(restored.screens.length,2);
 restored.screens.push(captured('c','results','Results'));restored.transitions.push(edge('b','c'));
 const merged=mergeCapturedProject(p,restored),m=merged.imported.capture;
 assert.equal(merged.pages.length,4);assert.equal(m.screenPages.a2,oldIds[0]);assert.equal(m.screenPages.a,oldIds[0]);assert.equal(m.screenPages.b,oldIds[1]);assert.ok(m.screenPages.c);
 assert.equal(merged.pages[0].components[0].text,'My earlier edit');assert.ok(merged.pages[0].components.some(c=>c.id==='native-button'));assert.equal(merged.pages[2].id,native.id);
 assert.deepEqual(m.transitions.map(t=>[t.from,t.to]),[['a2','b'],['b','c']]);assert.equal(m.screens.length,4);
 assert.deepEqual(mergeCapturedProject(merged,sessionFromProject(merged)).imported.capture.transitions,m.transitions);
 assert.equal(p.pages.length,3);assert.equal(p.imported.capture.screens.length,3);
});

test('capture group limits count pages, not individual captured variants',()=>{
 const screens=Array.from({length:55},(_,i)=>captured('s'+i,'same-group','State '+i));
 const p=captureProject(screens,[edge('s0','s54')]);
 assert.equal(p.pages.length,1);assert.equal(Object.keys(p.imported.capture.screenPages).length,55);
 assert.equal(p.imported.capture.screenPages.s54,p.pages[0].id);
 assert.equal(p.imported.capture.transitions.length,1);
 assert.throws(()=>captureProject(screens.map(s=>({...s,group:s.id}))),/Maximum 50/);
 assert.throws(()=>captureProject([screens[0],screens[0]]),/Duplicate/);
 const orphan=captureProject([screens[0]],[edge('s0','missing')]);assert.equal(orphan.imported.capture.transitions.length,0);
});

test('capture-more rejects conflicts without overwriting original edits',()=>{
 const p=captureProject([captured('a','group-a','A screen'),captured('b','group-b','B screen')]);
 const duplicate=sessionFromProject(p);duplicate.screens[0].frame=captureFrame('Different screen');
 assert.throws(()=>mergeCapturedProject(p,duplicate),/different frame/);
 const regroup=sessionFromProject(p);regroup.screens[1].group=regroup.screens[0].group;
 assert.throws(()=>mergeCapturedProject(p,regroup),/multiple existing pages/);
 assert.equal(p.pages.length,2);assert.equal(p.imported.capture.screens.length,2);
});

test('approved key sequences record returns and do not create screens for D2Editor value changes',async()=>{
 const frames=[captureFrame('Home',''),captureFrame('Home','12'),captureFrame('Menu'),captureFrame('Home','12')];let index=0;
 const plan=parseExplorationSteps('Tab, Enter, Esc');assert.deepEqual(plan.map(e=>e.type),['tabKey','enterKey','escapeKey']);
 const result=await exploreScreens({captureScreen:()=>frames[index]},{steps:plan,sendEvent:()=>{index++;},wait:async()=>{}});
 assert.equal(result.screens.length,2);assert.equal(result.transitions.length,2);
 assert.deepEqual(result.transitions.map(t=>[t.from,t.to]),[[result.screens[0].id,result.screens[1].id],[result.screens[1].id,result.screens[0].id]]);
 assert.deepEqual(result.transitions[0].path,plan.slice(0,2));
 assert.throws(()=>parseExplorationSteps('Enter, delete'),/Unsupported/);
 assert.throws(()=>parseExplorationSteps(Array(13).fill('Enter').join(',')),/1–12/);
 await assert.rejects(exploreScreens({captureScreen:()=>frames[0]},{steps:[{type:'clearKey'}],sendEvent:()=>{throw Error('must not run');}}),/Unsupported/);
});

test('missing frame breaks transition evidence instead of linking unrelated states',async()=>{
 const frames=[captureFrame('Home'),null,captureFrame('Results')];let index=0;
 const observed=await exploreScreens({captureScreen:()=>frames[index]},{steps:parseExplorationSteps('Enter, Right'),sendEvent:()=>{index++;},wait:async()=>{}});
 assert.equal(observed.screens.length,2);assert.equal(observed.transitions.length,0);
});


test('program initialization and every nested function are independently indexed and editable',()=>{
 const source='local start=2\nsettings={x=1,2,3}\nfunction outer(a,b,c) local function inner(x) return x+1 end return a+b+c+inner(start) end\nstart=start+1';
 const units=sourceProgramUnits(source);assert.equal(units.length,3);assert.equal(sourceFunctions(source).length,2);assert.equal(units[2].owner,units[1].id);
 const chunk=sourceFunctionGraph(source,'chunk'),outer=sourceFunctionGraph(source,units[1].id);
 assert.ok(chunk.nodes.some(n=>n.kind==='Local Variable'));assert.ok(chunk.nodes.some(n=>n.kind==='Create Table'));assert.ok(chunk.nodes.some(n=>n.subgraph===units[1].id));assert.ok(outer.nodes.some(n=>n.subgraph===units[2].id));
 for(const unit of units){const g=sourceFunctionGraph(source,unit.id),ids=new Set(g.nodes.map(n=>n.id));assert.equal(ids.size,g.nodes.length);assert.ok(g.edges.every(e=>ids.has(e.from)&&ids.has(e.to)));assert.ok(g.nodes.every(n=>n.code===source.slice(n.start,n.end)));}
 const p={imported:{original:source}},field=chunk.nodes.find(n=>n.kind==='Constant'&&n.fields[0]?.value===2).fields[0];setSourceField(p,field,5);
 assert.equal(applySourcePatches(source,p.imported.semanticPatches),source.replace('start=2','start=5'));
 assert.equal(sourceFunctionGraph('','chunk').nodes.length,1);
});

test('large program index does not truncate functions or collide nested expression node identities',()=>{
 const source=Array.from({length:400},(_,i)=>'function f'+i+'(x) return x+'+i+' end').join('\n')+'\nfunction big(x)\n'+Array.from({length:2500},()=> 'x=x+1').join('\n')+'\nreturn x end';
 const units=sourceProgramUnits(source);assert.equal(units.length,402);const g=sourceFunctionGraph(source,units.at(-1).id);
 assert.equal(g.nodes.length,12503);assert.equal(new Set(g.nodes.map(n=>n.id)).size,g.nodes.length);assert.equal(applySourcePatches(source,[]),source);
});

test('operator and negative constant edits preserve the visual expression grouping in the Lua runtime',async()=>{
 const source='function calc(a,b,c) return a+b*c end\nfunction power() return 2^2 end';
 const p={imported:{original:source}},funcs=sourceFunctions(source);
 const g=sourceFunctionGraph(source,funcs[0].id),op=g.nodes.find(n=>n.label==='*'&&n.fields[0]?.kind==='operator').fields[0];
 setSourceField(p,op,'+');const pg=sourceFunctionGraph(source,funcs[1].id),num=pg.nodes.find(n=>n.fields[0]?.kind==='number').fields[0];setSourceField(p,num,-3);
 const generated=applySourcePatches(source,p.imported.semanticPatches);assert.match(generated,/\(\(-?b\)\+\(c\)\)/);
 const runtime=await createLuaPreview(generated);try{assert.equal(runtime.call('calc',[1,2,3]).value,6);assert.equal(runtime.call('power').value,9);}finally{runtime.close();}
 setSourceField(p,op,'*');setSourceField(p,num,2);assert.equal(applySourcePatches(source,p.imported.semanticPatches),source);
});

test('nested precedence edits compose with changes to an operand without losing source ranges',()=>{
 const source='local x=2+3*4',p={imported:{original:source}},g=sourceFunctionGraph(source,'chunk');
 const plus=g.nodes.find(n=>n.label==='+'&&n.fields[0]?.kind==='operator').fields[0],mul=g.nodes.find(n=>n.label==='*'&&n.fields[0]?.kind==='operator').fields[0],lit=g.nodes.find(n=>n.fields[0]?.value===4).fields[0];
 setSourceField(p,plus,'^');setSourceField(p,mul,'-');setSourceField(p,lit,10);
 assert.equal(applySourcePatches(source,p.imported.semanticPatches),'local x=((2)^((3)-(10)))');
 assert.throws(()=>applySourcePatches(source,[{start:8,end:13,replacement:'1'},{start:10,end:11,replacement:'2'}]),/Overlapping/);
});


test('structural graph edits survive full Builder metadata export and execute through the Lua preview',async()=>{
 const {sourceStructureTargets,openSourceStructure,openExpressionDraft,addExpressionNode,connectExpression,addStatement,previewSourceStructure,saveSourceStructure}=await import('../src/lua-visual-builder/source-structure.js');
 const source='local hidden=5\nfunction f(x) local y=x+hidden; return y end\nfunction untouched() return 42 end';
 const p=projectFromImport(analyzeLuaImport(source)),fn=sourceFunctions(source).find(v=>v.name==='f'),target=sourceStructureTargets(source,fn.id).block,b=openSourceStructure(p,target);
 const expr=openExpressionDraft(b.items[0].expression,{scalarContext:true}),old=expr.root,k=addExpressionNode(expr,'number'),op=addExpressionNode(expr,'binary');expr.nodes.find(n=>n.id===k).value='3';expr.nodes.find(n=>n.id===op).value='*';
 connectExpression(expr,op,0,old);connectExpression(expr,op,1,k);expr.root=op;b.items[0].expression=previewSourceStructure(expr);
 const id=addStatement(b,'assign',1),added=b.items.find(n=>n.id===id);added.name='y';added.expression='y+2';
 saveSourceStructure(p,b);const generated=generateLua(p,{metadata:false}),restored=decodeProject(generateLua(p));
 assert.equal(restored.imported.original,source);assert.deepEqual(restored.imported.semanticPatches,p.imported.semanticPatches);assert.equal(generateLua(restored,{metadata:false}),generated);
 assert.ok(generated.includes('function untouched() return 42 end'));
 const runtime=await createLuaPreview(generated);try{assert.equal(runtime.call('f',[2]).value,23);assert.equal(runtime.call('untouched').value,42);}finally{runtime.close();}
});


test('universal graph edits preserve closure capture, self, generic loops and multi-return semantics in actual Lua preview',async()=>{
 const {openUniversalLua,saveUniversalLua,compileLuaSyntaxGraph}=await import('../src/lua-visual-builder/lua-universal.js');
 const source=[
  'local function multi(...) return ... end',
  'local obj={base=4}',
  'function obj:run(x,...)',
  ' local a,b=multi(...)',
  ' local total=self.base+x+a+b',
  ' for k,v in pairs({2,3}) do total=total+v end',
  ' if x>1 then return total, (multi(7,8)), multi(9,10) elseif x==1 then return total else return 0 end',
  'end',
  'function compute(x) return obj:run(x,2,3) end'
 ].join('\n');
 const p=projectFromImport(analyzeLuaImport(source)),draft=openUniversalLua(p);
 assert.equal(compileLuaSyntaxGraph(draft),source);
 const n=Object.values(draft.nodes).find(n=>n.type==='NumericLiteral'&&n.fields.literal==='4');n.fields.literal='5';
 const edited=saveUniversalLua(p,draft);assert.equal(edited,source.replace('base=4','base=5'));
 const code=generateLua(p,{metadata:false}),restored=decodeProject(generateLua(p));
 assert.equal(restored.imported.original,source);assert.equal(generateLua(restored,{metadata:false}),code);
 assert.equal(compileLuaSyntaxGraph(openUniversalLua(restored)),edited);
 const runtime=await createLuaPreview(code);try{assert.deepEqual(Array.from(runtime.call('compute',[2]).value),[17,7,9,10]);assert.equal(runtime.call('compute',[1]).value,16);}finally{runtime.close();}
});
