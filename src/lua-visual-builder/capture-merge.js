import {projectFromCapture,screenFingerprint} from './capture.js';
import {clone} from './model.js';

const own=(object,key)=>Object.prototype.hasOwnProperty.call(object,key);
const fingerprint=frame=>screenFingerprint(frame);
const eventKey=event=>JSON.stringify([event?.type||'manual',event?.args||[]]);
const transitionKey=t=>JSON.stringify([t.from,t.to,eventKey(t.event),(t.path||[]).map(eventKey)]);

export function sessionFromProject(project){
 const previous=project.imported.capture||{},screens=[];
 for(const p of project.pages)if(p.captureFrame){
  const hash=fingerprint(p.captureFrame);
  const candidates=(previous.screens||[]).filter(s=>previous.screenPages?.[s.id]===p.id);
  const prior=candidates.find(s=>s.fingerprint===hash)||candidates[0];
  screens.push({...clone(prior||{}),id:prior?.id||p.id,name:p.name,group:p.captureGroup||p.id,fingerprint:hash,structure:screenFingerprint(p.captureFrame,{structural:true}),frame:clone(p.captureFrame),thumbnail:p.captureThumbnail});
 }
 return {format:'tns-lua-capture-session',version:1,original:project.imported.original,filename:project.imported.filename,screens,transitions:clone(previous.transitions||[])};
}

// Capture-more is additive. An old page can have several observed screen IDs,
// but only its representative frame is stored on the page. Preserve the
// historical aliases instead of inventing frames for them or dropping edges.
export function mergeCapturedProject(project,session){
 if(session.original!==project.imported.original)throw Error('Capture belongs to a different Lua source');
 const prior=project.imported.capture||{},result=clone(project);
 const existing=result.pages.filter(p=>p.captureFrame),existingIds=new Set(existing.map(p=>p.id));
 const screenPages=new Map(Object.entries(prior.screenPages||{}).filter(([,id])=>existingIds.has(id)));
 const metadata=new Map((prior.screens||[]).filter(s=>screenPages.has(s.id)).map(s=>[s.id,clone(s)]));
 const ids=new Set();
 for(const s of session.screens||[]){
  if(typeof s.id!=='string'||!s.id||ids.has(s.id))throw Error('Duplicate or invalid capture screen ID');
  ids.add(s.id);
  const known=metadata.get(s.id);
  if(known?.fingerprint&&known.fingerprint!==fingerprint(s.frame))throw Error('Capture screen ID refers to a different frame: '+s.id);
 }
 const added=projectFromCapture({...project.imported,source:session.original},session);
 const addedPages=added.imported.capture.screenPages;
 for(const p of added.pages){
  const members=session.screens.filter(s=>addedPages[s.id]===p.id);
  const matches=new Set(members.map(s=>screenPages.get(s.id)).filter(Boolean));
  // Match a restored group or the exact captured frame, never a native page.
  for(const pg of existing)if(pg.captureGroup===p.captureGroup||members.some(s=>fingerprint(s.frame)===fingerprint(pg.captureFrame)))matches.add(pg.id);
  if(matches.size>1)throw Error('Capture group matches multiple existing pages; keep their groups separate');
  let id=matches.values().next().value;
  if(!id){
   if(result.pages.length>=50)throw Error('Maximum 50 pages; keep existing pages or capture fewer new groups');
   id=p.id;result.pages.push(p);
  }
  for(const s of members){
   screenPages.set(s.id,id);
   const old=metadata.get(s.id)||{};
   // Do not erase historical evidence/path when a manual session lacks it.
   metadata.set(s.id,{...old,id:s.id,name:s.name,group:s.group||s.id,fingerprint:fingerprint(s.frame),...(s.evidence?{evidence:s.evidence}:{}),...(s.path?{path:clone(s.path)}:{})});
  }
 }
 const transitions=new Map();
 for(const t of [...(prior.transitions||[]),...(session.transitions||[])]){
  if(!screenPages.has(t.from)||!screenPages.has(t.to))continue;
  transitions.set(transitionKey(t),clone(t));
 }
 result.imported.capture={...prior,...added.imported.capture,screenPages:Object.fromEntries(screenPages),screens:[...metadata.values()],transitions:[...transitions.values()]};
 // projectFromCapture already binds the incoming pages together. Do not
 // re-bind existing components or replace the snapshots used by prior edits.
 if(result.imported.metrics)result.imported.metrics.sourceLinkedComponents=result.pages.flatMap(p=>p.components).filter(c=>c.sourceBinding).length;
 return result;
}

const KEYS={enter:'enterKey',esc:'escapeKey',tab:'tabKey',up:'arrowUp',down:'arrowDown',left:'arrowLeft',right:'arrowRight'};
const ALLOWED=new Set(Object.values(KEYS));
export function parseExplorationSteps(value){
 const names=String(value).split(/[\s,;]+/).map(s=>s.toLowerCase()).filter(Boolean);
 if(!names.length||names.length>12)throw Error('Choose 1–12 preview keys: Enter, Esc, Tab, Up, Down, Left, Right');
 return names.map(name=>{if(!own(KEYS,name))throw Error('Unsupported discovery key: '+name);return {type:KEYS[name]};});
}

// Editing a D2Editor value alone is not a change of screen. Keep the exact
// fingerprint for provenance but ignore that value when comparing identity.
const discoveryIdentity=frame=>fingerprint({...frame,operations:frame.operations.map(op=>op.method==='D2Editor'?{...op,args:['',...op.args.slice(1)]}:op)});

// Explicit, bounded assistance. The caller supplies an approved keyboard plan
// and a disposable preview. A slow callback cannot be forcibly interrupted
// here; the preview's own runtime limits still apply.
export async function exploreScreens(runtime,{steps=[],maxScreens=12,maxMs=8000,signal,sendEvent,wait=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 if(!Array.isArray(steps)||steps.length>12||steps.some(e=>!ALLOWED.has(e?.type)||(e.args?.length||0)))throw Error('Unsupported discovery event plan');
 if(!Number.isFinite(maxMs)||maxMs<=0||!Number.isInteger(maxScreens)||maxScreens<1)throw Error('Invalid discovery limits');
 const start=Date.now(),screens=[],transitions=[],identities=new Map(),limit=Math.min(maxScreens,50),deadline=start+Math.min(maxMs,8000);
 const stopped=()=>signal?.aborted||Date.now()>=deadline;
 const take=path=>{
  const captured=runtime.captureScreen();if(!captured?.operations?.length)return null;
  const identity=discoveryIdentity(captured);if(identities.has(identity))return identities.get(identity);
  if(screens.length>=limit)return null;
  const frame=clone(captured),hash=fingerprint(frame),texts=frame.operations.filter(o=>o.method==='drawString').map(o=>String(o.args[0])).filter(s=>s.trim().length>3);
  const screen={id:'observed_'+hash,name:texts.find(s=>s.length<60)||'Screen '+(screens.length+1),fingerprint:hash,structure:screenFingerprint(frame,{structural:true}),frame,thumbnail:frame.thumbnail,evidence:'confirmed',path:clone(path)};
  delete frame.thumbnail;screens.push(screen);identities.set(identity,screen);return screen;
 };
 let previous=stopped()?null:take([]),path=[];
 for(const event of steps){
  if(stopped()||screens.length>=limit)break;
  await sendEvent(event);path=[...path,clone(event)];
  if(stopped())break;
  await wait(Math.min(240,Math.max(0,deadline-Date.now())));
  if(stopped())break;
  const next=take(path);
  if(next&&previous&&next.id!==previous.id)transitions.push({from:previous.id,to:next.id,event:clone(event),confirmed:true,editable:false,evidence:'observed',path:clone(path)});
  // A missing frame breaks the evidence chain; do not guess a direct edge.
  previous=next;
 }
 return {screens,transitions};
}
