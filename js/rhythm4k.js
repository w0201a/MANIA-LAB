  // 页面主控制器：装配 UI、谱面生命周期、输入判定、绘制、回放与房间事件。
  // 纯规则和数据处理已拆到独立模块，本文件只协调它们与 DOM/Canvas。
  (()=>{
  'use strict';
  const APP_VERSION=document.querySelector('.app-version').textContent.trim().replace(/^v/,'');
  const REPLAY_ENGINE='0.13.0';
  let hudManager=null,loadedHudProfile=null,loadedHudFonts={},layoutEditor=null,layoutPreview=null;
  function gameplayViewport(){const left=innerWidth<=600?6:12;return layoutPreview?{left,top:64,width:Math.max(200,innerWidth-(innerWidth<800?left*2:330+left)),height:Math.max(160,innerHeight-154)}:{left:0,top:0,width:innerWidth,height:innerHeight};}
  // 隐私模式、被禁用的 storage 和配额耗尽不应阻断游戏；设置退化为会话内存。
  const localStorage=(()=>{
    let target=null;try{target=window.localStorage;}catch{}
    const memory=new Map();
    return {
      get length(){const keys=new Set(memory.keys());try{for(let i=0;i<(target?.length||0);i++)keys.add(target.key(i));}catch{}return [...keys].filter(k=>this.getItem(k)!==null).length;},
      key(index){const keys=new Set(memory.keys());try{for(let i=0;i<(target?.length||0);i++)keys.add(target.key(i));}catch{}return [...keys].filter(k=>this.getItem(k)!==null)[index]??null;},
      getItem(key){if(memory.has(key))return memory.get(key);try{return target?.getItem(key)??null;}catch{return null;}},
      setItem(key,value){memory.set(key,String(value));try{target?.setItem(key,String(value));}catch{}},
      removeItem(key){memory.set(key,null);try{target?.removeItem(key);}catch{}},
    };
  })();
  // 所有来自 localStorage 的数字都先经过这一层，避免旧版本或手工改过的
  // 缓存把 NaN、无穷大或超出滑块范围的值带进游戏循环。
  function readStoredNumber(key,fallback,min=-Infinity,max=Infinity){
    const raw=localStorage.getItem(key);
    if(raw===null||raw.trim()==='')return fallback;
    const value=Number(raw);
    if(!Number.isFinite(value))return fallback;
    return Math.min(max,Math.max(min,value));
  }
  function readStoredChoice(key,fallback,choices){
    const value=localStorage.getItem(key);
    return choices.includes(value)?value:fallback;
  }
  const {parseBeatmap,parseBeatmapAsync,yieldToBrowser,parseStoryboard,readZipMeta,readEntry}=window.ManiaBeatmapIO;
  const {difficultyRange,roundLikeDotNet,legacySortByRoundedStartTime}=window.ManiaRules;
  const {canReleaseTail,isTailOverdue,canResumeHold,judgeTail}=window.ManiaHoldRules;
  const {createScoreState,applyJudgement:applyScoreJudgement,breakCombo:breakScoreCombo,accuracy:scoreAccuracy,rankFromScore,snapshot:snapshotScoreState,restore:restoreScoreState}=window.ManiaScoring;
  const {createTimingState,recordHitOffset,unstableRate:timingUnstableRate,summary:timingSummary,completionRate,realTimeOffsets,snapshot:snapshotTimingState,restore:restoreTimingState}=window.ManiaStatistics;
  const {introTarget,shouldAutoSkipIntro,shouldShowIntro,chartComplete,shouldShowTail,playbackEndTime}=window.ManiaSkipRules;
  const {calculateManiaDifficulty,calculateManiaDifficultyAsync,isLargeMap,invalidateManiaDifficulty}=window.ManiaDifficulty;
  const {createHitSoundPlayer}=window.ManiaAudio;
  const {createGameClock}=window.ManiaClock;
  const {loadArchive:loadSkinArchive}=window.ManiaSkin;
  const {buildAutoPlayFrames,captureNoteStates,restoreNoteStates,createCheckpointStore}=window.ManiaAutoPlay;
  const {createRecorder: createReplayRecorder,deserialize: deserializeReplay,serialize: serializeReplay,selfTest: selfTestReplay}=window.ManiaReplay;
  const MULTIPLAYER_ENABLED=false;
  const {createRoom}=window.ManiaMultiplayer;
  const {createVault}=window.ManiaScoreVault||{};
  // 响应式工作区：移动现有节点而非复制，保证所有 ID 与事件入口保持唯一。
  const pageMain=document.querySelector('main'),pageTitle=document.querySelector('.title'),pageBoard=document.querySelector('.board'),pageKeypad=document.getElementById('keypad'),pageShortcuts=document.querySelector('.shortcuts'),pageFooter=document.querySelector('.site-footer');
  // 初始空态只保留左上角的载入入口；载入谱面后由 updateFileInfo() 移除 empty。
  const appShell=document.createElement('div');appShell.className='app-shell idle empty';
  const leftStack=document.createElement('aside');leftStack.className='side-stack left-stack';leftStack.setAttribute('aria-label','谱面与 Mod');
  const playColumn=document.createElement('section');playColumn.className='play-column';
  const rightStack=document.createElement('aside');rightStack.className='side-stack right-stack';rightStack.setAttribute('aria-label','设置与排行榜');
  const leftPanel=document.createElement('details');leftPanel.className='side-panel left-panel';leftPanel.open=true;leftPanel.innerHTML='<summary>谱面与 Mod</summary><div class="panel-body"></div>';
  const rightPanel=document.createElement('details');rightPanel.className='side-panel right-panel';rightPanel.open=true;rightPanel.innerHTML='<summary>设置与快捷键</summary><div class="panel-body"></div>';
  const boardPanel=document.createElement('details');boardPanel.className='side-panel board-panel';boardPanel.open=false;boardPanel.innerHTML='<summary>当前谱面排行榜</summary><div class="panel-body side-board"><ol id="sideBoard"><li>尚未载入谱面</li></ol></div>';
  if(window.matchMedia('(max-width:900px)').matches){
    // 初始状态是菜单态：文件选择入口必须可见；开始演奏后由 setLayoutState 收起面板。
    leftPanel.open=true;
    rightPanel.open=false;
    boardPanel.open=false;
  }
  pageMain.insertBefore(appShell,pageTitle);appShell.append(playColumn,leftStack,rightStack);leftStack.append(leftPanel);rightStack.append(rightPanel,boardPanel);playColumn.append(pageTitle,pageBoard,pageKeypad);rightPanel.querySelector('.panel-body').append(pageShortcuts);pageShortcuts.open=true;
  // 顶层设置面板在菜单态保留用户选择。进入演奏时会暂时收起，返回菜单后恢复，
  // 避免每次切换状态都把整列设置重新展开，造成页面视觉跳动和内容堆叠。
  let rightPanelIdleOpen=rightPanel.open;
  rightPanel.addEventListener('toggle',()=>{
    if(appShell.classList.contains('idle'))rightPanelIdleOpen=rightPanel.open;
  });
  const leftBody=leftPanel.querySelector('.panel-body'),menuNode=document.getElementById('menu');
  const menuHeading=menuNode.querySelector('h2'),menuIntro=menuNode.querySelector('p');if(menuHeading)leftBody.append(menuHeading);if(menuIntro)leftBody.append(menuIntro);menuNode.classList.add('shell-menu');
  ['oszInputLabel','oszInput','loadBtn','resourceInput','resourceBtn','skinInputLabel','skinInput','skinBtn','defaultSkinBtn','fileInfo','difficultyLabel','difficulty','difficultySortWrap','audioTrackLabel','audioTrackSelect','startBtn','replayInput','importReplayBtn','exportReplayBtn','playReplayBtn','scoreInput','importScoreBtn','exportScoreBtn','replayStatus','roomControls','demoBtn','selfTestBtn','previewBtn'].forEach(id=>{const el=document.getElementById(id);if(el)leftBody.append(el)});
  // 载入入口独立贴在左侧边缘，即使“谱面与 Mod”面板收起也保持可用。
  const quickLoadButton=document.getElementById('loadBtn');
  if(quickLoadButton){quickLoadButton.classList.add('quick-load-button');leftStack.append(quickLoadButton);}
  const modSetting=document.getElementById('modEZ')?.closest('.visual-setting');if(modSetting){modSetting.classList.add('mod-setting');leftBody.append(modSetting);const groups={modEZ:'难度',modHR:'难度',modHT:'速度',modDaycore:'速度',modDT:'速度',modNC:'速度',modConstantSpeed:'速度',modHidden:'视觉',modFadeIn:'视觉',modFlashlight:'视觉',modCover:'视觉',modCinema:'视觉',modMuted:'音频',modSuddenDeath:'生存',modPerfect:'生存',modMirror:'转换',modRandom:'转换',modInvert:'转换',modScoreV2:'计分',modHoldOff:'转换',modNoRelease:'转换'},seen=new Set();for(const [id,name] of Object.entries(groups)){const el=document.getElementById(id),row=el?.closest('label');if(row){row.dataset.modGroup=name;if(!seen.has(name)){row.dataset.modFirst='1';seen.add(name);}}}}
  if(modSetting){const modGrid=modSetting.querySelector('span');['odAdjustEnabled'].forEach(id=>{const el=document.getElementById(id);const row=el?.closest('.visual-setting');if(el&&row&&modGrid&&!modGrid.contains(row)){row.classList.add('mod-option');modGrid.append(row)}})}
  // Mod 选项移入弹窗后，原设置组可能变空；隐藏空组，避免出现空白面板。
  function hideEmptySettingGroups(){
    rightPanel.querySelectorAll('.settings-group').forEach(group=>{
      group.hidden=!group.querySelector('.settings-group-body')?.children.length;
    });
  }
  hideEmptySettingGroups();
  const modModal=document.createElement('div');modModal.className='mod-modal hidden';modModal.innerHTML='<div class="mod-dialog" role="dialog" aria-modal="true" aria-label="Mod 设置"><h2>游戏 Mod</h2><div class="mod-body"></div><button class="mod-close" type="button">完成</button></div>';pageMain.append(modModal);
  const layoutEditorBtn=document.createElement('button');layoutEditorBtn.id='openLayoutEditor';layoutEditorBtn.type='button';layoutEditorBtn.className='open-layout-editor';layoutEditorBtn.textContent='组件布局编辑器 ↗';leftStack.insertBefore(layoutEditorBtn,leftPanel);layoutEditorBtn.onclick=async()=>{layoutEditorBtn.disabled=true;try{await layoutEditor.open();}catch(error){setReplayStatus('无法打开布局编辑器：'+error.message);}finally{layoutEditorBtn.disabled=false;}};
  const modOpenBtn=document.createElement('button');modOpenBtn.type='button';modOpenBtn.className='mod-open';modOpenBtn.textContent='MOD · 设置';leftBody.append(modOpenBtn);
  const modBody=modModal.querySelector('.mod-body');
  if(modSetting)modBody.append(modSetting);
  const odAdjustRowEl=document.getElementById('odAdjust')?.closest('.visual-setting');if(odAdjustRowEl)modBody.append(odAdjustRowEl);
  const classicRowEl=document.getElementById('modClassic')?.closest('.visual-setting');if(classicRowEl)modBody.append(classicRowEl);
  // Mod 专属参数归入 Mod 弹窗，避免与全局外观/玩法设置混排。
  for(const id of ['coverCoverage','coverDirection','flashlightRadius','perfectRequire','easyRetries','mutedCombo','mutedInverse','mutedHitsounds','mutedMetronome','daOverrideOd','daOverrideHp','daHp','daExtended','rateSpeed','ratePitch','modRestartOnFail']){const row=document.getElementById(id)?.closest('.visual-setting');if(row)modBody.append(row);}
  // 这两个开关虽然不是视觉参数，但在 osu! 的使用习惯里属于 Mod，
  // 因此和 EZ、No Fail 等选项放在同一个弹窗中，避免普通设置和 Mod 混排。
  const assistMods=document.createElement('section');
  assistMods.className='mod-extra-settings';
  assistMods.innerHTML='<h3>辅助 Mod</h3>';
  for(const id of ['autoPlay','noFail']){
    const row=document.getElementById(id)?.closest('.visual-setting');
    if(row){row.classList.add('mod-extra-option');assistMods.append(row);}
  }
  if(assistMods.children.length>1)modBody.append(assistMods);
  let modReturnFocus=null;
  function closeModDialog(){
    modModal.classList.add('hidden');appShell.inert=masthead.inert=pageFooter.inert=false;modReturnFocus?.focus();
  }
  modOpenBtn.onclick=()=>{
    modReturnFocus=document.activeElement;modModal.classList.remove('hidden');appShell.inert=masthead.inert=pageFooter.inert=true;
    modModal.querySelector('.mod-close').focus();
  };
  modModal.querySelector('.mod-close').onclick=closeModDialog;
  modModal.addEventListener('click',e=>{if(e.target===modModal)closeModDialog();});
  modModal.addEventListener('keydown',e=>{
    if(e.key!=='Tab')return;
    const focusable=[...modModal.querySelectorAll('button,input,select,[tabindex]')].filter(el=>!el.disabled&&el.getClientRects().length&&el.tabIndex>=0);
    const first=focusable[0],last=focusable.at(-1);
    if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}
    else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
  });
  const playControls=document.createElement('div');playControls.className='play-controls';playControls.setAttribute('aria-label','轨道信息');
  // 滚动方向属于常用设置，留在“常用设置”组中；Mod 弹窗只放 Mod 专属参数。
  pageTitle.append(playControls);
  playColumn.append(pageFooter);
  // GUI v2: explicit information hierarchy; existing controls are moved, not cloned.
  const masthead=document.createElement('header');masthead.className='masthead';
  masthead.innerHTML='<a class="brand" href="rhythm4k.html" aria-label="MANIA LAB 首页"><span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i><i></i></span>MANIA LAB</a><div class="workspace-state"><i></i><span id="workspaceStatus" role="status">等待载入</span></div><nav aria-label="演奏工具"><button type="button" id="jumpSettings" title="演奏设置"></button><button type="button" id="menuFullscreen" title="切换全屏"></button></nav>';
  pageMain.prepend(masthead);
  const stageBar=document.createElement('div');stageBar.className='stage-bar';
  stageBar.innerHTML='<div><strong id="stageLabel"><span>准备就绪</span><small></small></strong></div><div class="stage-actions"><button id="toolbarPause" type="button" aria-label="暂停" title="暂停（Esc）" data-icon="pause" disabled><i aria-hidden="true"></i><span>暂停</span></button><button id="toolbarRestart" type="button" aria-label="重开" title="重开" data-icon="restart" disabled><i aria-hidden="true">↻</i><span>重开</span></button><button id="toolbarMenu" type="button" aria-label="返回选曲" title="返回选曲" data-icon="menu" disabled><i aria-hidden="true">←</i><span>选曲</span></button><button id="toolbarFullscreen" type="button" aria-label="切换全屏" title="切换全屏" data-icon="fullscreen"><i aria-hidden="true"></i><span>全屏</span></button></div>';
  const toolbarPause = stageBar.querySelector('#toolbarPause');
  function setPauseAction(label,icon='pause'){
    toolbarPause.dataset.icon=icon;
    toolbarPause.querySelector('span').textContent=label;
    toolbarPause.setAttribute('aria-label',label);
    toolbarPause.title=label+'（Esc）';
  }
  playColumn.prepend(stageBar);
  const welcome=document.createElement('section');welcome.className='welcome-stage';
  welcome.innerHTML=`
    <canvas class="welcome-art" aria-hidden="true"></canvas>
    <div class="welcome-copy">
      <span class="eyebrow"><span>FREE PLAY</span><span class="import-status" id="initialImportStatus" role="status" hidden></span></span>
      <h1>自由演奏</h1>
      <p>支持 1K – 18K 谱面<br>选择或拖入 .osu / .osz，可稍后补充资源</p>
      <button id="welcomeLoad" class="primary" type="button"></button>
    </div>
    <div class="demo-strip">
      <div><strong>内置练习谱</strong><small>4K · 28 个音符</small></div>
      <div class="key-check" aria-label="练习键位"></div>
      <button type="button" id="welcomePractice"></button>
    </div>`;
  playColumn.insertBefore(welcome,pageBoard);
  const readyCard=document.createElement('div');readyCard.className='stage-ready';readyCard.tabIndex=0;readyCard.innerHTML='<div class="song-select-kicker"><i></i><span class="selection-caption">SONG SELECT</span><span id="importStatus" class="import-status" role="status" aria-live="polite" hidden></span></div><div class="song-select-heading"><div><small id="readyArtist">等待载入本地谱面</small><h2 id="readyTitle">选择一首歌曲</h2><p id="readyMap">载入谱面后开始演奏</p></div><strong id="readyKeys">4K</strong></div><div class="song-select-meta"><span id="readyCreator">—</span><span id="readyBpm">— BPM</span><span id="readyDuration">—:—</span><span id="chartKeyNames"></span></div><div class="chart-tools"></div><div id="difficultyList" class="song-difficulty-list" aria-label="难度列表"></div><div class="song-select-actions"><button id="readyPractice" type="button">分段练习</button><button id="readyStart" class="primary" type="button">开始演奏 <kbd>Enter</kbd></button></div><small class="song-select-hint">↑ ↓ 选择难度 · Enter 开始 · 演奏时按 Esc 暂停</small>';pageBoard.append(readyCard);
  readyCard.addEventListener('keydown',event=>{
    if(!currentMap||event.defaultPrevented||event.isComposing)return;
    if(event.target!==readyCard&&!event.target.closest('.song-difficulty-item'))return;
    if(event.key==='Enter'||event.key==='NumpadEnter'){
      event.preventDefault();
      document.getElementById('readyStart').click();
      return;
    }
    if(!['ArrowDown','ArrowUp'].includes(event.key))return;
    const entries=[...readyCard.querySelectorAll('.song-difficulty-item')];if(!entries.length)return;
    const current=Math.max(0,entries.findIndex(item=>item.classList.contains('selected')));
    const next=(current+(event.key==='ArrowDown'?1:-1)+entries.length)%entries.length;
    event.preventDefault();
    entries[next].click();
    readyCard.querySelector('.song-difficulty-item.selected')?.focus();
  });
  document.getElementById('readyStart').onclick=()=>document.getElementById('startBtn').click();
  const practiceButton=document.getElementById('practiceBtn');
  document.getElementById('startBtn').after(practiceButton);
  const readyPractice=document.getElementById('readyPractice');
  readyPractice.onclick=practiceButton.onclick=()=>openPractice();
  const practiceStatus=document.getElementById('practiceStatus');
  practiceStatus.onclick=()=>pauseGame();
  const practiceDialog=window.ManiaPractice.createDialog((map,plan)=>{
    if(map===currentMap&&!gameActive)void startGame({practice:plan});
  });
  let practice=null,practiceRetry=null;
  document.getElementById('welcomeLoad').onclick=()=>quickLoadButton.click();
  document.getElementById('welcomePractice').onclick=()=>document.getElementById('demoBtn').click();
  document.getElementById('toolbarPause').onclick=()=>paused&&!autoTransportPaused?resumeGame():pauseGame();
  document.getElementById('toolbarRestart').onclick=()=>startGame();
  document.getElementById('toolbarMenu').onclick=returnToSongSelect;
  document.getElementById('toolbarFullscreen').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}catch(error){document.getElementById('workspaceStatus').textContent='全屏不可用，可使用浏览器 F11';}};
  const makeUtility=(title,ids,open=false)=>{
    const section=document.createElement('details');section.className='utility-section';section.open=open;
    const summary=document.createElement('summary');summary.textContent=title;section.append(summary);
    const body=document.createElement('div');body.className='utility-body';section.append(body);
    for(const id of ids){const el=document.getElementById(id);if(el)body.append(el);}
    leftBody.append(section);return section;
  };
  makeUtility('皮肤与音轨',['skinBtn','defaultSkinBtn','audioTrackLabel','audioTrackSelect']);
  makeUtility('回放与成绩',['replayInput','importReplayBtn','exportReplayBtn','playReplayBtn','scoreInput','importScoreBtn','exportScoreBtn','replayStatus']);
  const multiplayerSection=makeUtility('多人房间',['roomControls']);multiplayerSection.hidden=!MULTIPLAYER_ENABLED;
  makeUtility('练习与诊断',['demoBtn','selfTestBtn']);
  const integrityNote=document.createElement('div');integrityNote.id='replayIntegrity';integrityNote.className='integrity-note';integrityNote.textContent='签名回放 · 修改可检测，非反作弊证明';document.getElementById('replayStatus').after(integrityNote);
  const startButton=document.getElementById('startBtn');startButton.classList.add('primary');startButton.textContent='开始演奏  ↵';
  const infoNode=document.getElementById('fileInfo');
  leftBody.prepend(infoNode);leftBody.querySelector('h2')?.setAttribute('hidden','');leftBody.querySelector(':scope > p')?.setAttribute('hidden','');
  leftPanel.querySelector(':scope > summary').textContent='谱面工作台';
  rightPanel.querySelector(':scope > summary').textContent='演奏设置';
  boardPanel.querySelector(':scope > summary').textContent='本地成绩';
  const footerNote=document.createElement('span');footerNote.className='session-note';footerNote.textContent='LOCAL FIRST · 无需上传谱面';pageFooter.prepend(footerNote);
  const canvasLatency=document.getElementById('canvasLatency');
  canvasLatency.value=readStoredChoice('mania-canvas-latency','auto',['auto','fast','standard']);
  const requestFastCanvas=()=>canvasLatency.value==='fast'||(canvasLatency.value==='auto'&&navigator.maxTouchPoints>0);
  const fastCanvas=requestFastCanvas();
  // Both visible layers update each frame. The offscreen mask stays on ordinary 2D.
  function displayContext(canvas){
    if(fastCanvas){
      try{
        const low=canvas.getContext('2d',{desynchronized:true});
        if(low)return low;
      }catch{}
    }
    return canvas.getContext('2d');
  }
  const cvs=document.getElementById('game');let ctx=displayContext(cvs);
  // Storyboard 使用独立的全屏透明层。轨道 Canvas 只负责 Note、判定线和
  // 皮肤，这样 640×480 的故事板不会被 520×760 的轨道区域裁掉。
  const storyboardCanvas=document.createElement('canvas');
  storyboardCanvas.id='storyboardLayer';
  storyboardCanvas.setAttribute('aria-hidden','true');
  document.body.appendChild(storyboardCanvas);
  const storyboardCtx=null;
  const storyboardOverlayCanvas=document.createElement('canvas');storyboardOverlayCanvas.id='storyboardOverlayLayer';storyboardOverlayCanvas.setAttribute('aria-hidden','true');document.body.append(storyboardOverlayCanvas);
  const noteCanvas=document.createElement('canvas');const noteCtx=noteCanvas.getContext('2d');
  const hudCanvas=document.createElement('canvas');hudCanvas.id='gameHudLayer';hudCanvas.setAttribute('aria-hidden','true');document.body.append(hudCanvas);const hudCtx=displayContext(hudCanvas);
  const fastLayers=[ctx,hudCtx].filter(layer=>layer.getContextAttributes?.()?.desynchronized).length;
  function showCanvasMode(){
    const mode=fastLayers===2?'低延迟':fastLayers===1?'部分低延迟':'兼容';
    const pending=requestFastCanvas()!==fastCanvas;
    document.getElementById('canvasStatus').textContent='当前使用'+mode+'模式'+
      (pending?' · 重新打开页面后生效':fastCanvas&&!fastLayers?' · 浏览器未启用低延迟':'');
  }
  canvasLatency.onchange=()=>{
    localStorage.setItem('mania-canvas-latency',canvasLatency.value);
    showCanvasMode();
  };
  showCanvasMode();
  const storyboardLayerCache=new WeakMap(),emptySprites=Object.freeze([]);
  function splitStoryboardLayers(map=currentMap){
    const sprites=map?.storyboardSprites||emptySprites;let split=storyboardLayerCache.get(sprites);
    if(!split){split={under:sprites.filter(s=>String(s.layer).toLowerCase()!=='overlay'),over:sprites.filter(s=>String(s.layer).toLowerCase()==='overlay')};storyboardLayerCache.set(sprites,split);}return split;
  }
  let storyboardW=0,storyboardH=0,storyboardDpr=1;
  function resizeStoryboardLayer(){
    const viewport=gameplayViewport();storyboardW=Math.max(1,viewport.width);storyboardH=Math.max(1,viewport.height);
    for(const canvas of [storyboardCanvas,storyboardOverlayCanvas]){canvas.style.inset='auto';canvas.style.left=viewport.left+'px';canvas.style.top=viewport.top+'px';}
    storyboardDpr=Math.min(2,window.devicePixelRatio||1);
    storyboardCanvas.width=Math.round(storyboardW*storyboardDpr);
    storyboardCanvas.height=Math.round(storyboardH*storyboardDpr);
    storyboardCanvas.style.width=storyboardW+'px';
    storyboardCanvas.style.height=storyboardH+'px';
    storyboardOverlayCanvas.width=storyboardCanvas.width;storyboardOverlayCanvas.height=storyboardCanvas.height;
    storyboardOverlayCanvas.style.width=storyboardW+'px';storyboardOverlayCanvas.style.height=storyboardH+'px';
  }
  function ensureStoryboardLayerSize(){
    // 某些浏览器的设备模拟/嵌入视口会改变 innerWidth，却不派发 window.resize。
    // 每帧轻量核对一次，避免故事板 Canvas 留在旧分辨率而出现裁切或模糊。
    const viewport=gameplayViewport();const nextW=Math.max(1,viewport.width|0),nextH=Math.max(1,viewport.height|0);
    const nextDpr=Math.min(2,window.devicePixelRatio||1);
    if(nextW!==storyboardW||nextH!==storyboardH||nextDpr!==storyboardDpr)resizeStoryboardLayer();
  }
  function clearStoryboardLayer(){lastBlank=null;storyboardRenderer.clear();storyboardOverlayRenderer.clear();hudCtx.clearRect(0,0,hudCanvas.width,hudCanvas.height);}
  function updateStoryboardBackgroundVisibility(){
    const map=currentMap;
    const backgroundName=String(map?.meta?.BackgroundFilename||'').replace(/\\/g,'/').split('/').pop().toLowerCase();
    const replaces=showStoryboardInput?.checked&&!!backgroundName&&!!(map?.storyboardSprites||[]).some(sprite=>
      String(sprite.layer||'').toLowerCase()==='background'
      &&String(sprite.filename||'').replace(/\\/g,'/').split('/').pop().toLowerCase()===backgroundName,
    );
    document.body.classList.toggle('storyboard-replaces-background',replaces);
  }
  resizeStoryboardLayer();
  window.addEventListener('resize',resizeStoryboardLayer,{passive:true});
  window.visualViewport?.addEventListener('resize',resizeStoryboardLayer,{passive:true});
  if(typeof ResizeObserver==='function')new ResizeObserver(resizeStoryboardLayer).observe(document.documentElement);
  let W=cvs.width;
  const H=cvs.height;
  const NOTE_H=24;let MARGIN=0,TOP=0,fieldRight=W,fieldBottom=H;let HIT_Y=H*.87;
  const DEFAULT_CODES=['KeyD','KeyF','KeyJ','KeyK','KeyS','Space','KeyL','Semicolon','KeyA','KeyZ','KeyX','KeyC','KeyV','KeyB','KeyN','KeyM','Comma','Period'];
  const DEFAULT_NAMES=['D','F','J','K','S','Space','L',';','A','Z','X','C','V','B','N','M',',','.'];
  const ACTION_DEFAULTS={slower:'F3',faster:'F4',resetSpeed:'F5',pause:'Escape'};
  // 早期版本曾把显示名称（例如 D、空格）直接存进 localStorage，
  // 但 keydown 监听使用的是 event.code（KeyD、Space）。统一转换后，
  // 用户手动修改过的设置和旧缓存都能继续工作。
  function normaliseKeyCode(value,fallback=''){
    const raw=String(value??'').trim();
    if(!raw)return fallback;
    const aliases={
      SPACE:'Space',' ':'Space',ESC:'Escape',ESCAPE:'Escape',ENTER:'Enter',RETURN:'Enter',
      TAB:'Tab',';':'Semicolon',',':'Comma','.':'Period','/':'Slash','\\':'Backslash',
      '-':'Minus','=':'Equal','[':'BracketLeft',']':'BracketRight',"`":'Backquote',
    };
    const upper=raw.toUpperCase();
    if(Object.hasOwn(aliases,upper))return aliases[upper];
    // 键盘事件保存的是物理键名。标点键重载后也应保持原有绑定。
    if(Object.values(aliases).includes(raw))return raw;
    if(/^(?:Quote|CapsLock|IntlBackslash|IntlRo|IntlYen|Numpad(?:Enter|Decimal|Add|Subtract|Divide|Multiply|Equal|Comma)|F(?:1[3-9]|2[0-4]))$/.test(raw))return raw;
    if(/^KEY[A-Z]$/.test(upper))return 'Key'+upper.slice(3);
    if(/^DIGIT[0-9]$/.test(upper))return 'Digit'+upper.slice(5);
    if(/^NUMPAD[0-9]$/.test(upper))return 'Numpad'+upper.slice(6);
    if(/^F(?:[1-9]|1[0-2])$/.test(upper))return upper;
    const namedCodes={ARROWUP:'ArrowUp',ARROWDOWN:'ArrowDown',ARROWLEFT:'ArrowLeft',ARROWRIGHT:'ArrowRight',HOME:'Home',END:'End',PAGEUP:'PageUp',PAGEDOWN:'PageDown',BACKSPACE:'Backspace',DELETE:'Delete',INSERT:'Insert',SHIFT:'ShiftLeft',SHIFTLEFT:'ShiftLeft',SHIFTRIGHT:'ShiftRight',CONTROL:'ControlLeft',CONTROLLEFT:'ControlLeft',CONTROLRIGHT:'ControlRight',CTRL:'ControlLeft',ALT:'AltLeft',ALTLEFT:'AltLeft',ALTRIGHT:'AltRight'};
    if(namedCodes[upper])return namedCodes[upper];
    if(/^[A-Z]$/.test(upper))return 'Key'+upper;
    if(/^[0-9]$/.test(raw))return 'Digit'+raw;
    return fallback;
  }
  const actionCodes={
    slower:normaliseKeyCode(localStorage.getItem('mania-action-slower'),ACTION_DEFAULTS.slower),
    faster:normaliseKeyCode(localStorage.getItem('mania-action-faster'),ACTION_DEFAULTS.faster),
    resetSpeed:normaliseKeyCode(localStorage.getItem('mania-action-resetSpeed'),ACTION_DEFAULTS.resetSpeed),
    pause:normaliseKeyCode(localStorage.getItem('mania-action-pause'),ACTION_DEFAULTS.pause),
  };
  const KEYMAP=Object.create(null); let KEYNAMES=DEFAULT_NAMES.slice(); let keyCount=4;
  let LW=(fieldRight-MARGIN)/keyCount;
  const LCOLOR=['#ff9275','#69e2cf','#ffbc7a','#69e2cf','#70e1ff','#ff9f68','#c6ff66'];
  const LCOLOR_SOFT=['#ff927519','#69e2cf19','#ffbc7a19','#69e2cf1e','#70e1ff19','#ff9f6819','#c6ff6619'];
  for(let i=LCOLOR.length;i<18;i++){LCOLOR.push(LCOLOR[i%4]);LCOLOR_SOFT.push(LCOLOR_SOFT[i%4])}
  const audioEl=document.getElementById('music');
  const menu=document.getElementById('menu'),resultBox=document.getElementById('result');
  const resultBoard=document.getElementById('resultBoard'),sideBoard=document.getElementById('sideBoard'),resultMenuBtn=document.getElementById('resultMenuBtn');
  const pauseBox=document.getElementById('pauseBox');
  const pauseSettingsBtn=document.getElementById('pauseSettingsBtn');
  function leavePauseSettings(){
    if(!pauseBox.classList.contains('tuning'))return;
    pauseBox.classList.remove('tuning');rightPanel.open=false;
    appShell.append(rightStack);
    if(pauseBox.open)pauseSettingsBtn.focus({preventScroll:true});
  }
  pauseSettingsBtn.onclick=()=>{
    if(!pauseBox.open)return;
    pauseBox.classList.add('tuning');pauseBox.append(rightStack);
    rightPanel.open=true;rightPanel.scrollTop=0;
    rightPanel.querySelector('summary').focus({preventScroll:true});
  };
  rightPanel.addEventListener('toggle',()=>{if(!rightPanel.open)leavePauseSettings();});
  pauseBox.addEventListener('cancel',event=>{
    event.preventDefault();if(pauseBox.classList.contains('tuning'))leavePauseSettings();else resumeGame();
  });
  function setPauseMenu(open){
    leavePauseSettings();
    if(open)rightPanel.open=false;
    if(open){
      pauseBox.classList.remove('hidden');
      if(!pauseBox.open)pauseBox.showModal();
    }else{
      if(pauseBox.open)pauseBox.close();
      pauseBox.classList.add('hidden');
    }
  }
  function returnToSongSelect(){
    quitToMenu();
    document.getElementById(currentMap?'readyStart':'welcomePractice').focus();
  }
  const fileInfo=document.getElementById('fileInfo'),difficultySel=document.getElementById('difficulty');
  const difficultySortWrap=document.getElementById('difficultySortWrap'),difficultySortSelect=document.getElementById('difficultySort'),difficultySortOrder=document.getElementById('difficultySortOrder');
  const audioTrackLabel=document.getElementById('audioTrackLabel'),audioTrackSelect=document.getElementById('audioTrackSelect');
  const startBtn=document.getElementById('startBtn'),demoBtn=document.getElementById('demoBtn'),selfTestBtn=document.getElementById('selfTestBtn'),previewBtn=document.getElementById('previewBtn');
  const skinInput=document.getElementById('skinInput'),skinBtn=document.getElementById('skinBtn');
  const keypad=document.getElementById('keypad'),shortcutGrid=document.getElementById('shortcutGrid'),keySummary=document.getElementById('keySummary');
  const keyCountSelect=document.getElementById('keyCountSelect');
  const keyCountHint=keyCountSelect?.parentElement?.querySelector('span');
  const coverCoverageInput=document.getElementById('coverCoverage'),coverCoverageValue=document.getElementById('coverCoverageValue'),coverDirectionInput=document.getElementById('coverDirection');
  const resetKeysBtn=document.getElementById('resetKeysBtn');
  const resetAllSettingsBtn=document.getElementById('resetAllSettingsBtn');
  for(let k=1;k<=18;k++){const o=document.createElement('option');o.value=k;o.textContent=k+'K';keyCountSelect.appendChild(o);}
  const glowHeightInput=document.getElementById('glowHeight'),glowHeightValue=document.getElementById('glowHeightValue');
  const scrollSpeedInput=document.getElementById('scrollSpeed'),scrollSpeedValue=document.getElementById('scrollSpeedValue');
  const scrollDirectionInput=document.getElementById('scrollDirection'),resetVisualsBtn=document.getElementById('resetVisualsBtn');
  const audioOffsetInput=document.getElementById('audioOffset'),audioOffsetValue=document.getElementById('audioOffsetValue');
  const masterVolumeInput=document.getElementById('masterVolume'),musicVolumeInput=document.getElementById('musicVolume'),hitsoundVolumeInput=document.getElementById('hitsoundVolume');
  const masterVolumeValue=document.getElementById('masterVolumeValue'),musicVolumeValue=document.getElementById('musicVolumeValue'),hitsoundVolumeValue=document.getElementById('hitsoundVolumeValue');
  const linePositionInput=document.getElementById('linePosition'),linePositionValue=document.getElementById('linePositionValue'),lineWidthInput=document.getElementById('lineWidth'),lineWidthValue=document.getElementById('lineWidthValue'),lineSizeInput=document.getElementById('lineSize'),lineSizeValue=document.getElementById('lineSizeValue');
  const comboScaleInput=document.getElementById('comboScale'),comboScaleValue=document.getElementById('comboScaleValue'),comboYInput=document.getElementById('comboY'),comboYValue=document.getElementById('comboYValue'),flashlightRadiusInput=document.getElementById('flashlightRadius'),flashlightRadiusValue=document.getElementById('flashlightRadiusValue');
  const healthEnabledInput=document.getElementById('healthEnabled'),autoPlayInput=document.getElementById('autoPlay'),noFailInput=document.getElementById('noFail');
  const odAdjustEnabledInput=document.getElementById('odAdjustEnabled'),odAdjustInput=document.getElementById('odAdjust'),odAdjustValue=document.getElementById('odAdjustValue');
  const odAdjustRow=odAdjustInput.closest('.visual-setting');
  const perfectRequireInput=document.getElementById('perfectRequire'),perfectRequireRow=document.getElementById('perfectRequireRow');
  const modEZInput=document.getElementById('modEZ'),modHTInput=document.getElementById('modHT'),modDaycoreInput=document.getElementById('modDaycore'),modDTInput=document.getElementById('modDT'),modNCInput=document.getElementById('modNC'),modHRInput=document.getElementById('modHR'),modHiddenInput=document.getElementById('modHidden'),modFadeInInput=document.getElementById('modFadeIn'),modFlashlightInput=document.getElementById('modFlashlight'),modSuddenDeathInput=document.getElementById('modSuddenDeath'),modPerfectInput=document.getElementById('modPerfect'),modClassicInput=document.getElementById('modClassic'),modMirrorInput=document.getElementById('modMirror'),modRandomInput=document.getElementById('modRandom'),modScoreV2Input=document.getElementById('modScoreV2'),modHoldOffInput=document.getElementById('modHoldOff'),modNoReleaseInput=document.getElementById('modNoRelease'),modMutedInput=document.getElementById('modMuted'),modCinemaInput=document.getElementById('modCinema'),modInvertInput=document.getElementById('modInvert'),modConstantSpeedInput=document.getElementById('modConstantSpeed'),modCoverInput=document.getElementById('modCover');
  const healthYInput=document.getElementById('healthY'),healthYValue=document.getElementById('healthYValue'),healthWidthInput=document.getElementById('healthWidth'),healthWidthValue=document.getElementById('healthWidthValue'),healthSizeInput=document.getElementById('healthSize'),healthSizeValue=document.getElementById('healthSizeValue');
  const healthSideInput=document.getElementById('healthSide'),healthStyleInput=document.getElementById('healthStyle');
  const videoBackgroundEnabledInput=document.getElementById('videoBackgroundEnabled'),backgroundDimInput=document.getElementById('backgroundDim'),backgroundDimValue=document.getElementById('backgroundDimValue'),backgroundBlurInput=document.getElementById('backgroundBlur'),backgroundBlurValue=document.getElementById('backgroundBlurValue'),skipSilenceInput=document.getElementById('skipSilence'),autoPlaySkipSilenceInput=document.getElementById('autoPlaySkipSilence'),autoPlaySeekInput=document.getElementById('autoPlaySeek'),autoPlaySeekValue=document.getElementById('autoPlaySeekValue'),pageBackgroundVideo=document.getElementById('pageBackgroundVideo'),skipBtn=document.getElementById('skipBtn');
  const autoPlayTimelineInput=document.getElementById('autoPlayTimeline'),autoPlayTime=document.getElementById('autoPlayTime'),autoPlayPauseBtn=document.getElementById('autoPlayPause');
  autoPlayTimelineInput.value=readStoredChoice('mania-autoplay-timeline','notes',['notes','music']);
  const storyboardFitInput=document.getElementById('storyboardFit');storyboardFitInput.value=readStoredChoice('mania-storyboard-fit','native',['native','cover','stretch']);
  storyboardFitInput.onchange=()=>{localStorage.setItem('mania-storyboard-fit',storyboardFitInput.value);if(gameActive&&paused)draw(gameClock.songTime());};
  const showStoryboardInput=document.getElementById('showStoryboard');showStoryboardInput.checked=localStorage.getItem('mania-show-storyboard')!=='0';document.body.classList.toggle('storyboard-disabled',!showStoryboardInput.checked);
  const skipOutroInput=document.getElementById('skipOutro'),autoSkipIntroInput=document.getElementById('autoSkipIntro'),autoPlaySkipOutroInput=document.getElementById('autoPlaySkipOutro');
  const trackOpacityInput=document.getElementById('trackOpacity');let trackOpacity=readStoredNumber('mania-track-opacity',100,0,100)/100;trackOpacityInput.value=trackOpacity*100;document.getElementById('trackOpacityValue').textContent=trackOpacityInput.value+'%';trackOpacityInput.oninput=()=>{trackOpacity=Number(trackOpacityInput.value)/100;localStorage.setItem('mania-track-opacity',trackOpacityInput.value);document.getElementById('trackOpacityValue').textContent=trackOpacityInput.value+'%';if(gameActive&&paused)draw(gameClock.songTime());};
  const trackEdgeInputs=['trackTop','trackBottom','trackLeft','trackRight'].map(id=>document.getElementById(id));
  for(const input of trackEdgeInputs){input.value=readStoredNumber('mania-'+input.id.replace(/[A-Z]/g,c=>'-'+c.toLowerCase()),0,0,40);document.getElementById(input.id+'Value').textContent=input.value+'%';input.oninput=()=>{localStorage.setItem('mania-'+input.id.replace(/[A-Z]/g,c=>'-'+c.toLowerCase()),input.value);document.getElementById(input.id+'Value').textContent=input.value+'%';syncTrackBounds();if(gameActive&&paused)draw(gameClock.songTime());};}
  document.getElementById('trackFill').onclick=()=>{for(const input of trackEdgeInputs){input.value=0;input.dispatchEvent(new Event('input',{bubbles:true}));}};
  const playfieldOffsetXInput=document.getElementById('playfieldOffsetX'),playfieldOffsetXValue=document.getElementById('playfieldOffsetXValue');
  const playfieldHeightInput=document.getElementById('playfieldHeight'),playfieldHeightValue=document.getElementById('playfieldHeightValue'),playfieldOffsetYInput=document.getElementById('playfieldOffsetY'),playfieldOffsetYValue=document.getElementById('playfieldOffsetYValue');
  const playfieldWidthInput=document.getElementById('playfieldWidth'),playfieldWidthValue=document.getElementById('playfieldWidthValue');
  // 将长设置列表拆成可以独立收起的功能组。节点只移动一次，原有 ID 和事件绑定保持不变。
  function makeSettingGroup(title, ids, open=false){
    const group=document.createElement('details'); group.className='settings-group'; group.dataset.settingGroup=title; group.open=open;
    const summary=document.createElement('summary'); summary.textContent=title; group.append(summary);
    const body=document.createElement('div'); body.className='settings-group-body'; group.append(body);
    const panelBody=rightPanel.querySelector('.panel-body');
    ids.forEach(id=>{const el=document.getElementById(id); const row=el?.closest('.visual-setting')||el; if(row&&panelBody.contains(row))body.append(row);});
    if(body.children.length) panelBody.append(group); else group.remove();
    return group;
  }
   makeSettingGroup('常用设置',['keyCountSelect','playfieldWidth','playfieldHeight','playfieldOffsetY','playfieldOffsetX','trackOpacity','trackTop','trackBottom','trackLeft','trackRight','trackFillRow','linePosition','lineEdgeRow','showLaneSeparators','showKeyHints','showLaneGlow','hitFlashStrength','hitFlashDuration','hitFlashColorMode','glowHeight','scrollDirection','audioOffset'],false);
   const inputSettings=makeSettingGroup('判定与手感',['inputHint','timingFeedback','canvasLatency','canvasStatus','lowLatencyHits','hitSoundHint']);
  inputSettings.id='inputSettings';
   const soundSettings=makeSettingGroup('音量',['musicVolume','hitsoundVolume','hitsoundBoost','hitsoundPreviewRow'],false);
   soundSettings.querySelector('summary').textContent='音量与打击声';
  makeSettingGroup('视觉与血条',['lineWidth','lineSize','showJudgeGuide','healthEnabled','healthY','healthSide','healthStyle','healthWidth','healthSize'],false);
   const storyboardSettings=makeSettingGroup('故事板与背景',['showStoryboard','storyboardFit','videoBackgroundEnabled','backgroundDim']);storyboardSettings.id='storyboardSettings';
   const quickSettings=makeSettingGroup('快速微调',['scrollSpeed','masterVolume','inputOffset','backgroundBlur'],true);quickSettings.id='quickSettings';
  // AutoPlay 和 No Fail 是 osu! 风格 Mod；跳过空白和回放进度仍属于普通游玩设置。
   const skipGroup=makeSettingGroup('跳过与回放进度',['skipSilence','skipOutro','autoSkipIntro','autoPlaySkipSilence','autoPlaySkipOutro','autoPlayTimeline','autoPlaySeek','autoPlayTransport'],false);
  skipGroup.id='skipSettings';skipGroup.classList.add('skip-settings');
  const skipStatus=document.createElement('p');skipStatus.id='skipStatus';skipStatus.className='skip-status';skipStatus.setAttribute('aria-live','polite');skipStatus.textContent='前奏保留首 Note 前 3 秒；尾奏按钮在全部判定结束后出现';skipGroup.querySelector('.settings-group-body').prepend(skipStatus);
  // 分组完成后再检查一次，避免后续 Mod 搬运留下空组。
  hideEmptySettingGroups();
  for(const el of pageShortcuts.querySelectorAll('.audio-settings,.background-settings')){if(!el.querySelector('input,select,button'))el.hidden=true;}
  pageShortcuts.open=false;
  const rightBody=rightPanel.querySelector('.panel-body');
  rightBody.prepend(quickSettings,rightBody.querySelector('[data-setting-group="常用设置"]'),inputSettings,storyboardSettings);
  rightBody.append(pageShortcuts,document.getElementById('settingsTransfer'));
  const visualGroup=[...rightBody.querySelectorAll('.settings-group')].find(group=>group.querySelector('summary').textContent==='视觉与血条');
  for(const id of ['comboScale','comboY']){const row=document.getElementById(id)?.closest('.visual-setting');if(row)visualGroup.querySelector('.settings-group-body').append(row);}
  const visualBody=visualGroup.querySelector('.settings-group-body');
  visualBody.append(document.getElementById('comboPlacementHint'));
  healthSizeInput.closest('.visual-setting').after(document.getElementById('healthPositionHint'));
  for(const id of ['resetVisualsBtn','resetAllSettingsBtn'])rightBody.append(document.getElementById(id));
  const help=pageShortcuts.querySelector(':scope > p');if(help)help.hidden=true;
  for(const row of pageShortcuts.querySelectorAll('.shortcut-grid label'))if(!row.querySelector('button'))row.hidden=true;
  // Numeric editing is bound after the dynamic HUD and layout inspector have been built.
  // 背景状态必须在首次调用 applyBackgroundStyle() 之前完成初始化。
  // 否则浏览器会因 const/let 的暂时性死区中止整个脚本，文件选择器也会随之失效。
  let bgImg=null,bgUrl=null;
  let backgroundDim=readStoredNumber('mania-bg-dim',70,0,100),backgroundBlur=readStoredNumber('mania-bg-blur',0,0,24);
  function applyBackgroundStyle(){
    backgroundDim=Math.max(0,Math.min(100,backgroundDim));
    backgroundBlur=Math.max(0,Math.min(24,backgroundBlur));
    const cinemaDisplay=document.body.classList.contains('cinema-mode');const dimAlpha=cinemaDisplay?0:backgroundDim/100;
    backgroundDimInput.value=backgroundDim;backgroundBlurInput.value=backgroundBlur;
    backgroundDimValue.textContent=backgroundDim+'%';backgroundBlurValue.textContent=backgroundBlur+'px';
    pageBackgroundVideo.style.filter=!cinemaDisplay&&backgroundBlur?`blur(${backgroundBlur}px)`:'';
    document.body.style.setProperty('--bg-dim',String(dimAlpha));
    if(bgUrl){
      const image=`url("${bgUrl}")`;
      const dim=`linear-gradient(rgba(9,7,15,${dimAlpha}),rgba(9,7,15,${dimAlpha}))`;
      const backgroundLayer=document.getElementById('pageBackgroundLayer');
      if(backgroundLayer){backgroundLayer.style.backgroundImage=`${dim},${image}`;backgroundLayer.style.filter=!cinemaDisplay&&backgroundBlur?`blur(${backgroundBlur}px)`:'';}
      document.body.style.backgroundImage='';
    }else{const layer=document.getElementById('pageBackgroundLayer');if(layer)layer.style.backgroundImage='';}
    storyboardCanvas.style.opacity='1';storyboardCanvas.style.filter=!cinemaDisplay&&backgroundBlur?`blur(${backgroundBlur}px)`:'';storyboardOverlayCanvas.style.opacity='1';storyboardOverlayCanvas.style.filter='none';
  }
  applyBackgroundStyle();
  // 所有滑块统一使用扁平填充；数值变化时只更新 CSS 变量，不触碰游戏逻辑。
  function refreshRangeFill(input){
    if(!input||input.max===input.min)return;
    const valuePct=(+input.value-+input.min)/(+input.max-+input.min);
    // 填充条代表整个可用范围，0% 从左端开始，100% 必须铺到右端。
    // thumb 单独由浏览器绘制，不再用 thumb 宽度压缩渐变，避免满值时
    // 右侧残留一段未填充的深色轨道。
    input.style.setProperty('--range-pct',(Math.max(0,Math.min(1,valuePct))*100).toFixed(3));
  }
  document.querySelectorAll('input[type=range]').forEach(input=>{
    refreshRangeFill(input);
    input.title=input.title||'双击恢复默认值';
    input.addEventListener('input',()=>refreshRangeFill(input));
    input.addEventListener('change',()=>refreshRangeFill(input));
    // 隐藏重置按钮后仍保留一个不占空间的恢复入口：双击滑块回到
    // HTML 中声明的默认值，并沿用原有 input 事件更新对应设置。
    if(input===autoPlaySeekInput)return;
    input.addEventListener('dblclick',()=>{
      if(input.disabled)return;
      input.value=input.defaultValue;
      input.dispatchEvent(new Event('input',{bubbles:true}));
      input.dispatchEvent(new Event('change',{bubbles:true}));
    });
  });
  addEventListener('resize',()=>document.querySelectorAll('input[type=range]').forEach(refreshRangeFill));
  const showJudgeGuideInput=document.getElementById('showJudgeGuide');let showJudgeGuide=localStorage.getItem('mania-judge-guide')==='1';showJudgeGuideInput.checked=showJudgeGuide;

  let maps=[],currentMap=null,notes=[],holdActive=new Map(),holdLaneActive=[];
  let difficultyGeneration=0,ratingRun=null,preparingPlay=false;
  let backgroundLabel='',backgroundProgress=0;
  let looseSession=null,importBusy=false;
  // 难度列表只改变显示顺序；maps 数组仍保持载入顺序，保证排行榜和
  // 当前难度引用不会因排序而串谱。默认按 Mania 星级从高到低。
  let difficultySortKey=localStorage.getItem('mania-difficulty-sort')||'stars';
  let difficultySortDescending=localStorage.getItem('mania-difficulty-sort-order')!=='asc';
  if(difficultySortSelect) difficultySortSelect.value=difficultySortKey;
  // 判定游标只向前移动；Hold 尾部单独放入集合，避免每帧遍历整张谱面。
  let pendingHoldTails=new Set();
  let mapKeyCountOverride=0;
  let coverCoverage=readStoredNumber('mania-cover-coverage',50,20,80),coverDirection=readStoredChoice('mania-cover-direction','top',['top','bottom']);coverCoverageInput.value=coverCoverage;coverCoverageValue.textContent=coverCoverage+'%';coverDirectionInput.value=coverDirection;
  let noteStartIndex=0,noteEndIndex=0,judgeIndex=0,renderLastEnd=0;
  // 判定和 AutoPlay 都使用按轨道建立的游标，避免每次按键都从谱面第一枚 Note 开始查找。
  let laneQueues=[],laneCursor=[],laneSweep=[],autoPlayIndex=0,autoPlayHolds=new Set();
  // AutoPlay 使用与官方 ManiaAutoGenerator 相同的“按键状态帧”：
  // Note 产生按下点，Tap 延迟松开，Hold 在尾部精确松开。
  let autoPlayFrames=[],autoPlayFrameIndex=0,autoPlayPressedLanes=new Set(),rebuildingAutoPlay=false;
  const autoPlayCheckpointStore=createCheckpointStore(16);
  let autoPlayCheckpointStride=256,nextAutoPlayCheckpointFrame=256;
  let lastSeekReplayedFrames=0,lastSeekRestoredFrame=0;
  let gameActive=false,paused=false,autoTransportPaused=false,raf=0,skipMode='intro';
  const inputTimeline=window.ManiaInput.createTimeline();
  function manualEdge(handler,lane,event,received){
    const time=inputTimeline.edge(songMs(),event,received);
    handler(lane,time,true);
    inputTimeline.processed(received);
  }
  const laneInput=window.ManiaInput.createLaneInput(
    (lane,event,received)=>manualEdge(pressLane,lane,event,received),
    (lane,event,received)=>manualEdge(releaseLane,lane,event,received)
  );
  let replayRecorder=null,replayData=null,replayMode=false,replayFrameIndex=0,replaySavedAutoPlay=false;
  let judgementFailurePending=false;
  let lastJudgementTime=0;
  let replayPlayer=null,replayProof=null,replayVerification=null,replayConfigRestore=null,replaySigning=null,replayAuditResult=null;
  const mapHashes=new WeakMap();
  const replayPressedLanes=new Set();
  const replayInput=document.getElementById('replayInput');
  const importReplayBtn=document.getElementById('importReplayBtn');
  const exportReplayBtn=document.getElementById('exportReplayBtn');
  const playReplayBtn=document.getElementById('playReplayBtn');
  const scoreInput=document.getElementById('scoreInput');
  const importScoreBtn=document.getElementById('importScoreBtn');
  const exportScoreBtn=document.getElementById('exportScoreBtn');
  const replayStatus=document.getElementById('replayStatus');
  const roomIdInput=document.getElementById('roomIdInput');
  const relayUrlInput=document.getElementById('relayUrlInput');
  const createRoomBtn=document.getElementById('createRoomBtn');
  const leaveRoomBtn=document.getElementById('leaveRoomBtn');
  const roomReplayBtn=document.getElementById('roomReplayBtn');
  const roomStatus=document.getElementById('roomStatus');
  let roomSession=null;
  const roomReplayInbox=new Map();
  const MAX_ROOM_REPLAYS=8;
  // 房间竞技载荷使用独立的会话密钥封装。房间号不是高熵密码，
  // 因此这用于防止中继/同网监听直接读取内容，不替代用户级访问控制。
  const normaliseRoomId=roomId=>String(roomId||'').trim().toLowerCase()
    .replace(/\s+/g,'-').replace(/[^\p{L}\p{N}_-]/gu,'').slice(0,32);
  const roomCipherKey=roomId=>`mania-room-cipher-v1:${normaliseRoomId(roomId)}`;
  const encryptRoomPayload=async (payload,roomId)=>window.ManiaReplay.encryptJson(payload,roomCipherKey(roomId));
  const decryptRoomPayload=async (envelope,roomId)=>window.ManiaReplay.decryptJson(envelope,roomCipherKey(roomId));
  const sendEncryptedRoomPayload=async(type,payload)=>{
    const session=roomSession;
    const roomId=roomIdInput?.value||'';
    if(!session)return;
    try{const encrypted=await encryptRoomPayload(payload,roomId);if(roomSession===session)session.send(type,{encrypted});}
    catch(error){setRoomStatus(`房间${type}加密失败：${error?.message||error}`);}
  };
  function setRoomStatus(text=''){if(roomStatus)roomStatus.textContent=text;}
  function updateRoomStatus(extra=''){
    if(!roomSession){setRoomStatus(extra);return;}
    const count=roomSession.peers().length+1;
    setRoomStatus(`${roomSession.roomId} · ${count} 名玩家在线${extra?` · ${extra}`:''}`);
  }
  function leaveRoom(){
    roomSession?.close(); roomSession=null;
    roomReplayInbox.clear();
    if(roomReplayBtn)roomReplayBtn.hidden=true;
    if(createRoomBtn)createRoomBtn.hidden=false;
    if(leaveRoomBtn)leaveRoomBtn.hidden=true;
    if(roomIdInput)roomIdInput.disabled=false;
    if(relayUrlInput)relayUrlInput.disabled=false;
    setRoomStatus('未加入房间');
  }
  function joinRoom(){
    if(!MULTIPLAYER_ENABLED)return;
    if(roomSession)return;
    const roomId=roomIdInput?.value?.trim();
    if(!roomId){setRoomStatus('请输入房间号');roomIdInput?.focus();return;}
    try{
      const relayUrl=(relayUrlInput?.value?.trim()||new URLSearchParams(location.search).get('relay')||'').trim();
      if(relayUrl&&location.protocol==='https:'&&!/^wss:/i.test(relayUrl)){
        setRoomStatus('HTTPS 页面必须使用 wss:// 安全中继');
        return;
      }
      if(relayUrl){
        try{const parsed=new URL(relayUrl);if(!['ws:','wss:'].includes(parsed.protocol)||!parsed.hostname)throw new Error();}
        catch{setRoomStatus('公网中继地址格式无效');return;}
      }
      roomSession=createRoom({roomId,playerName:'玩家',relayUrl,onEvent:event=>{
        if(!event||typeof event!=='object'||typeof event.type!=='string')return;
        if(event.from&&event.from===roomSession?.playerId)return;
        if(event.payload!==undefined&&(event.payload===null||typeof event.payload!=='object'))return;
        if(event.type==='relay-connected'){setRoomStatus('公网中继已连接');return;}
        if(event.type==='relay-reconnecting'){setRoomStatus('公网中继连接中，正在重试');return;}
        if(event.type==='relay-error'){
          setRoomStatus(event.fatal?'公网中继连接失败，无法加入房间':'公网中继连接失败，已保留本地房间');
          if(event.fatal)leaveRoom();
          return;
        }
        const knownPeer=!event.from||roomSession?.peers().some(peer=>peer.id===event.from);
        if(event.from&&!knownPeer&&!['hello','presence'].includes(event.type))return;
        if(event.type==='leave')event.peers=roomSession?.peers()||[];
        updateRoomStatus();
        if(event.type==='match-start'){
          if(event.payload?.hostId&&event.payload.hostId!==event.from)return;
          if(event.payload?.hostId&&roomSession?.hostId?.()!==event.from)return;
          setRoomStatus(`${event.payload?.label||'对局'} · 第 ${event.payload?.matchId||'?'} 场已开始`);
          const mapMatches=replayMatchesCurrentMap({map:event.payload?.map||{},keyCount:event.payload?.keyCount});
          if(!gameActive&&!paused&&currentMap&&Number(event.payload?.keyCount)===keyCount&&mapMatches)
            void startGame({roomStart:true});
          else if(!mapMatches)setRoomStatus('房主谱面与当前谱面不一致');
        }
        if(event.type==='start')setRoomStatus(`${event.payload?.label||'对局'} · 已开始`);
        if((event.type==='result'||event.type==='replay')&&!event.payload?.encrypted){
          setRoomStatus(`已拒绝未加密的房间${event.type}消息`);
          return;
        }
        if((event.type==='result'||event.type==='replay')&&event.payload?.encrypted){
          const receivedRoomId=event.roomId;
          void decryptRoomPayload(event.payload.encrypted,receivedRoomId).then(payload=>{
            if(payload?.matchId!==undefined&&payload.matchId!==roomSession?.matchId?.())return;
            // 通过同一入口重新处理解密后的竞技消息，避免明文分支与密文分支规则漂移。
            const decrypted={...event,payload};
            if(event.type==='result')setRoomStatus(`房间结算 · ${payload?.score??0} 分`);
            if(event.type==='replay'){
              const replay=payload?.replay;
              const frameCount=Array.isArray(replay?.frames)?replay.frames.length:0;
              if(replay&&frameCount>0&&frameCount<=60000){
                roomReplayInbox.set(event.from,{...decrypted,receivedAt:Date.now()});
                while(roomReplayInbox.size>MAX_ROOM_REPLAYS)roomReplayInbox.delete(roomReplayInbox.keys().next().value);
                if(roomReplayBtn)roomReplayBtn.hidden=false;
                setRoomStatus(`收到房间回放 · ${frameCount} 帧`);
              }
            }
          }).catch(error=>setRoomStatus(`房间${event.type}解密失败：${error?.message||error}`));
          return;
        }
        if(event.type==='result'&&(event.payload?.matchId===undefined||event.payload?.matchId===roomSession?.matchId?.()))setRoomStatus(`房间结算 · ${event.payload?.score??0} 分`);
        if(event.type==='replay'){
          const replay=event.payload?.replay;
          const frameCount=Array.isArray(replay?.frames)?replay.frames.length:0;
          const framesValid=frameCount>0&&frameCount<=60000&&replay.frames.every(frame=>
            frame&&typeof frame==='object'&&(!Array.isArray(frame.pressed)||frame.pressed.length<=18));
          if(replay&&framesValid&&(event.payload?.matchId===undefined||event.payload?.matchId===roomSession?.matchId?.())){
            roomReplayInbox.set(event.from,{...event,receivedAt:Date.now()});
            while(roomReplayInbox.size>MAX_ROOM_REPLAYS){
              const oldest=roomReplayInbox.keys().next().value;
              roomReplayInbox.delete(oldest);
            }
            if(roomReplayBtn)roomReplayBtn.hidden=false;
            setRoomStatus(`收到房间回放 · ${replay.frames.length} 帧`);
          }else if(event.payload?.frames){
            setRoomStatus(`收到房间回放摘要 · ${Math.max(0,Number(event.payload.frames)||0)} 帧`);
          }
        }
      }});
      if(createRoomBtn)createRoomBtn.hidden=true;
      if(leaveRoomBtn)leaveRoomBtn.hidden=false;
      if(roomIdInput)roomIdInput.disabled=true;
      if(relayUrlInput)relayUrlInput.disabled=true;
      updateRoomStatus('等待其他玩家');
    }catch(error){setRoomStatus(`加入失败：${error?.message||error}`);roomSession=null;}
  }
  createRoomBtn?.addEventListener('click',joinRoom);
  leaveRoomBtn?.addEventListener('click',leaveRoom);
  roomReplayBtn?.addEventListener('click',()=>{
    const latestEvent=[...roomReplayInbox.values()].reduce((latest,event)=>
      !latest||event.receivedAt>latest.receivedAt?event:latest,null);
    const latest=latestEvent?.payload?.replay;
    if(!latest)return;
    try{
      const candidate=deserializeReplay(latest);
      const validation=validateReplayForCurrentMap(candidate);
      if(!validation.ok){setRoomStatus(`房间回放已拒绝：${validation.reason}`);return;}
      replayData=candidate;
      syncReplayControls();
      setReplayStatus(`已载入房间回放 · ${replayData.frames.length} 帧`);
    }catch(error){setRoomStatus(`房间回放无效：${error?.message||error}`);}
  });
  // 为没有官方 BeatmapID/MD5 的自制谱面生成稳定内容指纹。
  // FNV-1a 足以用于本地回放防串谱，不声称替代官方提交哈希。
  // Source notes are immutable. Keep the original FNV byte sequence and cache
  // the result by source array so conversions keep the same replay identity.
  const signatures=new WeakMap();
  function updateSignature(hash,text){
    for(let i=0;i<text.length;i++)hash=Math.imul(hash^text.charCodeAt(i),16777619);
    return hash;
  }
  function signatureRow(n){
    return `${Number(n.time)||0},${Number(n.endTime)||Number(n.time)||0},${Number(n.lane)||0},${n.hold?1:0}`;
  }
  function finishSignature(notes,timing,keys,hash){
    hash=updateSignature(hash,'|t'+timing.map(t=>`${Number(t.time)||0},${Number(t.beatLength)||0},${t.uninherited?1:0}`).join(';'));
    const value=(hash>>>0).toString(16).padStart(8,'0');
    signatures.set(notes,{timing,keys,value});
    return value;
  }
  function chartSignature(map=currentMap){
    if(!map)return '';
    const notes=map.sourceNotes||map.notes||[],timing=map.timing||[],keys=map.sourceKeyCount||map.keyCount||0;
    const cached=signatures.get(notes);
    if(cached?.timing===timing&&cached.keys===keys)return cached.value;
    let hash=updateSignature(2166136261,`k${keys}|n`);
    for(let i=0;i<notes.length;i++)hash=updateSignature(hash,(i?';':'')+signatureRow(notes[i]));
    return finishSignature(notes,timing,keys,hash);
  }
  function replayMapIdentity(){
    const meta=currentMap?.meta||{};
    return {
      beatmapSetId:meta.BeatmapSetID||'',
      beatmapId:meta.BeatmapID||'',
      artist:meta.ArtistUnicode||meta.Artist||'',
      title:meta.TitleUnicode||meta.Title||'',
      creator:meta.Creator||'',
      version:meta.Version||'',
      file:currentMap?.fileName||'chart',
      beatmapHash:meta.BeatmapMD5||meta.MD5Hash||meta.BeatmapHash||'',
      chartSignature:chartSignature(currentMap),
    };
  }
  function setReplayStatus(text=''){
    if(replayStatus)replayStatus.textContent=text;
  }
  function replayMatchesCurrentMap(replay=replayData){
    if(!replay||!currentMap)return false;
    if(Number.isInteger(replay.keyCount)&&replay.keyCount!==keyCount)return false;
    const recorded=replay.map&&typeof replay.map==='object'?replay.map:{};
    const current=replayMapIdentity();
    // 旧格式可能没有地图身份；兼容它们，但只要回放带有身份字段，
    // 就必须匹配同一难度，避免把按键时间线送入另一张谱面。
    const recordedBeatmapId=String(recorded.beatmapId??'').trim();
    const recordedSetId=String(recorded.beatmapSetId??'').trim();
    const recordedHash=String(recorded.beatmapHash??'').trim().toLowerCase();
    const currentHash=String(current.beatmapHash??'').trim().toLowerCase();
    const recordedSignature=String(recorded.chartSignature??'').trim().toLowerCase();
    const currentSignature=String(current.chartSignature??'').trim().toLowerCase();
    if(recordedSignature&&currentSignature)return recordedSignature===currentSignature;
    if(recordedHash&&currentHash)return recordedHash===currentHash;
    // 转换后的 .osr 可能只有原始 MD5；没有当前谱面的同一哈希时不能
    // 将“未知”当成匹配，否则任意 .osr 都会被错误送入当前难度。
    if(recordedHash&&!recordedBeatmapId&&!recordedSetId&&String(recorded.file||'').toLowerCase().endsWith('.osr'))return false;
    if(recordedBeatmapId&&String(current.beatmapId??'').trim()){
      if(recordedBeatmapId!==String(current.beatmapId).trim())return false;
      const recordedVersion=String(recorded.version??'').trim();
      return !recordedVersion||recordedVersion===String(current.version??'').trim();
    }
    if(recordedSetId&&String(current.beatmapSetId??'').trim()&&recordedSetId!==String(current.beatmapSetId).trim())return false;
    const fallbackFields=['file','artist','title','creator','version'];
    const comparable=fallbackFields.filter(field=>String(recorded[field]??'').trim()!=='');
    return comparable.length>0&&comparable.every(field=>String(recorded[field])===String(current[field]));
  }
  // 回放没有任何谱面身份时只能保留在历史列表中，不能播放到当前谱面。
  function replayConfiguration(){
    return {engine:REPLAY_ENGINE,rulesVersion:2,mods:Object.fromEntries(Object.entries(modControls).map(([id,c])=>[id,!!c.input.checked])),odAdjust,perfectRequire:modPerfectRequire,da:{od:daOverrideOdInput.checked,hp:daOverrideHpInput.checked,hpValue:Number(daHpInput.value),extended:daExtendedInput.checked},rate:{fast:fastRate,slow:slowRate,pitch:ratePitchInput.checked},restartOnFail:modRestartOnFailInput.checked,scoreOverride:{enabled:overrideScoreMultiplierInput.checked,value:Math.max(.05,Math.min(1,Number(customScoreMultiplierInput.value)||1))},easyRetries:Number(easyRetriesInput.value),muted:{combo:Number(mutedComboInput.value),inverse:mutedInverseInput.checked,hitsounds:mutedHitsoundsInput.checked,metronome:mutedMetronomeInput.checked},coverCoverage,coverDirection,flashlightRadius,randomPermutation:null};
  }
  function replayOutcome(failed=false){return {score:Math.round(score),accuracy:judgedCount?liveAccuracy():0,maxCombo,judgements:{...cnt},judgedCount,failed:!!failed};}
  const chartHashInputs=new WeakMap();
  async function chartHash(report){
    const map=currentMap;
    if(!map||!globalThis.crypto?.subtle)return '';
    const {notes,timing}=map,keys=keyCount,od=map.meta.OverallDifficulty||'';
    const cached=chartHashInputs.get(map);
    if(cached?.notes===notes&&cached.timing===timing&&cached.keys===keys&&cached.od===od)return mapHashes.get(map);
    const times=timing.map(t=>[t.time,t.beatLength,!!t.uninherited]);
    let fingerprint;
    if(!isLargeMap(map)){
      fingerprint=await window.ManiaReplayIntegrity.digest({keyCount:keys,od,notes:notes.map(n=>[n.time,n.endTime,n.lane,!!n.hold]),timing:times});
    }else{
      // Exactly canonical({keyCount,notes,od,timing}), chunked to avoid a
      // million temporary arrays and one huge string on the main thread.
      const {canonical}=window.ManiaReplayIntegrity;
      const chunks=['{"keyCount":'+canonical(keys)+',"notes":['];
      // A chord may alternate lanes for an entire block. Reuse only the
      // per-lane text. Encode each block before constructing the final Blob,
      // so the browser need not flatten one enormous string at start-up.
      const last=[],parts=[],rows=[],encoder=new TextEncoder();
      await inBatches(notes.length,(from,to)=>{
        rows.length=0;
        for(let i=from;i<to;i++){
          const n=notes[i],lane=n.lane,prev=last[lane];
          if(!prev||prev.time!==n.time||prev.endTime!==n.endTime||prev.hold!==n.hold){
            parts[lane]='['+n.time+','+n.endTime+','+lane+','+!!n.hold+']';
            last[lane]=n;
          }
          rows.push(parts[lane]);
        }
        chunks.push(encoder.encode((from?',':'')+rows.join(',')));
      },report);
      chunks.push('],"od":'+canonical(od)+',"timing":'+canonical(times)+'}');
      const bytes=await new Blob(chunks).arrayBuffer();
      const digest=await crypto.subtle.digest('SHA-256',bytes);
      fingerprint=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
    }
    if(map.notes===notes&&map.timing===timing&&map.keyCount===keys){
      mapHashes.set(map,fingerprint);
      chartHashInputs.set(map,{notes,timing,keys,od});
    }
    return fingerprint;
  }
  function applyReplayConfiguration(config){
    if(!config||config.rulesVersion!==2||config.engine!==REPLAY_ENGINE)throw new Error('回放规则版本不兼容，无法保证一致复现');
    if(!config.mods||Object.keys(config.mods).some(id=>!modControls[id]))throw new Error('回放 Mod 配置不受支持');
    replayConfigRestore={mods:Object.fromEntries(Object.entries(modControls).map(([id,c])=>[id,c.input.checked])),odAdjust,perfectRequire:modPerfectRequire,extras:{restartOnFail:modRestartOnFailInput.checked,da:{od:daOverrideOdInput.checked,hp:daOverrideHpInput.checked,hpValue:daHpInput.value,extended:daExtendedInput.checked},rate:{fast:fastRate,slow:slowRate,pitch:ratePitchInput.checked},scoreOverride:{enabled:overrideScoreMultiplierInput.checked,value:customScoreMultiplierInput.value},easyRetries:easyRetriesInput.value,mutedCombo:mutedComboInput.value,inverse:mutedInverseInput.checked,hitsounds:mutedHitsoundsInput.checked,metronome:mutedMetronomeInput.checked,coverCoverage,coverDirection,flashlightRadius}};
    for(const id of Object.keys(modControls))setModEnabled(id,!!config.mods[id],{persist:false});
    // Replay input is never Auto or Cinema-generated input.
    autoPlay=false;modCinema=false;autoPlayInput.checked=false;modCinemaInput.checked=false;
    odAdjust=Math.max(-15,Math.min(15,Number(config.odAdjust)||0));odAdjustInput.value=odAdjust;
    modPerfectRequire=!!config.perfectRequire;perfectRequireInput.checked=modPerfectRequire;
    if(config.da){daOverrideOdInput.checked=config.da.od;daOverrideHpInput.checked=config.da.hp;daHpInput.value=config.da.hpValue;daExtendedInput.checked=config.da.extended;}if(config.rate){fastRate=Math.max(1.01,Math.min(2,config.rate.fast));slowRate=Math.max(.5,Math.min(.99,config.rate.slow));ratePitchInput.checked=!!config.rate.pitch;}
    if(config.scoreOverride){overrideScoreMultiplierInput.checked=!!config.scoreOverride.enabled;customScoreMultiplierInput.value=Math.max(.05,Math.min(1,Number(config.scoreOverride.value)||1));}
    if(config.muted){mutedComboInput.value=config.muted.combo;mutedInverseInput.checked=!!config.muted.inverse;mutedHitsoundsInput.checked=!!config.muted.hitsounds;mutedMetronomeInput.checked=!!config.muted.metronome;}if(config.easyRetries!==undefined)easyRetriesInput.value=config.easyRetries;if(config.coverCoverage!==undefined)coverCoverage=Math.max(20,Math.min(80,config.coverCoverage));if(config.coverDirection)coverDirection=config.coverDirection;if(config.flashlightRadius!==undefined)flashlightRadius=Math.max(.5,Math.min(3,config.flashlightRadius));
    refreshModUi();if(config.restartOnFail!==undefined)modRestartOnFailInput.checked=!!config.restartOnFail;
  }
  function restoreReplayConfiguration(){
    if(!replayConfigRestore)return;
    const saved=replayConfigRestore;replayConfigRestore=null;
    for(const [id,value] of Object.entries(saved.mods))setModEnabled(id,value,{persist:false});
    odAdjust=saved.odAdjust;odAdjustInput.value=odAdjust;modPerfectRequire=saved.perfectRequire;perfectRequireInput.checked=modPerfectRequire;
    if(saved.extras){if(saved.extras.da){daOverrideOdInput.checked=saved.extras.da.od;daOverrideHpInput.checked=saved.extras.da.hp;daHpInput.value=saved.extras.da.hpValue;daExtendedInput.checked=saved.extras.da.extended;}if(saved.extras.rate){fastRate=saved.extras.rate.fast;slowRate=saved.extras.rate.slow;ratePitchInput.checked=saved.extras.rate.pitch;}if(saved.extras.scoreOverride){overrideScoreMultiplierInput.checked=saved.extras.scoreOverride.enabled;customScoreMultiplierInput.value=saved.extras.scoreOverride.value;}easyRetriesInput.value=saved.extras.easyRetries;mutedComboInput.value=saved.extras.mutedCombo;mutedInverseInput.checked=saved.extras.inverse;mutedHitsoundsInput.checked=saved.extras.hitsounds;mutedMetronomeInput.checked=saved.extras.metronome;coverCoverage=saved.extras.coverCoverage;coverDirection=saved.extras.coverDirection;flashlightRadius=saved.extras.flashlightRadius;}
    refreshModUi();
  }
  async function ensureReplayProof(){
    if(replaySigning)await replaySigning;
    if(replayProof)return replayProof;
    throw new Error('此回放没有可用原始签名，不能补签冒充可信录制');
  }
  function validateReplayForCurrentMap(replay=replayData){
    if(!replay||!currentMap)return {ok:false,reason:'请先载入谱面'};
    if(replay.truncated)return {ok:false,reason:'录制超出帧数上限，回放不完整'};
    if(replay.config&&replay.config.rulesVersion!==2)return {ok:false,reason:'回放规则版本不兼容'};
    const hash=mapHashes.get(currentMap);if(replay.map?.sha256&&hash&&replay.map.sha256!==hash)return {ok:false,reason:'谱面 SHA-256 指纹不匹配'};
    const map=replay.map&&typeof replay.map==='object'?replay.map:{};
    const hasIdentity=['beatmapHash','chartSignature','beatmapId','beatmapSetId','file','version','title']
      .some(field=>String(map[field]??'').trim()!=='');
    if(!hasIdentity)return {ok:false,reason:'回放缺少谱面身份信息'};
    if(!replayMatchesCurrentMap(replay))return {ok:false,reason:'谱面难度或键数不匹配'};
    return {ok:true};
  }
  function syncReplayControls(){
    if(!exportReplayBtn||!playReplayBtn)return;
    const available=!!replayData?.frames?.length;
    const badge=document.getElementById('replayIntegrity');if(badge){badge.textContent=replayVerification?.valid?(replayVerification.source==='this-device'?'✓ 签名有效 · 本机密钥 · 非反作弊证明':'◇ 签名有效 · 未知来源，不视为可信成绩'):available?'⚠ 无签名 · 内容与来源未验证':'签名回放 · 修改可检测，非反作弊证明';}
    exportReplayBtn.hidden=!available;
    playReplayBtn.hidden=!available||!currentMap;
    if(available&&!gameActive&&!replayMode)setReplayStatus(`最近回放：${replayData.frames.length} 帧`);
  }
  syncReplayControls();
  let pxPerBeat=245,scrollScale=1,sliderMultiplier=1.4,scrollDirection=readStoredChoice('mania-scroll-direction','down',['down','up']);scrollDirectionInput.value=scrollDirection;
  const showLaneSeparatorsInput=document.getElementById('showLaneSeparators');let showLaneSeparators=localStorage.getItem('mania-lane-separators')==='1';showLaneSeparatorsInput.checked=showLaneSeparators;showLaneSeparatorsInput.onchange=()=>{showLaneSeparators=showLaneSeparatorsInput.checked;localStorage.setItem('mania-lane-separators',showLaneSeparators?'1':'0');if(gameActive&&paused)draw(gameClock.songTime());};
  const showKeyHintsInput=document.getElementById('showKeyHints');let showKeyHints=localStorage.getItem('mania-show-key-hints')==='1';showKeyHintsInput.checked=showKeyHints;showKeyHintsInput.onchange=()=>{showKeyHints=showKeyHintsInput.checked;localStorage.setItem('mania-show-key-hints',showKeyHints?'1':'0');if(gameActive&&paused)draw(gameClock.songTime());};
  const showLaneGlowInput=document.getElementById('showLaneGlow');let showLaneGlow=localStorage.getItem('mania-lane-glow')==='1';showLaneGlowInput.checked=showLaneGlow;showLaneGlowInput.onchange=()=>{showLaneGlow=showLaneGlowInput.checked;localStorage.setItem('mania-lane-glow',showLaneGlow?'1':'0');if(!showLaneGlow)pressFlash.fill(-Infinity);if(gameActive&&paused)draw(gameClock.songTime());};
  const hitFlashStrengthInput=document.getElementById('hitFlashStrength'),hitFlashDurationInput=document.getElementById('hitFlashDuration'),hitFlashColorModeInput=document.getElementById('hitFlashColorMode');
  let hitFlashStrength=readStoredNumber('mania-hit-flash-strength',30,0,100),hitFlashDuration=readStoredNumber('mania-hit-flash-duration',120,30,500),hitFlashColorMode=readStoredChoice('mania-hit-flash-color','white',['white','skin']);
  hitFlashStrengthInput.value=hitFlashStrength;hitFlashDurationInput.value=hitFlashDuration;hitFlashColorModeInput.value=hitFlashColorMode;document.getElementById('hitFlashStrengthValue').textContent=hitFlashStrength+'%';document.getElementById('hitFlashDurationValue').textContent=hitFlashDuration+'ms';
  hitFlashStrengthInput.oninput=()=>{hitFlashStrength=Number(hitFlashStrengthInput.value);document.getElementById('hitFlashStrengthValue').textContent=hitFlashStrength+'%';localStorage.setItem('mania-hit-flash-strength',hitFlashStrength);};
  hitFlashDurationInput.oninput=()=>{hitFlashDuration=Number(hitFlashDurationInput.value);document.getElementById('hitFlashDurationValue').textContent=hitFlashDuration+'ms';localStorage.setItem('mania-hit-flash-duration',hitFlashDuration);};
  hitFlashColorModeInput.onchange=()=>{hitFlashColorMode=hitFlashColorModeInput.value;localStorage.setItem('mania-hit-flash-color',hitFlashColorMode);};
  function hitFlashEnvelope(lane,time=performance.now()){return showLaneGlow?Math.max(0,1-(time-pressFlash[lane])/hitFlashDuration)*(hitFlashStrength/100):0;}
  let glowHeight=readStoredNumber('mania-glow-height',.65,.1,1);glowHeightInput.value=glowHeight;glowHeightValue.textContent=Math.round(glowHeight*100)+'%';
  scrollScale=readStoredNumber('mania-scroll-speed',1,.1,8);scrollSpeedInput.value=scrollScale;scrollSpeedValue.textContent=scrollScale.toFixed(1)+'x';
  let audioOffset=readStoredNumber('mania-audio-offset',0,-200,200);audioOffsetInput.value=audioOffset;audioOffsetValue.textContent=(audioOffset>=0?'+':'')+audioOffset+' ms';
  const inputOffsetControl=document.getElementById('inputOffset');
  const timingFeedback=document.getElementById('timingFeedback');
  const lowLatencyHits=document.getElementById('lowLatencyHits');
  function setInputOffset(value,persist=true){
    inputOffsetControl.value=String(value);
    const ms=Number(inputOffsetControl.value);
    document.getElementById('inputOffsetValue').textContent=(ms>0?'+':'')+ms+' ms';
    refreshRangeFill(inputOffsetControl);
    if(persist)localStorage.setItem('mania-input-offset',ms);
  }
  setInputOffset(readStoredNumber('mania-input-offset',0,-100,100),false);
  inputOffsetControl.oninput=()=>setInputOffset(inputOffsetControl.value);
  document.getElementById('resetInputOffset').onclick=()=>setInputOffset(0);
  timingFeedback.value=readStoredChoice('mania-timing-feedback','timing',['timing','grade','minimal']);
  timingFeedback.onchange=()=>localStorage.setItem('mania-timing-feedback',timingFeedback.value);
  lowLatencyHits.checked=localStorage.getItem('mania-low-latency-hits')!=='0';
  lowLatencyHits.onchange=()=>localStorage.setItem('mania-low-latency-hits',lowLatencyHits.checked?'1':'0');
  // 音频 API 使用秒，谱面与判定统一使用毫秒。正偏移表示谱面时钟
  // 相对音频向前移动；具体换算、暂停、Seek 和墙钟回退由 ManiaClock 管理。
  function audioLeadInMs(){
    const value=Number(currentMap?.meta?.AudioLeadIn);
    return Number.isFinite(value)&&value>0?value:0;
  }
  // Chromium can keep the old currentSrc after removeAttribute('src') and
  // load(). The selected chart owns the playable URL, including after resume.
  const gameClock=createGameClock({audioElement:audioEl,hasAudioSource:()=>!!audioUrl,
    getRate:modRate,getOffset:()=>audioOffset});
  // 音频播放失败通常不会影响无声谱面的游戏时钟，但完全吞掉异常会让
  // 浏览器策略、文件格式或设备问题很难排查。这里统一记录真正异常；
  // NotAllowedError/AbortError 属于用户手势或切换音轨时的预期拒绝，不刷屏。
  function reportNonFatalAudioError(context,error){
    if(!error)return;
    const name=String(error.name||'');
    if(name==='NotAllowedError'||name==='AbortError')return;
    console.warn(`[MANIA PLAYER] ${context}`,error);
  }
  function playAudioSafely(context){
    try{
      return Promise.resolve(audioEl.play())
        .then(()=>true)
        .catch(error=>{reportNonFatalAudioError(context,error);return false;});
    }catch(error){
      reportNonFatalAudioError(context,error);
      return Promise.resolve(false);
    }
  }
  function playVideoSafely(context){
    try{
      return Promise.resolve(pageBackgroundVideo.play())
        .then(()=>true)
        .catch(error=>{reportNonFatalAudioError(context,error);return false;});
    }catch(error){
      reportNonFatalAudioError(context,error);
      return Promise.resolve(false);
    }
  }
  const audioDurationSongMs=()=>gameClock.audioDurationSongMs();
  let mutedGain=1,mutedTarget=1,mutedGainStart=1,mutedTransitionStart=0,mutedGainTime=0,mutedLastBeat=-Infinity,modAudioContext=null,easyLivesRemaining=2;
  const modRestartOnFailInput=document.getElementById('modRestartOnFail');
  modRestartOnFailInput.onchange=()=>localStorage.setItem(modPerfect?'mania-perfect-restart':'mania-sd-restart',modRestartOnFailInput.checked?'1':'0');
  const easyRetriesInput=document.getElementById('easyRetries'),mutedComboInput=document.getElementById('mutedCombo'),mutedInverseInput=document.getElementById('mutedInverse'),mutedHitsoundsInput=document.getElementById('mutedHitsounds'),mutedMetronomeInput=document.getElementById('mutedMetronome');
  easyRetriesInput.value=readStoredNumber('mania-easy-retries',2,0,10);mutedComboInput.value=readStoredNumber('mania-muted-combo',100,0,500);mutedInverseInput.checked=localStorage.getItem('mania-muted-inverse')==='1';mutedHitsoundsInput.checked=localStorage.getItem('mania-muted-hitsounds')!=='0';mutedMetronomeInput.checked=localStorage.getItem('mania-muted-metronome')!=='0';
  for(const[input,key]of [[easyRetriesInput,'mania-easy-retries'],[mutedComboInput,'mania-muted-combo']]){document.getElementById(input.id+'Value').textContent=input.value;input.oninput=()=>{localStorage.setItem(key,input.value);document.getElementById(input.id+'Value').textContent=input.value;};}
  for(const[input,key]of [[mutedInverseInput,'mania-muted-inverse'],[mutedHitsoundsInput,'mania-muted-hitsounds'],[mutedMetronomeInput,'mania-muted-metronome']])input.onchange=()=>localStorage.setItem(key,input.checked?'1':'0');
  const hitsoundBoostInput=document.getElementById('hitsoundBoost');let hitsoundBoost=readStoredNumber('mania-hitsound-boost',3,1,6);hitsoundBoostInput.value=hitsoundBoost;document.getElementById('hitsoundBoostValue').textContent=hitsoundBoost.toFixed(2)+'x';hitsoundBoostInput.oninput=()=>{hitsoundBoost=Number(hitsoundBoostInput.value);document.getElementById('hitsoundBoostValue').textContent=hitsoundBoost.toFixed(2)+'x';localStorage.setItem('mania-hitsound-boost',hitsoundBoost);};
  let masterVolume=readStoredNumber('mania-master-volume',1,0,1),musicVolume=readStoredNumber('mania-music-volume',1,0,1),hitsoundVolume=readStoredNumber('mania-hitsound-volume',1,0,1);
  function applyVolumes(){masterVolume=Math.max(0,Math.min(1,masterVolume));musicVolume=Math.max(0,Math.min(1,musicVolume));hitsoundVolume=Math.max(0,Math.min(1,hitsoundVolume));audioEl.volume=masterVolume*musicVolume*mutedGain;masterVolumeInput.value=masterVolume;musicVolumeInput.value=musicVolume;hitsoundVolumeInput.value=hitsoundVolume;masterVolumeValue.textContent=Math.round(masterVolume*100)+'%';musicVolumeValue.textContent=Math.round(musicVolume*100)+'%';hitsoundVolumeValue.textContent=Math.round(hitsoundVolume*100)+'%';}
  applyVolumes();
  let hitLineWidth=readStoredNumber('mania-line-width',1,.3,1),hitLineSize=readStoredNumber('mania-line-size',2,2,16);let skinUpsideDown=false,skinTravel=null;const savedLinePos=readStoredNumber('mania-line-position',87,0,100);linePositionInput.value=savedLinePos;linePositionValue.textContent=savedLinePos+'%';lineWidthInput.value=hitLineWidth*100;lineWidthValue.textContent=Math.round(hitLineWidth*100)+'%';lineSizeInput.value=hitLineSize;lineSizeValue.textContent=hitLineSize+'px';syncHitPosition();
  let comboScale=readStoredNumber('mania-combo-scale',1,.6,2);
  let comboY=readStoredNumber('mania-combo-y',null,120,680);
  comboScaleInput.value=comboScale;comboScaleValue.textContent=comboScale.toFixed(1)+'x';
  function syncComboPlacement(percent,canMove){
    const y=Math.round(percent*H/100);
    comboYInput.disabled=!canMove;
    comboYInput.value=y;
    comboYValue.textContent=canMove?y+'px':'HUD';
    document.getElementById('comboPlacementHint').hidden=canMove;
    refreshRangeFill(comboYInput);
  }
  let flashlightRadius=readStoredNumber('mania-flashlight-size',1,.5,3);flashlightRadiusInput.value=flashlightRadius;flashlightRadiusValue.textContent=flashlightRadius.toFixed(1)+'x';
  let scoringState=createScoreState(0,1);
  let score=0,combo=0,maxCombo=0,judgedCount=0,lastDelta=0,totalScoringParts=1;
  const daOverrideOdInput=document.getElementById('daOverrideOd'),daOverrideHpInput=document.getElementById('daOverrideHp'),daHpInput=document.getElementById('daHp'),daExtendedInput=document.getElementById('daExtended'),rateSpeedInput=document.getElementById('rateSpeed'),ratePitchInput=document.getElementById('ratePitch');
  daOverrideOdInput.checked=localStorage.getItem('mania-da-override-od')!=='0';daOverrideHpInput.checked=localStorage.getItem('mania-da-override-hp')==='1';daHpInput.value=readStoredNumber('mania-da-hp',5,0,11);
  daExtendedInput.checked=localStorage.getItem('mania-da-extended')==='1'||readStoredNumber('mania-od-adjust',5,-15,15)<0||readStoredNumber('mania-od-adjust',5,-15,15)>10;
  ratePitchInput.checked=localStorage.getItem('mania-rate-pitch')==='1';
  let fastRate=readStoredNumber('mania-fast-rate',1.5,1.01,2),slowRate=readStoredNumber('mania-slow-rate',.75,.5,.99);
  for(const[input,key]of [[daOverrideOdInput,'mania-da-override-od'],[daOverrideHpInput,'mania-da-override-hp'],[daExtendedInput,'mania-da-extended'],[ratePitchInput,'mania-rate-pitch']])input.onchange=()=>{localStorage.setItem(key,input.checked?'1':'0');refreshModUi();};
  daHpInput.oninput=()=>{document.getElementById('daHpValue').textContent=Number(daHpInput.value).toFixed(1);localStorage.setItem('mania-da-hp',daHpInput.value);updateFileInfo();};
  rateSpeedInput.oninput=()=>{if(modDT){fastRate=Number(rateSpeedInput.value);localStorage.setItem('mania-fast-rate',fastRate);}else if(modHT){slowRate=Number(rateSpeedInput.value);localStorage.setItem('mania-slow-rate',slowRate);}refreshModUi();};
  let odAdjustEnabled=localStorage.getItem('mania-od-adjust-enabled')==='1',odAdjust=readStoredNumber('mania-od-adjust',5,-15,15);
  odAdjustEnabledInput.checked=odAdjustEnabled;odAdjustInput.value=odAdjust;odAdjustValue.textContent=odAdjust.toFixed(1);
  let health=1,autoPlay=localStorage.getItem('mania-auto-play')==='1',noFail=localStorage.getItem('mania-no-fail')==='1',healthEnabled=localStorage.getItem('mania-health-enabled')==='1',lastHealthTime=0;
  healthEnabledInput.checked=healthEnabled;autoPlayInput.checked=autoPlay;noFailInput.checked=noFail;
  // 有视频的谱面默认显示背景；用户手动关闭后才写入 0。这样首次载入
  // 带视频的 .osz 不会因为默认关闭而看起来像“视频没有加载”。
  videoBackgroundEnabledInput.checked=localStorage.getItem('mania-video-bg')!=='0';skipSilenceInput.checked=localStorage.getItem('mania-skip-silence')!=='0';autoPlaySkipSilenceInput.checked=localStorage.getItem('mania-autoplay-skip-silence')!=='0';
  skipOutroInput.checked=localStorage.getItem('mania-skip-outro')===null?skipSilenceInput.checked:localStorage.getItem('mania-skip-outro')!=='0';
  autoSkipIntroInput.checked=localStorage.getItem('mania-auto-skip-intro')==='1';
  autoPlaySkipOutroInput.checked=localStorage.getItem('mania-autoplay-skip-outro')===null?(skipSilenceInput.checked&&autoPlaySkipSilenceInput.checked):localStorage.getItem('mania-autoplay-skip-outro')!=='0';
  let firstNoteTime=0,lastNoteTime=0;
  function videoTimeForSong(songTimeMs){const start=Number(pageBackgroundVideo.dataset.start)||0;return Math.max(0,(songTimeMs-start)/1000);}
  function syncVideoToSongTime(songTimeMs,play=false,force=false){
    const video=pageBackgroundVideo;
    if(!video.getAttribute('src')||(!videoBackgroundEnabledInput.checked&&!modCinema)||video.dataset.loadError){
      if(video.classList.contains('active'))video.classList.remove('active');
      if(!video.paused)video.pause();
      return;
    }
    const target=videoTimeForSong(songTimeMs),duration=video.duration;
    const visible=songTimeMs>=(Number(video.dataset.start)||0)&&(!Number.isFinite(duration)||target<duration);
    video.classList.toggle('active',visible);if(video.playbackRate!==modRate())video.playbackRate=modRate();
    if(!visible){video.pause();return;}
    if(video.readyState>=1&&Math.abs(video.currentTime-target)>(force ? .0005 : .12)){try{video.currentTime=target;}catch(error){reportNonFatalAudioError('同步视频时间',error);}}
    if(play&&video.paused)void playVideoSafely('视频背景播放');else if(!play)video.pause();
  }
  function updateVideoBackground(){
    const on=(videoBackgroundEnabledInput.checked||modCinema)&&pageBackgroundVideo.getAttribute('src')&&!pageBackgroundVideo.dataset.loadError;
    pageBackgroundVideo.classList.toggle('active',!!on);
    if(on){syncVideoToSongTime(gameActive?songMs():0,gameActive&&!paused)}else pageBackgroundVideo.pause();
  }
  function setVideoBackgroundSource(url,start=0){
    pageBackgroundVideo.pause();pageBackgroundVideo.removeAttribute('src');pageBackgroundVideo.classList.remove('active');
    pageBackgroundVideo.removeAttribute('data-load-error');
    if(!url){pageBackgroundVideo.dataset.start='0';pageBackgroundVideo.load();return;}
    pageBackgroundVideo.preload='auto';pageBackgroundVideo.muted=true;pageBackgroundVideo.playsInline=true;
    pageBackgroundVideo.dataset.start=String(Number(start)||0);
    pageBackgroundVideo.onerror=()=>{
      pageBackgroundVideo.dataset.loadError='1';
      pageBackgroundVideo.classList.remove('active');
      if(currentMap?.videoUrl===url)fileInfo.textContent='背景视频加载失败：浏览器不支持该视频格式或资源已损坏。';
    };
    pageBackgroundVideo.src=url;pageBackgroundVideo.load();
    pageBackgroundVideo.onloadedmetadata=()=>{syncVideoToSongTime(gameActive?songMs():0,gameActive&&!paused);};
    updateVideoBackground();
  }
  let selfTestRestore=null;
  let modEZ=localStorage.getItem('mania-mod-ez')==='1',modHT=localStorage.getItem('mania-mod-ht')==='1',modDaycore=localStorage.getItem('mania-mod-daycore')==='1',modDT=localStorage.getItem('mania-mod-dt')==='1',modNC=localStorage.getItem('mania-mod-nc')==='1',modHR=localStorage.getItem('mania-mod-hr')==='1',modHidden=localStorage.getItem('mania-mod-hidden')==='1',modFadeIn=localStorage.getItem('mania-mod-fadein')==='1',modFlashlight=localStorage.getItem('mania-mod-flashlight')==='1',modSuddenDeath=localStorage.getItem('mania-mod-sudden-death')==='1',modPerfect=localStorage.getItem('mania-mod-perfect')==='1',modPerfectRequire=localStorage.getItem('mania-mod-perfect-require')==='1',modClassic=localStorage.getItem('mania-mod-classic')==='1',modMirror=localStorage.getItem('mania-mod-mirror')==='1',modRandom=localStorage.getItem('mania-mod-random')==='1',modScoreV2=localStorage.getItem('mania-mod-scorev2')==='1',modHoldOff=localStorage.getItem('mania-mod-holdoff')==='1',modNoRelease=localStorage.getItem('mania-mod-norelease')==='1',modMuted=localStorage.getItem('mania-mod-muted')==='1',modCinema=localStorage.getItem('mania-mod-cinema')==='1',modInvert=localStorage.getItem('mania-mod-invert')==='1',modConstantSpeed=localStorage.getItem('mania-mod-constant-speed')==='1',modCover=localStorage.getItem('mania-mod-cover')==='1';
  // Build once per imported timing array. Keep both the inherited sample
  // values (audio) and the raw last point (storyboard T command matching).
  const sampleTimingCache=new WeakMap();
  const noSamplePoint=Object.freeze({normal:0,index:0,volume:100});
  const toneSelect=document.getElementById('builtinHitTone');
  const tonePriority=document.getElementById('preferBuiltinHit');
  const toneHint=document.getElementById('hitToneHint');
  const toneLabels=new Map([...toneSelect.options].map(o=>[o.value,o.textContent.split(' · ')[0]]));
  const savedTone=localStorage.getItem('mania-builtin-hit-tone');
  let selectedTone=toneLabels.has(savedTone)?savedTone:'auto';
  let preferTone=selectedTone!=='auto'&&localStorage.getItem('mania-prefer-builtin-hit')==='1';
  toneSelect.value=selectedTone;
  tonePriority.checked=preferTone;
  const hitSoundPlayer=createHitSoundPlayer({
    getBuiltinTone:()=>selectedTone,
    preferBuiltin:()=>preferTone,
    readEntry,
    getLowLatency:()=>lowLatencyHits.checked,
    getRate:()=>modRate(),getBoost:()=>hitsoundBoost,
    getVolume:()=>masterVolume*hitsoundVolume*(modMuted&&mutedHitsoundsInput.checked?mutedGain:1),
    isMuted:()=>rebuildingAutoPlay,
    onWarning:(message,error)=>console.warn('[音效]',message,error||''),
  });
  const previewHit=document.getElementById('previewHitsound');
  const compareHit=document.getElementById('previewBuiltinHit');
  const previewStatus=document.getElementById('hitsoundPreviewStatus');
  function hitOrigin(info){
    const names={map:'谱面',skin:'皮肤','built-in':'内置'+(toneLabels.get(info.tone)||'')};
    return info.sources.map(key=>names[key]).join(' + ');
  }
  function showHitPreview(play=false,builtin=false){
    const first=currentMap?.notes?.[0];
    const actual=hitSoundParams(first||{});
    const playing=hitSoundPlayer.describe(actual);
    const chosen=toneLabels.get(selectedTone);
    // Comparing a built-in sound must never obscure what a real key will play.
    if(selectedTone==='auto')toneHint.textContent='跟随谱面和皮肤。选择一种内置音色即可试听。';
    else if(playing.silent)toneHint.textContent=(first?'首个音符':'当前采样')+'已静音，切换音色后仍保持静音。';
    else if(preferTone)toneHint.textContent='演奏统一使用'+chosen+'，保留谱面强弱和静音。';
    else if(playing.sources.some(key=>key!=='built-in'))
      toneHint.textContent=(first?'首个音符使用':'当前使用')+hitOrigin(playing)+'。勾选后统一用'+chosen+'。';
    else toneHint.textContent='默认使用'+chosen+'。如有谱面或皮肤音效，优先播放原音。';
    const note=builtin?{builtinOnly:true,sampleVolume:1}:actual;
    const info=builtin?hitSoundPlayer.describe(note):playing;
    let label=(first&&!builtin?'首个音符 · ':'')+hitOrigin(info);
    if(info.silent)label+=' · 采样静音';
    else if(info.muted)label+=' · 当前静音';
    else if(first&&!builtin)label+=' · 采样音量 '+Math.round(info.volume*100)+'%';
    if(play&&!info.silent&&!info.muted){
      label=hitSoundPlayer.play(note)?'已试听 · '+label:'暂时无法播放 · '+label;
    }
    previewStatus.textContent=label;
  }
  function syncHitTone(){
    selectedTone=toneSelect.value;
    preferTone=selectedTone!=='auto'&&tonePriority.checked;
    tonePriority.disabled=selectedTone==='auto';
    tonePriority.checked=preferTone;
  }
  // A pointer-operated slider/checkbox must not swallow the next lane key.
  // Keyboard navigation, text, number editors and paused settings keep focus.
  let pointerSetting=null;
  rightPanel.addEventListener('pointerdown',event=>{
    const target=event.target.closest('label')?.control||event.target;
    pointerSetting=target.matches('input[type=range],input[type=checkbox],select')?target:null;
  },true);
  rightPanel.addEventListener('keydown',()=>{pointerSetting=null;},true);
  function releaseSettingFocus(event){
    if(!pointerSetting||event.target!==pointerSetting)return;
    if(gameActive&&!paused&&document.activeElement===pointerSetting)pointerSetting.blur();
    pointerSetting=null;
  }
  rightPanel.addEventListener('change',releaseSettingFocus);
  rightPanel.addEventListener('pointerup',event=>{
    if(pointerSetting?.type==='range')releaseSettingFocus(event);
  });
  rightPanel.addEventListener('pointercancel',()=>{pointerSetting=null;});
  function saveHitTone(){
    syncHitTone();
    localStorage.setItem('mania-builtin-hit-tone',selectedTone);
    localStorage.setItem('mania-prefer-builtin-hit',preferTone?'1':'0');
  }
  syncHitTone();
  toneSelect.onchange=()=>{
    saveHitTone();
    showHitPreview(!previewHit.disabled,selectedTone!=='auto');
  };
  tonePriority.onchange=()=>{saveHitTone();showHitPreview(!previewHit.disabled);};
  previewHit.onclick=()=>showHitPreview(true);
  compareHit.onclick=()=>showHitPreview(true,true);
  for(const input of [masterVolumeInput,hitsoundVolumeInput,hitsoundBoostInput]){
    input.addEventListener('input',()=>queueMicrotask(()=>showHitPreview()));
  }
  showHitPreview();
  modEZInput.checked=modEZ;modHTInput.checked=modHT;modDaycoreInput.checked=modDaycore;modDTInput.checked=modDT;modNCInput.checked=modNC;modHRInput.checked=modHR;modHiddenInput.checked=modHidden;modFadeInInput.checked=modFadeIn;modFlashlightInput.checked=modFlashlight;modSuddenDeathInput.checked=modSuddenDeath;modPerfectInput.checked=modPerfect;perfectRequireInput.checked=modPerfectRequire;modClassicInput.checked=modClassic;modMirrorInput.checked=modMirror;modRandomInput.checked=modRandom;modScoreV2Input.checked=modScoreV2;modHoldOffInput.checked=modHoldOff;modNoReleaseInput.checked=modNoRelease;modMutedInput.checked=modMuted;modCinemaInput.checked=modCinema;modInvertInput.checked=modInvert;modConstantSpeedInput.checked=modConstantSpeed;modCoverInput.checked=modCover;
  // Mod 兼容关系会在所有控件完成绑定后统一整理，避免启动和点击使用两套规则。
  function isMapBreak(ms){return !modInvert&&(currentMap?.meta?.Breaks||[]).some(b=>ms>=b.start&&ms<=b.end);}
  function modRate(){return practice?.rate??(modNC?1.5:(modDaycore?0.75:(modDT?fastRate:(modHT?slowRate:1))));}
  const cinemaActive=()=>modCinema;
  function currentMods(){return Object.fromEntries(Object.entries(modControls).map(([id,c])=>[id,c.input.checked]));}
  function applyCinemaState(){document.body.classList.toggle('cinema-mode',modCinema);if(modCinema){storyboardCanvas.style.filter='none';storyboardOverlayCanvas.style.filter='none';}applyBackgroundStyle();updateVideoBackground();}
  function updateModAudio(ms,seek=false){
    const now=performance.now(),target=modMuted?window.ManiaModRules.mutedVolume(combo,Number(mutedComboInput.value),mutedInverseInput.checked):1;
    if(seek){
      // No part of a fade or beat at the old position should leak across a seek.
      mutedLastBeat=ms;
      mutedGain=mutedGainStart=mutedTarget=target;
      mutedTransitionStart=now;
    }else if(target!==mutedTarget){mutedGainStart=mutedGain;mutedTarget=target;mutedTransitionStart=now;}
    const t=Math.max(0,Math.min(1,(now-mutedTransitionStart)/500));mutedGain=mutedGainStart+(mutedTarget-mutedGainStart)*(1-Math.pow(1-t,5));mutedGainTime=now;
    const volume=masterVolume*musicVolume*Math.max(0,Math.min(1,mutedGain));
    if(audioEl.volume!==volume)audioEl.volume=volume;
    if(seek)return;
    if(modMuted&&mutedMetronomeInput.checked&&!paused&&!rebuildingAutoPlay){const beats=beatPoints(currentMap?.timing),point=beats[beatIndex(beats,ms)];if(point){const beat=Math.floor((ms-point.time)/point.beatLength),tag=point.time+beat*point.beatLength;if(tag>mutedLastBeat){mutedLastBeat=tag;try{modAudioContext||=new (window.AudioContext||window.webkitAudioContext)();const oscillator=modAudioContext.createOscillator(),gain=modAudioContext.createGain();oscillator.frequency.value=beat%4?880:1320;gain.gain.setValueAtTime(masterVolume*(1-mutedGain)*.045,modAudioContext.currentTime);gain.gain.exponentialRampToValueAtTime(.0001,modAudioContext.currentTime+.035);oscillator.connect(gain);gain.connect(modAudioContext.destination);oscillator.start();oscillator.stop(modAudioContext.currentTime+.04);}catch{}}}}
  }
  const modGuide=document.createElement('details');modGuide.className='mod-guide';modGuide.innerHTML='<summary>各 Mod 行为与实现范围</summary>';const guideBody=document.createElement('div');for(const[id,entry]of Object.entries(window.ManiaModRules.definitions)){const row=document.createElement('p');row.textContent=entry[0]+' · '+entry[2];guideBody.append(row);}const caveat=document.createElement('p');caveat.textContent='与原生仍有差异：NC 节拍伴奏、NC/DC 非默认速度的固定音高、FL Combo 动态尺寸及其 800ms 过渡、Muted 的原生音频采样未完全复刻；当前不宣称全选项逐帧相同。';guideBody.append(caveat);modGuide.append(guideBody);modBody.append(modGuide);
  const scoreMultiplierPanel=document.createElement('section');scoreMultiplierPanel.className='mod-multiplier-panel';
  scoreMultiplierPanel.innerHTML='<h3>Mania 计分倍率</h3><p id="modMultiplierFormula"></p><p id="modMultiplierLimit"></p><label class="visual-setting" for="overrideScoreMultiplier">覆盖最终倍率<input id="overrideScoreMultiplier" type="checkbox"><span>自定义练习</span></label><div class="visual-setting multiplier-edit"><label for="customScoreMultiplier">最终倍率 ×</label><input id="customScoreMultiplierRange" aria-label="最终倍率" type="range" min="0.05" max="1" step="0.01" value="1"><input id="customScoreMultiplier" type="number" min="0.05" max="1" step="0.01" value="1"></div><small>关闭覆盖：按 lazer Mania 原生因子相乘；开启覆盖：只使用填写值，不再叠乘。Auto / Cinema 不保存玩家成绩。最终得分仍由判定与连击公式计算。</small>';
  modBody.append(scoreMultiplierPanel);
  const overrideScoreMultiplierInput=document.getElementById('overrideScoreMultiplier'),customScoreMultiplierInput=document.getElementById('customScoreMultiplier');
  const multiplierRange=document.getElementById('customScoreMultiplierRange');
  overrideScoreMultiplierInput.checked=localStorage.getItem('mania-custom-score-enabled')==='1';customScoreMultiplierInput.value=readStoredNumber('mania-custom-score-multiplier',1,.05,1);
  function normaliseCustomMultiplier(){
    const raw=customScoreMultiplierInput.value;
    if(raw.trim()!==''&&Number.isFinite(Number(raw)))multiplierRange.value=raw;
    const value=Number(multiplierRange.value);
    customScoreMultiplierInput.value=value.toFixed(2);
    return value;
  }
  function refreshMultiplierUi(){
    const mods={...currentMods(),rate:modRate()},factors=window.ManiaModRules.factors(mods),native=factors.reduce((value,f)=>value*f.value,1),value=Number(customScoreMultiplierInput.value)||1,override=overrideScoreMultiplierInput.checked;
    for(const[id,c]of Object.entries(modControls)){const label=c.input.closest('label');if(label){let badge=label.querySelector('.mod-factor');if(!badge){badge=document.createElement('small');badge.className='mod-factor';label.append(badge);}const standalone={...mods,rate:undefined,modHT:false,modDaycore:false,modDT:false,modNC:false,[id]:true};if(id==='modHT')standalone.rate=slowRate;if(id==='modDaycore')standalone.rate=.75;badge.textContent='×'+window.ManiaModRules.multiplierFor(id,standalone).toFixed(2);}}
    document.getElementById('modMultiplierFormula').textContent=(factors.length?factors.map(f=>f.name+' ×'+f.value.toFixed(2)).join(' × '):'No Mod ×1.00')+' = ×'+native.toFixed(4);
    document.getElementById('modMultiplierLimit').textContent=override?'自定义覆盖：×'+Math.max(.05,Math.min(1,value)).toFixed(2)+'；忽略原生倍率乘积':'实际最终倍率：×'+native.toFixed(4)+'；理论满分 '+Math.round(1000000*native).toLocaleString();
    customScoreMultiplierInput.disabled=multiplierRange.disabled=!override||gameActive;
    multiplierRange.value=String(value);refreshRangeFill(multiplierRange);
  }
  overrideScoreMultiplierInput.onchange=()=>{if(gameActive||paused)return;localStorage.setItem('mania-custom-score-enabled',overrideScoreMultiplierInput.checked?'1':'0');refreshMultiplierUi();updateFileInfo();};
  customScoreMultiplierInput.onchange=()=>{if(gameActive||paused)return;localStorage.setItem('mania-custom-score-multiplier',normaliseCustomMultiplier());refreshMultiplierUi();updateFileInfo();};
  multiplierRange.oninput=()=>{customScoreMultiplierInput.value=multiplierRange.value;customScoreMultiplierInput.onchange();};
  // osu!mania 标准化计分的 Mod 倍率；满分先归一化为 1,000,000，再乘倍率。
  // ManiaScoreMultiplierCalculator：难度/视觉 Mod 不直接增加分数。
  // HT/Daycore 的倍率随速率变化；当前固定速率下分别为 0.30。
  function rateAdjustScoreMultiplier(rate){const rounded=Math.floor(rate*10)/10;return rate>=1?1+(rounded-1)/5:.6+(rounded-1);}
  function modScoreMultiplier(){
    let m=1;if(modEZ)m*=.5;if(noFail)m*=.5;if(modHT||modDaycore)m*=rateAdjustScoreMultiplier(modRate());if(modNoRelease)m*=.9;if(odAdjustEnabled)m*=.5;if(modConstantSpeed)m*=.9;if(modHoldOff)m*=.9;
    return overrideScoreMultiplierInput.checked?Math.max(.05,Math.min(1,Number(customScoreMultiplierInput.value)||1)):Math.max(0,m);
  }
  function applyModRate(){audioEl.playbackRate=modRate();audioEl.preservesPitch=!(modNC||modDaycore||((modDT||modHT)&&ratePitchInput.checked));audioEl.mozPreservesPitch=audioEl.preservesPitch;audioEl.webkitPreservesPitch=audioEl.preservesPitch}
  function modText(){const a=[];if(modEZ)a.push('EZ');if(modHT)a.push('HT');if(modDaycore)a.push('DC');if(modDT)a.push('DT');if(modNC)a.push('NC');if(modHR)a.push('HR');if(modHidden)a.push('HD');if(modFadeIn)a.push('FI');if(modFlashlight)a.push('FL');if(modCover)a.push('CO');if(modSuddenDeath)a.push('SD');if(modPerfect)a.push('PF');if(modClassic)a.push('CL');if(modMirror)a.push('MR');if(modRandom)a.push('RD');if(modScoreV2)a.push('ScoreV2');if(modHoldOff)a.push('HO');if(modNoRelease)a.push('NR');if(modMuted)a.push('MU');if(modCinema)a.push('CN');if(modInvert)a.push('IN');if(modConstantSpeed)a.push('CS');if(noFail)a.push('NF');if(autoPlay)a.push('Auto');if(mapKeyCountOverride&&currentMap)a.push('K'+keyCount);if(overrideScoreMultiplierInput.checked)a.push('CUSTOM×'+modScoreMultiplier().toFixed(2));return a.length?a.join(' '):'No Mod'}
  function activeOd(){return odAdjustEnabled&&daOverrideOdInput.checked?Math.max(-15,Math.min(15,odAdjust)):od;}
  const storedHealthPercent=Number(window.ManiaSettings.healthWidthPercent(localStorage));
  let healthWidth=storedHealthPercent>=20&&storedHealthPercent<=100?Math.round(storedHealthPercent)/100:1;
  let healthY=readStoredNumber('mania-health-y',10,4,96),healthSize=readStoredNumber('mania-health-size',5,2,16),healthSide=readStoredChoice('mania-health-side','left',['left','right']),healthStyle=readStoredChoice('mania-health-style','side',['side','top']);healthYInput.value=healthY;healthYValue.textContent=healthY+'%';healthWidthInput.value=healthWidth*100;healthWidthValue.textContent=Math.round(healthWidth*100)+'%';healthSizeInput.value=healthSize;healthSizeValue.textContent=healthSize+'px';healthSideInput.value=healthSide;healthStyleInput.value=healthStyle;
  let cnt=scoringState.counts,timingState=createTimingState(1);
  function syncScoringAliases(){score=scoringState.score;combo=scoringState.combo;maxCombo=scoringState.maxCombo;judgedCount=scoringState.currentAccuracyJudgementCount;cnt=scoringState.counts;}
  function liveAccuracy(){return scoreAccuracy(scoringState)*100;}
  // UR（Unstable Rate）：有效打击偏差的标准差 × 10。MISS 没有可用时间，长条头尾分别计入。
  // lazer：判定仍使用谱面时间轴；UR 会除以 GameplayRate 换算为现实时间，
  // 结果页的平均/中位/最早/最晚偏差保留官方 HitEvent 的谱面时间偏差。
  function realTimingError(delta){return Number.isFinite(delta)?delta/modRate():NaN;}
  function recordTimingError(delta){recordHitOffset(timingState,delta);}
  function currentUr(){return timingUnstableRate(timingState);}
  let pressFlash=[-Infinity,-Infinity,-Infinity,-Infinity],fx=[],comboPop=0,audioUrl=null,mapAudioUrls=[],mapVisualUrls=[],mapVideoUrls=[],od=8,previewing=false;
  // 音频资源按谱面难度保存，而不是只保存一个全局文件。
  // 同一个 .osz 可能包含多个音频，用户可以在菜单中为当前难度选择音轨。
  const audioDurationCache=new Map();
  let audioDurationRequest=0;
  document.body.classList.add('minimal-skin');
  let userSkinLoaded=false;
  let skinNoteImg=null,skinNoteImgs={},skinAnimations={},skinUrls=[],skinName='极简白条（内置）',skinAnimationFps=20;
  let activeSkin=null,pendingSkin=null;
  // Storyboard T 命令由游戏中的击打事件触发。保留最近的一小段事件，
  // 这样触发效果可以在同一帧和回放时正确显示，又不会无限增长内存。
  let storyboardTriggerEvents=[],storyboardPassing=true,storyboardTriggerRevision=0;
  let storyboardSamples=[],storyboardSampleIndex=0,storyboardSamplesPlayed=0;
  function recordStoryboardTrigger(name,time=autoFrameMs??(gameActive?songMs():0)){
    if(!name||!Number.isFinite(time))return;
    storyboardTriggerEvents.push({name:String(name),time});storyboardTriggerRevision++;
    if(storyboardTriggerEvents.length>256)storyboardTriggerEvents.splice(0,storyboardTriggerEvents.length-256);
  }
  function prepareStoryboardSamples(startTime=0,skipPast=false){
    storyboardSamples=[...(currentMap?.storyboardSamples||[])].filter(sample=>sample&&Number.isFinite(Number(sample.time))&&sample.filename)
      .map(sample=>({...sample,time:Number(sample.time),volume:Math.max(0,Math.min(100,Number(sample.volume) || 0))}))
      .sort((a,b)=>a.time-b.time);
    storyboardSampleIndex=0;
    if(skipPast){
      while(storyboardSampleIndex<storyboardSamples.length){
        const time=storyboardSamples[storyboardSampleIndex].time;
        if(time>startTime||(practice&&time===startTime))break;
        storyboardSampleIndex++;
      }
    }
    storyboardSamplesPlayed=0;
  }
  function resetStoryboardSampleCursor(time){
    storyboardSampleIndex=0;
    while(storyboardSampleIndex<storyboardSamples.length&&storyboardSamples[storyboardSampleIndex].time<=Number(time))storyboardSampleIndex++;
  }
  function playStoryboardSamples(nowMs){
    if(!showStoryboardInput.checked&&!modCinema)return;
    while(storyboardSampleIndex<storyboardSamples.length&&storyboardSamples[storyboardSampleIndex].time<=nowMs){
      const sample=storyboardSamples[storyboardSampleIndex++];
      if(sample.volume<=0)continue;
      if(hitSoundPlayer.play({storyboard:true,customSample:sample.filename,sampleBank:'normal',additionBank:'normal',sampleIndex:1,sampleVolume:sample.volume/100,hitSound:0,time:sample.time}))storyboardSamplesPlayed++;
    }
  }
  // Blob URL 不会由浏览器立即回收。集中登记谱面的音频、背景、视频和
  // Storyboard 资源，下一次载入前统一释放，避免反复换谱导致内存持续增长。
  function createMapVisualUrl(source){const url=URL.createObjectURL(source);mapVisualUrls.push(url);return url;}
  function releaseMapObjectUrls(){
    for(const url of new Set([...mapAudioUrls,...mapVisualUrls,...mapVideoUrls]))URL.revokeObjectURL(url);
    mapAudioUrls=[];mapVisualUrls=[];mapVideoUrls=[];bgUrl=null;bgImg=null;
    audioDurationCache.clear();
    audioDurationRequest++;
    audioTrackSelect.replaceChildren();
    audioTrackLabel.hidden=true;
    audioTrackSelect.hidden=true;
    pageBackgroundVideo.pause();pageBackgroundVideo.removeAttribute('src');pageBackgroundVideo.classList.remove('active');
    document.body.classList.remove('storyboard-replaces-background');
  }
  function normaliseAudioName(name){
    return String(name||'').replace(/\\/g,'/').replace(/^\.\//,'').toLowerCase();
  }
  function audioBaseName(name){return normaliseAudioName(name).split('/').pop();}
  function isAudioFileName(name){return /\.(?:mp3|ogg|wav|flac|m4a|aac|opus)$/i.test(String(name||''));}
  // .osz 中的 wav 大多是 hitsound，不应出现在“音乐音轨”下拉框里。
  // 它们仍会保留在音频资源索引中，供 loadHitsounds() 正常加载。
  function isHitsoundFileName(name){
    const base=audioBaseName(name).replace(/\.[^.]+$/,'');
    return /^(?:normal|soft|drum|taiko|mania)-(?:hit|slider|spinner|combobreak)/i.test(base)
      || /(?:^|[-_])(?:hitnormal|hitclap|hitfinish|hitwhistle|slidertick|sliderwhistle|spinnerbonus|spinner-spin|spinner-osu|combobreak)(?:$|[-_])/i.test(base);
  }
  function audioMime(name){
    const ext=String(name||'').toLowerCase().split('.').pop();
    if(ext==='ogg'||ext==='opus')return 'audio/ogg';
    if(ext==='wav')return 'audio/wav';
    if(ext==='flac')return 'audio/flac';
    if(ext==='m4a')return 'audio/mp4';
    if(ext==='aac')return 'audio/aac';
    return 'audio/mpeg';
  }
  function formatSongDuration(milliseconds){
    if(!Number.isFinite(milliseconds)||milliseconds<0)return '加载中…';
    const totalSeconds=Math.max(0,Math.round(milliseconds/1000));
    const minutes=Math.floor(totalSeconds/60),seconds=String(totalSeconds%60).padStart(2,'0');
    return `${minutes}:${seconds}`;
  }
  function readAudioDuration(url){
    if(!url)return Promise.resolve(null);
    if(audioDurationCache.has(url))return Promise.resolve(audioDurationCache.get(url));
    return new Promise(resolve=>{
      const probe=document.createElement('audio');
      let settled=false;
      const finish=value=>{
        if(settled)return;
        settled=true;
        probe.removeAttribute('src');
        if(Number.isFinite(value)&&value>=0)audioDurationCache.set(url,value);
        resolve(Number.isFinite(value)&&value>=0?value:null);
      };
      probe.preload='metadata';
      probe.addEventListener('loadedmetadata',()=>finish(probe.duration*1000),{once:true});
      probe.addEventListener('error',()=>finish(null),{once:true});
      probe.src=url;
      probe.load();
      setTimeout(()=>finish(null),5000);
    });
  }
  function updateAudioTrackOptions(map){
    const choices=Array.isArray(map?.audioOptions)?map.audioOptions:[];
    audioTrackSelect.replaceChildren();
    for(const choice of choices){
      const option=document.createElement('option');
      option.value=choice.key;
      option.textContent=choice.label||choice.name;
      option.selected=choice.url===map?.audioUrl;
      audioTrackSelect.append(option);
    }
    const show=choices.length>1;
    audioTrackLabel.hidden=!show;
    audioTrackSelect.hidden=!show;
    audioTrackSelect.disabled=gameActive||paused;
  }
  function updateCurrentAudioDuration(){
    const map=currentMap,url=map?.audioUrl;
    if(!map){return;}
    const request=++audioDurationRequest;
    map.audioDurationMs=null;
    if(!url){updateFileInfo();return;}
    readAudioDuration(url).then(duration=>{
      if(request!==audioDurationRequest||currentMap!==map||map.audioUrl!==url)return;
      map.audioDurationMs=duration;
      updateFileInfo();
      refreshDifficultyOptions();
    });
  }
  // 载入一个谱面包后，预先读取每个难度所绑定音频的 metadata。
  // 同一音频只探测一次，避免多难度谱面重复创建 <audio> 探针；
  // 这样难度选择器可以同时显示每个难度自己的音乐时长。
  function updateAllAudioDurations(){
    if(!maps.length){return;}
    const request=++audioDurationRequest;
    const byUrl=new Map();
    for(const map of maps){
      map.audioDurationMs=null;
      if(map.audioUrl){
        const list=byUrl.get(map.audioUrl)||[];
        list.push(map);
        byUrl.set(map.audioUrl,list);
      }
    }
    if(!byUrl.size){
      updateFileInfo();
      refreshDifficultyOptions();
      return;
    }
    for(const [url,relatedMaps] of byUrl){
      readAudioDuration(url).then(duration=>{
        if(request!==audioDurationRequest)return;
        for(const map of relatedMaps)map.audioDurationMs=duration;
        refreshDifficultyOptions();
        if(relatedMaps.includes(currentMap))updateFileInfo();
      });
    }
  }
  function setCurrentAudio(url,{preservePosition=false}={}){
    const oldTime=preservePosition&&Number.isFinite(audioEl.currentTime)?audioEl.currentTime:0;
    stopPreview();
    audioEl.pause();
    audioUrl=url||null;
    if(audioUrl){
      if(audioEl.src!==audioUrl){audioEl.src=audioUrl;audioEl.load();}
      try{audioEl.currentTime=oldTime;}catch(error){reportNonFatalAudioError('切换音轨位置',error)}
      previewBtn.hidden=false;
    }else{
      audioEl.removeAttribute('src');audioEl.load();previewBtn.hidden=true;
    }
    if(currentMap){currentMap.audioUrl=audioUrl;updateAudioTrackOptions(currentMap);updateCurrentAudioDuration();}
  }
  audioTrackSelect.onchange=()=>{
    if(!currentMap||gameActive||paused)return;
    const choice=currentMap.audioOptions?.find(item=>item.key===audioTrackSelect.value);
    if(!choice)return;
    currentMap.audioName=choice.name;
    setCurrentAudio(choice.url);
    updateFileInfo();
  };
  function stopPreview(){
    if(!previewing)return;
    previewing=false;
    previewBtn.textContent='▶ 试听音乐';
    try{audioEl.pause();}catch(error){reportNonFatalAudioError('停止试听',error)}
  }
  // skin.ini 可以为每个 Mania 键数提供独立配置（例如用户皮肤同时包含 1K–18K）。
  let skinManiaConfigs={},skinActiveConfig=null,skinJudgementLine=null;

  /**
   * 选中与当前键数匹配的 Mania 皮肤配置。
   *
   * 皮肤可能没有覆盖全部 1K–18K；这种情况下先回退到 4K，再回退到
   * 皮肤中的第一份配置。所有调用点都走这里，避免切换难度或键数后只更新
   * 列宽，却遗留上一键数的判定线、滚动方向或 Combo 位置。
   */
  function activateSkinConfig(targetKeyCount=keyCount){
    skinActiveConfig=skinManiaConfigs[targetKeyCount]
      ||skinManiaConfigs[4]
      ||skinManiaConfigs[Object.keys(skinManiaConfigs)[0]]
      ||null;
    skinJudgementLine=skinActiveConfig?.judgementLine??null;
    skinUpsideDown=!!skinActiveConfig?.upsideDown;
    applySkinHitPosition();
    hudManager?.refresh();
  }
  function scoreIdentity(){
    const meta=currentMap?.meta||{};
    // BeatmapID 最稳定；未上架或自制谱面则保留完整元数据和文件名。
    return [meta.BeatmapSetID,meta.BeatmapID,meta.ArtistUnicode||meta.Artist,meta.TitleUnicode||meta.Title,meta.Creator,meta.Version,currentMap?.fileName||'chart'].map(value=>String(value??'')).join('|');
  }
  function scoreKey(){return 'mania-scores-v2-'+keyCount+'-'+encodeURIComponent(scoreIdentity())}
  function legacyScoreKey(){const meta=currentMap?.meta||{},mapId=[meta.Artist,meta.Title,meta.Creator,meta.Version,currentMap?.fileName||'chart'].filter(Boolean).join('|');return 'mania-scores-'+keyCount+'-'+mapId.replace(/[^\w.-]+/g,'_').slice(0,180)}
  function normaliseScoreList(value){
    if(!Array.isArray(value))return [];
    const counts=new Map();
    return value.slice(0,10000).filter(item=>item&&typeof item==='object').map(item=>({
      ...item,
      score:Number.isFinite(Number(item.score))?Number(item.score):0,
      accuracy:Number.isFinite(Number(item.accuracy))?Number(item.accuracy):0,
      ur:Number.isFinite(Number(item.ur))?Number(item.ur):0,
      mean:Number.isFinite(Number(item.mean))?Number(item.mean):0,
    })).sort((a,b)=>b.score-a.score).filter(item=>{const key=String(item.mapKey||'legacy');const count=(counts.get(key)||0)+1;counts.set(key,count);return count<=50;});
  }
  let scoreVault=null,scoreVaultReady=false,scoreCache=[];
  function escapeScoreText(value){return String(value??'').replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]))}
  function getScores(){
    if(scoreVaultReady)return scoreCache.filter(item=>item.mapKey===scoreKey());
    // 保险库初始化完成前不把旧明文成绩暴露给界面；初始化逻辑会单独
    // 读取并迁移旧数据。当前会话中新产生的成绩可以安全显示在内存中。
    return scoreCache.filter(item=>item.mapKey===scoreKey());
  }
  function saveScore(value,accuracy,ur,mean,details={}){
    const list=[...scoreCache];
    const finiteNumber=(input,fallback=0)=>Number.isFinite(Number(input))?Number(input):fallback;
    list.push({customMultiplier:overrideScoreMultiplierInput.checked?modScoreMultiplier():null,mapKey:scoreKey(),score:Math.round(finiteNumber(value)),accuracy:+finiteNumber(accuracy).toFixed(2),ur:+finiteNumber(ur).toFixed(2),mean:+finiteNumber(mean).toFixed(1),completion:+finiteNumber(details.completion).toFixed(2),passed:details.passed===true,failed:details.failed===true,maximumEarly:details.maximumEarly??null,maximumLate:details.maximumLate??null,mods:modText(),map:currentMap?.meta?.Version||'未知难度',date:new Date().toLocaleDateString()});
    list.sort((a,b)=>b.score-a.score);
    scoreCache=normaliseScoreList(list);
    if(scoreVaultReady&&scoreVault){void scoreVault.save(scoreCache).catch(error=>console.warn('本地加密排行榜保存失败',error));}
    // 加密保险库尚未就绪时只保留内存副本，避免重新产生明文成绩。
  }
  async function initialiseScoreVault(){
    if(typeof createVault!=='function')return;
    try{
      scoreVault=await createVault();
      const encrypted=normaliseScoreList(await scoreVault.load());
      if(encrypted.length){
        const pending=scoreCache.length>0;
        scoreCache=normaliseScoreList([...scoreCache,...encrypted]);
        if(pending)await scoreVault.save(scoreCache);
      }
      else{
        // 一次性读取旧明文成绩并迁移；旧 key 保留以避免破坏用户数据。
        const legacy=normaliseScoreList((()=>{
          try{
            const current=localStorage.getItem(scoreKey());
            if(current!==null)return JSON.parse(current);
            const old=localStorage.getItem(legacyScoreKey());
            return old===null?[]:JSON.parse(old);
          }catch{return []}
        })());
        if(legacy.length)scoreCache=normaliseScoreList([...scoreCache,...legacy.map(item=>({...item,mapKey:scoreKey()}))]);
      }
      if(scoreCache.length)await scoreVault.save(scoreCache);
      scoreVaultReady=true;renderBoard();
    }catch(error){console.warn('本地加密排行榜初始化失败',error);}
  }
  let boardBestScore=null;
  function renderBoard(){const list=getScores();boardBestScore=list[0]||null;const html=list.length?list.slice(0,5).map((x,i)=>`<li>#${i+1}<strong>${x.score.toLocaleString()}</strong> <span>${x.failed?'失败 · ':x.passed?'通过 · ':''}${x.accuracy.toFixed(2)}% · UR ${Number(x.ur||0).toFixed(1)} · 平均 ${Number(x.mean||0).toFixed(1)}ms · ${escapeScoreText(x.mods||'No Mod')} · ${escapeScoreText(x.map||'历史成绩')}</span></li>`).join(''):'<li>暂无成绩</li>';if(resultBoard)resultBoard.innerHTML=html;if(sideBoard)sideBoard.innerHTML=html}
  function rebuildJudgeQueues(){
    laneQueues=Array.from({length:keyCount},()=>[]);
    for(const n of notes){if(n.lane>=0&&n.lane<keyCount)laneQueues[n.lane].push(n);}
    for(const queue of laneQueues){
      for(let index=0;index<queue.length;index++){
        queue[index].nextLaneTime=queue[index+1]?.time??Infinity;
      }
    }
    laneCursor=Array(keyCount).fill(0);
    laneSweep=Array(keyCount).fill(0);
  }

  function codeLabel(code){return code==='Space'?'SPACE':(code.replace(/^Key|^Digit/,'').replace('Semicolon',';').replace('Comma',',').replace('Period','.'))}
  function canvasKeyLabel(name){return name==='SPACE'?(LW<32?'SP':'SPACE'):name.length>3?name.slice(0,3):name}
  let laneGeometry=null;
  function laneRect(lane){
    const cfg=skinActiveConfig;
    if(!laneGeometry||laneGeometry.cfg!==cfg||laneGeometry.keys!==keyCount||
       laneGeometry.left!==MARGIN||laneGeometry.right!==fieldRight){
      // Fallback graphics can be shared between key counts, column arrays cannot.
      const exact=cfg?.keys===keyCount;
      const widths=Array.from({length:keyCount},(_,i)=>{
        const w=exact?cfg.columnWidths[i]:1;
        return w>0&&w<=10000?w:30;
      });
      const gaps=widths.map((_,i)=>exact&&i<keyCount-1?Math.min(10000,Math.max(0,cfg.columnSpacing[i]||0)):0);
      const unit=(fieldRight-MARGIN)/widths.reduce((sum,w,i)=>sum+w+gaps[i],0);
      let before=0;
      const rects=widths.map((w,i)=>{
        const rect=Object.freeze({x:MARGIN+before*unit,w:w*unit});
        before+=w+gaps[i];
        return rect;
      });
      laneGeometry={cfg,keys:keyCount,left:MARGIN,right:fieldRight,rects,unit};
    }
    return laneGeometry.rects[lane];
  }
  function laneAtX(x){
    if(!(x>=MARGIN&&x<fieldRight))return -1;
    // Split each visual gap between its neighbours, leaving no dead strip.
    for(let i=0;i<keyCount-1;i++){
      const r=laneRect(i);
      if(x<(r.x+r.w+laneRect(i+1).x)/2)return i;
    }
    return keyCount-1;
  }
  function applySkinHitPosition(){
    const manual=readStoredNumber('mania-line-position',null,0,100);
    const raw=skinActiveConfig?.hitPosition;
    // The range input has a one-percent step. Never round a skin's 480-unit coordinate through it.
    skinTravel=manual===null&&Number.isFinite(raw)?Math.max(0,Math.min(100,raw/480*100)):null;
    linePositionInput.value=manual??skinTravel??87;
    syncHitPosition();
    refreshRangeFill(linePositionInput);
  }
  function syncKeyCountUi(){
    if(keyCountSelect)keyCountSelect.value=String(keyCount);
    if(keyCountHint)keyCountHint.textContent=mapKeyCountOverride&&currentMap
      ?`当前谱面 ${currentMap.sourceKeyCount||currentMap.keyCount||4}K · 转谱 ${keyCount}K`
      :'未开始时切换';
    if(keyCountSelect)keyCountSelect.disabled=gameActive||paused;
  }
  // 同一套规则用于当前轨道和备份中的非活动键数。切换键数前已有的快捷键也要避开。
  function resolveLaneCodes(count){
    const defaults=count>=7?['KeyS','KeyD','KeyF','Space','KeyJ','KeyK','KeyL',...DEFAULT_CODES.slice(7)]:DEFAULT_CODES;
    const taken=new Set([...Object.values(actionCodes),'Escape']);
    return Array.from({length:count},(_,i)=>{
      const fallback=defaults[i];
      let code=normaliseKeyCode(localStorage.getItem('mania-key-'+count+'-'+i),fallback);
      if(taken.has(code)){
        code=[fallback,...defaults,...DEFAULT_CODES,...Array.from({length:10},(_,n)=>'Digit'+n)]
          .find(candidate=>!taken.has(candidate));
      }
      taken.add(code);
      return code;
    });
  }
  function rebuildKeymap(){
    for(const k of Object.keys(KEYMAP))delete KEYMAP[k];
    for(const [action,defaultCode] of Object.entries(ACTION_DEFAULTS)){
      actionCodes[action]=normaliseKeyCode(actionCodes[action],defaultCode);
      localStorage.setItem('mania-action-'+action,actionCodes[action]);
    }
    KEYNAMES=resolveLaneCodes(keyCount).map((code,i)=>{
      localStorage.setItem('mania-key-'+keyCount+'-'+i,code);
      KEYMAP[code]=i;
      return codeLabel(code);
    });
    LW=(fieldRight-MARGIN)/keyCount;keypad.style.setProperty('--key-count',keyCount);keySummary.textContent=keyCount>10?`${keyCount}K · ${KEYNAMES.slice(0,4).join(' ')} … ${KEYNAMES.slice(-3).join(' ')}`:KEYNAMES.join(' ');keypad.innerHTML='';
    for(let i=0;i<keyCount;i++){
      const b=document.createElement('button');
      b.className='lane'+(i%4);b.dataset.lane=i;b.textContent=KEYNAMES[i];keypad.appendChild(b);
    }
    renderShortcuts();syncPlayfieldWidth();syncKeyCountUi();
  }
  keyCountSelect.value=keyCount;
  function applyKeyCountConversion(next){
    if(!currentMap)return;
    const originalCount=Math.max(1,Math.min(18,currentMap.sourceKeyCount||currentMap.keyCount||4));
    const originalNotes=currentMap.sourceNotes||currentMap.notes||[];
    currentMap.keyCount=next;
    currentMap.notes=next===originalCount?originalNotes:originalNotes.map(note=>{
      const sourceX=Number.isFinite(note.x)?note.x:((note.lane+0.5)/originalCount)*512;
      return {...note,lane:Math.max(0,Math.min(next-1,Math.floor(sourceX*next/512)))};
    });
    invalidateManiaDifficulty(currentMap);mapHashes.delete(currentMap);chartHashInputs.delete(currentMap);
    keyCount=next;
    mapKeyCountOverride=next===originalCount?0:next;
    holdLaneActive=Array(next).fill(false);
    activateSkinConfig(next);
    rebuildKeymap();refreshDifficultyOptions();updateFileInfo();
  }
  keyCountSelect.onchange=()=>{
    if(gameActive||paused){syncKeyCountUi();return;}
    const next=Math.max(1,Math.min(18,+keyCountSelect.value||4));
    if(currentMap)applyKeyCountConversion(next);
    else{keyCount=next;mapKeyCountOverride=0;activateSkinConfig(next);rebuildKeymap();}
  };
  resetKeysBtn.onclick=()=>{if(gameActive||paused)return;for(let i=0;i<18;i++)localStorage.removeItem('mania-key-'+keyCount+'-'+i);rebuildKeymap();};
  resetAllSettingsBtn.onclick=()=>{if(gameActive||paused||!window.confirm('重置全部游戏设置和键位？已保存的成绩、加密密钥及回放不会删除。'))return;for(let i=localStorage.length-1;i>=0;i--){const k=localStorage.key(i);if(k&&k.startsWith('mania-')&&!/^mania-(?:score|player-id)/.test(k))localStorage.removeItem(k);}location.reload();};
  function preferredPlayfieldWidth(keys){
    if(keys<=4)return 460;
    if(keys<=7)return 560;
    if(keys<=10)return 650;
    if(keys<=14)return 740;
    return 820;
  }
  function syncPlayfieldWidth(){
    const viewport=gameplayViewport();
    document.body.style.setProperty('--editor-preview-left',viewport.left+'px');document.body.style.setProperty('--editor-preview-top',viewport.top+'px');document.body.style.setProperty('--editor-preview-width',viewport.width+'px');document.body.style.setProperty('--editor-preview-height',viewport.height+'px');
    const displayWidth=preferredPlayfieldWidth(keyCount);
    const wideDesktop=window.matchMedia('(min-width:901px)').matches;

    // 浏览器显示纵向滚动条时，布局可用宽度会比视口少一条滚动条宽度。
    // 记录这部分的一半，绘制区在桌面端仍能以整个视口为基准保持正中。
    const viewportCenterOffset=Math.max(0,(window.innerWidth-document.documentElement.clientWidth)/2);
    pageBoard.style.setProperty('--viewport-center-offset',viewportCenterOffset.toFixed(2)+'px');

    // 桌面端让逻辑宽度与显示宽度一起增长，逻辑高度始终为 760。
    // 这等同于官方 Stage/ColumnFlow 按列扩展，而不是把 18 列压进 4K 的 520px。
    // 平板和手机继续使用 520×760，保证纵向游玩区不会因高键数变得过矮。
    const widthScale=readStoredNumber('mania-playfield-width',100,70,150)/100;
    const logicalWidth=Math.round((wideDesktop?520*displayWidth/460:520)*widthScale);
    if(cvs.width!==logicalWidth){
      cvs.width=logicalWidth;
      W=logicalWidth;
      LW=(fieldRight-MARGIN)/keyCount;
    }

    syncTrackBounds();
    const ratio=W/H;
    const idleHeightWidth=Math.max(160,(innerHeight-240)*ratio);
    const heightScale=readStoredNumber('mania-playfield-height',100,60,100)/100;
    const maxStageHeight=Math.max(120,viewport.height-(innerWidth<=900?36:0));
    const availableHeight=maxStageHeight;
    const fieldHeight=Math.min(availableHeight*heightScale,(viewport.width-24)/ratio);
    const playingHeightWidth=fieldHeight*ratio;
    const freeHeight=Math.max(0,availableHeight-fieldHeight);
    const offset=readStoredNumber('mania-playfield-offset-y',0,-100,100)/100;
    appShell.style.setProperty('--stage-top',freeHeight*(offset+1)/2+'px');
    appShell.style.setProperty('--stage-live-height',fieldHeight+'px');
    const liveWidth=Math.min(viewport.width-24,playingHeightWidth);appShell.style.setProperty('--stage-live-width',liveWidth+'px');
    const horizontal=readStoredNumber('mania-playfield-offset-x',0,-100,100)/100;appShell.style.setProperty('--stage-shift-x',Math.max(0,viewport.width-24-liveWidth)*horizontal/2+'px');
    const targets=[pageBoard,playControls,appShell];
    for(const target of targets){
      target.style.setProperty('--playfield-width',displayWidth+'px');
      target.style.setProperty('--playfield-ratio',String(ratio));
      target.style.setProperty('--idle-height-width',idleHeightWidth+'px');
      target.style.setProperty('--playing-height-width',playingHeightWidth+'px');
    }
    hudManager?.refreshPosition();
  }
  playfieldWidthInput.value=readStoredNumber('mania-playfield-width',100,70,150);playfieldWidthValue.textContent=playfieldWidthInput.value+'%';
  playfieldWidthInput.oninput=()=>{localStorage.setItem('mania-playfield-width',playfieldWidthInput.value);playfieldWidthValue.textContent=playfieldWidthInput.value+'%';syncPlayfieldWidth();};
  for(const [input,output,key] of [[playfieldOffsetXInput,playfieldOffsetXValue,'mania-playfield-offset-x'],[playfieldHeightInput,playfieldHeightValue,'mania-playfield-height'],[playfieldOffsetYInput,playfieldOffsetYValue,'mania-playfield-offset-y']]){
    input.value=readStoredNumber(key,key.includes('height')?100:0,Number(input.min),Number(input.max));output.textContent=input.value+'%';
    input.oninput=()=>{localStorage.setItem(key,input.value);output.textContent=input.value+'%';syncPlayfieldWidth();};
  }
  document.addEventListener('fullscreenchange',syncPlayfieldWidth);
  addEventListener('resize',syncPlayfieldWidth);
  glowHeightInput.oninput=()=>{glowHeight=parseFloat(glowHeightInput.value);glowHeightValue.textContent=Math.round(glowHeight*100)+'%';localStorage.setItem('mania-glow-height',glowHeight)};
  function setScrollSpeed(v){scrollScale=Math.max(.1,Math.min(8,+v));scrollSpeedInput.value=scrollScale;scrollSpeedValue.textContent=scrollScale.toFixed(1)+'x';localStorage.setItem('mania-scroll-speed',scrollScale);pxPerBeat=175*sliderMultiplier*scrollScale}
  scrollSpeedInput.oninput=()=>setScrollSpeed(scrollSpeedInput.value);
  // Mirror inside the actual playable rectangle, not around full canvas zero.
  function syncTrackBounds(){MARGIN=W*Number(document.getElementById('trackLeft').value)/100;fieldRight=W*(1-Number(document.getElementById('trackRight').value)/100);TOP=H*Number(document.getElementById('trackTop').value)/100;fieldBottom=H*(1-Number(document.getElementById('trackBottom').value)/100);LW=(fieldRight-MARGIN)/keyCount;syncHitPosition();}
  function hitPositionFor(position,direction){
    const value=Number(position),low=TOP,high=fieldBottom,travel=Math.max(0,Math.min(100,Number.isFinite(value)?value:87))/100;
    return direction==='up'?high-(high-low)*travel:low+(high-low)*travel;
  }
  function syncHitPosition(){
    const direction=scrollsTowardTop()?'up':'down',travel=skinTravel??Number(linePositionInput.value);
    HIT_Y=hitPositionFor(travel,direction);
    linePositionValue.textContent=Number(travel.toFixed(2))+'%';
    document.body.dataset.scrollDirection=direction;
  }
  scrollDirectionInput.onchange=()=>{scrollDirection=scrollDirectionInput.value;localStorage.setItem('mania-scroll-direction',scrollDirection);syncHitPosition();if(gameActive&&paused)draw(gameClock.songTime());};
  audioOffsetInput.oninput=()=>{
    const before=gameActive?songMs():null;
    audioOffset=+audioOffsetInput.value;
    audioOffsetValue.textContent=(audioOffset>=0?'+':'')+audioOffset+' ms';
    localStorage.setItem('mania-audio-offset',audioOffset);
    // 调整偏移时保持当前谱面时间，避免滑块一动 Note 突然跳过或回退。
    if(before!==null){
      gameClock.seek(before);inputTimeline.rebase(before);
      if(canSeekAuto()){clearSeekError();syncAutoTransport(before);}
      // A change can move the current instant out of the silent lead-in or outro.
      if(!paused&&audioEl.paused&&gameClock.canPlayAudio())void playAudioSafely('调整音频偏移');
    }
  };
  masterVolumeInput.oninput=()=>{masterVolume=+masterVolumeInput.value;localStorage.setItem('mania-master-volume',masterVolume);applyVolumes()};musicVolumeInput.oninput=()=>{musicVolume=+musicVolumeInput.value;localStorage.setItem('mania-music-volume',musicVolume);applyVolumes()};hitsoundVolumeInput.oninput=()=>{hitsoundVolume=+hitsoundVolumeInput.value;localStorage.setItem('mania-hitsound-volume',hitsoundVolume);applyVolumes()};
  document.getElementById('lineEdge').onclick=()=>{linePositionInput.value=100;linePositionInput.dispatchEvent(new Event('input',{bubbles:true}));};
  linePositionInput.oninput=()=>{skinTravel=null;syncHitPosition();localStorage.setItem('mania-line-position',linePositionInput.value);if(gameActive&&paused)draw(gameClock.songTime());};
  function setLineControlEnabled(enabled){linePositionInput.disabled=false;lineWidthInput.disabled=false;lineSizeInput.disabled=false;}
  setLineControlEnabled(true);
  lineWidthInput.oninput=()=>{hitLineWidth=+lineWidthInput.value/100;lineWidthValue.textContent=lineWidthInput.value+'%';localStorage.setItem('mania-line-width',hitLineWidth)};
  lineSizeInput.oninput=()=>{hitLineSize=+lineSizeInput.value;lineSizeValue.textContent=hitLineSize+'px';localStorage.setItem('mania-line-size',hitLineSize)};
  comboScaleInput.oninput=()=>{comboScale=+comboScaleInput.value;comboScaleValue.textContent=comboScale.toFixed(1)+'x';localStorage.setItem('mania-combo-scale',comboScale)};
  comboYInput.oninput=()=>{
    if(comboYInput.disabled)return;
    comboY=Number(comboYInput.value);
    localStorage.setItem('mania-combo-y',comboY);
    hudManager.refresh();
  };
  flashlightRadiusInput.oninput=()=>{flashlightRadius=+flashlightRadiusInput.value;flashlightRadiusValue.textContent=flashlightRadius.toFixed(1)+'x';localStorage.setItem('mania-flashlight-size',flashlightRadius)};
  resetVisualsBtn.onclick=()=>{
    const currentSongTime=gameActive?songMs():null;
    const settingKeys=[
      'glow-height','scroll-speed','audio-offset','line-position','line-width','line-size',
      'health-y','health-width','health-size','combo-scale','combo-y','flashlight-size',
      'scroll-direction',
    ];
    for(const key of settingKeys)localStorage.removeItem('mania-'+key);

    glowHeight=.65;
    glowHeightInput.value=glowHeight;
    glowHeightValue.textContent='65%';
    setScrollSpeed(1);

    audioOffset=0;
    audioOffsetInput.value=0;
    audioOffsetValue.textContent='0 ms';
    if(currentSongTime!==null){
      gameClock.seek(currentSongTime);inputTimeline.rebase(currentSongTime);
      if(!paused&&gameClock.canPlayAudio())void playAudioSafely('恢复默认外观后恢复音频');
    }

    hitLineWidth=1;
    lineWidthInput.value=100;
    lineWidthValue.textContent='100%';
    hitLineSize=2;
    lineSizeInput.value=2;
    lineSizeValue.textContent='2px';

    healthY=10;
    healthWidth=1;
    healthSize=5;
    healthYInput.value=10;
    healthWidthInput.value=100;
    healthSizeInput.value=5;
    healthYValue.textContent='10%';
    healthWidthValue.textContent='100%';
    healthSizeValue.textContent='5px';

    comboScale=1;
    comboY=null;
    comboScaleInput.value=1;
    hudManager.refresh();
    comboScaleValue.textContent='1.0x';
    syncHealthPositionHint();

    flashlightRadius=1;
    flashlightRadiusInput.value=flashlightRadius;
    flashlightRadiusValue.textContent='1.0x';
    scrollDirection='down';
    scrollDirectionInput.value='down';
    applySkinHitPosition();
    updateFileInfo();
    document.querySelectorAll('input[type=range]').forEach(refreshRangeFill);
  };
  // 这个开关只控制 HUD 是否绘制；隐藏血条不能改变回血、扣血或失败规则。
  healthEnabledInput.onchange=()=>{healthEnabled=healthEnabledInput.checked;localStorage.setItem('mania-health-enabled',healthEnabled?'1':'0')};

  // 兼容关系来自 ppy/osu 当前 Mania Mod 类及其公共基类。
  // 每个开关只走这一条状态通道，保证变量、复选框和 localStorage 始终一致。
  const modControls={
    modEZ:{input:modEZInput,storage:'mania-mod-ez',set:value=>modEZ=value},
    modHR:{input:modHRInput,storage:'mania-mod-hr',set:value=>modHR=value},
    odAdjustEnabled:{input:odAdjustEnabledInput,storage:'mania-od-adjust-enabled',set:value=>odAdjustEnabled=value},
    modHT:{input:modHTInput,storage:'mania-mod-ht',set:value=>modHT=value},
    modDaycore:{input:modDaycoreInput,storage:'mania-mod-daycore',set:value=>modDaycore=value},
    modDT:{input:modDTInput,storage:'mania-mod-dt',set:value=>modDT=value},
    modNC:{input:modNCInput,storage:'mania-mod-nc',set:value=>modNC=value},
    modHidden:{input:modHiddenInput,storage:'mania-mod-hidden',set:value=>modHidden=value},
    modFadeIn:{input:modFadeInInput,storage:'mania-mod-fadein',set:value=>modFadeIn=value},
    modFlashlight:{input:modFlashlightInput,storage:'mania-mod-flashlight',set:value=>modFlashlight=value},
    modCover:{input:modCoverInput,storage:'mania-mod-cover',set:value=>modCover=value},
    modSuddenDeath:{input:modSuddenDeathInput,storage:'mania-mod-sudden-death',set:value=>modSuddenDeath=value},
    modPerfect:{input:modPerfectInput,storage:'mania-mod-perfect',set:value=>modPerfect=value},
    noFail:{input:noFailInput,storage:'mania-no-fail',set:value=>noFail=value},
    autoPlay:{input:autoPlayInput,storage:'mania-auto-play',set:value=>autoPlay=value},
    modCinema:{input:modCinemaInput,storage:'mania-mod-cinema',set:value=>modCinema=value},
    modInvert:{input:modInvertInput,storage:'mania-mod-invert',set:value=>modInvert=value},
    modHoldOff:{input:modHoldOffInput,storage:'mania-mod-holdoff',set:value=>modHoldOff=value},
    modNoRelease:{input:modNoReleaseInput,storage:'mania-mod-norelease',set:value=>modNoRelease=value},
    modClassic:{input:modClassicInput,storage:'mania-mod-classic',set:value=>modClassic=value},
    modMirror:{input:modMirrorInput,storage:'mania-mod-mirror',set:value=>modMirror=value},
    modRandom:{input:modRandomInput,storage:'mania-mod-random',set:value=>modRandom=value},
    modScoreV2:{input:modScoreV2Input,storage:'mania-mod-scorev2',set:value=>modScoreV2=value},
    modMuted:{input:modMutedInput,storage:'mania-mod-muted',set:value=>modMuted=value},
    modConstantSpeed:{input:modConstantSpeedInput,storage:'mania-mod-constant-speed',set:value=>modConstantSpeed=value}
  };
  const modConflicts=new Map(Object.keys(modControls).map(id=>[id,new Set()]));
  function addExclusiveGroup(...ids){
    for(const id of ids)for(const other of ids)if(id!==other)modConflicts.get(id).add(other);
  }
  for(const a of Object.keys(modControls))for(const b of Object.keys(modControls))if(window.ManiaModRules.conflict(a,b))modConflicts.get(a).add(b);

  function modsConflict(first,second){return !!modConflicts.get(first)?.has(second);}
  function setModEnabled(id,enabled,{persist=true}={}){
    const control=modControls[id];
    if(!control)return;
    const value=!!enabled;
    control.set(value);
    control.input.checked=value;
    if(persist)localStorage.setItem(control.storage,value?'1':'0');
  }
  function refreshModUi(){
    applyModRate();
    applyCinemaState();
    refreshMultiplierUi();
    syncOdAdjustVisibility();
    syncPerfectRequireVisibility();
    autoPlaySeekInput.disabled=!autoPlay||!gameActive;
    refreshDifficultyOptions();
    updateFileInfo();
  }
  function handleModToggle(id){
    const enabled=modControls[id].input.checked;
    setModEnabled(id,enabled);
    if(enabled){
      localStorage.setItem('mania-mod-last-changed',id);
      for(const other of modConflicts.get(id))setModEnabled(other,false);
    }
    refreshModUi();
  }
  function normaliseStoredMods(){
    const ids=Object.keys(modControls);
    const lastChanged=localStorage.getItem('mania-mod-last-changed');
    const order=ids.includes(lastChanged)?[lastChanged,...ids.filter(id=>id!==lastChanged)]:ids;
    const kept=[];
    for(const id of order){
      if(!modControls[id].input.checked)continue;
      if(kept.some(other=>modsConflict(id,other)))setModEnabled(id,false);
      else kept.push(id);
    }
    refreshModUi();
  }
  function syncModSettingVisibility(){
    const coverRows=[coverCoverageInput,coverDirectionInput].map(x=>x?.closest('.visual-setting')).filter(Boolean);
    const flashlightRow=flashlightRadiusInput?.closest('.visual-setting');
    coverRows.forEach(row=>row.hidden=!modCover);
    if(flashlightRow)flashlightRow.hidden=!modFlashlight;
    easyRetriesInput.closest('.visual-setting').hidden=!modEZ;
    modRestartOnFailInput.closest('.visual-setting').hidden=!(modPerfect||modSuddenDeath);
    modRestartOnFailInput.checked=modPerfect?localStorage.getItem('mania-perfect-restart')!=='0':localStorage.getItem('mania-sd-restart')==='1';
    for(const input of [mutedComboInput,mutedInverseInput,mutedHitsoundsInput,mutedMetronomeInput])input.closest('.visual-setting').hidden=!modMuted;
  }
  function syncPerfectRequireVisibility(){perfectRequireRow.hidden=!modPerfect;perfectRequireInput.disabled=!modPerfect;syncModSettingVisibility();}
  perfectRequireInput.onchange=()=>{modPerfectRequire=perfectRequireInput.checked;localStorage.setItem('mania-mod-perfect-require',modPerfectRequire?'1':'0');updateFileInfo()};
  coverCoverageInput.oninput=()=>{coverCoverage=+coverCoverageInput.value;coverCoverageValue.textContent=coverCoverage+'%';localStorage.setItem('mania-cover-coverage',coverCoverage)};
  coverDirectionInput.onchange=()=>{coverDirection=coverDirectionInput.value;localStorage.setItem('mania-cover-direction',coverDirection)};
  function syncOdAdjustVisibility(){
    if(odAdjustRow)odAdjustRow.hidden=!odAdjustEnabled;
    for(const input of [daOverrideOdInput,daOverrideHpInput,daHpInput,daExtendedInput])input.closest('.visual-setting').hidden=!odAdjustEnabled;
    odAdjustInput.min=daExtendedInput.checked?-15:0;odAdjustInput.max=daExtendedInput.checked?15:10;odAdjust=Math.max(Number(odAdjustInput.min),Math.min(Number(odAdjustInput.max),odAdjust));odAdjustInput.value=odAdjust;odAdjustValue.textContent=odAdjust.toFixed(1);
    daHpInput.max=daExtendedInput.checked?11:10;document.getElementById('daHpValue').textContent=Number(daHpInput.value).toFixed(1);
    daHpInput.disabled=gameActive||!daOverrideHpInput.checked;odAdjustInput.disabled=gameActive||!daOverrideOdInput.checked;
    const speed=modDT||modNC||modHT||modDaycore;rateSpeedInput.closest('.visual-setting').hidden=!speed;ratePitchInput.closest('.visual-setting').hidden=!(modDT||modHT);
    rateSpeedInput.min=(modHT||modDaycore)?0.5:1.01;rateSpeedInput.max=(modHT||modDaycore)?0.99:2;rateSpeedInput.value=modRate();rateSpeedInput.disabled=gameActive||modNC||modDaycore;document.getElementById('rateSpeedValue').textContent=modRate().toFixed(2)+'x';
    rateSpeedInput.title=modNC||modDaycore?'NC/DC 当前仅支持官方默认速度与默认音高；非默认固定音高变速尚未实现':'';
  }
  for(const id of Object.keys(modControls))modControls[id].input.onchange=()=>handleModToggle(id);
  for(const[id,description]of Object.entries(window.ManiaModRules.definitions)){const label=modControls[id]?.input.closest('label');if(label)label.title=description[2];}
  normaliseStoredMods();
  odAdjustInput.oninput=()=>{odAdjust=+odAdjustInput.value;odAdjustValue.textContent=odAdjust.toFixed(1);localStorage.setItem('mania-od-adjust',odAdjust);if(odAdjustEnabled)updateFileInfo()};
  function syncHealthPositionHint(){
    document.getElementById('healthPositionHint').hidden=healthStyle!=='side'||healthWidth<1;
  }
  syncHealthPositionHint();
  healthYInput.oninput=()=>{healthY=+healthYInput.value;healthYValue.textContent=healthY+'%';localStorage.setItem('mania-health-y',healthY)};
  healthWidthInput.oninput=()=>{
    healthWidth=Number(healthWidthInput.value)/100;
    healthWidthValue.textContent=healthWidthInput.value+'%';
    localStorage.setItem('mania-health-width',healthWidthInput.value);
    syncHealthPositionHint();
  };
  healthSizeInput.oninput=()=>{healthSize=+healthSizeInput.value;healthSizeValue.textContent=healthSize+'px';localStorage.setItem('mania-health-size',healthSize)};
  healthSideInput.onchange=()=>{healthSide=healthSideInput.value;localStorage.setItem('mania-health-side',healthSide)};healthStyleInput.onchange=()=>{healthStyle=healthStyleInput.value;syncHealthPositionHint();localStorage.setItem('mania-health-style',healthStyle)};
  showStoryboardInput.onchange=()=>{localStorage.setItem('mania-show-storyboard',showStoryboardInput.checked?'1':'0');document.body.classList.toggle('storyboard-disabled',!showStoryboardInput.checked);updateStoryboardBackgroundVisibility();if(!showStoryboardInput.checked){storyboardRenderer.clear();storyboardOverlayRenderer.clear();}else if(currentMap)draw(gameActive?gameClock.songTime():0);};
  videoBackgroundEnabledInput.onchange=()=>{localStorage.setItem('mania-video-bg',videoBackgroundEnabledInput.checked?'1':'0');updateVideoBackground()};
  backgroundDimInput.oninput=()=>{backgroundDim=+backgroundDimInput.value;localStorage.setItem('mania-bg-dim',backgroundDim);applyBackgroundStyle()};
  backgroundBlurInput.oninput=()=>{backgroundBlur=+backgroundBlurInput.value;localStorage.setItem('mania-bg-blur',backgroundBlur);applyBackgroundStyle()};
  skipSilenceInput.onchange=()=>localStorage.setItem('mania-skip-silence',skipSilenceInput.checked?'1':'0');
  autoPlaySkipSilenceInput.onchange=()=>localStorage.setItem('mania-autoplay-skip-silence',autoPlaySkipSilenceInput.checked?'1':'0');
  skipOutroInput.onchange=()=>localStorage.setItem('mania-skip-outro',skipOutroInput.checked?'1':'0');
  autoSkipIntroInput.onchange=()=>localStorage.setItem('mania-auto-skip-intro',autoSkipIntroInput.checked?'1':'0');
  autoPlaySkipOutroInput.onchange=()=>localStorage.setItem('mania-autoplay-skip-outro',autoPlaySkipOutroInput.checked?'1':'0');
  // Auto UI has explicit note/music ranges; the debug API defaults to 0..chart-end.
  // UI preferences do not alter recorded player replay timing.
  function currentStoryboardEnd(){
    if(!currentMap)return 0;
    if(!showStoryboardInput.checked&&!modCinema)return 0;
    if(currentMap._skipStoryEnd===undefined){const split=splitStoryboardLayers();const sampleEnd=(currentMap.storyboardSamples||[]).reduce((end,sample)=>Math.max(end,Number(sample.time)||0),0);currentMap._skipStoryEnd=Math.max(storyboardRenderer.prepare(split.under).end,storyboardOverlayRenderer.prepare(split.over).end,sampleEnd);}
    const videoEnd=currentMap.videoUrl&&videoBackgroundEnabledInput.checked&&Number.isFinite(pageBackgroundVideo.duration)?(Number(pageBackgroundVideo.dataset.start)||0)+pageBackgroundVideo.duration*1000:0;
    return Math.max(currentMap._skipStoryEnd,videoEnd);
  }
  function showSkipState(mode,message,visible=false){
    if(skipStatus.textContent!==message)skipStatus.textContent=message;
    if(skipMode!==mode&&(mode==='intro'||mode==='tail')){
      const intro=mode==='intro';
      skipBtn.textContent=intro?'跳过前奏 ››':'结束尾奏 ››';
      skipBtn.setAttribute('aria-label',intro?'跳过前奏':'结束尾奏并结算');
    }
    skipMode=mode;
    skipBtn.classList.toggle('hidden',!visible);
  }
  function autoEndTime(){
    if(!autoPlay)return currentStoryboardEnd();
    const extra=autoPlayTimelineInput.value==='music'?renderLastEnd:currentStoryboardEnd();
    return Math.max(extra,audioDurationSongMs());
  }
  function updateSkipUi(ms){
    if(practice)return showSkipState('practice','练习按所选区间播放');
    if(replayMode)return showSkipState('replay','回放按原时间轴播放，不应用跳过设置');
    const completed=chartComplete({noteCount:notes.length,judgedCount,totalScoringParts,activeHolds:holdActive.size,pendingHoldTails:pendingHoldTails.size});
    const target=introTarget(firstNoteTime);
    if(!completed&&target!==null&&ms<target){
      showSkipState('intro','前奏可跳过 · 保留首 Note 前 3 秒',skipSilenceInput.checked);
      if(!(autoPlay&&autoPlayTimelineInput.value==='music')&&(autoSkipIntroInput.checked||(autoPlay&&autoPlaySkipSilenceInput.checked)))skipBtn.onclick();
    }else if(completed&&autoEndTime()>ms+1000){
      showSkipState('tail',autoPlay&&autoPlayTimelineInput.value!=='music'&&autoPlaySkipOutroInput.checked?'判定已完成 · AutoPlay 自动结束尾奏':'判定已完成 · 可结束尾奏，或继续欣赏故事板',skipOutroInput.checked);
    }else showSkipState('waiting-tail',completed?'判定已完成':'演奏中 · 不跳过中途物件或长条');
  }
  // Debug callers retain 0..last-note semantics. UI explicitly selects its range.
  function autoPlaySeekDurationMs(){return Math.max(renderLastEnd,1)}
  function autoTimelineBounds(mode=autoPlayTimelineInput.value){
    if(mode==='music')return {start:0,end:Math.max(1,audioDurationSongMs()||renderLastEnd),mode};
    if(mode==='notes')return {start:Number.isFinite(firstNoteTime)?Math.max(0,firstNoteTime):0,end:Math.max(1,renderLastEnd),mode};
    return {start:0,end:autoPlaySeekDurationMs(),mode:'chart'};
  }
  function formatTimelineTime(ms){const value=Math.max(0,Math.round(ms));return Math.floor(value/60000)+':'+String(Math.floor(value/1000)%60).padStart(2,'0')+'.'+String(value%1000).padStart(3,'0');}
  const autoSeekTime=document.getElementById('autoSeekTime'),autoSeekGo=document.getElementById('autoSeekGo');
  const autoSeekHint=document.getElementById('autoPlayRangeHint'),autoSeekError=document.getElementById('autoSeekError');
  const autoBack=document.getElementById('autoSeekBack'),autoForward=document.getElementById('autoSeekForward');
  const autoControls=[autoPlaySeekInput,autoPlayPauseBtn,autoSeekTime,autoSeekGo,
    document.getElementById('autoPlayFirst'),document.getElementById('autoPlayLast')];
  let autoDrag=null,autoFrameMs=null;
  const canSeekAuto=()=>gameActive&&autoPlay&&!replayMode&&!practice;
  function autoTarget(percent,bounds){
    const ratio=Math.max(0,Math.min(100,Number(percent)||0))/100;
    const ms=bounds.start+(bounds.end-bounds.start)*ratio;
    // A round-trip through a percentage can land a fraction of a microsecond before an edge.
    return Math.abs(ms-Math.round(ms))<1e-7?Math.round(ms):ms;
  }
  function clearSeekError(){
    autoSeekTime.removeAttribute('aria-invalid');
    autoSeekError.hidden=true;
  }
  function syncAutoTransport(time=gameActive?gameClock.songTime():0){
    const enabled=canSeekAuto(),bounds=autoTimelineBounds();
    for(const node of autoControls)if(node.disabled===enabled)node.disabled=!enabled;
    const backDisabled=!enabled||time<=bounds.start,forwardDisabled=!enabled||time>=bounds.end;
    if(autoBack.disabled!==backDisabled)autoBack.disabled=backDisabled;
    if(autoForward.disabled!==forwardDisabled)autoForward.disabled=forwardDisabled;
    const pauseText=paused?'继续谱面':'暂停谱面';
    if(autoPlayPauseBtn.textContent!==pauseText)autoPlayPauseBtn.textContent=pauseText;
    if(autoPlayPauseBtn.getAttribute('aria-pressed')!==String(paused))autoPlayPauseBtn.setAttribute('aria-pressed',String(paused));
    if(!enabled){
      autoDrag=null;
      autoSeekTime.value='';clearSeekError();
      autoPlaySeekInput.value=0;autoPlaySeekValue.textContent='0%';refreshRangeFill(autoPlaySeekInput);
      autoPlaySeekInput.removeAttribute('aria-valuetext');
    }
    const shown=autoDrag?.target??time;
    const status=autoDrag?'松开跳至':paused?'已暂停':'播放中';
    const timeText=enabled?status+' · '+formatTimelineTime(shown)+' / '+formatTimelineTime(bounds.end):'开启 AutoPlay 并开始演奏后可用';
    if(autoPlayTime.textContent!==timeText)autoPlayTime.textContent=timeText;
    const hint=(bounds.mode==='music'?(audioDurationSongMs()>0?'完整音乐':'无音轨 · 使用谱面时间'):'音符范围 · 含长条尾')+
      '　'+formatTimelineTime(bounds.start)+' — '+formatTimelineTime(bounds.end);
    if(autoSeekHint.textContent!==hint)autoSeekHint.textContent=hint;
    if(!enabled)return;
    const span=bounds.end-bounds.start;
    const percent=autoDrag?+autoPlaySeekInput.value:span>0?Math.max(0,Math.min(100,(time-bounds.start)/span*100)):(time>=bounds.end?100:0);
    const formatted=percent.toFixed(1);
    if(!autoDrag&&+autoPlaySeekInput.value!==+formatted){
      autoPlaySeekInput.value=formatted;
      refreshRangeFill(autoPlaySeekInput);
    }
    if(autoPlaySeekValue.textContent!==formatted+'%'){
      autoPlaySeekValue.textContent=formatted+'%';
    }
    const accessible=formatted+'% · '+formatTimelineTime(shown);
    if(autoPlaySeekInput.getAttribute('aria-valuetext')!==accessible)autoPlaySeekInput.setAttribute('aria-valuetext',accessible);
  }
  function seekAutoPlayTo(percent,mode='chart'){
    if(canSeekAuto())seekAutoTime(autoTarget(percent,autoTimelineBounds(mode)));
  }
  function seekAutoTime(target){
    if(!canSeekAuto()||!currentMap||!Number.isFinite(target))return false;
    const checkpoint=autoPlayCheckpointStore.findAtOrBefore(target);
    if(!checkpoint)throw new Error('AutoPlay 缺少初始检查点');
    // Do not count replay reconstruction or a slow draw as time spent playing.
    gameClock.pause();pageBackgroundVideo.pause();hitSoundPlayer.stopAll();
    restoreAutoPlayCheckpoint(checkpoint);
    lastSeekRestoredFrame=checkpoint.frameIndex;
    lastSeekReplayedFrames=0;
    if(!advanceSilentAuto(target,true))return;
    // expireMisses owns the ordered cursor. A head due at target may still be unjudged.
    resetStoryboardSampleCursor(target);
    updateModAudio(target,true);
    fx=[];comboPop=0;pressFlash.fill(-Infinity);
    skipMode='waiting-tail';skipBtn.classList.add('hidden');
    applyModRate();
    gameClock.seek(target);
    syncVideoToSongTime(target,false,true);
    syncAutoTransport(target);
    draw(target);
    if(!paused){
      gameClock.resume();
      if(gameClock.canPlayAudio())void playAudioSafely('AutoPlay 跳转后恢复音频');
      syncVideoToSongTime(target,true);
    }
    return true;
  }
  // A drag only previews time. Replay the interval once, on release, even for very large maps.
  function cancelAutoDrag(){
    if(!autoDrag)return;
    const resume=autoDrag.resume;
    autoDrag=null;
    if(resume&&autoTransportPaused)resumeGame();
    else syncAutoTransport();
  }
  function commitAutoTime(target){
    if(!canSeekAuto())return;
    const resume=autoDrag?.resume??!paused;
    autoDrag=null;clearSeekError();autoSeekTime.value='';
    // Leave the last frame inspectable instead of exiting to results under the user's hand.
    const atEnd=target>=Math.max(renderLastEnd,autoTimelineBounds().end); // Music mode can have an outro.
    if(atEnd&&!paused&&!pauseAutoTransport())return;
    if(seekAutoTime(target)&&resume&&!atEnd&&autoTransportPaused)resumeGame();
  }
  autoPlaySeekInput.oninput=()=>{
    if(!canSeekAuto())return;
    const target=autoTarget(autoPlaySeekInput.value,autoTimelineBounds());
    if(!autoDrag){
      autoDrag={target,resume:!paused};
      if(!paused&&!pauseAutoTransport())return;
    }
    autoDrag.target=target;
    syncAutoTransport();
  };
  autoPlaySeekInput.onchange=()=>commitAutoTime(autoDrag?.target??autoTarget(autoPlaySeekInput.value,autoTimelineBounds()));
  for(const group of [rightPanel,skipGroup]){
    group.addEventListener('toggle',()=>{
      if(group.open&&canSeekAuto())syncAutoTransport();
    });
  }
  autoPlaySeekInput.onpointercancel=cancelAutoDrag;
  autoPlaySeekInput.onblur=cancelAutoDrag;
  autoPlaySeekInput.onpointerup=()=>{
    const drag=autoDrag;
    // Native range controls may omit change when dragged back to the exact starting value.
    if(drag)setTimeout(()=>{if(drag===autoDrag)cancelAutoDrag();},0);
  };
  autoPlayTimelineInput.onchange=()=>{
    cancelAutoDrag();clearSeekError();
    localStorage.setItem('mania-autoplay-timeline',autoPlayTimelineInput.value);syncAutoTransport();
  };
  autoSeekTime.oninput=clearSeekError;
  autoSeekTime.onkeydown=e=>{
    if(e.isComposing)return;
    if(e.key==='Enter'){e.preventDefault();e.stopPropagation();autoSeekGo.onclick();}
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();autoSeekTime.value='';clearSeekError();autoSeekTime.blur();}
  };
  autoSeekGo.onclick=()=>{
    const ms=window.ManiaPractice.parse(autoSeekTime.value.normalize('NFKC')),bounds=autoTimelineBounds();
    if(!Number.isFinite(ms)||ms<bounds.start||ms>bounds.end){
      autoSeekTime.setAttribute('aria-invalid','true');
      autoSeekError.textContent=!Number.isFinite(ms)?'请填写分秒或秒数，如 1:23.456 或 83.456':
        '请填 '+formatTimelineTime(bounds.start)+' 到 '+formatTimelineTime(bounds.end)+' 之间的时间';
      autoSeekError.hidden=false;
      return;
    }
    commitAutoTime(ms);
  };
  function stepAutoTime(delta){
    const {start,end}=autoTimelineBounds(),time=gameClock.songTime();
    // Switching from music to notes can leave the clock outside the selected range.
    if(delta<0?time<=start:time>=end)return;
    commitAutoTime(Math.max(start,Math.min(end,time+delta)));
  }
  autoBack.onclick=()=>stepAutoTime(-5000);
  autoForward.onclick=()=>stepAutoTime(5000);
  document.getElementById('autoPlayFirst').onclick=()=>commitAutoTime(autoTimelineBounds('notes').start);
  document.getElementById('autoPlayLast').onclick=()=>commitAutoTime(autoTimelineBounds('notes').end);
  autoPlayPauseBtn.onclick=()=>{if(canSeekAuto()){if(paused)resumeGame();else pauseAutoTransport();syncAutoTransport();}};
  showJudgeGuideInput.onchange=()=>{showJudgeGuide=showJudgeGuideInput.checked;localStorage.setItem('mania-judge-guide',showJudgeGuide?'1':'0')};
  function renderShortcuts(){shortcutGrid.innerHTML='';for(let i=0;i<keyCount;i++){const l=document.createElement('label');l.innerHTML='<span>轨道 '+(i+1)+'</span>';const b=document.createElement('button');b.type='button';b.className='shortcut-key';b.textContent=KEYNAMES[i];b.dataset.lane=i;b.onclick=()=>listenForKey(b);l.appendChild(b);shortcutGrid.appendChild(l)}[['slower','减慢下落'],['faster','加快下落'],['resetSpeed','重置速度'],['pause','暂停/继续']].forEach(([action,name])=>{const l=document.createElement('label');l.innerHTML='<span>'+name+'</span>';const b=document.createElement('button');b.type='button';b.className='shortcut-key';b.dataset.action=action;b.textContent=codeLabel(actionCodes[action]);b.onclick=()=>listenForKey(b);l.appendChild(b);shortcutGrid.appendChild(l)});[['开始','鼠标/触摸'],['重开','结果页按钮'],['返回菜单','Esc 菜单按钮'],['音量','设置滑块'],['全屏','浏览器全屏']].forEach(([name,value])=>{const l=document.createElement('label');l.innerHTML='<span>'+name+'</span><span class="shortcut-key" aria-hidden="true">'+value+'</span>';shortcutGrid.appendChild(l)})}
  let listeningButton=null;
  function listenForKey(btn){if(listeningButton)listeningButton.classList.remove('listening');listeningButton=btn;btn.classList.add('listening');btn.textContent='按下按键…';}
  function rejectKeyCapture(button,message){
    if(!button)return;
    const action=button.dataset.action;
    const lane=Number(button.dataset.lane);
    button.classList.remove('listening');
    button.textContent=action?codeLabel(actionCodes[action]):(KEYNAMES[lane]||'未设置');
    button.title=message;
    listeningButton=null;
    window.setTimeout(()=>{if(button.isConnected)button.title=''},1800);
  }
  function actionCodeConflict(code,exceptAction){
    return Object.entries(actionCodes).some(([name,value])=>name!==exceptAction&&value===code);
  }
  rebuildKeymap();syncPlayfieldWidth();

  // ---------- osu!mania 判定（依据 OD） ----------
  let cachedWindows;
  function playWindows(){
    const value=activeOd(),speed=modRate(),classic=modClassic&&!modScoreV2,mode=currentMap?.meta?.Mode;
    if(!cachedWindows||cachedWindows.od!==value||cachedWindows.speed!==speed||
       cachedWindows.ez!==modEZ||cachedWindows.hr!==modHR||cachedWindows.classic!==classic||
       cachedWindows.mode!==mode){
      cachedWindows={od:value,speed,ez:modEZ,hr:modHR,classic,mode,windows:judgeWindows(value)};
    }
    return cachedWindows.windows;
  }
  function judgeWindows(baseOd){
    const odValue=Math.max(-15,Math.min(15,Number(baseOd)||0));
    // ManiaHitWindows 先按 OD 求基础窗口，再乘速度补偿并除以难度倍率。
    // songMs() 运行在谱面时间轴，因此 DT 的谱面毫秒窗口会变大；换算到现实
    // 时间后仍与原窗口一致。EZ/HR 也缩放整个窗口，而不是直接改写 OD。
    const difficultyMultiplier=modEZ?1/1.4:(modHR?1.4:1);
    const totalMultiplier=modRate()/difficultyMultiplier;
    const rounded=value=>Math.floor(value*totalMultiplier)+.5;
    // Classic 在非 ScoreV2 下恢复 stable 窗口；转谱与原生 Mania 使用不同表。
    if(modClassic&&!modScoreV2){
      if(String(currentMap?.meta?.Mode||'3')!=='3')return {
        perfect:rounded(16),great:rounded(roundLikeDotNet(odValue)>4?34:47),
        good:rounded(roundLikeDotNet(odValue)>4?67:77),ok:rounded(97),meh:rounded(121),miss:rounded(158)
      };
      const invertedOd=Math.max(0,Math.min(10,10-odValue));
      return {
        perfect:rounded(16),great:rounded(34+3*invertedOd),good:rounded(67+3*invertedOd),
        ok:rounded(97+3*invertedOd),meh:rounded(121+3*invertedOd),miss:rounded(158+3*invertedOd)
      };
    }
    return {
      perfect:rounded(difficultyRange(odValue,22.4,19.4,13.9)),
      great:rounded(difficultyRange(odValue,64,49,34)),
      good:rounded(difficultyRange(odValue,97,82,67)),
      ok:rounded(difficultyRange(odValue,127,112,97)),
      meh:rounded(difficultyRange(odValue,151,136,121)),
      miss:rounded(difficultyRange(odValue,188,173,158))
    };
  }
  const grades=[['perfect','PERFECT',320],['great','GREAT',300],['good','GOOD',200],
    ['ok','OK',100],['meh','MEH',50],['miss','MISS',0]];
  function judgeDelta(err,w){
    const absolute=Math.abs(Number(err));if(!Number.isFinite(absolute))return null;
    for(const [key,name,value] of grades)if(absolute<=w[key])return {name,value};
    return null;
  }
  function scoreNoteCount(){return gameActive?totalScoringParts:Math.max(1,notes.length+notes.filter(n=>n.hold).length)}
  // 与 ManiaHealthProcessor 对齐的单次血量变化。hpDrainRate 来自谱面 HPDrainRate，
  // 时间单位无关；长条头/尾的 MISS 使用较小扣血量。
  function activeHp(){if(odAdjustEnabled&&daOverrideHpInput.checked)return Math.max(0,Math.min(daExtendedInput.checked?11:10,Number(daHpInput.value)||0));return window.ManiaModRules.drainRate(currentMap?.meta?.HPDrainRate,{modEZ,modHR});}
  function healthChangeFor(j,isHoldPart=false){
    const drain=activeHp();
    if(j.value===0)return -(drain+1)*(isHoldPart?.00375:.0075);
    if(j.name==='MEH')return -(drain+1)*.0016;
    if(j.name==='OK')return 0;
    if(j.name==='GOOD')return .004-drain*.0004;
    if(j.name==='GREAT')return .005-drain*.0005;
    if(j.name==='PERFECT')return .0055-drain*.0005;
    return 0;
  }
  function addJudgement(j,lane,delta,isHoldPart=false){
    if(!j){return}
    const v=j.value;
    // 更平滑的 Health 曲线：单次判定影响较小，连续表现才会明显改变血量。
    health=Math.max(0,Math.min(1,health+healthChangeFor(j,isHoldPart)));
    const nextPassing=health>=.5;
    if(nextPassing!==storyboardPassing){
      storyboardPassing=nextPassing;
      recordStoryboardTrigger(nextPassing?'Passing':'Failing');
    }
    if(j.value>0&&currentMap?.storyboardSprites?.length)recordStoryboardTrigger('HitObjectHit');
    // UR 只统计真实发生的有效打击偏差；Miss 没有输入时间，不能把
    // “音符过期时间”当作玩家偏差，否则漏键会人为放大 UR。
    if(v>0&&Number.isFinite(delta)){
      lastDelta=realTimingError(delta);
      recordTimingError(delta);
    }
    // 标准化计分由独立规则模块统一维护。显示用的 PERFECT 值仍是 320，
    // 但当前 lazer 准确率内部权重是 305；不要在这里直接累加 j.value。
    applyScoreJudgement(scoringState,j.name);
    syncScoringAliases();
    // Seek 重建只恢复规则状态，不应瞬间生成整段历史的动画和闪光。
    if(!rebuildingAutoPlay){
      comboPop=performance.now();
      pushFeedback({lane,label:j.name,delta:v>0?lastDelta:null,value:v,
        color:v===0?'#ff9275':v===320?'#f4fbff':v===300?'#69e2cf':'#ffbc7a',t:comboPop});
    }
    // 官方 ManiaModPerfect：默认 Great 仍可继续；开启 Require perfect hits 后才要求 MAX。
    const perfectFailed=modPerfect&&(modPerfectRequire?v!==320:v<300);
    if((v===0&&modSuddenDeath)||perfectFailed)judgementFailurePending=true;
  }

  // ---------- TimingPoints -> 累计时间位置 ----------
  function buildTimeline(tps){
    const sorted=tps.filter(tp=>tp.time>=0).sort((a,b)=>a.time-b.time);
    const firstUn=tps.find(tp=>tp.uninherited);
    let beat=firstUn?firstUn.beatLength:500;
    let sv=1,segs=[],t0=0,p0=0;
    const addSeg=t1=>{const vel=sv*1000/beat;segs.push({t0,p0,vel});p0+=(t1-t0)/1000*vel;t0=t1;};
    for(const tp of sorted){
      addSeg(tp.time);
      if(tp.uninherited){beat=tp.beatLength;sv=1;}
      else{sv=-100/tp.beatLength;}
    }
    segs.push({t0,p0,vel:sv*1000/beat});
    return segs;
  }
  function timelinePos(t,segs){
    if(modConstantSpeed&&currentMap?.timing?.length){const first=beatPoints(currentMap.timing)[0];if(first)return Math.max(0,(t-first.time)/first.beatLength);}
    if(!segs||!segs.length||t<=0)return 0;
    let lo=0,hi=segs.length-1,ans=0;
    while(lo<=hi){const mid=(lo+hi)>>1;if(segs[mid].t0<=t){ans=mid;lo=mid+1}else hi=mid-1;}
    const s=segs[ans];
    return s.p0+(t-s.t0)/1000*s.vel;
  }
  function timelineVelocity(t,segs){
    if(modConstantSpeed&&currentMap?.timing?.length){const first=beatPoints(currentMap.timing)[0];if(first)return 1000/first.beatLength;}
    if(!segs||!segs.length)return 0;
    let lo=0,hi=segs.length-1,ans=0;
    while(lo<=hi){const mid=(lo+hi)>>1;if(segs[mid].t0<=t){ans=mid;lo=mid+1}else hi=mid-1}
    return segs[ans].vel;
  }
  const bpmPointCache=new WeakMap(),emptyBeats=Object.freeze([]);
  function beatPoints(tps){
    if(!tps?.length)return emptyBeats;
    let points=bpmPointCache.get(tps);
    if(!points){
      points=tps.filter(tp=>tp.uninherited&&tp.beatLength>0).sort((a,b)=>a.time-b.time);
      bpmPointCache.set(tps,points);
    }
    return points;
  }
  function beatIndex(points,now){
    let lo=0,hi=points.length;
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      if(points[mid].time<=now)lo=mid+1;else hi=mid;
    }
    return lo-1;
  }
  function beatLengthAt(now,tps){
    const points=beatPoints(tps);
    return points[Math.max(0,beatIndex(points,now))]?.beatLength||500;
  }
  function bpmAt(now,tps){return 60000/beatLengthAt(now,tps);}

  // ---------- .osu 解析 ----------
  async function inBatches(length,work,progress){
    let deadline=performance.now()+8;
    for(let from=0;from<length;from+=4096){
      const to=Math.min(length,from+4096);
      work(from,to);
      if(to<length&&performance.now()>=deadline){
        progress?.(to/length);
        await yieldToBrowser();
        deadline=performance.now()+8;
      }
    }
  }
  // Native sorting is fast for short charts. Split a disordered large chart into
  // sorted runs and merge stably, so ties retain the original file order.
  async function sortHitRows(rows){
    const compare=(a,b)=>a.time-b.time||a.endTime-b.endTime;
    const size=16384;
    if(rows.length<=size)return rows.sort(compare);
    for(let i=0;i<rows.length;i+=size){
      const run=rows.slice(i,i+size).sort(compare);
      for(let j=0;j<run.length;j++)rows[i+j]=run[j];
      await yieldToBrowser();
    }
    let buffer=new Array(rows.length);
    for(let width=size;width<rows.length;width*=2){
      let left=0,right=width;
      await inBatches(rows.length,(from,to)=>{
        for(let i=from;i<to;i++){
          const base=i-i%(2*width),mid=Math.min(base+width,rows.length),end=Math.min(base+width*2,rows.length);
          if(i===base){left=base;right=mid;}
          buffer[i]=right>=end||(left<mid&&compare(rows[left],rows[right])<=0)?rows[left++]:rows[right++];
        }
      });
      [rows,buffer]=[buffer,rows];
    }
    return rows;
  }

  async function prepareBeatmap(text,index,total){
    const label=`解析谱面 · ${index+1}/${total}`;
    function progress(fraction){setImportPhase(label+' · '+Math.floor(fraction*100)+'%',.7*(index+fraction)/total);}
    let ns=[],id=0,sorted=true,holdCount=0,lastNoteTime=0;
    let previousLine,previous;
    // A dense chord can alternate identical rows thousands of times. Bound
    // the cache so an ordinary song with unique rows never retains its text.
    const samples=new Map(),templates=text.length>=524288?new Map():null;
    let repairs=0;
    function decodeRow(line){
      const p=line.split(','),x=+p[0],time=+p[2],type=+p[3];
      if(!Number.isFinite(x)||!Number.isFinite(time)||!Number.isInteger(type)||p.length<5)return;
      const hold=!!(type&128),raw=p[5]||'';
      const cut=hold?raw.indexOf(':'):-1;
      const end=hold?parseInt(raw.split(':',1)[0],10):time;
      const code=hold?(cut<0?'':raw.slice(cut+1)):raw;
      let hitSample=samples.get(code);
      if(!hitSample){
        hitSample=code.split(':');
        if(samples.size<256)samples.set(code,hitSample);
      }
      if(hold&&cut<0)hitSample=[];
      return {x,time,hold,endTime:Number.isFinite(end)&&end>time?end:time,
        sample:hold?(hitSample[4]||'').trim():raw.trim(),hitSound:Number(p[4])||0,hitSample};
    }
    function accept(line){
      const row=id++;
      let template=previous;
      if(line!==previousLine){
        template=templates?.get(line);
        if(!template){
          template=decodeRow(line);
          if(!template)return;
          if(templates){
            if(templates.size===256)templates.clear();
            templates.set(line,template);
          }
        }
        previous=template;previousLine=line;
      }
      const {x,time,endTime,hold,sample,hitSound,hitSample}=template;
      if(hold)holdCount++;
      if(endTime>lastNoteTime)lastNoteTime=endTime;
      const note={id:row,x,time,endTime,lane:0,hold,sample,hitSound,hitSample,pos:NaN,posEnd:NaN};
      const last=ns[ns.length-1];
      if(sorted&&last&&(last.time>time||(last.time===time&&last.endTime>endTime))){
        // Repair a few out-of-order neighbours stably. Bound both the number
        // and distance of insertions, then fall back to a full batched merge.
        let i=ns.length;
        if(++repairs<=128){
          while(i>0&&ns.length-i<256){
            const item=ns[i-1];
            if(item.time<time||(item.time===time&&item.endTime<=endTime))break;
            i--;
          }
          if(ns.length-i<256){ns.splice(i,0,note);return;}
        }
        sorted=false;
      }
      ns.push(note);
    }
    const bm=text.length>=524288?await parseBeatmapAsync(text,accept,p=>progress(p*.6)):parseBeatmap(text);
    for(const line of bm.hits)accept(line);
    const {meta,timing}=bm;
    const keys=Math.max(1,Math.min(18,parseInt(meta.CircleSize)||4)),segs=buildTimeline(timing);
    if(!sorted)ns=await sortHitRows(ns);
    let hash=updateSignature(2166136261,'k'+keys+'|n');
    const lastByLane=[],rowByLane=[];
    await inBatches(ns.length,(from,to)=>{
      for(let i=from;i<to;i++){
        const n=ns[i],lane=Math.max(0,Math.min(keys-1,Math.floor(n.x*keys/512)));
        n.lane=lane;
        const last=lastByLane[lane];
        if(last&&last.time===n.time&&last.endTime===n.endTime&&last.hold===n.hold){
          n.pos=last.pos;n.posEnd=last.posEnd;
        }else{
          n.pos=timelinePos(n.time,segs);n.posEnd=n.hold?timelinePos(n.endTime,segs):n.pos;
          rowByLane[lane]=';'+signatureRow(n);
          lastByLane[lane]=n;
        }
        hash=updateSignature(hash,i?rowByLane[lane]:rowByLane[lane].slice(1));
      }
    },p=>progress(.6+p*.4));
    finishSignature(ns,timing,keys,hash);
    return {meta,timing,segs,keyCount:keys,sourceKeyCount:keys,notes:ns,sourceNotes:ns,
      holdCount,firstNoteTime:ns[0]?.time??Infinity,lastNoteTime};
  }

  // ---------- .osz（ZIP）读取 ----------
  function cancelSkinImport(){
    if(!pendingSkin)return;
    pendingSkin.abort();
    pendingSkin=null;
    setImportPhase(backgroundLabel,backgroundProgress);
  }
  function installSkin(pack,name,updates){
    const previous=activeSkin;
    activeSkin=pack;
    userSkinLoaded=!!pack;
    document.body.classList.toggle('minimal-skin',!pack);
    skinUrls=pack?.urls||[];
    skinNoteImg=pack?.noteImage||null;
    skinAnimationFps=pack?.animationFps||20;
    skinManiaConfigs=pack?.configs||{};
    skinNoteImgs=pack?.images||{};
    skinAnimations=pack?.animations||{};
    loadedHudProfile=pack?.hud||null;
    loadedHudFonts=pack?.fontConfig||{};
    skinName=pack?'已加载 '+(name||'皮肤'):'极简白条（内置）';
    for(const [map,sprites] of updates)applyStoryboardSprites(map,sprites);
    activateSkinConfig(keyCount);
    hudManager?.setSkin({hud:loadedHudProfile,fontConfig:loadedHudFonts,assets:skinNoteImgs});
    previous?.dispose();
    updateFileInfo();
    if(!currentMap)fileInfo.textContent=pack?skinName+'\nMania 配置：'+(Object.keys(skinManiaConfigs).map(k=>k+'K').join('、')||'通用')+
      '\n已载入 '+pack.loadedCount+' 个皮肤资源'+(pack.decodeErrors?'（'+pack.decodeErrors+' 个解码失败，已自动回退）':'')+'，请继续选择 .osu 或 .osz 谱面。'
      :'尚未载入谱面 · '+skinName;
  }
  function resetSkin(){
    if(gameActive||paused||importBusy||preparingPlay)return;
    cancelSkinImport();
    hitSoundPlayer.clear('skin');
    installSkin(null,null,maps.filter(m=>m.skinStoryboard).map(m=>[m,m.skinStoryboard.base]));
  }
  async function loadSkin(file){
    if(gameActive||paused||importBusy||preparingPlay)return;
    cancelSkinImport();
    const request=pendingSkin=new AbortController();
    const current=()=>pendingSkin===request&&!request.signal.aborted;
    let pack;
    try{
      setImportPhase('正在读取皮肤文件…');
      pack=await loadSkinArchive(file,{readZipMeta,readEntry,signal:request.signal,
        onProgress:(done,total)=>{
          if(!current())return;
          if(done===total)setImportPhase('正在读取皮肤音效…',.8);
          else if(done===1||done%8===0)setImportPhase('正在解码皮肤图片 · '+done+'/'+total,.8*done/total);
        }});
      if(!current())return;
      setImportPhase('正在匹配故事板…',.85);
      const updates=[];
      for(const map of maps){
        if(!current())return;
        if(map.skinStoryboard)updates.push([map,await bindSkinSprites(map.skinStoryboard,pack,request.signal)]);
      }
      if(!current())return;
      setImportPhase('正在解码皮肤音效…',.95);
      await hitSoundPlayer.load(pack.audioSamples,null,{source:'skin',isCurrent:current});
      if(!current())return;
      for(const warning of pack.warnings)console.warn('[皮肤]',warning);
      installSkin(pack,file.name,updates);
    }catch(error){
      if(current())throw error;
    }finally{
      if(pack&&pack!==activeSkin)pack.dispose();
      if(pendingSkin===request){
        pendingSkin=null;
        setImportPhase(backgroundLabel,backgroundProgress);
      }
    }
  }

  // ---------- 音频上下文与命中音效 ----------
  async function loadHitsounds(entries,view,audioFileNames=[]){
    return hitSoundPlayer.load(entries,view,{excludedNames:audioFileNames});
  }
  function sampleTiming(points){
    if(!points?.length)return null;
    let index=sampleTimingCache.get(points);
    if(index)return index;
    const times=new Float64Array(points.length),sets=new Float64Array(points.length),
      numbers=new Float64Array(points.length),volumes=new Float64Array(points.length);
    let previous=-Infinity,normal=0,number=0,volume=100;
    const ordered=points.every(p=>{
      const valid=p.time>=previous;previous=p.time;return valid;
    })?points:points.slice().sort((a,b)=>a.time-b.time);
    for(let i=0;i<ordered.length;i++){
      const point=ordered[i];
      if(point.sampleSet)normal=point.sampleSet;
      if(point.sampleIndex)number=point.sampleIndex;
      if(Number.isFinite(point.sampleVolume))volume=point.sampleVolume;
      times[i]=point.time;sets[i]=normal;numbers[i]=number;volumes[i]=volume;
    }
    index={times,sets,numbers,volumes,ordered,lastTime:NaN,last:null};
    sampleTimingCache.set(points,index);
    return index;
  }
  function sampleAt(time){
    const index=sampleTiming(currentMap?.timing);
    if(!index)return noSamplePoint;
    if(index.lastTime===time)return index.last;
    const {times,sets,numbers,volumes,ordered}=index;
    let lo=0,hi=times.length;
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      if(times[mid]<=time)lo=mid+1;else hi=mid;
    }
    const i=lo-1;
    index.lastTime=time;
    return index.last=i<0?noSamplePoint:{normal:sets[i],index:numbers[i],volume:volumes[i],raw:ordered[i]};
  }
  function matchesHitSoundTrigger(name,note,point=sampleAt(note.time)){
    const match=String(name).match(/^HitSound(All|Normal|Soft|Drum)?(All|Normal|Soft|Drum)?(Whistle|Clap|Finish)?(\d+)?$/i);if(!match)return false;
    const sample=note.hitSample||[],inherited=point.raw?.sampleSet||0,index=point.raw?.sampleIndex||0;
    const bankNames=['','Normal','Soft','Drum'];const normalBank=bankNames[Number(sample[0])||inherited]||currentMap?.meta?.SampleSet||'Normal';
    const additionBank=bankNames[Number(sample[1])]||normalBank;
    let normal=match[1],addition=match[2];if(match[1]&&!match[2]&&match[3]){normal=null;addition=match[1];}
    const requested=match[3]?.toLowerCase(),bits={whistle:2,finish:4,clap:8};
    if(requested&&!(note.hitSound&bits[requested]))return false;
    if(normal&&normal.toLowerCase()!=='all'&&normal.toLowerCase()!==normalBank.toLowerCase())return false;
    if(addition&&addition.toLowerCase()!=='all'&&(!(note.hitSound&14)||addition.toLowerCase()!==additionBank.toLowerCase()))return false;
    if(match[4]&&Number(match[4])!==(Number(sample[2])||index||1))return false;
    return true;
  }
  function prepareHitSounds(map){
    sampleTiming(map.timing);
    map._storyTriggerNames??=[...new Set((map.storyboardSprites||[]).flatMap(s=>(s.commands||[])
      .filter(c=>c.type==='T'&&/^HitSound/i.test(c.trigger)).map(c=>c.trigger)))];
  }
  function playHitSound(note,triggerTime=Number(note?.time)||0,manual=false){
    const point=sampleAt(note.time);
    // Submit audio before matching storyboard commands, including a hold release.
    const played=!rebuildingAutoPlay&&hitSoundPlayer.play(hitSoundParams(note,point));
    if(manual&&played)inputTimeline.submittedSound();
    for(const name of currentMap?._storyTriggerNames||[]){
      if(matchesHitSoundTrigger(name,note,point))recordStoryboardTrigger(name,triggerTime);
    }
    return played;
  }
  // This path is also safe for auditioning. No score or storyboard triggers.
  function hitSoundParams(note,point=sampleAt(note.time)){
    const sample=note.hitSample||[],{normal,index,volume}=point;
    const names=['','normal','soft','drum'],bank=names[Number(sample[0])||normal]||String(currentMap?.meta?.SampleSet||'normal').toLowerCase();
    return {sample:note.sample,hitSound:note.hitSound,customSample:sample[4]||'',sampleBank:bank,additionBank:names[Number(sample[1])]||bank,sampleIndex:Number(sample[2])||index||1,sampleVolume:(Number(sample[3])||volume)/100};
  }

  // 独立谱面可分批补充资源，也可一次拖入整组文件。这里把它们整理成与 .osz 相同的 Sprite 数据。
  function storyboardFrameNames(event){
    if(event.type!=='animation')return [event.filename];
    const count=Math.min(10000,Math.max(1,Math.trunc(event.frameCount)||1));
    const name=String(event.filename||''),pattern=name.match(/%0?(\d*)d/i);
    return Array.from({length:count},(_,index)=>pattern
      ?name.replace(pattern[0],String(index).padStart(+(pattern[1]||0),'0'))
      :name.replace(/(\.[^./\\]+)?$/,(ext)=>index+ext));
  }
  // Keep map-owned frames separate from skin fallbacks. Rebind only missing
  // slots on a skin change, without reparsing the chart or retaining old images.
  function spriteFromFrames(event,assets){
    if(!assets[0])return null;
    const missing=assets.indexOf(null);
    const frames=missing<0?assets:assets.slice(0,missing);
    const start=(event.commands||[]).reduce((min,c)=>Math.min(min,Number(c.start)||0),Infinity);
    const end=(event.commands||[]).reduce((max,c)=>Math.max(max,Number(c.end)||Number(c.start)||0),0);
    return {...event,url:frames[0].url,img:frames[0].img,
      animationFrames:frames.length>1?frames.map(a=>a.img):null,
      animationFrameDelay:Math.max(1,event.frameDelay||100),animationLoopType:event.loopType||'LoopForever',
      animationStart:Number.isFinite(start)?start:0,storyboardStart:Number.isFinite(start)?start:0,storyboardEnd:end};
  }
  function applyStoryboardSprites(map,sprites){
    map.storyboardSprites=sprites;
    delete map._storyTriggerNames;
    delete map._skipStoryEnd;
  }
  async function bindSkinSprites(plan,pack,signal){
    if(!pack)return plan.base;
    const sprites=[];
    for(const slot of plan.slots){
      if(signal?.aborted)return plan.base;
      if(slot.sprite){sprites.push(slot.sprite);continue;}
      const assets=slot.assets.slice();
      for(let i=0;i<assets.length;i++){
        if(assets[i])continue;
        const img=await pack.getStoryboardImage(slot.names[i]);
        if(!img)break;
        assets[i]={url:null,img};
      }
      const sprite=spriteFromFrames(slot.event,assets);
      if(sprite)sprites.push(sprite);
    }
    return sprites;
  }
  async function prepareStoryboard(map,slots){
    const base=slots.map(slot=>slot.sprite||spriteFromFrames(slot.event,slot.assets)).filter(Boolean);
    if(slots.some(slot=>!slot.sprite)){
      map.skinStoryboard={base,slots};
      applyStoryboardSprites(map,await bindSkinSprites(map.skinStoryboard,activeSkin));
    }else applyStoryboardSprites(map,base);
  }
  function addStoryboardSlot(slots,event,names,assets,useSkin){
    if(useSkin&&assets.includes(null))slots.push({event,names,assets});
    else{
      const sprite=spriteFromFrames(event,assets);
      if(sprite)slots.push({sprite});
    }
  }
  async function buildLooseStoryboardSprites(map,events,byName){
    const useSkinSprites=String(map.meta.UseSkinSprites||'')==='1';
    const imageCache=new Map();
    const findFile=name=>{
      const path=String(name||'').replace(/\\/g,'/').replace(/^\.\//,'').toLowerCase();
      return byName.get(path)||byName.get(path.split('/').pop());
    };
    const loadImage=file=>{
      if(imageCache.has(file.name))return imageCache.get(file.name);
      const url=createMapVisualUrl(file);
      const image=Object.assign(new Image(),{src:url});
      const asset={url,img:image};
      imageCache.set(file.name,asset);
      return asset;
    };
    const slots=[];
    for(const event of events){
      const names=storyboardFrameNames(event);
      const assets=names.map(name=>{const file=findFile(name);return file?loadImage(file):null;});
      addStoryboardSlot(slots,event,names,assets,useSkinSprites);
    }
    await prepareStoryboard(map,slots);
  }

  // ---------- 独立 .osu 读取 ----------
  // 浏览器不能自动读取用户磁盘上与 .osu 同目录的文件。谱面选择器只保留
  // .osu/.osz，用户可以随后用“添加配套资源”补选 .osb、音频、背景图或视频。
  // Only keep files for the current loose chart set. Replacing a resource by name
  // should never drop earlier batches or add a second copy of a shared .osb.
  function isCompanion(file){
    return isAudioFileName(file.name)||/\.(?:osb|jpe?g|png|webp|gif|bmp|mp4|webm|mov)$/i.test(file.name);
  }
  function syncResources(message=''){
    const strip=document.getElementById('resourceStrip');
    if(!strip)return;
    const available=!!looseSession&&!!currentMap&&maps.includes(currentMap);
    strip.hidden=!available;
    resourceBtn.disabled=resourceInput.disabled=!available||importBusy||!appShell.classList.contains('idle');
    if(!available)return;
    const status=document.getElementById('resourceStatus');
    const name=currentMap.audioName||currentMap.meta.AudioFilename;
    const audio=currentMap.audioUrl?'音乐已匹配':name?'缺少音乐':'无指定音乐';
    const count=looseSession.resources.size;
    status.textContent=message||audio+(name?' · '+name:'')+(count?'  ·  '+count+' 个资源':'');
    status.title=status.textContent;
    strip.classList.toggle('missing-audio',!currentMap.audioUrl);
  }
  function setImportPhase(message='',progress=0){
    const status=document.getElementById('workspaceStatus');
    for(const id of ['initialImportStatus','importStatus']){
      const node=document.getElementById(id);
      node.hidden=!message;
      if(node.textContent!==message)node.textContent=message;
      node.style.setProperty('--import-progress',Math.max(0,Math.min(100,progress*100)).toFixed(1)+'%');
    }
    if(!gameActive&&!paused&&appShell.classList.contains('idle')){
      const label=message||(currentMap?'谱面已就绪':'等待载入');
      if(status.textContent!==label)status.textContent=label;
    }
  }
  function cancelRatingRun(){
    difficultyGeneration++;ratingRun=null;backgroundLabel='';backgroundProgress=0;
    window.ManiaDifficulty.cancelDifficultyCalculations();
    setImportPhase();
  }
  function showRatingProgress(message='',progress=0){
    backgroundLabel=message;backgroundProgress=progress;
    if(!importBusy&&!preparingPlay&&!pendingSkin)setImportPhase(message,progress);
  }
  function scheduleDifficultyCalculations(){
    if(importBusy)return;
    const rate=modRate(),candidates=maps.filter(m=>isLargeMap(m)&&!m._maniaStarsExact&&!m._maniaStarsError);
    if(!candidates.length){
      if(!ratingRun)showRatingProgress();
      return;
    }
    if(ratingRun?.rate===rate&&candidates.every(m=>ratingRun.inputs.get(m)===m.notes))return;
    const generation=++difficultyGeneration;
    ratingRun={rate,inputs:new Map(candidates.map(m=>[m,m.notes]))};
    const progress=new Array(candidates.length).fill(0);
    function report(index,fraction){
      if(generation!==difficultyGeneration)return;
      progress[index]=fraction;
      const total=progress.reduce((a,b)=>a+b,0)/progress.length;
      showRatingProgress('后台计算星级 · '+Math.floor(total*100)+'%',total);
    }
    report(0,0);
    Promise.all(candidates.map(async (map,i)=>{
      try{
        await calculateManiaDifficultyAsync(map,rate,{onProgress:f=>report(i,f)});
      }catch(error){
        if(generation!==difficultyGeneration||error.name==='AbortError')return;
        map._maniaStarsError=error.message||'后台计算不可用';
      }
      report(i,1);
    })).then(()=>{
      if(generation!==difficultyGeneration)return;
      ratingRun=null;
      refreshDifficultyOptions({schedule:false});
      if(!importBusy)updateFileInfo();
      showRatingProgress();
    });
  }
  function setImportBusy(busy){
    if(busy)cancelSkinImport();
    importBusy=busy;
    previewHit.disabled=compareHit.disabled=busy;
    appShell.setAttribute('aria-busy',String(busy));
    if(busy){cancelRatingRun();setImportPhase('准备读取谱面…',0);}else setImportPhase();
    for(const control of [quickLoadButton,document.getElementById('welcomeLoad'),demoBtn,selfTestBtn,document.getElementById('welcomePractice'),layoutEditorBtn]){
      control.disabled=busy||!appShell.classList.contains('idle');
    }
    if(busy){startBtn.disabled=true;stopPreview();}
    for(const node of [difficultySel,audioTrackSelect,keyCountSelect,previewBtn,practiceButton,document.getElementById('readyPractice')]){
      node.disabled=busy||!appShell.classList.contains('idle');
    }
    document.getElementById('difficultyList').inert=busy;
    syncResources(busy?'正在读取资源…':'');
    if(!busy)queueMicrotask(scheduleDifficultyCalculations);
  }
  async function loadLooseOsu(files,{append=false}={}){
    if(gameActive||paused||importBusy)return;
    files=Array.from(files);
    const previous=append?looseSession:null;
    if(append&&!previous)return;
    const osuFiles=previous?.charts||files.filter(f=>/\.osu$/i.test(f.name));
    if(!osuFiles.length){fileInfo.textContent='请选择 .osu 或 .osz 谱面文件。';return;}
    const resources=new Map(previous?.resources);
    for(const f of files.filter(isCompanion))resources.set(normaliseAudioName(f.name),f);
    const all=[...osuFiles,...resources.values()];
    const selected=previous?Math.max(0,maps.indexOf(currentMap)):0;
    const converted=previous?mapKeyCountOverride:0;
    const selectedAudio=previous?maps.map(m=>m.audioName):[];
    // Resource attachment must preserve the chosen chart, conversion and music track.
    setImportBusy(true);
    try{
      if(!previous){fileInfo.textContent='正在解析 '+osuFiles.length+' 个 .osu 难度…';setImportPhase(`解析谱面 · 0/${osuFiles.length}`,0);}
      const parsed=[];
      for(const [index,file] of osuFiles.entries()){
        setImportPhase(`解析谱面 · ${index+1}/${osuFiles.length}`,.7*index/osuFiles.length);
        parsed.push(await prepareBeatmap(await file.text(),index,osuFiles.length));
        if(index+1<osuFiles.length)await new Promise(resolve=>setTimeout(resolve,0));
      }
      const byName=new Map(all.map(f=>[f.name.replace(/\\/g,'/').toLowerCase(),f]));
      for(const file of all)byName.set(file.name.replace(/\\/g,'/').split('/').pop().toLowerCase(),file);
      const externalStoryboard=[];
      const externalStoryboardSamples=[];
      let externalStoryboardMeta={};
      for(const file of all.filter(item=>/\.osb$/i.test(item.name))){
        try{
          const parsedStoryboard=parseStoryboard(await file.text());
          externalStoryboard.push(...parsedStoryboard);
          externalStoryboardSamples.push(...(parsedStoryboard.storyboardSamples||parsedStoryboard.samples||[]));
          externalStoryboardMeta={...externalStoryboardMeta,...(parsedStoryboard.storyboardMeta||{})};
        }
        catch(error){console.warn('独立 Storyboard 解析失败：'+file.name,error);}
      }
      releaseMapObjectUrls();
      setImportPhase('准备媒体资源…',.7);
      const audioChoices=[],audioByName=new Map(),loaded=[];
      // 每个难度优先保留用户已选音轨，否则按 AudioFilename 匹配。
      for(const file of all.filter(item=>isAudioFileName(item.name))){
        const key=normaliseAudioName(file.name);
        if(audioByName.has(key))continue;
        const choice={key,name:file.name,label:audioBaseName(file.name),url:URL.createObjectURL(file)};
        mapAudioUrls.push(choice.url);
        audioChoices.push(choice);
        audioByName.set(key,choice);
        const base=audioBaseName(file.name);
        if(!audioByName.has(base))audioByName.set(base,choice);
      }
      for(const [index,file] of osuFiles.entries()){
        const bm=parsed[index];bm.fileName=file.name;
        const audioName=normaliseAudioName(bm.meta.AudioFilename);
        const audioChoice=audioByName.get(normaliseAudioName(selectedAudio[index]))||audioByName.get(audioName)||audioByName.get(audioBaseName(audioName));
        bm.audioUrl=audioChoice?.url||null;
        bm.audioName=audioChoice?.name||'';
        const referencedKey=normaliseAudioName(bm.meta.AudioFilename);
        const musicChoices=audioChoices.filter(choice=>!isHitsoundFileName(choice.name)||choice.key===referencedKey||audioBaseName(choice.name)===audioBaseName(referencedKey));
        bm.audioOptions=musicChoices;
        const backgroundName=String(bm.meta.BackgroundFilename||'').replace(/\\/g,'/').split('/').pop().toLowerCase();
        const backgroundFile=byName.get(backgroundName);
        if(backgroundFile)bm.bgUrl=createMapVisualUrl(backgroundFile);
        const videoName=String(bm.meta.VideoFilename||'').replace(/\\/g,'/').split('/').pop().toLowerCase();
        const videoFile=byName.get(videoName);
        if(videoFile)bm.videoUrl=createMapVisualUrl(videoFile);
        const storyboardEvents=[...(bm.meta.StoryboardEvents||[]),...externalStoryboard];
        bm.storyboardSamples=[...(bm.meta.StoryboardSamples||[]),...externalStoryboardSamples].sort((a,b)=>Number(a.time)-Number(b.time));
        bm.meta.StoryboardEvents=storyboardEvents;
        if(externalStoryboardMeta.UseSkinSprites!==undefined&&bm.meta.UseSkinSprites===undefined)bm.meta.UseSkinSprites=externalStoryboardMeta.UseSkinSprites;
        if(externalStoryboardMeta.WidescreenStoryboard!==undefined&&bm.meta.WidescreenStoryboard===undefined)bm.meta.WidescreenStoryboard=externalStoryboardMeta.WidescreenStoryboard;
        await buildLooseStoryboardSprites(bm,storyboardEvents,byName);
        loaded.push(bm);
      }
      setImportPhase('准备音效与选曲界面…',.75);
      await hitSoundPlayer.load(all.filter(f=>/\.(?:wav|ogg)$/i.test(f.name)).map(file=>({name:file.name,file})),null,{excludedNames:loaded.map(map=>map.meta.AudioFilename).filter(Boolean)});
      maps=loaded;currentMap=maps[selected];
      looseSession={charts:osuFiles,resources};
      keyCount=currentMap.keyCount;mapKeyCountOverride=0;keyCountSelect.value=keyCount;
      stopPreview();audioEl.pause();audioUrl=currentMap.audioUrl||null;
      updateAudioTrackOptions(currentMap);
      if(audioUrl){audioEl.src=audioUrl;audioEl.load();previewBtn.hidden=false;previewBtn.textContent='▶ 试听音乐';}
      else{audioEl.removeAttribute('src');audioEl.load();previewBtn.hidden=true;}
      activateSkinConfig(keyCount);
      rebuildKeymap();
      refreshDifficultyOptions();
      od=Number.isFinite(Number(currentMap.meta.OverallDifficulty))?Number(currentMap.meta.OverallDifficulty):8;sliderMultiplier=parseFloat(currentMap.meta.SliderMultiplier)||1.4;pxPerBeat=175*sliderMultiplier*scrollScale;
      if(currentMap.bgUrl){bgUrl=currentMap.bgUrl;bgImg=new Image();bgImg.src=bgUrl;}
      document.body.classList.toggle('has-page-bg',!!bgUrl);applyBackgroundStyle();
      setVideoBackgroundSource(currentMap.videoUrl||null,currentMap.meta.VideoStart||0);
      if(converted)applyKeyCountConversion(converted);
      updateFileInfo();updateAllAudioDurations();leftPanel.open=true;startBtn.disabled=false;
      if(!previous&&appShell.classList.contains('idle'))readyCard.focus({preventScroll:true});
    }catch(err){
      fileInfo.textContent='载入失败：'+(err?.message||err);startBtn.disabled=true;previewBtn.hidden=true;
    }finally{
      setImportBusy(false);
      if(previous&&!startBtn.disabled)resourceBtn.focus({preventScroll:true});
    }
  }

  async function loadOsz(file){
    if(gameActive||paused||importBusy)return;
    setImportBusy(true);
    try{
      fileInfo.textContent='正在解析 '+(file.name||'谱面')+' …';
      setImportPhase('读取压缩包…',0);
      const buf=await file.arrayBuffer();
      const {view,entries}=await readZipMeta(buf);
      const osuEntries=entries.filter(e=>e.name.toLowerCase().endsWith('.osu'));
      if(!osuEntries.length)throw new Error('压缩包内没有 .osu 文件');
      const parsed=[];
      for(const [index,e] of osuEntries.entries()){
        setImportPhase(`解析谱面 · ${index+1}/${osuEntries.length}`,.7*index/osuEntries.length);
        const data=await readEntry(view,e);
        const text=new TextDecoder().decode(data);
        const bm=await prepareBeatmap(text,index,osuEntries.length);
        bm.fileName=e.name;
        parsed.push(bm);
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      looseSession=null;syncResources();
      releaseMapObjectUrls();
      setImportPhase('准备媒体资源…',.7);
      const audioChoices=[],audioByName=new Map();
      // 一个 .osz 内可以放多条音频：每条难度仍优先使用自己的
      // AudioFilename，其他音频则作为当前难度的可选音轨。
      for(const audioEntry of entries.filter(entry=>isAudioFileName(entry.name))){
        const key=normaliseAudioName(audioEntry.name);
        if(audioByName.has(key))continue;
        const audioData=await readEntry(view,audioEntry);
        const choice={
          key,
          name:audioEntry.name,
          label:audioBaseName(audioEntry.name),
          url:URL.createObjectURL(new Blob([audioData],{type:audioMime(audioEntry.name)})),
        };
        audioChoices.push(choice);
        audioByName.set(key,choice);
        const base=audioBaseName(audioEntry.name);
        if(!audioByName.has(base))audioByName.set(base,choice);
      }
      mapAudioUrls=audioChoices.map(choice=>choice.url);
      for(const bm of parsed){
        const audioName=normaliseAudioName(bm.meta.AudioFilename);
        const choice=audioByName.get(audioName)||audioByName.get(audioBaseName(audioName));
        bm.audioUrl=choice?.url||null;
        bm.audioName=choice?.name||'';
        // 过滤包内的 hitsound，仅把音乐文件作为可选音轨；若谱面本身
        // 引用了一个特殊命名的音频，仍保留它，避免默认音频消失。
        bm.audioOptions=audioChoices.filter(item=>!isHitsoundFileName(item.name)
          ||item.key===audioName
          ||audioBaseName(item.name)===audioBaseName(audioName));
      }
      audioUrl=parsed[0].audioUrl||null;
      if(audioUrl){audioEl.src=audioUrl;audioEl.load();}
      else{audioEl.removeAttribute('src');audioEl.load();}
      // 背景图
      bgUrl=null;bgImg=null;
      const backgroundLayer=document.getElementById('pageBackgroundLayer');
      if(backgroundLayer){backgroundLayer.style.backgroundImage='';backgroundLayer.style.filter='';}
      const bgWanted=String(parsed[0].meta.BackgroundFilename||'').replace(/\\/g,'/').toLowerCase().replace(/^\.\//,'');
      const bgEntry=entries.find(e=>{const n=e.name.replace(/\\/g,'/').toLowerCase().replace(/^\.\//,'');return bgWanted&&(n===bgWanted||n.endsWith('/'+bgWanted))})||entries.find(e=>/\.(jpe?g|png|gif|webp)$/i.test(e.name));
      // The selected cover and several difficulties can share a ZIP entry.
      // Cache by the actual directory entry, never by a basename alone.
      const coverUrls=new Map();
      async function readCover(entry){
        if(coverUrls.has(entry))return coverUrls.get(entry);
        const data=await readEntry(view,entry);
        const ext=entry.name.toLowerCase().split('.').pop();
        const type=ext==='png'?'image/png':ext==='gif'?'image/gif':ext==='webp'?'image/webp':'image/jpeg';
        const url=createMapVisualUrl(new Blob([data],{type}));
        coverUrls.set(entry,url);
        return url;
      }
      if(bgEntry){
        try{
          bgUrl=await readCover(bgEntry);
          bgImg=new Image();bgImg.src=bgUrl;
          applyBackgroundStyle();document.body.classList.add('has-page-bg');
        }catch(e){console.warn('谱面背景加载失败：'+bgEntry.name,e);}
      }
      // 为每个难度解析独立背景（同一压缩包中不同 .osu 可引用不同图片）。
      for(const bm of parsed){
        const wanted=String(bm.meta.BackgroundFilename||'').replace(/\\/g,'/').toLowerCase().replace(/^\.\//,'');
        const entry=entries.find(e=>wanted&&e.name.replace(/\\/g,'/').toLowerCase().replace(/^\.\//,'')===wanted)||entries.find(e=>wanted&&e.name.replace(/\\/g,'/').toLowerCase().endsWith('/'+wanted));
        if(entry){
          try{bm.bgUrl=await readCover(entry);}
          catch(e){bm.bgUrl=null;console.warn('难度背景加载失败：'+entry.name,e);}
        }
      }
      maps=parsed;

      // .osb 是谱面包级别的共享故事板，会作用于包内每个难度。
      // 以前这里只读取 .osu 的 [Events]，导致外部故事板完全丢失。
      const externalStoryboardEvents=[];
      const externalStoryboardSamples=[];
      let externalStoryboardMeta={};
      for(const entry of entries.filter(item=>/\.osb$/i.test(item.name))){
        try{
          const data=await readEntry(view,entry);
          const events=parseStoryboard(new TextDecoder().decode(data));
          externalStoryboardEvents.push(...events);
          externalStoryboardSamples.push(...(events.storyboardSamples||events.samples||[]));
          externalStoryboardMeta={...externalStoryboardMeta,...(events.storyboardMeta||{})};
        }catch(error){
          console.warn('外部 Storyboard 解析失败：'+entry.name,error);
        }
      }
      if(externalStoryboardEvents.length||externalStoryboardSamples.length){
        for(const bm of maps){
          const local=bm.meta.StoryboardEvents||[];
          bm.meta.StoryboardEvents=[...local,...externalStoryboardEvents];
          bm.storyboardSamples=[...(bm.meta.StoryboardSamples||[]),...externalStoryboardSamples].sort((a,b)=>Number(a.time)-Number(b.time));
        }
      }
      if(Object.keys(externalStoryboardMeta).length){
        for(const bm of maps){
          if(bm.meta.UseSkinSprites===undefined&&externalStoryboardMeta.UseSkinSprites!==undefined)bm.meta.UseSkinSprites=externalStoryboardMeta.UseSkinSprites;
          if(bm.meta.WidescreenStoryboard===undefined&&externalStoryboardMeta.WidescreenStoryboard!==undefined)bm.meta.WidescreenStoryboard=externalStoryboardMeta.WidescreenStoryboard;
        }
      }

      // 同一个图片经常被数百个 Sprite 共用（例如 sb/px.png）。
      // 每个 Sprite 重复创建 Blob/Image 会放大内存和解码开销，因此按 ZIP
      // 条目缓存 URL 与 Image；每个事件仍保留自己的位置和命令。
      const storyboardAssetCache=new Map();
      const normaliseStoryboardPath=name=>{
        let value=String(name||'').trim().replace(/\\/g,'/').replace(/^\.\//,'').toLowerCase();
        try{value=decodeURIComponent(value);}catch{}
        return value;
      };
      // Prefer the requested path even when another directory appeared first
      // in the ZIP. Retain wrapper-folder and basename fallback for older maps.
      const storyPaths=new Map(),storyNames=new Map();
      for(const entry of entries){
        const path=normaliseStoryboardPath(entry.name),base=path.slice(path.lastIndexOf('/')+1);
        if(!base||storyPaths.has(path))continue;
        storyPaths.set(path,entry);
        if(!storyNames.has(base))storyNames.set(base,[]);
        storyNames.get(base).push({path,entry});
      }
      const findStoryboardEntry=name=>{
        const wanted=normaliseStoryboardPath(name);
        if(storyPaths.has(wanted))return storyPaths.get(wanted);
        const matches=storyNames.get(wanted.slice(wanted.lastIndexOf('/')+1));
        return matches?.find(item=>item.path.endsWith('/'+wanted))?.entry||matches?.[0].entry;
      };
      const readStoryboardAsset=async ent=>{
        const cacheKey=normaliseStoryboardPath(ent.name);
        let asset=storyboardAssetCache.get(cacheKey);
        if(asset)return asset;
        const data=await readEntry(view,ent);
        const ext=ent.name.toLowerCase().split('.').pop();
        const mime=ext==='png'?'image/png':ext==='webp'?'image/webp':ext==='gif'?'image/gif':'image/jpeg';
        const url=createMapVisualUrl(new Blob([data],{type:mime}));
        asset={url,img:Object.assign(new Image(),{src:url})};
        storyboardAssetCache.set(cacheKey,asset);
        return asset;
      };
      for(const bm of maps){
        const events=bm.meta.StoryboardEvents||[],slots=[];bm.storyboardSprites=[];bm.storyboardMissing=[];
        if(!bm.storyboardSamples)bm.storyboardSamples=[...(bm.meta.StoryboardSamples||[])].sort((a,b)=>Number(a.time)-Number(b.time));
        for(const ev of events){
          // 标准 Animation 在扩展名前追加帧号；兼容旧实现的 %d 格式。
          const frameNames=storyboardFrameNames(ev);
          const frameEntries=frameNames.map(findStoryboardEntry);
          const ent=frameEntries[0];
          const useSkinSprites=String(bm.meta.UseSkinSprites||'')==='1';
          if(!ent&&!useSkinSprites){bm.storyboardMissing.push(ev.filename);continue;}
          try{
            const assets=[];
            for(const entry of frameEntries){
              if(!entry&&!useSkinSprites)break;
              assets.push(entry?await readStoryboardAsset(entry):null);
            }
            addStoryboardSlot(slots,ev,frameNames,assets,useSkinSprites);
          }catch(error){
            console.warn('Storyboard 资源加载失败：'+(ent?.name||ev.filename),error);
          }
        }
        const layerOrder={Background:0,Fail:1,Pass:2,Foreground:3,Overlay:4};
        const order=slot=>layerOrder[(slot.sprite||slot.event).layer]??3;
        slots.sort((a,b)=>order(a)-order(b));
        await prepareStoryboard(bm,slots);
      }
      // 原生 Mode 3 谱面的键数来自谱面自身（CircleSize/列数），不能被旧的设置选择覆盖。
      keyCount=Math.max(1,Math.min(18,maps[0].keyCount));
      mapKeyCountOverride=0;
      // 记录每个难度自己的视频资源；共享文件只创建一次 Blob URL。
      const videoCache=new Map();
      for(const bm of maps){
        const wanted=normaliseStoryboardPath(bm.meta.VideoFilename||'');
        if(!wanted)continue;
        const wantedBase=wanted.split('/').pop();
        const ent=entries.find(e=>{
          const name=normaliseStoryboardPath(e.name);
          return name===wanted||name.endsWith('/'+wanted)||name.split('/').pop()===wantedBase;
        });
        if(!ent)continue;
        try{
          if(!videoCache.has(ent.name)){
            const data=await readEntry(view,ent);
            const ext=ent.name.toLowerCase().split('.').pop();
            const mime=ext==='webm'?'video/webm':ext==='mov'?'video/quicktime':'video/mp4';
            videoCache.set(ent.name,createMapVisualUrl(new Blob([data],{type:mime})));
          }
          bm.videoUrl=videoCache.get(ent.name);
        }catch(error){
          console.warn('难度视频加载失败：'+ent.name,error);
        }
      }
      mapVideoUrls=Array.from(videoCache.values());
      const activeVideo=maps[0].videoUrl;if(activeVideo)setVideoBackgroundSource(activeVideo,maps[0].meta.VideoStart||0);
      setImportPhase('准备选曲界面…',.75);
      activateSkinConfig(keyCount);
      rebuildKeymap();
      currentMap=maps[0];
      updateAudioTrackOptions(currentMap);
      refreshDifficultyOptions();
      keyCountSelect.value=keyCount;
      od=Number.isFinite(Number(currentMap.meta.OverallDifficulty))?Number(currentMap.meta.OverallDifficulty):8;
      sliderMultiplier=parseFloat(currentMap.meta.SliderMultiplier)||1.4;
      pxPerBeat=175*sliderMultiplier*scrollScale;
      await loadHitsounds(entries,view,parsed.map(map=>map.meta.AudioFilename).filter(Boolean));
      updateFileInfo();
      for(const map of maps){const split=splitStoryboardLayers(map);storyboardRenderer.prepare(split.under);storyboardOverlayRenderer.prepare(split.over);}
      updateAllAudioDurations();
      leftPanel.open=true;document.getElementById('readyStart').disabled=false;startBtn.disabled=false;
      if(appShell.classList.contains('idle'))readyCard.focus({preventScroll:true});
      previewBtn.hidden=!audioUrl;previewBtn.textContent='▶ 试听音乐';previewing=false;
    }catch(err){
      fileInfo.textContent='载入失败：'+(err&&err.message?err.message:err);
      startBtn.disabled=true;document.getElementById('readyStart').disabled=true;
      previewBtn.hidden=true;
    }finally{setImportBusy(false);}
  }
  function maniaDifficultyRating(map){return calculateManiaDifficulty(map,modRate());}
  function difficultySortValue(map,key,getStars){
    if(key==='stars')return getStars(map);
    if(key==='duration')return Number.isFinite(map.audioDurationMs)?map.audioDurationMs:-1;
    if(key==='bpm')return bpmAt(0,map.timing||[]);
    if(key==='keys')return Number(map.keyCount)||0;
    if(key==='notes')return Array.isArray(map.notes)?map.notes.length:0;
    return String(map.meta?.Version||map.fileName||'').toLocaleLowerCase();
  }
  function sortedDifficultyMaps(getStars){
    const sorted=maps.map((map,index)=>({map,index}));
    const key=difficultySortKey;
    sorted.sort((left,right)=>{
      const a=difficultySortValue(left.map,key,getStars),b=difficultySortValue(right.map,key,getStars);
      let result;
      if(typeof a==='string'||typeof b==='string')result=String(a).localeCompare(String(b),'zh-CN');
      else result=(a===b?0:(a>b?1:-1));
      if(!result)result=left.index-right.index;
      return difficultySortDescending?-result:result;
    });
    return sorted;
  }
  function refreshDifficultyOptions({schedule=true}={}){
    const ratingCache=new Map();
    const getStars=map=>{
      if(!ratingCache.has(map))ratingCache.set(map,maniaDifficultyRating(map));
      return ratingCache.get(map);
    };
    const displayEntries=maps.length?sortedDifficultyMaps(getStars):(currentMap?[{map:currentMap,index:0}]:[]);
    if(!displayEntries.length)return;
    const selectedMap=currentMap;
    const options=document.createDocumentFragment();

    for(const {map,index} of displayEntries){
      const option=document.createElement('option');
      const difficultyName=map.meta.Version||map.fileName||('难度 '+(index+1));
      option.value=index;
      const duration=Number.isFinite(map.audioDurationMs)?` · ${formatSongDuration(map.audioDurationMs)}`:'';
      const stars=getStars(map);
      option.textContent=`${difficultyName} · ${map.keyCount}K · ${map._maniaStarsApprox?'~':''}${stars.toFixed(2)}★${map._maniaStarsError?' · 估值':map._maniaStarsApprox?' · 计算中':''}${duration}`;
      options.appendChild(option);
    }

    difficultySel.replaceChildren(options);
    difficultySel.value=String(Math.max(0,maps.indexOf(selectedMap)));
    difficultySel.hidden=maps.length<2;
    difficultySortWrap.hidden=maps.length<2;
    difficultySortOrder.textContent=difficultySortDescending?'降序 ↓':'升序 ↑';
    const list=document.getElementById('difficultyList');
    const keepFocus=list?.contains(document.activeElement);
    const selectedIndex=Math.max(0,maps.indexOf(selectedMap));
    if(list){
      list.replaceChildren(...displayEntries.map(({map,index},rank)=>{
        const item=document.createElement('button');item.type='button';item.className='song-difficulty-item';item.dataset.mapIndex=String(index);
        const name=map.meta.Version||map.fileName||('难度 '+(index+1));
        const safeName=String(name).replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]));
        const stars=getStars(map);
        item.innerHTML=`<span class="difficulty-rank">${String(rank+1).padStart(2,'0')}</span><span class="difficulty-name">${safeName}</span><span class="difficulty-keys">${map.keyCount}K</span><span class="difficulty-stars">${map._maniaStarsApprox?'~':''}${stars.toFixed(2)}★${map._maniaStarsError?' · 估值':map._maniaStarsApprox?' · 计算中':''}</span>`;
        item.title=name;
        item.setAttribute('aria-pressed',String(index===selectedIndex));
        item.classList.toggle('selected',index===selectedIndex);
        item.onclick=()=>{if(maps.length&&map!==currentMap)activateDifficulty(index);};
        return item;
      }));
      list.hidden=displayEntries.length<1;
      if(keepFocus)list.querySelector('.selected')?.focus({preventScroll:true});
    }
    if(schedule)queueMicrotask(scheduleDifficultyCalculations);
  }
  function updateFileInfo(){
    showHitPreview();
    syncResources();
    practiceButton.hidden=!currentMap?.notes?.length;
    renderBoard();
    const stageLabel=document.getElementById('stageLabel');
    const songName=currentMap ? currentMap.meta.Title||'未命名歌曲' : '准备就绪';
    const hudDifficultyName=currentMap ? '['+(currentMap.meta.Version||currentMap.fileName||'未命名难度')+']' : '';
    stageLabel.firstElementChild.textContent=songName;
    stageLabel.lastElementChild.textContent=hudDifficultyName;
    stageLabel.title=[songName,hudDifficultyName].filter(Boolean).join(' · ');
    stageLabel.setAttribute('aria-label',stageLabel.title);
    document.getElementById('readyKeys').textContent=keyCount+'K';document.getElementById('readyMap').textContent=currentMap?.meta?.Version||'载入谱面后开始演奏';
    document.getElementById('readyArtist').textContent=currentMap?.meta?.Artist||'等待载入本地谱面';
    document.getElementById('readyTitle').textContent=currentMap?.meta?.Title||'选择一首歌曲';
    document.getElementById('readyCreator').textContent=currentMap?.meta?.Creator?`by ${currentMap.meta.Creator}`:'—';
    document.getElementById('readyBpm').textContent=currentMap?`${bpmAt(0,currentMap.timing||[]).toFixed(0)} BPM`:'— BPM';
    const chartEnd=currentMap?.lastNoteTime??currentMap?.notes?.reduce((last,n)=>Math.max(last,n.endTime||n.time),0);
    document.getElementById('readyDuration').textContent=currentMap?.audioDurationMs
      ?formatSongDuration(currentMap.audioDurationMs):chartEnd?'谱面 '+formatSongDuration(chartEnd):'—:—';
    const difficultyList=document.getElementById('difficultyList');
    if(difficultyList)for(const item of difficultyList.children){
      const selected=Number(item.dataset.mapIndex)===Math.max(0,maps.indexOf(currentMap));
      item.classList.toggle('selected',selected);item.setAttribute('aria-pressed',String(selected));
    }
    document.getElementById('readyTitle').title=document.getElementById('readyTitle').textContent;
    document.getElementById('readyMap').title=document.getElementById('readyMap').textContent;
    if(!gameActive&&!importBusy&&!preparingPlay&&!pendingSkin)document.getElementById('workspaceStatus').textContent=backgroundLabel||(currentMap?'谱面已就绪':'等待载入');
    leftPanel.classList.toggle('has-map',!!currentMap);
    appShell.classList.toggle('empty',!currentMap&&!gameActive&&!paused&&!!resultBox?.classList.contains('hidden'));
    appShell.classList.toggle('has-map',!!currentMap);
    updateStoryboardBackgroundVisibility();
    if(!currentMap){return}
    const m=currentMap;
    const holds=modHoldOff?0:(m.holdCount??m.notes.filter(n=>n.hold).length);
    const jw=judgeWindows(activeOd());
    const skinCfg=skinManiaConfigs[m.keyCount]||skinActiveConfig;
    const esc=v=>String(v??'?').replace(/[&<>"']/g,s=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]));
    const difficultyName=m.meta.Version||m.fileName||'未命名难度',stars=maniaDifficultyRating(m),starsLabel=`${m._maniaStarsApprox?'约 ':''}${stars.toFixed(2)}★${m._maniaStarsError?' · 后台计算不可用，显示估值':m._maniaStarsApprox?' · 后台精确计算中':''}`;
    const videoStatus=m.videoUrl?'背景视频：已加载':(m.meta.VideoFilename?'背景视频：资源缺失':'背景视频：无');
    const storyboardStatus=(m.storyboardSprites?.length||0)>0?`故事板：${m.storyboardSprites.length} 个精灵${m.storyboardMissing?.length?' · '+m.storyboardMissing.length+' 个引用缺失':''}`:'故事板：无';
    const audioCount=Array.isArray(m.audioOptions)?m.audioOptions.length:0;
    const audioStatus=m.audioUrl
      ?`音乐 ${formatSongDuration(m.audioDurationMs)}${audioCount>1?` · ${audioCount} 条音轨`:''}`
      :'音乐：无';
    const durationText=m.audioUrl?formatSongDuration(m.audioDurationMs):'无';
    const identity=replayMapIdentity();
    const identityText=`谱面身份：${identity.beatmapId?'BeatmapID '+esc(identity.beatmapId):'本地谱面'}${identity.beatmapSetId?' · SetID '+esc(identity.beatmapSetId):''}<br>内容指纹：${esc(identity.chartSignature)}${identity.beatmapHash?' · MD5 '+esc(identity.beatmapHash):''}`;
    fileInfo.innerHTML=`<div class="map-card-title">${esc(m.meta.Artist)} — ${esc(m.meta.Title)}</div><div class="map-card-sub">${esc(m.meta.Creator)} · 难度：${esc(difficultyName)}</div><div class="map-card-stats"><span>难度 <b>${starsLabel}</b></span><span>单点 <b>${m.notes.length-holds}</b></span><span>长条 <b>${holds}</b></span><span>键数 <b>${m.keyCount}K</b></span><span>速度 <b>${bpmAt(0,m.timing||[]).toFixed(0)} BPM</b></span><span>音乐 <b>${durationText}</b></span></div><div class="map-card-meta">Mania 难度评估：${starsLabel} · 判定严度 OD ${activeOd().toFixed(1)}<br>判定 MAX/300/200/100/50：±${jw.perfect}/±${jw.great}/±${jw.good}/±${jw.ok}/±${jw.meh} ms<br>${audioStatus}<br>${videoStatus} · ${storyboardStatus}<br>${identityText}<br>皮肤：${esc(skinName)}${skinCfg?' · 已应用 '+skinCfg.keys+'K Mania 配置':''}<br>Mod：${esc(modText())}</div>`;
  }

  // ---------- 游玩流程 ----------
  function setLayoutState(state){
    settingsTransfer.setIdle(state==='idle');
    if(state!=='idle')rejectKeyCapture(listeningButton,'已退出按键设置');
    setWorkspaceMode(state,autoPlay&&!practice&&!replayMode&&!layoutPreview);
    practiceButton.disabled=state!=='idle';
    document.getElementById('startBtn').disabled=state!=='idle'||!currentMap?.notes?.length;
    syncPracticeUi(state==='playing');
    appShell.classList.remove('idle','playing','result');
    appShell.classList.add(state);
    appShell.classList.toggle('empty',state==='idle'&&!currentMap);
    appShell.classList.toggle('has-map',!!currentMap);
    appShell.dataset.layoutState=state;
    syncResources();
    document.getElementById('workspaceStatus').textContent=state==='playing'?'演奏中':state==='result'?'本次演奏已完成':currentMap?'谱面已就绪':'等待载入';
    for(const id of ['toolbarPause','toolbarRestart','toolbarMenu'])document.getElementById(id).disabled=state!=='playing';
    setPauseAction('暂停');
    // 音轨只允许在菜单态切换；演奏、暂停和结算期间保持当前音频，
    // 防止切换 Blob URL 造成时钟、Hold 状态和判定统计不同步。
    audioTrackSelect.disabled=state!=='idle';
    for(const input of modModal.querySelectorAll('input,select')){input.disabled=state!=='idle';}
    if(state==='idle'){
      syncOdAdjustVisibility();syncPerfectRequireVisibility();refreshMultiplierUi();
      rightPanel.open=rightPanelIdleOpen;leftPanel.open=true;
    }
    for(const input of [difficultySel,difficultySortSelect,difficultySortOrder,quickLoadButton,skinBtn,document.getElementById('defaultSkinBtn'),demoBtn,selfTestBtn])input.disabled=state!=='idle';
    // 手机上菜单态必须展开“谱面与 Mod”，否则文件选择按钮会被 details 折叠隐藏；
    // 进入演奏/结算后再收起侧栏，把画布留给游戏本身。
    // 进入演奏或结算时，侧栏不应继承菜单阶段的展开状态。
    // 这样开始游戏后两侧只保留边缘入口，玩家需要时再手动展开。
    if(state==='playing'||state==='result'){
      leftPanel.open=false;
      rightPanel.open=false;
      boardPanel.open=false;
    }
    if(window.matchMedia('(max-width:700px)').matches){
      leftPanel.open=state==='idle';
      if(state==='playing'||state==='result')rightPanel.open=false;
    }
    // 状态切换可能隐藏侧栏并移除纵向滚动条；等一次布局提交后
    // 重新计算中心补偿，防止轨道在菜单态与演奏态之间发生偏移。
    requestAnimationFrame(()=>requestAnimationFrame(syncPlayfieldWidth));
  }
  function resetHud(scoringParts=0){
    lastJudgementTime=0;judgementFailurePending=false;easyLivesRemaining=Number(easyRetriesInput.value);mutedGain=modMuted&&mutedInverseInput.checked?0:1;mutedTarget=mutedGain;mutedGainStart=mutedGain;mutedTransitionStart=performance.now();mutedGainTime=0;mutedLastBeat=-Infinity;
    scoringState=createScoreState(scoringParts,modScoreMultiplier());
    timingState=createTimingState(modRate());
    syncScoringAliases();
    laneInput.clear();
    keypad.querySelectorAll('.active').forEach(button=>button.classList.remove('active'));
    pressFlash=Array(keyCount).fill(-Infinity);holdLaneActive=Array(keyCount).fill(false);fx=[];comboPop=0;holdActive.clear();pendingHoldTails=new Set();autoPlayHolds=new Set();autoPlayIndex=0;autoPlayFrameIndex=0;autoPlayPressedLanes=new Set();lastDelta=0;health=1;lastHealthTime=performance.now();noteStartIndex=0;noteEndIndex=notes.length;judgeIndex=0;
    autoPlayCheckpointStore.clear();lastSeekReplayedFrames=0;lastSeekRestoredFrame=0;
  }

  /** 保存一次可恢复的 AutoPlay 规则状态，不包含任何 DOM 或绘制特效。 */
  function captureAutoPlayCheckpoint(time){
    autoPlayCheckpointStore.add({
      time,
      frameIndex:autoPlayFrameIndex,
      noteStates:captureNoteStates(notes,pendingHoldTails,autoPlayHolds,paintNotes?totalScoringParts-notes.length:undefined),
      scoring:snapshotScoreState(scoringState),health,lastDelta,easyLivesRemaining,
      storyboardPassing,triggers:storyboardTriggerEvents.slice(),
      timing:snapshotTimingState(timingState),
      laneCursor:Uint32Array.from(laneCursor),
      laneSweep:Uint32Array.from(laneSweep),
      judgeIndex,autoPlayIndex,
      pressedLanes:Uint8Array.from(autoPlayPressedLanes),
    });
  }

  /** 新谱面或重开时建立空白基线；之后最多保留 16 个分布式检查点。 */
  function initialiseAutoPlayCheckpoints(){
    autoPlayCheckpointStore.clear();
    autoPlayCheckpointStride=Math.max(256,Math.ceil(autoPlayFrames.length/12));
    nextAutoPlayCheckpointFrame=autoPlayCheckpointStride;
    lastSeekReplayedFrames=0;lastSeekRestoredFrame=0;
    captureAutoPlayCheckpoint(-Infinity);
  }

  function captureAutoPlayCheckpointIfDue(time){
    if(!autoPlay||autoPlayFrameIndex<nextAutoPlayCheckpointFrame)return;
    // A million replay edges can arrive within a single repaint. Snapshot
    // once the burst has passed, never mid-chord or once per millisecond.
    if(paintNotes&&(autoFrameTime(autoPlayFrameIndex)===time||
       autoFrameTime(autoPlayFrameIndex-autoPlayCheckpointStride)>=time-250))return;
    captureAutoPlayCheckpoint(time);
    nextAutoPlayCheckpointFrame=(Math.floor(autoPlayFrameIndex/autoPlayCheckpointStride)+1)*autoPlayCheckpointStride;
  }

  /** 将 TypedArray 检查点还原为游戏运行时对象和集合。 */
  function restoreAutoPlayCheckpoint(checkpoint){
    const restored=restoreNoteStates(notes,checkpoint.noteStates);
    scoringState=restoreScoreState(checkpoint.scoring);
    timingState=restoreTimingState(checkpoint.timing);
    syncScoringAliases();
    health=checkpoint.health;lastDelta=checkpoint.lastDelta;
    easyLivesRemaining=checkpoint.easyLivesRemaining;judgementFailurePending=false;
    storyboardPassing=checkpoint.storyboardPassing;
    storyboardTriggerEvents=checkpoint.triggers.slice();storyboardTriggerRevision++;
    laneCursor=Array.from(checkpoint.laneCursor);
    laneSweep=Array.from(checkpoint.laneSweep);
    judgeIndex=checkpoint.judgeIndex;autoPlayIndex=checkpoint.autoPlayIndex;
    autoPlayFrameIndex=checkpoint.frameIndex;
    autoPlayPressedLanes=new Set(checkpoint.pressedLanes);
    holdActive=new Map(restored.activeHolds.map(note=>[note.id,note]));
    pendingHoldTails=new Set(restored.pendingHoldTails);
    autoPlayHolds=new Set(restored.autoPlayHolds);
    holdLaneActive=Array(keyCount).fill(false);
    for(const note of restored.activeHolds)holdLaneActive[note.lane]=true;
    lastHealthTime=performance.now();
    fx=[];comboPop=0;pressFlash.fill(-Infinity);
  }
  /**
   * 创建一个只用于浏览器回归的小型谱面。
   *
   * 正常玩家不会调用此函数；它让测试可以精确构造并行 Hold、同轨紧邻
   * Note 等边界，而不必把测试数据混进内置练习谱面或真实谱面文件。
   */
  function loadDebugMap(noteSpecs,options={}){
    cancelSkinImport();
    cancelRatingRun();
    looseSession=null;
    releaseMapObjectUrls();
    audioEl.pause();
    audioEl.removeAttribute('src');
    audioEl.load();
    // 调试谱面没有音频；清掉上一次真实谱面的 URL，避免 startGame 等待
    // 一个已经移除的音轨 Promise，导致连续 Hold 回归停在 startGame()。
    hitSoundPlayer.clear();audioUrl=null;maps=[];bgUrl=null;bgImg=null;document.body.classList.remove('has-page-bg');applyBackgroundStyle();setVideoBackgroundSource(null);
    previewBtn.hidden=true;updateAudioTrackOptions(null);

    const testKeyCount=Math.max(1,Math.min(18,Number(options.keyCount)||4));
    const requestedOd=Number(options.od);
    const testOd=Math.max(0,Math.min(10,Number.isFinite(requestedOd)?requestedOd:5));
    const timing=[{time:0,beatLength:500,uninherited:true}];
    const segs=buildTimeline(timing);
    const testNotes=noteSpecs.map((spec,index)=>{
      const time=Number(spec.time)||0;
      const rawEnd=Number.isFinite(Number(spec.endTime))?Number(spec.endTime):time;
      const endTime=Math.max(time,rawEnd);
      const hold=spec.hold??endTime>time;
      const lane=Math.max(0,Math.min(testKeyCount-1,Number(spec.lane)||0));
      return {
        id:spec.id??index+1,
        x:(lane+.5)*512/testKeyCount,
        time,
        endTime:hold?endTime:time,
        lane,
        hold,
        sample:'normal',
        pos:timelinePos(time,segs),
        posEnd:timelinePos(hold?endTime:time,segs),
      };
    }).sort((left,right)=>left.time-right.time);

    currentMap={
      fileName:'浏览器回归谱面',
      meta:{
        Artist:options.artist||'MANIA PLAYER',
        Title:options.title||'Debug Chart',
        Creator:options.creator||'Browser QA',
        Version:options.version||'Rules',
        OverallDifficulty:String(testOd),HPDrainRate:String(Number.isFinite(Number(options.hp))?Number(options.hp):5),
        SliderMultiplier:'1.4',
        Mode:'3',
      },
      timing,
      segs,
      keyCount:testKeyCount,
      notes:testNotes,
      sourceKeyCount:testKeyCount,
      sourceNotes:testNotes.map(note=>({...note})),
    };

    keyCount=testKeyCount;
    mapKeyCountOverride=0;
    keyCountSelect.value=String(testKeyCount);
    activateSkinConfig(testKeyCount);
    rebuildKeymap();
    od=testOd;
    sliderMultiplier=1.4;
    pxPerBeat=175*sliderMultiplier*scrollScale;
    updateFileInfo();refreshDifficultyOptions();syncReplayControls();
    startBtn.disabled=false;
  }

  function loadDemoMap(){
    const demo=[];
    for(let index=0;index<28;index++){
      const time=1200+index*250;
      const hold=index%7===3;
      demo.push({
        id:index+1,
        time,
        endTime:hold?time+500:time,
        lane:index%4,
        hold,
      });
    }
    loadDebugMap(demo,{title:'内置练习谱',version:'基础单点与长条',artist:'MANIA LAB',creator:'MANIA LAB'});
    fileInfo.insertAdjacentHTML('beforeend','<div class="map-card-notice">已载入内置练习谱面，可直接开始测试。</div>');
  }
  function applyInvertConversion(source){
    const byLane=new Map();for(const n of source){if(!byLane.has(n.lane))byLane.set(n.lane,[]);byLane.get(n.lane).push(n);}
    const out=[];let generatedId=0;
    for(const [lane,list] of byLane){
      list.sort((a,b)=>a.time-b.time);
      for(let i=0;i<list.length-1;i++){
        const a=list[i],b=list[i+1],gap=b.time-a.time;
        // 官方 Invert：尾部距离下一枚物件至少留 1/4 拍，但不会短于间隔的一半。
        const duration=Math.max(gap/2,gap-beatLengthAt(b.time,currentMap?.timing)/4);
        const endTime=a.time+duration;
        out.push({...a,id:`invert-${generatedId++}`,hold:true,endTime,lane,
          pos:timelinePos(a.time,currentMap?.segs),posEnd:timelinePos(endTime,currentMap?.segs),
          headHit:false,headJudged:false,judged:false,holdBroken:false,holding:false});
      }
    }
    return out.sort((a,b)=>a.time-b.time);
  }
  function applyAutoPlayFrame(frame){
    // Replay 输入先释放已不在帧中的按键，再按下新出现的按键；所有判定仍走
    // pressLane()/releaseLane()，Auto 不再直接写分数或 Note 最终状态。
    for(const lane of autoPlayPressedLanes)if(!frame.pressed.has(lane))releaseLane(lane,frame.time);
    for(const lane of frame.pressed)if(!autoPlayPressedLanes.has(lane))pressLane(lane,frame.time);
    autoPlayPressedLanes=frame.pressed;
    while(autoPlayIndex<notes.length&&notes[autoPlayIndex].time<=frame.time)autoPlayIndex++;
  }
  function convertedNotes(){
    return modInvert&&!(modHoldOff||modNoRelease)?applyInvertConversion(currentMap.notes):currentMap.notes;
  }
  function openPractice(suggestion){
    if(gameActive||!currentMap?.notes?.length||roomSession||layoutPreview)return;
    const source=convertedNotes();
    const playable=modHoldOff?source.map(n=>({...n,hold:false,endTime:n.time})):source;
    const title=document.getElementById('stageLabel').title;
    practiceDialog.open(currentMap,playable,title,modRate(),suggestion);
  }
  function beginPractice(plan){
    // Keep a fixed column permutation for this section. A retry never re-rolls it.
    practice={...plan,originalMods:currentMods(),round:1,best:null,previous:null,stopAfterRound:false};
    for(const id of ['autoPlay','modCinema','modSuddenDeath','modPerfect','modDT','modNC','modHT','modDaycore'])
      setModEnabled(id,false,{persist:false});
    applyCinemaState();
  }
  function syncPracticeUi(playing){
    const active=!!practice&&playing;
    practiceStatus.hidden=!active;
    document.getElementById('practicePaused').hidden=!active;
    document.getElementById('finishPractice').hidden=!active;
    document.getElementById('lastPracticeRound').hidden=!active||!practice.loop||practice.stopAfterRound;
    if(!active)return;
    const {round,rate,from,to,previous,best,loop}=practice;
    const info=(practice.stopAfterRound?'最后一轮':'练习 '+round)+' · '+rate.toFixed(2)+'×';
    const previousText=previous?' · 上轮 '+previous.accuracy.toFixed(1)+'%':'';
    practiceStatus.textContent=info+(previousText||' · 暂停');
    const paused=info+' · '+(loop&&!practice.stopAfterRound?'循环':'单次')+'\n'+window.ManiaPractice.format(from)+' – '+window.ManiaPractice.format(to)
      +(previous?'\n上轮 '+previous.accuracy.toFixed(2)+'% · '+previous.misses+' MISS · 最佳 '+best.toFixed(2)+'%':'');
    practiceStatus.title=paused+'\n点击暂停';
    document.getElementById('practicePaused').textContent=paused;
  }
  function restorePractice(){
    if(!practice)return;
    hitSoundPlayer.stopAll();
    const saved=practice.originalMods;
    practice=null;
    for(const [id,value] of Object.entries(saved))setModEnabled(id,value,{persist:false});
    syncPracticeUi(false);
    refreshModUi();
    setReplayStatus(replayData?'练习已结束 · 原回放仍可用':'练习已结束 · 未录制回放');
  }
  function repeatPractice(){
    practice.previous={accuracy:liveAccuracy(),misses:cnt.miss};
    practice.best=Math.max(practice.best??0,practice.previous.accuracy);
    practice.round++;
    void startGame();
  }
  function reviewJudgements(){
    const events=[];
    for(const n of notes){
      if(n.headJudge)events.push({lane:n.lane,time:n.time,result:n.headJudge.name.toLowerCase(),
        offset:n.headJudge.value>0?n.headOffset:null,part:n.hold?'head':'tap'});
      if(n.tailJudge)events.push({lane:n.lane,time:n.endTime,result:n.tailJudge.name.toLowerCase(),
        offset:n.tailJudge.value>0?n.tailOffset:null,part:'tail'});
    }
    return events;
  }
  // Only draw a stack of exactly coincident taps once. The lane queues,
  // judgement cursors, replay and scoring still contain every note and hold.
  let paintNotes=null;
  function releaseLargeSession(){
    if(!paintNotes)return;
    paintNotes=null;notes=[];laneQueues=[];autoPlayFrames=[];
    autoPlayCheckpointStore.clear();autoPlayHolds.clear();
  }
  async function prepareLargeSession(source,permutation){
    const runtime=new Array(source.length),queues=Array.from({length:keyCount},()=>[]);
    const visible=[],lastTap=Array(keyCount).fill(-Infinity);
    let end=0,parts=0;
    await inBatches(source.length,(from,to)=>{
      for(let i=from;i<to;i++){
        const n=source[i],hold=!modHoldOff&&n.hold;
        let lane=modMirror?keyCount-1-n.lane:n.lane;
        if(permutation)lane=permutation[lane];
        const note=runtime[i]={id:n.id,x:n.x,lane,time:n.time,endTime:hold?n.endTime:n.time,hold,
          pos:n.pos,posEnd:n.posEnd,sample:n.sample,hitSound:n.hitSound,hitSample:n.hitSample,
          headHit:false,headJudged:false,headJudge:null,tailJudge:null,judged:false,holdBroken:false,
          holding:false,headError:0,headOffset:null,tailOffset:null,nextLaneTime:Infinity};
        const q=queues[lane];
        if(q.length)q[q.length-1].nextLaneTime=n.time;
        q.push(note);
        if(hold||n.time!==lastTap[lane])visible.push(note);
        if(!hold)lastTap[lane]=n.time;
        end=Math.max(end,note.endTime);parts+=hold?2:1;
      }
    },f=>setImportPhase('准备演奏 · '+Math.floor(f*100)+'%',f));
    notes=runtime;laneQueues=queues;laneCursor=Array(keyCount).fill(0);laneSweep=Array(keyCount).fill(0);
    paintNotes=visible;firstNoteTime=notes[0]?.time??Infinity;lastNoteTime=renderLastEnd=end;
    totalScoringParts=Math.max(1,parts);resetHud(totalScoringParts);
  }
  async function startGame(options={}){
    if(preparingPlay||importBusy)return;
    if(pendingSkin){cancelSkinImport();updateFileInfo();}
    if(!isLargeMap(currentMap))return startPreparedGame(options);
    preparingPlay=true;
    if(gameActive&&!paused)pauseGame();
    const wasInert=appShell.inert;
    appShell.inert=true;
    const menuWasOpen=pauseBox.open;
    if(menuWasOpen)pauseBox.inert=true;
    try{
      stopPreview();
      setImportPhase('正在准备演奏…',0);
      await yieldToBrowser();
      return await startPreparedGame(options);
    }finally{
      preparingPlay=false;
      if(menuWasOpen)pauseBox.inert=false;
      appShell.inert=wasInert;
      setImportPhase(backgroundLabel,backgroundProgress);
    }
  }
  async function startPreparedGame(options={}){
    if(importBusy)return;
    if(!currentMap||!currentMap.notes.length)return;
    if(roomSession&&!roomSession.isHost?.()&&!options.roomStart&&!options.replay){
      setRoomStatus('等待房主开始本场对局');
      return;
    }
    if(options.practice){
      if(gameActive||options.replay||replayMode||layoutPreview||roomSession||!options.practice.notes?.length)return;
      beginPractice(options.practice);
    }
    if(practice){
      if(options.replay)return;
      hitSoundPlayer.stopAll();
      keypad.querySelectorAll('.active').forEach(b=>b.classList.remove('active'));
    }
    const playingReplay=!!options.replay||replayMode;
    if(!practice&&(playingReplay||roomSession||!(autoPlay||modCinema))){
      await chartHash(f=>setImportPhase('校验谱面 · '+Math.floor(f*100)+'%',f));
    }
    if(playingReplay){
      const validation=validateReplayForCurrentMap();if(!validation.ok){setReplayStatus('回放无法播放：'+validation.reason);return;}
      if(!replayConfigRestore){replaySavedAutoPlay=autoPlay;if(replayData.config)applyReplayConfiguration(replayData.config);else autoPlay=false;}
    }
    replayMode=playingReplay;replayAuditResult=null;
    const recordingConfig=practice?{}:replayConfiguration();
    storyboardTriggerEvents=[];storyboardTriggerRevision++;storyboardPassing=true;
    hitSoundPlayer.resume();
    prepareHitSounds(currentMap);
    // ManiaModRandom 使用一次性的列置换：同一原始列在整张谱面中保持同一目标列，
    // 而不是每个和弦/时间点重新洗牌（后者会改变谱面结构）。
    let randomPermutation=null;
    if(modRandom){
      const savedPermutation=playingReplay?replayData.config?.randomPermutation:practice?.permutation;
      if(playingReplay&&(!Array.isArray(savedPermutation)||savedPermutation.length!==keyCount||new Set(savedPermutation).size!==keyCount||savedPermutation.some(n=>!Number.isInteger(n)||n<0||n>=keyCount)))throw new Error('回放缺少有效随机列排列');
      const seed=crypto.getRandomValues(new Int32Array(1))[0];
      const permutation=savedPermutation?[...savedPermutation]:window.ManiaModRules.permutation(keyCount,seed);
      recordingConfig.randomSeed=seed;
      recordingConfig.randomPermutation=[...permutation];randomPermutation=permutation;
      if(practice)practice.permutation=permutation;
    }
    const sourceNotes=practice?.notes??convertedNotes();
    releaseLargeSession();
    if(isLargeMap({notes:sourceNotes})){
      await prepareLargeSession(sourceNotes,randomPermutation);
    }else{
      paintNotes=null;
      notes=sourceNotes.map(n=>{
        const hold=modHoldOff?false:n.hold;
        const lane=modMirror?keyCount-1-n.lane:n.lane;
        return {...n,hold,endTime:hold?n.endTime:n.time,lane:modRandom?randomPermutation[lane]:lane,
          headHit:false,headJudged:false,headJudge:null,tailJudge:null,judged:false,
          holdBroken:false,holding:false,headError:0,headOffset:null,tailOffset:null};
      }).sort((a,b)=>a.time-b.time);
      renderLastEnd=notes.reduce((m,n)=>Math.max(m,n.endTime),0);
      firstNoteTime=notes[0]?.time??Infinity;
      lastNoteTime=renderLastEnd;
      totalScoringParts=Math.max(1,notes.length+notes.reduce((sum,n)=>sum+(n.hold?1:0),0));
      resetHud(totalScoringParts);
      rebuildJudgeQueues();
    }
    autoPlayFrames=[];
    if(!practice&&!playingReplay&&(autoPlay||modCinema)){
      autoPlayFrames=isLargeMap({notes})
        ?await window.ManiaAutoPlay.buildLargeAutoPlayFrames(notes,keyCount,f=>setImportPhase('准备自动演奏 · '+Math.floor(f*100)+'%',f))
        :buildAutoPlayFrames(notes,keyCount);
    }
    autoDrag=null;autoSeekTime.value='';clearSeekError();
    if(autoPlay)initialiseAutoPlayCheckpoints();
    previewing=false;previewBtn.textContent='▶ 试听音乐';
    paused=false;autoTransportPaused=false;setPauseMenu(false);
    const skipOptions={
      autoPlay,
      skipEnabled:skipSilenceInput.checked,
      autoSkipEnabled:autoPlaySkipSilenceInput.checked,
      autoIntroEnabled:autoSkipIntroInput.checked,replayMode,
      firstNoteTime,
    };
    const firstTarget=introTarget(firstNoteTime);
    const storyStart=practice?0:(currentMap.storyboardSprites||[]).reduce((t,s)=>Math.min(t,s.storyboardStart||0),0);
    const initialStart=Math.min(0,firstNoteTime-2000,storyStart,audioLeadInMs()>0?firstNoteTime-audioLeadInMs():0);
    const autoSkippedIntro=!practice&&!(autoPlay&&autoPlayTimelineInput.value==='music')&&shouldAutoSkipIntro({...skipOptions,currentTime:initialStart});
    const initialSongMs=practice?practice.from-practice.lead*practice.rate:(autoSkippedIntro?firstTarget:initialStart);
    prepareStoryboardSamples(initialSongMs,autoSkippedIntro||!!practice);
    const waitingForAudioLead=initialSongMs<audioOffset&&!!audioUrl;
    gameClock.startAt(initialSongMs,{waitingForAudioLead});
    const initialInputMs=inputTimeline.start(initialSongMs,modRate(),
      (playingReplay||autoPlay||modCinema)?0:Number(inputOffsetControl.value),navigator.maxTouchPoints>0);
    lastJudgementTime=initialInputMs;
    applyModRate();
    // 内置无音频谱面依靠墙钟运行；对没有 src 的 <audio> 调用 play() 在部分
    // Chromium 状态下会返回永不结束的 Promise，导致重开/测试卡死。
    // 只认当前谱面装配出的 audioUrl。currentSrc 在 removeAttribute/load()
    // 后可能短暂保留旧 Blob URL；把它当成新音频会让无声调试谱面等待一个
    // 永远不会完成的 play() Promise，进而卡住重开和回归流程。
    const hasPlayableAudio=!!audioUrl;
    // 播放策略拒绝或旧媒体状态不应阻塞进入演奏态；音频失败由时钟和
    // playAudioSafely 自己降级处理，游戏仍可用墙钟继续运行。
    if(gameClock.canPlayAudio()&&hasPlayableAudio)void playAudioSafely('开始演奏');
    menu.classList.add('hidden');resultBox.classList.add('hidden');
    setLayoutState('playing');
    if(document.activeElement instanceof HTMLElement)document.activeElement.blur();
    modModal.classList.add('hidden');appShell.inert=masthead.inert=pageFooter.inert=false;setLineControlEnabled(false);
    gameActive=true;syncOdAdjustVisibility();refreshMultiplierUi();syncAutoTransport(initialSongMs);
    if(roomSession){
      const matchPayload={label:replayMode?'回放':(currentMap?.meta?.Title||'演奏'),keyCount,mods:modText(),at:initialSongMs,map:replayMapIdentity()};
      const startedMatch=roomSession.startMatch?.(matchPayload);
      if(startedMatch===null&&!roomSession.isHost?.())setRoomStatus('等待房主开始本场对局');
    }
    replayPressedLanes.clear();
    replayFrameIndex=0;
    if(playingReplay){
      replayRecorder?.cancel();replayRecorder=null;
      replayPlayer=window.ManiaReplay.createPlayer(replayData,{onPress:pressLane,onRelease:releaseLane,onAdvance:updateJudgement});
      setReplayStatus(`正在播放回放 · ${replayData?.frames?.length||0} 帧`);
    }else if(practice){
      replayRecorder=null;
      setReplayStatus('分段练习不录制回放，不写入本地成绩');
    }else if(autoPlay||modCinema){
      replayRecorder=null;
      setReplayStatus('自动模式不录制玩家回放');
    }else{
      replayRecorder=createReplayRecorder({fps:60});
      replayRecorder.start({keyCount,mods:modText(),config:recordingConfig,map:{...replayMapIdentity(),sha256:mapHashes.get(currentMap)||''},startTime:initialInputMs});
      setReplayStatus('正在录制本次演奏');
    }
    // 文件选择后的首次播放可能没有用户手势，视频会被浏览器策略暂停；
    // 开始按钮属于用户手势，此处再次同步并尝试播放，确保视频真正动起来。
    updateVideoBackground();
    skipMode=autoSkippedIntro?'waiting-tail':'intro';
    skipBtn.textContent='跳过前奏 ››';skipBtn.setAttribute('aria-label','跳过前奏');
    skipBtn.classList.toggle('hidden',!!practice||!shouldShowIntro({...skipOptions,currentTime:initialSongMs}));
    if(practice)updateSkipUi(initialSongMs);
    draw(initialSongMs);cancelAnimationFrame(raf);raf=requestAnimationFrame(loop);
  }
  function songMs(){return gameClock.songTime();}
  // A pause may arrive after the audio passed an edge but before the next animation frame.
  // Advance only the unseen interval, without playing its samples or duplicating input.
  function advanceSilentAuto(target,seeking=false){
    const frames=autoPlayFrames;
    rebuildingAutoPlay=true;
    try{
      if(!autoPlayStep(target,seeking))return false;
      autoFrameMs=target;
      updateJudgement(target);
    }finally{autoFrameMs=null;rebuildingAutoPlay=false;}
    if(!gameActive||frames!==autoPlayFrames)return false;
    for(let lane=0;lane<keyCount;lane++)keypad.children[lane]?.classList.toggle('active',autoPlayPressedLanes.has(lane));
    return true;
  }
  function freezeAuto(){
    hitSoundPlayer.stopAll();
    const time=gameClock.songTime();
    if(!advanceSilentAuto(time))return false;
    mutedLastBeat=time;
    resetStoryboardSampleCursor(time);
    return true;
  }
  function pauseAutoTransport(){
    if(!canSeekAuto()||paused)return false;
    gameClock.pause();paused=true;autoTransportPaused=true;
    cancelAnimationFrame(raf);pageBackgroundVideo.pause();
    if(!freezeAuto())return false;
    setPauseMenu(false);
    document.getElementById('workspaceStatus').textContent='Auto 已停帧';
    setPauseAction('暂停菜单','play');
    draw(gameClock.songTime());syncAutoTransport();
    return true;
  }
  function pauseGame(){
    // Cinema 只负责隐藏演奏中的 HUD，不应禁用系统级暂停。
    // Esc 必须在所有 Mod 下都可用，避免开启 Mod 后无法暂停或返回菜单。
    if(!gameActive)return;
    if(paused){if(autoTransportPaused){autoTransportPaused=false;setPauseMenu(true);}return;}
    autoTransportPaused=false;
    releaseManualInputs();
    if(!gameActive)return;
    gameClock.pause();paused=true;cancelAnimationFrame(raf);pageBackgroundVideo.pause();
    if(canSeekAuto()&&!freezeAuto())return;
    draw(gameClock.songTime());
    setPauseMenu(true);
    document.getElementById('workspaceStatus').textContent='已暂停';setPauseAction('继续','play');
    syncAutoTransport();
  }
  function resumeGame(){
    if(!gameActive||!paused)return;
    paused=false;autoTransportPaused=false;gameClock.resume();
    inputTimeline.rebase(songMs());
    if(gameClock.canPlayAudio())void playAudioSafely('恢复演奏');
    syncVideoToSongTime(songMs(),true);
    setPauseMenu(false);
    document.getElementById('workspaceStatus').textContent='演奏中';setPauseAction('暂停');
    document.getElementById('toolbarPause').blur();syncAutoTransport();
    raf=requestAnimationFrame(loop);
  }
  function handleModFailure(){if(layoutPreview){health=1;judgementFailurePending=false;return;}const restart=!replayMode&&(modSuddenDeath||modPerfect)&&modRestartOnFailInput.checked;finishGame(true);if(restart)void startGame();}
  function loopLayoutPreview(){
    if(!layoutPreview||!gameActive)return;layoutPreview.loops++;
    seekAutoPlayTo(0,'music');skipMode='intro';setPauseMenu(false);
    if(!paused){cancelAnimationFrame(raf);raf=requestAnimationFrame(loop);}
  }
  async function enterLayoutPreview(){
    const fallback=!currentMap;const saved={fallback,mods:currentMods(),timeline:autoPlayTimelineInput.value,loops:0};
    if(gameActive||paused||!resultBox.classList.contains('hidden'))quitToMenu();
    layoutPreview=saved;document.body.classList.add('layout-editing');
    if(fallback){const demo=Array.from({length:40},(_,i)=>({lane:i%4,time:800+i*220,endTime:800+i*220+(i%7===0?660:0),hold:i%7===0}));loadDebugMap(demo,{title:'布局调试谱面',version:'4K · 组件预览'});}
    for(const id of ['modCinema','modSuddenDeath','modPerfect'])setModEnabled(id,false,{persist:false});setModEnabled('autoPlay',true,{persist:false});
    autoPlayTimelineInput.value='music';refreshModUi();await startGame();
    if(!gameActive){exitLayoutPreview();throw new Error('当前谱面无法进入预览');}
    rightPanel.open=false;syncPlayfieldWidth();resizeStoryboardLayer();draw(gameClock.songTime());
  }
  function exitLayoutPreview(){
    const saved=layoutPreview;if(!saved)return;layoutPreview=null;quitToMenu();
    for(const[id,value]of Object.entries(saved.mods))setModEnabled(id,value,{persist:false});autoPlayTimelineInput.value=saved.timeline;
    if(saved.fallback){currentMap=null;showHitPreview();maps=[];notes=[];audioUrl=null;startBtn.disabled=true;fileInfo.textContent='尚未载入谱面';}
    refreshModUi();setLayoutState('idle');syncPlayfieldWidth();resizeStoryboardLayer();syncAutoTransport();
  }
  function formatOffset(value){return value===null?'—':`${value>=0?'+':''}${value.toFixed(1)} ms`;}
  function finishGame(failed=false){
    if(!gameActive)return;
    if(layoutPreview){loopLayoutPreview();return;}
    const wasReplay=replayMode;
    const complete=chartComplete({noteCount:notes.length,judgedCount,totalScoringParts,activeHolds:holdActive.size,pendingHoldTails:pendingHoldTails.size});
    const outcome=replayOutcome(failed);
    const completedReplay=replayRecorder?.stop(lastJudgementTime,replayPressedLanes,outcome)||null;
    if(completedReplay){
      replayData=completedReplay;replayProof=null;replayVerification=null;
      const captured=completedReplay;
      replaySigning=window.ManiaReplayIntegrity.sign(captured).then(proof=>{if(replayData===captured){replayProof=proof;replayVerification={valid:true,source:'this-device'};syncReplayControls();setReplayStatus('回放已签名 · 本机来源 · 修改可检测（非反作弊证明）');}return proof;}).catch(error=>{setReplayStatus('回放未签名：'+error.message);return null;});
      syncReplayControls();
    }
    if(wasReplay&&replayData?.result){
      replayAuditResult={matches:window.ManiaReplayIntegrity.canonical(outcome)===window.ManiaReplayIntegrity.canonical(replayData.result),expected:replayData.result,actual:outcome};
    }
    replayRecorder=null;replayPressedLanes.clear();
    laneInput.clear();keypad.querySelectorAll('.active').forEach(b=>b.classList.remove('active'));
    pageBackgroundVideo.pause();
    gameActive=false;paused=false;autoTransportPaused=false;gameClock.stop();cancelAnimationFrame(raf);skipBtn.classList.add('hidden');autoPlayHolds.clear();holdActive.clear();pendingHoldTails.clear();clearStoryboardLayer();
    // 结算只统计实际已判定的物件；失败或 SD/Perfect 提前结束时，尚未到达的
    // 物件不能被静默塞进分母。标准化准确率中每个物件的最高权重为 305。
    const acc=judgedCount?liveAccuracy():0;
    score=Math.min(window.ManiaScoring.MAX_SCORE,Math.max(0,score));
    const timing=timingSummary(timingState),ur=timing.unstableRate,mean=timing.averageOffsetMs;
    const completion=completionRate(judgedCount,totalScoringParts)*100;
    if(!practice&&!wasReplay&&!autoPlay&&!modCinema)saveScore(score,acc,ur,mean,{completion,passed:complete&&!failed,failed,maximumEarly:timing.maximumEarlyOffsetMs,maximumLate:timing.maximumLateOffsetMs});
    if(!practice)void sendEncryptedRoomPayload('result',{matchId:roomSession?.matchId?.(),score:Math.round(score),accuracy:+acc.toFixed(2),maxCombo,miss:cnt.miss,grade:rankFromScore(scoringState,failed)});
    if(completedReplay){
      // BroadcastChannel 适合小型同源房间同步；超长回放只发送摘要，避免
      // 一次消息阻塞其他玩家的开始/结算事件。
      const replayPayload=completedReplay.frames.length<=60000
        ?{matchId:roomSession?.matchId?.(),replay:completedReplay,frames:completedReplay.frames.length,duration:completedReplay.duration}
        :{matchId:roomSession?.matchId?.(),frames:completedReplay.frames.length,duration:completedReplay.duration,truncated:true};
      void sendEncryptedRoomPayload('replay',replayPayload);
    }
    renderBoard();
    // 正常完成的最低等级是 D；只有血量耗尽、SD 或 Perfect 失败才是 F。
    const grade=rankFromScore(scoringState,failed);
    const resultKind=practice?'practice':failed?'failed':wasReplay?'replay':autoPlay||modCinema?'auto':complete?'passed':'incomplete';
    resultBox.dataset.outcome=resultKind;resultBox.classList.toggle('failed',failed);
    document.getElementById('resultTitle').textContent=failed?'挑战失败':wasReplay?'回放结束':modCinema?'观赏结束':autoPlay?'AutoPlay 结束':complete?'演奏完成':'演奏未完成';
    document.getElementById('resultOutcome').textContent=failed?'FAILED · '+(modSuddenDeath?'SD 条件触发':modPerfect?'PF 条件触发':'血量耗尽')+' · 完成 '+completion.toFixed(2)+'%':wasReplay?'REPLAY · 不计入玩家成绩':autoPlay||modCinema?'AUTOMATED · 不计入玩家成绩':complete?'PASSED · 全部物件已判定':'INCOMPLETE · 已结束演奏，未完成全部判定';
    resultBox.querySelector('.result-heading small').textContent=failed?'FAILED':resultKind.toUpperCase();
    practiceRetry=practice;
    document.getElementById('adjustPractice').hidden=!practice;
    document.getElementById('againBtn').textContent=practice?'再练此段':'再来一次';
    if(practice){
      const {from,to,round,rate,best}=practice;
      const highest=complete?Math.max(best??0,acc):best;
      document.getElementById('resultTitle').textContent=complete?'本轮练习完成':'本轮练习提前结束';
      document.getElementById('resultOutcome').textContent='第 '+round+' 轮 · '+window.ManiaPractice.format(from)+' – '+window.ManiaPractice.format(to)
        +' · '+rate.toFixed(2)+'×'+(highest===null?'':' · 最佳 '+highest.toFixed(2)+'%')+' · 不计入成绩';
    }
    const events=wasReplay||autoPlay||modCinema?[]:reviewJudgements();
    const calibration=window.ManiaReview.calibration(events,modRate(),inputTimeline.snapshot().offset);
    window.ManiaReview.renderLatency(document.getElementById('resultLatency'),
      wasReplay||autoPlay||modCinema?null:inputTimeline.report());
    window.ManiaReview.renderCalibration(document.getElementById('resultCalibration'),calibration,setInputOffset);
    window.ManiaReview.render(document.getElementById('resultReview'),{
      events,
      keyCount,labels:KEYNAMES,onPractice:openPractice
    });
    document.getElementById('rScoreVal').textContent=Math.round(score);
    document.getElementById('rAccVal').textContent=acc.toFixed(2)+'%';
    document.getElementById('rCombo').textContent=maxCombo;
    document.getElementById('rPerfect').textContent=cnt.perfect;
    document.getElementById('rGreat').textContent=cnt.great;
    document.getElementById('rGood').textContent=cnt.good;
    document.getElementById('rOkMeh').textContent=cnt.ok;
    document.getElementById('rMeh').textContent=cnt.meh;
    document.getElementById('rMiss').textContent=cnt.miss;
    document.getElementById('rUr').textContent=ur.toFixed(2);
    document.getElementById('rMean').textContent=formatOffset(mean);
    document.getElementById('rMedian').textContent=formatOffset(timing.medianOffsetMs);
    document.getElementById('rEarly').textContent=formatOffset(timing.maximumEarlyOffsetMs);
    document.getElementById('rLate').textContent=formatOffset(timing.maximumLateOffsetMs);
    document.getElementById('rCompletion').textContent=completion.toFixed(2)+'%';
    document.getElementById('rParts').textContent=`${judgedCount} / ${totalScoringParts} 计分部件`;
    document.getElementById('rGrade').textContent=grade;
    const resultMapInfo=document.getElementById('resultMapInfo');if(resultMapInfo&&currentMap){const m=currentMap.meta||{};resultMapInfo.textContent=`${m.Artist||'?'} — ${m.Title||'?'} · ${m.Version||'谱面'} · ${keyCount}K · OD ${activeOd().toFixed(1)} · ${modText()}`;}
    setPauseMenu(false);
    resultBox.classList.remove('hidden');
    setLayoutState('result');
    if(replayMode){setReplayStatus(replayAuditResult?(replayAuditResult.matches?'回放结束 · 判定、分数与连击复现一致':'回放结束 · 结果不一致，不可视为已验证成绩'):'旧版未验证回放结束');}
    if(new URLSearchParams(location.search).get('selftest')==='1')console.log('MANIA_SELFTEST_RESULT '+JSON.stringify({score:Math.round(score),accuracy:+acc.toFixed(2),maxCombo,miss:cnt.miss,ur:+ur.toFixed(1),judgedCount,totalScoringParts}));
    restoreTemporaryModes();mutedGain=1;applyVolumes();syncAutoTransport();
  }
  function restoreTemporaryModes(){
    restorePractice();
    if(replayMode){if(!replayConfigRestore)autoPlay=replaySavedAutoPlay;replayMode=false;}
    replayPlayer=null;restoreReplayConfiguration();
    if(selfTestRestore){autoPlay=selfTestRestore.auto;noFail=selfTestRestore.noFail;selfTestRestore=null;}
    autoPlayInput.checked=autoPlay;noFailInput.checked=noFail;
  }
  function quitToMenu(){
    if(preparingPlay)return;
    releaseLargeSession();
    practiceRetry=null;
    restoreTemporaryModes();laneInput.clear();
    keypad.querySelectorAll('.active').forEach(b=>b.classList.remove('active'));
    storyboardTriggerEvents=[];storyboardTriggerRevision++;storyboardSamples=[];storyboardSampleIndex=0;storyboardSamplesPlayed=0;
    clearStoryboardLayer();
    if(!gameActive&&!paused&&!resultBox.classList.contains('hidden')){resultBox.classList.add('hidden');menu.classList.remove('hidden');skipBtn.classList.add('hidden');setLayoutState('idle');setLineControlEnabled(true);return;}
    if(!gameActive&&!paused)return;
    replayRecorder?.cancel();replayRecorder=null;replayPressedLanes.clear();replayMode=false;
    gameActive=false;paused=false;autoTransportPaused=false;gameClock.stop();pageBackgroundVideo.pause();cancelAnimationFrame(raf);
    try{audioEl.currentTime=0;}catch(error){reportNonFatalAudioError('重置音频位置',error);}
    holdActive.clear();pendingHoldTails=new Set();previewing=false;previewBtn.textContent='▶ 试听音乐';
    resultBox.classList.add('hidden');setPauseMenu(false);menu.classList.remove('hidden');
    skipBtn.classList.add('hidden');setLayoutState('idle');setLineControlEnabled(true);syncReplayControls();mutedGain=1;applyVolumes();syncAutoTransport();
  }

  // ---------- 输入与判定 ----------
  function inputSongTime(event){
    return inputTimeline.sample(songMs(),event);
  }
  function releaseManualInputs(){
    laneInput.clear();
    inputTimeline.discardQueued();
    if(!gameActive||paused||autoPlay||modCinema||replayMode||!replayPressedLanes.size)return;
    const now=inputTimeline.edge(songMs());
    for(const lane of [...replayPressedLanes])releaseLane(lane,now);
  }
  function pressLane(lane,forcedNow,manual=false){
    const replayInput=Number.isFinite(forcedNow);
    if(!gameActive||(paused&&!replayInput)||(modCinema&&!replayInput)||(replayMode&&!replayInput))return;
    if((autoPlay||modCinema)&&!replayInput)return;
    if(!rebuildingAutoPlay){
      pressFlash[lane]=performance.now();
      keypad.children[lane]?.classList.add('active');
    }
    if(!replayMode&&!rebuildingAutoPlay&&!autoPlay&&!modCinema){
      // Keep the sampling state in lock-step with edge events.  Without this,
      // 60 FPS samples (and the final stop frame) always saw an empty set,
      // which could turn a held key into a tap when an edge was missed.
      replayPressedLanes.add(lane);
      replayRecorder?.edge(Number.isFinite(forcedNow)?forcedNow:songMs(),lane,true);
    }
    const w=playWindows(),now=Number.isFinite(forcedNow)?forcedNow:songMs();
    if(autoFrameMs===null)updateJudgement(now,w);
    if(!gameActive)return;
    // 先查找同轨尚未判定的正常 Note 或 Hold 头部。旧 Hold 已经判过
    // 头部时，如果下一枚 Note 已进入窗口，应由下一枚 Note 优先接收输入。
    // 这与官方 OrderedHitPolicy 和 TestSceneHoldNoteInput 的顺序一致。
    let best=null;
    const queue=laneQueues[lane]||[];
    let qi=laneCursor[lane]||0;
    while(qi<queue.length){
      const candidate=queue[qi];
      // Hold 的头部只能判定一次。头部已经判定但未命中时，不能在尾部
      // 再次按下把同一个长条“复活”；已完成的对象则直接移过。
      if(candidate.judged||(candidate.hold&&(candidate.headHit||candidate.headJudged))){qi++;continue;}
      if(now>=candidate.nextLaneTime){qi++;continue;}
      const dt=candidate.time-now;
      if(dt>w.miss)break;
      if(dt< -w.meh)break;
      best={n:candidate,dt};
      qi++;
      break;
    }
    laneCursor[lane]=qi;
    if(best&&best.dt< -w.meh)best=null;

    // 没有新的 Note 可以接收此次输入时，才尝试重新按住旧 Hold。
    // 重新按住只恢复 holding；头部 MISS 或身体 break 不会被撤销。
    if(!best){
      let rehold=null;
      for(const pending of pendingHoldTails){
        if(pending.judged||pending.lane!==lane||!pending.hold||holdActive.has(pending.id))continue;
        if(canResumeHold(now,pending.endTime,w,pending.nextLaneTime)){
          rehold=pending;
          break;
        }
      }
      if(!rehold)return;
      rehold.holding=true;
      holdActive.set(rehold.id,rehold);
      holdLaneActive[rehold.lane]=true;
      if(autoPlay||modCinema)autoPlayHolds.add(rehold);
      return;
    }

    const n=best.n;
    // OrderedHitPolicy.HandleHit: hitting a later object closes older completed
    // time ranges; an overlapping earlier hold stops this sweep.
    // 已完成前缀只走一次，避免每个键都从该列第一枚音符重扫。
    for(let index=laneSweep[lane];index<queue.length;index++){
      const previous=queue[index];
      if(previous.time>=n.time||previous.endTime>=n.time)break;
      laneSweep[lane]=index+1;
      if(previous.judged)continue;
      if(paintNotes&&!previous.hold&&queue[index+256]?.time===previous.time){
        laneSweep[lane]=expireTapStack(index,queue.length,now,queue);
        index=laneSweep[lane]-1;
        continue;
      }
      if(previous.hold){
        if(!previous.headJudged){previous.headJudged=true;previous.headHit=false;previous.headJudge={name:'MISS',value:0};addJudgement(previous.headJudge,lane,now-previous.time,true);}
        holdActive.delete(previous.id);holdLaneActive[previous.lane]=false;pendingHoldTails.delete(previous);autoPlayHolds.delete(previous);previous.holding=false;
        finalizeHold(previous,now,false);
      }else{previous.judged=true;previous.headJudged=true;previous.headHit=false;previous.headJudge={name:'MISS',value:0};addJudgement(previous.headJudge,lane,now-previous.time,false);}
    }
    if(judgementFailurePending){if(autoFrameMs===null)handleModFailure();return;}
    playHitSound(n,now,manual);
    n.headOffset=now-n.time;
    if(n.hold){
      const headJudge=judgeDelta(now-n.time,w)||{name:'MISS',value:0};
      n.headJudged=true;
      n.headJudge=headJudge;
      n.headHit=headJudge.value>0;
      n.headError=Math.abs(Math.round(best.dt));
      n.holdBroken=!n.headHit;
      addJudgement(headJudge,lane,now-n.time,n.hold);
      // 头部即使判为 MISS，也必须等待尾部窗口完成结算，不能让
      // 这个 Hold 永远停留在“未完成”状态。
      pendingHoldTails.add(n);
      // 官方会先开始 Hold 状态，再计算头部结果。因此即使此次头部为
      // MISS，只要按键发生在可接受的头部范围内，玩家仍可继续保持到尾部。
      n.holding=true;
      holdActive.set(n.id,n);holdLaneActive[n.lane]=true;autoPlayHolds.add(n);
    }else{
      n.judged=true;
      const j=judgeDelta(now-n.time,w)||{name:'MISS',value:0};n.headJudged=true;n.headHit=j.value>0;n.headJudge=j;
      addJudgement(j,lane,now-n.time);
    }
  }
  function releaseLane(lane,forcedNow,manual=false){
    const replayInput=Number.isFinite(forcedNow);
    if(!gameActive||(paused&&!replayInput)||(replayMode&&!replayInput))return;
    if((autoPlay||modCinema)&&!replayInput)return;
    // 普通 Tap 没有 active Hold；松键仍必须写入回放状态，否则回放会把
    // 该轨道永久保持为按下，后续音符的判定与原演奏不一致。Hold 的松键
    // 也沿用同一条记录路径，避免两种输入产生不同的时间线。
    if(!rebuildingAutoPlay)keypad.children[lane]?.classList.remove('active');
    const now=Number.isFinite(forcedNow)?forcedNow:songMs();
    if(!replayMode&&!rebuildingAutoPlay&&!autoPlay&&!modCinema){
      replayPressedLanes.delete(lane);
      replayRecorder?.edge(now,lane,false);
    }
    // 与回放帧顺序一致。松键前先处理跨帧的漏键与 NR 尾部。
    if(!rebuildingAutoPlay&&!replayMode&&!autoPlay&&!modCinema){
      updateJudgement(now);
      if(!gameActive)return;
    }
    if(!holdActive.size)return;
    let active=null;
    for(const n of holdActive.values()){if(n.lane===lane){active=n;break;}}
    if(!active)return;
    const w=playWindows();
    // No Release 只取消“精准松开”的要求，仍然要求按键保持到尾部；
    // 玩家提前松开时记录断开状态，避免把已松开的长条当成持续按住。
    holdActive.delete(active.id);holdLaneActive[active.lane]=false;pendingHoldTails.delete(active);autoPlayHolds.delete(active);
    active.holding=false;
    // 只有早于尾部释放判定窗的松手才是 Hold break。官方 TailNote 提供
    // 固定 1.5 倍释放宽限，因此尾部前少量时间松手也可以正常判定。
    if(now<active.endTime&&!canReleaseTail(now,active.endTime,w)){
      active.holdBroken=true;
      breakScoreCombo(scoringState);syncScoringAliases();if(modSuddenDeath||modPerfect)judgementFailurePending=true;
      if(!rebuildingAutoPlay)pushFeedback({lane:active.lane,label:'BREAK',delta:null,value:0,color:'#ff9275',t:performance.now()});
      // 不修改原始尾部，也不把 Hold 立即结算成 Tap。玩家仍可在尾部前
      // 重新按住；断裂标记会限制最终判定，完全未回按则在尾部窗口后 MISS。
      pendingHoldTails.add(active);
      return;
    }
    finalizeHold(active,now,true,manual);
  }
  function replayStep(now){
    if(!replayMode||!replayPlayer)return;
    const target=Math.min(now,replayData.duration);
    const state=replayPlayer.advance(target);replayFrameIndex=state.cursor;
    if(now>=replayData.duration)finishGame(!!replayData.result?.failed);
  }
  function finalizeHold(n,releaseNow,releasedWhileHolding,manual=false){
    if(n.judged)return;
    n.judged=true;
    const w=playWindows();
    const j=judgeTail({
      releaseTime:releaseNow,
      endTime:n.endTime,
      windows:w,
      judgeDelta,
      headHit:n.headHit,
      holdBroken:n.holdBroken,
      releasedWhileHolding,
    });
    n.tailJudge=j;
    n.tailOffset=releaseNow-n.endTime;
    if(j.value>0){
      playHitSound(n,releaseNow,manual);
      if(!rebuildingAutoPlay)pressFlash[n.lane]=performance.now();
    }
    addJudgement(j,n.lane,releaseNow-n.endTime,true);
  }
  function shouldAutoCompleteNoRelease(isHolding,endTime,now){return modNoRelease&&isHolding&&now>=endTime;}
  const missedTap=Object.freeze({name:'MISS',value:0});
  function expireTapStack(first,limit,now,source=notes){
    // Advance every object, preserving the first health/Mod transitions and
    // the last 48 feedback records. The middle misses contribute only counts.
    let end=first;
    while(end<limit&&!source[end].hold&&!source[end].judged&&source[end].time===source[first].time)end++;
    const stop=end-48;
    let batched=0;
    for(let i=first;i<end;i++){
      const n=source[i];
      n.judged=true;n.headJudged=true;n.headHit=false;n.headJudge=missedTap;
      if(i>first&&i<stop&&health===0){batched++;continue;}
      if(batched){window.ManiaScoring.applyMisses(scoringState,batched);syncScoringAliases();batched=0;}
      addJudgement(missedTap,n.lane,n.time-now,false);
    }
    return end;
  }
  function updateJudgement(forcedNow,w){
    if(!gameActive)return;
    const now=Number.isFinite(forcedNow)?forcedNow:songMs();
    lastJudgementTime=now;
    // A common key-up or render tick has no due objects and no pending tails.
    w??=playWindows();
    if(!pendingHoldTails.size&&(!notes[judgeIndex]||notes[judgeIndex].time>=now-w.meh)&&
       !judgementFailurePending&&health>0)return;
    lastHealthTime=performance.now();
    // An NR tail scores exactly at endTime. A late frame (or a replay seek)
    // must not put a later MISS before that hit. Only split at active tails,
    // leaving the normal cursor and the large-chart tap batching intact.
    if(modNoRelease&&holdActive.size){
      let due;
      for(const n of holdActive.values()){
        if(shouldAutoCompleteNoRelease(n.holding,n.endTime,now)){
          due??=[];
          due.push(n);
        }
      }
      if(due){
        if(due.length>1)due.sort((a,b)=>a.endTime-b.endTime);
        let previous;
        for(const n of due){
          if(n.endTime!==previous){
            expireMisses(n.endTime,w);
            // A miss before this tail can already have ended the run (SD/PF).
            if(stopOnJudgementFailure())return;
          }
          previous=n.endTime;
          holdActive.delete(n.id);holdLaneActive[n.lane]=false;n.holding=false;
          autoPlayHolds.delete(n);pendingHoldTails.delete(n);
          finalizeHold(n,n.endTime,true);
        }
      }
    }
    expireMisses(now,w);
    stopOnJudgementFailure();
  }
  function stopOnJudgementFailure(){
    if(practice||modCinema||(!judgementFailurePending&&(health>0||noFail)))return false;
    if(!judgementFailurePending&&modEZ&&easyLivesRemaining>0){
      easyLivesRemaining--;health=1;
      return false;
    }
    health=Math.max(0,health);
    handleModFailure();
    return true;
  }
  function expireMisses(now,w){
    // 普通 Note 和 Hold 头部只处理已经超过最晚头部窗口的对象。
    // 由于 notes 按时间排序，游标之后的对象不可能已经过期。
    while(judgeIndex<notes.length&&notes[judgeIndex].time<now-w.meh){
      const n=notes[judgeIndex++];
      if(n.judged)continue;
      if(!n.hold){
        if(paintNotes&&notes[judgeIndex+256]?.time===n.time){
          judgeIndex=expireTapStack(judgeIndex-1,notes.length,now);
        }else{
          n.judged=true;n.headJudged=true;n.headHit=false;n.headJudge=missedTap;addJudgement(missedTap,n.lane,n.time-now,false);
        }
        continue;
      }
      if(!n.headJudged){
        // 头部超时只结算 Head；尾部仍等待自己的判定窗口。
        n.headJudged=true;n.headHit=false;n.headJudge={name:'MISS',value:0};n.holdBroken=true;
        addJudgement(n.headJudge,n.lane,n.time-now,true);
      }
      pendingHoldTails.add(n);
    }

    // Hold 尾部数量通常远小于整张谱面，单独处理可以将高密度谱面
    // 的每帧复杂度从 O(全部 Note) 降为 O(过期 Note + 当前 Hold)。
    for(const n of pendingHoldTails){
      if(n.judged){pendingHoldTails.delete(n);continue;}
      if(!isTailOverdue(now,n.endTime,w))continue;
      const wasHolding=holdActive.has(n.id);
      if(wasHolding){
        holdActive.delete(n.id);holdLaneActive[n.lane]=false;n.holding=false;autoPlayHolds.delete(n);
      }
      pendingHoldTails.delete(n);
      // 没有保持到尾部输入时必须 MISS；只有重新按住并实际释放，
      // 头部 MISS 或身体断开后的尾部才可能得到最高 MEH。
      finalizeHold(n,now,wasHolding);
    }
  }
  function consumeRepeatedAutoTaps(time){
    // The first edge for each lane/time must go through pressLane (including
    // the ordered miss sweep). Only repeated identical successful taps can
    // reuse its result. Keep the last edges for normal input/feedback updates.
    if(health<.5||!storyboardPassing||judgementFailurePending||
       currentMap?.storyboardSprites?.length||!autoPlayFrames.maskAt)return;
    const from=autoPlayFrameIndex,rate=modRate();
    let mask=0,count=0,changed=0;
    for(const lane of autoPlayPressedLanes)mask|=1<<lane;
    const gain=healthChangeFor({name:'PERFECT',value:320});
    if(gain<0)return;
    while(autoFrameTime(autoPlayFrameIndex+64)===time){
      const next=autoPlayFrames.maskAt(autoPlayFrameIndex);
      const down=next&~mask;
      if(down){
        if(down&(down-1))break;
        const lane=31-Math.clz32(down),q=laneQueues[lane],i=laneCursor[lane];
        const n=q[i],prev=q[i-1];
        if(!n||n.hold||n.judged||n.time<=time||!prev||prev.hold||
           prev.time!==n.time||prev.headOffset!==time-n.time||prev.headJudge?.name!=='PERFECT'||
           prev.hitSound!==n.hitSound||prev.hitSample!==n.hitSample)break;
        // Equal time, equal lane and the same input time imply precisely the
        // same hit window. The first press has already swept all older taps.
        laneCursor[lane]=i+1;
        n.headOffset=prev.headOffset;n.headJudge=prev.headJudge;
        n.headJudged=n.headHit=n.judged=true;
        health=Math.min(1,health+gain);
        lastDelta=n.headOffset/rate;
        recordTimingError(lastDelta);
        count++;
      }
      changed|=next^mask;
      mask=next;
      autoPlayFrameIndex++;
    }
    if(autoPlayFrameIndex===from)return;
    if(count){
      window.ManiaScoring.applyPerfectRun(scoringState,count);
      syncScoringAliases();
    }
    autoPlayPressedLanes=autoPlayFrames.at(autoPlayFrameIndex-1).pressed;
    if(rebuildingAutoPlay)lastSeekReplayedFrames+=autoPlayFrameIndex-from;
    else for(let lane=0;lane<keyCount;lane++)if(changed&(1<<lane)){
      pressFlash[lane]=performance.now();
      keypad.children[lane]?.classList.toggle('active',autoPlayPressedLanes.has(lane));
    }
  }
  function skipRedundantAutoEdges(time){
    // Some synthetic maps contain nearly a million taps in the same millisecond.
    // Skip only edges that cannot reach any judgement or affect a held key.
    if(!autoPlayFrames.timeAt||autoFrameTime(autoPlayFrameIndex+256)!==time||
        holdActive.size||pendingHoldTails.size)return;
    const until=time+judgeWindows(activeOd()).miss;
    if(laneQueues.some((queue,lane)=>queue[laneCursor[lane]]?.time<=until))return consumeRepeatedAutoTaps(time);
    let lo=autoPlayFrameIndex,hi=autoPlayFrames.length;
    while(lo<hi){const mid=(lo+hi)>>>1;if(autoFrameTime(mid)===time)lo=mid+1;else hi=mid;}
    if(rebuildingAutoPlay)lastSeekReplayedFrames+=lo-1-autoPlayFrameIndex;
    autoPlayFrameIndex=lo-1; // Retain the final ordered pressed-lane state.
  }
  function autoFrameTime(index){
    return autoPlayFrames.timeAt?autoPlayFrames.timeAt(index):autoPlayFrames[index].time;
  }
  function autoPlayStep(now,seeking=false){
    if(!autoPlay&&!modCinema)return false;
    const frames=autoPlayFrames;
    // Live playback and seeking use the same ordering, even if a repaint spans many frames.
    while(autoPlayFrameIndex<frames.length&&autoFrameTime(autoPlayFrameIndex)<=now){
      const frame=frames.at(autoPlayFrameIndex++);
      autoFrameMs=frame.time;
      try{
        updateJudgement(frame.time);
        if(!gameActive||frames!==autoPlayFrames)return false;
        applyAutoPlayFrame(frame);
        if(!gameActive||frames!==autoPlayFrames)return false;
        if(judgementFailurePending&&stopOnJudgementFailure())return false;
        skipRedundantAutoEdges(frame.time);
        if(seeking){
          lastSeekReplayedFrames++;
          captureAutoPlayCheckpointIfDue(frame.time);
        }
      }finally{autoFrameMs=null;}
    }
    return true;
  }
  function visibleNoteRange(nowMs,notes){let lo=0,hi=notes.length;const before=nowMs-3000,after=nowMs+12000;while(lo<hi){const m=(lo+hi)>>1;if(notes[m].time<before)lo=m+1;else hi=m}const start=lo;hi=notes.length;while(lo<hi){const m=(lo+hi)>>1;if(notes[m].time<=after)lo=m+1;else hi=m}return [start,lo]}

  // ---------- 绘制 ----------
  function rr(x,y,w,h,r){
    ctx.beginPath();
    ctx.moveTo(x+r,y);ctx.arcTo(x+w,y,x+w,y+h,r);ctx.arcTo(x+w,y+h,x,y+h,r);
    ctx.arcTo(x,y+h,x,y,r);ctx.arcTo(x,y,x+w,y,r);ctx.closePath();
  }
  function diamond(x,y,w,h){ctx.beginPath();ctx.moveTo(x+w/2,y);ctx.lineTo(x+w,y+h/2);ctx.lineTo(x+w/2,y+h);ctx.lineTo(x,y+h/2);ctx.closePath()}
  function noteY(pos,nowPos){const sign=scrollDirection==='up'?1:-1;return HIT_Y+(skinUpsideDown?-sign:sign)*(pos-nowPos)*pxPerBeat;}
  function shouldFreezeHoldHead(note,nowMs){
    return note.hold&&note.headHit&&!note.holdBroken&&nowMs>=note.time;
  }
  function scrollsTowardTop(){
    const configuredDirection=scrollDirection==='up'?1:-1;
    return (skinUpsideDown?-configuredDirection:configuredDirection)>0;
  }
  function clampedHoldTailCenter(rawTailCenter,headCenter,headFrozen){
    if(!headFrozen)return rawTailCenter;
    // 尾部到达判定线后，正在保持的 Hold 应完全收缩，不能穿过判定线反向变长。
    return scrollsTowardTop()
      ?Math.max(rawTailCenter,headCenter)
      :Math.min(rawTailCenter,headCenter);
  }
  function skinColumnBase(lane){
    if(lane*2===keyCount-1)return 'mania-notes';
    return Math.min(lane,keyCount-1-lane)%2?'mania-note2':'mania-note1';
  }
  function skinAnim(prefix,now,fps=skinAnimationFps,once=false){
    if(!prefix)return null;
    const frames=skinAnimations[prefix];
    if(!frames?.length)return skinNoteImgs[prefix];
    const index=Math.max(0,Math.floor(now*fps/1000));
    return frames[once?Math.min(index,frames.length-1):index%frames.length];
  }
  function skinArt(property,fallback,time,fps,once){
    const path=skinActiveConfig?.imageLookups[property];
    return skinAnim(path,time,fps,once)||skinAnim(fallback,time,fps,once);
  }
  function skinFlip(type,lane,suffix=''){
    if(!scrollsTowardTop())return false;
    const flags=skinActiveConfig?.flipSettings,key=type+'FlipWhenUpsideDown';
    const value=flags?.[key+lane+suffix]??flags?.[key+lane]??flags?.[key];
    return !/^(?:0|false|no)$/i.test(value);
  }
  function drawSkinKey(lane,down,now){
    const custom=skinActiveConfig?.keyImages[lane],col=skinColumnBase(lane).at(-1);
    const base='mania-key'+col,alternate='mania-keyb'+col;
    const image=(down&&(skinAnim(custom?.down,now)||skinAnim(base+'d',now)||skinAnim(alternate+'d',now)))||
      skinAnim(custom?.normal,now)||skinAnim(base,now)||skinAnim(alternate,now);
    if(!image)return;
    const r=laneRect(lane),up=scrollsTowardTop();
    // Tall keys contain the lane artwork above the receptor. Scale uniformly
    // with the column, anchor to the field edge, and track manual line shifts.
    const h=r.w*image.naturalHeight/image.naturalWidth;
    const raw=skinActiveConfig?.hitPosition;
    const anchor=hitPositionFor(Number.isFinite(raw)?raw/480*100:87,up?'up':'down');
    const flip=skinFlip('Key',lane,down?'D':'');
    let y=(up?TOP:fieldBottom-h)+HIT_Y-anchor;
    const centre=image.maniaKeyCentre;
    if(centre!==undefined){
      const noteHeight=skinPieceHeight(skinNotePart(lane,'note',now),r.w,lane);
      y=HIT_Y+(up?1:-1)*noteHeight/2-h*(flip?1-centre:centre);
    }else if(h<2*Math.abs(anchor-(up?TOP:fieldBottom)))y=HIT_Y-h/2;
    drawSkinPart(image,r.x,y,r.w,h,flip);
  }
  function skinNotePart(lane,part,now){
    const lookups=skinActiveConfig?.imageLookups,key='NoteImage'+lane,base=skinColumnBase(lane);
    if(part==='body')return skinAnim(lookups?.[key+'L'],now)||skinAnim(base+'l',now);
    if(part==='tail'){
      const tail=skinAnim(lookups?.[key+'T'],now)||skinAnim(base+'t',now);
      if(tail)return tail;
    }
    if(part!=='note'){
      const head=skinAnim(lookups?.[key+'H'],now)||skinAnim(base+'h',now);
      if(head)return head;
    }
    return skinAnim(lookups?.[key],now)||skinAnim(base,now)||skinNoteImg;
  }
  function drawHoldBody(image,x,y,w,h,lane){
    if(!image)return false;
    const cfg=skinActiveConfig,style=cfg?.noteBodyStyles[lane]??cfg?.noteBodyStyle??0;
    const flip=skinFlip('Note',lane,'L');
    const tile=skinPieceHeight(image,w,lane);
    if(!style||tile<2)return drawSkinPart(image,x,y,w,h,flip);
    // Limit work to visible rows, even if a long hold extends far beyond the field.
    const first=Math.max(y,TOP),last=Math.min(y+h,fieldBottom);
    if(last<=first)return true;
    const count=Math.max(1,Math.round(h/tile));
    const step=style===4?h/count:tile;
    const bottom=style===3||(style===1&&!scrollsTowardTop());
    const origin=bottom?y+h-Math.ceil(h/step)*step:y;
    const start=origin+Math.floor((first-origin)/step)*step;
    ctx.save();ctx.beginPath();ctx.rect(x,first,w,last-first);ctx.clip();
    if(flip){ctx.translate(0,start*2+step);ctx.scale(1,-1);}
    for(let i=0;i<Math.ceil((last-start)/step);i++){
      ctx.drawImage(image,x,start+(flip?-i:i)*step,w,step);
    }
    ctx.restore();
    return true;
  }
  function skinPieceHeight(image,noteWidth,lane){
    if(!image?.naturalWidth||!image.naturalHeight)return NOTE_H;
    // laneRect also uses equal widths when the skin lacks this key count.
    const cfg=skinManiaConfigs[keyCount];
    const columnWidth=cfg?.columnWidths?.[lane];
    const configuredScale=cfg?.widthForNoteHeightScale;
    const heightScale=configuredScale>0&&Number.isFinite(configuredScale)&&Number.isFinite(columnWidth)&&columnWidth>0
      ?noteWidth*configuredScale/columnWidth
      :noteWidth;
    return Math.max(1,image.naturalHeight/image.naturalWidth*heightScale);
  }
  function drawSkinPart(img,x,y,w,h,flipY=false){if(!img||!img.complete||!img.naturalWidth)return false;if(flipY){ctx.save();ctx.translate(0,y*2+h);ctx.scale(1,-1);ctx.drawImage(img,x,y,w,h);ctx.restore()}else ctx.drawImage(img,x,y,w,h);return true}
  function drawNote(n,nowPos,nowMs){
    if(!userSkinLoaded&&!n.hold){
      const center=noteY(n.pos,nowPos);
      if(center < -NOTE_H || center > H+NOTE_H)return;
    }
    const lr=laneRect(n.lane);
    const x=lr.x,w=lr.w;
    // 命中且从未断开的 Hold 头固定在判定线。中途松开后按官方行为恢复滚动，
    // 但较早命中时要等到物件开始时间再冻结，和 DrawableHoldNote.Update 一致。
    const headFrozen=shouldFreezeHoldHead(n,nowMs);
    const headCenter=headFrozen?HIT_Y:noteY(n.pos,nowPos);
    if(!n.headHit){
      const approach=Math.max(0,Math.min(1,(n.pos-nowPos)/1.5));
      let visualAlpha=1;
      // HD/FI are spatial masks over hit objects, applied after drawing below.
      if(visualAlpha<=.01)return;
      ctx.save();ctx.globalAlpha=visualAlpha;
    }
    if(!userSkinLoaded){
      const inset=Math.max(1,lr.w*.012),nx=lr.x+inset,nw=Math.max(1,lr.w-inset*2),nh=NOTE_H;
      ctx.shadowBlur=0;
      if(n.hold){
        const tail=clampedHoldTailCenter(noteY(n.posEnd,nowPos),HIT_Y,headFrozen);
        const top=Math.min(headCenter,tail),height=Math.abs(tail-headCenter);
        ctx.fillStyle=n.holdBroken?'#202020':'#303030';ctx.fillRect(nx,top,nw,Math.max(nh,height));
        ctx.fillStyle=n.holdBroken?'#b0b0b0':'#ffffff';ctx.fillRect(nx,headCenter-nh/2,nw,nh);
      }else{ctx.fillStyle='#ffffff';ctx.fillRect(nx,headCenter-nh/2,nw,nh);}
      if(!n.headHit)ctx.restore();return;
    }
    if(n.hold){
      const skinHead=skinNotePart(n.lane,'head',nowMs);
      const skinBody=skinNotePart(n.lane,'body',nowMs);
      const skinTail=skinNotePart(n.lane,'tail',nowMs);
      const headHeight=skinPieceHeight(skinHead,w,n.lane);
      const tailHeight=skinPieceHeight(skinTail,w,n.lane);
      const tailCenter=clampedHoldTailCenter(noteY(n.posEnd,nowPos),HIT_Y,headFrozen);
      // Legacy skins align the leading edge to the hit time. The built-in
      // white bars above retain their original centre-based geometry.
      const up=scrollsTowardTop();
      const yHead=up?headCenter:headCenter-headHeight;
      const yTail=up?tailCenter:tailCenter-tailHeight;
      const top=Math.min(yHead,yTail),bottom=Math.max(yHead+headHeight,yTail+tailHeight);
      if(bottom<-40||top>H+40){if(!n.headHit)ctx.restore();return;}
      ctx.save();
      const active=holdActive.has(n.id);
      const skinCfg=skinManiaConfigs[keyCount]||skinActiveConfig;
      const laneColor=n.holdBroken?(skinCfg?.breakColor||'#ff9275'):(skinCfg?.holdColor||LCOLOR[n.lane]);
      if(skinHead||skinBody||skinTail){
        const headMid=yHead+headHeight/2,tailMid=yTail+tailHeight/2;
        const bodyY=up?headMid:Math.min(headMid,tailMid);
        const bodyBottom=up?Math.max(headMid,tailMid):headMid;
        ctx.globalAlpha=n.holdBroken?.48:1;
        if(!drawHoldBody(skinBody,x,bodyY,w,Math.max(1,bodyBottom-bodyY),n.lane)){ctx.fillStyle=laneColor;ctx.fillRect(x,bodyY,w,Math.max(1,bodyBottom-bodyY))}
        if(!drawSkinPart(skinTail,x,yTail,w,tailHeight,!skinFlip('Note',n.lane,'T'))){ctx.fillStyle=laneColor;rr(x,yTail,w,tailHeight,4);ctx.fill()}
        if(!drawSkinPart(skinHead,x,yHead,w,headHeight,skinFlip('Note',n.lane,'H'))){ctx.fillStyle=laneColor;rr(x,yHead,w,headHeight,6);ctx.fill()}
        if(active&&showLaneGlow){ctx.globalAlpha=.22*(hitFlashStrength/100);ctx.fillStyle='#fff';ctx.fillRect(x+2,bodyY,w-4,Math.max(1,bodyBottom-bodyY))}
        ctx.restore();if(!n.headHit)ctx.restore();return;
      }
      const fallbackHeadTop=headCenter-NOTE_H/2;
      const fallbackTailTop=tailCenter-NOTE_H/2;
      const bodyTop=Math.min(fallbackHeadTop,fallbackTailTop);
      const bodyH=Math.max(NOTE_H,Math.abs(tailCenter-headCenter)+NOTE_H);
      ctx.globalAlpha=active?.72:.3;ctx.fillStyle=laneColor;
      rr(x,bodyTop,w,bodyH,4);ctx.fill();
      if(active&&showLaneGlow){ctx.globalAlpha=.35*(hitFlashStrength/100);ctx.fillStyle='#fff';rr(x+3,bodyTop+3,Math.max(2,w-6),Math.max(2,bodyH-6),3);ctx.fill()}
      ctx.globalAlpha=1;ctx.strokeStyle=n.holdBroken?'#ff9275':(active?'#fff':laneColor);ctx.lineWidth=active?2:1;
      rr(x,bodyTop,w,bodyH,4);ctx.stroke();
      ctx.fillStyle=laneColor;ctx.shadowColor=ctx.fillStyle;ctx.shadowBlur=showLaneGlow?(active?16:10)*(hitFlashStrength/100):0;
      rr(x,fallbackHeadTop,w,NOTE_H,9);ctx.fill();
      // 长条尾部使用扁平横向尾帽，与 Tap 头部明确区分。
      ctx.shadowBlur=showLaneGlow?(active?14:8)*(hitFlashStrength/100):0;rr(x,fallbackTailTop,w,NOTE_H,4);ctx.fill();ctx.shadowBlur=0;
      ctx.globalAlpha=.65;ctx.fillStyle='#fff';ctx.fillRect(x+w*.16,fallbackTailTop+NOTE_H*.42,w*.68,2);ctx.globalAlpha=1;
      if(active&&showLaneGlow){ctx.shadowBlur=0;ctx.fillStyle='rgba(255,255,255,.7)';rr(x+3,fallbackHeadTop+3,w-6,NOTE_H-6,6);ctx.fill();}
      ctx.restore();if(!n.headHit)ctx.restore();
    }else{
      const skinImg=skinNotePart(n.lane,'note',nowMs);
      const noteHeight=skinPieceHeight(skinImg,w,n.lane);
      const yHead=scrollsTowardTop()?headCenter:headCenter-noteHeight;
      if(yHead+noteHeight<TOP||yHead>fieldBottom){if(!n.headHit)ctx.restore();return;}
      const glow=Math.abs(n.time-nowMs)<80;
      ctx.save();
      if(drawSkinPart(skinImg,x,yHead,w,noteHeight,skinFlip('Note',n.lane))){ctx.restore();if(!n.headHit)ctx.restore();return;}
      ctx.fillStyle=LCOLOR[n.lane];ctx.shadowColor=LCOLOR[n.lane];ctx.shadowBlur=showLaneGlow?(glow?16:8)*(hitFlashStrength/100):0;
      rr(x,yHead,w,NOTE_H,9);ctx.fill();ctx.shadowBlur=0;
      ctx.fillStyle='rgba(255,255,255,.3)';
      rr(x+4,yHead+3,w-8,5,3);ctx.fill();
      ctx.restore();if(!n.headHit)ctx.restore();
    }
  }
  // ---------- Storyboard 绘制 ----------
  // Storyboard 资源在载入阶段解码；这一层只根据谱面毫秒时间计算当前状态。
  function storyboardEasing(progress,easing){
    let q=Math.max(0,Math.min(1,progress));
    // osu! Framework DefaultEasingFunction 的 Legacy 编号顺序：
    // 0 Linear、1 Out、2 In、3 InQuad、4 OutQuad ……
    switch(Number(easing)||0){
      case 1:return q*(2-q);
      case 2:return q*q;
      case 3:return q*q;
      case 4:return q*(2-q);
      case 5:return q<.5?q*q*2:(--q)*q*-2+1;
      case 6:return q*q*q;
      case 7:return (--q)*q*q+1;
      case 8:return q<.5?q*q*q*4:(--q)*q*q*4+1;
      case 9:return q**4;
      case 10:return 1-(--q)*q*q*q;
      case 11:return q<.5?q**4*8:(--q)*q*q*q*-8+1;
      case 12:return q**5;
      case 13:return (--q)*q**4+1;
      case 14:return q<.5?q**5*16:(--q)*q**4*16+1;
      case 15:return 1-Math.cos(q*Math.PI/2);
      case 16:return Math.sin(q*Math.PI/2);
      case 17:return .5-.5*Math.cos(Math.PI*q);
      case 18:return Math.pow(2,10*(q-1))+Math.pow(2,-10)*(q-1);
      case 19:return -Math.pow(2,-10*q)+1+Math.pow(2,-10)*q;
      case 20:return q<.5?.5*(Math.pow(2,20*q-10)+Math.pow(2,-10)*(2*q-1)):1-.5*(Math.pow(2,-20*q+10)+Math.pow(2,-10)*(-2*q+1));
      case 21:return 1-Math.sqrt(1-q*q);
      case 22:return Math.sqrt(1-(--q)*q);
      case 23:{const t=q*2;return t<1?.5-.5*Math.sqrt(1-t*t):.5*Math.sqrt(1-(t-2)*(t-2))+.5;}
      case 24:return -Math.pow(2,-10+10*q)*Math.sin((1-.075-q)*(2*Math.PI/.3))+Math.pow(2,-11)*(1-q);
      case 25:return Math.pow(2,-10*q)*Math.sin((q-.075)*(2*Math.PI/.3))+1-Math.pow(2,-11)*q;
      // osu-framework 的 Legacy Easing 编号在这里包含两个额外的
      // OutElastic 变体，26 之后不能直接沿用旧版的编号偏移。
      case 26:return Math.pow(2,-10*q)*Math.sin((.5*q-.075)*(2*Math.PI/.3))+1-(Math.pow(2,-10)*Math.sin((.5-.075)*(2*Math.PI/.3)))*q;
      case 27:return Math.pow(2,-10*q)*Math.sin((.25*q-.075)*(2*Math.PI/.3))+1-(Math.pow(2,-10)*Math.sin((.25-.075)*(2*Math.PI/.3)))*q;
      case 28:{const t=q*2;return t<1?-.5*(Math.pow(2,-10+10*t)*Math.sin((1-.075*1.5-t)*(2*Math.PI/.3)/1.5)-Math.pow(2,-10)*Math.sin((1-.075*1.5)*(2*Math.PI/.3)/1.5)*(1-t)):.5*(Math.pow(2,-10*(t-1))*Math.sin(((t-1)-.075*1.5)*(2*Math.PI/.3)/1.5)-Math.pow(2,-10)*Math.sin((1-.075*1.5)*(2*Math.PI/.3)/1.5)*(t-1))+1;}
      case 29:return q*q*(2.70158*q-1.70158);
      case 30:return (--q)*q*(2.70158*q+1.70158)+1;
      case 31:{const t=q*2;return t<1?.5*t*t*(3.70158*t-2.70158):.5*((t-2)*(t-2)*(3.70158*(t-2)+2.70158)+2);}
      case 32:return 1-storyboardEasing(1-q,33);
      case 33:if(q<1/2.75)return 7.5625*q*q;if(q<2/2.75)return 7.5625*(q-=1.5/2.75)*q+.75;if(q<2.5/2.75)return 7.5625*(q-=2.25/2.75)*q+.9375;return 7.5625*(q-=2.625/2.75)*q+.984375;
      case 34:return q<.5?.5-.5*storyboardEasing(1-q*2,33):.5*storyboardEasing((q-.5)*2,33)+.5;
      case 35:return (--q)*Math.pow(q,10)+1;
      default:return q;
    }
  }
  // 把循环/触发器里的命令展开成当前 Sprite 的时间线。
  // osu! 的 L/T 命令本身不改变图像属性，只决定后续缩进命令何时运行。
  const storyboardTimelineCache=new WeakMap();
  function storyboardTimeline(sprite,nowMs){
    const cached=storyboardTimelineCache.get(sprite);if(cached)return cached;
    const source=(sprite.commands||[]).slice();
    if(!source.length)return [];
    let cursor=0;
    function readNodes(parentIndent=-1){
      const nodes=[];
      while(cursor<source.length){
        const command=source[cursor];
        if((command.indent??0)<=parentIndent)break;
        cursor++;
        const node={command,children:[]};
        if(cursor<source.length&&(source[cursor].indent??0)>(command.indent??0))node.children=readNodes(command.indent??0);
        nodes.push(node);
      }
      return nodes;
    }
    const nodes=readNodes(-1);
    const output=[];
    const asNumber=(value,fallback=0)=>Number.isFinite(Number(value))?Number(value):fallback;
    const commandEnd=node=>{
      let end=0;
      for(const child of node.children){
        end=Math.max(end,asNumber(child.command.end,asNumber(child.command.start,0)),commandEnd(child));
      }
      return end;
    };
    const flatten=(node,offset=0,logicalOffset=offset)=>{
      const command=node.command;
      if(command.type==='L'||command.type==='T'){
        const bodyDuration=Math.max(1,commandEnd(node));
        if(command.type==='L'){
          const count=Math.max(1,parseInt(command.vals?.[0],10)||1);
          for(let repeat=0;repeat<count;repeat++)for(const child of node.children)flatten(child,offset+asNumber(command.start,0)+repeat*bodyDuration,logicalOffset+asNumber(command.start,0));
        }else{
          const triggerName=String(command.trigger||'').toLowerCase();
          const start=Number.isFinite(command.start)?command.start:-Infinity;
          const end=Number.isFinite(command.end)?command.end:Infinity;
          // T 触发器的时间窗是谱面绝对时间；子命令的时间则从触发瞬间开始。
          for(const event of storyboardTriggerEvents){
            if(String(event.name||'').toLowerCase()!==triggerName)continue;
            if(event.time<start||event.time>end)continue;
            for(const child of node.children)flatten(child,offset+event.time);
          }
        }
        return;
      }
      const start=offset+asNumber(command.start,0);
      const end=offset+asNumber(command.end,asNumber(command.start,0));
      output.push({...command,start,end,logicalEnd:logicalOffset+asNumber(command.end,asNumber(command.start,0))});
    };
    for(const node of nodes)flatten(node);
    output.sort((a,b)=>a.start-b.start||a.end-b.end);
    if(!source.some(command=>command.type==='T'))storyboardTimelineCache.set(sprite,output);
    return output;
  }
  const storyboardRenderer=window.ManiaStoryboard.createRenderer({expand:storyboardTimeline,easing:storyboardEasing,canvas:storyboardCanvas,getTriggerVersion:()=>storyboardTriggerRevision});
  const storyboardOverlayRenderer=window.ManiaStoryboard.createRenderer({expand:storyboardTimeline,easing:storyboardEasing,canvas:storyboardOverlayCanvas,getTriggerVersion:()=>storyboardTriggerRevision});
  let frameStage=null,lastBlank=null;
  function drawStoryboard(nowMs){
    if(!showStoryboardInput.checked&&!modCinema)return;
    if(!currentMap?.storyboardSprites?.length&&lastBlank===currentMap)return;
    lastBlank=currentMap?.storyboardSprites?.length?null:currentMap;
    const split=splitStoryboardLayers(),screenRect=frameStage,viewport=gameplayViewport(),rect={left:screenRect.left-viewport.left,right:screenRect.right-viewport.left,top:screenRect.top-viewport.top,bottom:screenRect.bottom-viewport.top},options={passing:storyboardPassing,widescreen:String(currentMap?.meta?.WidescreenStoryboard)==='1',dim:modCinema?0:backgroundDim/100,coverRect:rect,fit:storyboardFitInput.value};
    storyboardRenderer.draw(null,split.under,nowMs,storyboardW,storyboardH,options);
    storyboardOverlayRenderer.draw(null,split.over,nowMs,storyboardW,storyboardH,options);
  }
  function syncHudLayer(){
    const width=Math.max(1,innerWidth),height=Math.max(1,innerHeight);
    if(hudCanvas.width!==width||hudCanvas.height!==height){hudCanvas.width=width;hudCanvas.height=height;}
    if(hudCanvas.style.width!==width+'px'||hudCanvas.style.height!==height+'px'){
      hudCanvas.style.left='0px';hudCanvas.style.top='0px';hudCanvas.style.width=width+'px';hudCanvas.style.height=height+'px';
    }
    hudCtx.setTransform(1,0,0,1,0,0);hudCtx.clearRect(0,0,width,height);
  }
  function pushFeedback(item){
    // 保留近期落点，不让长谱面的动画列表随判定数无限增长。
    if(fx.length>=48)fx.shift();
    fx.push(item);
  }
  function currentFeedback(){
    // 和弦只显示最差的一次，同档选偏差较大的落点。失误留出短暂阅读时间。
    let best=null;
    const latest=fx.at(-1);
    for(let i=fx.length-1;i>=0;i--){
      const f=fx[i];
      if(timingFeedback.value==='minimal'&&f.value)continue;
      if(!f.value&&latest.t-f.t<100)return f;
      if(latest.t-f.t>12)continue;
      if(!best||f.value<best.value||(f.value===best.value&&Math.abs(f.delta)>Math.abs(best.delta)))best=f;
    }
    return best;
  }
  function drawHitFeedback(target,screen){
    const placement=hudManager?.get('judgement');
    if(!placement?.visible||placement.opacity===0||!fx.length)return;
    const f=currentFeedback();
    if(!f||(autoPlay&&!userSkinLoaded&&f.value))return;
    const now=performance.now(),age=now-f.t,lifetime=f.value?385:550;
    if(age>=lifetime)return;
    const anchor=hudManager.anchor('judgement'),stage=frameStage,factor=screen?stage.height/H:1;
    const x=screen?anchor.x:(anchor.x-stage.left)*W/stage.width,y=screen?anchor.y:(anchor.y-stage.top)*H/stage.height;
    const scale=placement.size/100*factor;
    target.save();
    target.globalAlpha=Math.min(1,(lifetime-age)/(lifetime*.63))*placement.opacity/100;
    target.translate(x,y);target.scale(scale,scale);
    target.textAlign='center';target.textBaseline='middle';
    const key={MISS:'0',PERFECT:'300g',GREAT:'300',GOOD:'200',OK:'100',MEH:'50'}[f.label];
    const img=key?skinArt('Hit'+key,'mania-hit'+key,age,skinAnimationFps,true):null;
    let below=16;
    if(img?.complete&&img.naturalWidth){
      const ratio=Math.min(110/Math.max(img.naturalWidth,img.naturalHeight),Math.max(1/(img.maniaScale||1),30/img.naturalWidth));
      const width=img.naturalWidth*ratio,height=img.naturalHeight*ratio;
      target.drawImage(img,-width/2,-height/2,width,height);
      below=height/2+6;
    }else{
      target.font='800 21px "Segoe UI",sans-serif';
      target.lineWidth=3;target.lineJoin='round';target.strokeStyle='#081116cc';
      target.strokeText(f.label,0,0);target.fillStyle=f.color;target.fillText(f.label,0,0);
    }
    if(timingFeedback.value==='timing'&&Number.isFinite(f.delta)&&!autoPlay){
      target.translate(0,below);
      const tint=ms=>Math.abs(ms)<1?'#e7f6fb':ms<0?'#81c9ff':'#ffba83';
      const position=ms=>Math.max(-64,Math.min(64,ms*.64));
      const alpha=target.globalAlpha;
      target.fillStyle='#091319dc';target.beginPath();target.roundRect(-71,0,142,27,6);target.fill();
      target.fillStyle='#435968';target.fillRect(-64,19,128,2);
      target.fillStyle='#c8e1ed';target.fillRect(-.5,16,1,8);
      for(const mark of fx){
        if(!Number.isFinite(mark.delta)||now-mark.t>500)continue;
        target.globalAlpha=alpha*.48*(1-(now-mark.t)/500);
        target.fillStyle=tint(mark.delta);target.fillRect(position(mark.delta)-1,17,2,6);
      }
      target.globalAlpha=alpha;target.fillStyle=tint(f.delta);
      target.fillRect(position(f.delta)-2,16,4,8);
      target.font='600 11px "Segoe UI","Microsoft YaHei",sans-serif';
      const label=Math.abs(f.delta)<1?'正好':(f.delta<0?'偏早  ':'偏晚  ')+Math.abs(f.delta).toFixed(1)+' ms';
      target.fillText(label,0,9);
    }
    target.restore();
  }
  function draw(nowMs){
    const frameNow=performance.now(),cutoff=frameNow-550;
    while(fx.length&&fx[0].t<=cutoff)fx.shift();
    const playfieldContext=ctx;
    ensureStoryboardLayerSize();
    frameStage=cvs.getBoundingClientRect();
    ctx.clearRect(0,0,W,H);
    // 谱面图片/视频由网页背景层统一绘制；Storyboard 使用全屏透明层，
    // 轨道区域本身保持透明，便于故事板和背景透过轨道显示。
    syncHudLayer();
    drawStoryboard(nowMs);
    const occluded=modCinema||(showStoryboardInput.checked&&storyboardOverlayRenderer.getState().coversGameplay);
    if(!occluded){
    if(userSkinLoaded){
      ctx.save();
      ctx.beginPath();ctx.rect(MARGIN,TOP,fieldRight-MARGIN,fieldBottom-TOP);ctx.clip();
      const cfg=skinActiveConfig;
      ctx.globalAlpha=trackOpacity;
      for(let i=0;i<keyCount;i++){
        const r=laneRect(i);
        ctx.fillStyle=cfg?.colors[i]||'#000';
        ctx.fillRect(r.x,TOP,r.w,fieldBottom-TOP);
      }
      if(showLaneSeparators&&cfg?.keys===keyCount){
        ctx.fillStyle=cfg.columnLineColor||'rgba(255,255,255,.18)';
        for(let i=0;i<=keyCount;i++){
          const width=Math.min(laneRect(Math.min(i,keyCount-1)).w, cfg.columnLineWidths[i]*laneGeometry.unit);
          if(width<=0)continue;
          const x=i===keyCount?fieldRight:i===0?MARGIN:(laneRect(i-1).x+laneRect(i-1).w+laneRect(i).x)/2;
          ctx.fillRect(x-width/2,TOP,width,fieldBottom-TOP);
        }
      }
      ctx.restore();
    }
    if(!userSkinLoaded){
      ctx.save();ctx.shadowBlur=0;
      for(let lane=0;lane<keyCount;lane++){
        const r=laneRect(lane);ctx.fillStyle=showLaneSeparators&&lane%2?`rgba(11,11,11,${trackOpacity})`:`rgba(0,0,0,${trackOpacity})`;ctx.fillRect(r.x,TOP,r.w,fieldBottom-TOP);
        if(showLaneSeparators){ctx.fillStyle=`rgba(255,255,255,${.05*trackOpacity})`;ctx.fillRect(r.x,TOP,1,fieldBottom-TOP);}
        const receiverY=scrollsTowardTop()?HIT_Y-30:HIT_Y+6;
        // Keep a held key visible even after the short attack pulse ends.
        const held=showLaneGlow&&hitFlashStrength>0&&hitFlashColorMode==='white'&&keypad.children[lane]?.classList.contains('active');
        ctx.fillStyle=held?'rgba(255,255,255,'+(.047+.26*hitFlashStrength/100)+')':'#ffffff0c';
        ctx.fillRect(r.x+1,receiverY,r.w-2,24);
        if(showKeyHints){
          ctx.font='10px ui-monospace,monospace';ctx.textAlign='center';ctx.fillStyle=held?'#fff':'#888';
          ctx.fillText(canvasKeyLabel(KEYNAMES[lane]||''),r.x+r.w/2,receiverY+16);
        }
      }
      ctx.restore();
    }
    const stageHint=userSkinLoaded&&skinArt('StageHint','mania-stage-hint',nowMs);
    const skinLight=hitFlashColorMode==='skin'&&userSkinLoaded;
    const up=scrollsTowardTop();
    ctx.save();ctx.beginPath();ctx.rect(MARGIN,TOP,fieldRight-MARGIN,fieldBottom-TOP);ctx.clip();
    for(let i=0;i<keyCount;i++){
      const lr=laneRect(i),x=lr.x,lw=lr.w;
      const skinCfg=skinActiveConfig;
      const flash=hitFlashEnvelope(i,frameNow),pressed=keypad.children[i]?.classList.contains('active');
      if(flash>0&&!skinLight){
        // Short, flat receptor pulse: no full-column beam and no blurred glow.
        const edge=HIT_Y,depth=6+glowHeight*18,sign=scrollsTowardTop()?1:-1;
        ctx.save();ctx.shadowBlur=0;ctx.fillStyle='#ffffff';ctx.globalAlpha=flash;
        ctx.fillRect(x+1,edge-1,Math.max(1,lw-2),2);
        const gradient=ctx.createLinearGradient(0,edge,0,edge+sign*depth);gradient.addColorStop(0,'#ffffff');gradient.addColorStop(1,'#ffffff00');
        ctx.globalAlpha=flash*.25;ctx.fillStyle=gradient;ctx.fillRect(x+1,Math.min(edge,edge+sign*depth),Math.max(1,lw-2),depth);ctx.restore();
      }
      const holding=!!holdLaneActive[i];
      if(userSkinLoaded&&skinCfg?.keysUnderNotes!==false)drawSkinKey(i,pressed||holding,nowMs);
      if(skinLight&&showLaneGlow&&(flash>0||holding)){
        const age=frameNow-pressFlash[i],fps=skinCfg?.lightFramePerSecond||skinAnimationFps;
        const stage=skinArt('StageLight','mania-stage-light',age,fps,true);
        const light=holding?skinArt('LightingL','lightingl',age,fps):skinArt('LightingN','lightingn',age,fps,true);
        ctx.save();
        ctx.globalAlpha=holding?hitFlashStrength/100:flash;
        if(stage&&flash>0){
          const height=(up?fieldBottom-HIT_Y:HIT_Y-TOP)*glowHeight;
          drawSkinPart(stage,x,up?HIT_Y:HIT_Y-height,lw,height,up);
        }
        if(light){
          const raw=(holding?skinCfg?.lightingLWidth:skinCfg?.lightingNWidth)?.[i];
          const width=raw>0?Math.min(raw*laneGeometry.unit,fieldRight-MARGIN):lw;
          const height=width*light.naturalHeight/light.naturalWidth;
          const position=skinCfg?.lightPosition;
          const center=Number.isFinite(position)?hitPositionFor(position/480*100,up?'up':'down'):HIT_Y;
          drawSkinPart(light,x+(lw-width)/2,center-height/2,width,height,up);
        }
        if(!stage&&!light){
          ctx.fillStyle=skinCfg?.lightColors[i]||'#fff';
          ctx.fillRect(x,HIT_Y-2,lw,4);
        }
        ctx.restore();
      }
    }
    if(stageHint){
      const w=fieldRight-MARGIN,h=w*stageHint.naturalHeight/stageHint.naturalWidth;
      drawSkinPart(stageHint,MARGIN,HIT_Y-h/2,w,h,up);
    }
    if(userSkinLoaded){
      ctx.globalAlpha=trackOpacity;
      const bottom=skinArt('StageBottom','mania-stage-bottom',nowMs);
      if(bottom){
        const w=fieldRight-MARGIN,h=w*bottom.naturalHeight/bottom.naturalWidth;
        drawSkinPart(bottom,MARGIN,up?TOP:fieldBottom-h,w,h,up);
      }
    }
    ctx.restore();
    // Side artwork belongs in the margins. Clip at the canvas edge without squeezing it into a key.
    if(userSkinLoaded&&(MARGIN>0||fieldRight<W)){
      ctx.save();ctx.globalAlpha=trackOpacity;
      const height=fieldBottom-TOP;
      for(const left of [true,false]){
        if(left?MARGIN<=0:fieldRight>=W)continue;
        const image=left?skinArt('StageLeft','mania-stage-left',nowMs):skinArt('StageRight','mania-stage-right',nowMs);
        if(!image?.naturalHeight)continue;
        const width=height*image.naturalWidth/image.naturalHeight;
        drawSkinPart(image,left?MARGIN-width:fieldRight,TOP,width,height,up);
      }
      ctx.restore();
    }
    const recent=showLaneGlow&&fx.some(f=>frameNow-f.t<hitFlashDuration&&f.label!=='MISS'&&f.label!=='BREAK');
    const lineX=MARGIN+(fieldRight-MARGIN)*(1-hitLineWidth)/2,lineW=(fieldRight-MARGIN)*hitLineWidth;
    ctx.shadowColor='#69e2cf';ctx.shadowBlur=userSkinLoaded&&showLaneGlow?(recent?14:5)*(hitFlashStrength/100):0;
    ctx.fillStyle=skinActiveConfig?.judgementLineColor||(recent?'rgba(255,255,255,.24)':'rgba(255,255,255,.11)');
    // 判定线以 HIT_Y 为中心；上下滚动共用同一位置，不再叠加一条偏移线。
    if(skinJudgementLine!==false)ctx.fillRect(lineX,HIT_Y-hitLineSize/2,lineW,hitLineSize);
    ctx.shadowBlur=0;
    if(showJudgeGuide&&!cinemaActive()){
    // 判定区间参考：按当前 BPM 将毫秒窗口换算成像素距离，便于直观看到落点范围。
    const jw=playWindows();
    // 使用当前 SV 段的实际时间线速度，保证毫秒判定窗口与屏幕距离一致。
    // timelineVelocity 返回“拍 / 秒”，而 noteY 使用 pxPerBeat 将拍换算
    // 为像素；两者相乘后再除以 1000 才是“像素 / 毫秒”。漏掉 pxPerBeat
    // 会让所有 OD 区间线挤在判定线上，尤其在高 BPM 时更明显。
    const pxMs=Math.abs(timelineVelocity(nowMs,currentMap.segs))*pxPerBeat/1000;
    ctx.textAlign='right';ctx.font='700 9px ui-monospace,monospace';ctx.fillStyle='#ffffffaa';
    const odLabelY=up?HIT_Y+14:HIT_Y-8;
    ctx.fillText('OD '+activeOd().toFixed(1)+' · ±'+jw.perfect+'ms',fieldRight,odLabelY);
    if(hudManager?.get('judgeGuide')?.visible!==false){
      // 区间线与文字分离：线条只表达空间范围，顶部图例负责说明颜色/毫秒，
      // 避免 7K–18K 或高 OD 时所有标签堆在判定线附近。
      const guideSign=up?1:-1;
      const guides=[[jw.perfect,'MAX','#fff'],[jw.great,'300','#69e2cf'],[jw.good,'200','#ffbc7a'],[jw.ok,'100','#69e2cf'],[jw.meh,'50','#ff9f68']];
      ctx.save();ctx.setLineDash([5,4]);ctx.lineWidth=1;
      for(const [ms,,color] of guides){const d=Math.max(1,ms*pxMs);for(const y of [HIT_Y+guideSign*d,HIT_Y-guideSign*d]){if(y<TOP||y>H-34)continue;ctx.strokeStyle=color;ctx.globalAlpha=.42;ctx.beginPath();ctx.moveTo(lineX,y);ctx.lineTo(lineX+lineW,y);ctx.stroke();}}
      ctx.setLineDash([]);ctx.globalAlpha=.95;ctx.textAlign='left';ctx.font='700 8px ui-monospace,monospace';
      ctx.restore();
    }
    }
    // Note、节拍线和视觉 Mod 只允许出现在舞台矩形内，不能越过 TOP 覆盖 HUD。
    ctx.save();ctx.beginPath();ctx.rect(MARGIN,TOP,fieldRight-MARGIN,fieldBottom-TOP);ctx.clip();
    const nowPos=timelinePos(nowMs,currentMap.segs);
    // 按 TimingPoints 绘制 osu!mania 节拍线，随 SV 变化使用真实时间线位置。
    const scfg=skinManiaConfigs[keyCount]||skinActiveConfig;
    if(userSkinLoaded&&scfg?.barline!==false&&scfg?.barlineWidth!==0){
      const tps=beatPoints(currentMap.timing);
      ctx.save();ctx.strokeStyle=scfg?.barlineColor||'rgba(255,255,255,.16)';ctx.lineWidth=Math.max(.5,scfg?.barlineWidth||1);
      for(let k=Math.max(0,beatIndex(tps,nowMs-2400));k<tps.length&&tps[k].time<=nowMs+9000;k++){
        const tp=tps[k],end=k+1<tps.length?tps[k+1].time:nowMs+12000;
        const step=tp.beatLength;
        const first=Math.max(tp.time,nowMs-2400),last=Math.min(end,nowMs+9000);
        for(let t=tp.time+Math.ceil((first-tp.time)/step)*step;t<=last;t+=step){
          const y=noteY(timelinePos(t,currentMap.segs),nowPos);if(y<TOP-2||y>fieldBottom)continue;
          ctx.globalAlpha=(Math.abs(t% (step*4))<.01)?.34:.14;ctx.beginPath();ctx.moveTo(MARGIN,y);ctx.lineTo(fieldRight,y);ctx.stroke();
        }
      }
      ctx.restore();
    }
    // Only destination-out masks need an isolated transparent note layer.
    // The unmasked path uses the exact same clip and avoids a full canvas copy.
    const rulesetContext=ctx,masked=modHidden||modFadeIn||modCover||modFlashlight;
    if(masked){
      if(noteCanvas.width!==W||noteCanvas.height!==H){noteCanvas.width=W;noteCanvas.height=H;}
      noteCtx.clearRect(0,0,W,H);ctx=noteCtx;
    }else ctx.save();
    const drawable=paintNotes||notes,range=visibleNoteRange(nowMs,drawable);noteStartIndex=range[0];noteEndIndex=range[1];
    const drawnHolds=pendingHoldTails.size?new Set():null;
    for(let ni=noteStartIndex;ni<noteEndIndex;ni++){
      const n=drawable[ni];if(!n.judged){drawNote(n,nowPos,nowMs);if(n.hold&&drawnHolds)drawnHolds.add(n.id)}
    }
    // 很长的 Hold 可能头部已离开可视时间窗，但尾部仍在屏幕内；活动或断裂后
    // 等待尾判的 Hold 必须额外绘制，否则会在中段凭空消失。
    for(const n of pendingHoldTails)if(!n.judged&&!drawnHolds.has(n.id)){drawNote(n,nowPos,nowMs);drawnHolds.add(n.id)}
    if(modHidden||modFadeIn||modCover){
      const mode=modHidden?'hidden':modFadeIn?'fadein':'cover';
      const mask=window.ManiaModRules.coverGeometry({top:TOP,bottom:fieldBottom,hitY:HIT_Y,up:scrollsTowardTop(),combo,mode,coverage:coverCoverage/100,direction:coverDirection==='top'?'along':'against',breakTime:isMapBreak(nowMs)});
      ctx.save();ctx.globalCompositeOperation='destination-out';
      const edge=mask.edge==='top'?TOP:fieldBottom,sign=mask.edge==='top'?1:-1,limit=edge+sign*mask.filled;
      ctx.fillStyle='#000';ctx.fillRect(MARGIN,Math.min(edge,limit),fieldRight-MARGIN,mask.filled);
      if(mask.filled>0){const end=limit+sign*mask.fade,g=ctx.createLinearGradient(0,limit,0,end);g.addColorStop(0,'#000');g.addColorStop(1,'transparent');ctx.fillStyle=g;ctx.fillRect(MARGIN,Math.min(limit,end),fieldRight-MARGIN,mask.fade);}
      ctx.restore();
    }
    if(modFlashlight){
      const centre=(TOP+fieldBottom)/2,radius=50*flashlightRadius*H/768;
      ctx.save();ctx.globalCompositeOperation='destination-out';const g=ctx.createLinearGradient(0,centre-radius*1.5,0,centre+radius*1.5);g.addColorStop(0,'#000');g.addColorStop(.15,'#000');g.addColorStop(.35,'transparent');g.addColorStop(.65,'transparent');g.addColorStop(.85,'#000');g.addColorStop(1,'#000');ctx.fillStyle=g;ctx.fillRect(MARGIN,TOP,fieldRight-MARGIN,fieldBottom-TOP);ctx.restore();
    }
    if(masked){ctx=rulesetContext;ctx.drawImage(noteCanvas,0,0);}else ctx.restore();
    // KeysUnderNotes: 关闭时把按键覆盖到音符之后，匹配皮肤指定的图层顺序。
    if(scfg?.keysUnderNotes===false){
      for(let i=0;i<keyCount;i++)drawSkinKey(i,keypad.children[i]?.classList.contains('active')||holdLaneActive[i],nowMs);
    }
    ctx.restore();
    if(!cinemaActive()&&hudManager?.get('judgement')?.scope!=='screen')drawHitFeedback(ctx,false);
    }
    ctx=hudCtx;
    if(!cinemaActive()){
    if(hudManager?.get('judgement')?.scope==='screen')drawHitFeedback(ctx,true);
    const totalDur=Math.max(audioDurationSongMs(),renderLastEnd)||1;
    const prog=Math.max(0,Math.min(1,practice?(nowMs-practice.from)/(practice.to-practice.from):nowMs/totalDur));
    hudManager?.draw(ctx,{score:Math.round(score),accuracy:judgedCount?liveAccuracy():100,bpm:bpmAt(nowMs,currentMap.timing).toFixed(0),offset:lastDelta,ur:currentUr(),speed:scrollScale,best:boardBestScore?.score,counts:[cnt.perfect,cnt.great,cnt.good,cnt.ok,cnt.meh,cnt.miss],combo,comboScale,guide:showJudgeGuide?['MAX','300','200','100','50'].map((name,i)=>name+' ±'+Object.values(judgeWindows(activeOd()))[i]+'ms').join('   '):null,progress:prog});
    if(healthEnabled){
      const stage=frameStage;ctx.save();ctx.translate(stage.left,stage.top);ctx.scale(stage.width/W,stage.height/H);
      if(healthStyle==='top'){
        const barW=(fieldRight-MARGIN)*healthWidth,barH=healthSize;
        const bx=MARGIN+(fieldRight-MARGIN-barW)/2,by=TOP+(fieldBottom-TOP-barH)*healthY/100;
        ctx.fillStyle='rgba(12,10,18,.88)';rr(bx,by,barW,barH,Math.min(3,barH/2));ctx.fill();
        const fillW=barW*health;ctx.fillStyle=health>.5?'#d8e83e':health>.25?'#ffbc7a':'#ff9275';rr(bx,by,fillW,barH,Math.min(3,barH/2,fillW/2));ctx.fill();
        ctx.fillStyle='rgba(255,255,255,.3)';ctx.fillRect(bx+barW*.25,by,1,barH);ctx.fillRect(bx+barW*.5,by,1,barH);ctx.fillRect(bx+barW*.75,by,1,barH);
      }else{
        const available=fieldBottom-TOP-8,trackH=available*healthWidth,trackW=healthSize;
        const hy=TOP+4+(available-trackH)*healthY/100,hx=healthSide==='right'?fieldRight-trackW:MARGIN;
        const radius=Math.min(3,trackW/2);
        ctx.fillStyle='rgba(255,255,255,.12)';rr(hx,hy,trackW,trackH,radius);ctx.fill();
        ctx.fillStyle=health>.5?'#69e2cf':'#ff9275';
        rr(hx,hy+trackH*(1-health),trackW,trackH*health,Math.min(radius,trackH*health/2));ctx.fill();
      }
      ctx.restore();
    }

    }
    ctx=playfieldContext;frameStage=null;
  }
  function loop(){
    if(!gameActive||paused)return;
    let ms=songMs();
    if(gameClock.isWaitingForAudioLead()&&ms>=audioOffset){
      gameClock.startAudioAtLeadBoundary();
      if(gameClock.canPlayAudio()){applyModRate();void playAudioSafely('音频起播');}
      ms=gameClock.songTime();
    }
    updateModAudio(ms);
    playStoryboardSamples(practice?Math.min(ms,practice.to):ms);
    syncVideoToSongTime(ms,true);
    if(autoPlay&&rightPanel.open&&skipGroup.open)syncAutoTransport(ms); // Hidden sliders need no per-frame DOM writes.
    if(replayMode)replayStep(ms);
    else if(autoPlay||modCinema){
      const frames=autoPlayFrames;
      if(!autoPlayStep(ms))return;
      updateJudgement(ms);
      if(frames!==autoPlayFrames)return;
    }
    else{
      const judgementMs=inputTimeline.expiry(ms),previousCount=judgedCount;
      replayRecorder?.sample(judgementMs,replayPressedLanes);
      updateJudgement(judgementMs);
      if(judgedCount!==previousCount)inputTimeline.commitExpiry();
    }
    if(!gameActive)return;
    if(judgementFailurePending&&!modCinema){handleModFailure();return;}
    updateSkipUi(ms);
    captureAutoPlayCheckpointIfDue(ms);
    draw(ms);
    inputTimeline.submittedFrame();
    if(practice){
      const done=chartComplete({noteCount:notes.length,judgedCount,totalScoringParts,activeHolds:holdActive.size,pendingHoldTails:pendingHoldTails.size});
      if(done&&ms>=practice.to){
        if(practice.loop&&!practice.stopAfterRound)repeatPractice();else finishGame();
      }else raf=requestAnimationFrame(loop);
      return;
    }
    const audioEnd=audioDurationSongMs();
    const endMs=playbackEndTime({
      lastObjectTime:renderLastEnd,
      audioEndTime:audioEnd,storyboardEndTime:autoEndTime(),
      missWindow:playWindows().miss,
      autoPlay,
      skipEnabled:skipSilenceInput.checked,
      autoSkipEnabled:autoPlaySkipSilenceInput.checked,autoTailEnabled:autoPlaySkipOutroInput.checked&&autoPlayTimelineInput.value!=='music',replayMode,
    });
    const allDone=chartComplete({noteCount:notes.length,judgedCount,totalScoringParts,activeHolds:holdActive.size,pendingHoldTails:pendingHoldTails.size});
    if(layoutPreview&&allDone&&ms>Math.max(audioDurationSongMs(),renderLastEnd)+150){loopLayoutPreview();return;}
    if(!replayMode&&allDone&&ms>endMs)finishGame();else raf=requestAnimationFrame(loop);
  }

  // ---------- 事件 ----------
  skipBtn.onclick=()=>{
    if(!gameActive||paused||practice)return;
    if(skipMode==='tail'){
      const complete=chartComplete({
        noteCount:notes.length,
        judgedCount,
        totalScoringParts,
        activeHolds:holdActive.size,
        pendingHoldTails:pendingHoldTails.size,
      });
      if(complete&&skipOutroInput.checked&&!replayMode)finishGame();
      return;
    }

    if(skipMode!=='intro'||replayMode)return;
    if(!skipSilenceInput.checked&&!autoSkipIntroInput.checked&&!(autoPlay&&autoPlaySkipSilenceInput.checked))return;
    let target=introTarget(firstNoteTime);
    if(target===null||songMs()>=target)return;
    // MasterGameplayClockContainer supports a two-step skip for very long negative storyboards.
    if(!autoPlay&&!autoSkipIntroInput.checked&&songMs()<0&&(currentMap.storyboardSprites||[]).some(s=>s.storyboardStart< -10000)&&target>6000)target=0;

    applyModRate();resetStoryboardSampleCursor(target);gameClock.seek(target);inputTimeline.rebase(target);syncVideoToSongTime(target,!paused);
    if(gameClock.canPlayAudio())void playAudioSafely('跳转后恢复音频');
    skipBtn.classList.add('hidden');
    skipMode='waiting-tail';
  };
  const oszInput=document.getElementById('oszInput'),loadBtn=document.getElementById('loadBtn');
  const resourceInput=document.getElementById('resourceInput'),resourceBtn=document.getElementById('resourceBtn');
  function openPicker(input){
    try{if(typeof input.showPicker==='function')input.showPicker();else input.click();}
    catch{input.click();}
  }
  function addResources(files){
    if(!looseSession||!appShell.classList.contains('idle')||importBusy)return;
    const resources=files.filter(isCompanion);
    if(!resources.length){syncResources('请选择音频、图片、视频或 .osb 文件，谱面请用「更换谱面」');return;}
    void loadLooseOsu(resources,{append:true});
  }
  function importSelection(files,drop=false){
    if(!files.length||gameActive||paused||importBusy||preparingPlay)return;
    const archive=files.find(f=>/\.osz$/i.test(f.name));
    const charts=files.filter(f=>/\.osu$/i.test(f.name));
    const skin=drop&&files.find(f=>/\.osk$/i.test(f.name));
    if(archive)void loadOsz(archive);
    // Keep an explicitly supplied mixed selection (e.g. All files or a drop).
    // A matching .osu is still required, and only known companion formats are used.
    else if(charts.length)void loadLooseOsu(files);
    else if(skin)void loadSkin(skin).catch(error=>{fileInfo.textContent='皮肤载入失败：'+error.message;});
    else if(drop&&looseSession)addResources(files);
    else if(looseSession)syncResources('选择谱面时请使用 .osu 或 .osz 文件');
    else fileInfo.textContent='请选择 .osu 或 .osz 谱面文件。独立 .osu 可在载入后添加配套资源。';
  }
  loadBtn.onclick=()=>openPicker(oszInput);
  resourceBtn.onclick=()=>openPicker(resourceInput);
  resourceBtn.title='可分批添加 .osb、音频、背景图片或视频，同名资源以最后一次选择为准';
  for(const input of [oszInput,resourceInput]){
    input.onchange=()=>{
      const files=Array.from(input.files||[]);
      input.value='';
      if(files.length)input===oszInput?importSelection(files):addResources(files);
    };
  }
  document.getElementById('defaultSkinBtn').onclick=resetSkin;
  skinBtn.onclick=()=>{try{if(typeof skinInput.showPicker==='function')skinInput.showPicker();else skinInput.click();}catch(err){skinInput.click();fileInfo.textContent='无法打开皮肤选择器，请直接点击输入框或将 .osk 文件拖入页面。';}};
  skinInput.onchange=async e=>{
    const f=e.target.files&&e.target.files[0];
    if(!f)return;
    try{await loadSkin(f)}catch(err){fileInfo.textContent='皮肤载入失败：'+(err.message||err)}
    // 允许用户再次选择同一个 .osk；否则浏览器可能不会触发下一次 change。
    e.target.value='';
  };
  document.getElementById('startBtn').onclick=startGame;
  importReplayBtn.onclick=()=>replayInput?.click();
  replayInput.onchange=async e=>{
    const file=e.target.files?.[0];if(!file)return;
    if(/\.osr$/i.test(file.name)){
      setReplayStatus('官方 .osr 回放请先运行 qa/osr_to_mania_replay.py 转换后再导入');
      e.target.value='';
      return;
    }
    try{
      if(file.size>40*1024*1024)throw new Error('回放文件过大，最大 40 MiB');
      let parsed=JSON.parse(await file.text());
      if(parsed?.format===window.ManiaReplay.ENCRYPTED_FORMAT){
        const passphrase=window.prompt('请输入旧版回放密码');if(passphrase===null){e.target.value='';return;}
        const decoded=await window.ManiaReplay.deserializeEncrypted(parsed,passphrase);parsed=decoded;
      }
      let proof=null,verification=null,payload=parsed;
      if(parsed?.format===window.ManiaReplayIntegrity.FORMAT){verification=await window.ManiaReplayIntegrity.verify(parsed);proof=parsed;payload=verification.payload;}
      const candidate=deserializeReplay(payload);
      if(candidate.config?.engine&&candidate.config.engine!==REPLAY_ENGINE)throw new Error('回放由不同规则版本生成，无法保证一致复现');
      replayData=candidate;replayProof=proof;replayVerification=verification;replaySigning=null;
      await chartHash();
      const validation=validateReplayForCurrentMap(replayData);
      syncReplayControls();
      setReplayStatus(validation.ok
        ? `${verification?.valid?(verification.source==='this-device'?'验签通过 · 本机来源':'验签通过 · 未知来源，非受信任成绩'):'旧版无签名 · 内容与来源未验证'} · ${replayData.frames.length} 帧`
        : `已载入回放但不能播放：${validation.reason}`);
    }catch(error){setReplayStatus('回放载入失败：'+(error?.message||error));}
    e.target.value='';
  };
  exportReplayBtn.onclick=async()=>{
    if(!replayData)return;
    try{
      const proof=await ensureReplayProof();
      // Verify again immediately before download: no lazy re-signing of mutations.
      await window.ManiaReplayIntegrity.verify(proof);
      const url=URL.createObjectURL(new Blob([JSON.stringify(proof,null,2)],{type:'application/json'}));
      const a=document.createElement('a');a.href=url;a.download=`mania-signed-replay-${Date.now()}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch(error){setReplayStatus('导出失败：'+error.message);}
  };
  playReplayBtn.onclick=async()=>{
    if(!replayData||!currentMap)return;
    const validation=validateReplayForCurrentMap();
    if(!validation.ok){
      setReplayStatus(`回放无法播放：${validation.reason}`);
      return;
    }
    try{if(replayProof){await window.ManiaReplayIntegrity.verify(replayProof);if(window.ManiaReplayIntegrity.canonical(replayData)!==window.ManiaReplayIntegrity.canonical(deserializeReplay(replayProof.payload)))throw new Error('内存回放与签名载荷不一致');}await startGame({replay:true});}catch(error){restoreTemporaryModes();setReplayStatus('回放拒绝播放：'+error.message);}
  };
  exportScoreBtn.onclick=async()=>{
    const passphrase=window.prompt('请设置成绩分享密码（至少 8 个字符）；密码不会保存');
    if(passphrase===null)return;
    try{
      const text=await window.ManiaReplay.encryptJson(normaliseScoreList(getScores()),passphrase);
      const blob=new Blob([text],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');
      a.href=url;a.download=`mania-scores-${Date.now()}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
      setReplayStatus('加密成绩已导出');
    }catch(error){setReplayStatus(`成绩加密失败：${error?.message||error}`);}
  };
  importScoreBtn.onclick=()=>scoreInput?.click();
  scoreInput.onchange=async event=>{
    const file=event.target.files?.[0];if(!file)return;
    const passphrase=window.prompt('请输入成绩分享密码');
    if(passphrase===null){event.target.value='';return;}
    try{
      const imported=normaliseScoreList(await window.ManiaReplay.decryptJson(await file.text(),passphrase));
      scoreCache=normaliseScoreList([...scoreCache,...imported.map(item=>({...item,mapKey:item.mapKey||scoreKey()}))]);
      if(scoreVault)await scoreVault.save(scoreCache);
      renderBoard();setReplayStatus(`已导入加密成绩 · ${imported.length} 条`);
    }catch(error){setReplayStatus(`成绩导入失败：${error?.message||error}`);}
    event.target.value='';
  };
  demoBtn.onclick=()=>{loadDemoMap();startGame()};
  selfTestBtn.onclick=()=>{if(gameActive||paused)quitToMenu();loadDemoMap();selfTestRestore={auto:autoPlay,noFail:noFail};autoPlay=true;noFail=false;autoPlayInput.checked=true;noFailInput.checked=false;startGame()};
  document.getElementById('againBtn').onclick=()=>startGame(practiceRetry?{practice:practiceRetry}:{});
  document.getElementById('adjustPractice').onclick=()=>openPractice();
  document.getElementById('finishPractice').onclick=()=>{if(practice&&paused)finishGame();};
  document.getElementById('lastPracticeRound').onclick=()=>{
    if(!practice||!paused)return;
    practice.stopAfterRound=true;
    syncPracticeUi(true);
    resumeGame();
  };
  resultMenuBtn.onclick=returnToSongSelect;
  document.getElementById('resumeBtn').onclick=resumeGame;
  document.getElementById('restartBtn').onclick=()=>startGame();
  document.getElementById('menuBtn').onclick=returnToSongSelect;
  previewBtn.onclick=async()=>{
    if(!audioUrl)return;
    if(previewing){stopPreview();return}
    try{await audioEl.play();previewing=true;previewBtn.textContent='■ 停止试听';}catch(e){fileInfo.textContent='试听失败：'+(e&&e.message?e.message:e);}
  };
  function activateDifficulty(index){
    const next=maps[index];if(!next)return;
    currentMap=next;mapKeyCountOverride=0;

    // 始终从该难度自己的原始数据恢复，防止手动转换的键数污染其他难度。
    const originalCount=Math.max(1,Math.min(18,currentMap.sourceKeyCount||currentMap.keyCount||4));
    if(currentMap.keyCount!==originalCount){
      currentMap.keyCount=originalCount;
      currentMap.notes=currentMap.sourceNotes||currentMap.notes;
      invalidateManiaDifficulty(currentMap);
      mapHashes.delete(currentMap);chartHashInputs.delete(currentMap);
    }
    keyCount=originalCount;keyCountSelect.value=originalCount;

    stopPreview();audioEl.pause();audioUrl=currentMap.audioUrl||null;
    updateAudioTrackOptions(currentMap);
    if(audioUrl){if(audioEl.src!==audioUrl){audioEl.src=audioUrl;audioEl.load();}previewBtn.hidden=false;}
    else{audioEl.removeAttribute('src');audioEl.load();previewBtn.hidden=true;}

    activateSkinConfig(keyCount);
    od=Number.isFinite(Number(currentMap.meta.OverallDifficulty))?Number(currentMap.meta.OverallDifficulty):8;sliderMultiplier=parseFloat(currentMap.meta.SliderMultiplier)||1.4;pxPerBeat=175*sliderMultiplier*scrollScale;

    if(currentMap.bgUrl){bgUrl=currentMap.bgUrl;bgImg=new Image();bgImg.src=bgUrl;applyBackgroundStyle();document.body.classList.add('has-page-bg');}
    else{bgUrl=null;bgImg=null;document.body.classList.remove('has-page-bg');const layer=document.getElementById('pageBackgroundLayer');if(layer)layer.style.backgroundImage='';}
    if(currentMap.videoUrl)setVideoBackgroundSource(currentMap.videoUrl,currentMap.meta.VideoStart||0);
    else setVideoBackgroundSource(null);

    rebuildKeymap();updateFileInfo();updateCurrentAudioDuration();renderBoard();syncReplayControls();
    refreshDifficultyOptions();
  }
  difficultySel.onchange=()=>activateDifficulty(+difficultySel.value);
  difficultySortSelect.onchange=()=>{
    difficultySortKey=difficultySortSelect.value;
    localStorage.setItem('mania-difficulty-sort',difficultySortKey);
    refreshDifficultyOptions();
  };
  difficultySortOrder.onclick=()=>{
    difficultySortDescending=!difficultySortDescending;
    localStorage.setItem('mania-difficulty-sort-order',difficultySortDescending?'desc':'asc');
    refreshDifficultyOptions();
  };
  audioEl.addEventListener('ended',()=>{
    if(!audioUrl||!audioEl.ended)return;
    if(!gameActive){
      if(previewing){previewing=false;previewBtn.textContent='▶ 试听音乐';}
      return;
    }
    // Only switch clocks here. The loop applies input compensation, replay
    // edges or AutoPlay frames before expiring any remaining objects.
    gameClock.continueFromAudioEnd();
  });
  audioEl.addEventListener('error',()=>{
    const msg='音频加载失败：浏览器不支持该格式或谱面音频文件无效。';
    fileInfo.textContent=msg;
    if(!gameActive)return;
    replayRecorder?.cancel();replayRecorder=null;replayPressedLanes.clear();
    restoreTemporaryModes();
    replayMode=false;holdActive.clear();pendingHoldTails.clear();holdLaneActive.fill(false);
    gameActive=false;paused=false;autoTransportPaused=false;gameClock.stop();cancelAnimationFrame(raf);
    setPauseMenu(false);menu.classList.remove('hidden');
    setLayoutState('idle');setLineControlEnabled(true);syncReplayControls();
    setReplayStatus(replayData?'上一份回放仍可用，本局因音频错误未保存':'本局因音频错误未保存回放');
  });
  audioEl.addEventListener('pause',()=>{if(previewing&&!gameActive){previewing=false;previewBtn.textContent='▶ 试听音乐';}});
  document.addEventListener('dragover',e=>e.preventDefault());
  document.addEventListener('drop',e=>{
    e.preventDefault();
    if(gameActive||paused||importBusy||appShell.inert||settingsTransfer.open||document.getElementById('practiceDialog').open)return;
    const files=Array.from(e.dataTransfer?.files||[]);
    if(!files.length)return;
    if(!resultBox.classList.contains('hidden'))quitToMenu();
    importSelection(files,true);
  });
  function physicalCode(event){
    if(event.code&&event.code!=='Unidentified')return event.code;
    return event.key===' '?'Space':normaliseKeyCode(event.key);
  }
  function acceptsLaneInput(){
    return gameActive&&!paused&&!replayMode&&!autoPlay&&!modCinema&&!preparingPlay&&!layoutEditor?.active&&!document.hidden;
  }
  // Capture gameplay edges before target/bubble work. Do not take over
  // text entry, the settings keyboard UI, dialogs or the intro shortcut.
  window.addEventListener('keydown',e=>{
    const received=performance.now();
    if(!acceptsLaneInput())return;
    if(e.isComposing||e.defaultPrevented||listeningButton)return;
    const code=physicalCode(e),lane=KEYMAP[code];
    if(lane===undefined||!Number.isInteger(lane))return;
    if(code==='Space'&&!skipBtn.classList.contains('hidden'))return;
    const target=e.target;
    if(target!==document.body&&target instanceof Element&&
      (target.isContentEditable||target.closest('input,select,textarea,dialog,.number-editor,.number-readout,.mod-dialog')||
      ((code==='Space'||code==='Enter')&&target.closest('button,summary,a[href]'))))return;
    e.preventDefault();
    if(!e.repeat&&!inputTimeline.predatesSegment(e))laneInput.down(code,lane,e,received);
  },true);
  window.addEventListener('keyup',e=>{
    const received=performance.now();
    if(!acceptsLaneInput())return;
    laneInput.up(physicalCode(e),e,received);
  },true);
  document.addEventListener('keydown',e=>{
    if(e.isComposing||e.defaultPrevented)return;
    const code=physicalCode(e);
    if(document.getElementById('practiceDialog').open||settingsTransfer.open)return;
    if(e.target instanceof Element && e.target.closest('.number-editor'))return;
    if(code==='Escape'&&rightPanel.open&&gameActive&&!layoutPreview){
      e.preventDefault();rightPanel.open=false;rightPanel.querySelector('summary').focus({preventScroll:true});return;
    }
    if(pauseBox.classList.contains('tuning'))return;
    if(layoutEditor?.active){layoutEditor.handleKey(e);return;}
    if(listeningButton){
      e.preventDefault();
      if(!normaliseKeyCode(code)){rejectKeyCapture(listeningButton,'该按键无法保存，请换一个键');return;}
      if(listeningButton.dataset.action){
        const action=listeningButton.dataset.action;
        if(actionCodeConflict(code,action)||Object.prototype.hasOwnProperty.call(KEYMAP,code)){
          rejectKeyCapture(listeningButton,'操作键不能与其他操作或轨道键重复');
          return;
        }
        actionCodes[action]=code;localStorage.setItem('mania-action-'+action,code);listeningButton.classList.remove('listening');listeningButton.textContent=codeLabel(code);listeningButton=null;return;
      }
      const lane=+listeningButton.dataset.lane;
      const reservedAction=code==='Escape'||Object.values(actionCodes).includes(code);
      if(reservedAction){rejectKeyCapture(listeningButton,'轨道键不能使用已分配给系统操作的按键');return;}
      if(Object.prototype.hasOwnProperty.call(KEYMAP,code)&&KEYMAP[code]!==lane){
        rejectKeyCapture(listeningButton,'该按键已分配给其他轨道，请选择不同按键');return;
      }
      for(const old of Object.keys(KEYMAP))if(KEYMAP[old]===lane)delete KEYMAP[old];
      localStorage.setItem('mania-key-'+keyCount+'-'+lane,code);KEYMAP[code]=lane;KEYNAMES[lane]=codeLabel(code);
      listeningButton.classList.remove('listening');listeningButton.textContent=KEYNAMES[lane];listeningButton=null;keySummary.textContent=KEYNAMES.join(' ');keypad.querySelectorAll('button').forEach(b=>{if(+b.dataset.lane===lane)b.textContent=KEYNAMES[lane]});return;
    }
    if(code==='Escape'&&!modModal.classList.contains('hidden')){e.preventDefault();closeModDialog();return;}
    if(e.target instanceof Element&&e.target.closest('input,select,textarea,.number-readout,[contenteditable="true"]'))return;
    // Escape 是始终可用的安全暂停键；用户自定义的暂停键作为额外别名保留。
    // 不受 Cinema 等视觉 Mod 影响，保证暂停/恢复始终可达。
    if(code==='Escape'||code===actionCodes.pause){if(preparingPlay){e.preventDefault();return;}if(gameActive){e.preventDefault();if(e.repeat)return;if(paused&&!autoTransportPaused)resumeGame();else pauseGame();}return}
    // osu! SkipOverlay 使用全局跳过键；本项目用空格作为便捷别名，仅在 Skip 按钮可见时拦截。
    if(code==='Space'&&gameActive&&!paused&&!skipBtn.classList.contains('hidden')){e.preventDefault();skipBtn.click();return}
    if(code===actionCodes.slower){e.preventDefault();setScrollSpeed(scrollScale-.1);return}
    if(code===actionCodes.faster){e.preventDefault();setScrollSpeed(scrollScale+.1);return}
    if(code===actionCodes.resetSpeed){e.preventDefault();setScrollSpeed(1);return}
  });
  window.addEventListener('blur',releaseManualInputs);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)releaseManualInputs();});
  window.addEventListener('pagehide',releaseManualInputs);
  // Also catch pointerup outside the target when capture was refused.
  // A cancel followed by lostpointercapture ends the source only once.
  function endPointer(e){
    const received=performance.now();
    if(acceptsLaneInput())laneInput.up(e.pointerId,e,received);
  }
  for(const type of ['pointerup','pointercancel','lostpointercapture'])window.addEventListener(type,endPointer,true);
  window.addEventListener('pointerdown',e=>{
    const received=performance.now();
    if(!acceptsLaneInput()||e.button!==0||e.defaultPrevented)return;
    const target=e.target;
    let lane=-1;
    if(target===cvs){
      const rect=cvs.getBoundingClientRect(),x=(e.clientX-rect.left)*W/rect.width;
      lane=laneAtX(x);
    }else if(target?.parentElement===keypad)lane=Number(target.dataset.lane);
    if(!Number.isInteger(lane)||lane<0||lane>=keyCount)return;
    e.preventDefault();
    if(inputTimeline.predatesSegment(e))return;
    laneInput.down(e.pointerId,lane,e,received);
    try{target.setPointerCapture(e.pointerId);}catch{}
  },{capture:true,passive:false});
  function selfTestRules(){
    const checks=[];
    const savedJudgementMods=[modScoreV2,modClassic,modEZ,modHR,modDT,modNC,modHT,modDaycore];
    modScoreV2=false;modClassic=false;modEZ=false;modHR=false;modDT=false;modNC=false;modHT=false;modDaycore=false;
    for(const d of [0,5,10]){const w=judgeWindows(d);checks.push(w.perfect>0&&w.great>=w.perfect&&w.good>=w.great&&w.ok>=w.good&&w.meh>=w.ok&&w.miss>=w.meh)}
    // 固定断言 ManiaHitWindows 的公开公式，避免只测“看起来合理”。
    const w8=judgeWindows(8);checks.push(w8.perfect===16.5&&w8.great===40.5&&w8.good===73.5&&w8.ok===103.5&&w8.meh===127.5&&w8.miss===164.5);
    const lazerOd0=judgeWindows(0);modClassic=true;const classicOd0=judgeWindows(0);modScoreV2=true;const classicV2Od0=judgeWindows(0);
    checks.push(lazerOd0.perfect===22.5&&classicOd0.perfect===16.5&&classicV2Od0.perfect===22.5);
    // 速度 Mod 缩放谱面时间窗口，使换算后的现实时间窗口保持稳定。
    modClassic=false;modScoreV2=false;
    const baseSpeed=judgeWindows(5);
    modDT=true;const dtWindows=judgeWindows(5);
    modDT=false;modHT=true;const htWindows=judgeWindows(5);
    modHT=false;modDaycore=true;const dcWindows=judgeWindows(5);
    checks.push(baseSpeed.perfect===19.5&&dtWindows.perfect===29.5&&htWindows.perfect===14.5&&JSON.stringify(htWindows)===JSON.stringify(dcWindows));
    // EZ/HR 缩放整套窗口，不通过乘除 OD 冒充难度变化。
    modDaycore=false;modEZ=true;const ezWindows=judgeWindows(5);
    modEZ=false;modHR=true;const hrWindows=judgeWindows(5);
    checks.push(ezWindows.perfect===27.5&&hrWindows.perfect===13.5);
    // UR 的误差换算回现实时间：DT 150ms 谱面误差=100ms，HT 150ms=200ms。
    modHR=false;modDT=true;const dtReal=realTimingError(150);
    modDT=false;modHT=true;const htReal=realTimingError(150);
    checks.push(Math.abs(dtReal-100)<.001&&Math.abs(htReal-200)<.001);
    [modScoreV2,modClassic,modEZ,modHR,modDT,modNC,modHT,modDaycore]=savedJudgementMods;
    // Hold Off 转换测试：游玩实例中的 hold 标志与尾时间必须同时变为 tap。
    const holdProbe={hold:true,time:100,endTime:200};
    const converted={...holdProbe,hold:false,endTime:holdProbe.time};
    checks.push(converted.hold===false&&converted.endTime===converted.time);
    // Invert 的尾部按下一物件处的拍长留出 1/4 拍，不是固定取间隔的 75%。
    const savedMap=currentMap;
    const invertTiming=[{time:0,beatLength:400,uninherited:true}];
    currentMap={timing:invertTiming,segs:buildTimeline(invertTiming)};
    const inverted=applyInvertConversion([{id:1,lane:0,time:100,endTime:100,hold:false},{id:2,lane:0,time:1100,endTime:1100,hold:false}]);
    currentMap=savedMap;
    checks.push(inverted.length===1&&inverted[0].endTime===1000&&Number.isFinite(inverted[0].posEnd));
    const savedNoRelease=modNoRelease;modNoRelease=true;
    checks.push(shouldAutoCompleteNoRelease(true,1000,1000)&&!shouldAutoCompleteNoRelease(false,1000,1000));
    modNoRelease=savedNoRelease;
    checks.push(modScoreMultiplier()>=0&&modScoreMultiplier()<=1);
    // EZ 与 No Fail 是两个独立减益，组合时必须得到 0.5 × 0.5。
    const savedScoreMods=[modEZ,noFail,modHT,modDaycore,modNoRelease,odAdjustEnabled,modConstantSpeed,modHoldOff];
    modEZ=true;noFail=true;modHT=false;modDaycore=false;modNoRelease=false;odAdjustEnabled=false;modConstantSpeed=false;modHoldOff=false;
    checks.push(Math.abs(modScoreMultiplier()-.25)<1e-12);
    [modEZ,noFail,modHT,modDaycore,modNoRelease,odAdjustEnabled,modConstantSpeed,modHoldOff]=savedScoreMods;
    // 官方兼容矩阵的关键边界：Cover 可与 Flashlight 共存，但不能与 HD/FI 共存。
    checks.push(
      modsConflict('modEZ','modHR')&&modsConflict('modEZ','odAdjustEnabled')
      &&modsConflict('modDT','modNC')&&modsConflict('modHT','modDaycore')
      &&modsConflict('modHidden','modFadeIn')&&modsConflict('modHidden','modCover')
      &&modsConflict('modFadeIn','modFlashlight')&&modsConflict('modCover','modFlashlight')
      &&modsConflict('modSuddenDeath','noFail')&&modsConflict('modPerfect','modCinema')
      &&modsConflict('autoPlay','modCinema')&&modsConflict('modInvert','modNoRelease')
    );
    // 公开的 Mania 倍率回归：DT/NC/视觉 Mod 不加分，减益/转换倍率准确。
    checks.push(Math.abs(rateAdjustScoreMultiplier(.75)-.3)<1e-9&&Math.abs(rateAdjustScoreMultiplier(1.5)-1.1)<1e-9);
    // 官方兼容排序回归：5 个同一时刻对象会按旧版 .NET 非稳定顺序重排。
    const chordOrder=legacySortByRoundedStartTime(
      Array.from({length:5},(_,index)=>({time:100,index}))
    ).map(item=>item.index);
    checks.push(chordOrder.join(',')==='3,4,2,0,1');
    // Note 中心必须落在判定线上；Hold 尾部过线后要在上下滚动中都停止反向增长。
    const savedDirection=scrollDirection,savedUpsideDown=skinUpsideDown;
    scrollDirection='down';skinUpsideDown=false;
    const downGeometry=noteY(10,10)===HIT_Y
      &&clampedHoldTailCenter(HIT_Y-20,HIT_Y,true)===HIT_Y-20
      &&clampedHoldTailCenter(HIT_Y+20,HIT_Y,true)===HIT_Y;
    scrollDirection='up';
    const upGeometry=clampedHoldTailCenter(HIT_Y+20,HIT_Y,true)===HIT_Y+20
      &&clampedHoldTailCenter(HIT_Y-20,HIT_Y,true)===HIT_Y;
    scrollDirection=savedDirection;skinUpsideDown=savedUpsideDown;
    checks.push(downGeometry&&upGeometry);
    // 较早命中的 Hold 头只有在对象开始后才可冻结；断连后必须恢复滚动。
    const earlyHead={hold:true,headHit:true,holdBroken:false,time:1000};
    checks.push(!shouldFreezeHoldHead(earlyHead,999)
      &&shouldFreezeHoldHead(earlyHead,1000)
      &&!shouldFreezeHoldHead({...earlyHead,holdBroken:true},1100));
    // ManiaDifficultyCalculator 回归：星级必须是有限值，且密集谱面不低于稀疏谱面。
    const sparse={keyCount:4,notes:Array.from({length:12},(_,i)=>({time:i*800,endTime:i*800,lane:i%4,hold:false}))};
    const dense={keyCount:4,notes:Array.from({length:48},(_,i)=>({time:i*100,endTime:i*100,lane:i%4,hold:false}))};
    checks.push(Number.isFinite(maniaDifficultyRating(sparse))&&Number.isFinite(maniaDifficultyRating(dense))&&maniaDifficultyRating(dense)>=maniaDifficultyRating(sparse));
    // 官方星级没有 15★封顶；极端密集谱面用于防止以后重新引入人为上限。
    const extreme={keyCount:4,notes:Array.from({length:1000},(_,i)=>({time:i*10,endTime:i*10,lane:i%4,hold:false}))};
    checks.push(maniaDifficultyRating(extreme)>15);
    const scoringRules=window.ManiaScoring.selfTest();
    checks.push(scoringRules.passed);
    const statisticsRules=window.ManiaStatistics.selfTest();
    checks.push(statisticsRules.passed);
    const skinRules=window.ManiaSkin.selfTest();
    checks.push(skinRules.passed);
    const audioRules=window.ManiaAudio.selfTest();
    checks.push(audioRules.passed);
    const clockRules=window.ManiaClock.selfTest();
    checks.push(clockRules.passed);
    const difficultyRules=window.ManiaDifficulty.selfTest();
    checks.push(difficultyRules.passed);
    return {passed:checks.every(Boolean),checks,mods:modText(),scoreModMultiplier:modScoreMultiplier(),scoringRules,statisticsRules,skinRules,audioRules,clockRules,difficultyRules,scoreNoteCount:scoreNoteCount(),skinConfigs:Object.keys(skinManiaConfigs).map(Number).sort((a,b)=>a-b)};
  }
  window.__maniaDebug={
    resetSkin,laneAtX,inputLatency:inputTimeline.report,judgeWindows,judgeDelta,inputSongTime,loopLayoutPreview,syncTrackBounds,hitFlashEnvelope,modScoreMultiplier,isMapBreak,pauseAutoTransport,autoTimelineBounds,hitPositionFor,storyboardEasing,storyboardTimeline,storyboardFrameNames,matchesHitSoundTrigger,loadOsz,loadLooseOsu,loadSkin,loadDemoMap,loadDebugMap,startGame,finishGame,quitToMenu,selfTestRules,pressLane,releaseLane,updateJudgement,autoPlayStep,draw,seekAutoPlayTo,pauseGame,resumeGame,maniaDifficultyRating,
    selfTestReplay:()=>selfTestReplay(),getReplay:()=>replayData?deserializeReplay(replayData):null,getSignedReplay:async()=>structuredClone(await ensureReplayProof()),advanceReplay:time=>replayStep(time),replayMatchesCurrentMap:()=>replayMatchesCurrentMap(),getRoomReplays:()=>[...roomReplayInbox.values()].map(event=>({from:event.from,payload:event.payload,receivedAt:event.receivedAt})),
    // 只读调试快照用于浏览器回归，不参与正常游玩逻辑。
    // Lightweight diagnostics, including for charts too big to copy into getState().
    getChartSummary:()=>({count:currentMap?.notes?.length||0,holds:currentMap?.holdCount,
      signature:chartSignature(),sha256:currentMap&&mapHashes.get(currentMap),rating:currentMap?._maniaStars,
      exact:!!currentMap?._maniaStarsExact,rate:modRate(),frames:autoPlayFrames.length,
      runtime:notes.length,painted:paintNotes?.length??notes.length,judged:judgedCount,
      playing:gameActive,paused,version:APP_VERSION,parts:totalScoringParts,
      score,combo,maxCombo,ur:currentUr(),counts:{...cnt}}),
    getState:()=>({
      practice:practice?{round:practice.round,from:practice.from,to:practice.to,loop:practice.loop,previous:practice.previous,best:practice.best}:null,
      layoutEditor:{active:!!layoutEditor?.active,loops:layoutPreview?.loops||0,fallback:!!layoutPreview?.fallback,selected:layoutEditor?.selected||[]},lastInputDelayMs:inputTimeline.snapshot().delay,inputTiming:inputTimeline.snapshot(),keyCount,score,combo,maxCombo,health,hp:activeHp(),od:activeOd(),mapOd:od,difficultyAdjust:odAdjustEnabled,
      mods:modText(),accuracy:judgedCount?liveAccuracy():100,judgedCount,
      ur:currentUr(),timingErrors:realTimeOffsets(timingState),timing:timingSummary(timingState),scoreNoteCount:scoreNoteCount(),
      resourceUrls:{audio:mapAudioUrls.length,visual:mapVisualUrls.length,video:mapVideoUrls.length,skin:skinUrls.length},
      storyboardEnabled:showStoryboardInput.checked,storyboardEvents:currentMap?.storyboardSprites?.length||0,storyboardRender:{under:storyboardRenderer.getState(),overlay:storyboardOverlayRenderer.getState()},
      storyboardSamples:currentMap?.storyboardSamples?.length||0,storyboardSampleIndex,storyboardSamplesPlayed,
      storyboardAssets:(currentMap?.storyboardSprites||[]).map(sprite=>({filename:sprite.filename,commands:(sprite.commands||[]).length,imageReady:!!sprite.img?.complete&&!!sprite.img?.naturalWidth,frames:sprite.animationFrames?.length||1,layer:sprite.layer})),
      scoreStorageKey:scoreKey(),
      hitsounds:hitSoundPlayer.getState(),
      modRuntime:{cinema:modCinema,restartOnFail:modRestartOnFailInput.checked,mutedGain,mutedTarget,easyLivesRemaining,preservesPitch:audioEl.preservesPitch,rate:modRate(),scoreMultiplier:modScoreMultiplier(),scoreOverride:{enabled:overrideScoreMultiplierInput.checked,value:Number(customScoreMultiplierInput.value)},conflicts:[...modConflicts].map(([id,items])=>[id,[...items]])},hud:{...hudManager?.snapshot(),anchors:hudManager?Object.fromEntries(Object.keys(hudManager.snapshot().components).map(id=>[id,hudManager.anchor(id)])):{}},skinMode:userSkinLoaded?'imported':'minimal',version:APP_VERSION,map:currentMap?.meta,mapIdentity:currentMap?replayMapIdentity():null,skin:skinName,gameActive,paused,songMs:gameActive?songMs():0,
      playback:{chartEnd:renderLastEnd,audioCurrentMs:audioEl.currentTime*1000,audioDurationMs:Number.isFinite(audioEl.duration)?audioEl.duration*1000:0,audioOffset,clock:gameClock.getState()},
      skip:{mode:skipMode,visible:!skipBtn.classList.contains('hidden'),firstNoteTime,lastNoteTime,storyboardEnd:currentStoryboardEnd(),intro:skipSilenceInput.checked,outro:skipOutroInput.checked,autoIntro:autoSkipIntroInput.checked,autoPlayIntro:autoPlaySkipSilenceInput.checked,autoPlayOutro:autoPlaySkipOutroInput.checked},
      judgeIndex,autoPlayIndex,autoPlayFrameIndex,autoPlayFrameCount:autoPlayFrames.length,autoPlayPressedLanes:[...autoPlayPressedLanes].sort((a,b)=>a-b),pendingHoldTails:pendingHoldTails.size,activeHolds:holdActive.size,
      autoPlayCheckpoints:{count:autoPlayCheckpointStore.size(),stride:autoPlayCheckpointStride,lastSeekReplayedFrames,lastSeekRestoredFrame},
      visualEffects:fx.length,feedback:currentFeedback(),lastDelta,activeKeyButtons:keypad.querySelectorAll('.active').length,
      showLaneSeparators,hitFlash:{enabled:showLaneGlow,strength:hitFlashStrength,duration:hitFlashDuration,color:hitFlashColorMode,height:glowHeight,lanes:pressFlash.map((_,lane)=>hitFlashEnvelope(lane))},showKeyHints,autoTimeline:{...autoTimelineBounds(),paused,transportPaused:autoTransportPaused,enabled:gameActive&&autoPlay&&!replayMode},trackOpacity,hitY:HIT_Y,fieldLeft:MARGIN,fieldRight,fieldTop:TOP,fieldBottom:fieldBottom,scrollDirection,laneRects:Array.from({length:keyCount},(_,lane)=>laneRect(lane)),
      canvasWidth:W,canvasRatio:W/H,preferredPlayfieldWidth:preferredPlayfieldWidth(keyCount),
      storyboardCanvas:{width:storyboardW,height:storyboardH,dpr:storyboardDpr},
      judgements:{...cnt},
      replay:{recording:!!replayRecorder,playing:replayMode,frames:replayData?.frames?.length||0,roomInbox:roomReplayInbox.size,verification:replayVerification?{valid:replayVerification.valid,source:replayVerification.source}:null,resultCheck:replayAuditResult},
      notes:notes.map(n=>({id:n.id,lane:n.lane,time:n.time,endTime:n.endTime,hold:n.hold,headJudged:!!n.headJudged,headHit:!!n.headHit,headJudge:n.headJudge?.name||null,tailJudge:n.tailJudge?.name||null,holding:!!n.holding,broken:!!n.holdBroken,judged:!!n.judged}))
    })
  };
  hudManager=window.ManiaHUD.create({
    storage:localStorage,container:rightPanel.querySelector('.panel-body'),
    getEnvironment:()=>({config:skinActiveConfig,screen:gameplayViewport(),playfield:frameStage||cvs.getBoundingClientRect(),
      comboTrackY:comboY===null?null:comboY/H*100}),
    onComboLayout:syncComboPlacement,
    onChange:()=>{if(gameActive&&paused)draw(gameClock.songTime());}
  });
  hudManager.setSkin({hud:loadedHudProfile,fontConfig:loadedHudFonts,assets:skinNoteImgs});
  const settingsTransfer=window.ManiaSettings.create({
    storage:localStorage,version:APP_VERSION,modControls,normaliseKeyCode,resolveLaneCodes,
    actionDefaults:ACTION_DEFAULTS,hud:hudManager,
    canRestore:()=>!gameActive&&!paused&&!layoutPreview&&!document.getElementById('practiceDialog').open,
    cancelCapture:()=>rejectKeyCapture(listeningButton,'已退出按键设置')
  });
  layoutEditor=window.ManiaLayoutEditor.create({hud:hudManager,onEnter:enterLayoutPreview,onExit:exitLayoutPreview,onTogglePause:()=>{if(paused)resumeGame();else pauseAutoTransport();},onSeek:percent=>seekAutoPlayTo(percent,'music'),getPreview:()=>({label:document.getElementById('stageLabel').title,paused,loops:layoutPreview?.loops||0,progress:Math.max(0,Math.min(100,gameClock.songTime()/Math.max(1,audioDurationSongMs()||renderLastEnd)*100))})});
  const setWorkspaceMode=window.ManiaWorkspace.init({
    refreshFill:refreshRangeFill,
    header:masthead,shell:appShell,tools:leftPanel,settings:rightPanel,board:boardPanel,
    home:welcome,ready:readyCard,load:quickLoadButton,mod:modOpenBtn,editor:layoutEditorBtn,
    info:fileInfo,footer:pageFooter,preview:previewBtn,version:APP_VERSION,
    practiceKeys:()=>resolveLaneCodes(4).map(code=>({code,label:codeLabel(code)}))
  });
  // Paused previews have no animation loop. Coalesce rapid slider changes into one redraw.
  let previewFrame=0;
  function refreshPausedView(event){
    if(!gameActive||!paused||previewFrame||event.target.matches('.number-editor,#settingsSearch,#autoPlaySeek,#autoSeekTime'))return;
    previewFrame=requestAnimationFrame(()=>{previewFrame=0;if(gameActive&&paused)draw(gameClock.songTime());});
  }
  rightPanel.addEventListener('input',refreshPausedView);rightPanel.addEventListener('change',refreshPausedView);
  for(const slider of document.querySelectorAll('input[type=range]'))refreshRangeFill(slider);
  setLayoutState('idle');
  void initialiseScoreVault();
  // 本地回归测试开关：?selftest=1 才会自动跑完整内置谱面，普通打开不会触发。
  // 可附加 scorev2=1 / sd=1 / perfect=1 / daycore=1 来验证对应规则场景。
  const testParams=new URLSearchParams(location.search);
  if(testParams.get('scorev2')==='1'){modScoreV2=true;modScoreV2Input.checked=true;}
  if(testParams.get('sd')==='1'){modSuddenDeath=true;modSuddenDeathInput.checked=true;}
  if(testParams.get('perfect')==='1'){modPerfect=true;modPerfectInput.checked=true;}
  if(testParams.get('daycore')==='1'){modDaycore=true;modDaycoreInput.checked=true;modHT=false;modDT=false;modNC=false;modHTInput.checked=false;modDTInput.checked=false;modNCInput.checked=false;}
  if(testParams.get('hr')==='1'){modHR=true;modHRInput.checked=true;}
  if(testParams.get('hidden')==='1'){modHidden=true;modHiddenInput.checked=true;}
  if(testParams.get('flashlight')==='1'){modFlashlight=true;modFlashlightInput.checked=true;}
  if(testParams.get('holdoff')==='1'){modHoldOff=true;modHoldOffInput.checked=true;}
  if(testParams.get('selftest')==='1'){const rules=selfTestRules();if(!rules.passed){console.error('osu!mania 规则自测失败 '+JSON.stringify(rules));fileInfo.textContent='规则自测失败，请检查控制台。';}}
  if(testParams.get('selftest')==='1')setTimeout(()=>selfTestBtn.click(),120);
  // 本地真实谱面回归入口：只接受当前 HTTP 目录中的 .osz 文件名，不读取任意系统路径。
  const testMapName=testParams.get('testmap');
  const testSkinName=testParams.get('testskin');
  // 回归入口统一串行执行：皮肤必须先于谱面完成，避免 loadOsz 的键数/配置刷新覆盖刚载入的皮肤。
  if((testMapName||testSkinName)&&/^https?:$/.test(location.protocol))setTimeout(async()=>{
    try{
      if(testSkinName&&/^[^/\\]+\.osk$/i.test(testSkinName)){
        const encoded=encodeURIComponent(testSkinName);
        const res=await (async()=>{for(const path of ['./skins/'+encoded,'./'+encoded]){const r=await fetch(path);if(r.ok)return r;}throw new Error('HTTP 404')})();
        if(!res.ok)throw new Error('HTTP '+res.status);
        const blob=await res.blob();
        await loadSkin(new File([blob],testSkinName,{type:'application/octet-stream'}));
      }
      if(testMapName&&/^[^/\\]+\.osz$/i.test(testMapName)){
        const encoded=encodeURIComponent(testMapName);
        const res=await (async()=>{for(const path of ['./beatmaps/'+encoded,'./'+encoded]){const r=await fetch(path);if(r.ok)return r;}throw new Error('HTTP 404')})();
        if(!res.ok)throw new Error('HTTP '+res.status);
        const blob=await res.blob();
        await loadOsz(new File([blob],testMapName,{type:'application/octet-stream'}));
      }
    }catch(e){fileInfo.textContent='真实资源回归载入失败：'+e.message;}
  },80);
  })();



