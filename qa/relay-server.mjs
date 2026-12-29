import { WebSocketServer, WebSocket } from 'ws';
import { pathToFileURL } from 'node:url';
const PROTOCOL='mania-player-room-v1';
/** Opaque protocol forwarder. A connection joins exactly one room until closed. */
export function createRelay({host='127.0.0.1',port=8787,maxPayload=8*1024*1024}={}){
 const server=new WebSocketServer({host,port,maxPayload});
 const rooms=new Map();
 server.on('connection',socket=>{
  let room=null;let identity=null;socket.alive=true;
  socket.on('pong',()=>{socket.alive=true;});socket.on('error',()=>{});
  socket.on('message',(bytes,isBinary)=>{
   if(isBinary){socket.close(1003,'JSON text required');return;}
   let message;try{message=JSON.parse(bytes.toString());}catch{socket.close(1007,'Invalid JSON');return;}
   if(!message||message.protocol!==PROTOCOL||typeof message.roomId!=='string'||!message.roomId||message.roomId.length>32||typeof message.from!=='string'||!message.from||message.from.length>128||typeof message.type!=='string'||message.type.length>32)return;
   if(room===null){
    if(message.type!=='hello')return;
    room=message.roomId;identity=message.from;
    if(!rooms.has(room))rooms.set(room,new Set());rooms.get(room).add(socket);
   }
   if(message.roomId!==room||message.from!==identity)return;
   // Score/replay bodies stay encrypted. Never log payloads or decrypt them here.
   if(['result','replay'].includes(message.type)&&typeof message.payload?.encrypted!=='string')return;
   for(const peer of rooms.get(room)||[]){
    if(peer!==socket&&peer.readyState===WebSocket.OPEN){
     if(peer.bufferedAmount>maxPayload*2){peer.close(1013,'Slow receiver');continue;}
     peer.send(bytes.toString());
    }
   }
   if(message.type==='leave')socket.close(1000,'Left room');
  });
  socket.on('close',()=>{const members=rooms.get(room);members?.delete(socket);if(members?.size===0)rooms.delete(room);});
 });
 const heartbeat=setInterval(()=>{for(const socket of server.clients){if(!socket.alive){socket.terminate();continue;}socket.alive=false;socket.ping();}},30000);heartbeat.unref();
 server.on('close',()=>clearInterval(heartbeat));
 return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const port=Number(process.env.PORT||8787);const host=process.env.HOST||'127.0.0.1';
 const server=createRelay({host,port});
 server.on('listening',()=>console.log(`MANIA relay listening on ws://${host}:${server.address().port}`));
 server.on('error',error=>{console.error('Relay failed:',error.message);process.exitCode=1;});
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{for(const client of server.clients)client.close();server.close();});
}
