'use strict';
// node qa/skin-compat-audit.cjs [--single]
// Everything, including the ZIP directory, PNGs and PCM, is generated in an
// isolated page. No user files, real profile, input devices or playback needed.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { root, serve, launch, singlePath } = require('./browser-support.cjs');

async function audit() {
  const checks = [];
  const d = window.__maniaDebug;
  const check = (name, passed, detail) => checks.push({ name, passed: !!passed, detail });
  const near = (a, b) => Math.abs(a - b) < 0.001;
  const fraction = s => (s.hitY - s.fieldTop) / (s.fieldBottom - s.fieldTop);
  const encoder = new TextEncoder();
  const png = async (color, width, height) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, width, height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve));
    return new Uint8Array(await blob.arrayBuffer());
  };
  function sample() {
    const data = new DataView(new ArrayBuffer(44 + 800));
    const put = (offset, value) => data.setUint32(offset, value, true);
    data.setUint32(0, 0x52494646); put(4, 836);
    data.setUint32(8, 0x57415645); data.setUint32(12, 0x666d7420);
    put(16, 16); put(20, 0x00010001); put(24, 16000); put(28, 16000);
    put(32, 0x00080001); data.setUint32(36, 0x64617461); put(40, 800);
    for (let i = 0; i < 800; i++) data.setUint8(44 + i, 128 + 48 * Math.sin(i / 4));
    return new Uint8Array(data.buffer);
  }
  // Small uncompressed ZIP so both public loadArchive and the real import
  // pipeline exercise ManiaBeatmapIO, including its bounds and CRC checks.
  function zip(name, entries) {
    const local = [], central = [];
    let offset = 0, length = 0;
    for (const [file, value] of entries) {
      const key = encoder.encode(file);
      const data = typeof value === 'string' ? encoder.encode(value) : value;
      let crc = 0xffffffff;
      for (const byte of data) {
        crc ^= byte;
        for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
      const header = new DataView(new ArrayBuffer(30));
      header.setUint32(0, 0x04034b50, true);
      header.setUint16(4, 20, true);
      header.setUint16(6, 0x800, true);
      header.setUint32(14, ~crc, true);
      header.setUint32(18, data.length, true);
      header.setUint32(22, data.length, true);
      header.setUint16(26, key.length, true);
      local.push(header, key, data);
      const record = new DataView(new ArrayBuffer(46));
      record.setUint32(0, 0x02014b50, true);
      record.setUint16(4, 20, true);
      new Uint8Array(record.buffer, 6, 26).set(new Uint8Array(header.buffer, 4));
      record.setUint32(42, offset, true);
      central.push(record, key);
      offset += 30 + key.length + data.length;
      length += 46 + key.length;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, entries.length, true);
    end.setUint16(10, entries.length, true);
    end.setUint32(12, length, true);
    end.setUint32(16, offset, true);
    return new File([...local, ...central, end], name, {type: 'application/zip'});
  }
  const ini = [
    '[General]', 'Version: 2.5', 'AnimationFramerate: 30',
    '[Fonts]', 'ComboPrefix: A\\Digits',
    '[Mania]', 'Keys: 4', 'ColumnWidth: 32,64,64,32', 'ColumnSpacing: 4,0,4',
    'HitPosition: 460', 'JudgementLine: 0', 'ComboPosition: 140', 'KeysUnderNotes: 1',
    'NoteImage0: A\\Tap.png', 'NoteImage1: B/TAP', 'NoteImage1H: B/tap',
    'NoteImage1L: B/body', 'NoteImage1T: B/tail', 'Hit300g: A/Hit',
    'StageLight: A/Flash', 'LightingN: A/Normal', 'LightingL: A/Long',
    '[Mania]', 'Keys: 7', 'HitPosition: 405', 'UpsideDown: 1', 'ComboPosition: 100',
  ].join('\r\n');
  const red = await png('#ff0000', 16, 4);
  const green = await png('#00ff00', 10, 2);
  const blue = await png('#0000ff', 16, 4);
  const cyan = await png('#00ffff', 16, 4);
  const wav = sample();
  const first = zip('First.osk', [
    ['Wrapper/skin.ini', ini],
    ['Wrapper/mania-note1.png', blue],
    ['Wrapper/A/Tap.png', green], ['Wrapper/A/Tap@2x.png', red],
    ['Wrapper/B/Tap.png', green], ['Wrapper/B/Tap@2x.png', 'bad PNG'],
    ['Wrapper/B/body.png', blue], ['Wrapper/B/tail.png', cyan],
    ['Wrapper/A/Hit-2.png', green], ['Wrapper/A/Hit-0.png', red],
    ['Wrapper/A/Flash.png', red], ['Wrapper/A/Normal.png', blue], ['Wrapper/A/Long.png', cyan],
    ['Wrapper/A/Digits-2.png', blue],
    ['Wrapper/A/Digits-0.png', green], ['Wrapper/Decor/Scene.png', cyan],
    ['Wrapper/spare/mania-note1@2x.png', green],
    ['Wrapper/normal-hitnormal.wav', wav], ['__MACOSX/Wrapper/._normal-hitnormal.wav', 'metadata'],
  ]);
  const second = zip('Second.osk', [
    ['skin.ini', '[Mania]\nKeys: 4\nHitPosition: 360\n'],
    ['mania-note1.png', green],
  ]);
  const invalid = zip('Broken.osk', [['skin.ini', ini], ['A/Tap.png', 'bad PNG']]);
  // A directory wrapper must not depend on whichever image happens to come first.
  const noIni = zip('NoIni.osk', [
    ['Wrapper/Decor/Scene.png', cyan], ['Wrapper/mania-note1.png', green],
  ]);
  const initial = document.getElementById('initialImportStatus');
  const info = document.getElementById('fileInfo');
  const loadBeforeMap = d.loadSkin(noIni);
  const started = !initial.hidden && initial.textContent.includes('读取皮肤文件');
  await loadBeforeMap;
  const installed = info.textContent.includes('NoIni.osk') && initial.hidden;
  d.resetSkin();
  check('Menu / immediate read status and no stale skin name after reset',
    started && installed && initial.hidden && !info.textContent.includes('NoIni.osk') &&
    info.textContent.includes('极简白条'));
  let wrapped;
  try {
    wrapped = await ManiaSkin.loadArchive(noIni, ManiaBeatmapIO);
    const scene = await wrapped.getStoryboardImage('Decor/Scene.png');
    check('No INI / find the common wrapper when a nested image comes first',
      wrapped.noteImage?.maniaPath === 'mania-note1' && scene?.maniaPath === 'decor/scene');
  } catch (error) {
    check('No INI / find the common wrapper when a nested image comes first', false, error.message);
  } finally {
    wrapped?.dispose();
  }
  const pack = await ManiaSkin.loadArchive(first, ManiaBeatmapIO);
  try {
    const cfg = pack.configs[4];
    check('INI / nested paths and per-key sections',
      cfg.imageLookups.NoteImage0 === 'a/tap' && cfg.imageLookups.NoteImage1 === 'b/tap' &&
      pack.fontConfig.comboPrefix === 'a/digits' && pack.images['a/digits-0']?.naturalWidth === 10 &&
      pack.configs[7]?.upsideDown && pack.animationFps === 30);
    check('PNG / HD preference, damaged HD fallback and root priority',
      pack.images['a/tap']?.maniaScale === 2 && pack.images['a/tap']?.naturalWidth === 16 &&
      pack.images['b/tap']?.maniaScale === 1 && pack.images['b/tap']?.naturalWidth === 10 &&
      pack.images['mania-note1']?.naturalWidth === 16 && pack.decodeErrors === 1,
      { decodeErrors: pack.decodeErrors });
    const widths = pack.animations['a/hit']?.map(image => image.naturalWidth);
    check('Animation / sparse frames are compact and sorted', widths?.join() === '16,10', widths);
    const before = pack.urls.length;
    const scene = await pack.getStoryboardImage('Decor/Scene.png');
    const repeat = await pack.getStoryboardImage('decor\\scene.png');
    check('Storyboard / on-demand lookup and reuse', scene?.naturalWidth === 16 &&
      scene === repeat && pack.urls.length === before + 1, { before, after: pack.urls.length });
    const player = ManiaAudio.createHitSoundPlayer({
      readEntry: ManiaBeatmapIO.readEntry,
      AudioContextClass: function () { return new OfflineAudioContext(1, 4800, 48000); },
    });
    const source = () => player.describe({ sampleBank: 'normal' }).sources.join();
    const skin = { source: 'skin' };
    await player.load(pack.audioSamples, null, skin);
    const sequence = [source()];
    await player.load([{ name: 'normal-hitnormal.wav', file: new Blob([wav]) }], null);
    sequence.push(source());
    player.clear('map');
    sequence.push(source());
    await player.load([], null, { ...skin, isCurrent: () => false });
    sequence.push(source());
    player.clear('skin');
    sequence.push(source());
    check('Audio / ignore metadata, map priority, stale load and reset',
      pack.audioSamples.length === 1 && sequence.join() === 'skin,map,skin,skin,built-in', sequence);
    // Schedule a map and a skin voice. Only a committed change should stop the latter.
    const audio = new OfflineAudioContext(1, 4800, 48000);
    const create = audio.createBufferSource.bind(audio), stopped = [];
    audio.createBufferSource = () => {
      const node = create(), stop = node.stop.bind(node), index = stopped.length;
      stopped.push(0);
      node.stop = (...args) => { stopped[index]++; return stop(...args); };
      return node;
    };
    const preview = ManiaAudio.createHitSoundPlayer({
      readEntry: ManiaBeatmapIO.readEntry, AudioContextClass: function () { return audio; },
    });
    await preview.load([{ name: 'local.wav', file: new Blob([wav]) }], null);
    await preview.load(pack.audioSamples, null, skin);
    preview.play({customSample: 'local.wav'});
    preview.play();
    await preview.load([], null, { ...skin, isCurrent: () => false });
    const cancelled = stopped.join();
    await preview.load(pack.audioSamples, null, skin);
    const replaced = stopped.join();
    preview.play();
    preview.clear('skin');
    const cleared = stopped.join(), remaining = preview.getState().voices;
    const rendered = await audio.startRendering();
    check('Audio / replace and reset stop only obsolete skin voices',
      cancelled === '0,0' && replaced === '0,1' && cleared === '0,1,1' && remaining === 1 &&
      rendered.getChannelData(0).some(x => Math.abs(x) > 0.01), {cancelled, replaced, cleared, remaining});
  } finally {
    pack.dispose?.();
    ManiaSkin.disposeUrls(pack.urls);
  }

  // Preserve a non-default saved component while combo inherits the skin.
  const hudX = document.getElementById('hudX');
  hudX.value = '22';
  hudX.oninput();
  const saved = localStorage.getItem(ManiaHUD.key);
  const kept = s => saved && localStorage.getItem(ManiaHUD.key) === saved &&
    s.hud.components.score.x === 22 && s.hud.components.judgement.visible === false;
  const chart = keyCount => d.loadDebugMap([
    { lane: 0, time: 1200 }, { lane: 1, time: 1400, endTime: 1780 }, { lane: keyCount - 1, time: 9000 },
  ], { keyCount });
  chart(4);
  await d.loadSkin(first);
  const four = d.getState();
  const [a, b, c, e] = four.laneRects;
  check('4K / exact hit fraction, column ratios and spacing',
    four.skinMode === 'imported' && near(fraction(four), 460 / 480) &&
    near(b.w, 2 * a.w) && near(c.w, b.w) && near(a.w, e.w) &&
    near(b.x - a.x - a.w, a.w * 4 / 32) && near(e.x + e.w, four.fieldRight),
    { fraction: fraction(four), lanes: four.laneRects });
  const gap = (left, right) => {
    const middle = (left.x + left.w + right.x) / 2;
    return [d.laneAtX(middle - 0.01), d.laneAtX(middle + 0.01)];
  };
  const lanes = [d.laneAtX(four.fieldLeft - 0.01), d.laneAtX(four.fieldLeft),
    ...gap(a, b), ...gap(b, c), ...gap(c, e),
    d.laneAtX(four.fieldRight - 0.01), d.laneAtX(four.fieldRight)];
  check('4K / split visual gaps at their midpoint and reject out-of-field coordinates',
    lanes.join() === '-1,0,0,1,1,2,2,3,3,-1', lanes);
  check('HUD / custom score, hidden judgement, inherited combo', kept(four) &&
    four.hud.components.combo.source === 'skin.ini' && near(four.hud.components.combo.y, 140 / 480 * 100));
  const rejected = await d.loadSkin(invalid).then(() => false, () => true);
  const retained = d.getState();
  check('Invalid archive / keep previous images, audio and geometry', rejected &&
    retained.skin === four.skin && retained.resourceUrls.skin === four.resourceUrls.skin &&
    retained.hitsounds.skinSampleCount === 1 && near(retained.hitY, four.hitY));
  await d.startGame();
  d.pauseGame();
  d.draw(1000);
  const canvas = document.getElementById('game');
  const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  const counts = [0, 0, 0, 0];
  for (const [lane, rect] of d.getState().laneRects.slice(0, 2).entries()) {
    const x = Math.floor(rect.x + rect.w / 2);
    for (let i = x * 4; i < pixels.length; i += 4 * canvas.width) {
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
      if (!lane && r > 240 && g < 15 && b < 15) counts[0]++;
      if (lane && r < 15 && g > 240 && b < 15) counts[1]++;
      if (lane && r < 15 && g < 15 && b > 240) counts[2]++;
      if (lane && r < 15 && g > 240 && b > 240) counts[3]++;
    }
  }
  check('Canvas / custom tap, hold head, body and tail pixels', counts.every(n => n > 2), counts);

  // Exercise both the game canvas and the independent HUD. Freeze only the
  // isolated page's wall clock to sample known ages of a sparse 30 fps animation.
  const change = (id, value) => {
    const input = document.getElementById(id);
    input[input.type === 'checkbox' ? 'checked' : 'value'] = value;
    input.onchange();
  };
  function capture(ms) {
    const paths = [];
    const proto = CanvasRenderingContext2D.prototype, original = proto.drawImage;
    proto.drawImage = function (img, ...args) {
      if (img?.maniaPath && this.globalAlpha > 0 && args.at(-1) > 0 && args.at(-2) > 0) {
        paths.push(this.canvas.id + '/' + img.maniaPath);
      }
      return original.call(this, img, ...args);
    };
    try { d.draw(ms); } finally { proto.drawImage = original; }
    return paths.filter(path => path.includes('/a/') && !path.endsWith('/tap'));
  }
  const previous = Object.getOwnPropertyDescriptor(performance, 'now');
  let now = performance.now();
  try {
    Object.defineProperty(performance, 'now', { configurable: true, value: () => now });
    change('hudComponent', 'judgement');
    change('hudVisible', true);
    change('showLaneGlow', true);
    change('hitFlashColorMode', 'skin');
    d.pressLane(0, 1200);
    const tap = capture(1200);
    now += 42;
    const next = capture(1242);
    check('Feedback / custom Hit300g starts on frame 0 and advances to sparse frame 2',
      tap.includes('game/a/hit-0') && next.includes('game/a/hit-2'), { tap, next });
    d.releaseLane(0, 1242);
    now += 158;
    d.pressLane(1, 1400);
    const hold = capture(1400);
    check('Lighting / custom StageLight and separate tap and hold textures',
      tap.includes('game/a/flash') && tap.includes('game/a/normal') && !tap.includes('game/a/long') &&
      hold.includes('game/a/flash') && hold.includes('game/a/long'), { tap, hold });
    check('Fonts / custom combo digit rendered by the HUD', hold.includes('gameHudLayer/a/digits-2'), hold);
    change('hudVisible', false);
    change('showLaneGlow', false);
    const hidden = capture(1400);
    check('Feedback / hide judgement and lights without hiding the combo',
      !hidden.some(path => /^game\/a\/(?:hit-|flash|long|normal)/.test(path)) &&
      hidden.includes('gameHudLayer/a/digits-2'), hidden);
    now += 380;
    d.releaseLane(1, 1780);
  } finally {
    if (previous) Object.defineProperty(performance, 'now', previous);
    else delete performance.now;
    change('hudVisible', false);
    change('hudComponent', 'score');
    change('showLaneGlow', four.hitFlash.enabled);
    change('hitFlashColorMode', four.hitFlash.color);
  }
  check('HUD / unchanged saved profile after restoring feedback options', kept(d.getState()));
  d.quitToMenu();
  chart(7);
  const seven = d.getState();
  check('7K / reversed direction, fresh combo and hit position', seven.laneRects.length === 7 &&
    near(fraction(seven), 1 - 405 / 480) && near(seven.hud.components.combo.y, 100 / 480 * 100) && kept(seven),
    { fraction: fraction(seven) });
  chart(4);
  check('4K / switch back to original profile', near(fraction(d.getState()), 460 / 480));

  // A deterministic interleaving. The first read can finish only after the
  // competing operation has returned. No timing assumptions or timeout races.
  async function interleave(action) {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const delayed = new File([first], 'Stale.osk');
    delayed.arrayBuffer = async () => { await gate; return first.arrayBuffer(); };
    const older = d.loadSkin(delayed).catch(error => {
      if (error.name !== 'AbortError') throw error;
    });
    const status = document.getElementById('importStatus');
    const reading = !status.hidden && status.textContent.includes('读取皮肤文件');
    try { await action(); } finally { release(); }
    await older;
    check('Menu / progress clears after ' + (d.getState().skinMode === 'minimal' ? 'cancellation' : 'replacement'),
      reading && status.hidden && !document.getElementById('workspaceStatus').textContent.includes('读取皮肤'));
    return d.getState();
  }
  const newer = await interleave(() => d.loadSkin(second));
  check('Concurrent import / latest request wins without stale audio',
    newer.skin.includes('Second.osk') && newer.hitsounds.skinSampleCount === 0 &&
    near(fraction(newer), 0.75) && kept(newer));
  const reset = await interleave(() => d.resetSkin());
  check('Concurrent reset / release assets and restore 87 percent',
    reset.skinMode === 'minimal' && reset.resourceUrls.skin === 0 && reset.hitsounds.skinSampleCount === 0 &&
    near(fraction(reset), 0.87) && kept(reset) && localStorage.getItem('mania-line-position') === null);
  // Other key counts must not borrow the 4K profile's unequal column widths.
  const defaults = zip('Fallback.osk', [
    ['skin.ini', '[Mania]\nKeys: 4\nColumnWidth:32,64,64,32\nWidthForNoteHeightScale:32\nKeyImage0:custom'],
    ['mania-note1.png', red], ['mania-note2.png', blue], ['mania-notes.png', cyan],
    ['custom.png', green], ['mania-key1d.png', red],
  ]);
  await d.loadSkin(defaults);
  const sampleArt = time => {
    const proto = CanvasRenderingContext2D.prototype, original = proto.drawImage, parts = [];
    proto.drawImage = function (image, ...args) {
      if (this.canvas.id === 'game' && image?.maniaPath) {
        const [x, y, w, h] = args.slice(-4);
        parts.push({name: image.maniaPath, x, y, w, h, ratio: h / w});
      }
      return original.call(this, image, ...args);
    };
    try { d.draw(time); } finally { proto.drawImage = original; }
    return parts.sort((a, b) => a.x - b.x);
  };
  for (const [keys, expected] of [[4, '1221'], [5, '12s21'], [7, '121s121'], [8, '12122121'], [9, '1212s2121']]) {
    const notes = Array.from({length: keys}, (_, lane) => ({lane, time: 1200}));
    d.loadDebugMap([...notes, {lane: 0, time: 9000}], {keyCount: keys});
    await d.startGame();
    d.pauseGame();
    const idle = sampleArt(1100);
    const taps = idle.filter(p => p.name.startsWith('mania-note'));
    const order = taps.map(p => p.name.at(-1)).join('');
    const heights = taps.map(p => p.ratio);
    check(keys + 'K / fallback column sequence and note proportions', order === expected &&
      heights.every((h, i) => near(h, keys === 4 && (i === 1 || i === 2) ? 0.125 : 0.25)),
      {order, heights});
    if (keys === 4) {
      d.pressLane(0, 1200);
      const pressed = sampleArt(1200);
      check('Keys / standard pressed art takes priority over the custom idle key',
        idle.some(p => p.name === 'custom') && pressed.some(p => p.name === 'mania-key1d'));
      d.releaseLane(0, 1210);
    }
    d.quitToMenu();
  }
  // Test the direction-dependent legacy note origin on a tall note. The
  // receptor has asymmetric transparent padding and is not a full lane.
  const pad = document.createElement('canvas');
  pad.width = 64; pad.height = 128;
  const pen = pad.getContext('2d');
  pen.fillStyle = 'red'; pen.fillRect(0, 16, 64, 64);
  const padBytes = new Uint8Array(await (await new Promise(r => pad.toBlob(r))).arrayBuffer());
  // Alternate legacy key names must work even with no per-key configuration.
  const aliases = ['1','2','s'].flatMap(col => ['','d'].map(state =>
    ['mania-keyb'+col+state+'.png', padBytes]));
  await d.loadSkin(zip('LegacyKeys.osk', [
    ['mania-note1.png',red],['mania-note2.png',blue],['mania-notes.png',cyan],...aliases,
  ]));
  for (const [keys, order] of [[4,'1221'],[7,'121s121']]) {
    d.loadDebugMap(Array.from({length:keys},(_,lane)=>({lane,time:1200})),{keyCount:keys});
    await d.startGame(); d.pauseGame();
    const captureKeys = () => sampleArt(1200).filter(p=>p.name.startsWith('mania-key'));
    const idle = captureKeys();
    const notes = sampleArt(1200).filter(p=>p.name.startsWith('mania-note'));
    for(let lane=0;lane<keys;lane++) d.pressLane(lane,1200);
    const down = captureKeys();
    const correct = (parts,suffix) => parts.length===keys && parts.every((p,i)=>
      p.name==='mania-keyb'+order[i]+suffix && Math.abs(p.y+p.h*48/128-notes[i].y-notes[i].h/2)<1);
    check(keys+'K / legacy key images, visible centres and pressed variants',
      notes.length===keys && correct(idle,'') && correct(down,'d'), {idle,down,notes});
    for(let lane=0;lane<keys;lane++) d.releaseLane(lane,1220);
    d.quitToMenu();
  }
  // Sample a solid pixel above the judgement line, away from the line itself.
  const keyGreen = await png('#00dd44',64,24), keyPink = await png('#dc0080',64,24);
  const keyBlue = await png('#0840ec',64,24), keyGold = await png('#ffbb00',64,24);
  const legacySet = [
    ['mania-note1.png',red],['mania-note2.png',blue],['mania-notes.png',cyan],
    ...['1','2','s'].flatMap(col=>[['mania-keyb'+col+'.png',keyGreen],['mania-keyb'+col+'d.png',keyPink]]),
  ];
  const keyPixels = async keys => {
    d.loadDebugMap(Array.from({length:keys},(_,lane)=>({lane,time:2500})),{keyCount:keys});
    await d.startGame(); d.pauseGame(); d.draw(1500);
    const s = d.getState(), ctx = document.getElementById('game').getContext('2d');
    const read = () => s.laneRects.map(rect => {
      const pixel = ctx.getImageData(Math.floor(rect.x+rect.w/2),Math.floor(s.hitY-6),1,1);
      return Array.from(pixel.data.slice(0,3)).join(',');
    });
    const idle = read();
    for(let lane=0;lane<keys;lane++) d.pressLane(lane,2500);
    d.draw(2500);
    const down = read(), played = d.getState();
    for(let lane=0;lane<keys;lane++) d.releaseLane(lane,2550);
    d.quitToMenu();
    return {keys,idle,down,parts:played.judgedCount,miss:played.judgements.miss};
  };
  await d.loadSkin(zip('LegacyColours.osk',legacySet));
  const switches = [];
  for(const keys of [4,...Array.from({length:18},(_,i)=>i+1),4]) switches.push(await keyPixels(keys));
  check('1K–18K / switching charts preserves the actual key pixels and chord scores',
    switches.every(s=>s.idle.length===s.keys && s.down.length===s.keys &&
      s.idle.every(c=>c==='0,221,68') && s.down.every(c=>c==='220,0,128') &&
      s.parts===s.keys && !s.miss), switches);
  await d.loadSkin(zip('MixedKeys.osk',[...legacySet,['mania-key1.png',keyBlue],['mania-key1d.png',keyBlue],
    ['custom.png',keyGold],['skin.ini','[Mania]\nKeys:4\nKeyImage0:custom\nKeyImage0D:custom']]));
  const mixed = await keyPixels(4);
  check('4K / per-column and standard assets override legacy keys for each state',
    mixed.idle.join('|')==='255,187,0|0,221,68|0,221,68|8,64,236' &&
    mixed.down.join('|')==='255,187,0|220,0,128|220,0,128|8,64,236',mixed);
  await d.loadSkin(zip('Landing.osk', [
    ['skin.ini', '[Mania]\nKeys:4\nHitPosition:460\nKeysUnderNotes:1'],
    ['mania-note1.png', await png('blue', 64, 64)], ['mania-key1.png', padBytes],
    ['mania-note1h.png', await png('green', 64, 64)], ['mania-note1t.png', cyan],
    ['mania-note1l.png', blue],
  ]));
  for (const direction of ['down', 'up']) {
    change('scrollDirection', direction);
    d.loadDebugMap([{lane: 0, time: 1200}, {lane: 3, time: 1200, endTime: 1800},
      {lane: 1, time: 9000}], {keyCount: 4});
    await d.startGame(); d.pauseGame();
    const state = d.getState(), landing = sampleArt(1200);
    const key = landing.find(p => p.name === 'mania-key1');
    const tap = landing.find(p => p.name === 'mania-note1');
    const atLine = p => p && near(p.y + (direction === 'down' ? p.h : 0), state.hitY);
    const centre = key.y + key.h * (direction === 'down' ? 48 : 80) / 128;
    d.pressLane(0, 1200); d.pressLane(3, 1200);
    const frozen = sampleArt(1500).find(p => p.name === 'mania-note1h');
    const tail = sampleArt(1800).find(p => p.name === 'mania-note1t');
    check(direction + ' / tap, held head and tail meet the line without cropping',
      atLine(tap) && atLine(frozen) && atLine(tail) &&
      tap.y >= state.fieldTop && tap.y + tap.h <= state.fieldBottom,
      {hitY: state.hitY, tap, frozen, tail});
    check(direction + ' / padded key aligns to the visible note centre',
      Math.abs(centre - (tap.y + tap.h / 2)) < 1, {centre, note: tap.y + tap.h / 2});
    d.releaseLane(0, 1220); d.releaseLane(3, 1800);
    d.quitToMenu();
  }
  change('scrollDirection', 'down');
  await d.loadSkin(zip('Sides.osk', [
    ['skin.ini', '[Mania]\nKeys:4\nStageLeft: left\nStageRight: right'],
    ['left.png', await png('#b5e5f3', 36, 154)], ['right.png', await png('#fe0aba', 36, 154)],
    ...legacySet,
  ]));
  change('autoPlay',true);
  d.loadDebugMap([{time:1000,lane:2},{time:2000,lane:1}],{keyCount:4});
  await d.startGame();d.pauseAutoTransport();
  for(const margin of [0,15]){
    for(const id of ['trackLeft','trackRight']){
      const input=document.getElementById(id);input.value=String(margin);input.oninput();
    }
    d.seekAutoPlayTo(50);
    const state=d.getState(),art=sampleArt(1000);
    const sides=art.filter(p=>p.name==='left'||p.name==='right');
    check('Stage sides / '+margin+'% never cover an outer column',
      sides.every(p=>(p.name==='left'?p.x+p.w<=state.fieldLeft+.001:p.x>=state.fieldRight-.001)&&near(p.h/p.w,154/36))&&
      (!margin||sides.length===2),{sides,left:state.fieldLeft,right:state.fieldRight});
    check('Auto / '+margin+'% seek shows pressed key and no hit tap',
      state.judgedCount===1&&art.filter(p=>p.name==='mania-keyb2d').length===1&&
      !art.some(p=>p.name==='mania-note2'&&p.y>=state.hitY-50),art);
  }
  d.quitToMenu();change('autoPlay',false);
  for(const id of ['trackLeft','trackRight']){
    const input=document.getElementById(id);input.value='0';input.oninput();
  }
  chart(4);
  const line = document.getElementById('linePosition');
  line.value = '72';
  line.oninput();
  await d.loadSkin(first);
  const manual = d.getState();
  await d.resetSkin();
  const final = d.getState();
  check('Manual position / preserve across load and reset', near(fraction(manual), 0.72) &&
    near(fraction(final), 0.72) && kept(final) && localStorage.getItem('mania-line-position') === '72');
  return { version: final.version, checks };
}

async function main() {
  const single = process.argv.includes('--single');
  const mode = single ? 'single' : 'module';
  const report = { mode, version: require('../package.json').version, checks: [] };
  const errors = [];
  let host, browser;
  try {
    if (!single) host = await serve();
    browser = await launch();
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    if (single) await page.context().setOffline(true);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(single ? pathToFileURL(singlePath).href : host.url);
    await page.waitForFunction(() => !!window.__maniaDebug);
    const result = await page.evaluate(audit);
    report.checks.push(...result.checks, { name: 'Entry / expected version and no page errors',
      passed: result.version === report.version && !errors.length, detail: { version: result.version, errors } });
  } catch (error) {
    report.checks.push({ name: 'Runtime', passed: false, detail: error.stack });
  } finally {
    await browser?.close();
    host?.server.close();
  }
  report.passed = report.checks.filter(item => item.passed).length;
  report.failed = report.checks.length - report.passed;
  for (const item of report.checks) console.log(item.passed ? 'PASS' : 'FAIL', item.name, item.passed ? '' : item.detail);
  const stamp = new Date().toISOString().replace(/\D/g, '');
  const filename = ['skin-compat-v' + report.version.replaceAll('.', ''), mode, stamp].join('-') + '.json';
  fs.writeFileSync(path.join(root, 'qa', 'results', filename), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log('SUMMARY', report.passed, 'passed', report.failed, 'failed', filename);
  if (report.failed) process.exitCode = 1;
}
main().catch(error => { console.error(error); process.exitCode = 1; });
