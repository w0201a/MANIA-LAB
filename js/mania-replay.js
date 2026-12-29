// MANIA PLAYER 的本地回放数据模块。
//
// 回放使用谱面毫秒时间轴保存“当前按住的轨道集合”。按键边沿会立即记录，
// 只保存有序状态边沿；低帧率也不能跳过中间按下/松开。附带规则配置和结果。
// 本模块不读取 DOM、不访问音频，也不参与判定，主运行时只负责提供时间和按键状态。
(() => {
  'use strict';

  const FORMAT = 'mania-player-replay';
  const VERSION = 2;
  const ENCRYPTED_FORMAT = 'mania-player-replay-encrypted';
  const KDF_ITERATIONS = 250000;
  const DEFAULT_FPS = 60;
  const MAX_FRAMES = 240000;

  // 每帧保存“仍按住的轨道集合”，因此可以同时表达和弦、Hold 与按键边沿。

  function finite(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function normalisePressed(value, keyCount = 18) {
    const seen = new Set();
    for (const raw of Array.isArray(value) || value instanceof Set ? value : []) {
      const lane = Number(raw);
      if (Number.isInteger(lane) && lane >= 0 && lane < keyCount) seen.add(lane);
    }
    return [...seen].sort((a, b) => a - b);
  }

  function stateKey(pressed) {
    return pressed.join(',');
  }

  function cloneFrame(frame) {
    return { time: finite(frame.time), pressed: normalisePressed(frame.pressed, 18) };
  }

  /** 清洗外部 JSON，限制资源规模并建立单调的谱面毫秒时间轴。 */
  function normaliseReplay(value) {
    if (!value || typeof value !== 'object') throw new Error('回放文件不是对象');
    const keyCount = Math.max(1, Math.min(18, Math.trunc(finite(value.keyCount, 4))));
    const sourceFrames = Array.isArray(value.frames) ? value.frames : [];
    const frames = [];
    let previousTime = -Infinity;
    let previousState = null;
    const sourceLimit = Math.min(sourceFrames.length, MAX_FRAMES * 2);
    for (let sourceIndex = 0; sourceIndex < sourceLimit; sourceIndex++) {
      if (frames.length >= MAX_FRAMES) break;
      const source = sourceFrames[sourceIndex];
      if (!source || typeof source !== 'object') continue;
      const time = Math.max(-600000, finite(source.time ?? source.t, 0));
      const pressed = normalisePressed(source.pressed ?? source.p, keyCount);
      if (time < previousTime) throw new Error('回放帧时间必须按顺序排列');
      const key = stateKey(pressed);
      if (frames.length && key === previousState) {
        // 重复采样直接忽略，保留第一次发生状态变化的准确时间。
      } else {
        frames.push({ time, pressed });
        previousState = key;
      }
      previousTime = time;
    }
    return {
      format: FORMAT,
      version: VERSION,
      fps: Math.max(1, Math.min(240, Math.trunc(finite(value.fps, DEFAULT_FPS)))),
      keyCount,
      map: value.map && typeof value.map === 'object' ? { ...value.map } : {},
      mods: typeof value.mods === 'string' ? value.mods : 'No Mod',
      config: value.config && typeof value.config==='object'?structuredClone(value.config):null,
      result: value.result && typeof value.result==='object'?structuredClone(value.result):null,
      truncated: !!value.truncated,
      createdAt: typeof value.createdAt === 'string' ? value.createdAt : new Date().toISOString(),
      // duration 不能短于最后一帧，否则导出/房间同步会报告一个已经
      // 截断的时长，而播放器实际仍会消费到更晚的按键状态。
      duration: Math.max(0, finite(value.duration, 0), frames.at(-1)?.time ?? 0),
      frames,
    };
  }

  /** 创建与游戏时钟解耦的录制器，由主运行时转发边沿和采样时刻。 */
  function createRecorder({ fps = DEFAULT_FPS, maxFrames = MAX_FRAMES } = {}) {
    const interval = 1000 / Math.max(1, Math.min(240, Number(fps) || DEFAULT_FPS));
    const limit = Math.max(2, Math.trunc(Number(maxFrames) || MAX_FRAMES));
    let replay = null;
    let pressed = new Set();
    let lastMask = -1;
    function append(time, lanes) {
      if (!replay) return;
      // 1–18 lanes fit in one word. Unchanged render samples allocate nothing.
      let mask = 0;
      if (lanes instanceof Set || Array.isArray(lanes)) {
        for (const raw of lanes) {
          const lane = Number(raw);
          if (Number.isInteger(lane) && lane >= 0 && lane < replay.keyCount) mask |= 1 << lane;
        }
      }
      if (mask === lastMask) return;
      if (replay.frames.length >= limit) { replay.truncated = true; return; }
      const safeTime = finite(time, 0);
      if (safeTime < replay.frames.at(-1)?.time) return;
      const state = [];
      for (let bits = mask; bits; bits &= bits - 1) state.push(31 - Math.clz32(bits & -bits));
      replay.frames.push({ time: safeTime, pressed: state });
      lastMask = mask;
    }

    function start(meta = {}) {
      const keyCount = Math.max(1, Math.min(18, Math.trunc(finite(meta.keyCount, 4))));
      replay = {
        format: FORMAT,
        version: VERSION,
        fps: Math.round(1000 / interval),
        keyCount,
        map: meta.map && typeof meta.map === 'object' ? { ...meta.map } : {},
        mods: typeof meta.mods === 'string' ? meta.mods : 'No Mod',
        config:meta.config?structuredClone(meta.config):null,
        result:null,truncated:false,
        createdAt: new Date().toISOString(),
        duration: 0,
        frames: [],
      };
      pressed = new Set();
      lastMask = -1;
      append(finite(meta.startTime, 0), pressed);
      return snapshot();
    }

    function edge(time, lane, isPressed) {
      if (!replay) return;
      const safeLane = Math.trunc(Number(lane));
      if (!Number.isInteger(safeLane) || safeLane < 0 || safeLane >= replay.keyCount) return;
      if (isPressed) pressed.add(safeLane);
      else pressed.delete(safeLane);
      append(time, pressed);
      replay.duration = Math.max(replay.duration, finite(time));
    }

    function sample(time, lanes = pressed) {
      if (!replay) return;
      const safeTime = finite(time);
      append(safeTime, lanes);
      replay.duration = Math.max(replay.duration, safeTime);
    }

    function stop(time, lanes = pressed, result = null) {
      if (!replay) return null;
      const safeTime = Math.max(finite(time), replay.frames.at(-1)?.time ?? 0);
      sample(safeTime, lanes);
      replay.result=result?structuredClone(result):null;
      const completed = normaliseReplay(replay);
      replay = null;
      pressed = new Set();
      lastMask = -1;
      return completed;
    }

    function cancel() {
      replay = null;
      pressed = new Set();
      lastMask = -1;
    }

    function snapshot() {
      return replay ? normaliseReplay(replay) : null;
    }

    return Object.freeze({ start, edge, sample, stop, cancel, snapshot, isRecording: () => !!replay });
  }

  function serialize(value) {
    return JSON.stringify(normaliseReplay(value), null, 2);
  }

  function deserialize(text) {
    let parsed;
    try {
      parsed = typeof text === 'string' ? JSON.parse(text) : text;
    } catch (error) {
      throw new Error('回放 JSON 无法解析');
    }
    if(parsed?.version>VERSION)throw new Error('回放版本高于当前播放器');
    if(Array.isArray(parsed?.frames)&&parsed.frames.length>MAX_FRAMES)throw new Error('回放帧数超出安全上限');
    const replay = normaliseReplay(parsed);
    if (parsed?.format && parsed.format !== FORMAT) throw new Error('不是 MANIA PLAYER 回放文件');
    if (!replay.frames.length) throw new Error('回放文件没有按键帧');
    return replay;
  }

  function bytesToBase64(bytes) {
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  }

  function base64ToBytes(value) {
    const binary = atob(String(value || ''));
    return Uint8Array.from(binary, character => character.charCodeAt(0));
  }

  async function deriveKey(passphrase, salt) {
    if (!globalThis.crypto?.subtle) throw new Error('当前浏览器不支持回放加密');
    const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(passphrase)), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: KDF_ITERATIONS, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  /** 使用 PBKDF2 派生 AES-256-GCM 密钥；密码永不写入回放文件。 */
  async function serializeEncrypted(value, passphrase) {
    if (String(passphrase || '').length < 8) throw new Error('回放密码至少需要 8 个字符');
    const replay = normaliseReplay(value);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(passphrase, salt);
    const plaintext = new TextEncoder().encode(JSON.stringify(replay));
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
    return JSON.stringify({ format: ENCRYPTED_FORMAT, version: VERSION, kdf: 'PBKDF2-SHA256', iterations: KDF_ITERATIONS, cipher: 'AES-256-GCM', salt: bytesToBase64(salt), iv: bytesToBase64(iv), data: bytesToBase64(new Uint8Array(ciphertext)) }, null, 2);
  }

  /** 验证加密参数并执行带完整性校验的解密。 */
  async function deserializeEncrypted(text, passphrase) {
    let envelope;
    try { envelope = typeof text === 'string' ? JSON.parse(text) : text; } catch { throw new Error('加密回放 JSON 无法解析'); }
    if (!envelope || envelope.format !== ENCRYPTED_FORMAT) throw new Error('不是加密的 MANIA PLAYER 回放文件');
    if (envelope.cipher !== 'AES-256-GCM' || envelope.kdf !== 'PBKDF2-SHA256' || envelope.iterations !== KDF_ITERATIONS) throw new Error('不支持的回放加密参数');
    if (String(passphrase || '').length < 8) throw new Error('回放密码至少需要 8 个字符');
    try {
      const key = await deriveKey(passphrase, base64ToBytes(envelope.salt));
      const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: base64ToBytes(envelope.iv) }, key, base64ToBytes(envelope.data));
      return deserialize(new TextDecoder().decode(plaintext));
    } catch { throw new Error('回放密码错误或文件已损坏'); }
  }

  // 竞技数据使用同一套本地 AES-GCM 封装；调用方可把排行榜等 JSON
  // 作为 value 加密后保存，密钥只由调用方提供，不会写入回放或网络消息。
  async function encryptJson(value, passphrase) {
    return serializeEncrypted({ keyCount: 1, map: { kind: 'competitive-data', data: value }, mods: 'No Mod', frames: [{ time: 0, pressed: [] }], duration: 0 }, passphrase);
  }

  async function decryptJson(text, passphrase) {
    const replay = await deserializeEncrypted(text, passphrase);
    if (replay.map?.kind !== 'competitive-data') throw new Error('不是竞技数据加密文件');
    return replay.map.data;
  }

  function createPlayer(value,{onPress=()=>{},onRelease=()=>{},onAdvance=()=>{}}={}){
    const replay=deserialize(value);
    let cursor=0,pressed=new Set(),time=-Infinity;
    function advance(target){
      if(!Number.isFinite(target)||target<time)throw new Error('回放时钟不可倒退；请重播以重置');
      while(cursor<replay.frames.length&&replay.frames[cursor].time<=target){
        const frame=replay.frames[cursor++],next=new Set(frame.pressed);
        onAdvance(frame.time);
        for(const lane of pressed)if(!next.has(lane))onRelease(lane,frame.time);
        for(const lane of next)if(!pressed.has(lane))onPress(lane,frame.time);
        pressed=next;
      }
      onAdvance(target);time=target;
      return {cursor,time,done:cursor===replay.frames.length,pressed:[...pressed]};
    }
    return Object.freeze({advance,state:()=>({cursor,time,done:cursor===replay.frames.length,pressed:[...pressed]}),duration:replay.duration});
  }

  function selfTest() {
    const recorder = createRecorder({ fps: 60 });
    recorder.start({ keyCount: 4, map: { id: 'test' }, startTime: 0 });
    recorder.sample(100, new Set());
    recorder.edge(110, 1, true);
    recorder.sample(200, new Set([1]));
    recorder.edge(210, 1, false);
    const replay = recorder.stop(250, new Set());
    const roundTrip = deserialize(serialize(replay));
    const repaired = normaliseReplay({ keyCount: 4, duration: 1, frames: [{ time: 120, pressed: [] }] });
    const capped = normaliseReplay({ keyCount: 4, frames: Array.from({ length: MAX_FRAMES + 10 }, (_, index) => ({ time: index, pressed: index % 2 ? [0] : [] })) });
    const chord = normaliseReplay({ keyCount: 4, frames: [
      { time: 10, pressed: [2, 1, 1] },
      { time: 10, pressed: [1, 2] },
      { time: 20, pressed: [] },
    ] });
    const checks = [
      replay.frames.length >= 3,
      replay.frames.some(frame => frame.pressed.includes(1)),
      replay.frames.some((frame, index) => index > 0 && !frame.pressed.includes(1)),
      roundTrip.keyCount === 4,
      roundTrip.frames.length === replay.frames.length,
      repaired.duration === 120,
      capped.frames.length === MAX_FRAMES,
      chord.frames.length === 2 && chord.frames[0].pressed.join(',') === '1,2',
    ];
    return { passed: checks.every(Boolean), checks };
  }

  window.ManiaReplay = Object.freeze({
    FORMAT,
    VERSION,
    ENCRYPTED_FORMAT,
    KDF_ITERATIONS,
    DEFAULT_FPS,
    createRecorder,
    createPlayer,
    normaliseReplay,
    serialize,
    deserialize,
    serializeEncrypted,
    deserializeEncrypted,
    encryptJson,
    decryptJson,
    selfTest,
  });
})();

