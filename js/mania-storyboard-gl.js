// Lightweight GPU sprite compositor. Per-sprite tint and transforms run in a
// shader; image textures are uploaded once. The 2D gameplay canvas stays separate.
(() => {
 'use strict';
 function createCompositor(targetCanvas=null){
  const canvas=targetCanvas||(typeof OffscreenCanvas==='function'?new OffscreenCanvas(1,1):document.createElement('canvas'));
  const gl=canvas.getContext('webgl',{alpha:true,premultipliedAlpha:true,antialias:false,depth:false,stencil:false,preserveDrawingBuffer:false});
  if(!gl)return null;
  const shader=(kind,source)=>{const s=gl.createShader(kind);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s));return s;};
  const vertex=shader(gl.VERTEX_SHADER,`attribute vec2 corner;uniform vec2 viewport;uniform vec2 centre;uniform vec2 size;uniform vec2 anchor;uniform vec2 flip;uniform vec2 rotation;varying vec2 uv;void main(){vec2 p=(corner-anchor)*size*flip;vec2 q=vec2(p.x*rotation.x-p.y*rotation.y,p.x*rotation.y+p.y*rotation.x)+centre;gl_Position=vec4(q.x/viewport.x*2.0-1.0,1.0-q.y/viewport.y*2.0,0.0,1.0);uv=corner;}`);
  const fragment=shader(gl.FRAGMENT_SHADER,`precision mediump float;uniform sampler2D image;uniform vec4 tint;varying vec2 uv;void main(){vec4 pixel=texture2D(image,uv);gl_FragColor=vec4(pixel.rgb*tint.rgb,pixel.a*tint.a);}`);
  const program=gl.createProgram();gl.attachShader(program,vertex);gl.attachShader(program,fragment);gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error('Storyboard shader link failed');gl.useProgram(program);
  const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([0,0,1,0,0,1,1,1]),gl.STATIC_DRAW);const attr=gl.getAttribLocation(program,'corner');gl.enableVertexAttribArray(attr);gl.vertexAttribPointer(attr,2,gl.FLOAT,false,0,0);
  const uniforms=Object.fromEntries(['viewport','centre','size','anchor','flip','rotation','tint','image'].map(k=>[k,gl.getUniformLocation(program,k)]));gl.uniform1i(uniforms.image,0);gl.enable(gl.BLEND);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
  let textures=new WeakMap(),textureList=[],bound=null,blend=null,lost=false;
  canvas.addEventListener?.('webglcontextlost',event=>{event.preventDefault();lost=true;});
  function reset(){for(const texture of textureList)gl.deleteTexture(texture);textureList=[];textures=new WeakMap();bound=null;}
  function texture(image){let t=textures.get(image);if(t)return t;t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);textures.set(image,t);textureList.push(t);bound=t;return t;}
  function begin(width,height,clip,pixelRatio=1){if(lost)return false;const w=Math.max(1,Math.round(width*pixelRatio)),h=Math.max(1,Math.round(height*pixelRatio));if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}gl.viewport(0,0,w,h);gl.disable(gl.SCISSOR_TEST);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);if(clip){gl.enable(gl.SCISSOR_TEST);gl.scissor(Math.max(0,Math.round(clip.x*pixelRatio)),0,Math.min(w,Math.round(clip.width*pixelRatio)),h);}gl.useProgram(program);gl.uniform2f(uniforms.viewport,width,height);return true;}
  function draw(image,x,y,width,height,ax,ay,rotation,flipX,flipY,additive,color,alpha){
   const t=texture(image);if(bound!==t){gl.bindTexture(gl.TEXTURE_2D,t);bound=t;}if(blend!==additive){gl.blendFuncSeparate(gl.SRC_ALPHA,additive?gl.ONE:gl.ONE_MINUS_SRC_ALPHA,gl.ONE,additive?gl.ONE:gl.ONE_MINUS_SRC_ALPHA);blend=additive;}
   gl.uniform2f(uniforms.centre,x,y);gl.uniform2f(uniforms.size,width,height);gl.uniform2f(uniforms.anchor,ax,ay);gl.uniform2f(uniforms.flip,flipX?-1:1,flipY?-1:1);gl.uniform2f(uniforms.rotation,Math.cos(rotation),Math.sin(rotation));gl.uniform4f(uniforms.tint,Math.min(255,Math.max(0,color[0]))/255,Math.min(255,Math.max(0,color[1]))/255,Math.min(255,Math.max(0,color[2]))/255,Math.min(1,alpha));gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
  }
  return Object.freeze({begin,draw,reset,canvas,direct:!!targetCanvas,get lost(){return lost||gl.isContextLost();},get recoverable(){return !gl.isContextLost();},get textureCount(){return textureList.length;}});
 }
 window.ManiaStoryboardGL=Object.freeze({createCompositor});
})();
