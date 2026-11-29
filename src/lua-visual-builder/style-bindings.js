// Only runtime-observed style calls with literal AST arguments are writable.
// A shared setColorRGB/setFont is a shared edit, never an instance override.
export function bindCapturedStyles(pages,calls,arg){
 const uses=new Map();
 for(const page of pages){let color=null,font=null;
  const byOrder=new Map(page.components.map(c=>[c.captureBinding?.operation,c]));
  for(const op of page.captureFrame?.operations||[]){
   const call=calls.get(op.source?.start);
   if(op.method==='setColorRGB')color=call?.arguments.length===3?call.arguments.map(arg):null;
   if(op.method==='setFont')font=call?.arguments.length>=3?call.arguments.map(arg):null;
   const c=byOrder.get(op.order);if(!c?.sourceBinding)continue;
   const styles={};
   if(color?.every(a=>a.literal))styles[c.type==='Label'?'foreground':'color']=color;
   if(c.type==='Label'&&font?.[2]?.literal)styles.font=[font[2]];
   if(c.type==='Label'&&font?.[1]?.literal)styles.bold=[font[1]];
   c.sourceBinding.styles=styles;
   for(const [key,args]of Object.entries(styles)){const id=args.map(a=>a.start+':'+a.end).join(',');if(!uses.has(id))uses.set(id,[]);uses.get(id).push({c,key,args});}
  }
 }
 for(const entries of uses.values())for(const {c,args}of entries){for(const a of args)a.sharedCount=entries.length;c.sourceBinding.sharedCount=Math.max(c.sourceBinding.sharedCount,entries.length);}
}

export function synchronizeStyle(project,component,property){
 const binding=component.sourceBinding?.styles?.[property];if(!binding)return;
 const signature=binding.map(a=>a.start+':'+a.end).join(',');
 for(const p of project.pages)for(const c of p.components)for(const [key,args]of Object.entries(c.sourceBinding?.styles||{}))if(args.map(a=>a.start+':'+a.end).join(',')===signature)c[key]=component[property];
}
