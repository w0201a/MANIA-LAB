// Compiled storyboard renderer: lifetime sweep + indexed property tracks.
// No ZIP reads, command-tree expansion or full-scene command scans in the frame loop.
(() => {
 'use strict';
 const white=[255,255,255];
 function createRenderer({expand,easing,canvas=null,getTriggerVersion=()=>0}){
  let gpu=null;try{gpu=window.ManiaStoryboardGL?.createCompositor(canvas);}catch{}let gpuScene=null;const fallbackContext=!gpu&&canvas?canvas.getContext('2d'):null;
  const scenes=new WeakMap();let stats={total:0,active:0,drawn:0,drawMs:0,compiledCommands:0};
  const opaquePixels=new WeakMap();
  function isOpaquePixel(image){if(image.naturalWidth!==1||image.naturalHeight!==1)return false;if(opaquePixels.has(image))return opaquePixels.get(image);let opaque=false;try{const c=document.createElement('canvas');c.width=c.height=1;const x=c.getContext('2d');x.drawImage(image,0,0);opaque=x.getImageData(0,0,1,1).data[3]===255;}catch{}opaquePixels.set(image,opaque);return opaque;}
  const tintImages=new WeakMap(),tintLru=new Map();let tintBytes=0;
  function channel(tracks,key,c,from,to){(tracks[key]||(tracks[key]=[])).push({start:c.start,end:c.end,easing:c.easing,from,to});}
  function compile(sprite,order,commands=expand(sprite,0)){
   const tracks={};const parameters={A:[],H:[],V:[]};let start=Infinity,end=-Infinity;
   for(const c of commands){
    start=Math.min(start,c.start);end=Math.max(end,c.end);const v=c.vals||[],a=v[0]??1;
    switch(c.type){
     case 'F':channel(tracks,'alpha',c,a,v[1]??a);break;
     case 'M':channel(tracks,'x',c,v[0]??0,v[2]??v[0]??0);channel(tracks,'y',c,v[1]??0,v[3]??v[1]??0);break;
     case 'MX':channel(tracks,'x',c,v[0]??0,v[1]??v[0]??0);break;
     case 'MY':channel(tracks,'y',c,v[0]??0,v[1]??v[0]??0);break;
     case 'S':channel(tracks,'scale',c,a,v[1]??a);break;
     case 'V':channel(tracks,'sx',c,a,v[2]??a);channel(tracks,'sy',c,v[1]??a,v[3]??v[1]??a);break;
     case 'R':channel(tracks,'r',c,v[0]??0,v[1]??v[0]??0);break;
     case 'C':for(let i=0;i<3;i++)channel(tracks,'c'+i,c,v[i]??255,v[i+3]??v[i]??255);break;
     case 'P':{const name=String(c.args?.[0]??v[0]??'').toUpperCase();for(const key of ['A','H','V'])if(name===key||(name==='3'&&key!=='A')||(name==='1'&&key==='H')||(name==='2'&&key==='V'))parameters[key].push(c);break;}
    }
   }
   for(const values of Object.values(tracks))values.sort((a,b)=>a.start-b.start||a.end-b.end);
   const earliest=start;
   if(tracks.alpha?.length&&tracks.alpha[0].from===0){const visible=tracks.alpha.find(c=>c.from>0||c.to>0);if(visible)start=Math.max(start,visible.start);}
   const hasTrigger=(sprite.commands||[]).some(c=>c.type==='T');
   return{sprite,order,tracks,parameters,start,end,logicalEnd:commands.reduce((end,c)=>Math.max(end,c.logicalEnd??c.end),0),earliest,hasTrigger,commandCount:commands.length};
  }
  function prepare(sprites){
   if(scenes.has(sprites))return scenes.get(sprites);
   const compiled=sprites.map((sprite,index)=>compile(sprite,index));
   const staticSprites=compiled.filter(s=>!s.hasTrigger&&Number.isFinite(s.start));
   const scene={compiled,starts:[...staticSprites].sort((a,b)=>a.start-b.start),ends:[...staticSprites].sort((a,b)=>a.end-b.end),triggers:compiled.filter(s=>s.hasTrigger),active:new Set(),ordered:[],si:0,ei:0,time:-Infinity};
   scene.commandCount=compiled.reduce((sum,s)=>sum+s.commandCount,0);
   scene.end=compiled.reduce((end,s)=>Math.max(end,Number.isFinite(s.logicalEnd)?s.logicalEnd:0),0);
   scenes.set(sprites,scene);return scene;
  }
  function evaluate(values,time,fallback){
   if(!values?.length)return fallback;
   let low=0,high=values.length;
   while(low<high){const mid=(low+high)>>1;if(values[mid].start<=time)low=mid+1;else high=mid;}
   const c=values[Math.max(0,low-1)];
   if(time<=c.start)return c.from;if(time>=c.end)return c.to;
   const progress=easing((time-c.start)/(c.end-c.start),c.easing);return c.from+(c.to-c.from)*progress;
  }
  function parameter(commands,time){
   // Parameter windows are independent. An additive window cannot reset flip-X.
   for(let i=commands.length-1;i>=0;i--){const c=commands[i];if(time>=c.start)return c.end<=c.start||time<c.end;}
   return false;
  }
  function tinted(image,color){
   const key=color.map(v=>Math.round(Math.max(0,Math.min(255,v)))).join(',');if(key==='255,255,255')return image;
   let cache=tintImages.get(image);if(!cache){cache=new Map();tintImages.set(image,cache);}
   let item=cache.get(key);if(item){tintLru.delete(item);tintLru.set(item,true);return item.canvas;}
   const w=image.naturalWidth||image.width,h=image.naturalHeight||image.height;
   const canvas=typeof OffscreenCanvas==='function'?new OffscreenCanvas(w,h):Object.assign(document.createElement('canvas'),{width:w,height:h});
   const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);ctx.globalCompositeOperation='multiply';ctx.fillStyle=`rgb(${key})`;ctx.fillRect(0,0,w,h);ctx.globalCompositeOperation='destination-in';ctx.drawImage(image,0,0);
   item={canvas,bytes:w*h*4,cache,key};cache.set(key,item);tintLru.set(item,true);tintBytes+=item.bytes;
   while(tintLru.size>64||tintBytes>64*1024*1024){const first=tintLru.keys().next().value;if(first===item&&tintLru.size===1)break;tintLru.delete(first);first.cache.delete(first.key);tintBytes-=first.bytes;}
   return canvas;
  }
  function draw(ctx,sprites,time,width,height,{passing=true,widescreen=true,dim=0,coverRect=null,fit='native'}={}){
   if(gpu?.lost){if(gpu.recoverable){try{gpu=window.ManiaStoryboardGL.createCompositor(canvas);gpuScene=null;}catch{}}else{stats={...stats,backend:'WebGL-restoring',drawn:0,drawMs:0};return stats;}}
   const begin=performance.now(),scene=prepare(sprites);ctx=fallbackContext||ctx;const direct=!!gpu?.direct;const ratio=direct?Math.min(2,globalThis.devicePixelRatio||1):1;let changed=false;
   if(time<scene.time){scene.active.clear();scene.si=0;scene.ei=0;changed=true;}
   while(scene.si<scene.starts.length&&scene.starts[scene.si].start<=time){scene.active.add(scene.starts[scene.si++]);changed=true;}
   while(scene.ei<scene.ends.length&&scene.ends[scene.ei].end<time){scene.active.delete(scene.ends[scene.ei++]);changed=true;}
   scene.time=time;if(changed)scene.ordered=[...scene.active].sort((a,b)=>a.order-b.order);
   const revision=getTriggerVersion();
   if(scene.triggerVersion!==revision){scene.triggerCompiled=scene.triggers.map(s=>compile(s.sprite,s.order,expand(s.sprite,time)));scene.triggerVersion=revision;}
   const active=scene.triggers.length?[...scene.ordered,...scene.triggerCompiled].sort((a,b)=>a.order-b.order):scene.ordered;
   const nativeWidth=widescreen?480*16/9:640;
   const scale=fit==='cover'?Math.max(width/nativeWidth,height/480):height/480,scaleX=fit==='stretch'?width/nativeWidth:scale,scaleY=fit==='stretch'?height/480:scale,ox=width/2-320*scaleX,oy=height/2-240*scaleY;let drawn=0,coversGameplay=false;
   if(!sprites.length){if(gpuScene!==sprites){gpu?.begin(width,height,null,ratio);gpuScene=sprites;}stats={backend:gpu?'WebGL':'Canvas2D',total:0,active:0,drawn:0,drawMs:performance.now()-begin,coversGameplay:false};return stats;}
   if(gpuScene!==sprites){gpu?.reset();gpuScene=sprites;}
   const useGpu=gpu?.begin(width,height,widescreen||fit!=='native'?null:{x:ox,width:640*scaleX},ratio);
   if(!useGpu&&ctx){if(canvas){ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,width,height);}}
   if(!useGpu){ctx.save();if(!widescreen&&fit==='native'){ctx.beginPath();ctx.rect(ox,oy,640*scaleX,480*scaleY);ctx.clip();}}
   for(const item of active){
    const{sprite,tracks:t}=item;if(time<item.start||time>item.end)continue;
    const layer=String(sprite.layer||'').toLowerCase();if(layer==='fail'&&passing||layer==='pass'&&!passing)continue;
    let alpha=evaluate(t.alpha,time,1);if(alpha>1)alpha%=1;if(alpha<=.0001)continue;
    const uniform=evaluate(t.scale,time,1),sx=uniform*evaluate(t.sx,time,1),sy=uniform*evaluate(t.sy,time,1);if(!Number.isFinite(sx*sy)||Math.abs(sx*sy)<1e-9)continue;
    let image=sprite.img;
    if(sprite.animationFrames?.length>1){const frame=Math.max(0,Math.floor((time-item.earliest)/Math.max(1,sprite.animationFrameDelay||100)));const count=sprite.animationFrames.length;image=sprite.animationFrames[String(sprite.animationLoopType).toLowerCase()==='looponce'?Math.min(count-1,frame):frame%count];}
    if(!image?.complete||!image.naturalWidth)continue;
    const x=ox+evaluate(t.x,time,sprite.x??320)*scaleX,y=oy+evaluate(t.y,time,sprite.y??240)*scaleY;
    const dw=image.naturalWidth*scaleX*sx,dh=image.naturalHeight*scaleY*sy;
    const radius=Math.abs(dw)+Math.abs(dh);if(x+radius<0||x-radius>width||y+radius<0||y-radius>height)continue;
    const rotation=evaluate(t.r,time,0)*Math.PI/180;
    const origin=String(sprite.origin||'Centre').toLowerCase();let ax=origin.includes('left')?0:origin.includes('right')?1:.5,ay=origin.includes('top')?0:origin.includes('bottom')?1:.5;
    const color=t.c0||t.c1||t.c2?[evaluate(t.c0,time,255),evaluate(t.c1,time,255),evaluate(t.c2,time,255)]:white;
    const flipX=parameter(item.parameters.H,time),flipY=parameter(item.parameters.V,time),additive=parameter(item.parameters.A,time);
    if(flipX!==(sx<0))ax=1-ax;if(flipY!==(sy<0))ay=1-ay;
    if(!additive&&alpha>=1&&Math.abs(rotation)<1e-9&&dw>0&&dh>0&&coverRect&&isOpaquePixel(image)&&x-dw*ax<=coverRect.left&&x+dw*(1-ax)>=coverRect.right&&y-dh*ay<=coverRect.top&&y+dh*(1-ay)>=coverRect.bottom)coversGameplay=true;
    const shaded=dim>0?color.map(v=>v*(1-dim)):color;
    if(useGpu){gpu.draw(image,x,y,dw,dh,ax,ay,rotation,flipX,flipY,additive,shaded,alpha);drawn++;continue;}
    const source=shaded===white?image:tinted(image,shaded);
    ctx.save();ctx.globalAlpha=Math.min(1,alpha);if(parameter(item.parameters.A,time))ctx.globalCompositeOperation='lighter';
    ctx.translate(x,y);if(rotation)ctx.rotate(rotation);ctx.scale(parameter(item.parameters.H,time)?-1:1,parameter(item.parameters.V,time)?-1:1);
    ctx.drawImage(source,-dw*ax,-dh*ay,dw,dh);ctx.restore();drawn++;
   }
   if(useGpu&&!direct)ctx.drawImage(gpu.canvas,0,0,width,height);
   if(!useGpu)ctx.restore();stats={coversGameplay,backend:useGpu?'WebGL':'Canvas2D',gpuTextures:gpu?.textureCount||0,total:sprites.length,active:active.length,drawn,drawMs:performance.now()-begin,compiledCommands:scene.commandCount,tintCacheMiB:tintBytes/1048576};
   return stats;
  }
  function getState(){return{...stats};}
  function clear(){if(gpu)gpu.begin(canvas?.clientWidth||1,canvas?.clientHeight||1,null,Math.min(2,globalThis.devicePixelRatio||1));else if(fallbackContext)fallbackContext.clearRect(0,0,canvas.width,canvas.height);}
  return Object.freeze({prepare,draw,getState,evaluate,clear});
 }
 window.ManiaStoryboard=Object.freeze({createRenderer});
})();
