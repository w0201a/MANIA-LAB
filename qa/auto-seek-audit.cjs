'use strict';
// Run on a fresh context. Use chart functions and form handlers, never device input.
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {launch,serve,root,singlePath} = require('./browser-support.cjs');
const stamp = new Date().toISOString().replace(/\D/g,'');
const version = require('../package.json').version;
const report = {version,checks:[],files:[]};
const prefix=path.join(root,'qa/results','auto-seek-v'+version.replaceAll('.','')+'-'+stamp);
const moduleOnly=process.argv.includes('--module');
const store=(name,passed,data)=>{
  report.checks.push({name,passed:!!passed,data});
  if(!passed)console.log('FAIL',name,JSON.stringify(data)?.slice(0,450));
};
async function scenarios() {
  const d=__maniaDebug, results=[], el=id=>document.getElementById(id);
  const stage=name=>console.log('auto-audit: '+name);
  stage('pause and judgement');
  const check=(name,passed,data)=>results.push({name,passed,data});
  const setting=(id,value)=>{const node=el(id);if(node.type==='checkbox')node.checked=value;else node.value=value;node.onchange();};
  const begin=async (notes,keyCount=4)=>{
    d.quitToMenu();
    d.loadDebugMap(notes,{keyCount});
    await d.startGame();
    d.pauseAutoTransport();
  };
  const sample=()=>{
    const s=d.getState();
    return {at:s.songMs,judged:s.judgedCount,combo:s.combo,score:s.score,miss:s.judgements.miss,
      holds:s.activeHolds,tails:s.pendingHoldTails,down:s.autoPlayPressedLanes,
      drawn:[...el('keypad').children].flatMap((k,i)=>k.classList.contains('active')?[i]:[])};
  };
  const tick=ms=>{d.autoPlayStep(ms);d.updateJudgement(ms);};
  setting('autoPlay',true);
  setting('autoPlayTimeline','notes');
  // Pause between render callbacks, just after the clock has crossed the start of a hold.
  for(const menu of [false,true]){
    await begin([{time:1000,lane:2,endTime:1600},{time:2000,lane:3}]);
    d.seekAutoPlayTo(49.5);
    const request=window.requestAnimationFrame,play=AudioBufferSourceNode.prototype.start;
    let sounded=0;
    try{
      window.requestAnimationFrame=()=>0;
      AudioBufferSourceNode.prototype.start=function(...args){sounded++;return play.apply(this,args);};
      d.resumeGame();
      await new Promise(r=>setTimeout(r,65));
      if(menu)d.pauseGame();else d.pauseAutoTransport();
    }finally{window.requestAnimationFrame=request;AudioBufferSourceNode.prototype.start=play;}
    const held=sample();
    check((menu?'menu':'transport')+' pause samples elapsed Auto frames',held.at>=1000&&held.at<1600&&
      held.holds===1&&held.judged===1&&held.drawn[0]===2&&!sounded,{...held,sounded});
  }
  for(const keys of [1,4,7,18]){
    const notes=[{lane:0,time:1000,endTime:1500},{lane:0,time:1500},
      {lane:keys-1,time:1600},{lane:keys-1,time:2000}];
    await begin(notes,keys);
    d.seekAutoPlayTo(25,'notes');
    const hold=sample();
    check(keys+'K hold at 1250',hold.at===1250&&hold.holds===1&&hold.tails===1&&hold.down[0]===0&&hold.drawn[0]===0,hold);
    d.seekAutoPlayTo(50,'notes');
    const tap=sample();
    check(keys+'K release and same-lane tap',tap.at===1500&&!tap.holds&&tap.judged===3&&tap.drawn[0]===0,tap);
    d.seekAutoPlayTo(100,'notes');
    const end=sample();
    d.seekAutoPlayTo(0,'chart');
    const back=sample();
    tick(2010);
    const again=sample();
    check(keys+'K rewind and replay',end.score===1000000&&!end.miss&&end.judged===5&&back.judged===0&&
      !back.down.length&&!back.drawn.length&&!back.tails&&again.score===end.score&&again.combo===end.combo,{end,back,again});
  }
  const duplicates=[{lane:0,time:1000},{lane:0,time:1000},{lane:1,time:2000}];
  await begin(duplicates);
  tick(1000); tick(1300); tick(2500);
  const reference=sample();
  d.seekAutoPlayTo(50); tick(1300); tick(2500);
  const resumed=sample();
  check('same-lane stack remains eligible for expiry after seek',reference.judged===3&&reference.miss===1&&
    resumed.judged===3&&reference.score===resumed.score&&resumed.miss===reference.miss,{reference,resumed});
  // A real frame on either side of a missed head must agree with rebuilding the entire interval.
  const corner=[{lane:0,time:1000},{lane:0,time:1000},{lane:1,time:1500},{lane:2,time:2000}];
  await begin(corner);
  tick(1000);tick(1300);tick(2000);
  const straight=sample(); d.seekAutoPlayTo(100);const jumped=sample();
  check('late frame expiry precedes next chord',straight.combo===jumped.combo&&straight.score===jumped.score&&straight.judged===4,{straight,jumped});
  // Repeat a burst that uses the typed frame buffer and compact checkpoints.
  stage('dense import');
  d.quitToMenu();
  setting('noFail',true);
  const t0=performance.now();
  let burst='osu file format v14\n[General]\nMode:3\n[Metadata]\nTitle:Burst\nVersion:Large\n[Difficulty]\nCircleSize:4\nOverallDifficulty:6\n[TimingPoints]\n0,500,4,1,0,100,1,0\n[HitObjects]\n64,192,1600,128,0,2000:0:0:0:0:\n';
  for(let time=5000;time<5012;time++)burst+=[64,192,320,448].map(x=>x+',192,'+time+',1,0,0:0:0:0:\n').join('').repeat(2520);
  burst+='64,192,10000,1,0,0:0:0:0:\n';
  await d.loadLooseOsu([new File([burst],'burst.osu')]);
  stage('dense start');
  const t1=performance.now();
  await d.startGame();d.pauseAutoTransport();
  const t2=performance.now();
  const mark=()=>{
    const {judged,score,combo,maxCombo,counts}=d.getChartSummary();
    return {judged,score,combo,maxCombo,counts};
  };
  stage('dense playback');
  tick(5300);
  const played=mark(),t3=performance.now();
  stage('dense seek');
  d.seekAutoPlayTo(25);const early=mark();
  d.seekAutoPlayTo(53);const repeated=mark();
  check('120960 dense taps, normal and seek',played.judged===120962&&played.score===373246&&played.combo===110877&&
    played.counts.perfect===110886&&played.counts.miss===10076&&early.judged===2&&
    JSON.stringify(played)===JSON.stringify(repeated),{played,early,repeated,load:t1-t0,start:t2-t1,play:t3-t2,seek:performance.now()-t3});
  d.quitToMenu();
  stage('No Release and Sudden Death');
  d.loadDebugMap([{time:2000,lane:0}]);
  setting('noFail',false);
  setting('modNoRelease',true);
  await begin([{time:1000,lane:0,endTime:2000},{time:2000,lane:1},{time:4000,lane:0}]);
  d.seekAutoPlayTo(50);
  const nr=sample();
  check('No Release includes exactly one tail',nr.judged===3&&nr.combo===3&&!nr.tails&&!nr.holds,nr);
  d.quitToMenu();setting('modNoRelease',false);
  setting('modSuddenDeath',true);
  el('modRestartOnFail').checked=false;
  await begin(corner);
  d.seekAutoPlayTo(100);
  const failed=sample();
  check('Sudden Death ends before the next chord',!d.getState().gameActive&&failed.judged===2&&failed.miss===1,failed);
  d.quitToMenu();
  stage('automatic restart');
  await begin(corner);
  el('modRestartOnFail').checked=true;
  d.seekAutoPlayTo(100);
  const restart=d.getState();
  check('automatic restart drops the old seek',restart.gameActive&&!restart.paused&&restart.judgedCount===0&&
    restart.songMs<1000&&!restart.autoPlayFrameIndex,{active:restart.gameActive,at:restart.songMs,parts:restart.judgedCount});
  d.quitToMenu();
  setting('modSuddenDeath',false);
  stage('Muted');
  setting('modMuted',true);
  el('mutedCombo').value='10';el('mutedCombo').oninput();
  for(const inverse of [false,true]){
    setting('mutedInverse',inverse);
    await begin([...Array.from({length:10},(_,i)=>({time:1000+100*i,lane:i%4})),{time:4000,lane:2}]);
    const levels=[75,35,0].map(percent=>{
      d.seekAutoPlayTo(percent,'music');
      const {mutedGain,mutedTarget}=d.getState().modRuntime;
      return {combo:sample().combo,mutedGain,mutedTarget,volume:el('music').volume};
    });
    check('Muted follows rebuilt combo, inverse='+inverse,levels.every((s,i)=>{
      const expected=inverse?1-i/2:i/2;
      return el('mutedCombo').value==='10'&&s.combo===10-5*i&&s.mutedGain===expected&&s.mutedTarget===expected&&s.volume===expected;
    }),levels);
    d.quitToMenu();
  }
  setting('modMuted',false);setting('mutedInverse',false);
  stage('checkpoints');
  const dense=Array.from({length:4000},(_,i)=>({lane:i%7,time:1000+15*i}));
  await begin(dense,7);
  const started=performance.now();
  d.seekAutoPlayTo(100,'notes');
  const initial=performance.now()-started, full=sample();
  d.seekAutoPlayTo(72.2,'notes');
  const cp=d.getState().autoPlayCheckpoints;
  d.seekAutoPlayTo(3,'notes');d.seekAutoPlayTo(100,'notes');
  const again=sample();
  check('distributed checkpoints and repeat',cp.count>1&&cp.count<=16&&cp.lastSeekRestoredFrame>0&&
    full.score===1000000&&again.score===full.score&&again.judged===4000,{cp,initial,again});
  stage('controls');
  await begin([{time:1000,lane:0},{time:601000,lane:1}]);
  document.querySelector('.right-panel').open=true;
  const range=el('autoPlaySeek');
  range.value='25.5';range.oninput();
  const preview=el('autoPlayTime').textContent,before=sample();
  range.onchange();
  check('slider shows exact destination before one commit',preview.includes('2:34.000')&&before.judged===0&&sample().at===154000,{preview,before,after:sample()});
  const field=el('autoSeekTime'),go=el('autoSeekGo');
  if(field&&go){
    const jump=text=>{field.value=text;go.onclick();return sample().at;};
    const a=jump('1:23.456'),b=jump('83.457'),c=jump('1:65'),invalid=field.getAttribute('aria-invalid'),e=jump('9999');
    check('absolute time, raw seconds, invalid syntax, out-of-range guard',a===83456&&b===83457&&c===b&&invalid==='true'&&e===b,{a,b,c,invalid,e});
    el('autoSeekBack').onclick();const rewind=sample().at;
    el('autoSeekForward').onclick();
    check('five second steps',rewind===78457&&sample().at===83457,{rewind,at:sample().at});
    el('autoPlayFirst').onclick();el('autoSeekBack').onclick();
    const min=sample().at;
    el('autoPlayLast').onclick();el('autoSeekForward').onclick();
    check('step buttons clamp at both ends',min===1000&&sample().at===601000,{min,at:sample().at});
    setting('autoPlayTimeline','music');
    const music=jump('0:00.500');
    setting('autoPlayTimeline','notes');
    const held=sample().at;
    check('music allows intro, changing scale does not seek',music===500&&held===500&&d.getState().paused,{music,held});
    const locked=el('autoSeekBack').disabled;
    el('autoSeekBack').onclick();
    check('back never jumps forward before the first note',locked&&sample().at===500,{locked,at:sample().at});
  }else check('absolute time and step controls available',false);
  await begin([{time:1000,lane:0},{time:4000,lane:2}]);
  document.querySelector('.right-panel').open=true;el('skipSettings').open=true;
  d.resumeGame();
  range.value='50';range.oninput();
  const freeze=sample().at;
  await new Promise(r=>setTimeout(r,100));
  const drift=sample().at-freeze;
  const pending=range.value;
  range.onchange();
  await new Promise(r=>setTimeout(r,100));
  const playing=d.getState();
  check('drag stays put, then resumes once',!drift&&pending==='50'&&!playing.paused&&playing.songMs>2530&&playing.songMs<2950,
    {drift,pending,paused:playing.paused,at:playing.songMs});
  range.value='65';range.oninput();
  range.onpointercancel?.();
  check('cancel restores playback without seeking',!d.getState().paused&&sample().at<2920,sample());
  el('autoPlayLast').onclick();
  await new Promise(r=>setTimeout(r,240));
  const endState=d.getState();
  check('last frame available for inspection',endState.gameActive&&endState.paused&&endState.songMs===4000&&endState.judgedCount===2,
    {end:endState.songMs,paused:endState.paused,active:endState.gameActive});
  el('autoPlayFirst').onclick();
  check('return from end to first tap',d.getState().paused&&sample().at===1000&&sample().judged===1,sample());
  d.quitToMenu();
  // A one-note chart has the same head and tail location.
  await begin([{time:1000,lane:2}]);
  el('autoPlayLast').onclick();
  check('zero-duration note range',sample().at===1000&&sample().judged===1&&sample().score===1000000,sample());
  await begin([{time:1000,lane:0},{time:4000,lane:2}]);
  d.pauseGame();
  el('pauseSettingsBtn').onclick();
  range.value='50';range.oninput();range.onchange();
  check('ordinary pause dialog stays paused',el('pauseBox').open&&d.getState().paused&&
    !d.getState().autoTimeline.transportPaused&&sample().at===2500,sample());
  d.quitToMenu();
  await begin([{time:1000,lane:0},{time:4000,lane:2}]);
  d.resumeGame();range.value='75';range.oninput();
  await begin([{time:3000,lane:0},{time:5000,lane:1}],7);
  check('switch while scrubbing clears draft',range.value==='0'&&sample().judged===0&&d.getState().keyCount===7&&
    !el('autoPlayTime').textContent.includes('松开'),{value:range.value,state:sample()});
  d.quitToMenu();
  setting('autoPlay',false);
  d.loadDebugMap([{time:1000,lane:0}],{keyCount:1});
  await d.startGame(); d.pauseGame();
  d.seekAutoPlayTo(100);
  check('manual session unaffected',!d.getState().autoTimeline.enabled&&range.disabled&&sample().judged===0&&sample().at<900,sample());
  d.quitToMenu();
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
async function media() {
  const d=__maniaDebug, el=id=>document.getElementById(id);
  const track=el('music'), slider=el('autoPlaySeek'),mode=el('autoPlayTimeline');
  const wait=t=>new Promise(r=>setTimeout(r,t));
  d.pauseAutoTransport();
  mode.value='music';mode.onchange();
  document.querySelector('.right-panel').open=true;el('skipSettings').open=true;
  const bounds=d.autoTimelineBounds('music');
  d.seekAutoPlayTo(2800/bounds.end*100,'music');
  await wait(80);
  const first=d.getState(),seconds=track.currentTime;
  d.resumeGame();
  const progress=async after=>{
    const start=performance.now();
    while(performance.now()-start<2500&&d.getState().songMs<after+60)await wait(20);
    return Math.round(performance.now()-start);
  };
  const startup=await progress(2800);
  const resumed=d.getState();
  slider.value='72';slider.oninput();
  const frozen=track.currentTime,muted=track.paused;
  await wait(130);
  const drift=track.currentTime-frozen;
  slider.onchange();
  const restart=await progress(bounds.end*.72);
  const later=d.getState();
  d.pauseGame();
  d.seekAutoPlayTo(10,'music');
  const back=d.getState();
  const sample={first:first.songMs,hold:first.activeHolds,seconds,clock:resumed.playback.clock.source,resume:resumed.songMs,
    drift,muted,startup,restart,later:later.songMs,parts:later.judgedCount,back:back.songMs,paused:back.paused,quiet:track.paused,bounds};
  const offset=el('audioOffset');
  offset.value=-100;offset.oninput();
  sample.adjusted={time:el('autoPlayTime').textContent,hint:el('autoPlayRangeHint').textContent,
    percent:+slider.value,at:d.getState().songMs,end:d.autoTimelineBounds('music').end};
  d.seekAutoPlayTo(95,'music');
  const tail=d.getState().songMs;
  mode.value='notes';mode.onchange();
  const forward=el('autoSeekForward'),locked=!!forward?.disabled;
  forward?.onclick();
  sample.tail={tail,available:!!forward,locked,after:d.getState().songMs};
  d.quitToMenu();
  return sample;
}
async function outro(){
  const d=__maniaDebug,el=id=>document.getElementById(id),track=el('music');
  const mode=el('autoPlayTimeline'),skip=el('autoPlaySkipOutro');
  const results=[];
  for(const kind of ['music','notes']){
    mode.value=kind;mode.onchange();
    skip.checked=kind==='music';skip.onchange();
    d.pauseAutoTransport();d.seekAutoPlayTo(100,'notes');d.resumeGame();
    const start=performance.now();
    while(performance.now()-start<3000&&track.currentTime<7.48)await new Promise(r=>setTimeout(r,25));
    const state=d.getState();
    results.push({kind,active:state.gameActive,parts:state.judgedCount,at:state.songMs,miss:state.judgements.miss});
  }
  d.quitToMenu();
  return results;
}
async function audioRepeat() {
  const d=__maniaDebug;
  const bounds=d.autoTimelineBounds('music'),times=[],track=document.getElementById('music');
  for (const target of [2700,4600,2750,4400,2500,3200]){
    d.pauseAutoTransport();
    d.seekAutoPlayTo(target*100/bounds.end,'music');
    const sample=d.getState();
    const started=performance.now();
    d.resumeGame();
    while(performance.now()-started<3000&&track.currentTime*1000<target-120+60)await new Promise(r=>setTimeout(r,10));
    const state=d.getState();
    times.push({target,at:sample.songMs,delay:Math.round(performance.now()-started),
      advanced:Math.round(state.songMs-target),clock:state.playback.clock.source,miss:state.judgements.miss,hold:sample.activeHolds});
  }
  d.quitToMenu();
  return times;
}
async function drawer(p,label,width,pauseMenu) {
  await p.setViewportSize({width,height:width>600?768:700});
  await p.evaluate(async menu=>{
    const d=__maniaDebug;d.quitToMenu();
    const a=document.getElementById('autoPlay');a.checked=true;a.onchange();
    d.loadDebugMap([{time:1500,lane:0},{time:2000,lane:1,endTime:4000},{time:90000,lane:3}]);
    await d.startGame();
    if(menu){d.pauseGame();document.getElementById('pauseSettingsBtn').onclick();}
    else {d.pauseAutoTransport();document.querySelector('.right-panel').open=true;}
    d.seekAutoPlayTo(3);
  },pauseMenu);
  await p.waitForTimeout(120);
  const ui=await p.evaluate(()=>{
    const panel=document.querySelector('.right-panel'),group=document.getElementById('skipSettings'),box=panel.getBoundingClientRect();
    const rows=['autoPlayTimeline','autoPlaySeek','autoPlayTime','autoSeekTime','autoSeekGo','autoSeekBack','autoSeekForward','autoPlayLast'];
    const clipped=rows.filter(id=>{
      const node=document.getElementById(id),r=node?.getBoundingClientRect();
      return !r?.width||r.left<box.left||r.right>box.right||r.top<box.top||r.bottom>box.bottom||node.scrollWidth>node.clientWidth+2;
    });
    return {clipped,opened:group.open,overflow:panel.scrollWidth-panel.clientWidth,visible:box.width>0};
  });
  store(label+' '+width+' Auto controls visible on opening settings, menu='+pauseMenu,!ui.clipped.length&&ui.opened&&ui.overflow<=1&&ui.visible,ui);
  const covered=await p.evaluate(()=>{
    const ids=['autoPlayTimeline','autoPlaySeek','autoSeekTime','autoSeekGo','autoSeekBack','autoSeekForward','autoPlayLast','autoPlayFirst'];
    return ids.filter(id=>{
      const node=document.getElementById(id),r=node?.getBoundingClientRect();
      return !r||!node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    });
  });
  store(label+' '+width+' controls unobstructed, menu='+pauseMenu,!covered.length,covered);
  const shot=prefix+'-'+label+'-'+width+(pauseMenu?'-paused':'')+'.png';
  await p.screenshot({path:shot});
  report.files.push(path.basename(shot));
  await p.evaluate(()=>__maniaDebug.quitToMenu());
}
async function run() {
  const browser=await launch();
  let server;
  try {
    const targets=[];
    const host=await serve();server=host.server;
    targets.push(['module',host.url]);
    if(!moduleOnly)targets.push(['single',pathToFileURL(singlePath).href]);
    for(const [label,url] of targets){
      const p=await browser.newPage({offline:label!=='module',viewport:{width:1366,height:768}});
      const errors=[];
      p.on('pageerror',e=>errors.push(e.message));
      try{
        await p.goto(url); await p.waitForFunction(()=>!!window.__maniaDebug);
        const loaded=await p.evaluate(()=>__maniaDebug.getState().version);
        store(label+' expected app version',loaded===report.version,loaded);
        if(loaded!==version)throw new Error(label+' version mismatch, rebuild before testing');
        let stage='starting',timer;
        p.on('console',message=>{
          if(message.text().startsWith('auto-audit: ')){
            stage=message.text().slice(12);
            console.log(label,stage,Math.round(process.uptime()*1000)+'ms');
          }
        });
        try{
          const data=await Promise.race([p.evaluate(scenarios),new Promise((_,reject)=>{
            timer=setTimeout(()=>reject(new Error(label+' scenarios exceeded 60s at '+stage)),60000);
          })]);
          for (const r of data) store(label+' '+r.name,r.passed,r.data);
        }finally{clearTimeout(timer);}
        await p.evaluate(()=>{const a=document.getElementById('autoPlay');a.checked=true;a.onchange();});
        await p.evaluate(audioMap,{seconds:8,offset:120});
        await p.waitForFunction(()=>document.getElementById('music').readyState>=1);
        const m=await p.evaluate(media);
        store(label+' audio seek, offset and hold',Math.abs(m.first-2800)<.1&&m.hold===1&&Math.abs(m.seconds-2.68)<.01&&
          m.clock==='audio'&&m.resume>2840&&m.resume<3100&&m.paused&&m.quiet&&Math.abs(m.back-m.bounds.end/10)<.01,m);
        store(label+' audio frozen during drag, resumed beyond hold',m.muted&&m.drift===0&&m.later>m.bounds.end*.72&&m.parts===3,m);
        store(label+' offset changes paused music range, not song position',
          m.adjusted.end===7900&&m.adjusted.at===m.back&&m.adjusted.hint.includes('0:07.900')&&
          m.adjusted.time.includes('0:07.900')&&m.adjusted.percent===10.3,m.adjusted);
        store(label+' forward never rewinds an outro',m.tail.locked&&m.tail.tail>6500&&m.tail.tail===m.tail.after,m.tail);
        if(process.argv.includes('--repeat')){
          await p.evaluate(audioMap,{seconds:8,offset:120});
          await p.waitForFunction(()=>document.getElementById('music').readyState>=1);
          const outroStates=await p.evaluate(outro);
          store(label+' full music and disabled auto-skip keep the outro',outroStates.every(t=>t.active&&t.parts===4&&
            t.at>=7500&&!t.miss),outroStates);
          await p.evaluate(audioMap,{seconds:8,offset:120});
          await p.waitForFunction(()=>document.getElementById('music').readyState>=1);
          const times=await p.evaluate(audioRepeat);
          console.log('RESUME',label,times.map(t=>t.delay).join(','));
          store(label+' alternating audio seek and resume',times.every(t=>t.at===t.target&&t.advanced>=59&&t.clock==='audio'&&
            !t.miss&&t.hold===Number(t.target>=2650&&t.target<3100)),times);
        }
        for(const width of [1366,390,320])await drawer(p,label,width,width===390);
        await drawer(p,label,320,true);
        store(label+' clean runtime',!errors.length,errors);
      }finally{await p.close();}
    }
  }finally{server?.close();await browser.close();}
}
run().catch(e=>store('exception',false,e.stack)).finally(()=>{
  report.passed=report.checks.filter(c=>c.passed).length;report.failed=report.checks.length-report.passed;
  fs.writeFileSync(prefix+'.json',JSON.stringify(report,null,2),{flag:'wx'});
  console.log('SUMMARY',report.passed,'passed',report.failed,'failed',path.basename(prefix)+'.json');
  process.exitCode=report.failed?1:0;
});
