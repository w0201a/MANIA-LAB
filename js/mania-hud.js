/* Independently editable gameplay HUD. Positions explicitly select the screen or track coordinate frame; skin inheritance never overwrites a user's saved manual profile. */
(() => {
 'use strict';
 const KEY = 'mania-hud-layout-v2';
 const LEGACY_KEY = 'mania-hud-layout-v1';
 const actionIds = ['pause','restart','menu','fullscreen'];
 const actionButton = {width:44,height:48,gap:8};
 const gradeIds = ['max','great','good','ok','meh','miss'];
 const colors = {ink:'#f1f4f8', muted:'#b0bdcd', accent:'#80dfcd', miss:'#ff9a87'};
 const limit = (value, min, max) => Math.max(min, Math.min(max, value));
 const d=(id,label,x,y,size=100,extra={})=>({id,label,x,y,size,opacity:100,visible:true,follow:true,scope:'screen',...extra});
 const adaptiveDefaults=[
  d('title','歌曲标题',3,5,100,{dom:'stageLabel'}),
  d('pause','暂停按钮',5,90,100,{dom:'toolbarPause'}),
  d('restart','重开按钮',9,90,100,{dom:'toolbarRestart'}),
  d('menu','返回按钮',13,90,100,{dom:'toolbarMenu'}),
  d('fullscreen','全屏按钮',17,90,100,{dom:'toolbarFullscreen'}),
  d('scoreLabel','分数标题',3,18),d('score','分数数字',3,23),
  d('accuracyLabel','准确率标题',3,30),d('accuracy','准确率数字',3,34),
  d('bpmLabel','BPM 标题',15,30),d('bpm','BPM 数字',15,34),
  d('offset','偏差毫秒',82,42),d('ur','稳定率 UR',96,42),
  d('speed','速度倍率',82,46),d('bestLabel','最佳成绩标题',82,50),d('best','最佳成绩',96,50),
  ...gradeIds.flatMap((id, i) => {
    const label = id.toUpperCase(), y = 12 + i * 4;
    return [d(id+'Bar',label+' 色条',82,y),d(id+'Label',label+' 标签',83,y),d(id+'Count',label+' 计数',96,y)];
  }),
  d('combo','连击数字',50,31,100,{scope:'track'}),
  d('comboLabel','连击标签',50,35,100,{scope:'track'}),
  d('progress','进度条',48,98),d('progressText','进度百分比',97,98),
  d('judgement','判定文字',50,70,100,{scope:'track'}),
  d('judgeGuide','判定参考',50,19,100,{scope:'track'}),
 ];

 function defaultLayout(screen, track) {
   const {left,top,width,height} = screen;
   const right = left+width, bottom = top+height;
   const margin = limit(Math.round(width*.032), 18, 60);
   const leftSpace = track.left-left, rightSpace = right-track.left-track.width;
   const split = height>=390 && Math.min(leftSpace,rightSpace)>=margin+214;
   const side = !split && height>=535 && Math.max(leftSpace,rightSpace)>=margin+250;
   const compact = !split && !side;
   const inset = compact ? (width<=400 ? 12 : 18) : margin;
   const x1 = left+inset, x2 = right-inset;
   const points = {};
   const put = (id,x,y,style={}) => points[id] = {x,y,...style};
   const {width:buttonWidth,height:buttonHeight,gap}=actionButton;
   const actionWidth=buttonWidth*actionIds.length+gap*(actionIds.length-1);
   const putActions=(x,y)=>actionIds.forEach((id,i)=>put(id,x+buttonWidth/2+i*(buttonWidth+gap),y));
   const narrow=compact&&width<620;
   let practice;

   if (compact) {
     const short = height<450;
     const actionY = top+(short ? 14 : 20);
     const actionX = left+(width-actionWidth)/2;
     putActions(actionX,actionY);
     const headingY = narrow ? actionY+buttonHeight+10 : actionY+3;
     put('title',x1,headingY,{maxWidth:narrow?x2-x1:actionX-x1-12,center:narrow});
     const metricsTop = narrow ? headingY+42 : actionY+buttonHeight+12;
     put('scoreLabel',x1,metricsTop,{align:'left'});
     put('score',x1,metricsTop+23,{align:'left',fontSize:width<=360?23:27});
     put('accuracyLabel',(x1+x2)/2,metricsTop);
     put('accuracy',(x1+x2)/2,metricsTop+23,{fontSize:width<=360?19:23});
     put('bpmLabel',x2,metricsTop,{align:'right'});
     put('bpm',x2,metricsTop+23,{align:'right',fontSize:width<=360?19:23});
     practice = {x:x1,y:metricsTop+44,width: x2-x1};
     const column = (x2-x1)/gradeIds.length;
     gradeIds.forEach((id,i)=>{
       const x = x1+column*(i+.5);
       put(id+'Bar',x,bottom-63,{length:Math.min(32,column*.62)});
       put(id+'Label',x,bottom-51);
       put(id+'Count',x,bottom-36);
     });
     const detailY = bottom-80;
     put('offset',x1,detailY,{align:'left',maxWidth:(x2-x1)*.265});
     put('ur',x1+(x2-x1)*.375,detailY,{maxWidth:(x2-x1)*.18});
     put('speed',x1+(x2-x1)*.575,detailY,{maxWidth:(x2-x1)*.17});
     put('bestLabel',x2-58,detailY,{align:'right',caption:'最佳'});
     put('best',x2,detailY,{align:'right',maxWidth:53});
   } else {
     const useLeft = split || leftSpace>=rightSpace;
     const sideWidth = Math.min(302,(useLeft?leftSpace:rightSpace)-inset-22);
     const trackRight = track.left+track.width;
     const primaryX = useLeft ? track.left-22-sideWidth : trackRight+22;
     const secondaryWidth = split ? Math.min(302,rightSpace-inset-22) : sideWidth;
     const secondaryX = split ? trackRight+22 : primaryX;
     const headingY = top+limit(Math.round(height*.058),28,64);
     put('title',primaryX,headingY,{maxWidth:sideWidth});
     practice = {x:primaryX,y:headingY+64,width:sideWidth};
     const scoreTop = headingY+(side?104:limit(Math.round(height*.155),106,150));
     put('scoreLabel',primaryX,scoreTop,{align:'left'});
     put('score',primaryX,scoreTop+35,{align:'left',fontSize:side?37:limit(Math.round(width*.031),37,56),maxWidth:sideWidth});
     put('accuracyLabel',primaryX,scoreTop+81,{align:'left'});
     put('accuracy',primaryX,scoreTop+104,{align:'left',fontSize:25});
     const bpmX = primaryX+sideWidth*.86;
     put('bpmLabel',bpmX,scoreTop+81,{align:'right'});
     put('bpm',bpmX,scoreTop+104,{align:'right',fontSize:25});
     const row = side ? 22 : limit(Math.round(height*.036),25,36);
     const listTop = split ? headingY+41 : scoreTop+141;
     gradeIds.forEach((id,i)=>{
       const y = listTop+row*i;
       put(id+'Label',secondaryX,y,{align:'left'});
       put(id+'Bar',secondaryX+secondaryWidth*.60,y,{length:secondaryWidth*.45});
       put(id+'Count',secondaryX+secondaryWidth,y,{align:'right'});
     });
     const detailY = listTop+row*5+(side?26:40);
     put('offset',secondaryX,detailY,{align:'left'});
     put('ur',secondaryX+secondaryWidth,detailY,{align:'right'});
     put('speed',secondaryX,detailY+21,{align:'left'});
     put('bestLabel',secondaryX+secondaryWidth*.54,detailY+21,{align:'right'});
     put('best',secondaryX+secondaryWidth,detailY+21,{align:'right'});
     const actionX = useLeft ? Math.max(x1,track.left-22-actionWidth) : primaryX;
     const actionY = side ? detailY+45 : Math.max(scoreTop+138,top+Math.round(height*.42));
     putActions(actionX,actionY);
   }

   const progressEnd = x2-53;
   put('progress',(x1+progressEnd)/2,bottom-15,{length:progressEnd-x1});
   put('progressText',x2,bottom-15,{align:'right'});
   return {points, practice, compact};
 }

 const defaultById = Object.fromEntries(adaptiveDefaults.map(base => [base.id,base]));
 // Preserve the original responsive anchors for skin inheritance and existing v1/v2 saves.
 // Percentages intentionally retain the precision of the saved HUD, not the slider step.
 const preset = {
  title: {x:0, y:0, size:110.26897969835062},
  pause: {x:100, y:89.28104575163398, size:250, opacity:0},
  restart: {x:0, y:100, size:250, opacity:0},
  menu: {x:100, y:0, size:250, opacity:0},
  fullscreen: {x:100, y:14.702614379084968, visible:false},
  scoreLabel: {x:17.224136565272495, y:21.56862745098039, visible:false},
  score: {x:65.82996673003802, y:5.882352941176475, size:250},
  accuracyLabel: {x:17.47762198986058, y:32.02614379084967, visible:false},
  accuracy: {x:31.041825095057035, y:3.4117647058823546, size:187.29517758753747},
  bpmLabel: {x:29.446134347275024, y:14.803921568627452, size:250},
  bpm: {x:33.24841571609631, y:14.735947712418294},
  offset: {x:25.81368821292776, y:18.84313725490196, size:170},
  ur: {x:28.30544993662864, y:10.346405228758172, size:250},
  speed: {x:1.5327946768060912, y:14.379084967320267, visible:false},
  bestLabel: {x:85.12468314321927, y:73.4640522875817, visible:false},
  best: {x:96.23954372623574, y:30.73856209150327, size:250, visible:false},
  combo: {x:50, y:20, size:135, follow:true, scope:'track'},
  comboLabel: {x:50.272932747665145, y:35, visible:false, scope:'track'},
  progress: {x:48, y:98, follow:true},
  progressText: {x:52, y:95, size:250},
  judgement: {x:33, y:28.5, size:250, visible:false, scope:'track'},
  judgeGuide: {x:50, y:19, visible:false, scope:'track'},
  maxLabel: {x:71.53548795944234, y:30, size:250},
  maxCount: {x:77.49049429657794, y:29.825490196078434, size:250},
  maxBar: {x:66.69122306717364, y:78.95424836601308, visible:false},
  greatLabel: {x:71.50063371356148, y:37.5, size:250},
  greatCount: {x:77.4575411913815, y:36.85947712418301, size:250},
  greatBar: {x:73.72544359949303, y:14.77124183006536, visible:false},
  goodLabel: {x:71.53105196451202, y:45, size:250},
  goodCount: {x:77.5, y:45, size:250},
  goodBar: {x:41.93662864385298, y:13.130718954248366, visible:false},
  okLabel: {x:71.49809885931559, y:52.5, size:250},
  okCount: {x:77.45500633713561, y:52.5, size:250},
  okBar: {x:73.72544359949303, y:22.091503267973856, visible:false},
  mehLabel: {x:71.52851711026616, y:60, size:250},
  mehCount: {x:77.48542458808619, y:60, size:250},
  mehBar: {x:73.72544359949303, y:25.620915032679736, visible:false},
  missLabel: {x:71.4955640050697, y:67.5, size:250},
  missCount: {x:77.5, y:67.5, size:250},
  missBar: {x:90, y:23.19607843137255, visible:false},
 };
 const defaults=adaptiveDefaults.map(base=>({...base,follow:false,...preset[base.id]}));
 const presetById=Object.fromEntries(defaults.map(base=>[base.id,base]));
 const layoutFields=['x','y','size','opacity','visible','scope','follow'];
 const matchesPreset=(id,c)=>layoutFields.every(field=>c[field]===presetById[id][field]);
 const integerFormat=new Intl.NumberFormat('en-US');
 const clamp=(value,min,max,fallback)=>Number.isFinite(Number(value))?Math.max(min,Math.min(max,Number(value))):fallback;
 function normalise(input,base){return {...base,x:clamp(input?.x,0,100,base.x),y:clamp(input?.y,0,100,base.y),size:clamp(input?.size,25,250,base.size),opacity:clamp(input?.opacity,0,100,base.opacity),visible:typeof input?.visible==='boolean'?input.visible:base.visible,follow:typeof input?.follow==='boolean'?input.follow:base.follow,scope:['screen','track'].includes(input?.scope)?input.scope:base.scope};}
 function create({storage,container,onComboLayout=()=>{},onChange=()=>{},getEnvironment=()=>({})}){
  let saved;
  try { saved = JSON.parse(storage.getItem(KEY) ?? storage.getItem(LEGACY_KEY) ?? 'null'); } catch {}
  if(!saved?.components || typeof saved.components!=='object'){
   saved={version:2,followSkin:true,components:presetById};
  }
  let followSkin=typeof saved?.followSkin==='boolean'?saved.followSkin:true;
  let custom = Object.fromEntries(adaptiveDefaults.map(base => {
    const entry = saved?.components?.[base.id];
    // v0.17.4 saved untouched grade defaults with a numeric label, shifted x and no y.
    const shiftedGrade = saved?.version === 2 && entry?.label === base.x &&
      entry.x === base.y && entry.y === undefined && entry.follow === true;
    return [base.id, normalise(shiftedGrade ? {...entry, x: base.x} : entry, base)];
  }));
  if(saved?.version===1)for(const entry of Object.values(custom))if(!entry.follow)entry.scope='track';
  let skin=null,current={},selected='score';
  let previousLayout=null, geometry, frame = null;
  const measuredBounds=new Map(), domNodes=new Map();
  const practiceStatus=document.getElementById('practiceStatus');
  const panel=document.createElement('details');panel.id='hudSettings';panel.className='settings-group hud-settings';
  panel.innerHTML=`
   <summary>HUD / 演奏信息布局</summary>
   <div class="settings-group-body">
    <label class="visual-setting" for="hudFollowSkin">HUD 跟随皮肤<input id="hudFollowSkin" type="checkbox"><span>保留手动方案</span></label>
    <label class="visual-setting" for="hudComponent">选择组件<select id="hudComponent"></select></label>
    <p id="hudSource" class="hud-source"></p>
    <label class="visual-setting" for="hudScope">定位基准<select id="hudScope"><option value="screen">整个屏幕</option><option value="track">演奏轨道</option></select></label>
    <label class="visual-setting" for="hudItemFollow">此组件跟随<input id="hudItemFollow" type="checkbox"><span>取消即可单独调整</span></label>
    <label class="visual-setting" for="hudVisible">显示此组件<input id="hudVisible" type="checkbox"><span>隐藏不影响判定</span></label>
    <div class="visual-setting"><label for="hudX">水平位置</label><input id="hudX" type="range" min="0" max="100" step="0.5"><output id="hudXValue"></output></div>
    <div class="visual-setting"><label for="hudY">垂直位置</label><input id="hudY" type="range" min="0" max="100" step="0.5"><output id="hudYValue"></output></div>
    <div class="visual-setting"><label for="hudSize">大小</label><input id="hudSize" type="range" min="25" max="250" step="5"><output id="hudSizeValue"></output></div>
    <div class="visual-setting"><label for="hudOpacity">透明度</label><input id="hudOpacity" type="range" min="0" max="100" step="5"><output id="hudOpacityValue"></output></div>
    <button id="hudResetItem" type="button">恢复此组件默认值</button>
   <div class="hud-presets">
    <button id="hudResetAll" type="button">恢复整套默认布局</button>
    <button id="hudAdaptive" type="button">使用自适应布局</button>
    <button id="hudUndoLayout" type="button" hidden>撤销布局切换</button>
   </div>
   <small id="hudPresetHint">默认布局的暂停、重开和返回按钮透明，按 Esc 可暂停。窄屏可选自适应布局。整套切换只更改 HUD。</small>
   <span class="hud-result" role="status" id="hudLayoutResult"></span></div>`;
  container.append(panel);const q=id=>panel.querySelector('#'+id);
  for(const base of adaptiveDefaults){const option=document.createElement('option');option.value=base.id;option.textContent=base.label;q('hudComponent').append(option);if(base.dom){const el=document.getElementById(base.dom);domNodes.set(base.id,el);el.classList.add('floating-hud-control');document.body.append(el);}}
  function persist(){
   previousLayout=null;
   q('hudUndoLayout').hidden=true;
   q('hudLayoutResult').textContent='';
   try{storage.setItem(KEY,JSON.stringify({version:2,followSkin,components:custom}));}catch{}rebuild();renderForm();onChange();}
  function rebuild(){
   const env=getEnvironment();current={};
   for(const base of adaptiveDefaults){let inherited={...base};const extension=skin?.components?.[base.id];if(extension)inherited=normalise({...extension,scope:extension.scope||'track'},base);
    if(!extension&&(base.id==='combo'||base.id==='comboLabel')){
     const position=Number(env.config?.comboPosition);if(Number.isFinite(position)&&env.config?.comboPosition!==null){inherited.scope='track';inherited.y=Math.max(0,Math.min(100,position/480*100+(base.id==='comboLabel'?3.5:0)));}
    }
    if(!extension&&base.id==='judgement'&&Number.isFinite(env.config?.scorePosition)&&env.config.scorePosition!==null){inherited.scope='track';inherited.y=env.config.scorePosition/480*100;}
    const useSkin=followSkin&&custom[base.id].follow;current[base.id]={...(useSkin?inherited:custom[base.id]),source:useSkin?(extension?'skin-extension':((base.id==='combo'||base.id==='comboLabel')&&env.config?.comboPosition!=null||base.id==='judgement'&&env.config?.scorePosition!=null?'skin.ini':'default')):'custom'};
   }
   // Keep manual HUD components independent. The quick control only moves inherited track coordinates.
   const combo=current.combo,label=current.comboLabel;
   const canMove=custom.combo.follow&&combo.scope==='track';
   if(canMove&&Number.isFinite(env.comboTrackY)){
    const delta=env.comboTrackY-combo.y;
    combo.y=env.comboTrackY;
    combo.source='连击位置';
    if(custom.comboLabel.follow&&label.scope==='track'){
     label.y=limit(label.y+delta,0,100);
     label.source='连击位置';
    }
   }
   onComboLayout(combo.y,canMove);
   updateDOM();
  }
  function getGeometry(){
   const env=getEnvironment();
   const screen=env.screen||{left:0,top:0,width:innerWidth,height:innerHeight};
   const track=env.playfield||screen;
   const key=[screen.left,screen.top,screen.width,screen.height,track.left,track.top,track.width,track.height].join(',');
   if(geometry?.key!==key) geometry={key,screen,track,...defaultLayout(screen,track)};
   return geometry;
  }
  function placement(id,layout){
   const c=current[id];
   // A saved manual position and explicit skin metrics always keep their own coordinate frame.
   const point=layout.points[id];
   if(c.source==='default'||(c.source==='custom'&&c.follow&&c.scope==='screen'&&c.x===defaultById[id].x&&c.y===defaultById[id].y))return point;
   return undefined;
  }
  function get(id){
   const c=current[id], layout=frame||getGeometry(), point=placement(id,layout);
   if(!point)return {...c};
   const {left,top,width,height}=layout.screen;
   return {...c,x:(point.x-left)/width*100,y:(point.y-top)/height*100};
  }
  function anchor(id,layout=frame||getGeometry()){
   const c=current[id],point=placement(id,layout);
   const r=c.scope==='track'?layout.track:layout.screen;
   return {x:point?.x??r.left+r.width*c.x/100,y:point?.y??r.top+r.height*c.y/100,width:r.width,height:r.height,scope:c.scope};
  }
  let domLayout,domModel;
  function updateDOM(layout=frame||getGeometry()){
   if(layout===domLayout&&current===domModel)return;
   domLayout=layout;domModel=current;
   for(const [id,el] of domNodes){
    const c=current[id], pos=anchor(id,layout), point=placement(id,layout), isTitle=id==='title';
    const {left,top,width,height}=layout.screen;
    const {width:buttonWidth,height:buttonHeight}=actionButton;
    const scale=c.size/100, halfWidth=buttonWidth*scale/2;
    // Keep a manual or skin position in reach at this viewport size without changing the saved value.
    const x=isTitle?pos.x:limit(pos.x,left+12+halfWidth,left+width-12-halfWidth);
    const y=isTitle?pos.y:limit(pos.y,top+12,top+height-12-buttonHeight*scale);
    const css=[
     'display:'+(c.visible?'':'none'),
     'left:'+x+'px',
     'top:'+y+'px',
     'opacity:'+c.opacity/100,
     'transform:'+(isTitle?'':'translateX(-50%) ')+'scale('+scale+')',
     'transform-origin:'+(isTitle?'top left':'top center'),
     isTitle?'max-width:'+(point?.maxWidth??Math.max(64,width*.35))+'px':'--hud-button-width:'+buttonWidth+'px;--hud-button-height:'+buttonHeight+'px',
     point?.center?'width:'+point.maxWidth+'px;text-align:center':'',
    ].join(';');
    if(el.dataset.hudStyle!==css){el.style.cssText=css;el.dataset.hudStyle=css;}
    if(isTitle)el.classList.toggle('compact-hud-title',layout.compact);
   }
   if(practiceStatus){
    const {x,y,width}=layout.practice;
    const css='left:'+x+'px;top:'+y+'px;max-width:'+width+'px';
    if(practiceStatus.dataset.hudStyle!==css){practiceStatus.style.cssText=css;practiceStatus.dataset.hudStyle=css;}
   }
  }
  function renderForm(){const c=get(selected),entry=custom[selected];q('hudComponent').value=selected;q('hudFollowSkin').checked=followSkin;q('hudItemFollow').checked=entry.follow;q('hudItemFollow').disabled=!followSkin;q('hudVisible').checked=c.visible;q('hudScope').value=c.scope;q('hudSource').textContent='当前来源：'+({'skin.ini':'skin.ini','skin-extension':'皮肤扩展 mania-lab-hud.json',default:'默认布局',custom:matchesPreset(selected,entry)?'内置默认布局':'个人自定义'}[c.source]||c.source);for(const[prop,id]of[['x','hudX'],['y','hudY'],['size','hudSize'],['opacity','hudOpacity']]){q(id).value=c[prop];q(id+'Value').textContent=Number(c[prop]).toFixed(prop==='x'||prop==='y'?1:0)+'%';}}
  function componentVisible(id){const c=current[id];return !!c?.visible&&c.opacity>0;}

  q('hudComponent').onchange=()=>{selected=q('hudComponent').value;renderForm();};
  q('hudFollowSkin').onchange=()=>{followSkin=q('hudFollowSkin').checked;persist();};
  q('hudItemFollow').onchange=()=>{if(!q('hudItemFollow').checked)custom[selected]={...custom[selected],...get(selected),follow:false};else custom[selected].follow=true;persist();};
  function edit(prop,value){if(custom[selected].follow)custom[selected]={...custom[selected],...get(selected),follow:false};custom[selected][prop]=value;persist();}
  q('hudScope').onchange=()=>edit('scope',q('hudScope').value);
  q('hudVisible').onchange=()=>edit('visible',q('hudVisible').checked);
  for(const[prop,id]of[['x','hudX'],['y','hudY'],['size','hudSize'],['opacity','hudOpacity']])q(id).oninput=()=>edit(prop,Number(q(id).value));
  function applyLayout(entries, description){
   const before=exportLayout();
   followSkin=true;
   custom=Object.fromEntries(entries.map(c=>[c.id,{...c}]));
   persist();
   previousLayout=before;
   q('hudUndoLayout').hidden=false;
   q('hudLayoutResult').textContent=description;
   panel.dispatchEvent(new CustomEvent('hud-layout-change',{detail:before}));
  }
  q('hudResetItem').onclick=()=>{
   const before=exportLayout();
   custom[selected]={...presetById[selected]};
   persist();
   q('hudLayoutResult').textContent=custom[selected].label+'已恢复默认值';
   panel.dispatchEvent(new CustomEvent('hud-layout-change',{detail:before}));
  };
  q('hudResetAll').onclick=()=>applyLayout(defaults,'已恢复整套默认 HUD');
  q('hudAdaptive').onclick=()=>applyLayout(adaptiveDefaults,'已切换为自适应 HUD');
  q('hudUndoLayout').onclick=()=>{
   if(!previousLayout)return;
   const before=exportLayout();
   importLayout(previousLayout);
   q('hudLayoutResult').textContent='已撤销布局切换';
   panel.dispatchEvent(new CustomEvent('hud-layout-change',{detail:before}));
  };
  // Some legacy digits use a tall transparent canvas for positioning. Keep a
  // common baseline across the alphabet and let the HUD position the number.
  // Measure once per skin on a bounded scratch canvas, never during gameplay.
  function prepareDigits(images,prefix,overlap){
   const glyphs=new Map();
   const digits=[];
   for(const ch of '0123456789%.,x'){
    const key=({'%':'percent','.':'dot',',':'comma'}[ch]||ch);
    const image=images[(prefix+'-'+key).toLowerCase()];
    if(!image?.complete||!image.naturalWidth||!image.naturalHeight)continue;
    glyphs.set(ch,image);
    if(ch>='0'&&ch<='9')digits.push(image);
   }
   if(!glyphs.size)return null;
   let top=0,bottom=1;
   if(digits.length&&digits.every(img=>img.naturalHeight>img.naturalWidth*1.5)){
    try{
     const canvas=document.createElement('canvas');
     const ctx=canvas.getContext('2d',{willReadFrequently:true});
     let first=1,last=0;
     for(const img of digits){
      const scale=Math.min(1,256/img.naturalWidth,512/img.naturalHeight);
      const w=canvas.width=Math.max(1,Math.ceil(img.naturalWidth*scale));
      const h=canvas.height=Math.max(1,Math.ceil(img.naturalHeight*scale));
      ctx.drawImage(img,0,0,w,h);
      const {data}=ctx.getImageData(0,0,w,h);
      for(let i=3;i<data.length;i+=4){
       if(data[i]<4)continue;
       const row=Math.floor(i/(4*w));
       first=Math.min(first,row/h);
       last=Math.max(last,(row+1)/h);
      }
     }
     if(last>first&&last-first<.6){top=first;bottom=last;}
    }catch{/* Keep the full glyph when a browser disallows canvas readback. */}
   }
   const heights=digits.map(img=>img.naturalHeight/(img.maniaScale||1)).sort((a,b)=>a-b);
   const height=heights[Math.floor(heights.length/2)]||1;
   const parts=new Map();
   for(const [ch,img] of glyphs){
    const digit=ch>='0'&&ch<='9',y=digit?top*img.naturalHeight:0;
    const h=img.naturalHeight*(digit?bottom-top:1);
    parts.set(ch,{img,y,h,aspect:img.naturalWidth/h});
   }
   const narrowest=Math.min(...Array.from(parts.values(),part=>part.aspect));
   return {parts,overlap:Math.min(narrowest*.95,(Number(overlap)||0)/(height*(bottom-top)))};
  }
  let scoreDigits=null,comboDigits=null;
  function setSkin({hud=null,fontConfig={},assets={}}={}){
   skin=hud;
   scoreDigits=prepareDigits(assets,fontConfig.scorePrefix||'score',fontConfig.scoreOverlap);
   comboDigits=prepareDigits(assets,fontConfig.comboPrefix||'combo',fontConfig.comboOverlap);
   rebuild();renderForm();
  }
  function component(ctx,id,callback){const c=current[id];if(!componentVisible(id))return;ctx.save();ctx.globalAlpha=c.opacity/100;const pos=anchor(id);ctx.translate(pos.x,pos.y);ctx.scale(c.size/100,c.size/100);ctx.textBaseline='middle';callback({...c,regionWidth:pos.width,regionHeight:pos.height});ctx.restore();}
  function recordBounds(id,ctx,x,y,width,height){const m=ctx.getTransform();measuredBounds.set(id,{left:m.e+x*m.a,top:m.f+y*m.d,width:Math.max(4,Math.abs(width*m.a)),height:Math.max(4,Math.abs(height*m.d))});}
  const lastTextMetrics=new Map();
  function text(ctx,id,value,{fontSize=16,color=colors.ink,align='center',label=false,inheritArt=false}={}){
   const point = placement(id,frame);
   fontSize = point?.fontSize ?? fontSize;
   align = point?.align ?? align;
   value = point?.caption ?? value;
   component(ctx,id,c=>{
    const font=followSkin&&custom[id].follow&&inheritArt&&(id==='combo'?comboDigits:scoreDigits);
    // A grouping separator is optional. A missing digit still requires text.
    const parts=font&&Array.from(font.parts.has(',')?String(value):String(value).replace(/,/g,''),ch=>font.parts.get(ch));
    if(parts?.length&&parts.every(Boolean)){
     const overlap=font.overlap*fontSize;
     const total=parts.reduce((sum,part)=>sum+part.aspect*fontSize,0)-overlap*(parts.length-1);
     const maxWidth=point?.maxWidth??(id==='combo'?c.regionWidth*100/c.size:Infinity);
     const scale=Math.min(1,maxWidth/Math.max(total,1));
     const width=total*scale;
     let x=align==='left'?0:align==='right'?-width:-width/2;
     recordBounds(id,ctx,x,-fontSize*scale/2,width,fontSize*scale);
     for(const {img,y,h,aspect} of parts){
      const w=aspect*fontSize*scale;
      ctx.drawImage(img,0,y,img.naturalWidth,h,x,-fontSize*scale/2,w,fontSize*scale);
      x+=w-overlap*scale;
     }
     return;
    }

    ctx.font=(label?550:650)+' '+fontSize+'px Inter, "Segoe UI Variable", "Segoe UI", "Microsoft YaHei UI", sans-serif';
    ctx.textAlign=align;
    ctx.fillStyle=color;
    ctx.shadowColor='#050910c9';
    ctx.shadowBlur=3;
    const content=String(value);
    let metrics=lastTextMetrics.get(id);
    if(!metrics||metrics.content!==content||metrics.fontSize!==fontSize||metrics.label!==label){
     metrics={content,fontSize,label,width:ctx.measureText(content).width};
     lastTextMetrics.set(id,metrics);
    }
    const measured=Math.min(metrics.width,point?.maxWidth??Infinity);
    recordBounds(id,ctx,align==='left'?0:align==='right'?-measured:-measured/2,-fontSize*.56,measured,fontSize*1.12);
    if(point?.maxWidth)ctx.fillText(String(value),0,0,point.maxWidth);
    else ctx.fillText(String(value),0,0);
   });
  }
  function draw(ctx,data){
   frame=getGeometry();
   updateDOM(frame);
   measuredBounds.clear();
   const score=integerFormat.format(Math.max(0,Math.round(Number(data.score)||0)));
   const best=data.best==null?'—':integerFormat.format(Math.max(0,Math.round(Number(data.best)||0)));
   const label={fontSize:11,color:colors.muted,label:true};
   text(ctx,'scoreLabel','分数', {...label,align:'left'});
   text(ctx,'score',score,{fontSize:38,align:'left',inheritArt:true});
   text(ctx,'accuracyLabel','准确率',label);
   text(ctx,'accuracy',data.accuracy.toFixed(2)+'%',{fontSize:25,color:colors.accent,inheritArt:true});
   text(ctx,'bpmLabel','BPM',{...label,align:'right'});
   text(ctx,'bpm',data.bpm,{fontSize:25,align:'right',inheritArt:true});

   // Leave the hit area clear of diagnostic text in short, edge-to-edge layouts.
   const compactDetails = frame.compact && frame.screen.height<470;
   for(const [id,value,align] of [
    ['offset','偏差 '+(data.offset>=0?'+':'')+data.offset.toFixed(1)+' ms','left'],
    ['ur','UR '+data.ur.toFixed(1),'center'],
    ['speed','速度 '+data.speed.toFixed(1)+'×','center'],
    ['bestLabel','最佳成绩','right'],
    ['best',best,'right'],
   ]){
    if(!compactDetails||!placement(id,frame))text(ctx,id,value,{...label,align,color:id==='best'?colors.ink:colors.muted});
   }

   const names=['MAX','300','200','100','50','MISS'];
   gradeIds.forEach((id,i)=>{
    const barId=id+'Bar';
    const placementWidth=placement(barId,frame)?.length;
    const color=i===0?colors.accent:i===5?colors.miss:colors.muted;
    component(ctx,barId,c=>{
     const length=placementWidth??Math.min(72,c.regionWidth*.12);
     ctx.globalAlpha*=.42;
     ctx.fillStyle=color;
     ctx.fillRect(-length/2,-1,length,2);
     recordBounds(barId,ctx,-length/2,-4,length,8);
    });
    text(ctx,id+'Label',names[i],{fontSize:frame.compact?9:11,color,label:true});
    text(ctx,id+'Count',data.counts[i],{fontSize:13,inheritArt:true});
   });

   if(data.guide)text(ctx,'judgeGuide',data.guide,{...label,fontSize:9});
   if(data.combo>1){
    text(ctx,'combo',integerFormat.format(data.combo),{fontSize:(frame.compact?30:37)*data.comboScale,inheritArt:true});
    text(ctx,'comboLabel','连击',{fontSize:10,color:colors.accent,label:true});
   }
   component(ctx,'progress',c=>{
    const length=placement('progress',frame)?.length??c.regionWidth*.94;
    recordBounds('progress',ctx,-length/2,-5,length,10);
    ctx.fillStyle='#b6c3d342';ctx.fillRect(-length/2,-1,length,2);
    ctx.fillStyle=colors.accent;ctx.fillRect(-length/2,-1,length*limit(data.progress,0,1),2);
   });
   text(ctx,'progressText',Math.round(data.progress*100)+'%',{...label,align:'right'});
   frame=null;
  }
  function exportLayout(){return {version:2,followSkin,components:structuredClone(custom)};}
  function importLayout(value){followSkin=!!value.followSkin;custom=Object.fromEntries(adaptiveDefaults.map(base=>[base.id,normalise(value.components?.[base.id],base)]));persist();}
  function updateComponent(id,patch,{save=true}={}){if(!current[id])return;custom[id]=normalise({...get(id),...patch,follow:false},defaultById[id]);if(save)persist();else{rebuild();renderForm();onChange();}}
  function bounds(id){
    const base=adaptiveDefaults.find(d=>d.id===id),c=current[id];
    if(base?.dom){const r=document.getElementById(base.dom).getBoundingClientRect();if(r.width&&r.height)return {left:r.left,top:r.top,width:r.width,height:r.height};}
    const measured=measuredBounds.get(id);if(measured&&c.visible)return {...measured};
    const point=anchor(id);return {left:point.x-30,top:point.y-10,width:60,height:20};
  }
  function select(id){if(!current[id])return;selected=id;panel.open=true;renderForm();}
  rebuild();renderForm();return Object.freeze({get,anchor,bounds,select,exportLayout,importLayout,updateComponent,commit:persist,draw,setSkin,refreshPosition:()=>updateDOM(),refresh:()=>{rebuild();renderForm();},snapshot:()=>{frame=getGeometry();const components=Object.fromEntries(adaptiveDefaults.map(({id})=>[id,get(id)]));frame=null;return {followSkin,components};},panel});
 }
 window.ManiaHUD=Object.freeze({create,defaults,adaptiveDefaults,key:KEY,legacyKey:LEGACY_KEY});
})();
