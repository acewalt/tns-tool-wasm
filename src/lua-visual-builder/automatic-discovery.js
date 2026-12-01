import {parse} from '../../vendor/luaparse/index.js';
import {astChildren,luaName} from './semantic-ir.js';
import {screenFingerprint} from './capture.js';

const key=(type)=>({type,args:[]});
const standard=['enterKey','escapeKey','arrowDown','arrowUp','tabKey','arrowRight','arrowLeft'];
// Static evidence is a hint for the exploration order, never a fabricated page.
export function discoveryHints(source){
 const ast=parse(source,{luaVersion:'5.1',ranges:true,locations:true,encodingMode:'none'}),handlers=new Set(),conditions=[],drawings=[];
 const stack=[{node:ast,scope:'chunk'}];
 while(stack.length){
  const {node:n,scope:s}=stack.pop();let scope=s;
  if(n.type==='FunctionDeclaration'){scope=luaName(n.identifier)||'closure@'+n.loc.start.line;if(scope.startsWith('on.'))handlers.add(scope.slice(3));}
  if(n.type==='AssignmentStatement')for(const v of n.variables){const name=luaName(v);if(name.startsWith('on.'))handlers.add(name.slice(3));}
  if(n.type==='BinaryExpression'&&['==','~='].includes(n.operator)){
   const a=n.left,b=n.right;for(const [v,l]of [[a,b],[b,a]])if(['Identifier','MemberExpression','IndexExpression'].includes(v.type)&&['NumericLiteral','StringLiteral','BooleanLiteral'].includes(l.type))conditions.push({scope,line:n.loc.start.line,expression:source.slice(...n.range)});
  }
  if(n.type==='CallExpression'&&n.base.type==='MemberExpression'&&/^(draw|fill|setFont|setColorRGB)/.test(n.base.identifier.name))drawings.push({scope,line:n.loc.start.line,method:n.base.identifier.name,start:n.range[0],end:n.range[1]});
  for(const child of astChildren(n))stack.push({node:child,scope});
 }
 const actions=standard.filter(k=>handlers.has(k)||k.startsWith('arrow')&&handlers.has('arrowKey'));
 // Libraries often register handlers indirectly, so lack of static proof is
 // not evidence of absence. Always probe common non-text navigation keys.
 return {handlers:[...handlers],conditions:conditions.slice(0,200),conditionCount:conditions.length,drawings:drawings.slice(0,200),drawingCount:drawings.length,keys:[...new Set([...actions,...standard])]};
}

// The visual page identity ignores color-only focus changes and input values.
// Exact observations still remain distinct search states, so moving the focus
// can expose a different destination without creating a new menu page.
export function observedPageKey(frame){
 const textual=frame.operations.some(o=>o.method==='drawString'||o.method==='D2Editor');
 const ops=frame.operations.filter(o=>!o.method.startsWith('set')&&o.method!=='clipRect'&&(!textual||['drawString','D2Editor','drawImage'].includes(o.method))).map(o=>{
  const a=o.args||[],site=o.source?.start??null;
  return [o.method,site,o.method==='D2Editor'?a.slice(1):o.method==='drawString'?[String(a[0]).replace(/^\s+|\s+$/g,''),...a.slice(1)]:a];
 });
 return JSON.stringify(ops);
}
const clone=v=>JSON.parse(JSON.stringify(v));
const pathKey=p=>p.map(e=>e.type).join(',');
const visible=f=>f?.operations?.some(o=>o.method==='D2Editor'||o.renderCommands?.length||/^(draw|fill)/.test(o.method));
export async function discoverAutomatically({source,initial,openPreview,wait=ms=>new Promise(r=>setTimeout(r,ms)),now=()=>Date.now(),maxMs=45000,maxAttempts=20,maxDepth=5,maxScreens=10,onProgress=()=>{},signal}){
 const hints=discoveryHints(source),start=now(),screens=[],transitions=[],pages=new Map(),states=new Set(),queued=new Set(),queue=[],edges=new Set();
 const stop=()=>signal?.aborted||now()-start>=maxMs||screens.length>=maxScreens;
 const observe=(frame,path)=>{
  if(!visible(frame))return null;
  const identity=observedPageKey(frame);let screen=pages.get(identity);
  if(!screen){
   if(screens.length>=maxScreens)return null;
   const copy=clone(frame),hash=screenFingerprint(copy),texts=copy.operations.filter(o=>o.method==='drawString').map(o=>String(o.args[0]).trim()).filter(t=>t.length>2&&t.length<90);
   screen={id:'auto_'+screens.length+'_'+hash,name:texts[0]||'Observed screen '+(screens.length+1),fingerprint:hash,frame:copy,thumbnail:copy.thumbnail,evidence:'confirmed',path:clone(path)};delete copy.thumbnail;pages.set(identity,screen);screens.push(screen);
  }
  const exact=screenFingerprint(frame);if(!states.has(exact)&&path.length<maxDepth){
   states.add(exact);
   for(const type of hints.keys){const next=[...path,key(type)],id=pathKey(next);if(!queued.has(id)){queued.add(id);queue.push(next);}}
  }
  return screen;
 };
 if(initial.getRuntimeError?.())throw Error(initial.getRuntimeError());
 const initialFrame=initial.captureScreen();const root=observe(initialFrame,[]);if(!root)throw Error('No visible initial screen');
 // Prioritize entering a few different menu choices, even when focus changes
 // do not change the page. Other reachable states are explored breadth-first.
 const seeds=[];for(let i=0;i<4;i++)seeds.push([...Array.from({length:i},()=>key('arrowDown')),key('enterKey')]);
 for(const p of seeds.reverse()){const id=pathKey(p),idx=queue.findIndex(q=>pathKey(q)===id);if(idx>=0)queue.splice(idx,1);queued.add(id);queue.unshift(p);}
 let attempts=0,failed=0;
 while(queue.length&&attempts<maxAttempts&&!stop()){
  const path=queue.shift();if(path.length>maxDepth)continue;attempts++;let runtime;
  try{
   runtime=await openPreview();if(stop())break;if(!runtime||runtime.getRuntimeError?.()){failed++;continue;}
   const first=runtime.captureScreen();if(!visible(first)||observedPageKey(first)!==observedPageKey(initialFrame)){failed++;continue;}
   let previous=observe(first,[]),prefix=[];
   for(const event of path){
    if(stop())break;
    await runtime.sendEvent(event.type,event.args);prefix=[...prefix,event];await wait(180);
    if(stop())break;
    if(runtime.getRuntimeError?.()){failed++;break;}
    const next=observe(runtime.captureScreen(),prefix);
    if(previous&&next&&previous.id!==next.id){
     const id=JSON.stringify([previous.id,next.id,event.type,pathKey(prefix)]);
     if(!edges.has(id)){edges.add(id);transitions.push({from:previous.id,to:next.id,event:clone(event),confirmed:true,editable:false,evidence:'observed',path:clone(prefix)});}
    }
    previous=next;
   }
  }catch(e){failed++;}finally{runtime?.close?.();}
  onProgress({attempts,screens:screens.length,failed});
 }
 return {screens,transitions,discovery:{mode:'automatic',attempts,failed,remaining:queue.length,complete:false,reason:signal?.aborted?'cancelled':screens.length>=maxScreens?'screen limit':now()-start>=maxMs?'time limit':attempts>=maxAttempts?'attempt limit':'tested paths exhausted',static:{handlers:hints.handlers,conditionCount:hints.conditionCount,drawingCount:hints.drawingCount}}};
}
