'use strict';
// Uses isolated headless contexts and the game's public QA methods. No desktop input.
const {strict: assert} = require('node:assert');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {root, serve, launch, singlePath} = require('./browser-support.cjs');
const report = {version: require('../package.json').version, checks: [], samples: []};
const tag = 'hud-default-v' + report.version.replaceAll('.', '');
const file = name => path.join(root, 'qa', 'results', tag + '-' + name);
const subset = ['x','y','size','opacity','visible','follow','scope'];
function layoutHash(components) {
  const rows = Object.keys(components).sort().map(id => [id, ...subset.map(k => components[id][k])]);
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}
// Independently computed from the original seven fields of the 40 components.
const referenceHash = '2ffe15010301637d33abec2631f3e9ee054c76ab047f82fc6f100e8cee70eb12';
const layout = page => page.evaluate(() => __maniaDebug.getState().hud);
const persisted = page => page.evaluate(() => JSON.parse(localStorage.getItem(ManiaHUD.key)));
const invoke = (page,id) => page.evaluate(id => document.getElementById(id).onclick(), id);
const shot = (page,name) => page.screenshot({path:file(name+'.png'),animations:'disabled',timeout:12000});
const passed = (name,detail) => { report.checks.push({name,detail}); console.log('PASS',name); };

async function start(page, keys) {
  await page.evaluate(async keys => {
    const d=__maniaDebug;
    if (d.getState().gameActive) d.quitToMenu();
    d.loadDebugMap([{lane:0,time:1000},{lane:keys-1,time:1500,endTime:2000},{lane:0,time:9000}],
      {keyCount:keys,title:'MANIA LAB · '+keys+'K'});
    await d.startGame();
  },keys);
  await page.waitForFunction(() => __maniaDebug.getState().gameActive);
}

async function frame(page) {
  return page.evaluate(async () => {
    const d=__maniaDebug;
    d.pauseGame();
    d.pressLane(0,1000); d.releaseLane(0,1040);
    d.pressLane(d.getState().keyCount-1,1500); d.releaseLane(d.getState().keyCount-1,2000);
    d.draw(2100);
    const {hud,score,judgedCount,judgements,keyCount,paused} = d.getState();
    const boxes = ['stageLabel','toolbarPause','toolbarMenu','toolbarRestart','toolbarFullscreen'].map(id=>{
      const el=document.getElementById(id),r=el.getBoundingClientRect(),css=getComputedStyle(el);
      return [id,r.x,r.y,r.width,r.height,css.display,css.opacity];
    });
    const c=document.getElementById('gameHudLayer'), ctx=c.getContext('2d');
    const pixels = ctx.getImageData(0,0,c.width,c.height).data;
    if(!pixels.some((v,i)=>i%4===3 && v>120))throw Error('empty HUD canvas');
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',pixels))).join('.');
    return {hud,boxes,hash,score,judgedCount,judgements,keyCount,paused};
  });
}

async function checkSaved(page,variant,initial) {
  const defaults = await page.evaluate(()=>Object.fromEntries(ManiaHUD.defaults.map(c=>[c.id,c])));
  assert.equal(Object.keys(defaults).length,40);
  assert.equal(layoutHash(defaults),referenceHash);
  assert.equal(await persisted(page),null);
  assert.equal(initial.followSkin,true);
  assert.equal(initial.components.pause.opacity,0);
  assert.equal(initial.components.fullscreen.visible,false);
  assert.equal(initial.components.judgement.visible,false);
  assert.equal(initial.components.combo.follow,true);
  assert.equal(initial.components.progress.follow,true);
  passed(variant+' fresh profile, no automatic storage write', {fields:280, hash:referenceHash});
  await page.evaluate(()=>{
    for(const [key,value] of Object.entries({'mania-key-4-0':'KeyQ','mania-input-offset':'18','mania-master-volume':'0.37'}))localStorage.setItem(key,value);
    const set=(id,x)=>{const el=document.getElementById(id);el.value=x;el.oninput();};
    set('hudX',22); set('hudSize',70);
    document.getElementById('hudFollowSkin').checked=false;
    document.getElementById('hudFollowSkin').onchange();
  });
  await page.reload();
  const manual = await persisted(page);
  assert.equal((await layout(page)).components.score.x,22);
  assert.equal(manual.followSkin,false);
  await invoke(page,'hudResetItem');
  const reset=await persisted(page);
  assert.equal(reset.followSkin,false);
  assert.deepEqual(reset.components,{...manual.components,score:defaults.score});
  passed(variant+' reload and isolated reset with global follow disabled');
  await invoke(page,'hudAdaptive');
  const adaptive=await persisted(page);
  assert(Object.values(adaptive.components).every(c=>c.follow));
  assert.equal((await layout(page)).components.score.source,'default');
  await invoke(page,'hudResetAll');
  assert.deepEqual(await persisted(page),{version:2,followSkin:true,components:defaults});
  await invoke(page,'hudUndoLayout');
  assert.deepEqual(await persisted(page),adaptive);
  await invoke(page,'hudResetAll');
  await page.reload();
  assert.deepEqual(await layout(page),initial);
  assert.equal(layoutHash((await persisted(page)).components),referenceHash);
  assert.deepEqual(await page.evaluate(()=>['mania-key-4-0','mania-input-offset','mania-master-volume'].map(k=>localStorage.getItem(k))),['KeyQ','18','0.37']);
  passed(variant+' full reset, undo, persistence and unrelated preferences');
  const exported=await page.evaluate(async ()=>{
    // Inspect the temporary in-memory Blob without a filesystem download.
    const oldCreate=URL.createObjectURL, oldClick=HTMLAnchorElement.prototype.click;
    let blob;
    try {
      URL.createObjectURL=b=>{blob=b;return oldCreate.call(URL,b);};
      HTMLAnchorElement.prototype.click=()=>{};
      document.getElementById('exportSettingsBtn').onclick();
      const settings=JSON.parse(await blob.text()).settings;
      return JSON.parse(settings['mania-hud-layout-v1']);
    }finally{URL.createObjectURL=oldCreate;HTMLAnchorElement.prototype.click=oldClick;}
  });
  assert.equal(layoutHash(exported.components),referenceHash);
  assert.equal(exported.followSkin,true);
  passed(variant+' settings export keeps all seven fields per component');
  for(const width of [1366,390,320]){
    await page.setViewportSize({width,height:768});
    const geometry=await page.evaluate(()=>{
      document.querySelector('.right-panel').open=true;
      document.getElementById('hudSettings').open=true;
      return ['hudResetItem','hudResetAll','hudAdaptive'].map(id=>{
        const e=document.getElementById(id),r=e.getBoundingClientRect();
        return {id,width:r.width,fit:e.scrollWidth<=e.clientWidth+1&&r.left>=-1&&r.right<=innerWidth+1};
      });
    });
    assert(geometry.every(b=>b.width>0&&b.fit),JSON.stringify({width,geometry}));
  }
  await page.setViewportSize({width:1366,height:768});
  await page.reload();
  passed(variant+' HUD actions fit desktop and 390 / 320 px menus');
  // Programmatic activation of the editor methods does not synthesise keyboard or mouse events.
  await invoke(page,'openLayoutEditor');
  await page.waitForFunction(()=>__maniaDebug.getState().layoutEditor.active);
  await invoke(page,'hudAdaptive');
  await invoke(page,'layoutUndo');
  assert.equal(layoutHash((await persisted(page)).components),referenceHash);
  await invoke(page,'layoutRedo');
  assert.deepEqual(await persisted(page),adaptive);
  await invoke(page,'hudResetAll');
  await invoke(page,'layoutExit');
  assert.equal(layoutHash((await persisted(page)).components),referenceHash);
  passed(variant+' editor undo, redo, reset and exit');
  await page.evaluate(()=>{
    localStorage.removeItem(ManiaHUD.key);
    localStorage.setItem(ManiaHUD.legacyKey,JSON.stringify({version:1,followSkin:true,components:{score:{x:11,y:37,follow:false}}}));
  });
  await page.reload();
  const legacy=(await layout(page)).components.score;
  assert.deepEqual([legacy.x,legacy.y,legacy.scope],[11,37,'track']);
  assert.equal(await persisted(page),null);
  await invoke(page,'hudResetAll');
  await page.reload();
  assert.deepEqual(await layout(page),initial);
  passed(variant+' v1 migration and v2 precedence');
  // Run the existing reset handler in this throwaway context. Suppress the confirmation UI.
  await invoke(page,'hudAdaptive');
  await Promise.all([
    page.waitForEvent('load'),
    page.evaluate(()=>{window.confirm=()=>true;document.getElementById('resetAllSettingsBtn').onclick();})
  ]);
  await page.waitForFunction(()=>!!window.__maniaDebug);
  assert.equal(await persisted(page),null);
  assert.deepEqual(await layout(page),initial);
  passed(variant+' existing global reset reaches the same unsaved default');
  const timing=await page.evaluate(()=>{
    const d=__maniaDebug, windows=d.judgeWindows(5);
    return ['perfect','great','good','ok','meh','miss'].flatMap(k=>[-1,1].map(sign=>d.judgeDelta(sign*windows[k],windows)?.name));
  });
  assert.deepEqual(timing,['PERFECT','GREAT','GOOD','OK','MEH','MISS'].flatMap(k=>[k,k]));
  passed(variant+' symmetric OD5 timing boundaries');
  await checkAllItems(page,variant);
  return defaults;
}
async function checkAllItems(page,variant) {
  const details=await page.evaluate(()=>{
   const el=id=>document.getElementById(id),read=()=>JSON.parse(localStorage.getItem(ManiaHUD.key));
   const items=ManiaHUD.defaults.map(c=>c.id);
   const testResults=[];
   for (const id of items){
     el('hudAdaptive').onclick();
     el('hudComponent').value=id;el('hudComponent').onchange();
     el('hudX').value=21;el('hudX').oninput();
     el('hudSize').value=65;el('hudSize').oninput();
     el('hudOpacity').value=30;el('hudOpacity').oninput();
     el('hudVisible').checked=!ManiaHUD.defaults.find(c=>c.id===id).visible;el('hudVisible').onchange();
     const before=read();
     el('hudResetItem').onclick();
     const after=read();
     const untouched=items.filter(k=>k!==id&&JSON.stringify(before.components[k])===JSON.stringify(after.components[k])).length;
     testResults.push({id,untouched,changed:before.components[id].size===65&&after.components[id].size!==65,sameGlobal:before.followSkin===after.followSkin,c:after.components[id]});
   }
   el('hudResetAll').onclick();
   return {results:testResults,all:read().components};
  });
  const actual=Object.fromEntries(details.results.map(r=>[r.id,r.c]));
  assert.deepEqual(actual,details.all);
  assert.equal(layoutHash(actual),referenceHash);
  assert(details.results.every(r=>r.changed && r.sameGlobal && r.untouched===39));
  assert.equal(details.results.length,40);
  passed(variant+' individual reset on every component',{restores:40,neighbours:40*39});
}

async function checkMaps(page,reference,variant,preset) {
  await reference.evaluate(preset=>localStorage.setItem(ManiaHUD.key,JSON.stringify({version:2,followSkin:true,components:preset})),preset);
  await reference.reload();
  for (const [width,height,keys] of [[1920,1080,4],[1366,768,7],[1024,600,18],[390,844,4],[320,640,1]]) {
    const samples=[];
    for (const p of [reference,page]) {
      await p.setViewportSize({width,height});
      await start(p,keys);
      await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
      if(p===page && [1920,390].includes(width)) await shot(page,variant+'-'+width+'-play');
      const result=await frame(p);
      assert.equal(result.keyCount,keys);
      assert.equal(result.judgedCount,3);
      assert.equal(result.judgements.miss,0);
      assert(result.paused && result.score>0);
      samples.push(result);
    }
    const [prior,current]=samples;
    assert.deepEqual(current.hud,prior.hud);
    assert.deepEqual(current.boxes,prior.boxes);
    assert.equal(current.score,prior.score);
    assert.equal(current.hash,prior.hash,'HUD pixel difference '+width);
    passed(variant+' '+keys+'K '+width+'x'+height+' saved layout vs built-in, opposite entry', {score:current.score,judged:current.judgedCount,hashMatch:true});
    if(width===1920) await shot(page,variant+'-pause');
    if(width<=390){
      await invoke(page,'hudAdaptive');
      const sizes=await page.evaluate(()=>['toolbarPause','toolbarMenu','toolbarRestart','toolbarFullscreen'].map(id=>{
        const el=document.getElementById(id),r=el.getBoundingClientRect();
        return r.width>=44&&r.left>=0&&r.right<=innerWidth&&getComputedStyle(el).opacity==='1';
      }));
      assert(sizes.every(Boolean));
      await page.evaluate(()=>__maniaDebug.resumeGame());
      if(width===390)await shot(page,variant+'-390-adaptive');
      await invoke(page,'hudResetAll');
    }
  }
}

async function sampleClock(page) {
  await page.setViewportSize({width:1366,height:768});
  await page.evaluate(async ()=>{
    const d=__maniaDebug;
    if(d.getState().gameActive)d.quitToMenu();
    const lines=['osu file format v14','[General]','Mode: 3','AudioFilename: silence.wav',
      '[Metadata]','Title: Clock test','Artist: QA','Creator: QA','Version: 4K','[Difficulty]',
      'CircleSize:4','OverallDifficulty:5','HPDrainRate:2','SliderMultiplier:1.4',
      '[TimingPoints]','0,500,4,1,1,65,1,0','[HitObjects]',
      '64,192,2000,1,0,0:0:0:0:','448,192,2650,128,0,3100:0:0:0:0:','192,192,6500,1,0,0:0:0:0:'];
    const rate=24000,bytes=new ArrayBuffer(44+rate*2*8),wav=new DataView(bytes);
    const text=(at,s)=>[...s].forEach((ch,i)=>wav.setUint8(at+i,ch.charCodeAt(0)));
    text(0,'RIFF');wav.setUint32(4,bytes.byteLength-8,true);text(8,'WAVEfmt ');
    for(const [at,v] of [[16,16],[24,rate],[28,2*rate],[40,bytes.byteLength-44]])wav.setUint32(at,v,true);
    for(const [at,v] of [[20,1],[22,1],[32,2],[34,16]])wav.setUint16(at,v,true);
    text(36,'data');
    await d.loadLooseOsu([new File([lines.join('\n')],'test.osu'),new File([bytes],'silence.wav',{type:'audio/wav'})]);
    await d.startGame();
  });
  await page.waitForFunction(()=>__maniaDebug.getState().playback.clock.source==='audio'&&document.getElementById('music').currentTime>.4);
  const stats=await page.evaluate(async()=>{
    const d=__maniaDebug, music=document.getElementById('music');
    const before=d.getState().songMs;
    d.pauseGame();
    const frozen=d.getState().songMs;
    await new Promise(resolve=>setTimeout(resolve,160));
    const drift=Math.abs(d.getState().songMs-frozen);
    d.resumeGame();
    const intervals=[], actions=[[2000,0,true],[2050,0,false],[2650,3,true],[3100,3,false]];
    const start=performance.now();
    let last;
    while(actions.length && performance.now()-start<6500){
      const now=await new Promise(requestAnimationFrame);
      if(last!==undefined) intervals.push(now-last);
      last=now;
      while(actions.length&&music.currentTime*1000>=actions[0][0]){
        const [,lane,down]=actions.shift();
        if(down)d.pressLane(lane);else d.releaseLane(lane);
      }
    }
    const s=d.getState();
    d.pauseGame();
    intervals.sort((a,b)=>a-b);
    return {before,drift,resumed:s.songMs,clock:s.playback.clock.source,judged:s.judgedCount,counts:s.judgements,
      frames:intervals.length,p50:intervals[Math.floor(intervals.length*.5)],p95:intervals[Math.floor(intervals.length*.95)],max:intervals.at(-1)};
  });
  return stats;
}
async function checkClock(page,variant) {
  const stats=await sampleClock(page);
  report.samples.push({variant,...stats});
  assert.equal(stats.clock,'audio');
  assert.equal(stats.drift,0);
  assert(stats.resumed>stats.before+1200);
  assert.equal(stats.judged,3);
  assert.equal(stats.counts.miss,0);
  passed(variant+' live audio, pause, resume, live game methods and frame sampling',stats);
}

// Compare the same timeline inputs and the cost of submitting a canvas frame.
// This deliberately does not synthesize any keyboard/pointer events or measure scanout.
async function probe(page){
  const result=await page.evaluate(async()=>{
    const d=__maniaDebug, timeline=ManiaInput.createTimeline(), samples=[];
    for(const rate of [.75,1,1.5]){
      timeline.start(0,rate,12);
      for(const delay of [0,16,80]){
        const value=timeline.sample(3000,{timeStamp:2000-delay},2000);
        samples.push(value-(3000-(12+delay)*rate));
      }
    }
    const windows=d.judgeWindows(5);
    const boundaries=['perfect','great','good','ok','meh','miss'].flatMap(k=>
      [-1,1].map(sign=>d.judgeDelta(sign*windows[k],windows)?.name));
    d.loadDebugMap([{lane:0,time:1200},{lane:3,time:1400,endTime:2200},
      {lane:1,time:1650},{lane:2,time:1900},{lane:0,time:9000}],{keyCount:4});
    await d.startGame();d.pauseGame();
    const stamp=performance.now();
    const delta=d.inputSongTime({timeStamp:stamp})-d.inputSongTime({timeStamp:stamp-80});
    const costs=[];
    for(let i=0;i<80;i++){
      const t=800+20*i;
      if(t===1200)d.pressLane(0,t);
      if(t===1240)d.releaseLane(0,t);
      if(t===1400)d.pressLane(3,t);
      if(t===1660)d.pressLane(1,t);
      if(t===1700)d.releaseLane(1,t);
      if(t===1900)d.pressLane(2,t);
      if(t===1940)d.releaseLane(2,t);
      if(t===2200)d.releaseLane(3,t);
      const start=performance.now();
      d.draw(t);
      const cost=performance.now()-start;
      if(i>=10)costs.push(cost);
    }
    const s=d.getState();
    d.quitToMenu();
    costs.sort((a,b)=>a-b);
    return {samples,delta,boundaries,judged:s.judgedCount,counts:s.judgements,score:s.score,
      drawMs:{frames:costs.length,median:costs[35],p95:costs[66],max:costs.at(-1)}};
  });
  assert(result.samples.every(x=>Math.abs(x)<1e-6));
  assert(Math.abs(result.delta-80)<4);
  assert.deepEqual(result.boundaries,['PERFECT','GREAT','GOOD','OK','MEH','MISS'].flatMap(k=>[k,k]));
  assert.equal(result.judged,5);assert.equal(result.counts.miss,0);
  return result;
}

async function main() {
  const {server,url}=await serve();
  let browser;
  try {
    browser=await launch();
    report.browser=browser.version();


    const variants=[['module',url]];
    if(!process.argv.includes('--module-only'))variants.push(['single',pathToFileURL(singlePath).href]);
    for(const [variant,address] of variants){
      const errors=[];
      const page=await browser.newPage({offline:variant==='single',viewport:{width:1366,height:768}});
      const reference=await browser.newPage({offline:variant==='module'});
      try{
        for(const p of [page,reference]){
          p.setDefaultTimeout(10000);
          p.on('pageerror',err=>errors.push(err.message));
        }
        await page.goto(address);
        await reference.goto(variant==='module' ? pathToFileURL(singlePath).href : url);
        await page.waitForFunction(()=>!!window.__maniaDebug);
        const boot=await page.evaluate(()=>({version:__maniaDebug.getState().version,
          rules:__maniaDebug.selfTestRules().passed,replay:__maniaDebug.selfTestReplay().passed,
          duplicate:[...document.querySelectorAll('[id]')].some((e,i,a)=>a.findIndex(b=>b.id===e.id)!==i),
          external:document.querySelectorAll('script[src],link[rel=stylesheet]').length}));
        assert.deepEqual(boot,{version:report.version,rules:true,replay:true,duplicate:false,external:variant==='single'?0:31});
        passed(variant+' game boot, script count, rule and replay self-tests');
        await shot(page, variant+'-home');
        const initial=await layout(page);
        const preset=await checkSaved(page,variant,initial);
        await checkMaps(page,reference,variant,preset);
        await page.evaluate(()=>__maniaDebug.quitToMenu());
        const performanceSample=await probe(page);
        assert.equal(performanceSample.counts.perfect,5);
        passed(variant+' input timing, judgement and canvas draws',performanceSample);
        await checkClock(page,variant);
        assert.deepEqual(errors,[]);
        passed(variant+' no runtime errors');
      } finally { await reference.close();await page.close(); }
    }
  } finally {await browser?.close();server.close();}
}
module.exports={sampleClock};
if(require.main===module)main().catch(error=>{report.failure=error.stack;console.error(error.stack);process.exitCode=1;}).finally(()=>{
  const name=process.env.MANIA_HUD_AUDIT_RUN || 'audit';
  assert(/^[a-z0-9-]+$/.test(name));
  fs.writeFileSync(file(name+'.json'),JSON.stringify(report,null,2));
  console.log('SUMMARY',report.checks.length,'passed,',report.failure?1:0,'failed');
});
