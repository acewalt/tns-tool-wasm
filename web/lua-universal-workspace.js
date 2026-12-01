import {findSyntaxNodeForOriginalRange,openUniversalLua,saveUniversalLua,compileLuaSyntaxGraph,nodeSockets,socketTypes,insertSyntaxNode,removeSyntaxNode,moveSyntaxNode,replaceSyntaxNode,duplicateSyntaxNode} from '../src/lua-visual-builder/lua-universal.js';

// Local draft only. The existing Builder commit function checks generated Lua,
// Design bindings, size limits and Undo/Redo when the user applies it.
export function mountUniversalWorkspace(host,{project,lang='en',onSave,onError,focusRange,callRange}){
 const t=(en,es,fr)=>lang==='es'?es:lang==='fr'?fr:en;
 let model;try{model=openUniversalLua(project);}catch(e){onError(e);return;}
 const modal=document.createElement('dialog');modal.className='lvb-structural-dialog lvb-universal-dialog';host.append(modal);
 const create=(tag,parent,label,cls)=>{const e=document.createElement(tag);if(label!==undefined)e.textContent=label;if(cls)e.className=cls;parent.append(e);return e;};
 const btn=(p,label,fn)=>{const e=create('button',p,label);e.type='button';e.onclick=()=>{try{fn();}catch(err){status.textContent=err.message;}};return e;};
 const selector=(p,values,value)=>{const e=create('select',p);for(const [id,label]of values){const o=create('option',e,label);o.value=id;}e.value=value||values[0]?.[0]||'';return e;};
 const labels={Chunk:'Program',AssignmentStatement:'Assign',LocalStatement:'Local',CallStatement:'Call',FunctionDeclaration:'Function / closure',ReturnStatement:'Return',IfStatement:'If / Elseif / Else',IfClause:'If',ElseifClause:'Elseif',ElseClause:'Else',WhileStatement:'While',RepeatStatement:'Repeat / Until',DoStatement:'Do',ForNumericStatement:'Numeric For',ForGenericStatement:'Generic For',BreakStatement:'Break',Identifier:'Identifier',StringLiteral:'String',NumericLiteral:'Number',BooleanLiteral:'Boolean',NilLiteral:'Nil',VarargLiteral:'Varargs (...)',BinaryExpression:'Binary operation',LogicalExpression:'Logical operation',UnaryExpression:'Unary operation',MemberExpression:'Member / method',IndexExpression:'Table index',CallExpression:'Function call',TableCallExpression:'Table call',StringCallExpression:'String call',TableConstructorExpression:'Table',TableKey:'Computed field',TableKeyString:'Named field',TableValue:'Array field'};
 const name=n=>labels[n.type]||n.type;
 const caption=n=>name(n)+(n.fields.name?' · '+n.fields.name:n.fields.literal!==undefined?' · '+String(n.fields.literal).slice(0,40):n.fields.operator?' · '+n.fields.operator:'')+(n.line?' · L'+n.line:'');
 const header=create('header',modal,undefined,'lvb-structural-header');create('b',header,t('Universal Lua 5.1 syntax editor','Editor universal de sintaxis Lua 5.1','Éditeur universel de syntaxe Lua 5.1'));
 create('p',modal,t('Every parsed construct is a typed node. Editing changes the Lua program, not a simulated runtime. Connections are grammar sockets; copying can repeat evaluation.','Cada construcción analizada es un nodo tipado. La edición cambia el programa Lua real. Las conexiones son sockets de gramática; copiar puede repetir una evaluación.','Chaque construction analysée est un nœud typé. Les connexions sont syntaxiques; copier peut répéter une évaluation.'));
 const tools=create('div',modal,undefined,'lvb-structural-tools'),search=create('input',tools);search.placeholder=t('Search nodes or line','Buscar nodos o línea','Chercher nœuds ou ligne');
 const crumb=create('div',modal,undefined,'lvb-structural-tools'),layout=create('div',modal,undefined,'lvb-universal-layout'),sidebar=create('aside',layout),editor=create('section',layout);
 const details=create('details',modal);create('summary',details,t('Generated Lua preview','Vista previa del Lua generado','Aperçu Lua généré'));const preview=create('pre',details);
 const status=create('p',modal,'','lvb-structural-status');status.setAttribute('role','status');const footer=create('footer',modal,undefined,'lvb-structural-tools');
 const initialFocus=focusRange?findSyntaxNodeForOriginalRange(model,focusRange)||findSyntaxNodeForOriginalRange(model,callRange):null;
 let focus=initialFocus||model.root,page=0,clipboard=null,dragId=null,apply;const socketPages=new Map();
 if(focusRange&&!initialFocus)create('p',modal,t('The original binding was structurally changed. Locate its current expression in the generated program.','El vínculo original cambió estructuralmente. Localiza su expresión actual en el programa generado.','Le lien original a changé. Retrouvez son expression dans le programme généré.'));
 const refresh=()=>{try{const code=compileLuaSyntaxGraph(model);preview.textContent=code;status.textContent=t('Lua syntax valid. Runtime behavior still needs testing.','Sintaxis Lua válida. El comportamiento requiere pruebas de ejecución.','Syntaxe Lua valide. Le comportement doit être testé.');apply.disabled=false;}catch(e){status.textContent=e.message;apply.disabled=true;}};
 const redraw=()=>{draw();refresh();};
 const select=id=>{if(!model.nodes[id])return;focus=id;draw();};
 const typeOptions=role=>socketTypes(role).map(k=>[k,labels[k]||k]);
 const change=(fn)=>{fn();redraw();};
 function draw(){
  crumb.replaceChildren();sidebar.replaceChildren();editor.replaceChildren();
  if(!model.nodes[focus])focus=model.root;
  const n=model.nodes[focus],chain=[];let cur=n;while(cur){chain.unshift(cur);cur=model.nodes[cur.parent];}
  for(const item of chain)btn(crumb,caption(item),()=>select(item.id));
  create('small',sidebar,Object.keys(model.nodes).length+' '+t('nodes','nodos','nœuds'));
  const q=search.value.trim().toLowerCase(),line=/^l?(\d+)$/.exec(q);
  const list=Object.values(model.nodes).filter(x=>!q||(line?x.line===Number(line[1]):caption(x).toLowerCase().includes(q)));
  const max=Math.max(0,Math.ceil(list.length/60)-1);page=Math.max(0,Math.min(max,page));
  const nav=create('div',sidebar,undefined,'lvb-structural-tools');btn(nav,'‹',()=>{page--;draw();}).disabled=page===0;create('small',nav,(page+1)+' / '+(max+1));btn(nav,'›',()=>{page++;draw();}).disabled=page===max;
  for(const x of list.slice(page*60,(page+1)*60)){const b=btn(sidebar,caption(x),()=>select(x.id));b.className=x.id===focus?'is-selected':'';if(x.parent){b.draggable=true;b.ondragstart=e=>{dragId=x.id;e.dataTransfer.setData('text/plain',x.id);e.dataTransfer.effectAllowed='copy';};b.ondragend=()=>dragId=null;}}
  const top=create('header',editor,undefined,'lvb-structural-tools');create('b',top,caption(n));
  if(n.parent){btn(top,t('Copy node','Copiar nodo','Copier nœud'),()=>{clipboard=n.id;draw();});const parent=model.nodes[n.parent],s=nodeSockets(parent).find(s=>s.name===n.socket);const types=selector(top,typeOptions(s.role),n.type);btn(top,t('Replace','Reemplazar','Remplacer'),()=>change(()=>{focus=replaceSyntaxNode(model,n.id,types.value);}));}
  if(clipboard&&model.nodes[clipboard])create('small',top,t('Copied: ','Copiado: ','Copié : ')+caption(model.nodes[clipboard]));
  for(const [key,value]of Object.entries(n.fields)){
   const row=create('label',editor,key+' ', 'lvb-universal-field');
   if(typeof value==='boolean'){const e=create('input',row);e.type='checkbox';e.checked=value;e.onchange=()=>{n.fields[key]=e.checked;refresh();};}
   else if(key==='operator'||key==='indexer'){const values=key==='indexer'?['.',':']:n.type==='UnaryExpression'?['-','not','#']:['+','-','*','/','%','^','..','==','~=','<','>','<=','>=','and','or'];const e=selector(row,values.map(v=>[v,v]),value);e.onchange=()=>{n.fields[key]=e.value;refresh();};}
   else {const e=create('input',row);e.value=value;e.onchange=()=>{n.fields[key]=e.value;refresh();};}
  }
  if(socketTypes('expression').includes(n.type)&&n.parent){const parent=model.nodes[n.parent],s=nodeSockets(parent).find(s=>s.name===n.socket);if(['expression','prefix','callee'].includes(s.role.replace(/\[\]|\?$/g,''))){const row=create('label',editor,t('Explicit parentheses (single result)','Paréntesis explícitos (un resultado)','Parenthèses explicites (un résultat)'),'lvb-universal-field');const e=create('input',row);e.type='checkbox';e.checked=n.grouped;e.onchange=()=>{n.grouped=e.checked;refresh();};}}
  for(const s of nodeSockets(n)){
   const group=create('article',editor,undefined,'lvb-structural-node');group.dataset.syntaxSocket=n.id+':'+s.name;create('b',group,s.name+' · '+s.role);
   group.ondragover=e=>{if(dragId&&model.nodes[dragId]&&socketTypes(s.role).includes(model.nodes[dragId].type)){e.preventDefault();e.dataTransfer.dropEffect='copy';group.classList.add('is-drop-target');}};
   group.ondragleave=()=>group.classList.remove('is-drop-target');group.ondrop=e=>{e.preventDefault();group.classList.remove('is-drop-target');const id=dragId;dragId=null;if(!id)return;try{duplicateSyntaxNode(model,id,n.id,s.name);redraw();}catch(err){status.textContent=err.message;}};
   const v=n.slots[s.name],ids=s.list?v:v?[v]:[],key=n.id+':'+s.name,maxPage=Math.max(0,Math.ceil(ids.length/40)-1),sp=Math.min(maxPage,socketPages.get(key)||0);socketPages.set(key,sp);
   if(maxPage){const nav=create('div',group,undefined,'lvb-structural-tools');btn(nav,'‹',()=>{socketPages.set(key,sp-1);draw();}).disabled=sp===0;create('small',nav,(sp+1)+' / '+(maxPage+1)+' · '+ids.length);btn(nav,'›',()=>{socketPages.set(key,sp+1);draw();}).disabled=sp===maxPage;}
   for(let i=sp*40;i<Math.min(ids.length,(sp+1)*40);i++){
    const id=ids[i],child=model.nodes[id],row=create('div',group,undefined,'lvb-structural-tools');
    const childButton=btn(row,'● '+caption(child),()=>select(id));childButton.draggable=true;childButton.ondragstart=e=>{dragId=id;e.dataTransfer.setData('text/plain',id);e.dataTransfer.effectAllowed='copy';};childButton.ondragend=()=>dragId=null;
    if(s.list){btn(row,'↑',()=>change(()=>moveSyntaxNode(model,id,-1))).disabled=i===0;btn(row,'↓',()=>change(()=>moveSyntaxNode(model,id,1))).disabled=i===ids.length-1;}
    if(s.list||s.optional)btn(row,'×',()=>change(()=>removeSyntaxNode(model,id)));
   }
   const bar=create('div',group,undefined,'lvb-structural-tools'),types=selector(bar,typeOptions(s.role));
   btn(bar,s.list?t('Add socket node','Añadir nodo','Ajouter nœud'):v?t('Replace socket','Reemplazar socket','Remplacer connexion'):t('Connect node','Conectar nodo','Connecter nœud'),()=>change(()=>{insertSyntaxNode(model,n.id,s.name,types.value);if(s.list)socketPages.set(key,Math.floor((n.slots[s.name].length-1)/40));}));
   if(clipboard&&model.nodes[clipboard]&&socketTypes(s.role).includes(model.nodes[clipboard].type))btn(bar,t('Connect copy','Conectar copia','Connecter copie'),()=>change(()=>duplicateSyntaxNode(model,clipboard,n.id,s.name)));
  }
  if(n.start!==null&&n.end!==null){const d=create('details',editor);create('summary',d,t('Original fragment','Fragmento original','Fragment original'));create('pre',d,model.source.slice(n.start,n.end));}
 }
 const close=()=>{if(modal.open)modal.close();modal.remove();};
 modal.addEventListener('cancel',e=>{e.preventDefault();close();});btn(footer,t('Cancel','Cancelar','Annuler'),close);
 apply=btn(footer,t('Apply to project','Aplicar al proyecto','Appliquer au projet'),()=>{
  const before=project.imported.semanticPatches;try{saveUniversalLua(project,model);onSave();close();}catch(e){project.imported.semanticPatches=before;onError(e);throw e;}
 });apply.className='primary';search.oninput=()=>{page=0;draw();};redraw();modal.showModal();return {modal,model};
}
