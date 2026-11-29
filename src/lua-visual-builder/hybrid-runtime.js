import {luaValue,luaString as q} from './expressions.js';

// Compose a private Builder runtime with existing callbacks. Original callbacks
// are never evaluated by a JS substitute and never called twice for an event.
export function composeHybridLua(source,project,compileNative){
 const native=JSON.parse(JSON.stringify(project));delete native.imported;
 const observed=new Set(project.pages.filter(p=>p.captureFrame||p.sourceState).map(p=>p.id));
 native.graphs=Object.fromEntries(Object.entries(native.graphs||{}).filter(([,g])=>!g.imported));
 for(const p of native.pages){p.components=p.components.filter(c=>c.hybridNative);delete p.captureFrame;delete p.captureThumbnail;}
 const active=native.pages.some(p=>p.components.length||Object.values(p.events||{}).some(a=>a.length))||Object.values(native.events||{}).some(a=>a.length)||Object.keys(native.graphs).length;
 if(!active)return source;
 const anchorPages=project.pages.filter(p=>observed.has(p.id)).map(p=>({id:p.id,texts:[...new Set(p.components.filter(c=>c.type==='Label'&&c.text.length>2).map(c=>c.text))]}));
 let code=compileNative(native,{metadata:false});code=code.replace('timer.start(0.05)','-- Original timer cadence is retained');
 // All Builder globals are lexical to this closure. The original API level and
 // its timer are retained, rather than being reset by the generated runtime.
 code=code.replace('platform.apilevel = "2.0"','-- Retain source API level');
 const prefix=String.raw`local __tnsV55Editors={}
local __tnsV55Factory=D2Editor and D2Editor.newRichText
if __tnsV55Factory then D2Editor.newRichText=function(...) local e=__tnsV55Factory(...) table.insert(__tnsV55Editors,e) return e end end
`;
 return prefix+source+'\n\n-- TNS Builder: native overlay / original Lua composition\n; (function()\nlocal originalOn=on\nlocal original={}\nfor k,v in pairs(originalOn) do original[k]=v end\nlocal on={}\nlocal VB\nlocal D2Editor=setmetatable({newRichText=__tnsV55Factory},{__index=D2Editor})\n'+code+String.raw`
local nativeOn=on
local observed=`+luaValue(Object.fromEntries([...observed].map(id=>[id,true])))+String.raw`
local anchors=`+luaValue(anchorPages)+String.raw`
local currentOriginal=`+q([...observed][0]||project.startPage)+String.raw`
local originalGo=VB.go
local originalBack=VB.back
local mouseOwned=false
local hiddenEditors={}
local function editorsVisible(visible)
 for _,e in ipairs(__tnsV55Editors) do
  if visible then if hiddenEditors[e]~=nil then e:setVisible(hiddenEditors[e]) hiddenEditors[e]=nil end
  else if hiddenEditors[e]==nil then hiddenEditors[e]=e:isVisible() end e:setVisible(false) e:setFocus(false) end
 end
end
function VB.readOriginal(name) return _G[name] end
function VB.writeOriginal(name,value) _G[name]=value end
local function proxy(gc,texts)
 return setmetatable({}, {__index=function(_,key)
  return function(_,...) if key=="drawString" then texts[tostring((...))]=true end return gc[key](gc,...) end
 end})
end
local function detect(texts)
 local best=currentOriginal local score=0
 for _,p in ipairs(anchors) do local match=0 local total=0
  for _,s in ipairs(p.texts) do total=total+1 if texts[s] then match=match+1 end end
  if match>0 then local ratio=match/math.max(1,total) if ratio>score then best=p.id score=ratio end end
 end
 return best
end
function VB.go(id)
 if observed[id] and id~=currentOriginal then error("An observed screen is not a callable destination; replay its original event or open a native page") end
 return originalGo(id)
end
function VB.back() return originalBack() end
local function paint(gc)
 if observed[VB.current] then
  editorsVisible(true)
  local texts={}
  if original.paint then original.paint(proxy(gc,texts)) end
  local id=detect(texts)
  if id~=currentOriginal then currentOriginal=id VB.changePage(id) end
  local p=VB.pages[VB.current]
  if p then for _,c in ipairs(p.components) do VB.draw(gc,c,platform.window:width()/320,platform.window:height()/212) end end
 else editorsVisible(false) nativeOn.paint(gc) end
end
originalOn.paint=paint
local function dispatch(name,...)
 local own=not observed[VB.current]
 if name=="mouseDown" then
  local x,y=... local hit=VB.hit(x*320/platform.window:width(),y*212/platform.window:height())
  if hit and not ({Input=true,Button=true,Checkbox=true,Radio=true,Slider=true,Dropdown=true})[hit.type] and not VB.handlers[VB.current..":"..hit.id..":click"] then hit=nil end
  own=own or hit~=nil mouseOwned=own
  if not own then VB.focus=nil VB.focusPage=nil end
 elseif name=="mouseMove" or name=="mouseUp" then own=own or mouseOwned
 elseif name=="tabKey" then own=own or #VB.pages[VB.current].components>0
 elseif name=="escapeKey" and #VB.history>0 then own=true
 elseif name~="timer" and name~="resize" then own=own or VB.focused()~=nil end
 if name=="timer" then
  if original.timer then original.timer(...) end
  if nativeOn.timer then nativeOn.timer(...) end
 elseif own then if nativeOn[name] then nativeOn[name](...) end
 else if original[name] then original[name](...) end end
 if name=="mouseUp" then mouseOwned=false end
end
for _,name in ipairs({"mouseDown","mouseMove","mouseUp","tabKey","charIn","enterKey","escapeKey","backspaceKey","arrowKey","arrowUp","arrowDown","arrowLeft","arrowRight","resize","timer"}) do
 local event=name originalOn[event]=function(...) return dispatch(event,...) end
end
_G.__tnsHybrid={runtime=VB,original=original,screen=function() return currentOriginal end}
end)()
`;
}
