/* Original menu illustration and presentation helpers. No clock, input routing or score changes. */
(() => {
'use strict';
function paintLake(canvas){
  // A fixed seed keeps the same skyline across reloads. This is a single raster pass.
  const g=canvas.getContext('2d');
  if(!g)return;
  const w=canvas.width=1800,h=canvas.height=920,water=652,mx=1340,my=322;
  let seed=14567;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  function stops(gradient,colors){
    colors.forEach((c,i)=>gradient.addColorStop(i/(colors.length-1),c));
    return gradient;
  }
  const sky=stops(g.createLinearGradient(0,0,0,water),['#101633','#293472','#5265ae','#b584b7','#ffc6ab']);
  g.fillStyle=sky;g.fillRect(0,0,w,water);
  function glow(x,y,r,color){
    const light=g.createRadialGradient(x,y,0,x,y,r);
    light.addColorStop(0,color);light.addColorStop(1,'transparent');
    g.fillStyle=light;g.fillRect(x-r,y-r,r*2,r*2);
  }
  glow(870,260,700,'#43badd76');
  glow(mx,my,490,'#ffacbba8');
  glow(mx,my,185,'#ffdeb3b8');
  for(let i=0;i<850;i++){
    const x=rand()*w,y=rand()*570,r=rand()**4*1.8+.38;
    g.fillStyle='rgba(239,250,255,'+((1-y/600)*rand())+')';
    g.fillRect(x,y,r,r);
    if(i%34===1){g.fillRect(x-4,y,9,.8);g.fillRect(x,y-4,.8,9);glow(x,y,14,'#95e7ff88');}
  }
  for(const [x,y,len] of [[950,229,250],[1102,168,110],[1560,126,170]]){
    const streak=g.createLinearGradient(x,y,x+len,y-len*.48);
    streak.addColorStop(0,'#eeffff');streak.addColorStop(1,'#d4fbff00');
    g.fillStyle=streak;g.beginPath();g.moveTo(x,y);g.lineTo(x+len,y-len*.48);g.lineTo(x+3,y+1.8);g.fill();glow(x,y,16,'#bcffffa6');
  }
  g.fillStyle=stops(g.createLinearGradient(mx,my-77,mx,my+77),['#fffce6','#ffdda9']);
  g.beginPath();g.arc(mx,my,77,0,Math.PI*2);g.fill();
  for(let i=0;i<75;i++){
    const x=rand()*w,y=320+rand()*260,len=rand()*260+40;
    g.fillStyle=stops(g.createLinearGradient(x,y,x+len,y),['#ffe2cd00','#ffc4b948','#ffe2cd00']);
    g.save();g.translate(x,y);g.rotate(-.075);g.translate(-x,-y);
    g.fillRect(x,y,len,1+rand()**3*6);g.restore();
  }
  function pine(x,y,height){
    g.beginPath();g.moveTo(x,y-height);
    for(let i=1;i<=9;i++){
      g.lineTo(x+height*(.014*i+rand()*.041),y-height+height*i/9);
      g.lineTo(x+height*.005*i,y-height+height*i/9-3);
    }
    g.lineTo(x,y+height*.12);
    for(let i=9;i>=1;i--){
      g.lineTo(x-height*(.014*i+rand()*.041),y-height+height*i/9);
      g.lineTo(x-height*.005*i,y-height+height*(i-1)/9);
    }
    g.closePath();g.fill();
  }
  function ridge(points,color,jitter,trees=0){
    const line=[];
    function segment(x,y,u,v,j){
      if(u-x<4){line.push([x,y]);return;}
      const a=(x+u)/2,b=(y+v)/2+(rand()-.5)*j;
      segment(x,y,a,b,j*.57);segment(a,b,u,v,j*.57);
    }
    for(let i=1;i<points.length;i++)segment(...points[i-1],...points[i],jitter);
    line.push(points.at(-1));g.fillStyle=color;g.beginPath();g.moveTo(0,water);
    for(const [x,y] of line)g.lineTo(x,y);
    g.lineTo(w,water);g.closePath();g.fill();
    if(trees)for(const [x,y] of line)if(y<water-3)pine(x,y+3,(.2+rand()**2)*trees);
  }
  ridge([[0,125],[410,282],[600,386],[765,310],[990,475],[1136,372],[1260,494],[1390,445],[1490,484],[1740,301],[1800,341]],'#70649a',64);
  ridge([[0,285],[790,488],[951,437],[1090,510],[1200,455],[1326,555],[1555,419],[1722,470],[1800,391]],'#484e87',62);
  ridge([[0,457],[620,388],[970,542],[1050,520],[1300,610],[1480,536],[1650,496],[1800,385]],'#273865',39,12);
  ridge([[0,282],[580,402],[943,592],[1290,646],[1540,583],[1800,440]],'#172a50',25,27);
  for(let i=0;i<130;i++){
    const x=910+rand()*720,y=water-rand()**2*14-4;
    g.fillStyle=rand()>.5?'#ffda93':'#ffd9cc';g.fillRect(x,y,rand()*4,2);
    glow(x,y,10,'#ffbe7960');
  }
  g.fillStyle=stops(g.createLinearGradient(0,water,0,h),['#b189af','#525684','#202d5b','#131f3c']);
  g.fillRect(0,water,w,h-water);
  for(let i=0;i<4000;i++){
    const y=rand()*(h-water),x=rand()*w;
    const near=Math.abs(x-mx)<(rand()*(55+y*.45));
    g.fillStyle=near?'#ffe2b57a':(rand()>.5?'#171e503e':'#f9c5df30');
    g.fillRect(x,water+y,rand()*(18+y/9),rand()*2+.4);
  }
  function headland(x0,x1,base,side){
    for(let i=0;i<480;i++){
      const k=rand(),x=x0+(x1-x0)*k,y=base+side*k;
      g.fillStyle='#0c192e';g.fillRect(x,y,32,Math.max(2,h-y));
      pine(x,y+4,10+rand()**2*(k**2*210+12));
    }
  }
  headland(1060,0,795,-275);headland(1445,1800,915,-261);
  g.fillStyle='#081123';
  for(let x=1620;x<1830;x+=18)pine(x,930,80+rand()*(x-1550)*2.1);
  // Grain softens the gradient in the dusk sky without a repeating image tile.
  const frame=g.getImageData(0,0,w,h),px=frame.data;
  for(let i=0;i<px.length;i+=4){
    const n=(rand()-.5)*7;px[i]+=n;px[i+1]+=n;px[i+2]+=n;
  }
  g.putImageData(frame,0,0);
}
// Keep the formatted output separate from the draft. A clock tick, skin change or
// volume update can refresh the output without replacing text under the cursor.
function bindNumericValues(refreshFill){
  const percentRatios=new Set(['masterVolume','musicVolume','hitsoundVolume','glowHeight']);
  const get=id=>document.getElementById(id);
  const status=document.createElement('span');
  status.className='number-notice';status.setAttribute('role','status');status.hidden=true;
  let noticeTimer;
  function notify(row,text){
    row.append(status);status.hidden=false;status.textContent=text;
    clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>{status.hidden=true;},2300);
  }
  for(const slider of document.querySelectorAll('.visual-setting input[type=range],#layoutSeek')){
    const out=get(slider.id+'Value');
    if(!out)continue; // The custom score multiplier already has its own numeric field.
    const row=slider.parentElement,scale=percentRatios.has(slider.id)?100:1;
    const label=row.querySelector('label').textContent.trim();
    const display=value=>String(Number((Number(value)*scale).toFixed(6)));
    const unit=()=>out.textContent.trim().replace(/^[+\-−]?\d+(?:\.\d+)?\s*/,'');
    function sync(){
      const suffix=unit();
      const hint=display(slider.min)+' – '+display(slider.max)+suffix+'，步长 '+display(slider.step);
      out.tabIndex=slider.disabled?-1:0;
      const progress=slider.id==='autoPlaySeek'||slider.id==='layoutSeek';
      out.setAttribute('aria-label','编辑'+label+(progress?'百分比':'，当前 '+out.textContent));
      out.setAttribute('aria-disabled',String(slider.disabled));
      out.title=slider.disabled?'此选项当前不可调节':'点击输入 · '+hint+' · 回车确认，Esc 取消';
      if(slider.id!=='autoPlaySeek'&&slider.id!=='layoutSeek')refreshFill(slider);
    }
    out.classList.add('number-readout');
    out.setAttribute('role','button');
    out.setAttribute('aria-controls',slider.id);
    out.setAttribute('aria-live','off');
    sync();
    new MutationObserver(sync).observe(slider,{attributes:true,attributeFilter:['min','max','step','disabled']});
    function edit(keyboard){
      if(slider.disabled||out.hidden)return;
      const field=document.createElement('input');
      field.type='text';field.className='number-editor';field.id=slider.id+'Number';
      field.autocomplete='off';field.spellcheck=false;field.maxLength=24;
      field.inputMode=+slider.min<0?'text':'decimal';field.enterKeyHint='done';
      const suffix=unit();
      field.setAttribute('aria-label',label+' 数值 '+suffix);
      field.title=out.title;
      const original=out.textContent.trim().match(/^[+\-−]?\d+(?:\.\d+)?/)?.[0]||display(slider.value);
      field.value=original.replace(/^\+/,'');
      let changed=false,cancelled=false;
      function read(){
        let text=field.value.normalize('NFKC').trim().replace('−','-').replace(',','.');
        if(suffix&&text.toLowerCase().endsWith(suffix.toLowerCase()))text=text.slice(0,-suffix.length).trim();
        else if(suffix==='x')text=text.replace(/×$/,'').trim();
        return /^[+\-]?(?:\d+\.?\d*|\.\d+)$/.test(text)?Number(text)/scale:NaN;
      }
      field.oninput=()=>{changed=true;field.setAttribute('aria-invalid',String(!Number.isFinite(read())));};
      // Only a committed slider change goes into HUD undo history.
      field.onchange=e=>e.stopPropagation();
      field.onkeydown=e=>{
        if(e.isComposing||e.key==='Tab')return;
        e.stopPropagation();
        if(e.key==='Escape'||e.key==='Enter'){
          e.preventDefault();cancelled=e.key==='Escape';field.blur();
          if(keyboard&&!slider.disabled)out.focus({preventScroll:true});
        }
      };
      field.onblur=()=>{
        const value=read();
        field.remove();out.hidden=false;
        if(cancelled||!changed||slider.disabled)return;
        if(!Number.isFinite(value)){notify(row,'请输入有效数字，已保留原值');return;}
        // The native range applies its current bounds and step, including HT/DT and extended OD.
        slider.value=String(value);
        const adjusted=Math.abs(value-Number(slider.value))>1e-8;
        slider.dispatchEvent(new Event('input',{bubbles:true}));
        slider.dispatchEvent(new Event('change',{bubbles:true}));
        if(adjusted)notify(row,'已按范围和步长调整为 '+out.textContent);
      };
      status.hidden=true;out.hidden=true;out.after(field);
      field.focus({preventScroll:true});field.select();
    }
    out.addEventListener('click',()=>edit(false));
    out.addEventListener('keydown',event=>{
      if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();edit(true);}
    });
    if(slider.id!=='layoutSeek'&&slider.id!=='autoPlaySeek'){
      new MutationObserver(sync).observe(out,{childList:true});
    }
    if(!slider.defaultValue){
      slider.addEventListener('input',()=>refreshFill(slider));
    }
  }
  const amount=get('customScoreMultiplier');
  amount.addEventListener('focus',()=>amount.select());
  amount.addEventListener('keydown',e=>{
    if(e.key==='Enter'||e.key==='Escape'){
      e.preventDefault();e.stopPropagation();
      if(e.key==='Escape')amount.value=get('customScoreMultiplierRange').value;
      amount.blur();
    }
  });
}
window.ManiaWorkspace = { init: function initWorkspace(ui){
  bindNumericValues(ui.refreshFill);
  const {header,shell,tools,settings,board,home,ready,load,mod,editor,info,footer,preview}=ui;
  const get=id=>document.getElementById(id);
  const paths={
    folder:'M3 7V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v2M2 10h20l-3 10H4z',
    mods:'M5 3v6m0 4v8M12 3v11m0 4v3m7-18v3m0 4v11M3 9h4v4H3zm7 5h4v4h-4zm7-8h4v4h-4z',
    layout:'M3 4h18v16H3zM9 4v16m0-9h12',
    full:'M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4',
    settings:'M3 6h9m4 0h5M3 12h3m4 0h11M3 18h11m4 0h3M12 4h4v4h-4zM6 10h4v4H6zm8 6h4v4h-4z',
    search:'M16.5 16.5 21 21M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0',
    play:'M6 4l13 8-13 8z',
    practice:'M7 5a9 9 0 1 1-3.9 8M7 1v5H2m8 3 6 4-6 4z',
    skin:'M12 3a9 9 0 1 0 0 18c3 0 1-4 4-5s5-2 5-5a9 9 0 0 0-9-8M7 11h1m2-4h1m4 1h1M8 15h1',
    replay:'M4 9a9 9 0 1 1 0 6M4 4v5h5m3-2v6l4 2',
    cup:'M7 4h10v6a5 5 0 0 1-10 0zM7 5H3q0 7 5 7m9-7h4q0 7-5 7m-4 3v5m-5 0h10',
    music:'M10 17V6l10-2v11M10 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0m10-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
    keys:'M2 5h20v14H2zm4 4h.1M10 9h.1M14 9h.1M18 9h.1M7 14h10',
    volume:'M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8m3-11q7 7 0 14',
    timing:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 2',
    scene:'M3 4h18v16H3zM3 16l5-5 4 4 3-3 6 6M15 8h1',
    skip:'M5 5l11 7-11 7zM19 5v14',
    heart:'M12 20 4 12C-2 4 8 1 12 7c4-6 14-3 8 5z',
    backup:'M4 15v5h16v-5M12 3v12m-5-5 5 5 5-5',
    track:'M4 3h16v18H4zm5 0v18m6-18v18M4 16h16'
  };
  const icon=name=>'<svg aria-hidden="true" class="ml-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[name]+'"/></svg>';
  function label(el,name,title){
    el.innerHTML=icon(name)+'<span>'+title+'</span>';el.setAttribute('aria-label',title);
  }
  const nav=header.querySelector('nav');
  label(mod,'mods','游戏 Mod');label(editor,'layout','布局编辑器');
  mod.title='游戏 Mod';editor.title='布局编辑器';
  const jump=get('jumpSettings'),full=get('menuFullscreen');
  label(jump,'settings','演奏设置');label(full,'full','切换全屏');
  nav.prepend(mod,editor);
  full.onclick=()=>get('toolbarFullscreen').click();
  label(home.querySelector('#welcomeLoad'),'folder','选择谱面');
  label(home.querySelector('#welcomePractice'),'play','开始练习');
  label(load,'folder','更换谱面');
  const resourceButton=get('resourceBtn');
  label(resourceButton,'scene','添加配套资源');
  const strip=document.createElement('div');
  strip.id='resourceStrip';strip.hidden=true;
  strip.innerHTML='<span id="resourceStatus" role="status"></span>';
  strip.append(resourceButton);
  ready.querySelector('.chart-tools').before(strip);
  ready.querySelector('.song-select-kicker').append(load);
  const start=get('startBtn');
  const updateStart=()=>{get('readyStart').disabled=start.disabled;};
  new MutationObserver(updateStart).observe(start,{attributes:true,attributeFilter:['disabled']});
  updateStart();
  ready.querySelector('.song-select-actions').prepend(preview);
  ready.querySelector('.chart-tools').append(get('difficulty'),get('difficultySortWrap'));
  get('readyStart').insertAdjacentHTML('afterbegin',icon('play'));
  get('readyPractice').insertAdjacentHTML('afterbegin',icon('practice'));
  // Utility groups keep the original file inputs, handlers and the leaderboard.
  const body=tools.querySelector('.panel-body');
  const groups=Array.from(body.querySelectorAll(':scope > .utility-section'));
  const detail=document.createElement('details');
  detail.className='chart-info';detail.innerHTML='<summary>谱面详情</summary>';
  const notice=document.createElement('div');
  notice.className='chart-notice';notice.setAttribute('role','status');notice.hidden=true;
  tools.before(notice);
  function syncNotice(){
    const hasCard=!!info.querySelector('.map-card-title');
    detail.hidden=!hasCard;
    notice.hidden=hasCard||!info.textContent||info.textContent==='尚未载入谱面';
    notice.textContent=notice.hidden?'':info.textContent;
  }
  new MutationObserver(syncNotice).observe(info,{childList:true,subtree:true,characterData:true});
  detail.append(info);body.prepend(detail);syncNotice();
  const utilities=document.createElement('div');utilities.className='library-tools';
  body.append(utilities);utilities.append(...groups,board);
  groups.at(-1).querySelector('.utility-body').prepend(get('practiceBtn'));
  for(const [i,section] of [...groups,board].entries()){
    const summary=section.querySelector('summary');
    summary.insertAdjacentHTML('afterbegin',icon(['skin','replay','keys','practice','cup'][i]));
  }
  shell.after(footer);
  footer.querySelector('.session-note').textContent='v'+ui.version+' · 谱面仅在本机读取';
  const art=home.querySelector('canvas');
  paintLake(art);
  const summary=get('keySummary');
  let previewCodes=[];
  function updateKeys(){
    const bindings=ui.practiceKeys();
    previewCodes=bindings.map(item=>item.code);
    const names=bindings.map(item=>item.label);
    const keys=home.querySelector('.key-check');
    keys.replaceChildren();
    for(const name of names.slice(0,4)){
      const key=document.createElement('kbd');key.textContent=name;keys.append(key);
    }
    get('chartKeyNames').textContent=summary.textContent;
  }
  new MutationObserver(updateKeys).observe(summary,{childList:true});updateKeys();
  const keycaps=home.querySelector('.key-check');
  function showKey(e,down){
    if(!shell.classList.contains('empty')||e.ctrlKey||e.metaKey||e.altKey||e.target.closest?.('input,select,textarea,[contenteditable=true],dialog,.mod-dialog'))return;
    const index=previewCodes.indexOf(e.code);
    if(index>=0)keycaps.children[index]?.classList.toggle('pressed',down);
  }
  const release=()=>keycaps.querySelectorAll('.pressed').forEach(key=>key.classList.remove('pressed'));
  document.addEventListener('keydown',e=>showKey(e,true));
  document.addEventListener('keyup',e=>{
    if(!shell.classList.contains('empty'))return;
    const index=previewCodes.indexOf(e.code);
    if(index>=0)keycaps.children[index]?.classList.remove('pressed');
  });
  window.addEventListener('blur',release);
  const clearDrag=()=>shell.classList.remove('file-hover');
  document.addEventListener('dragover',e=>{
    if(shell.classList.contains('idle')&&!shell.inert&&e.dataTransfer.types.includes('Files'))shell.classList.add('file-hover');
  });
  document.addEventListener('dragleave',e=>{if(!e.relatedTarget)clearDrag();});
  document.addEventListener('drop',clearDrag);window.addEventListener('blur',clearDrag);
  // Search opens matching groups temporarily. Preserve both open state and conditional controls.
  const panel=settings.querySelector('.panel-body');
  // Leave the native disclosures and their keyboard bindings intact.
  const modBody=document.querySelector('.mod-body');
  const choices=document.createElement('section'),options=document.createElement('section');
  choices.className='mod-choices';options.className='mod-options';
  choices.append(...modBody.querySelectorAll(':scope > .visual-setting'));
  options.append(modBody.querySelector('.mod-extra-settings'),modBody.querySelector('.mod-multiplier-panel'));
  modBody.prepend(choices,options);
  const widthButton=document.createElement('button');
  widthButton.id='settingsWidth';widthButton.type='button';widthButton.innerHTML=icon('layout');
  function setWidth(wide){
    shell.classList.toggle('settings-wide',wide);
    widthButton.setAttribute('aria-pressed',String(wide));
    widthButton.title=wide?'恢复设置栏宽度':'加宽设置栏';
    widthButton.setAttribute('aria-label',widthButton.title);
  }
  setWidth(false);
  widthButton.onclick=()=>setWidth(!shell.classList.contains('settings-wide'));
  const settingGroups=Array.from(panel.querySelectorAll(':scope > details'));
  panel.append(get('resetVisualsBtn'),get('resetAllSettingsBtn'));
  // A tap on a disclosure near the bottom should reveal its controls, not
  // leave the whole opened panel outside the viewport. Ignore scripted toggles.
  for(const group of [detail,...groups,board,...settingGroups]){
    const heading=group.querySelector('summary');
    heading.addEventListener('click',()=>requestAnimationFrame(()=>{
      if(!group.open||!shell.classList.contains('idle'))return;
      const content=heading.nextElementSibling;
      if(!content)return;
      const top=heading.getBoundingClientRect().top;
      const bottom=content.getBoundingClientRect().bottom;
      if(panel.contains(group)&&matchMedia('(min-width:901px)').matches){
        const frame=settings.getBoundingClientRect();
        const shift=Math.min(bottom-frame.bottom+10,top-frame.top-112);
        if(shift>0)settings.scrollTop+=shift;
      }else{
        const shift=Math.min(bottom-innerHeight+12,top-(panel.contains(group)?112:12));
        if(shift>0)window.scrollBy(0,shift);
      }
    }));
  }
  const symbols={'快速微调':'mods','判定与手感':'timing','常用设置':'track','故事板与背景':'scene','跳过与回放进度':'skip','音量':'volume','视觉与血条':'heart','快捷键':'keys','设置备份与恢复':'backup','HUD':'layout'};
  for(const group of settingGroups){
    const title=group.querySelector('summary');
    const id=Object.keys(symbols).find(k=>title.textContent.startsWith(k));
    if(id)title.insertAdjacentHTML('afterbegin',icon(symbols[id]));
  }
  const searchBox=document.createElement('div');searchBox.className='settings-search';
  searchBox.innerHTML=icon('search')+'<input id="settingsSearch" type="search" placeholder="搜索设置" aria-label="搜索设置" autocomplete="off"><span role="status" hidden></span>';
  searchBox.append(widthButton);panel.prepend(searchBox);
  const search=get('settingsSearch'),status=searchBox.querySelector('[role=status]');
  const normalize=text=>text.toLowerCase().replace(/\s+/g,'');
  let previous=null;
  function filter(){
    const query=normalize(search.value);
    if(query&&!previous)previous=settingGroups.map(el=>el.open);
    let count=0;
    for(const [i,group] of settingGroups.entries()){
      const contains=el=>normalize(el.textContent+' '+el.id+' '+Array.from(el.querySelectorAll('[id]'),node=>node.id).join(' ')).includes(query);
      // A closed disclosure has no rendered rows. Check mode/availability, not geometry.
      const excluded=el=>el.hidden||(saved&&get('autoPlaySeek').disabled&&
        (el.id==='autoPlayTransport'||el.querySelector('#autoPlaySeek,#autoPlayTimeline')));
      const liveMatch=()=>contains(group.querySelector('summary'))||
        [...groupBody(group).children].some(el=>!excluded(el)&&contains(el));
      const match=!query||(!group.hidden&&(saved?liveMatch():contains(group)));
      const rows=Array.from(group.querySelectorAll(':scope > .settings-group-body > .visual-setting,:scope > .shortcut-grid > label'));
      const narrow=query&&match&&!contains(group.querySelector('summary'))&&rows.some(el=>!excluded(el)&&contains(el));
      for(const row of rows)row.classList.toggle('filtered-out',!!narrow&&!contains(row));
      // Keep each explanation and its action with the control it belongs to.
      for(const [hintId,controlId] of [['inputHint','inputOffset'],['canvasStatus','canvasLatency'],['hitSoundHint','lowLatencyHits'],['comboPlacementHint','comboY'],['healthPositionHint','healthY']]){
        const hint=get(hintId),control=get(controlId).closest('.visual-setting');
        if(!group.contains(hint))continue;
        const showTogether=group.contains(control)&&narrow&&(contains(control)||contains(hint));
        if(showTogether)control.classList.remove('filtered-out');
        hint.classList.toggle('filtered-out',!!narrow&&!showTogether);
      }
      group.classList.toggle('filtered-out',!match);
      if(match&&!group.hidden)count++;
      if(query)group.open=match;
      else if(previous)group.open=previous[i];
    }
    if(!query)previous=null;
    panel.classList.toggle('searching',!!query);
    status.hidden=!query||count>0;
    status.textContent=status.hidden?'':'未找到相关设置，请换个关键词';
    settings.scrollTop=0;
  }
  search.addEventListener('input',filter);
  search.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&search.value){e.preventDefault();e.stopPropagation();search.value='';filter();}
  });
  jump.onclick=()=>{settings.open=true;search.focus({preventScroll:true});settings.scrollIntoView({block:'start'});};
  const watchMode=()=>{
    if(!shell.classList.contains('idle')){
      if(previous){search.value='';filter();}
      clearDrag();release();
    }
  };
  new MutationObserver(watchMode).observe(shell,{attributes:true,attributeFilter:['data-layout-state']});
  // Move the same rows between sections while playing. No cloned inputs, IDs or listeners.
  const stack=settings.parentElement,heading=settings.querySelector(':scope > summary');
  heading.insertAdjacentHTML('afterbegin',icon('settings'));
  const liveHint=document.createElement('small');
  liveHint.className='live-hint';liveHint.textContent='点击数值输入';
  heading.append(liveHint);
  const common=panel.querySelector('[data-setting-group="常用设置"]');
  const sound=panel.querySelector('[data-setting-group="音量"]');
  const visual=panel.querySelector('[data-setting-group="视觉与血条"]');
  const sections=[
    [get('quickSettings'),'快速微调','速度 · 音量 · 补偿 · 暗化'],
    [sound,'音乐与音效','混音 · 打击声'],
    [get('inputSettings'),'判定与反馈','偏移 · 提示 · 闪光'],
    [common,'轨道与判定线','位置 · 留白 · 方向'],
    [get('storyboardSettings'),'背景与视频','模糊 · 故事板'],
    [visual,'连击与血条','样式 · 大小'],
    [get('hudSettings'),'HUD 布局','组件 · 位置'],
    [get('skipSettings'),'跳过与回放','前奏 · 尾奏 · AutoPlay']
  ];
  const groupBody=group=>group.querySelector('.settings-group-body');
  const row=id=>get(id).closest('.visual-setting')||get(id);
  const original=sections.map(([group])=>({
    body:groupBody(group),rows:[...groupBody(group).children],
    title:group.querySelector('summary'),name:group.querySelector('summary').lastChild.nodeValue
  }));
  const menuOrder=[...panel.children];
  const menuOnly=[get('settingsTransfer'),panel.querySelector('.shortcuts'),row('keyCountSelect'),get('resetVisualsBtn'),get('resetAllSettingsBtn'),widthButton];
  let saved=null;
  function resetFilter(){
    if(previous||search.value){search.value='';filter();}
  }
  function changeMode(state,autoActive=false){
    if(state!=='playing'&&saved){
      resetFilter();
      stack.classList.remove('live-settings','live-left');
      get('skipSettings').classList.remove('auto-first');
      heading.querySelector('.auto-entry')?.remove();
      original.forEach(({body,rows,title,name})=>{
        body.append(...rows);title.querySelector('small').remove();title.lastChild.nodeValue=name;
      });
      panel.append(...menuOrder);
      menuOnly.forEach((el,i)=>el.hidden=saved.hidden[i]);
      settingGroups.forEach((group,i)=>group.open=saved.open[i]);
      const top=saved.top;saved=null;
      requestAnimationFrame(()=>{if(shell.classList.contains('idle'))settings.scrollTop=top;});
    }
    if(state!=='playing'||saved||document.body.classList.contains('layout-editing'))return;
    resetFilter();
    saved={hidden:menuOnly.map(el=>el.hidden),open:settingGroups.map(el=>el.open),top:settings.scrollTop};
    menuOnly.forEach(el=>el.hidden=true);
    stack.classList.add('live-settings');
    const move=(to,...ids)=>groupBody(to).append(...ids.map(row));
    move(get('quickSettings'),'backgroundDim','inputHint');
    move(get('storyboardSettings'),'backgroundBlur');
    move(sound,'lowLatencyHits','hitSoundHint');
    move(get('inputSettings'),'audioOffset','showJudgeGuide','showLaneGlow','hitFlashColorMode','hitFlashStrength','hitFlashDuration','glowHeight');
    move(common,'lineWidth','lineSize');
    queueDrawer();
    sections.forEach(([group,name,caption],i)=>{
      const title=original[i].title,detail=document.createElement('small');
      title.lastChild.nodeValue=name;detail.textContent=caption;title.append(detail);
      group.open=i===0;
      panel.append(group);
    });
    if(autoActive){
      const group=get('skipSettings');
      group.classList.add('auto-first');
      const title=group.querySelector('summary');
      const entry=document.createElement('span');
      entry.className='auto-entry';entry.textContent='Auto';
      heading.insertBefore(entry,liveHint);
      groupBody(group).prepend(...['autoPlayTimeline','autoPlaySeek','autoPlayTransport'].map(row));
      title.querySelector('small').previousSibling.nodeValue='Auto 跳转';
      title.querySelector('small').textContent='时间线 · 暂停 · 跳过';
      group.open=true;
      panel.insertBefore(group,get('quickSettings'));
    }
    settings.scrollTop=0;
  }
  function placeDrawer(){
    if(!saved)return;
    const track=get('game').getBoundingClientRect();
    const roomRight=innerWidth-track.right;
    const need=settings.getBoundingClientRect().width+16;
    stack.classList.toggle('live-left',roomRight<need&&track.left>roomRight+24);
  }
  // A range fires change on release. Don't move an active slider under the pointer.
  let positionFrame=0;
  function queueDrawer(){
    if(!saved||positionFrame)return;
    positionFrame=requestAnimationFrame(()=>{positionFrame=0;placeDrawer();});
  }
  settings.addEventListener('change',event=>{
    if(event.target.matches('#playfieldOffsetX,#playfieldWidth,#playfieldHeight'))queueDrawer();
  });
  window.addEventListener('resize',queueDrawer);
  document.addEventListener('fullscreenchange',queueDrawer);
  settings.addEventListener('toggle',()=>{
    if(!saved)return;
    if(!settings.open)resetFilter();
    placeDrawer();
    settings.scrollTop=0;
  });
  settings.addEventListener('keydown',event=>{
    if(!saved||event.defaultPrevented)return;
    if(settings.open&&event.key==='Escape'){
      event.preventDefault();event.stopPropagation();
      if(search.value){resetFilter();return;}
      settings.open=false;heading.focus({preventScroll:true});
    }else if(event.key===' '||event.key==='Enter'){
      event.stopPropagation();
    }
  });
  // Keep a newly expanded section visible below the fixed search field.
  for(const [section] of sections){
    const title=section.querySelector('summary');
    title.addEventListener('click',()=>requestAnimationFrame(()=>{
      if(!saved||!section.open||!settings.open)return;
      const available=title.getBoundingClientRect().top-searchBox.getBoundingClientRect().bottom;
      const overflow=section.getBoundingClientRect().bottom-settings.getBoundingClientRect().bottom+8;
      if(available<0||overflow>0)settings.scrollTop+=Math.min(available,overflow>0?overflow:0);
    }));
  }
  return changeMode;
} };
})();
