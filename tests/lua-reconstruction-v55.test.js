import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceFunctions,sourceFunctionGraph,setSourceField} from '../src/lua-visual-builder/source-graph.js';
import {analyzeLuaImport,projectFromImport} from '../src/lua-visual-builder/importer.js';
import {generateLua} from '../src/lua-visual-builder/generator.js';
import {component,page,decodeProject} from '../src/lua-visual-builder/model.js';
import {setEventActions} from '../src/lua-visual-builder/semantics.js';
import {createLuaPreview} from '../src/lua/preview.js';
import {sessionFromProject,mergeCapturedProject,exploreScreens} from '../src/lua-visual-builder/capture-merge.js';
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
