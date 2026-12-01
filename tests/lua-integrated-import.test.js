import test from 'node:test';
import assert from 'node:assert/strict';
import {parse} from '../vendor/luaparse/index.js';
import {instrumentCaptureSource,createCaptureRecorder,reconstructScreen} from '../src/lua-visual-builder/capture.js';
import {bindCapturedComponents} from '../src/lua-visual-builder/captured-bindings.js';
import {discoveryHints,observedPageKey,discoverAutomatically,pointerCandidates,hasVisibleFrame} from '../src/lua-visual-builder/automatic-discovery.js';
import {openUniversalLua,findSyntaxNodeForOriginalRange,saveUniversalLua} from '../src/lua-visual-builder/lua-universal.js';

const frame=ops=>({size:{width:320,height:212},operations:ops.map((o,order)=>({style:{font:10,color:'#000000',bold:false},order,...o}))});
const text=(s,y=0)=>({method:'drawString',args:[s,0,y,'top']});

test('static hints find helper drawing sites and assigned callbacks',()=>{
 const hints=discoveryHints('function on.arrowKey(k) end\non.enterKey=function() end\nfunction helper(gc) if page==1 then gc:drawString("x",0,0) end end');
 assert.ok(hints.handlers.includes('arrowKey'));assert.ok(hints.handlers.includes('enterKey'));assert.equal(hints.conditionCount,1);assert.equal(hints.drawingCount,1);
});
test('menu highlight and field value changes do not become pages',()=>{
 const a=frame([text('Menu'),{method:'fillRect',args:[0,10,100,20]},{method:'D2Editor',args:['one',0,40,50,20]}]);
 const b=frame([text('Menu'),{method:'fillRect',args:[0,30,100,20]},{method:'D2Editor',args:['two',0,40,50,20]}]);
 assert.equal(observedPageKey(a),observedPageKey(b));assert.ok(observedPageKey(a)!==observedPageKey(frame([text('Result')])));
});
test('fresh replay discovers independent menu destinations',async()=>{
 let closed=0;const runtime=()=>{let focus=0,screen='Menu';return {captureScreen:()=>screen==='Menu'?frame([text('Normal'),text('Uniform',20),{method:'fillRect',args:[0,focus*20,100,20]}]):frame([text(screen)]),sendEvent:t=>{if(t==='arrowDown'&&screen==='Menu')focus=(focus+1)%2;if(t==='enterKey'&&screen==='Menu')screen=focus?'Uniform result':'Normal result';if(t==='escapeKey')screen='Menu';},close:()=>closed++};};
 const result=await discoverAutomatically({source:'function on.arrowKey(k) end\nfunction on.enterKey() end',initial:runtime(),openPreview:async()=>runtime(),wait:async()=>{},maxAttempts:10});
 assert.deepEqual(result.screens.map(s=>s.name),['Normal','Normal result','Uniform result']);assert.ok(result.transitions.every(t=>t.confirmed&&!t.editable));assert.equal(closed,result.discovery.attempts);assert.equal(result.discovery.complete,false);
});
test('different initial states do not invent transitions',async()=>{
 const result=await discoverAutomatically({source:'',initial:{captureScreen:()=>frame([text('Home')])},openPreview:async()=>({captureScreen:()=>frame([text('Other')]),close(){}}),wait:async()=>{},maxAttempts:2});
 assert.equal(result.screens.length,1);assert.equal(result.transitions.length,0);assert.equal(result.discovery.failed,2);
});
test('draw and native editor dynamic properties link to exact Lua syntax nodes',()=>{
 const source='function paint(gc,e,x) e:move(x,2); e:resize(100,20); e:setText(tostring(x)); gc:setColorRGB(x,0,0); gc:drawString(tostring(x),x+1,20,"top") end';
 const prepared=instrumentCaptureSource(source),sites=Object.values(prepared.sites),site=method=>sites.find(s=>s.method===method);
 parse(prepared.code,{luaVersion:'5.1'});
 const recorder=createCaptureRecorder({sites:prepared.sites});recorder.begin();
 for(const method of ['setColorRGB','drawString']){const restore=recorder.site(site(method).id);assert.equal(recorder.currentSite().method,method);recorder.operation(method,method==='setColorRGB'?[12,0,0]:['12',13,20,'top']);restore();}
 recorder.end([{text:'12',x:12,y:2,w:100,h:20,captureSources:{move:site('move'),resize:site('resize'),text:site('setText')}}]);
 const capture=recorder.snapshot(),page={captureFrame:capture,components:reconstructScreen(capture)};bindCapturedComponents(source,[page]);
 const label=page.components.find(c=>c.type==='Label'),input=page.components.find(c=>c.type==='Input');
 assert.ok(label.captureBinding.arguments.some(a=>a.label==='text'&&a.expression==='tostring(x)'&&!a.literal));assert.ok(label.captureBinding.styleArguments.some(a=>a.label==='RGB R'&&a.expression==='x'));
 assert.ok(input.captureBinding.arguments.some(a=>a.label==='x'&&a.expression==='x'));assert.ok(input.captureBinding.arguments.some(a=>a.label==='value'&&a.expression==='tostring(x)'));
 const project={imported:{original:source,semanticPatches:[]}},model=openUniversalLua(project),range=label.captureBinding.arguments.find(a=>a.label==='x'),id=findSyntaxNodeForOriginalRange(model,range);
 assert.ok(id);assert.equal(model.nodes[id].type,'BinaryExpression');model.nodes[id].fields.operator='-';const generated=saveUniversalLua(project,model);assert.ok(generated.includes(' - '));
 assert.ok(findSyntaxNodeForOriginalRange(openUniversalLua(project),range));
});
test('nested or commented method syntax is not corrupted by capture instrumentation',()=>{
 for(const source of ['function f(a) a:move(1,2):resize(3,4) end','function f(gc) gc:drawString --[[ comment ( ]] ("text",0,0) end','function f(gc,e) gc:drawString(tostring(e:move(1,2)),0,0) end']){
  parse(source,{luaVersion:'5.1'});parse(instrumentCaptureSource(source).code,{luaVersion:'5.1'});
 }
});


test('pointer-only applications discover distinct coordinate routes without templates',async()=>{
 const runtime=()=>{let screen='Menu',pressed=null;return {
  captureScreen:()=>screen==='Menu'?frame([text('Option A',20),text('Option B',80)]):frame([text(screen,20)]),
  sendEvent:(type,args)=>{if(type==='mouseDown')pressed=args;if(type==='mouseUp'&&pressed&&pressed[1]===args[1]&&screen==='Menu')screen=args[1]<60?'Destination A':'Destination B';},
  close(){}
 };};
 const result=await discoverAutomatically({source:'function on.mouseDown(x,y) end\nfunction on.mouseUp(x,y) end',initial:runtime(),openPreview:async()=>runtime(),wait:async()=>{},maxAttempts:16});
 assert.deepEqual(result.screens.map(s=>s.name),['Option A','Destination A','Destination B']);
 const routes=result.transitions.filter(t=>t.event.type==='mouseUp');
 assert.equal(new Set(routes.map(t=>JSON.stringify(t.event.args))).size,2);
 assert.ok(routes.every(t=>t.path.at(-2).type==='mouseDown'&&t.confirmed&&!t.editable));
});
test('pointer probes use visible geometry and accept raw drawing frames',()=>{
 const f=frame([text('Offscreen',-500),text('Inside',20),{method:'drawRect',args:[80,70,20,30]}]);
 assert.equal(pointerCandidates(f).length,2);
 assert.ok(pointerCandidates(f).every(([x,y])=>x>=0&&x<320&&y>=0&&y<212));
 assert.equal(hasVisibleFrame(f),true);assert.equal(hasVisibleFrame(frame([{method:'setColorRGB',args:[0,0,0]}])),false);assert.equal(hasVisibleFrame(null),false);
});
