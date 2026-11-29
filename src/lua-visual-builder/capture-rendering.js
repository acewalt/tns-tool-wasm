// Record the resolved canvas operations, after TI font calibration and helper
// calls. The source bindings still belong to the enclosing Lua drawing call.
const methods = new Set(['fillText','strokeText','fillRect','strokeRect','clearRect','beginPath','closePath','moveTo','lineTo','rect','arc','ellipse','bezierCurveTo','quadraticCurveTo','fill','stroke','clip','save','restore','setLineDash']);
const properties = ['font','fillStyle','strokeStyle','lineWidth','textAlign','textBaseline','globalAlpha','lineCap','lineJoin'];
export function captureCanvasContext(context) {
  let commands = null;
  const proxy = new Proxy(context, {
    get(target,key) {
      const value = target[key];
      if (typeof value !== 'function') return value;
      return (...args) => {
        if (commands && methods.has(key)) {
          const command = {method:key,args:args.map(value=>Array.isArray(value)?[...value]:value),style:Object.fromEntries(properties.map(name=>[name,target[name]]))};
          if (key === 'fillText') {
            const metric=target.measureText(String(args[0]));
            command.bounds={x:Number(args[1])-metric.actualBoundingBoxLeft,y:Number(args[2])-metric.actualBoundingBoxAscent,w:metric.actualBoundingBoxLeft+metric.actualBoundingBoxRight,h:metric.actualBoundingBoxAscent+metric.actualBoundingBoxDescent};
          }
          commands.push(command);
        }
        return value.apply(target,args);
      };
    },
    set(target,key,value) { target[key]=value;return true; },
  });
  return {context:proxy,record(callback) {
    const previous=commands,renderCommands=[];commands=renderCommands;
    try { return {result:callback(),renderCommands}; }
    finally { commands=previous; }
  }};
}

// Replaying resolved commands avoids approximating a dynamic ScriptApp with
// generic HTML-like labels. Changes to source-linked components affect the
// same operation here and in the exported original Lua.
export function renderCapturedPage(ctx,page) {
  const frame=page.captureFrame;
  if (!frame?.operations?.some(operation=>operation.renderCommands?.length)) return false;
  const components=new Map(page.components.map(c=>[c.captureBinding?.operation,c]));
  let stack=0;ctx.save();
  try {
    for (const operation of frame.operations) {
      const c=components.get(operation.order),initial=c?.sourceBinding?.initial;
      if(c?.editorVisible===false)continue;
      const dx=initial?c.x-initial.x:0,dy=initial?c.y-initial.y:0;
      for (const command of operation.renderCommands||[]) {
        if(!methods.has(command.method))continue;
        if(command.method==='restore'){if(stack){ctx.restore();stack--;}continue;}
        if(command.method==='save'){ctx.save();stack++;continue;}
        for(const property of properties)if(command.style?.[property]!=null)ctx[property]=command.style[property];
        if(initial){
          if(c.foreground!==initial.foreground||c.color!==initial.color){const color=c.type==='Label'?c.foreground:c.color;ctx.fillStyle=color;ctx.strokeStyle=color;}
          if(c.font!==initial.font||c.bold!==initial.bold){ctx.font=String(ctx.font).replace(/(bold\s+)?([\d.]+)px/,(_,bold,size)=>(c.bold?'bold ':'')+(Number(size)*c.font/initial.font)+'px');}
        }
        const args=[...command.args];
        if(initial&&['fillText','strokeText'].includes(command.method)){args[0]=c.text;args[1]+=dx;args[2]+=dy;}
        else if(initial&&['fillRect','strokeRect'].includes(command.method)){args[0]+=dx;args[1]+=dy;args[2]+=c.w-initial.w;args[3]+=c.h-initial.h;}
        else if(initial&&c.sourceBinding.method==='drawLine'&&command.method==='moveTo'){args[0]+=dx;args[1]+=dy;}
        else if(initial&&c.sourceBinding.method==='drawLine'&&command.method==='lineTo'){args[0]+=c.w-initial.w;args[1]+=c.h-initial.h;}
        ctx[command.method](...args);
      }
    }
  } finally {while(stack-- > 0)ctx.restore();ctx.restore();}
  return true;
}
