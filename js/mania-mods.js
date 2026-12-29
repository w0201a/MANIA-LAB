// Shared, testable Mania Mod rules. Source pointers are in docs/mod-source-audit.md.
(() => {
 'use strict';
 const definitions={
  modEZ:['EZ','难度','宽判定、HP 减半；默认两次额外生命'],modHR:['HR','难度','严判定、HP×1.4；不翻转 Mania 列'],odAdjustEnabled:['DA','转换','覆盖 OD，不与 EZ/HR 共存'],
  modHT:['HT','速度','0.75×，保持音高'],modDaycore:['DC','速度','0.75×，降低音高'],modDT:['DT','速度','1.50×，保持音高'],modNC:['NC','速度','1.50×，升高音高；节拍伴奏尚未实现'],
  modHidden:['HD','视觉','从判定端向来音方向遮挡；随 Combo 增加'],modFadeIn:['FI','视觉','从来音端遮挡，使音符接近判定区时出现'],modFlashlight:['FL','视觉','屏幕中央全宽矩形光区，不跟随按键'],modCover:['CO','视觉','按滚动方向选择遮挡侧与覆盖比例'],
  modMirror:['MR','转换','整谱列映射水平反转'],modRandom:['RD','转换','整谱固定列置换，回放保留排列'],modInvert:['IN','转换','同轨相邻物件间生成 Hold；清空休息段'],modHoldOff:['HO','转换','将长条转换成头部 Tap'],modNoRelease:['NR','难度','仍需保持长条，尾端自动判定；中断仍受上限约束'],modConstantSpeed:['CS','转换','固定视觉速度，忽略 SV；音符时间不变'],
  modClassic:['CL','计分','Classic 命中窗；不等同复刻 stable 全计分'],modScoreV2:['V2','计分','Classic 下使用新版命中窗；不切换标准化计分公式'],
  noFail:['NF','生存','血量不触发失败；不抵消单独失败条件'],modSuddenDeath:['SD','生存','Miss 或连击中断触发失败'],modPerfect:['PF','生存','低于 GREAT 失败；可要求仅 PERFECT'],
  autoPlay:['AT','自动','自动输入，不保存玩家回放或成绩'],modCinema:['CN','自动','只观赏背景/故事板；隐藏整个规则集与 HUD，保留音效'],modMuted:['MU','音频','连击渐进降低音乐/音效音量；可反向并启用节拍器'],
 };
 const groups=[['modEZ','modHR','odAdjustEnabled'],['modHT','modDaycore','modDT','modNC'],['modHidden','modFadeIn','modCover'],['modHidden','modFlashlight'],['modFadeIn','modFlashlight'],['modCover','modFlashlight'],['modInvert','modHoldOff','modNoRelease'],['modSuddenDeath','modPerfect','noFail'],['modCinema','autoPlay','noFail','modSuddenDeath','modPerfect']];
 // The last group only makes Cinema incompatible with every other entry;
 // AutoPlay remains compatible with NF/SD/PF in the upstream base classes.
 function conflict(a,b){if(a===b)return false;if(a==='modCinema'||b==='modCinema')return ['autoPlay','noFail','modSuddenDeath','modPerfect'].includes(a==='modCinema'?b:a);return groups.slice(0,-1).some(g=>g.includes(a)&&g.includes(b));}
 function rate(m){if(Number.isFinite(m.rate))return m.rate;return (m.modDT||m.modNC)?1.5:((m.modHT||m.modDaycore)?0.75:1);}
 function pitchPreserved(m){return !m.modNC&&!m.modDaycore;}
 function rateMultiplier(r){const v=Math.floor(r*10)/10-1;return r>=1?1+v/5:.6+v;}
 function multiplierFor(id,m){if(id==='modEZ'||id==='noFail'||id==='odAdjustEnabled')return .5;if(id==='modHT'||id==='modDaycore')return rateMultiplier(rate(m));if(['modNoRelease','modConstantSpeed','modHoldOff','keyConversion'].includes(id))return .9;return 1;}
 function factors(m){return Object.keys(definitions).filter(id=>m[id]).map(id=>({id,name:definitions[id][0],value:multiplierFor(id,m)}));}
 function scoreMultiplier(m){return factors(m).reduce((value,item)=>value*item.value,1);}

 function drainRate(raw,m){const hp=Number(raw);return Math.max(0,Math.min(10,(Number.isFinite(hp)?hp:5)*(m.modEZ?.5:m.modHR?1.4:1)));}
 function mutedVolume(combo,threshold=100,inverse=false){let f=threshold===0?1:Math.max(0,Math.min(1,combo/threshold));if(inverse)f=1-f;return 1-f;}
 function coverGeometry({top,bottom,hitY,up,combo,mode,coverage=.5,direction='along',breakTime=false}){
  const height=bottom-top,fromTop=mode==='fadein'||(mode==='cover'?direction==='along':false);
  const startAtTop=up?!fromTop:fromTop;
  const filled=mode==='cover'?height*coverage:breakTime?0:Math.min(400,160+combo*.5)/768*height;
  return {edge:startAtTop?'top':'bottom',filled,fade:height*.25,top,bottom};
 }
 // Compatibility System.Random(seed): stable sort by successive RNG keys, like
 // Enumerable.Range(...).OrderBy(_ => rng.Next()) in ManiaModRandom.
 function permutation(columns,seed){
  let subtraction=seed===-2147483648?2147483647:Math.abs(seed|0),mj=161803398-subtraction;const array=Array(56).fill(0);array[55]=mj;let mk=1;
  for(let i=1;i<55;i++){const ii=21*i%55;array[ii]=mk;mk=mj-mk;if(mk<0)mk+=2147483647;mj=array[ii];}
  for(let k=1;k<5;k++)for(let i=1;i<56;i++){array[i]-=array[1+(i+30)%55];if(array[i]<0)array[i]+=2147483647;}
  let next=0,nextp=21;const random=()=>{if(++next>=56)next=1;if(++nextp>=56)nextp=1;let ret=array[next]-array[nextp];if(ret===2147483647)ret--;if(ret<0)ret+=2147483647;array[next]=ret;return ret;};
  return Array.from({length:columns},(_,i)=>({i,key:random()})).sort((a,b)=>a.key-b.key||a.i-b.i).map(v=>v.i);
 }
 window.ManiaModRules=Object.freeze({definitions,conflict,rate,pitchPreserved,scoreMultiplier,multiplierFor,factors,drainRate,mutedVolume,coverGeometry,permutation});
})();
