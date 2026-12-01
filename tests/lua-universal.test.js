import test from 'node:test';
import assert from 'node:assert/strict';
import {parse} from '../vendor/luaparse/index.js';
import {applySourcePatches} from '../src/lua-visual-builder/source-graph.js';
import {luaSyntaxKinds,parseLuaSyntaxGraph,compileLuaSyntaxGraph,openUniversalLua,saveUniversalLua,insertSyntaxNode,removeSyntaxNode,moveSyntaxNode,replaceSyntaxNode,duplicateSyntaxNode,nodeSockets,socketTypes} from '../src/lua-visual-builder/lua-universal.js';

const project=original=>({imported:{original,semanticPatches:[]}});
const find=(m,type,predicate=()=>true)=>Object.values(m.nodes).find(n=>n.type===type&&predicate(n));
const corpus=[
 '-- all Lua 5.1 AST forms',
 'local a,b,c=f(),(g()),nil',
 'local function closure(...) local x=...; return function(y) return x+y end end',
 'function t:m(x,...) if x and not a then return ... elseif x==nil then return self:m(x) else return (f()) end end',
 'local q={x=1,[f()]=2,f(),(g()),"text",false}',
 'for k,v in pairs(q) do q[k]=v end',
 'for i=1,10,2 do if i>2 then break end end',
 'while false do break end',
 'repeat a=a+1 until a>10',
 'do local y=-a^2 end',
 'print "hi"; print {x=1}',
 'return a,b,c'
].join('\n');

test('all Lua 5.1 syntax types are represented; unchanged source is exact',()=>{
 const m=parseLuaSyntaxGraph(corpus),types=new Set(Object.values(m.nodes).map(n=>n.type));
 assert.equal(luaSyntaxKinds.length,34);assert.equal(types.size,34);assert.ok(luaSyntaxKinds.every(t=>types.has(t)));
 assert.equal(compileLuaSyntaxGraph(m),corpus);
 for(const source of ['return (f()), g()','return ((f())), (function() return 1 end)()','local a,b = (f()), (g())','return {[((x))]=1, (f()), f()}','(function() end)()','return -((a+b)^2)','local t={f "a", f {x=1}}','-- lead\n-- trailing','']){
  assert.equal(compileLuaSyntaxGraph(parseLuaSyntaxGraph(source)),source);
 }
});

test('parenthesis metadata is opt-in and tracks nested grouping',()=>{
 const source='return ((f()))',opt={luaVersion:'5.1',ranges:true};
 const ordinary=parse(source,opt).body[0].arguments[0],concrete=parse(source,{...opt,preserveParens:true}).body[0].arguments[0];
 assert.equal(ordinary.parens,undefined);assert.equal(concrete.parens.length,2);assert.equal(source.slice(...concrete.parens.at(-1)),'((f()))');
});

test('multiple assignment and return grouping survive node insertion and repeated editing',()=>{
 const p=project('local a,b=(f()),g()\nreturn a,b'),m=openUniversalLua(p),s=find(m,'LocalStatement');
 const id=insertSyntaxNode(m,s.id,'variables','Identifier');m.nodes[id].fields.name='c';
 assert.equal(saveUniversalLua(p,m),'local a, b, c = (f()), g()\nreturn a,b');
 const next=openUniversalLua(p),f=find(next,'CallExpression',n=>n.grouped);f.grouped=false;
 assert.equal(saveUniversalLua(p,next),'local a, b, c = f(), g()\nreturn a,b');
 assert.equal(p.imported.original,'local a,b=(f()),g()\nreturn a,b');
});

test('closures, varargs and function parameters can be created from typed sockets',()=>{
 const p=project('local f=nil\nreturn f'),m=openUniversalLua(p),local=find(m,'LocalStatement'),fn=replaceSyntaxNode(m,local.slots.init[0],'FunctionDeclaration');
 const id=insertSyntaxNode(m,fn,'parameters','Identifier');m.nodes[id].fields.name='arg';
 insertSyntaxNode(m,fn,'parameters','VarargLiteral');
 const ret=insertSyntaxNode(m,fn,'body','ReturnStatement');replaceSyntaxNode(m,m.nodes[ret].slots.arguments[0],'VarargLiteral');
 const source=saveUniversalLua(p,m);assert.ok(source.includes('function(arg, ...)'));assert.ok(source.includes('return ...'));
 assert.equal(compileLuaSyntaxGraph(openUniversalLua(p)),source);
});

test('elseif branches, generic loops, table fields and method receivers are structural nodes',()=>{
 const p=project('function t:m(x) if x then return self.x else return 0 end end\nfor k,v in pairs(t) do t[k]=v end\nlocal q={x=1}'),m=openUniversalLua(p);
 const ifn=find(m,'IfStatement');const clause=insertSyntaxNode(m,ifn.id,'clauses','ElseifClause',1);
 insertSyntaxNode(m,clause,'body','ReturnStatement');
 const method=find(m,'MemberExpression',n=>n.fields.indexer===':');m.nodes[method.slots.identifier].fields.name='renamed';
 const loop=find(m,'ForGenericStatement');insertSyntaxNode(m,loop.id,'variables','Identifier');
 const table=find(m,'TableConstructorExpression');insertSyntaxNode(m,table.id,'fields','TableKey');
 const output=saveUniversalLua(p,m);
 assert.ok(output.includes('function t:renamed'));assert.ok(output.includes('elseif true then'));assert.ok(output.includes('for k, v, x in pairs(t)'));assert.ok(output.includes('[x] = 0'));
 assert.equal(compileLuaSyntaxGraph(openUniversalLua(p)),output);
});

test('socket copy is explicit, compatible, and independent; list order can change',()=>{
 const m=parseLuaSyntaxGraph('local x=1\nlocal y=2\nreturn x,y'),root=m.nodes[m.root],first=root.slots.body[0],second=root.slots.body[1];
 const n=duplicateSyntaxNode(m,first,root.id,'body',1);assert.ok(n!==first);
 m.nodes[m.nodes[n].slots.variables[0]].fields.name='z';
 moveSyntaxNode(m,second,-1);removeSyntaxNode(m,first);
 assert.equal(compileLuaSyntaxGraph(m),'local y=2;\nlocal z = 1;\nreturn x,y');
 assert.throws(()=>insertSyntaxNode(m,root.id,'body','NumericLiteral'),/Incompatible/);
});

test('syntax and scope-invalid edits do not mutate project patches',()=>{
 const p=project('function f(x) return x end'),m=openUniversalLua(p),f=find(m,'FunctionDeclaration');
 const ret=m.nodes[f.slots.body[0]];replaceSyntaxNode(m,ret.slots.arguments[0],'VarargLiteral');
 assert.throws(()=>saveUniversalLua(p,m),/vararg|\.\.\./i);assert.deepEqual(p.imported.semanticPatches,[]);
 const n=openUniversalLua(p);insertSyntaxNode(n,n.root,'body','BreakStatement');
 assert.throws(()=>saveUniversalLua(p,n),/break/i);assert.deepEqual(p.imported.semanticPatches,[]);
});

test('source mapping composes existing operator grouping and independent edits',()=>{
 const p=project('return 1+2*3');
 p.imported.semanticPatches=[{start:10,end:11,replacement:'+',kind:'operator',wrap:[[9,12],[9,10],[11,12]]}];
 const m=openUniversalLua(p);assert.equal(m.source,applySourcePatches(p.imported.original,p.imported.semanticPatches));
 find(m,'NumericLiteral',n=>n.fields.literal==='3').fields.literal='9';
 const out=saveUniversalLua(p,m);assert.equal(out,'return 1+((2)+(9))');assert.equal(applySourcePatches(p.imported.original,p.imported.semanticPatches),out);
 assert.throws(()=>saveUniversalLua(p,m),/Source changed/);
});

test('empty program can be populated with an insertion and reopened',()=>{
 const p=project(''),m=openUniversalLua(p);insertSyntaxNode(m,m.root,'body','LocalStatement');
 assert.equal(saveUniversalLua(p,m),'local x = 0');assert.equal(p.imported.semanticPatches[0].kind,'structure-insert');
 assert.equal(compileLuaSyntaxGraph(openUniversalLua(p)),'local x = 0');
});

test('6002-line program retains all 30006 nodes and changes only the selected literal',()=>{
 const source='local x=0\n'+Array.from({length:6000},(_,i)=>'x=x+'+i).join('\n')+'\nreturn x',p=project(source),m=openUniversalLua(p);
 assert.equal(Object.keys(m.nodes).length,30006);assert.equal(compileLuaSyntaxGraph(m),source);
 const last=Object.values(m.nodes).filter(n=>n.type==='NumericLiteral').at(-1);last.fields.literal='9000';
 assert.equal(saveUniversalLua(p,m),source.replace('x=x+5999','x=x+9000'));assert.equal(p.imported.semanticPatches.length,1);
});

test('generated AST matches edited operator family and preserves grouped final argument',()=>{
 const m=parseLuaSyntaxGraph('return math.abs(a+b)*2, f((g()))');
 find(m,'BinaryExpression',n=>n.fields.operator==='+').fields.operator='and';
 const out=compileLuaSyntaxGraph(m);assert.ok(out.includes('and'));assert.ok(out.includes('f((g()))'));
 const n=parseLuaSyntaxGraph(out);assert.ok(find(n,'LogicalExpression'));
});

test('comments and unmodified whitespace remain exact outside a changed token',()=>{
 const source='-- heading\nlocal x = 1 -- inline\nlocal y = (x + 2)\n-- tail\n',p=project(source),m=openUniversalLua(p);
 find(m,'NumericLiteral',n=>n.fields.literal==='2').fields.literal='3';assert.equal(saveUniversalLua(p,m),source.replace('+ 2','+ 3'));
});
