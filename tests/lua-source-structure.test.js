import test from 'node:test';
import assert from 'node:assert/strict';
import {parse} from '../vendor/luaparse/index.js';
import {sourceFunctionGraph,sourceFunctions,setSourceField,applySourcePatches} from '../src/lua-visual-builder/source-graph.js';
import {sourceStructureTargets,openSourceStructure,openExpressionDraft,openBlockDraft,previewSourceStructure,saveSourceStructure,resetSourceStructure,addExpressionNode,connectExpression,removeExpressionNode,pruneExpressionNodes,compileExpressionGraph,addStatement} from '../src/lua-visual-builder/source-structure.js';

const project=source=>({imported:{original:source,semanticPatches:[]}});
const unit=(source,name='f')=>sourceFunctions(source).find(f=>f.name===name).id;
const block=(source,name='f')=>sourceStructureTargets(source,unit(source,name)).block;
const expression=(source,op='+')=>{
 const id=unit(source),g=sourceFunctionGraph(source,id),n=g.nodes.find(n=>n.kind==='Math'&&n.label===op);
 return sourceStructureTargets(source,id).byNode.get(n.id);
};
const node=(model,id)=>model.nodes.find(n=>n.id===id);
const ast=source=>parse(source,{luaVersion:'5.1',ranges:true,scope:true,encodingMode:'none'});

test('new expression nodes round-trip, support further edits and leave other functions byte-identical',()=>{
 const source='local keep=5\nfunction f(a,b) local x=a+b; return x end\nfunction g() return keep end',p=project(source),t=expression(source),d=openSourceStructure(p,t);
 assert.equal(saveSourceStructure(p,d),source);
 const old=d.root,k=addExpressionNode(d,'number'),op=addExpressionNode(d,'binary');node(d,k).value='3';node(d,op).value='*';
 connectExpression(d,op,0,old);connectExpression(d,op,1,k);d.root=op;
 const first=saveSourceStructure(p,d);assert.match(first,/\(a \+ b\) \* \(3\)/);assert.ok(first.endsWith('function g() return keep end'));
 const reopened=openSourceStructure(p,t);assert.ok(reopened.nodes.some(n=>n.type==='binary'&&n.value==='*'));assert.equal(saveSourceStructure(p,reopened),first);
 reopened.nodes.find(n=>n.type==='number'&&n.value==='3').value='4';const second=saveSourceStructure(p,reopened);assert.match(second,/\* \(4\)/);
 assert.equal(p.imported.semanticPatches.length,1);assert.equal(resetSourceStructure(p,t),true);assert.equal(applySourcePatches(source,p.imported.semanticPatches),source);
});

test('expression socket topology rejects cycles, reused results and disconnected nodes',()=>{
 const p=project('function f(a,b) return a+b end'),d=openSourceStructure(p,expression(p.imported.original)),root=node(d,d.root),left=root.inputs[0];
 assert.throws(()=>connectExpression(d,root.id,0,root.id),/cycle/i);assert.equal(root.inputs[0],left);
 assert.throws(()=>connectExpression(d,root.id,1,left),/reused/);
 const extra=addExpressionNode(d,'number');assert.throws(()=>compileExpressionGraph(d),/unused/i);
 pruneExpressionNodes(d);assert.ok(!d.nodes.some(n=>n.id===extra));assert.ok(compileExpressionGraph(d));
 removeExpressionNode(d,left);assert.throws(()=>saveSourceStructure(p,d),/Connect every input/);assert.equal(p.imported.semanticPatches.length,0);
});

test('scalar targets exclude declarations, assignment lvalues and last multi-return call',()=>{
 const source='function f(a) local y=a+2; y=3; return y, g() end',id=unit(source),g=sourceFunctionGraph(source,id),targets=sourceStructureTargets(source,id);
 const lit=g.nodes.find(n=>n.kind==='Constant'&&n.fields[0]?.value===2);assert.ok(targets.byNode.has(lit.id));
 const call=g.nodes.find(n=>n.kind==='Call Function'&&n.label==='g');assert.ok(!targets.byNode.has(call.id));
 const a=ast(source).body[0].body[1].variables[0];assert.ok(!targets.byNode.has('s_'+a.range[0]+'_'+a.range[1]+'_Identifier'));
 assert.throws(()=>openExpressionDraft('g()'),/multiple values/);
 assert.ok(openExpressionDraft('(g())').nodes.length);
});

test('function calls and table access reparse as typed nodes while ungrouped last call is retained',()=>{
 for(const [source,type]of [['math.abs(x)','call'],['a.b[x]','index'],['a.b','member'],['math.max(x, (f()))','call'],['math.max(x, f())','retained']]){
  const d=openExpressionDraft(source,{scalarContext:true});assert.equal(node(d,d.root).type,type);assert.equal(previewSourceStructure(d),source);ast('return '+compileExpressionGraph(d));
 }
});

test('statement nodes can be inserted, reordered, deleted and reopened',()=>{
 const source='function f(x) local y=x+1; y=y+2; print(y); return y end\nfunction other() return 42 end',p=project(source),target=block(source),d=openSourceStructure(p,target);
 assert.deepEqual(d.items.map(n=>n.type),['local','assign','call','return']);assert.equal(saveSourceStructure(p,d),source);
 d.items.splice(2,1);const i=addStatement(d,'assign',1),added=d.items.find(n=>n.id===i);added.name='y';added.expression='y*3';
 [d.items[1],d.items[2]]=[d.items[2],d.items[1]];
 const out=saveSourceStructure(p,d);assert.ok(out.indexOf('y=y+2')<out.indexOf('y = y*3'));assert.ok(!out.includes('print(y)'));assert.ok(out.endsWith('function other() return 42 end'));
 const reopened=openSourceStructure(p,target);assert.deepEqual(reopened.items.map(n=>n.type),['local','assign','assign','return']);assert.equal(saveSourceStructure(p,reopened),out);
});

test('typed control flow and argument lists preserve multiple-return syntax',()=>{
 const source='function f(x) if (x>0) then x=x+1 end; while x<10 do x=x+1 end; do x=x-1 end; print(x, g()); return x, g() end',p=project(source),d=openSourceStructure(p,block(source));
 assert.deepEqual(d.items.map(n=>n.type),['if','while','do','call','return']);
 d.items[0].expression='x>=0';d.items[1].body='x=x+2';d.items[3].expression='x, 4';
 const out=saveSourceStructure(p,d);assert.ok(out.includes('if x>=0 then'));assert.ok(out.includes('x=x+2'));assert.ok(out.includes('print(x, 4)'));assert.ok(out.includes('return x, g()'));
 const result=ast(out).body[0].body.at(-1);assert.equal(result.arguments.length,2);assert.equal(result.arguments[1].type,'CallExpression');
});

test('previous token edits fold into wider regions and stale or overlapping anchors reject',()=>{
 const source='function f(a) local y=a+2; return y end',p=project(source),id=unit(source),g=sourceFunctionGraph(source,id),n=g.nodes.find(n=>n.kind==='Constant'&&n.fields[0]?.value===2);
 setSourceField(p,n.fields[0],7);const t=expression(source),d=openSourceStructure(p,t);assert.equal(d.foldedEdits,1);assert.ok(d.nodes.some(n=>n.type==='number'&&n.value==='7'));
 const old=d.root,k=addExpressionNode(d,'number'),op=addExpressionNode(d,'binary');node(d,k).value='3';node(d,op).value='*';connectExpression(d,op,0,old);connectExpression(d,op,1,k);d.root=op;
 const first=saveSourceStructure(p,d);assert.match(first,/\(a \+ \(7\)\) \* \(3\)/);assert.equal(p.imported.semanticPatches.length,1);
 assert.throws(()=>saveSourceStructure(p,d),/changed/);
 const b=openSourceStructure(p,block(source));assert.ok(b.items[0].expression.includes('(7)'));assert.equal(saveSourceStructure(p,b),first);
 const item=addStatement(b,'assign',1);b.items.find(n=>n.id===item).name='y';b.items.find(n=>n.id===item).expression='y+1';const changed=saveSourceStructure(p,b);
 assert.ok(changed.includes('y = y+1'));assert.ok(changed.includes('(7)'));assert.equal(p.imported.semanticPatches.length,1);assert.throws(()=>openSourceStructure(p,t),/enclosing source edit/);
});

test('invalid statement ordering is rejected before any project mutation',()=>{
 const source='function f(a) return a end',p=project(source),d=openSourceStructure(p,block(source));addStatement(d,'assign');
 assert.throws(()=>saveSourceStructure(p,d),/unexpected|expected/i);assert.deepEqual(p.imported.semanticPatches,[]);
});

test('nested statement expression graph creates new math and is serialized by parent block',()=>{
 const source='function f(x) local y=x; return y end',p=project(source),b=openSourceStructure(p,block(source)),d=openExpressionDraft(b.items[0].expression,{scalarContext:true});
 const old=d.root,k=addExpressionNode(d,'number'),op=addExpressionNode(d,'binary');node(d,k).value='10';node(d,op).value='*';connectExpression(d,op,0,old);connectExpression(d,op,1,k);d.root=op;b.items[0].expression=previewSourceStructure(d);
 const out=saveSourceStructure(p,b);assert.match(out,/local y = \(\(x \* \(10\)\)\)/);assert.equal(openSourceStructure(p,block(source)).items.length,2);
});

test('large function body edits preserve all 2500 existing statements and do not serialize visual nodes',()=>{
 const source='function f(x)\n'+Array.from({length:2500},()=> 'x=x+1').join('\n')+'\nreturn x end',p=project(source),t=block(source),d=openSourceStructure(p,t);
 assert.equal(d.items.length,2501);const i=addStatement(d,'assign',2500),item=d.items.find(n=>n.id===i);item.name='x';item.expression='x+10';
 const out=saveSourceStructure(p,d);assert.equal(ast(out).body[0].body.length,2502);assert.equal(openSourceStructure(p,t).items.length,2502);assert.equal(p.imported.semanticPatches.length,1);assert.ok(!('nodes' in p.imported.semanticPatches[0]));
});


test('numeric for and repeat nodes round-trip with editable nested statement blocks',()=>{
 const source='for i=1,10,2 do x=x+i end; repeat x=x-1 until x<0',d=openBlockDraft(source);
 assert.deepEqual(d.items.map(n=>n.type),['for','repeat']);assert.equal(previewSourceStructure(d),source);
 const nested=openBlockDraft(d.items[0].body),id=addStatement(nested,'assign'),item=nested.items.find(n=>n.id===id);item.name='x';item.expression='x*2';
 d.items[0].body=previewSourceStructure(nested);d.items[0].to='20';d.items[1].expression='x<=0';const out=previewSourceStructure(d);ast(out);
 assert.ok(out.includes('for i = 1, 20, 2'));assert.ok(out.includes('x = x*2'));assert.ok(out.includes('until x<=0'));
 assert.deepEqual(openBlockDraft(out).items.map(n=>n.type),['for','repeat']);
 const empty=openBlockDraft('');addStatement(empty,'local');assert.ok(previewSourceStructure(empty).includes('local x = 0'));
});
