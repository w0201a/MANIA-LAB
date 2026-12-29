// 命中音效适配层：负责样本解码、缓存、音量节点和安全播放，不参与判定。
(() => {
  'use strict';

  // 浏览器命中音效模块。
  //
  // 游戏运行时只告诉它“载入哪些样本”和“现在击中了哪个 Note”。
  // AudioContext、解码缓存、GainNode 和资源选择都由这里维护，避免音频对象
  // 混进判定与 Canvas 绘制代码。

  function clampVolume(value) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 1;
  }

  function normaliseSampleName(value) {
    return String(value || '')
      .trim()
      .replace(/\\/g, '/')
      .split('/')
      .pop()
      .toLowerCase();
  }

  function isSupportedSample(name) {
    return /\.(?:wav|ogg)$/i.test(name);
  }

  function chooseSampleKey(availableKeys, requestedName) {
    const available = new Set(availableKeys || []);
    const requested = normaliseSampleName(requestedName);
    if (requested && available.has(requested)) return requested;

    const preferredDefaults = [
      'soft-hitnormal.wav',
      'normal-hitnormal.wav',
      'drum-hitnormal.wav',
      'soft-hitnormal.ogg',
      'normal-hitnormal.ogg',
      'drum-hitnormal.ogg',
    ];
    for (const name of preferredDefaults) if (available.has(name)) return name;

    return available.values().next().value || null;
  }

  function copyArrayBuffer(data) {
    if (data instanceof ArrayBuffer) return data.slice(0);
    if (ArrayBuffer.isView(data)) {
      return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    }
    throw new TypeError('音效数据不是有效的二进制缓冲区');
  }

  // A canonical zero-frame PCM WAV occupies its sample slot and suppresses fallback.
  // Leave truncated and non-standard files to the platform decoder.
  const silentSample = Symbol('zero-frame PCM');
  function isEmptyPcm(buffer){
    if(buffer.byteLength!==44)return false;
    const v=new DataView(buffer);
    const channels=v.getUint16(22,true),rate=v.getUint32(24,true),bits=v.getUint16(34,true);
    const align=channels*bits/8;
    return v.getUint32(0)===0x52494646 && v.getUint32(4,true)===36 && // RIFF
      v.getUint32(8)===0x57415645 && v.getUint32(12)===0x666d7420 && // WAVE, fmt
      v.getUint32(16,true)===16 && v.getUint16(20,true)===1 &&
      channels>0 && rate>0 && [8,16,24,32].includes(bits) &&
      v.getUint32(28,true)===rate*align && v.getUint16(32,true)===align &&
      v.getUint32(36)===0x64617461 && v.getUint32(40,true)===0; // data
  }

  // Short hits need a fixed listening window. Silence at either end of a
  // file must not earn extra gain. Measure the channels separately so an
  // out-of-phase stereo sample cannot masquerade as silence.
  function measureHit(buffer, start=0, frames=buffer.length){
    const rate=buffer.sampleRate, channels=buffer.numberOfChannels;
    const block=Math.max(1,Math.round(rate*.005)), size=Math.min(frames,Math.round(rate*.6));
    const energy=new Float64Array(Math.ceil(size/block));
    const lowAlpha=1-Math.exp(-2*Math.PI*75/rate), edgeAlpha=1-Math.exp(-2*Math.PI*2400/rate);
    let peak=0,active=0;
    for(let ch=0;ch<channels;ch++){
      const pcm=buffer.getChannelData(ch);
      let bass=0,body=0;
      for(let i=0;i<size;i++){
        const x=pcm[start+i],a=Math.abs(x);
        if(a>peak)peak=a;
        if(a>1e-5)active++;
        // De-emphasise sub-bass and give the attack a little more weight.
        bass+=lowAlpha*(x-bass);
        body+=edgeAlpha*(x-body);
        const weighted=x-.75*bass+.28*(x-body);
        energy[Math.floor(i/block)]+=weighted*weighted;
      }
    }
    // Keep impulses, noise-floor recordings and distant/long effects intact.
    if(active<16||peak<.00015){
      // Gain analysis stops at 600 ms. When the entire window is silent,
      // check the rest once at load time before deciding this slot is muted.
      let quiet=peak===0;
      for(let ch=0;quiet&&ch<channels&&size<frames;ch++){
        const pcm=buffer.getChannelData(ch);
        for(let i=start+size;i<start+frames;i++){
          if(pcm[i]!==0){quiet=false;break;}
        }
      }
      return {trim:1,quiet};
    }
    let fast=0,slow=0,attack=0,tail=0;
    for(let i=0;i<energy.length;i++){
      fast+=energy[i]-(energy[i-6]||0);
      slow+=energy[i]-(energy[i-24]||0);
      attack=Math.max(attack,fast);
      tail=Math.max(tail,slow);
    }
    // Anchor on the strongest 30 ms. Give sustained energy up to 120 ms a
    // smaller share. Leave headroom for the default 3x boost and chords.
    const level=Math.sqrt((.82*attack+.18*tail)/(6*block*channels));
    return {trim:Math.min(24,.405/peak,.085/Math.max(1e-8,level)),quiet:false};
  }

  const hitTones=['normal','soft','drum','hitwhistle','hitfinish','hitclap'];
  // Original, deterministic key impacts. Store the six sounds in one
  // prewarmed buffer. A short gap isolates adjacent slices when resampling.
  function makeHits(context){
    const rate=context.sampleRate||44100, stride=Math.ceil(rate*.14);
    const names=hitTones;
    const buffer=context.createBuffer(1,stride*names.length,rate),pcm=buffer.getChannelData(0);
    const sounds=new Map(),tau=2*Math.PI;
    let seed=92381;
    for(const [index,name] of names.entries()){
      const start=index*stride, frames=Math.floor(rate*[.074,.068,.098,.086,.124,.084][index]);
      let last=0,smooth=0;
      for(let i=0;i<frames;i++){
        const t=i/rate, decay=k=>Math.exp(-t*k), ring=(hz,k)=>Math.sin(tau*hz*t)*decay(k);
        seed=(Math.imul(seed,1664525)+1013904223)|0;
        const noise=seed/2147483648;
        smooth+=.31*(noise-smooth);
        const air=noise-last;last=noise;
        const snap=.31*air*decay(530)+.24*ring(3080,400);
        let v;
        switch(name){
          case 'normal': // short key travel, a firm body, then a dry release
            v=snap+.49*ring(938,136)+.32*ring(1427,201)+.47*ring(432,94)+.34*smooth*decay(185);
            break;
          case 'soft':
            v=.42*snap+.51*ring(675,122)+.38*ring(1013,197)+.42*smooth*decay(152);
            break;
          case 'drum':
            v=.48*snap+.64*Math.sin(tau*(160*t+1.55*(1-decay(142))))*decay(68)+.42*ring(539,177);
            break;
          case 'hitwhistle':
            v=.44*ring(2226,76)+.28*ring(3451,125)+.16*air*decay(236);
            break;
          case 'hitfinish':
            v=(.44*air+.32*ring(3393,38)+.22*ring(5131,39))*decay(49);
            break;
          case 'hitclap':
            v=(noise-smooth)*[1,.42,.81,.33,.64][Math.min(4,Math.floor(t/.003))]*decay(65);
            break;
        }
        pcm[start+i]=v*Math.min(1,t/.00032,(frames-i-1)/(.005*rate));
      }
      sounds.set(name,{source:'built-in',tone:name,key:name==='normal'?'built-in-click':'built-in-'+name,
        buffer,offset:start/rate,duration:frames/rate,...measureHit(buffer,start,frames)});
    }
    return sounds;
  }

  function createHitSoundPlayer({readEntry,getVolume=()=>1,getRate=()=>1,getBoost=()=>3,getBuiltinTone=()=>'auto',preferBuiltin=()=>false,getLowLatency=()=>false,isMuted=()=>false,onWarning=(message,error)=>console.warn(message,error||''),AudioContextClass=window.AudioContext||window.webkitAudioContext}={}){
    if(typeof readEntry!=='function')throw new TypeError('命中音效模块缺少 ZIP 读取函数');
    let context=null,outputGain=null,limiter=null,analyser=null,unavailableReported=false,defaultSounds=null,played=0,lastPlayed=null;
    const banks={map:new Map(),skin:new Map()},generations={map:0,skin:0};
    // A pathological chord can submit hundreds of thousands of samples before
    // the first onended callback runs. Bound nodes, not gameplay judgements.
    const maxVoices=128;
    const activeSources=new Map();
    // Reuse immutable gains for chords and repeated taps. Never automate a
    // shared parameter: changes must not alter the decay of an earlier note.
    const directLevels=new Map(),compressedLevels=new Map();
    function levelNode(c,input,level){
      const levels=input===limiter?directLevels:compressedLevels;
      let entry=levels.get(level);
      if(entry)return entry;
      const node=c.createGain();
      node.gain.value=level;
      node.connect(input);
      entry={node,shared:levels.size<24};
      if(entry.shared)levels.set(level,entry);
      return entry;
    }
    function stopSources(origin){
      for(const [source,bank] of activeSources){
        if(origin&&bank!==origin)continue;
        try{source.stop();}catch(error){onWarning('停止音效失败',error);}
        activeSources.delete(source);
      }
    }
    function stopAll(){stopSources();}
    function replaceBank(source,samples){
      // Invalidate previews only after a new skin has committed. Preserve
      // map voices, including any storyboard samples still playing.
      if(source==='skin')stopSources('skin');
      banks[source]=samples;
      recentLayers.fill(null);
    }
    let lastLoadSummary={requested:0,loaded:0,failed:0};
    function ensureContext(){
      if(!context&&AudioContextClass){
        try{
          try{context=new AudioContextClass({latencyHint:'interactive'});}
          catch(error){
            if(!(error instanceof TypeError))throw error;
            context=new AudioContextClass();
          }
          outputGain=context.createGain();
          let endpoint=outputGain;
          if(context.createDynamicsCompressor){
            const compressor=context.createDynamicsCompressor();
            compressor.threshold.value=-3;
            compressor.knee.value=0;
            compressor.ratio.value=20;
            compressor.attack.value=.001;
            compressor.release.value=.05;
            outputGain.connect(compressor);
            endpoint=compressor;
          }
          // 两条路径共用一个末级限幅器，切换时重叠的旧音和新音也一起保护。
          if(context.createWaveShaper){
            limiter=context.createWaveShaper();
            const curve=new Float32Array(4097);
            for(let i=0;i<curve.length;i++){
              const x=i/(curve.length-1)*2-1,a=Math.abs(x);
              curve[i]=Math.sign(x)*(a<=.75?a:.75+.23*Math.tanh((a-.75)/.23));
            }
            limiter.curve=curve;
            limiter.oversample='none';
            endpoint.connect(limiter);
            endpoint=limiter;
          }
          if(context.createAnalyser){
            analyser=context.createAnalyser();
            analyser.fftSize=256;
            endpoint.connect(analyser);
            endpoint=analyser;
          }
          endpoint.connect(context.destination);
        }catch(error){onWarning('无法初始化音频上下文',error);return null;}
      }
      if(!context&&!unavailableReported){unavailableReported=true;onWarning('当前浏览器不支持 AudioContext');}return context;
    }
    function lowLatencyEnabled(){return !!getLowLatency()&&(!context||!!limiter);}
    function resume(){
      const c=ensureContext();
      if(c?.state==='suspended'||c?.state==='interrupted')Promise.resolve(c.resume()).catch(error=>onWarning('恢复命中音效失败',error));
      // 开局时生成一次缓存，首个击键不再承担合成开销。
      if(c?.createBuffer&&!defaultSounds)defaultSounds=makeHits(c);
    }
    async function load(entries,view,{excludedNames=[],source='map',isCurrent=()=>true}={}){
      // A newer skin may still be unpacking. Its request precedes its audio load.
      if(!isCurrent())return {requested:0,loaded:0,failed:0};
      source=source==='skin'?'skin':'map';const generation=++generations[source],excluded=new Set(excludedNames.map(normaliseSampleName));
      const current=()=>generation===generations[source]&&isCurrent();
      // MP3 is allowed for OSK effects only. A map's music is never a sample.
      const list=(entries||[]).filter(e=>(isSupportedSample(e.name)||(source==='skin'&&/\.mp3$/i.test(e.name)))&&!excluded.has(normaliseSampleName(e.name))),next=new Map();let failed=0;
      const c=list.length?ensureContext():null;
      await Promise.all(list.map(async entry=>{
        try{
          if(!c)throw new Error('音频上下文不可用');
          const bytes=copyArrayBuffer(entry.file?await entry.file.arrayBuffer():await readEntry(view,entry));
          if(source==='skin'&&!current())return;
          const sample=isEmptyPcm(bytes)?silentSample:await c.decodeAudioData(bytes);
          if(source==='skin'&&!current())return;
          // Keep the original PCM for storyboard events and for silent slots.
          const info=sample===silentSample?{quiet:true,trim:1}:measureHit(sample);
          next.set(normaliseSampleName(entry.name),{buffer:sample,...info});
        }catch(error){failed++;if(source!=='skin'||current())onWarning('命中音效载入失败：'+entry.name,error);}
      }));
      const summary={requested:list.length,loaded:next.size,failed};
      if(current()){
        replaceBank(source,next);
        if(source==='map')lastLoadSummary=summary;
      }
      return summary;
    }
    // A chord often alternates plain taps and additions. Keep one resolution
    // for each whistle/finish/clap combination. Volume and rate stay live.
    const recentLayers=Array(8).fill(null);
    function selectSounds(note){
      if(!defaultSounds||note.storyboard||note.builtinOnly)
        return resolveSounds(note);
      const slot=(note.hitSound&14)>>1,previous=recentLayers[slot];
      const tone=getBuiltinTone(),override=preferBuiltin();
      if(previous&&previous.tone===tone&&previous.override===override&&previous.sample===note.sample&&
        previous.custom===note.customSample&&previous.bank===note.sampleBank&&
        previous.addition===note.additionBank&&previous.index===note.sampleIndex)return previous.layers;
      const layers=resolveSounds(note);
      recentLayers[slot]={tone,override,sample:note.sample,custom:note.customSample,
        bank:note.sampleBank,addition:note.additionBank,index:note.sampleIndex,layers};
      return layers;
    }
    function resolveSounds(note){
      const raw=normaliseSampleName(note.customSample||(/\.(?:wav|ogg)$/i.test(note.sample||'')?note.sample:''));
      const bank=String(note.sampleBank||'normal').toLowerCase(),addition=String(note.additionBank||bank).toLowerCase();
      const index=Math.max(1,Number(note.sampleIndex)||1),suffix=index>1?String(index):'';
      function resolve(keys){
        for(const source of ['map','skin']){
          for(const key of keys){
            const sample=banks[source].get(key);
            if(sample)return {source,key,...sample};
          }
        }
      }
      const requested=note.storyboard?null:getBuiltinTone();
      const tone=hitTones.includes(requested)?requested:null;
      const override=tone&&preferBuiltin();
      function builtin(name){
        return defaultSounds?.get(name)||{source:'built-in',key:name,tone:name,quiet:false};
      }
      function layer(set,kind){
        const base=set+'-'+kind, normal='normal-'+kind;
        const names=suffix?[base+suffix,base]:[base];
        if(set!=='normal')names.push(normal);
        const sample=resolve(names.flatMap(name=>[name+'.wav',name+'.ogg',name+'.mp3']));
        if(sample)return sample;
        return builtin(kind==='hitnormal'?(tone||(set==='soft'||set==='drum'?set:'normal')):kind);
      }
      if(note.builtinOnly)return [builtin(tone||'normal')];
      if(raw){
        const exact=resolve([raw]);
        if(exact)return [override&&!exact.quiet?builtin(tone):exact];
        if(note.storyboard)return [];
      }
      const result=[layer(bank,'hitnormal')];
      for(const [bit,kind] of [[2,'hitwhistle'],[4,'hitfinish'],[8,'hitclap']]){
        if(!(Number(note.hitSound)&bit))continue;
        const extra=layer(addition,kind);
        if(!extra.tone||extra.tone!==result[0].tone)result.push(extra);
      }
      // A deliberate silent slot stays silent. A forced tone replaces the
      // whole audible stack once, even on notes with several additions.
      if(override&&result.some(item=>!item.quiet))return [builtin(tone)];
      return result;
    }
    // Resolving a label must not start Web Audio, play anything or touch
    // gameplay state. Empty slots suppress fallback, including during preview.
    function describe(note={}){
      const layers=selectSounds(note),audible=layers.filter(item=>!item.quiet);
      const sources=[...new Set((audible.length?audible:layers).map(item=>item.source))];
      const volume=clampVolume(note.sampleVolume??1);
      return {sources,volume,tone:audible.find(item=>item.tone)?.tone,silent:!audible.length||volume===0,muted:clampVolume(getVolume())===0};
    }
    function play(note={}){
      if(isMuted()||activeSources.size>=maxVoices)return false;
      const gain=clampVolume(getVolume())*clampVolume(note.sampleVolume??1);
      if(gain===0)return false;
      const c=context||ensureContext();if(!c||!outputGain)return false;
      if(c.state!=='running'||!defaultSounds)resume();
      const layers=selectSounds(note);
      // Only compensate simultaneous layers belonging to this hit. Other
      // notes in a chord still receive the same gain, independent of order.
      const levels=layers.reduce((n,item)=>n+(item.quiet?0:1),0);
      const blend=1/Math.sqrt(Math.max(1,levels));
      const boost=Math.max(1,Math.min(6,Number(getBoost())||3));
      const lowLatency=lowLatencyEnabled(),input=lowLatency?limiter:outputGain;
      let count=0;
      for(const choice of layers){
        if(activeSources.size>=maxVoices)break;
        // A valid silent buffer still has duration and occupies its timeline
        // slot. Only a zero-frame file has no source to schedule.
        if(!choice.buffer||choice.buffer===silentSample)continue;
        try{
          const source=c.createBufferSource();
          source.buffer=choice.buffer;
          source.playbackRate.value=Math.max(.05,Math.min(4,Number(getRate())||1));
          const trim=note.storyboard?1:choice.trim*blend;
          const voice=levelNode(c,input,.8*gain*boost*trim);
          source.connect(voice.node);
          source.onended=()=>{
            activeSources.delete(source);
            try{source.disconnect();if(!voice.shared)voice.node.disconnect();}catch{}
          };
          if(choice.duration)source.start(0,choice.offset,choice.duration);
          else source.start();
          activeSources.set(source,choice.source);count++;
          lastPlayed={key:choice.key,source:choice.source,gain,boost,trim,rate:source.playbackRate.value,lowLatency};
        }catch(error){onWarning('播放命中音效失败',error);}
      }
      if(count)played++;return count>0;
    }
    function clear(source='map'){
      source=source==='skin'?'skin':'map';
      generations[source]++;
      replaceBank(source,new Map());
      if(source==='map')lastLoadSummary={requested:0,loaded:0,failed:0};
    }
    function getState(){let rms=0;if(analyser?.getFloatTimeDomainData){const values=new Float32Array(analyser.fftSize);analyser.getFloatTimeDomainData(values);rms=Math.sqrt(values.reduce((sum,v)=>sum+v*v,0)/values.length);}return {contextState:context?.state||'not-created',lowLatency:lowLatencyEnabled(),sampleCount:banks.map.size,samples:[...banks.map.keys()].sort(),skinSampleCount:banks.skin.size,lastLoad:{...lastLoadSummary},played,voices:activeSources.size,lastPlayed:lastPlayed?{...lastPlayed}:null,rms};}
    return {load,play,resume,stopAll,clear,getState,describe};
  }

  function selfTest() {
    const keys = ['custom-hit.ogg', 'normal-hitnormal.wav'];
    const view = new Uint8Array([1, 2, 3]).subarray(1);
    const copied = copyArrayBuffer(view);
    const checks = [
      clampVolume(-1) === 0,
      clampVolume(2) === 1,
      clampVolume('0.25') === 0.25,
      normaliseSampleName('Samples\\Custom-Hit.OGG') === 'custom-hit.ogg',
      isSupportedSample('hit.wav') && isSupportedSample('hit.ogg') && !isSupportedSample('song.mp3'),
      chooseSampleKey(keys, 'folder/custom-hit.ogg') === 'custom-hit.ogg',
      chooseSampleKey(keys, '') === 'normal-hitnormal.wav',
      copied.byteLength === 2 && new Uint8Array(copied)[0] === 2,
    ];
    return { passed: checks.every(Boolean), checks };
  }

  window.ManiaAudio = {
    createHitSoundPlayer,
    chooseSampleKey,
    normaliseSampleName,
    selfTest,
  };
})();
