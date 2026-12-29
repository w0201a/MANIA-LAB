import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createRelay } from './relay-server.mjs';
const server=createRelay({port:0});await once(server,'listening');const url=`ws://127.0.0.1:${server.address().port}`;
const clients=[];const connect=async()=>{const c=new WebSocket(url);clients.push(c);await once(c,'open');return c;};
try{
 const a=await connect(),b=await connect(),c=await connect();const inboxB=[],inboxC=[];b.on('message',m=>inboxB.push(JSON.parse(m)));c.on('message',m=>inboxC.push(JSON.parse(m)));
 const send=(s,from,roomId,type,payload={})=>s.send(JSON.stringify({protocol:'mania-player-room-v1',id:from+':'+Date.now()+Math.random(),from,roomId,type,payload}));
 send(a,'a','audit','hello');send(b,'b','audit','hello');send(c,'c','other','hello');await new Promise(r=>setTimeout(r,50));
 send(a,'a','audit','presence',{name:'A'});await new Promise(r=>setTimeout(r,50));assert(inboxB.some(m=>m.type==='presence'));assert.equal(inboxC.length,0);
 send(a,'a','audit','result',{score:123});await new Promise(r=>setTimeout(r,50));assert(!inboxB.some(m=>m.type==='result'));
 send(a,'a','audit','result',{encrypted:'opaque-cipher'});await new Promise(r=>setTimeout(r,50));assert(inboxB.some(m=>m.payload.encrypted==='opaque-cipher'));
 send(a,'a','other','presence');await new Promise(r=>setTimeout(r,50));assert.equal(inboxC.length,0);
 console.log('PASS relay room isolation, encrypted forwarding, plaintext rejection, room switch rejection');
}finally{for(const c of clients)c.terminate();await new Promise(r=>server.close(r));}
