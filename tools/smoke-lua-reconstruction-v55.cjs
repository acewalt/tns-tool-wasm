const {app,BrowserWindow,session}=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const root=path.resolve(__dirname,'..'),qa=path.join(root,'release/qa/v55');fs.mkdirSync(qa,{recursive:true});
const {makeServer,listen}=require(path.join(root,'../portable-0.1.27/desktop/server.cjs'));
app.setPath('userData',fs.mkdtempSync(path.join(qa,'user-')));
let win,server;const checks=[],fixtures=[],logs=[];
const pause=ms=>new Promise(r=>setTimeout(r,ms)),must=(v,m)=>{if(!v)throw Error(m);checks.push(m);};
const js=s=>win.webContents.executeJavaScript(s.includes('await ')&&!s.trim().startsWith('(async')?'(async()=>{'+s+'})()':s);
async function until(s,ms=20000){for(let t=0;t<ms;t+=100){if(await js(s))return;await pause(100);}throw Error('Timeout: '+s);}
app.whenReady().then(async()=>{try{
 server=makeServer(root,path.join(root,'../portable-0.1.27/desktop/vendor'));const origin=await listen(server);
 session.defaultSession.webRequest.onBeforeRequest({urls:['*://*/*']},(r,done)=>done({cancel:!r.url.startsWith(origin)}));
 win=new BrowserWindow({show:false,width:1700,height:1040,webPreferences:{sandbox:true,contextIsolation:true,backgroundThrottling:false}});
 win.webContents.on('console-message',(_e,level,message)=>{if(level>=2)logs.push(message.slice(0,600));});
 await win.loadURL(origin);await until("typeof showLuaEditor==='function'");
 await js(`window.build=await import('./web/lua-visual-builder.js');window.designer=await import('./web/lua-visual-designer.js');window.imp=await import('./src/lua-visual-builder/importer.js');`);
 for(let i=0;i<3;i++){
  const source=fs.readFileSync(path.join(root,`release/qa/v53/doc${i}/script-0.lua`),'utf8'),symbols=JSON.parse(fs.readFileSync(path.join(root,`release/qa/v53/doc${i}/symbols.json`),'utf8').replace(/^\uFEFF/,''));
  await js(`window.source=${JSON.stringify(source)};window.symbols=${JSON.stringify(symbols)};window.b=await build.openLuaVisualBuilder({language:'en',source,symbols,filename:'Fixture${i}.lua'});b.modal.querySelector('[data-analyze-current]').click();`);
  must(await js(`!!b.modal.querySelector('[data-confirm-import]')`),'fixture '+i+' analysis opens');
  await js(`b.modal.querySelector('[data-assisted-discovery]').checked=true;b.modal.querySelector('[data-confirm-import]').click()`);
  await until(`!!b.getProject()`,30000);
  const result=await js(`(()=>{const p=b.getProject(),c=p.pages.flatMap(pg=>pg.components),editable=c.filter(c=>c.sourceBinding&&!c.locked);window.p=p;return {pages:p.pages.length,components:c.length,editable:editable.length,commands:p.pages[0].captureFrame.operations.reduce((n,o)=>n+(o.renderCommands?.length||0),0),functions:p.imported.documentFunctions};})()`);
  must(result.pages>=2&&result.pages<10,'fixture '+i+' discovers multiple real screens, not numeric state guesses');must(result.editable>0,'fixture '+i+' source-linked controls available');must(result.commands>0,'fixture '+i+' actual calibrated drawings retained');
  // Render the stored operations without a selection/grid. Compare them against
  // the original PNG captured by the *same* Create visual project action.
  const match=await js(`(async()=>{const reference=new Image();reference.src=p.pages[0].captureThumbnail;await reference.decode();const a=document.createElement('canvas'),c=document.createElement('canvas');a.width=c.width=320;a.height=c.height=212;const ac=a.getContext('2d');ac.fillStyle='white';ac.fillRect(0,0,320,212);ac.drawImage(reference,0,0,320,212);designer.mountDesigner(c,{project:p,page:p.pages[0],zoom:1,grid:false,interactive:false});const normalized=document.createElement('canvas');normalized.width=320;normalized.height=212;normalized.getContext('2d').drawImage(c,0,0,320,212);const av=ac.getImageData(0,0,320,212).data,bv=normalized.getContext('2d').getImageData(0,0,320,212).data;let diff=0;for(let k=0;k<av.length;k+=4)if(Math.max(Math.abs(av[k]-bv[k]),Math.abs(av[k+1]-bv[k+1]),Math.abs(av[k+2]-bv[k+2]))>16)diff++;window.designPng=c.toDataURL();return diff/(320*212);})()`);
  result.pixelDifference=match;fixtures.push(result);fs.writeFileSync(path.join(qa,`capture-${i}.json`),JSON.stringify(await js('p'),null,2));fs.writeFileSync(path.join(qa,`reference-${i}.png`),Buffer.from((await js('p.pages[0].captureThumbnail')).split(',')[1],'base64'));
  fs.writeFileSync(path.join(qa,`design-${i}.png`),Buffer.from((await js('designPng')).split(',')[1],'base64'));
  must(match<.02,'fixture '+i+' design agrees with original captured pixels (<2%): '+match);
  const png=await win.webContents.capturePage();fs.writeFileSync(path.join(qa,`builder-${i}.png`),png.toPNG());
  // Use the actual inspector to edit a label, then regenerate and run it.
  const selected=await js(`(()=>{const c=p.pages[0].components.find(c=>!c.locked&&c.type==='Label'&&c.sourceBinding?.args[0]?.literal);window.label=c;return c?.id})()`);
  must(!!selected,'fixture '+i+' has editable text');
  await js(`b.modal.querySelector('.lvb-tree-row[data-id="${selected}"] [data-select]').click()`);
  await js(`var edit=b.modal.querySelector('[data-prop=text]');if(!edit||edit.disabled)throw Error('Editable inspector text missing');edit.value+=' TEST55';edit.dispatchEvent(new Event('change',{bubbles:true}));window.edited=b.getProject();window.converted=b.generate();window.frame=document.createElement('iframe');frame.style='width:320px;height:212px';document.body.append(frame);frame.src='./web/lua-layout-frame.html';`);
  await js(`var xEdit=b.modal.querySelector('[data-prop=x]');if(xEdit&&!xEdit.disabled){xEdit.value=Number(xEdit.value)+2;xEdit.dispatchEvent(new Event('change',{bubbles:true}));}b.modal.querySelector('[data-mode=logic]').click();`);
  await until(`!!b.modal.querySelector('[data-function-list]')`);
  const semantic=await js(`(async()=>{window.sg=await import('./src/lua-visual-builder/source-graph.js');var p=b.getProject(),f=sg.sourceFunctions(p.imported.original).find(f=>f.name===${JSON.stringify(i===0?'round':'on.paint')});b.modal.querySelector('[data-function-id="'+f.id+'"]').click();var model=sg.sourceFunctionGraph(p.imported.original,f.id),node=model.nodes.find(n=>n.kind==='${i!==2?'Compare':'Math'}'&&n.fields[0]?.kind==='operator'),field=node.fields[0];window.semanticTarget={id:node.id,field};var control=b.modal.querySelector('[data-field="'+node.id+':0"]');if(!control){b.modal.querySelector('[data-show-details]').click();control=b.modal.querySelector('[data-field="'+node.id+':0"]');}if(!control)throw Error('Editable source operation not rendered');control.value='${i===0?'>':i===1?'<=':'+'}';control.dispatchEvent(new Event('change',{bubbles:true}));return {function:f.name,field:field.value,patch:b.getProject().imported.semanticPatches,wireCount:b.modal.querySelectorAll('.lvb-source-wires path').length};})()`);
  must(semantic.patch?.length===1&&semantic.wireCount>1,'fixture '+i+' source operation edited through connected semantic graph');result.semantic=semantic;fs.writeFileSync(path.join(qa,`geometry-${i}.json`),JSON.stringify(await js(`['.lvb-body','.lvb-source-workspace','.lvb-source-workspace>main','.lvb-source-graph'].map(s=>{const e=b.modal.querySelector(s),r=e.getBoundingClientRect(),c=getComputedStyle(e);return {s,rect:{x:r.x,y:r.y,w:r.width,h:r.height},display:c.display,cols:c.gridTemplateColumns,inline:e.style.cssText}})`),null,2));await js(`new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))`);await pause(180);fs.writeFileSync(path.join(qa,`semantic-${i}.png`),(await win.webContents.capturePage()).toPNG());must(await js(`b.modal.querySelector('.lvb-source-graph').getBoundingClientRect().width>500&&b.modal.querySelector('[data-function-title]').getBoundingClientRect().width>20`),'fixture '+i+' semantic workspace has visible usable width');await js(`new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))`);await pause(180);fs.writeFileSync(path.join(qa,`semantic-${i}.png`),(await win.webContents.capturePage()).toPNG());
  await js(`b.modal.querySelector('[data-native-events]').click()`);
  must(await js(`b.modal.querySelector('[data-logic-workspace]').getBoundingClientRect().height>300`),'fixture '+i+' native event workspace remains usable');
  await js(`b.modal.querySelector('[data-source-functions]').click();b.modal.querySelector('[data-mode=overview]').click()`);
  await pause(150);fs.writeFileSync(path.join(qa,`overview-${i}.png`),(await win.webContents.capturePage()).toPNG());
  must(await js(`b.modal.querySelectorAll('[data-relation-node]').length<10`),'fixture '+i+' overview starts summarized');
  await js(`b.modal.querySelector('[data-overview-item="function:'+p.imported.functions[0].name+'"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
  must(await js(`!!b.modal.querySelector('[data-function-title]')`),'fixture '+i+' overview opens the selected real source function');
  await js(`(async()=>{var m=await import('./src/lua-visual-builder/model.js'),sem=await import('./src/lua-visual-builder/semantics.js'),p=b.getProject(),page=p.pages[0];var button={...m.component('Button',225,180),id:'v55extra',text:'V55 extra',w:90,h:25,hybridNative:true},destination=m.page('New native page');destination.hybridNative=true;destination.components.push({...m.component('Label',15,25),text:'NATIVE V55',hybridNative:true});page.components.push(button);p.pages.push(destination);sem.setEventActions(p,page.id+':v55extra:click',[{type:'navigate',page:destination.id}]);window.nativeDestination=destination.id;b.setProject(p);window.converted=b.generate();window.reopened=m.decodeProject(converted);})()`);
  must(await js(`reopened.pages.length===b.getProject().pages.length&&reopened.imported.semanticPatches.length===1&&reopened.pages[0].components.some(c=>c.id==='v55extra')`),'fixture '+i+' project round trip preserves edits, native component and event');
  fs.writeFileSync(path.join(qa,`generated-${i}.lua`),await js('converted'));
  await js('b.close()');
  await until('!!frame.contentWindow.TnsLuaLayoutFrame');
  await js(`window.r=await frame.contentWindow.TnsLuaLayoutFrame.start({code:converted,symbols,language:'en',capture:{maxFrames:60,maxOperations:40000}}).catch(e=>{throw new Error('Runtime start: '+String(e)+' '+e.message+' '+e.stack)})`);await pause(i===2?2600:250);
  must(await js(`r.getScreenText().includes('TEST55')&&!frame.contentDocument.querySelector('[role=alert]').textContent`),'fixture '+i+' edited Lua runs without error');
  await js(`r.sendEvent('mouseDown',[245,190]);r.sendEvent('mouseUp',[245,190]);`);await pause(50);
  must(await js(`r.getScreenText().includes('NATIVE V55')`),'fixture '+i+' new button executes its native navigation event');
  await js(`r.sendEvent('escapeKey')`);await pause(50);
  must(await js(`r.getScreenText().includes('TEST55')`),'fixture '+i+' Back restores original screen with source edits');
  await js(`frame.contentDocument.querySelector('canvas').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));`);await pause(100);
  result.nextScreen=await js(`r.getScreenText()`);must(['Loi Normale','droite','Table'][i]&&result.nextScreen.includes(['Loi','droite','Table'][i]),'fixture '+i+' reaches the original expected menu');
  await js(`r.close();frame.remove()`);
 }
 const presolve=[];
 const probas=fs.readFileSync(path.join(root,'release/qa/v53/doc0/script-0.lua'),'utf8');
 const probasSymbols=JSON.parse(fs.readFileSync(path.join(root,'release/qa/v53/doc0/symbols.json'),'utf8').replace(/^\uFEFF/,''));
 const diagnostic=`\n; do local values={} local oldPaint=on.paint local oldChar=on.charIn
 function on.charIn(c) if c=="~" then for _,expr in ipairs({"2+3","sqrt(4)","2^3","bad("}) do local input={value=expr} local ok=manualSolver:preSolve(input) table.insert(values,expr..":"..tostring(ok)..":"..input.value) end else if oldChar then oldChar(c) end end platform.window:invalidate() end
 function on.paint(gc) oldPaint(gc) gc:setColorRGB(0,0,0) for i,v in ipairs(values) do gc:drawString("CHECK:"..v,0,i*14,"top") end end end`;
 for(const code of [probas,fs.readFileSync(path.join(qa,'generated-0.lua'),'utf8')]){
  await js(`window.frame=document.createElement('iframe');frame.style='width:320px;height:212px';document.body.append(frame);frame.src='./web/lua-layout-frame.html'`);
  await until('!!frame.contentWindow.TnsLuaLayoutFrame');await js(`window.r=await frame.contentWindow.TnsLuaLayoutFrame.start({code:${JSON.stringify(code+diagnostic)},symbols:${JSON.stringify(probasSymbols)},language:'en',capture:{maxFrames:10,maxOperations:40000}})`);await pause(100);
  await js(`r.sendEvent('enterKey');r.sendEvent('charIn',['~'])`);await pause(100);
  const check=await js(`({text:r.captureScreen().operations.filter(o=>o.method==='drawString'&&String(o.args[0]).startsWith('CHECK:')).map(o=>o.args[0]),error:frame.contentDocument.querySelector('[role=alert]').textContent})`);
  must(!check.error,'ProbasMaster matched-sequence input diagnostic has no runtime error');presolve.push(check.text);await js(`r.close();frame.remove()`);
 }
 fs.writeFileSync(path.join(qa,'probas-validation.json'),JSON.stringify(presolve,null,2));
 must(JSON.stringify(presolve[0])===JSON.stringify(presolve[1]),'ProbasMaster original and edited input validation agree');
 must(presolve[0].some(v=>v==='CHECK:2+3:1:5')&&presolve[0].some(v=>v==='CHECK:sqrt(4):1:2')&&presolve[0].some(v=>v==='CHECK:2^3:1:8')&&presolve[0].some(v=>v==='CHECK:bad(:false:bad('),'ProbasMaster accepts numeric CAS expressions and rejects malformed input in its own validation');
 fs.writeFileSync(path.join(qa,'probas-validation.json'),JSON.stringify({success:true,original:presolve[0],converted:presolve[1]},null,2));
 const symbols=JSON.parse(fs.readFileSync(path.join(root,'release/qa/v53/doc1/symbols.json'),'utf8').replace(/^\uFEFF/,''));
 const programs=Object.entries(symbols.basicFunctions).map(([name,f])=>({name,source:f.body,parameters:f.params,documentType:f.documentType||'Prgm'}));
 const variables={...symbols.variables,...Object.fromEntries(Object.keys(symbols.variables).filter(k=>/^l[0-9]+$/.test(k)).map(k=>[k,false])),l111:true};
 await js(`await import('./web/prgm-preview.js');window.programs=${JSON.stringify(programs)};window.variables=${JSON.stringify(variables)};window.calc=TnsPrgmPreview.open({name:'supergeo',documentName:'SuperEspace',source:programs.find(p=>p.name.toLowerCase()==='supergeo').source},{programs,variables});await calc.submit('supergeo()');`);
 for(const value of [20,30,40,50,60,20]){await until(`!!document.querySelector('[data-request]:not([hidden])')`);await js(`document.querySelector('[data-input]').value='${value}';document.querySelector('[data-request]').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))`);await pause(50);}
 await until(`calc.getSnapshot().status==='done'`);
 const math=await js(`(()=>{const root=document.querySelector('[data-output]');return {matrices:root.querySelectorAll('mtable').length,rows:[...root.querySelectorAll('.prgm-preview-output-row')].map(row=>({height:row.getBoundingClientRect().height,text:row.textContent})),error:calc.getSnapshot().error};})()`);
 must(math.matrices>=7&&!math.error,'SuperEspace live output contains mathematical matrices');must(math.rows.some(r=>r.height>60),'matrix rows grow with three coordinates');
 fs.writeFileSync(path.join(qa,'superespace.png'),(await win.webContents.capturePage()).toPNG());
 // Finished program history must use the same renderer on reopen.
 await js(`window.saved=calc.getRows();calc.close();window.calc=TnsPrgmPreview.open({name:'',documentName:'SuperEspace'},{programs,variables,initialRows:saved,calculatorMode:true});void 0`);
 must(await js(`document.querySelectorAll('[data-previous-runs] mtable').length>=7`),'completed program history preserves typeset matrices');
 fs.writeFileSync(path.join(qa,'superespace-history.png'),(await win.webContents.capturePage()).toPNG());
 fs.writeFileSync(path.join(qa,'browser.json'),JSON.stringify({success:true,checks,fixtures,math,logs},null,2));
 }catch(error){fs.writeFileSync(path.join(qa,'browser.json'),JSON.stringify({success:false,error:error?.stack||(typeof error==='object'?JSON.stringify(error):String(error)),checks,fixtures,logs},null,2));process.exitCode=1;}
 finally{win?.destroy();server?.close();app.quit();}
});
