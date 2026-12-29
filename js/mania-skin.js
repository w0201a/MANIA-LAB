// osu!mania 皮肤适配层：读取 .osk 配置与图片资源，生成渲染可用映射。
(() => {
  'use strict';

  // Legacy osu!mania 皮肤读取器。
  //
  // 这个模块只负责把 .osk 变成普通数据：Mania 配置、图片和动画帧。
  // 它不知道页面上的控件，也不会直接修改游戏状态；主运行时决定如何应用结果。

  const DEFAULT_COLUMN_WIDTH = 30;
  const DEFAULT_COLUMN_LINE_WIDTH = 2;
  const iniKeys = new Map([
    'Keys','Version','AnimationFramerate','ScorePrefix','ScoreOverlap','ComboPrefix','ComboOverlap',
    'ColumnWidth','ColumnSpacing','ColumnLineWidth','ColumnStart','ColumnRight','HitPosition',
    'ComboPosition','ScorePosition','LightPosition','LightFramePerSecond','LightingNWidth','LightingLWidth',
    'JudgementLine','KeysUnderNotes','UpsideDown','SpecialStyle','Barline','BarlineHeight','BarlineWidth',
    'WidthForNoteHeightScale','NoteBodyStyle','ColourHold','ColourBreak','ColourColumnLine',
    'ColourBarline','ColourJudgementLine','StageLeft','StageRight','StageBottom','StageLight',
    'StageHint','LightingN','LightingL','WarningArrow','Hit0','Hit50','Hit100','Hit200','Hit300','Hit300g',
    'KeyFlipWhenUpsideDown','NoteFlipWhenUpsideDown','KeyImage','NoteImage','ColourLight','Colour',
  ].map(key => [key.toLowerCase(), key]));

  function canonicalKey(key) {
    const lower = key.toLowerCase().replace(/^color/, 'colour');
    const column = lower.match(/^(noteimage|keyimage|notebodystyle|colour(?:light)?|(?:key|note)flipwhenupsidedown)(\d+)([dhlt]?)$/);
    return column ? iniKeys.get(column[1]) + column[2] + column[3].toUpperCase() : iniKeys.get(lower) || key;
  }

  function splitKeyValue(line) {
    const colon = line.indexOf(':');
    if (colon < 0) return null;
    return {
      key: canonicalKey(line.slice(0, colon).trim()),
      value: line.slice(colon + 1).trim().replace(/^"(.*)"$/, '$1'),
    };
  }

  function parseBoolean(value, fallback = false) {
    if (/^(?:true|yes|1)$/i.test(value)) return true;
    if (/^(?:false|no|0)$/i.test(value)) return false;
    return fallback;
  }

  function parseNumber(value, fallback = null) {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  function parseArray(value, length, defaultValue) {
    const result = Array(length).fill(defaultValue);
    const values = String(value || '').split(',');

    for (let index = 0; index < Math.min(values.length, length); index++) {
      let parsed = Number.parseFloat(values[index]);
      // osu! stable/lazer treat malformed array entries as zero.
      if (!Number.isFinite(parsed)) parsed = 0;
      result[index] = parsed;
    }

    return result;
  }

  function parseColour(value) {
    if (!String(value || '').trim()) return '';
    const channels = String(value).split(',').map(Number);
    if (channels.length < 3 || !channels.slice(0, 3).every(Number.isFinite)) return '';
    const alpha = Number.isFinite(channels[3])
      ? Math.max(0, Math.min(255, channels[3])) / 255
      : 1;
    return `rgba(${channels[0]},${channels[1]},${channels[2]},${alpha})`;
  }

  // skin.ini 的图片和字体引用以配置所在目录为根。同名的根图片和子目录图片不能互相覆盖。
  function normalisePath(value) {
    const parts = [];
    for (const part of String(value || '').trim().toLowerCase().split(/[/\\]+/)) {
      if (!part || part === '.') continue;
      if (part === '..') {
        if (!parts.length) return '';
        parts.pop();
      } else parts.push(part);
    }
    return parts.join('/');
  }
  const imageExtension = /\.(?:png|jpe?g|gif|webp)$/i;
  function normaliseLookupName(value) {
    return normalisePath(value).replace(imageExtension, '').replace(/@2x$/, '');
  }
  function parseStyle(value, names, fallback = null) {
    const name = value.trim().toLowerCase();
    const index = /^\d+$/.test(name) ? Number(name) : names.indexOf(name);
    return index >= 0 && index < names.length ? index : fallback;
  }
  const bodyStyles = ['stretch', 'repeat', 'repeattop', 'repeatbottom', 'repeattopandbottom'];

  function createConfig(keys) {
    return {
      keys,
      columnWidths: Array(keys).fill(DEFAULT_COLUMN_WIDTH),
      columnLineWidths: Array(keys + 1).fill(DEFAULT_COLUMN_LINE_WIDTH),
      columnSpacing: Array(Math.max(0, keys - 1)).fill(0),
      colors: Array(keys).fill(''),
      judgementLine: true,
      upsideDown: false,
      keysUnderNotes: false,
      specialStyle: 0,
      barline: true,
      barlineWidth: 1,
      holdColor: '',
      breakColor: '',
      columnLineColor: '',
      barlineColor: '',
      judgementLineColor: '',
      lightColors: Array(keys).fill(''),
      lightPosition: 413,
      lightFramePerSecond: 60,
      lightingNWidth: Array(keys).fill(0),
      lightingLWidth: Array(keys).fill(0),
      columnStart: null,
      columnRight: null,
      hitPosition: null,
      comboPosition: null,
      scorePosition: null,
      widthForNoteHeightScale: null,
      noteBodyStyle: null,
      noteBodyStyles: Array(keys).fill(null),
      keyImages: {},
      imageLookups: {},
      flipSettings: {},
    };
  }

  function applyConfigLine(config, line) {
    const pair = splitKeyValue(line);
    if (!pair) return;

    const { key, value } = pair;
    if (key === 'ColumnWidth') {
      config.columnWidths = parseArray(value, config.keys, DEFAULT_COLUMN_WIDTH);
    } else if (key === 'ColumnLineWidth') {
      config.columnLineWidths = parseArray(value, config.keys + 1, DEFAULT_COLUMN_LINE_WIDTH);
    } else if (key === 'ColumnSpacing') {
      config.columnSpacing = parseArray(value, Math.max(0, config.keys - 1), 0);
    } else if (key === 'JudgementLine') {
      config.judgementLine = parseBoolean(value, true);
    } else if (key === 'UpsideDown') {
      config.upsideDown = parseBoolean(value);
    } else if (key === 'KeysUnderNotes') {
      config.keysUnderNotes = parseBoolean(value);
    } else if (key === 'SpecialStyle') {
      config.specialStyle = parseStyle(value, ['none','left','right'], 0);
    } else if (key === 'Barline') {
      // 部分旧皮肤使用这个非标准开关；保留兼容。
      config.barline = parseBoolean(value, true);
    } else if (key === 'BarlineWidth' || key === 'BarlineHeight') {
      config.barlineWidth = parseNumber(value, config.barlineWidth);
    } else if (key === 'ColumnStart') {
      config.columnStart = parseNumber(value);
    } else if (key === 'ColumnRight') {
      config.columnRight = parseNumber(value);
    } else if (key === 'LightPosition') {
      config.lightPosition = parseNumber(value, 413);
    } else if (key === 'LightFramePerSecond') {
      const fps = parseNumber(value, 24);
      config.lightFramePerSecond = fps > 0 ? Math.min(fps, 240) : 24;
    } else if (key === 'LightingNWidth' || key === 'LightingLWidth') {
      config[key === 'LightingNWidth' ? 'lightingNWidth' : 'lightingLWidth'] = parseArray(value, config.keys, 0);
    } else if (key === 'HitPosition') {
      config.hitPosition = parseNumber(value);
    } else if (key === 'ScorePosition') {
      config.scorePosition = parseNumber(value);
    } else if (key === 'ComboPosition') {
      config.comboPosition = parseNumber(value);
    } else if (key === 'WidthForNoteHeightScale') {
      config.widthForNoteHeightScale = parseNumber(value);
    } else if (key === 'NoteBodyStyle') {
      const styles = value.split(',');
      if (styles.length === 1) config.noteBodyStyle = parseStyle(value, bodyStyles);
      else styles.slice(0, config.keys).forEach((item, i) => { config.noteBodyStyles[i] = parseStyle(item, bodyStyles); });
    } else if (/^NoteBodyStyle\d+$/.test(key)) {
      const lane = Number(key.slice('NoteBodyStyle'.length));
      if (lane < config.keys) config.noteBodyStyles[lane] = parseStyle(value, bodyStyles);
    } else if (key === 'ColourHold') {
      config.holdColor = parseColour(value);
    } else if (key === 'ColourBreak') {
      config.breakColor = parseColour(value);
    } else if (key === 'ColourColumnLine') {
      config.columnLineColor = parseColour(value);
    } else if (key === 'ColourJudgementLine') {
      config.judgementLineColor = parseColour(value);
    } else if (key === 'ColourBarline') {
      config.barlineColor = parseColour(value);
    } else if (/^ColourLight\d+$/.test(key)) {
      const lane = Number(key.slice('ColourLight'.length)) - 1;
      if (lane >= 0 && lane < config.keys) config.lightColors[lane] = parseColour(value);
    } else if (/^Colour\d+$/.test(key)) {
      const column = Number.parseInt(key.slice(6), 10) - 1;
      if (column >= 0 && column < config.keys) config.colors[column] = parseColour(value);
    }

    if (/^(?:(?:NoteImage|KeyImage)\d+[HLTD]?|Hit\d+g?|Stage(?:Light|Left|Right|Bottom|Hint)|Lighting[NL]|WarningArrow)$/.test(key)) {
      config.imageLookups[key] = normaliseLookupName(value);
    }
    if (/^(?:KeyFlipWhenUpsideDown|NoteFlipWhenUpsideDown)/.test(key)) {
      config.flipSettings[key] = value;
    }

    const keyImage = key.match(/^KeyImage(\d+)(D?)$/);
    if (keyImage) {
      const column = Number.parseInt(keyImage[1], 10);
      if (column >= 0 && column < config.keys) {
        const slot = config.keyImages[column] || (config.keyImages[column] = {});
        slot[keyImage[2] ? 'down' : 'normal'] = normaliseLookupName(value);
      }
    }
  }

  function parseSkinIni(text) {
    const configs = {};
    const warnings = [];
    let animationFps = 20;
    let version = 1;
    const fontConfig={scorePrefix:'score',comboPrefix:'combo',scoreOverlap:0,comboOverlap:0};
    let inManiaSection = false;
    let currentConfig = null;
    let pendingLines = [];

    const flushPending = () => {
      if (!currentConfig) return;
      for (const line of pendingLines) applyConfigLine(currentConfig, line);
      pendingLines = [];
    };

    for (const rawLine of String(text || '').replace(/^\uFEFF/, '').split(/[\r\n]+/)) {
      const line = rawLine.replace(/\s+\/\/.*$/, '').trim();
      if (!line || /^(?:\/\/|;|#)/.test(line)) continue;

      const section = line.match(/^\[([^\]]+)\]$/);
      if (section) {
        inManiaSection = section[1].toLowerCase() === 'mania';
        currentConfig = null;
        pendingLines = [];
        continue;
      }

      const pair = splitKeyValue(line);
      if (!pair) continue;
      if(['ScorePrefix','ComboPrefix','ScoreOverlap','ComboOverlap'].includes(pair.key)){const prop=pair.key[0].toLowerCase()+pair.key.slice(1);fontConfig[prop]=pair.key.endsWith('Overlap')?parseNumber(pair.value,0):normaliseLookupName(pair.value);}
      if (!inManiaSection) {
        if (pair.key === 'Version') {
          version = /^latest$/i.test(pair.value) ? 2.5 : parseNumber(pair.value, version);
        }
        if (pair.key === 'AnimationFramerate') {
          animationFps = Math.max(1, Math.min(120, parseNumber(pair.value, 20)));
        }
        continue;
      }

      if (pair.key === 'Keys') {
        const keys = Number.parseInt(pair.value, 10);
        if (!Number.isFinite(keys) || keys < 1 || keys > 18) {
          warnings.push(`忽略无效的 Mania Keys：${pair.value}`);
          currentConfig = null;
          pendingLines = [];
          continue;
        }

        // 与 LegacyManiaSkinDecoder 一致：重复键数的配置不替换第一份。
        currentConfig = createConfig(keys);
        if (!configs[keys]) configs[keys] = currentConfig;
        else warnings.push(`忽略重复的 ${keys}K Mania 配置`);
        flushPending();
      } else {
        pendingLines.push(line);
        flushPending();
      }
    }

    for (const config of Object.values(configs)) {
      config.noteBodyStyle ??= version >= 2.5 ? 1 : 0;
    }
    return { animationFps, configs, warnings, fontConfig, version };
  }

  const metadata = /(?:^|\/)(?:__macosx(?:\/|$)|\._[^/]*)/;
  const animationFrame = /^(.*)-(\d+)$/;
  function indexArchive(entries) {
    const files = [];
    let ini = null;
    for (const entry of entries) {
      if (/[/\\]$/.test(entry.name)) continue;
      const path = normalisePath(entry.name);
      if (!path || metadata.test(path)) continue;
      const item = {path, entry};
      files.push(item);
      // 部分包还包含一份早期皮肤或备用配置，以最靠近根目录的配置为准。
      if (/(?:^|\/)skin\.ini$/.test(path) &&
          (!ini || path.split('/').length < ini.path.split('/').length)) ini = item;
    }
    let root = ini ? ini.path.slice(0, -'skin.ini'.length) : '';
    if (!ini && files.length) {
      // Extra cover art or nested storyboard images can precede the actual notes.
      const notes = files.filter(({path}) => imageExtension.test(path) &&
        /(?:^|\/)mania-note[12s](?:-\d+)?$/.test(normaliseLookupName(path)));
      notes.sort((a,b) => a.path.split('/').length - b.path.split('/').length);
      const first = notes[0]?.path || '';
      root = first.slice(0, first.lastIndexOf('/') + 1);
    }

    const candidates = new Map(), audio = new Map();
    let hud;
    for (const {path, entry} of files) {
      if (!path.startsWith(root)) continue;
      const relative = path.slice(root.length);
      if (relative === 'mania-lab-hud.json') hud = entry;
      if (imageExtension.test(relative)) {
        const key = normaliseLookupName(relative);
        if (!key) continue;
        const variants = candidates.get(key) || [];
        const scale = /@2x\.[^./]+$/.test(relative) ? 2 : 1;
        variants.push({entry, scale});
        candidates.set(key, variants);
      } else if (/\.(?:wav|ogg|mp3)$/.test(relative)) {
        // 保留自定义短音与谱面扩展名回退。跳过播放器不使用的菜单/暂停声和备用副本。
        const base = relative.split('/').pop();
        if (/\[off(?:\s+\d+)?\]|\[lowq\]/.test(base) ||
            /^(?:applause|back-button-hover|click-short(?:-confirm)?|menu[^.]*|pause-[^.]+|section(?:pass|fail)|select-difficulty|spinner(?:spin|bonus))\./.test(base)) continue;
        const previous = audio.get(base);
        if (!previous || (previous.path.includes('/') && !relative.includes('/'))) {
          audio.set(base, {path:relative, entry});
        }
      }
    }
    for (const variants of candidates.values()) variants.sort((a,b) => b.scale - a.scale);
    return {ini:ini?.entry, hud, candidates, audio:[...audio.values()]};
  }

  // 故事板允许引用任意皮肤图片；只为真正被请求的图解压、解码，避免并行解码整包。
  function gameplayKeys(candidates, parsed) {
    const required = new Set();
    for (const config of Object.values(parsed.configs)) {
      for (const key of Object.values(config.imageLookups)) if (key) required.add(key);
    }
    const fonts = [parsed.fontConfig.scorePrefix, parsed.fontConfig.comboPrefix];
    const result = [];
    for (const key of candidates.keys()) {
      const base = key.replace(animationFrame, '$1');
      if (required.has(key) || required.has(base) ||
          /^(?:mania-(?:note[12s][hlt]?|keyb?[12s]d?|stage-(?:left|right|bottom|hint|light)|hit(?:0|50|100|200|300g?))|lighting[ln]|comboburst-mania|mania-warningarrow)$/.test(base) ||
          fonts.some(prefix => prefix && key.startsWith(prefix + '-') && /^(?:\d|percent|dot|comma|x)$/.test(key.slice(prefix.length + 1)))) {
        result.push(key);
      }
    }
    return result;
  }

  function decodeIni(bytes) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
    return new TextDecoder().decode(bytes);
  }

  // Some keys are isolated receptors on transparently padded canvases.
  // Only measure those keys, once at import. Full-column art stays edge anchored.
  function measureKeyCentres(parsed, images) {
    const names = new Set();
    for (const config of Object.values(parsed.configs)) {
      for (const slot of Object.values(config.keyImages)) {
        for (const name of Object.values(slot)) names.add(name);
      }
    }
    let canvas, ctx;
    for (const [key, image] of Object.entries(images)) {
      const base = key.replace(animationFrame, '$1');
      if (!names.has(key) && !names.has(base) && !/^mania-keyb?[12s]d?$/.test(base)) continue;
      if (image.naturalHeight <= image.naturalWidth) continue;
      try {
        canvas ??= document.createElement('canvas');
        ctx ??= canvas.getContext('2d', {willReadFrequently:true});
        const scale = Math.min(1, 256/image.naturalWidth, 512/image.naturalHeight);
        const w = canvas.width = Math.max(1, Math.round(image.naturalWidth*scale));
        const h = canvas.height = Math.max(1, Math.round(image.naturalHeight*scale));
        ctx.drawImage(image, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h).data;
        let first = h, last = 0;
        for (let i = 3; i < data.length; i += 4) {
          if (data[i] < 8) continue;
          const y = Math.floor(i / (4*w));
          first = Math.min(first, y);
          last = Math.max(last, y+1);
        }
        if (first > 0 && last < h && last > first && last-first <= 2*w) {
          image.maniaKeyCentre = (first+last)/(2*h);
        }
      } catch { /* No canvas readback available. Use the original anchor. */ }
    }
  }

  async function loadArchive(file, { readZipMeta, readEntry, onProgress, signal } = {}) {
    if (!file || typeof file.arrayBuffer !== 'function') throw new TypeError('需要有效的 .osk 文件');
    if (typeof readZipMeta !== 'function' || typeof readEntry !== 'function') {
      throw new TypeError('皮肤读取器缺少 ZIP 解压函数');
    }

    let disposed = false;
    function checkActive() {
      if (disposed || signal?.aborted) throw new DOMException('皮肤载入已取消', 'AbortError');
    }

    checkActive();
    const buffer = await file.arrayBuffer();
    checkActive();
    const { view, entries } = await readZipMeta(buffer);
    checkActive();
    const {ini, hud:hudEntry, candidates, audio} = indexArchive(entries);
    let parsed = parseSkinIni('');
    if (ini) {
      try {
        parsed = parseSkinIni(decodeIni(await readEntry(view, ini)));
      } catch (error) {
        parsed.warnings.push('skin.ini 读取失败：' + (error.message || error));
      }
    } else {
      parsed.warnings.push('皮肤包中没有 skin.ini，使用通用资源名回退');
    }
    checkActive();
    let hud = null;
    if (hudEntry) {
      try {
        if (hudEntry.usize > 262144) throw new Error('HUD 配置超过 256 KiB');
        const value = JSON.parse(new TextDecoder().decode(await readEntry(view, hudEntry)));
        if (value.version !== 1 || !value.components || typeof value.components !== 'object') {
          throw new Error('HUD 配置格式无效');
        }
        hud = value;
      } catch (error) {
        parsed.warnings.push('HUD 配置已忽略：' + error.message);
      }
    }
    checkActive();
    const imageKeys = gameplayKeys(candidates, parsed);
    const notes = new Set(['mania-note1','mania-note2','mania-notes']);
    for (const config of Object.values(parsed.configs)) {
      for (const [key, value] of Object.entries(config.imageLookups)) {
        if (/^NoteImage\d+H?$/.test(key) && value) notes.add(value);
      }
    }
    const noNotes = '皮肤包中没有可用的 osu!mania 音符资源';
    if (!imageKeys.some(key => notes.has(key) || notes.has(key.replace(animationFrame, '$1')))) {
      throw new Error(noNotes);
    }

    const urls = [], images = Object.create(null), animations = Object.create(null);
    const pending = new Map();
    let decodeErrors = 0, loaded = 0;
    function dispose() {
      if (disposed) return;
      disposed = true;
      candidates.clear();
      pending.clear();
      disposeUrls(urls);
      urls.length = 0;
    }

    async function decodeImage(key, variants) {
      for (const {entry, scale} of variants) {
        let url;
        try {
          checkActive();
          const bytes = await readEntry(view, entry);
          checkActive();
          const extension = entry.name.split('.').pop().toLowerCase();
          const type = 'image/' + (extension === 'jpg' ? 'jpeg' : extension);
          url = URL.createObjectURL(new Blob([bytes], {type}));
          const image = new Image();
          if (image.decode) {
            image.src = url;
            await image.decode();
          } else {
            await new Promise((resolve, reject) => {
              image.onload = resolve;
              image.onerror = () => reject(new Error('图像解码失败'));
              image.src = url;
            });
          }
          checkActive();
          if (!image.naturalWidth || !image.naturalHeight) throw new Error('图像尺寸无效');
          image.maniaScale = scale;
          image.maniaPath = key;
          images[key] = image;
          urls.push(url);
          return image;
        } catch (error) {
          if (url) URL.revokeObjectURL(url);
          checkActive();
          decodeErrors++;
          parsed.warnings.push(entry.name + ' 读取或解码失败：' + (error.message || error));
          // 高清文件损坏时继续尝试同一路径的普通版。
        }
      }
      return null;
    }
    async function getStoryboardImage(name) {
      const key = normaliseLookupName(name);
      if (disposed || signal?.aborted || !candidates.has(key)) return null;
      if (images[key]) return images[key];
      if (!pending.has(key)) {
        const request = decodeImage(key, candidates.get(key)).catch(error => {
          if (error.name === 'AbortError') return null;
          throw error;
        });
        pending.set(key, request);
      }
      return pending.get(key);
    }
    // 固定数量的解码队列同时限制临时 Blob、图片解码器和 ZIP 流数量。
    async function runQueue(list, process) {
      let index = 0;
      await Promise.all(Array.from({length:Math.min(4, list.length)}, async () => {
        while (index < list.length) {
          checkActive();
          const i = index++;
          await process(list[i], i);
          checkActive();
        }
      }));
    }

    try {
      await runQueue(imageKeys, async key => {
        await decodeImage(key, candidates.get(key));
        checkActive();
        loaded++;
        onProgress?.(loaded, imageKeys.length);
      });
      // 按实际存在的帧号排序，不按最大帧号建立稀疏数组。数字字形并非动画帧。
      const frames = new Map();
      for (const key of imageKeys) {
        const match = key.match(animationFrame);
        if (!match || !images[key] || match[1] === parsed.fontConfig.comboPrefix || match[1] === parsed.fontConfig.scorePrefix) continue;
        const sequence = frames.get(match[1]) || [];
        sequence.push({index:Number(match[2]), image:images[key]});
        frames.set(match[1], sequence);
      }
      for (const [base, sequence] of frames) {
        animations[base] = sequence.sort((a,b) => a.index-b.index).map(frame => frame.image);
      }
      let noteImage = null;
      for (const key of notes) {
        noteImage = images[key] || animations[key]?.[0];
        if (noteImage) break;
      }
      if (!noteImage) throw new Error(noNotes);

      measureKeyCentres(parsed, images);
      const audioSamples = [];
      await runQueue(audio, async ({entry}, index) => {
        try {
          const bytes = await readEntry(view, entry);
          audioSamples[index] = {name:entry.name, file:new Blob([bytes])};
        } catch (error) {
          parsed.warnings.push(entry.name + ' 音效读取失败：' + (error.message || error));
        }
      });
      checkActive();
      return {
        audioSamples:audioSamples.filter(Boolean),
        hud, fontConfig:parsed.fontConfig, animationFps:parsed.animationFps,
        configs:parsed.configs, images, animations, urls, noteImage,
        loadedCount:Object.keys(images).length, decodeErrors, warnings:parsed.warnings,
        getStoryboardImage, dispose,
      };
    } catch (error) {
      dispose();
      throw error;
    }
  }

  function disposeUrls(urls) {
    for (const url of new Set(urls || [])) URL.revokeObjectURL(url);
  }

  function selfTest() {
    const parsed = parseSkinIni(`
AnimationFramerate: 48
[Mania]
ColumnWidth: 20,broken,40,50
Keys: 4
KeyImage0: custom-key
KeyImage0D: custom-key-down.png
NoteImage0H: custom-head.png
HitPosition: 402
WidthForNoteHeightScale: 25
NoteBodyStyle: 2
[Mania]
Keys: 7
ColumnLineWidth: 1,2,3
[Mania]
Keys: 4
ColumnWidth: 99,99,99,99
`);

    const checks = [
      parsed.animationFps === 48,
      Object.keys(parsed.configs).length === 2,
      parsed.configs[4].columnWidths.join(',') === '20,0,40,50',
      parsed.configs[4].keyImages[0].normal === 'custom-key',
      parsed.configs[4].keyImages[0].down === 'custom-key-down',
      parsed.configs[4].imageLookups.NoteImage0H === 'custom-head',
      parsed.configs[4].hitPosition === 402,
      parsed.configs[4].widthForNoteHeightScale === 25,
      parsed.configs[4].noteBodyStyle === 2,
      parsed.configs[7].columnLineWidths.length === 8,
      parsed.configs[4].columnWidths[0] !== 99,
      parsed.warnings.some(message => message.includes('重复')),
    ];
    return { passed: checks.every(Boolean), checks };
  }

  window.ManiaSkin = {
    loadArchive,
    parseSkinIni,
    disposeUrls,
    selfTest,
  };
})();
