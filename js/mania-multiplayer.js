// MANIA PLAYER 的本地多人房间协议。
//
// 先用同源 BroadcastChannel 提供可验证的房间行为：发现玩家、同步谱面
// 身份、开始时间、回放帧和结算结果。判定仍在每个客户端本地执行，消息只
// 作为状态记录和观战输入；未来接 WebSocket 时只需替换 transport。
(() => {
  'use strict';

  const PROTOCOL = 'mania-player-room-v1';
  const ID_KEY = 'mania-player-id';
  // 网络层只转发协议包，不读取或解密回放、成绩正文；本地判定始终独立执行。
  let volatileId = null;
  const makeId = () => {
    // 玩家身份必须按标签页隔离；使用 localStorage 会让同一浏览器的
    // 多个标签共享 ID，BroadcastChannel 随后会把彼此消息误判为自身消息。
    const storage = (() => {
      try { return window.sessionStorage; } catch { return null; }
    })();
    let stored = null;
    try { stored = storage?.getItem(ID_KEY) || null; } catch { /* 使用内存身份 */ }
    if (stored) return stored;
    if (volatileId) return volatileId;
    volatileId = `p-${Math.random().toString(36).slice(2, 8)}-${Date.now().toString(36).slice(-4)}`;
    try { storage?.setItem(ID_KEY, volatileId); } catch { /* 不影响临时房间身份生成 */ }
    return volatileId;
  };

  /** 创建 BroadcastChannel/WebSocket 共用的房间传输会话。 */
  function createRoom({ roomId, playerName = '', relayUrl = '', onEvent = () => {} } = {}) {
    const safeRoom = String(roomId || '').trim().toLowerCase()
      .replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 32);
    if (!safeRoom) throw new Error('房间号不能为空');
    if (typeof BroadcastChannel !== 'function' && typeof WebSocket !== 'function') throw new Error('当前浏览器不支持多人传输');
    const playerId = makeId();
    const safeName = String(playerName || '').trim().slice(0, 24) || playerId;
    const joinedAt = Date.now();
    let channel = null;
    if (typeof BroadcastChannel === 'function') {
      try { channel = new BroadcastChannel(`${PROTOCOL}:${safeRoom}`); }
      catch { channel = null; }
    }
    if(!channel && !String(relayUrl||'').trim()) throw new Error('缺少多人中继地址');
    let relay = null;
    const peers = new Map();
    const participants = new Map([[playerId, { id: playerId, name: safeName, joinedAt, ready: false }]]);
    let matchId = 0;
    let activeMatch = null;
    let relayReconnectTimer = null;
    let relayAttempts = 0;
    let sequence = 0;
    const seenMessages = new Set();
    let closed = false;
    const HEARTBEAT_MS = 5000;
    // 后台标签页的定时器可能被浏览器节流；留出约 6 个心跳周期，
    // 避免仍在线的玩家被误判离线，同时仍能在半分钟内收敛掉线状态。
    const PEER_TIMEOUT_MS = 30000;
    const prunePeers = () => {
      if (closed) return;
      const cutoff = Date.now() - PEER_TIMEOUT_MS;
      let changed = false;
      for (const [id, peer] of peers) {
        if (peer.at < cutoff) { peers.delete(id); participants.delete(id); changed = true; }
      }
      if (changed) onEvent({ type: 'presence-timeout', peers: [...peers.values()] });
    };
    const hostId = () => {
      let host = playerId;
      let earliest = joinedAt;
      for (const participant of participants.values()) {
        if (participant.joinedAt < earliest || (participant.joinedAt === earliest && participant.id < host)) {
          host = participant.id;
          earliest = participant.joinedAt;
        }
      }
      return host;
    };
    const send = (type, payload = {}) => {
      if (closed) return;
      const message={ protocol: PROTOCOL, id:`${playerId}:${++sequence}`, type, roomId: safeRoom, from: playerId, at: Date.now(), payload };
      channel?.postMessage(message);
      if(typeof WebSocket==='function'&&relay?.readyState===WebSocket.OPEN)relay.send(JSON.stringify(message));
    };
    const announce = () => send('hello', { name: safeName, joinedAt });
    const heartbeat = setInterval(() => {
      if (closed) return;
      send('presence', { name: safeName, joinedAt });
      prunePeers();
    }, HEARTBEAT_MS);
    const receive = event => {
      if(closed)return;
      const message = event.data;
      if (!message || typeof message.from!=='string' || !message.from || message.from.length>128 || message.protocol !== PROTOCOL || message.roomId !== safeRoom || message.from === playerId) return;
      if (typeof message.id === 'string') {
        if (seenMessages.has(message.id)) return;
        seenMessages.add(message.id);
        if (seenMessages.size > 512) seenMessages.delete(seenMessages.values().next().value);
      }
      if (typeof message.type !== 'string' || message.type.length > 32) return;
      if (message.payload !== undefined && (message.payload === null || typeof message.payload !== 'object')) return;
      if (message.type === 'leave') {
        peers.delete(message.from);
        participants.delete(message.from);
        onEvent({ ...message, peers: [...peers.values()] });
        return;
      }
      if (message.type === 'hello' || message.type === 'presence') {
        const peerName = typeof message.payload?.name === 'string'
          ? message.payload.name.trim().slice(0, 24)
          : '';
        peers.set(message.from, { id: message.from, name: peerName || message.from, at: Date.now() });
        participants.set(message.from, { id: message.from, name: peerName || message.from, joinedAt: Number(message.payload?.joinedAt)||Date.now(), ready: !!participants.get(message.from)?.ready });
        // 只对首次 hello 回一次 presence；心跳本身不能再触发回包，
        // 否则两个客户端会互相回应形成无限消息风暴。
        if (message.type === 'hello') {
          send('presence', { name: safeName, joinedAt });
          if (activeMatch && activeMatch.hostId === playerId) send('match-start', { ...activeMatch });
        }
      }
      if (message.type === 'ready') {
        const participant = participants.get(message.from);
        if (participant) participant.ready = !!message.payload?.ready;
      }
      if (message.type === 'match-start' && Number.isInteger(message.payload?.matchId)) {
        const announcedHost = String(message.payload.hostId || '').trim();
        if (!announcedHost || announcedHost !== message.from || message.from !== hostId() || message.payload.matchId<=matchId) return;
        matchId = message.payload.matchId;
        activeMatch = { ...message.payload };
      }
      onEvent({ ...message, peers: [...peers.values()] });
    };
    if(channel)channel.onmessage=receive;
    const connectRelay=()=>{
      if(closed||!relayUrl||typeof WebSocket!=='function')return;
      try{
        relay=new WebSocket(String(relayUrl));
        relay.onopen=()=>{
          relayAttempts=0;
          if(!channel)announce();
          else relay.send(JSON.stringify({protocol:PROTOCOL,id:`${playerId}:${++sequence}`,type:'hello',roomId:safeRoom,from:playerId,at:Date.now(),payload:{name:safeName,joinedAt}}));
          onEvent({type:'relay-connected'});
        };
        relay.onmessage=event=>{try{receive({data:JSON.parse(event.data)})}catch{}};
        relay.onerror=()=>onEvent({type:'relay-error',fatal:false});
        relay.onclose=()=>{
          relay=null;
          if(closed)return;
          relayAttempts+=1;
          const delay=Math.min(10000,500*Math.pow(2,Math.min(relayAttempts,5)));
          onEvent({type:'relay-reconnecting',delay});
          relayReconnectTimer=setTimeout(connectRelay,delay);
        };
      }catch{
        relay=null;
        relayAttempts+=1;
        const delay=Math.min(10000,500*Math.pow(2,Math.min(relayAttempts,5)));
        onEvent({type:'relay-error',fatal:false});
        relayReconnectTimer=setTimeout(connectRelay,delay);
      }
    };
    if(relayUrl&&typeof WebSocket==='function')connectRelay();
    announce();
    return Object.freeze({
      roomId: safeRoom,
      playerId,
      peers: () => { prunePeers(); return [...peers.values()]; },
      send,
      announce,
      close: () => {
        if (closed) return;
        send('leave');
        closed = true;
        clearInterval(heartbeat);
        clearTimeout(relayReconnectTimer);
        peers.clear();
        channel?.close();
        try{relay?.close();}catch{}
      },
      isHost: () => {prunePeers();return hostId() === playerId;},
      hostId: () => {prunePeers();return hostId();},
      matchId: () => matchId,
      setReady: ready => {participants.get(playerId).ready=!!ready;send('ready', { ready: !!ready });},
      startMatch: payload => {
        prunePeers();
        if (!closed && participants.size && (() => {
          return hostId() === playerId;
        })()) {
          matchId += 1;
          activeMatch = { ...(payload && typeof payload === 'object' ? payload : {}), hostId: playerId, matchId };
          send('match-start', { ...activeMatch });
          return matchId;
        }
        return null;
      },
    });
  }

  window.ManiaMultiplayer = Object.freeze({ PROTOCOL, createRoom, playerId: makeId() });
})();
