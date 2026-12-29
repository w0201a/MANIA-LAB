// 本地竞技成绩保险库。数据使用 AES-256-GCM 加密后保存；密钥只保存在
// 当前浏览器的本地存储中，绝不会进入多人房间消息。导出/导入时应使用
// ManiaReplay.encryptJson/decryptJson 另设分享密码。
(() => {
  'use strict';
  const STORAGE_KEY = 'mania-score-vault-v1';
  const SECRET_KEY = 'mania-score-vault-secret-v1';
  const text = typeof TextEncoder === 'function' ? new TextEncoder() : null;
  const decode = value => Uint8Array.from(atob(value), char => char.charCodeAt(0));
  const encode = bytes => { let out = ''; for (const byte of bytes) out += String.fromCharCode(byte); return btoa(out); };
  const getStorage = storage => storage || (() => { try { return window.localStorage; } catch { return null; } })();
  async function createVault(storage) {
    const target = getStorage(storage);
    const webCrypto = globalThis.crypto;
    if (!webCrypto?.subtle || !target || !text || typeof TextDecoder !== 'function') throw new Error('当前浏览器不支持成绩加密存储');
    let secret = null;
    try { secret = target.getItem(SECRET_KEY); } catch { /* continue with a new key */ }
    if (!secret) {
      secret = encode(webCrypto.getRandomValues(new Uint8Array(32)));
      try { target.setItem(SECRET_KEY, secret); } catch { throw new Error('无法保存成绩加密密钥'); }
    }
    const key = await webCrypto.subtle.importKey('raw', decode(secret), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    let pendingSave=Promise.resolve();
    return Object.freeze({
      async load() {
        let envelope = null;
        try { envelope = JSON.parse(target.getItem(STORAGE_KEY) || 'null'); } catch { return []; }
        if (!envelope?.iv || !envelope?.data) return [];
        try {
          const plain = await webCrypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(envelope.iv) }, key, decode(envelope.data));
          const value = JSON.parse(new TextDecoder().decode(plain));
          return Array.isArray(value) ? value : [];
        } catch { return []; }
      },
      save(value) {
        // Snapshot immediately and serialize encryption/writes. Overlapping saves
        // must not let an older encryption finish last and overwrite new scores.
        const plain = text.encode(JSON.stringify(Array.isArray(value) ? value : []));
        const operation = pendingSave.catch(() => {}).then(async () => {
          const iv = webCrypto.getRandomValues(new Uint8Array(12));
          const data = await webCrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
          target.setItem(STORAGE_KEY, JSON.stringify({ version: 1, cipher: 'AES-256-GCM', iv: encode(iv), data: encode(new Uint8Array(data)) }));
        });
        pendingSave = operation;
        return operation;
      },
      keyName: STORAGE_KEY,
    });
  }
  window.ManiaScoreVault = Object.freeze({ STORAGE_KEY, SECRET_KEY, createVault });
})();
