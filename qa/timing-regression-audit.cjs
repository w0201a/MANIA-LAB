'use strict';
// Synthetic charts, silent WAV and isolated browser storage. No input events.
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {launch, serve, root, singlePath} = require('./browser-support.cjs');
const {sampleClock} = require('./gameplay-audit.cjs');
const version = require('../package.json').version;
const stamp = new Date().toISOString().replace(/\D/g,'');
const report = {version, checks:[], samples:[]};
function check(name, ok, data) {
  report.checks.push({name, passed:!!ok, data});
  if (!ok) console.log('FAIL', name, JSON.stringify(data).slice(0,900));
}

async function testCharts() {
  const d = window.__maniaDebug;
  const check = (name, passed, data) => results.push({name,passed:!!passed,data});
  const results = [];
  const mod = document.getElementById('modNoRelease');
  mod.checked = true;
  mod.onchange();
  const score = () => {
    const s=d.getState();
    return [Math.round(s.score),s.maxCombo,s.combo,s.judgedCount,s.judgements.miss];
  };
  // Compare the same recording across frame phases and a single replay seek.
  for (const keys of [4,7,18]) {
    for (const [label, tap, expectedMax, expectedCombo] of [
      ['release before miss',1870,3,0],['miss before release',1850,2,1],['inclusive boundary',1863.5,3,0]
    ]) {
      d.loadDebugMap([{lane:keys-1,time:500},{lane:0,time:1000,endTime:2000},
        {lane:1,time:tap}], {keyCount:keys,od:5});
      await d.startGame();
      d.pressLane(keys-1,500); d.releaseLane(keys-1,550); d.pressLane(0,1000);
      d.updateJudgement(1986); d.updateJudgement(2000); d.updateJudgement(2019);
      d.releaseLane(0,2100); d.updateJudgement(2200);
      const live=score();
      d.finishGame();
      const runs=[];
      for (const steps of [[1986,2002,2019],[1980,2011,2028],[]]) {
        await d.startGame({replay:true});
        for (const t of steps) d.advanceReplay(t);
        d.advanceReplay(2200);
        runs.push({score:score(),matches:d.getState().replay.resultCheck?.matches});
      }
      check(keys+'K NR '+label,live[1]===expectedMax&&live[2]===expectedCombo&&live[3]===4&&live[4]===1&&
        runs.every(r=>r.matches&&String(r.score)===String(live)),{live,runs});
      d.quitToMenu();
    }
  }
  // The pending set is ordered by head time, which can be the reverse of tail time.
  for (const steps of [[1980,2000,2010,2050],[2070]]) {
    d.loadDebugMap([{lane:0,time:900,endTime:2040},{lane:1,time:1000,endTime:2000},
      {lane:2,time:1870}],{keyCount:4});
    await d.startGame(); d.pressLane(0,900); d.pressLane(1,1000);
    for (const t of steps) d.updateJudgement(t);
    const s=score();
    check('NR overlapping holds '+steps.length,s[1]===3&&s[2]===1&&s[3]===5&&s[4]===1,s);
    d.quitToMenu();
  }
  // A dropped long note times out after the regular 1.5x tail window.
  for (const end of [1790,1800]) {
    d.loadDebugMap([{lane:0,time:900,endTime:end},{lane:1,time:1000,endTime:2000}],{keyCount:4});
    await d.startGame(); d.pressLane(0,900); d.pressLane(1,1000);
    d.releaseLane(0,1200); d.updateJudgement(2200);
    const s=score();
    check('NR missed tail '+end,s[2]===(end===1790?1:0)&&s[3]===4&&s[4]===1,s);
    d.quitToMenu();
  }
  const sd = document.getElementById('modSuddenDeath');
  sd.checked=true; sd.onchange();
  for(const [tap,parts] of [[1850,3],[1870,4]]) {
    for(const steps of [[1990,2000,2011],[2011]]) {
      d.loadDebugMap([{lane:2,time:500},{lane:0,time:1000,endTime:2000},{lane:1,time:tap}],{keyCount:4});
      await d.startGame();
      d.pressLane(2,500); d.releaseLane(2,550); d.pressLane(0,1000);
      for(const t of steps) d.updateJudgement(t);
      const live=score(),end=d.getState();
      const duration=d.getReplay().duration;
      await d.startGame({replay:true});
      d.advanceReplay(duration);
      const replay=d.getState();
      check('NR + SD '+tap+' / '+steps.length+' frame(s)',!end.gameActive&&live[3]===parts&&live[2]===0&&
        !replay.gameActive&&replay.replay.resultCheck?.matches,{live,replayed:score(),duration});
      d.quitToMenu();
    }
  }
  sd.checked=false; sd.onchange();
  mod.checked=false;
  mod.onchange();
  for (const k of [1,4,7,18,4]) {
    const lane=k-1;
    d.loadDebugMap([{lane,time:1000},{lane,time:1500,endTime:2000}],{keyCount:k,od:5});
    await d.startGame();
    d.pressLane(lane,1000); d.releaseLane(lane,1040); d.pressLane(lane,1500);
    const boundary=2000+d.judgeWindows(5).meh*ManiaHoldRules.RELEASE_WINDOW_LENIENCE;
    d.updateJudgement(boundary);
    const before=d.getState().activeHolds;
    d.releaseLane(lane,boundary);
    const s=d.getState();
    check('regular tail and switch '+k+'K',s.keyCount===k&&before===1&&s.activeHolds===0&&
      s.judgedCount===3&&s.judgements.meh===1&&s.judgements.miss===0,score());
    d.quitToMenu();
  }
  return results;
}

function testClock() {
  const results=[];
  for (const rate of [.75,1,1.5]) for(const offset of [-100,0,100]) {
    let now=0;
    const element={src:'silent.wav',duration:8,paused:true,currentTime:0,pause(){this.paused=true;}};
    const clock=ManiaClock.createGameClock({audioElement:element,now:()=>now,getRate:()=>rate,getOffset:()=>offset});
    clock.startAt(offset-300);
    now=100; const paused=clock.pause(); now+=300;
    const drift=clock.songTime()-paused; clock.resume();
    now=300+360/rate;
    const before=clock.songTime();
    clock.startAudioAtLeadBoundary();
    const after=clock.songTime(), audioMs=element.currentTime*1000;
    results.push({rate,offset,before,after,audioMs,drift});
  }
  return results;
}

async function audioMap({seconds,offset=0,compensation=0,first=2000}) {
  const d=__maniaDebug;
  d.quitToMenu();
  for(const [id,value] of [['audioOffset',offset],['inputOffset',compensation]]) {
    const input=document.getElementById(id); input.value=value; input.oninput();
  }
  const lines=['osu file format v14','[General]','Mode: 3','AudioFilename: silence.wav',
    '[Metadata]','Title: Timing QA','Artist: QA','Creator: QA','Version: 4K','[Difficulty]',
    'CircleSize:4','OverallDifficulty:5','HPDrainRate:2','SliderMultiplier:1.4',
    '[TimingPoints]','0,500,4,1,1,65,1,0','[HitObjects]',
    '64,192,'+first+',1,0,0:0:0:0:','448,192,2650,128,0,3100:0:0:0:0:','192,192,6500,1,0,0:0:0:0:'];
  const rate=24000,bytes=new ArrayBuffer(44+Math.round(rate*seconds)*2),wav=new DataView(bytes);
  const put=(at,s)=>[...s].forEach((ch,i)=>wav.setUint8(at+i,ch.charCodeAt(0)));
  put(0,'RIFF');wav.setUint32(4,bytes.byteLength-8,true);put(8,'WAVEfmt ');
  for(const [at,v] of [[16,16],[24,rate],[28,2*rate],[40,bytes.byteLength-44]])wav.setUint32(at,v,true);
  for(const [at,v] of [[20,1],[22,1],[32,2],[34,16]])wav.setUint16(at,v,true);
  put(36,'data');
  await d.loadLooseOsu([new File([lines.join('\n')],'test.osu'),new File([bytes],'silence.wav',{type:'audio/wav'})]);
  await d.startGame();
}

async function probe() {
  const d=__maniaDebug, timeline=ManiaInput.createTimeline(), errors=[];
  for (const rate of [.75,1,1.5]) {
    timeline.start(0,rate,12);
    for (const delay of [0,16,80]) {
      const value=timeline.sample(3000,{timeStamp:2000-delay},2000);
      errors.push(value-(3000-(12+delay)*rate));
    }
  }
  const notes=[{lane:0,time:1200},{lane:3,time:1400,endTime:2200},
    {lane:1,time:1650},{lane:2,time:1900},{lane:0,time:9000}];
  d.loadDebugMap(notes,{keyCount:4});
  await d.startGame(); d.pauseGame();
  const costs=[];
  for(let i=0;i<80;i++) {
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
    if(i>=10)costs.push(performance.now()-start);
  }
  const s=d.getState();
  d.quitToMenu();
  costs.sort((a,b)=>a-b);
  return {errors,parts:s.judgedCount,score:s.score,miss:s.judgements.miss,
    drawMs:{frames:costs.length,median:costs[35],p95:costs[66],max:costs.at(-1)}};
}

async function media(page,label) {
  await page.evaluate(audioMap,{seconds:8,offset:200});
  const moved=await page.evaluate(async()=>{
    const d=__maniaDebug,m=document.getElementById('music'),ctrl=document.getElementById('audioOffset');
    const waiting=d.getState().playback.clock.waitingForAudioLead;
    ctrl.value='-100'; ctrl.oninput();
    await new Promise(resolve=>setTimeout(resolve,350));
    const s=d.getState();
    return {waiting,paused:m.paused,source:s.playback.clock.source,time:m.currentTime};
  });
  check(label+' / live offset across start',moved.waiting&&!moved.paused&&moved.source==='audio'&&moved.time>.1,moved);
  await page.evaluate(audioMap,{seconds:8});
  await page.waitForFunction(()=>document.getElementById('music').currentTime>.25);
  const stale=await page.evaluate(()=>{
    const d=__maniaDebug,m=document.getElementById('music'),before=d.getState().songMs;
    m.dispatchEvent(new Event('ended'));
    const s=d.getState();
    d.quitToMenu();
    return {before,after:s.songMs,judged:s.judgedCount,source:s.playback.clock.source};
  });
  check(label+' / obsolete end after map switch',stale.judged===0&&Math.abs(stale.after-stale.before)<50&&stale.source==='audio',stale);
  // Natural media end 170 ms after the note. A +100 ms manual correction
  // leaves this note inside the accepted window, even though raw time does not.
  await page.evaluate(audioMap,{seconds:2.17,compensation:100});
  const tail=await page.evaluate(async()=>{
    const d=__maniaDebug,m=document.getElementById('music');
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('no natural media end')),6000);
      m.addEventListener('ended',()=>{clearTimeout(timer);resolve();},{once:true});
    });
    const s=d.getState();
    d.pressLane(0,2070); d.releaseLane(0,2080);
    const hit=d.getState();
    d.pauseGame();
    const t=d.getState().songMs;
    await new Promise(r=>setTimeout(r,80));
    const drift=d.getState().songMs-t;
    d.resumeGame();
    await new Promise(r=>setTimeout(r,120));
    const next=d.getState();
    d.quitToMenu();
    return {miss:s.judgements.miss,source:next.playback.clock.source,good:hit.judgements.good,
      drift,advanced:next.songMs-t,offset:s.inputTiming.offset};
  });
  check(label+' / natural end, compensation and wall-clock resume',tail.miss===0&&tail.good===1&&tail.offset===100&&
    tail.drift===0&&tail.advanced>=70&&tail.source==='wall-after-audio',tail);
  await page.evaluate(audioMap,{seconds:8,offset:200});
  const paused=await page.evaluate(async()=>{
    const d=__maniaDebug,m=document.getElementById('music'),ctrl=document.getElementById('audioOffset');
    d.pauseGame();
    const frozen=d.getState().songMs;
    ctrl.value='-100'; ctrl.oninput();
    await new Promise(r=>setTimeout(r,100));
    const drift=d.getState().songMs-frozen,quiet=m.paused;
    d.resumeGame();
    await new Promise(r=>setTimeout(r,350));
    const resumed=d.getState().playback.clock.source;
    d.quitToMenu();
    return {drift,quiet,resumed};
  });
  check(label+' / paused offset change',paused.drift===0&&paused.quiet&&paused.resumed==='audio',paused);
  await page.evaluate(()=>{
    const auto=document.getElementById('autoPlay');
    auto.checked=true; auto.onchange();
  });
  await page.evaluate(audioMap,{seconds:8});
  const seek=await page.evaluate(async()=>{
    const d=__maniaDebug, m=document.getElementById('music');
    d.pauseAutoTransport(); d.seekAutoPlayTo(45,'chart');
    const held=d.getState();
    d.seekAutoPlayTo(70,'chart');
    const after=d.getState();
    d.seekAutoPlayTo(10,'chart');
    const before=d.getState();
    d.resumeGame();
    await new Promise(resolve=>setTimeout(resolve,200));
    const back=d.getState();
    d.quitToMenu();
    const auto=document.getElementById('autoPlay');
    auto.checked=false;auto.onchange();
    return {held:held.activeHolds,after:after.judgedCount,miss:after.judgements.miss,
      before:before.judgedCount,paused:before.paused,resume:back.playback.clock.source};
  });
  check(label+' / paused AutoPlay seek across hold and rewind',seek.held===1&&seek.after===3&&!seek.miss&&
    !seek.before&&seek.paused&&seek.resume==='audio',seek);
  // Exercise a real lead-in and the same media element with its source removed.
  await page.evaluate(audioMap,{seconds:8,offset:120,first:1800});
  const lead=await page.evaluate(async()=>{
    const d=__maniaDebug,m=document.getElementById('music');
    await new Promise(resolve=>setTimeout(resolve,650));
    const active=d.getState();
    d.quitToMenu();
    d.loadDebugMap([{lane:0,time:2000}],{keyCount:1});
    await d.startGame();
    await new Promise(resolve=>setTimeout(resolve,250));
    const silent=d.getState();
    const noSource=!m.getAttribute('src');
    d.quitToMenu();
    return {source:active.playback.clock.source,offset:active.playback.audioOffset,
      audioMs:active.playback.audioCurrentMs,chartMs:active.songMs,noSource,
      silentSource:silent.playback.clock.source,silentTime:silent.songMs,judged:silent.judgedCount};
  });
  check(label+' / actual lead-in and switch to silent 1K',lead.source==='audio'&&lead.audioMs>0&&
    Math.abs(lead.chartMs-lead.audioMs-lead.offset)<5&&lead.noSource&&lead.silentSource==='wall'&&
    lead.silentTime>100&&!lead.judged,lead);
  for(const [keys,offset] of [[4,120],[7,0],[18,-100]]) {
    await page.evaluate(audioMap,{seconds:8,offset});
    await page.waitForFunction(()=>document.getElementById('music').currentTime>.1);
    const transition=await page.evaluate(async keys=>{
      const d=__maniaDebug, m=document.getElementById('music');
      d.quitToMenu();
      if(keys===4)d.loadDemoMap();
      else {
        const text=['osu file format v14','[General]','Mode: 3','AudioFilename: missing.wav',
          '[Metadata]','Title: Silent','Artist: QA','Creator: QA','Version: test','[Difficulty]',
          'CircleSize:'+keys,'OverallDifficulty:5','[TimingPoints]','0,500,4,1,1,65,1,0',
          '[HitObjects]','12,192,2000,1,0,0:0:0:0:'].join('\n');
        await d.loadLooseOsu([new File([text],'silent.osu')]);
      }
      await d.startGame();
      const before=d.getState();
      const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
      await sleep(240);
      d.pauseGame();
      const frozen=d.getState().songMs;
      await sleep(80);
      const drift=d.getState().songMs-frozen;
      d.resumeGame();
      await sleep(240);
      const after=d.getState();
      d.quitToMenu();
      return {keys:after.keyCount,noSource:!m.getAttribute('src'),drift,
        played:frozen-before.songMs,resumed:after.songMs-frozen,source:after.playback.clock.source,
        canPlay:after.playback.clock.canPlayAudio,judged:after.judgedCount};
    },keys);
    check(label+' / audio to silent, pause and resume '+keys+'K',transition.keys===keys&&
      transition.noSource&&!transition.drift&&transition.played>150&&transition.resumed>150&&
      transition.source==='wall'&&!transition.canPlay&&!transition.judged,transition);
  }
  await page.evaluate(audioMap,{seconds:8});
  await page.waitForFunction(()=>document.getElementById('music').currentTime>.15);
  const restored=await page.evaluate(()=>{
    const d=__maniaDebug,s=d.getState();
    d.quitToMenu();
    return {clock:s.playback.clock.source,keys:s.keyCount,judged:s.judgedCount};
  });
  check(label+' / return from silent chart to audio',restored.clock==='audio'&&restored.keys===4&&!restored.judged,restored);
}

async function main() {
  const browser=await launch();
  let host;
  try {
    host=await serve();
    const targets=[['module',host.url]];
    if(!process.argv.includes('--module-only'))targets.push(['single',pathToFileURL(singlePath).href]);
    for(const [label,url] of targets){
      const page=await browser.newPage({offline:label==='single',viewport:{width:1366,height:768}});
      try{
        const errors=[];
        page.on('pageerror',e=>errors.push(e.message));
        await page.goto(url);
        await page.waitForFunction(()=>!!window.__maniaDebug);
        const clock=await page.evaluate(testClock);
        check(label+' / lead-in boundary',clock.every(c=>!c.drift&&Math.abs(c.before-c.after)<.001&&
          Math.abs(c.audioMs-60)<.001),clock);
        for(const r of await page.evaluate(testCharts))check(label+' / '+r.name,r.passed,r.data);
        await media(page,label);
        check(label+' / boot and runtime',await page.evaluate(()=>__maniaDebug.getState().version)===version&&!errors.length,errors);
      }finally{await page.close();}
    }
    for(let round=1;round<=3;round++) {
      for(const [label,url] of (round%2?targets:[...targets].reverse())){
        const page=await browser.newPage({offline:label==='single',viewport:{width:1366,height:768}});
        try{
          await page.goto(url);
          await page.waitForFunction(()=>!!window.__maniaDebug);
          const v=await page.evaluate(()=>__maniaDebug.getState().version);
          const fixed=await page.evaluate(probe);
          const stats=await sampleClock(page);
          const sample={round,label,version:v,...stats,fixed};
          report.samples.push(sample);
          console.log('FRAME',JSON.stringify(sample));
          check(label+' / round '+round,v===version&&!stats.drift&&stats.clock==='audio'&&
            stats.resumed>stats.before+1200&&stats.judged===3&&!stats.counts.miss&&fixed.parts===5&&
            fixed.miss===0&&fixed.score===821377&&fixed.errors.every(e=>Math.abs(e)<1e-6),sample);
        }finally{await page.close();}
      }
    }
  }finally{host?.server.close(); await browser.close();}
}
main().catch(e=>check('runtime',false,e.stack)).finally(()=>{
  report.failed=report.checks.filter(c=>!c.passed).length;
  report.passed=report.checks.length-report.failed;
  const name='timing-regression-v'+version.replaceAll('.','')+'-'+stamp+'.json';
  fs.writeFileSync(path.join(root,'qa','results',name),JSON.stringify(report,null,2),{flag:'wx'});
  console.log('SUMMARY',report.passed,'passed',report.failed,'failed',name);
  if(report.failed)process.exitCode=1;
});
