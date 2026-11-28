import test from 'node:test';
import assert from 'node:assert/strict';
import {captureCanvasContext,renderCapturedPage} from '../src/lua-visual-builder/capture-rendering.js';
import {analyzeLuaImport,generateImportedLua} from '../src/lua-visual-builder/importer.js';
import {instrumentCaptureSource,projectFromCapture} from '../src/lua-visual-builder/capture.js';

function canvasMock(){
  const commands=[];
  return {commands,font:'italic 16px sans-serif',fillStyle:'#125678',strokeStyle:'#125678',lineWidth:1,textAlign:'start',textBaseline:'alphabetic',globalAlpha:1,
    measureText:text=>({actualBoundingBoxLeft:0,actualBoundingBoxRight:text.length*8,actualBoundingBoxAscent:12,actualBoundingBoxDescent:3}),
    save(){},restore(){},fillText(...args){commands.push({method:'fillText',args,font:this.font});}};
}

test('captured projects replay calibrated drawing and export reversible text and position edits',()=>{
  const source='local title="Original"\nfunction on.paint(gc) gc:drawString(title,20,40,"bottom") end\nfunction on.enterKey() title="Next" end';
  const site=Object.values(instrumentCaptureSource(source).sites)[0],ctx=canvasMock(),capture=captureCanvasContext(ctx);
  const recorded=capture.record(()=>capture.context.fillText('Original',20,40));
  const p=projectFromCapture(analyzeLuaImport(source),{screens:[{id:'observed',name:'Observed screen',frame:{size:{width:320,height:212},operations:[{method:'drawString',args:['Original',20,40,'bottom'],style:{font:12,color:'#125678'},source:site,order:0,renderCommands:recorded.renderCommands}]}}]});
  const c=p.pages[0].components[0];assert.equal(c.x,20);assert.equal(c.y,28);assert.equal(c.font,16);
  assert.equal(c.locked,false);c.text='Modified';c.x+=10;
  const output=canvasMock();assert.equal(renderCapturedPage(output,p.pages[0]),true);
  assert.deepEqual(output.commands[0],{method:'fillText',args:['Modified',30,40],font:'italic 16px sans-serif'});
  const lua=generateImportedLua(p,{metadata:false});assert.ok(lua.includes('title="Modified"'));assert.ok(lua.includes('title,30,40'));assert.ok(lua.endsWith('function on.enterKey() title="Next" end'));
});

test('capture sessions contain only observed screens and retain functions even with no static drawing calls',()=>{
  const source='local function helper(gc,s) gc:drawString(s,10,20) end\nfunction on.paint(gc) helper(gc,"Hello") end';
  const report=analyzeLuaImport(source),site=Object.values(instrumentCaptureSource(source).sites)[0];
  const p=projectFromCapture(report,{screens:[{id:'actual',name:'Menu',frame:{size:{width:320,height:212},operations:[{method:'drawString',args:['Hello',10,20],style:{font:11,color:'#000000'},source:site,order:0,renderCommands:[]}]}}]});
  assert.equal(p.pages.length,1);assert.equal(p.pages[0].name,'Menu');assert.equal(p.imported.original,source);assert.ok(p.imported.functions.some(f=>f.name==='helper'));assert.ok(p.pages[0].components.some(c=>!c.locked));
});

test('older captured projects keep the thumbnail fallback instead of rendering an empty canvas',()=>{
  assert.equal(renderCapturedPage(canvasMock(),{components:[],captureFrame:{operations:[{method:'drawString',args:['Legacy',10,20]}]}}),false);
});
