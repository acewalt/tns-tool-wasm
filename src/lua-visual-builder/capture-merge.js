import {projectFromCapture,screenFingerprint} from './capture.js';
import {bindCapturedComponents} from './captured-bindings.js';
import {clone} from './model.js';

export function sessionFromProject(project){
 const previous=project.imported.capture||{},screens=[];
 for(const p of project.pages)if(p.captureFrame){const prior=(previous.screens||[]).find(s=>previous.screenPages?.[s.id]===p.id);screens.push({id:prior?.id||p.id,name:p.name,group:p.captureGroup||p.id,fingerprint:screenFingerprint(p.captureFrame),frame:clone(p.captureFrame),thumbnail:p.captureThumbnail});}
 return {format:'tns-lua-capture-session',version:1,original:project.imported.original,filename:project.imported.filename,screens,transitions:clone(previous.transitions||[])};
}
export function mergeCapturedProject(project,session){
 if(session.original!==project.imported.original)throw Error('Capture belongs to a different Lua source');
 const added=projectFromCapture({...project.imported,source:session.original},session),result=clone(project),mapping={};
 for(const p of added.pages){const existing=result.pages.find(pg=>pg.captureGroup===p.captureGroup||pg.captureFrame&&screenFingerprint(pg.captureFrame)===screenFingerprint(p.captureFrame));if(existing){mapping[p.id]=existing.id;continue;}mapping[p.id]=p.id;result.pages.push(p);}
 const screenPages=Object.fromEntries(Object.entries(added.imported.capture.screenPages).map(([screen,page])=>[screen,mapping[page]]));
 result.imported.capture={...added.imported.capture,screenPages};
 // Do not re-bind existing nodes: their initial snapshots and pristine source
 // ranges are the basis of already committed edits and Undo / Redo.
 const existingIds=new Set(project.pages.map(p=>p.id));bindCapturedComponents(result.imported.original,result.pages.filter(p=>!existingIds.has(p.id)));
 return result;
}

// Explicit, bounded assistance. This module never decides to execute source or
// unknown callbacks on its own; the caller supplies a user-approved event plan.
export async function exploreScreens(runtime,{steps=[],maxScreens=12,maxMs=8000,signal,sendEvent,wait=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 const start=Date.now(),screens=[],transitions=[];
 const take=(event,path)=>{const frame=runtime.captureScreen();if(!frame?.operations?.length)return;const fingerprint=screenFingerprint(frame),existing=screens.find(s=>s.fingerprint===fingerprint);if(existing)return existing;const texts=frame.operations.filter(o=>o.method==='drawString').map(o=>String(o.args[0])).filter(s=>s.trim().length>3);const screen={id:'observed_'+fingerprint,name:texts.find(s=>s.length<60)||'Screen '+(screens.length+1),fingerprint,frame,thumbnail:frame.thumbnail,evidence:'confirmed',path};delete frame.thumbnail;screens.push(screen);return screen;};
 let previous=take(null,[]),path=[];
 for(const event of steps){if(signal?.aborted||screens.length>=maxScreens||Date.now()-start>=maxMs)break;await sendEvent(event);path=[...path,event];await wait(240);const next=take(event,path);if(next&&previous&&next.id!==previous.id)transitions.push({from:previous.id,to:next.id,event,confirmed:true,editable:false,evidence:'observed',path:clone(path)});previous=next||previous;}
 return {screens,transitions};
}
