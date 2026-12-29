// Lazer-style component selection/drag preview for this browser HUD schema.
(() => {
 'use strict';
 function create({hud,onEnter,onExit,onTogglePause,onSeek,getPreview}){
  let active=false,selected=new Set(['score']),drag=null,raf=0,history=[],future=[],controlBefore=null;
  const root=document.createElement('section');root.id='layoutEditor';root.className='layout-editor hidden';root.setAttribute('aria-label','HUD 布局编辑器');
  root.innerHTML='<header class="layout-editor-toolbar"><div><b>组件布局编辑器</b><small id="layoutPreviewName"></small></div><nav><button id="layoutProps" type="button">属性</button><button id="layoutUndo" type="button">撤销</button><button id="layoutRedo" type="button">重做</button><button id="layoutPause" type="button">暂停预览 · Space</button><button id="layoutExit" type="button">完成并退出</button></nav></header><div id="layoutBlueprints"></div><aside id="layoutInspector"><h2>组件属性</h2><p>点击选中，拖动移动；右下角拖动缩放。Shift 多选／拖动时禁用吸附。</p><div id="layoutPropertyHost"></div><details><summary>全部组件</summary><div id="layoutComponentList"></div></details></aside><footer class="layout-editor-footer"><span id="layoutStatus"></span><div class="preview-position"><label for="layoutSeek">预览进度</label><input id="layoutSeek" type="range" min="0" max="100" step="0.1" value="0"><output id="layoutSeekValue">0.0%</output></div><small>Space 停帧／继续 · 方向键微调 · Ctrl+Z 撤销 · Esc 退出 · 预览循环且不记录成绩</small></footer>';
  document.body.append(root);const q=id=>root.querySelector('#'+id);const originals={parent:hud.panel.parentNode,next:hud.panel.nextSibling,open:hud.panel.open};
  const proxies=new Map(),rows=new Map();
  for(const base of window.ManiaHUD.defaults){
   const node=document.createElement('button');node.type='button';node.className='hud-blueprint';node.dataset.component=base.id;node.setAttribute('aria-label','选择并移动 '+base.label);node.innerHTML='<span>'+base.label+'</span><i class="blueprint-resize" aria-label="缩放"></i>';q('layoutBlueprints').append(node);proxies.set(base.id,node);
   const row=document.createElement('button');row.type='button';row.textContent=base.label;row.onclick=e=>choose(base.id,e.shiftKey);q('layoutComponentList').append(row);rows.set(base.id,row);
   node.onpointerdown=e=>begin(e,base.id,e.target.classList.contains('blueprint-resize'));
   node.onpointermove=move;node.onpointerup=end;node.onpointercancel=end;
  }
  const copy=()=>hud.exportLayout();
  function same(a,b){return JSON.stringify(a)===JSON.stringify(b);}
  function remember(before){if(!same(before,copy())){history.push(before);if(history.length>80)history.shift();future=[];}updateButtons();}
  hud.panel.addEventListener('hud-layout-change',event=>{
   if(active)remember(event.detail);
   controlBefore=null;
  });
  function updateButtons(){q('layoutUndo').disabled=!history.length;q('layoutRedo').disabled=!future.length;}
  function undo(){if(!history.length)return;future.push(copy());hud.importLayout(history.pop());updateButtons();}
  function redo(){if(!future.length)return;history.push(copy());hud.importLayout(future.pop());updateButtons();}
  function choose(id,multi=false){if(!multi)selected=new Set([id]);else if(selected.has(id)&&selected.size>1)selected.delete(id);else selected.add(id);hud.select(id);render();}
  function region(id){const a=hud.anchor(id);return{width:a.width,height:a.height};}
  function begin(event,id,resize){if(event.button!==0)return;event.preventDefault();event.stopPropagation();event.currentTarget.focus({preventScroll:true});if(!selected.has(id)||event.shiftKey)choose(id,event.shiftKey);if(!selected.has(id))return;const before=copy();drag={id,resize,startX:event.clientX,startY:event.clientY,before,initial:Object.fromEntries([...selected].map(key=>[key,hud.get(key)])),bounds:hud.bounds(id)};event.currentTarget.setPointerCapture(event.pointerId);}
  function move(event){if(!drag)return;event.preventDefault();let dx=event.clientX-drag.startX,dy=event.clientY-drag.startY;
   if(drag.resize){const value=drag.initial[drag.id].size*Math.max(.25,Math.min(4,1+(dx+dy)/Math.max(40,drag.bounds.width+drag.bounds.height)));for(const id of selected)hud.updateComponent(id,{size:value},{save:false});}
   else{
    if(!event.shiftKey){const a=hud.anchor(drag.id),initial=drag.initial[drag.id],r=region(drag.id);const originX=a.x+(initial.x-hud.get(drag.id).x)*r.width/100,originY=a.y+(initial.y-hud.get(drag.id).y)*r.height/100;for(const target of [0,innerWidth/2,innerWidth])if(Math.abs(originX+dx-target)<7)dx=target-originX;for(const target of [0,innerHeight/2,innerHeight])if(Math.abs(originY+dy-target)<7)dy=target-originY;}
    for(const id of selected){const initial=drag.initial[id],r=region(id);hud.updateComponent(id,{x:initial.x+dx/r.width*100,y:initial.y+dy/r.height*100},{save:false});}
   }render();
  }
  function end(){if(!drag)return;const before=drag.before;drag=null;hud.commit();remember(before);}
  function render(){if(!active)return;for(const[id,node]of proxies){const c=hud.get(id),bounds=hud.bounds(id);const min=8,w=Math.max(min,bounds.width),h=Math.max(min,bounds.height);node.style.left=bounds.left+'px';node.style.top=bounds.top+'px';node.style.width=w+'px';node.style.height=h+'px';node.classList.toggle('selected',selected.has(id));node.classList.toggle('component-hidden',!c.visible);rows.get(id).classList.toggle('selected',selected.has(id));}
   const state=getPreview();q('layoutPreviewName').textContent=state.label;q('layoutPause').textContent=state.paused?'继续预览 · Space':'暂停预览 · Space';q('layoutStatus').textContent=(state.paused?'已停帧':'循环预览')+' · 第 '+(state.loops+1)+' 轮';const seek=q('layoutSeek');if(!seek.matches(':active'))seek.value=state.progress;
   const shown=Number(seek.value).toFixed(1)+'%';
   if(q('layoutSeekValue').textContent!==shown){q('layoutSeekValue').textContent=shown;seek.style.setProperty('--range-pct',seek.value);}
  }
  function tick(){render();if(active)raf=requestAnimationFrame(tick);}
  q('layoutProps').onclick=()=>root.classList.toggle('inspector-open');
  q('layoutUndo').onclick=undo;q('layoutRedo').onclick=redo;q('layoutPause').onclick=onTogglePause;q('layoutSeek').onchange=()=>onSeek(Number(q('layoutSeek').value));q('layoutExit').onclick=()=>close();
  q('layoutInspector').addEventListener('focusin',()=>{controlBefore||=copy();});q('layoutInspector').addEventListener('pointerdown',()=>{controlBefore=copy();},true);q('layoutInspector').addEventListener('change',()=>{if(controlBefore){remember(controlBefore);controlBefore=null;}});
  async function open(){if(active)return;await onEnter();active=true;root.classList.remove('hidden');document.body.classList.add('layout-editing');q('layoutPropertyHost').append(hud.panel);hud.panel.open=true;hud.select([...selected][0]);history=[];future=[];updateButtons();tick();}
  function close(){if(!active)return;end();active=false;cancelAnimationFrame(raf);root.classList.add('hidden');document.body.classList.remove('layout-editing');originals.parent.insertBefore(hud.panel,originals.next?.parentNode===originals.parent?originals.next:null);hud.panel.open=originals.open;onExit();}
  function handleKey(event){if(!active)return false;if(event.target?.type==='range'&&event.code.startsWith('Arrow'))return false;const typing=event.target instanceof Element&&event.target.closest('input:not([type=range]):not([type=checkbox]),select,textarea,[contenteditable="true"]');if(typing&&!['Escape','Space'].includes(event.code))return false;
   if(event.code==='Escape'){event.preventDefault();close();return true;}
   if(event.code==='Space'){event.preventDefault();onTogglePause();return true;}
   if((event.ctrlKey||event.metaKey)&&event.code==='KeyZ'){event.preventDefault();event.shiftKey?redo():undo();return true;}
   if((event.ctrlKey||event.metaKey)&&event.code==='KeyY'){event.preventDefault();redo();return true;}
   if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.code)){event.preventDefault();const before=copy(),pixels=event.shiftKey?10:1;for(const id of selected){const c=hud.get(id),r=region(id);hud.updateComponent(id,{x:c.x+(event.code==='ArrowLeft'?-pixels:event.code==='ArrowRight'?pixels:0)/r.width*100,y:c.y+(event.code==='ArrowUp'?-pixels:event.code==='ArrowDown'?pixels:0)/r.height*100},{save:false});}hud.commit();remember(before);return true;}
   return false;
  }
  return Object.freeze({open,close,handleKey,get active(){return active;},get selected(){return [...selected];},render});
 }
 window.ManiaLayoutEditor=Object.freeze({create});
})();
