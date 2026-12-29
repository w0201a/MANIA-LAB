// Signed replay documents. A signature proves bytes were not changed under a
// particular key; it does NOT prove human play or a cheat-free browser runtime.
(() => {
  'use strict';
  const FORMAT='mania-player-signed-replay';
  const encode=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes)));
  const decode=text=>Uint8Array.from(atob(text),c=>c.charCodeAt(0));
  const bytes=value=>new TextEncoder().encode(canonical(value));
  function canonical(value){
    if(value===null||typeof value==='boolean'||typeof value==='string')return JSON.stringify(value);
    if(typeof value==='number'){if(!Number.isFinite(value))throw new Error('回放包含非有限数值');return JSON.stringify(value);}
    if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
    if(value&&typeof value==='object'&&Object.getPrototypeOf(value)!==null)return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
    throw new Error('回放包含不支持的数据');
  }
  async function digest(value){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes(value)))].map(x=>x.toString(16).padStart(2,'0')).join('');}
  let identityPromise;
  function request(req){return new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
  function identity(){
    if(!identityPromise)identityPromise=(async()=>{
      if(!globalThis.indexedDB||!crypto?.subtle)throw new Error('此环境不支持持久签名密钥；请通过 localhost 打开');
      const open=indexedDB.open('mania-replay-signing-v1',1);open.onupgradeneeded=()=>open.result.createObjectStore('identity');
      const db=await request(open);
      try{
        let pair=await request(db.transaction('identity').objectStore('identity').get('key'));
        if(!pair){
          const candidate=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
          try{await request(db.transaction('identity','readwrite').objectStore('identity').add(candidate,'key'));pair=candidate;}
          catch{pair=await request(db.transaction('identity').objectStore('identity').get('key'));}
        }
        const publicKey=encode(await crypto.subtle.exportKey('spki',pair.publicKey));
        return {...pair,publicKeyText:publicKey,fingerprint:await digest(publicKey)};
      }finally{db.close();}
    })().catch(error=>{identityPromise=null;throw error;});
    return identityPromise;
  }
  async function sign(payload){
    const signer=await identity();
    // Bind the format, algorithm, identity and every payload field, not just frames.
    const body={format:FORMAT,version:1,algorithm:'ECDSA-P256-SHA256',publicKey:signer.publicKeyText,payload:JSON.parse(canonical(payload))};
    const signature=encode(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},signer.privateKey,bytes(body)));
    return {...body,signature};
  }
  async function verify(document){
    if(!document||document.format!==FORMAT||document.version!==1||document.algorithm!=='ECDSA-P256-SHA256')throw new Error('不支持的签名回放格式');
    if(Object.keys(document).sort().join(',')!=='algorithm,format,payload,publicKey,signature,version')throw new Error('签名封装字段异常');
    let valid=false;
    try{
      const publicKey=await crypto.subtle.importKey('spki',decode(document.publicKey),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
      const {signature,...body}=document;
      valid=await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},publicKey,decode(signature),bytes(body));
    }catch{}
    if(!valid)throw new Error('回放验签失败：内容已被修改、损坏或签名无效');
    const fingerprint=await digest(document.publicKey);
    let own=false;try{own=(await identity()).fingerprint===fingerprint;}catch{}
    return {valid:true,source:own?'this-device':'unknown',fingerprint,payload:document.payload};
  }
  window.ManiaReplayIntegrity=Object.freeze({FORMAT,canonical,digest,sign,verify});
})();
