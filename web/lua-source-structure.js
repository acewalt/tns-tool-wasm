import {openBlockDraft,openExpressionDraft,openSourceStructure,previewSourceStructure,saveSourceStructure,resetSourceStructure,expressionNodeTypes,binaryOperators,unaryOperators,statementTypes,addExpressionNode,connectExpression,removeExpressionNode,pruneExpressionNodes,addStatement} from '../src/lua-visual-builder/source-structure.js';

export function mountStructuralEditor(host,{project,target,lang='en',onSave,onError,expressionSource,blockSource,scalarContext=false,onApplyExpression}){
 const t=(en,es,fr)=>lang==='es'?es:lang==='fr'?fr:en;
 const nested=expressionSource!==undefined||blockSource!==undefined;
 let draft;try{draft=blockSource!==undefined?openBlockDraft(blockSource):nested?openExpressionDraft(expressionSource,{scalarContext}):openSourceStructure(project,target);}catch(e){onError(e);return;}
 host.querySelector('.lvb-structural-dialog')?.remove();
 const dialog=document.createElement('dialog');dialog.className='lvb-structural-dialog';host.append(dialog);
 const create=(tag,parent,text,cls)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;parent.append(el);return el;};
 const button=(parent,label,action)=>{const b=create('button',parent,label);b.type='button';b.onclick=()=>{try{action();}catch(e){status.textContent=e.message;}};return b;};
 const select=(parent,choices,value,change)=>{const el=create('select',parent);for(const [id,label]of choices){const opt=create('option',el,label);opt.value=id;}el.value=value??'';el.onchange=()=>{try{change(el.value);}catch(e){status.textContent=e.message;}};return el;};
 const field=(parent,label,value,change,multiline=false)=>{const row=create('label',parent,label);const el=create(multiline?'textarea':'input',row);el.value=value??'';el.oninput=()=>{change(el.value);refresh();};return el;};
 const names={number:t('Number','Número','Nombre'),text:t('Text','Texto','Texte'),boolean:t('Boolean','Booleano','Booléen'),nil:'Nil',variable:t('Variable','Variable','Variable'),binary:t('Binary operation','Operación binaria','Opération binaire'),unary:t('Unary operation','Operación unaria','Opération unaire'),call:t('Function call','Llamada a función','Appel de fonction'),retained:t('Preserved Lua','Lua conservado','Lua conservé'),index:t('Table index','Índice de tabla','Index de table'),member:t('Table property','Propiedad de tabla','Propriété de table'),local:t('Declare local','Declarar local','Déclarer local'),assign:t('Assign','Asignar','Affecter'),return:t('Return','Retornar','Retour'),if:'If',while:'While',do:'Do',break:'Break',for:'For',repeat:'Repeat / Until'};
 const title=create('header',dialog,undefined,'lvb-structural-header');create('b',title,t('Edit Lua structure','Editar estructura Lua','Modifier la structure Lua'));create('span',title,nested?(draft.kind==='block'?t('Nested block','Bloque anidado','Bloc imbriqué'):t('Statement expression','Expresión de instrucción','Expression d’instruction')):target.label);
 const intro=create('p',dialog,draft.kind==='expression'?t('Connect expression outputs to input sockets and choose the result. Each output can be used once; this preserves evaluation count.','Conecta las salidas de expresiones a los sockets de entrada y elige el resultado. Cada salida se usa una vez para conservar el número de evaluaciones.','Reliez les sorties aux entrées et choisissez le résultat. Chaque sortie est utilisée une seule fois.'):t('Add, remove or reorder statements in this region. Preserved Lua remains executable. Changing order can change scope and behavior.','Añade, elimina o reordena instrucciones de esta región. El Lua conservado sigue siendo ejecutable. Cambiar el orden puede cambiar el ámbito y el comportamiento.','Ajoutez, supprimez ou réordonnez les instructions. Le Lua conservé reste exécutable. L’ordre peut modifier la portée et le comportement.'));
 if(draft.foldedEdits>0)create('p',dialog,t('Earlier edits in this region are included. Resetting the saved region also restores those edits to the original Lua.','Se incluyen ediciones anteriores de esta región. Restaurar la región guardada también devuelve esas ediciones al Lua original.','Les modifications précédentes sont incluses. Réinitialiser la région restaure aussi ces modifications au Lua original.'));
 const toolbar=create('div',dialog,undefined,'lvb-structural-tools'),cards=create('div',dialog,undefined,'lvb-structural-cards');let page=0,dragNode=null;
 const previewLabel=create('details',dialog);previewLabel.open=true;create('summary',previewLabel,t('Generated Lua for this region','Lua generado de esta región','Lua généré pour cette région'));const preview=create('pre',previewLabel);
 const status=create('p',dialog,'','lvb-structural-status');status.setAttribute('role','status');
 const footer=create('footer',dialog,undefined,'lvb-structural-tools');
 let apply;
 function refresh(){
  try{preview.textContent=previewSourceStructure(draft);status.textContent=t('Region syntax valid. Applying also checks the entire original program and existing Design edits.','Sintaxis de la región válida. Al aplicar también se comprueba el programa completo y las ediciones de Design.','Syntaxe de la région valide. L’application vérifie aussi le programme complet et les modifications Design.');if(apply)apply.disabled=false;}
  catch(e){status.textContent=e.message;if(apply)apply.disabled=true;}
 }
 const rerender=()=>{draw();refresh();};
 const options=()=>[['',t('Not connected','Sin conectar','Non connecté')],...draft.nodes.map(n=>[n.id,n.id+' · '+(names[n.type]||n.type)+(n.value?' · '+String(n.value).slice(0,50):'')])];
 function draw(){
  toolbar.replaceChildren();cards.replaceChildren();dragNode=null;
  if(draft.kind==='expression'){
   const type=select(toolbar,expressionNodeTypes.map(n=>[n,names[n]]),'number',()=>{});
   button(toolbar,t('Add node','Añadir nodo','Ajouter un nœud'),()=>{addExpressionNode(draft,type.value);rerender();});
   const result=create('label',toolbar,t('Result socket','Socket resultado','Sortie résultat'));select(result,options(),draft.root,id=>{draft.root=id;rerender();});
   button(toolbar,t('Remove unused','Quitar nodos sin uso','Supprimer les nœuds inutilisés'),()=>{pruneExpressionNodes(draft);rerender();});
   const pageSize=40,pages=Math.max(0,Math.ceil(draft.nodes.length/pageSize)-1);page=Math.max(0,Math.min(page,pages));
   button(toolbar,'‹',()=>{page--;rerender();}).disabled=page===0;create('span',toolbar,(page+1)+' / '+(pages+1));button(toolbar,'›',()=>{page++;rerender();}).disabled=page===pages;
   for(const n of draft.nodes.slice(page*pageSize,(page+1)*pageSize)){
    const card=create('article',cards,undefined,'lvb-structural-node');card.dataset.expressionNode=n.id;
    const h=create('header',card,undefined,'lvb-structural-tools');create('b',h,n.id+' · '+names[n.type]);if(n.id===draft.root)create('small',h,t('RESULT','RESULTADO','RÉSULTAT'));
    button(h,'×',()=>{removeExpressionNode(draft,n.id);rerender();}).setAttribute('aria-label',t('Remove node','Eliminar nodo','Supprimer le nœud'));
    if(n.type==='binary'||n.type==='unary'||n.type==='boolean'){const ops=n.type==='binary'?binaryOperators:n.type==='unary'?unaryOperators:['true','false'];select(card,ops.map(o=>[o,o]),n.value,v=>{n.value=v;refresh();});}
    else if(n.type==='retained'){create('pre',card,n.value);}
    else if(!['nil','index'].includes(n.type))field(card,n.type==='call'?t('Function name','Nombre de función','Nom de fonction'):t('Value','Valor','Valeur'),n.value,v=>n.value=v,n.type==='text');
    if(n.type==='call'){const count=create('label',card,t('Arguments','Argumentos','Arguments'));select(count,Array.from({length:9},(_,i)=>[String(i),String(i)]),String(n.inputs.length),v=>{const length=Number(v);n.inputs=Array.from({length},(_,i)=>n.inputs[i]||'');rerender();});}
    n.inputs.forEach((from,i)=>{
     const socket=create('label',card,(n.type==='binary'?['A','B'][i]:n.type==='index'?[t('Table','Tabla','Table'),t('Index','Índice','Index')][i]:t('Input','Entrada','Entrée')+' '+(i+1))+' ← ');
     socket.dataset.inputSocket=n.id+':'+i;
     socket.ondragover=e=>{if(dragNode){e.preventDefault();e.dataTransfer.dropEffect='link';}};
     socket.ondrop=e=>{e.preventDefault();const from=dragNode;dragNode=null;if(!from)return;try{connectExpression(draft,n.id,i,from);rerender();}catch(err){status.textContent=err.message;}};
     const choices=options().filter(([id])=>id!==n.id);const input=select(socket,choices,from,v=>{try{connectExpression(draft,n.id,i,v);rerender();}catch(e){input.value=n.inputs[i];throw e;}});
    });
    const output=create('small',card,t('Output','Salida','Sortie')+' → '+n.id);output.dataset.dragOutput=n.id;output.draggable=true;output.ondragstart=e=>{dragNode=n.id;e.dataTransfer.setData('text/plain',n.id);e.dataTransfer.effectAllowed='link';};output.ondragend=()=>{dragNode=null;};
   }
  }else{
   const type=select(toolbar,statementTypes.map(n=>[n,names[n]]),'assign',()=>{});
   button(toolbar,t('Add statement','Añadir instrucción','Ajouter une instruction'),()=>{addStatement(draft,type.value);rerender();});
   const pageSize=40,pages=Math.max(0,Math.ceil(draft.items.length/pageSize)-1);page=Math.max(0,Math.min(page,pages));
   button(toolbar,'‹',()=>{page--;rerender();}).disabled=page===0;create('span',toolbar,(page+1)+' / '+(pages+1));button(toolbar,'›',()=>{page++;rerender();}).disabled=page===pages;
   for(let i=page*pageSize;i<Math.min(draft.items.length,(page+1)*pageSize);i++){
    const n=draft.items[i],card=create('article',cards,undefined,'lvb-structural-node');card.dataset.statementNode=n.id;
    const h=create('header',card,undefined,'lvb-structural-tools');create('b',h,(i+1)+'. '+names[n.type]);
    button(h,'↑',()=>{[draft.items[i-1],draft.items[i]]=[draft.items[i],draft.items[i-1]];rerender();}).disabled=i===0;
    button(h,'↓',()=>{[draft.items[i+1],draft.items[i]]=[draft.items[i],draft.items[i+1]];rerender();}).disabled=i===draft.items.length-1;
    button(h,'×',()=>{draft.items.splice(i,1);rerender();}).setAttribute('aria-label',t('Remove statement','Eliminar instrucción','Supprimer l’instruction'));
    if(n.type==='retained')create('pre',card,n.code);
    else {
     if(['local','assign','call','for'].includes(n.type))field(card,t('Name','Nombre','Nom'),n.name,v=>n.name=v);
     if(['local','assign','return','call','if','while','repeat'].includes(n.type)){
      field(card,t('Expression','Expresión','Expression'),n.expression,v=>n.expression=v,true);
      button(card,t('Edit expression nodes','Editar nodos de expresión','Modifier les nœuds d’expression'),()=>mountStructuralEditor(dialog,{lang,expressionSource:n.expression,scalarContext:['local','assign','if','while','repeat'].includes(n.type),onApplyExpression:code=>{n.expression=code;rerender();},onError:e=>{status.textContent=e.message;}}));
     }
     if(n.type==='for')for(const [prop,label]of [['from',t('Start','Inicio','Début')],['to',t('End','Fin','Fin')],['step',t('Step (optional)','Paso (opcional)','Pas (facultatif)')]]){
      field(card,label,n[prop],v=>n[prop]=v);button(card,label+' · '+t('Nodes','Nodos','Nœuds'),()=>mountStructuralEditor(dialog,{lang,expressionSource:n[prop]||'1',scalarContext:true,onApplyExpression:code=>{n[prop]=code;rerender();},onError:e=>{status.textContent=e.message;}}));}
     if(['if','while','do','for','repeat'].includes(n.type)){
      field(card,t('Body (Lua)','Cuerpo (Lua)','Corps (Lua)'),n.body,v=>n.body=v,true);
      button(card,t('Edit body nodes','Editar nodos del cuerpo','Modifier les nœuds du corps'),()=>mountStructuralEditor(dialog,{lang,blockSource:n.body,onApplyExpression:code=>{n.body=code;rerender();},onError:e=>{status.textContent=e.message;}}));
     }
    }
    button(card,t('Insert before','Insertar antes','Insérer avant'),()=>{addStatement(draft,type.value,i);rerender();});
    button(card,t('Insert after','Insertar después','Insérer après'),()=>{addStatement(draft,type.value,i+1);rerender();});
   }
  }
 }
 const close=()=>{if(dialog.open)dialog.close();dialog.remove();};
 dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
 button(footer,t('Cancel','Cancelar','Annuler'),close);
 if(!nested)button(footer,t('Reset region','Restaurar región','Réinitialiser la région'),()=>{
  const before=project.imported.semanticPatches;
  if(!globalThis.confirm(t('Restore the original Lua for this region, including folded edits?','¿Restaurar el Lua original de esta región, incluidas las ediciones acumuladas?','Restaurer le Lua original de cette région, modifications incluses ?')))return;
  try{if(resetSourceStructure(project,target))onSave();close();}catch(e){project.imported.semanticPatches=before;onError(e);throw e;}
 });
 apply=button(footer,t('Apply structure','Aplicar estructura','Appliquer la structure'),()=>{
  if(nested){const code=previewSourceStructure(draft);close();onApplyExpression(code);return;}
  const before=project.imported.semanticPatches;
  try{saveSourceStructure(project,draft);onSave();close();}catch(e){project.imported.semanticPatches=before;onError(e);throw e;}
 });apply.className='primary';draw();refresh();dialog.showModal();
 return {dialog,draft};
}
