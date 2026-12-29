// MANIA PLAYER 的谱面文本与 .osz 容器读取。
//
// 这个文件只把输入转换成普通 JavaScript 数据，不接触 DOM、音频、
// 游戏状态或渲染。保持这种边界可以让解析器单独测试，也避免加载失败
// 把正在游玩的状态改到一半。
// 解析结果保留 Timing、SV、Storyboard 与资源路径，供难度计算、渲染和编辑器复用。
(() => {
  'use strict';

  // Storyboard 命令有两种容易混淆的格式：普通命令是
  // `F,easing,start,end,...`，循环是 `L,start,count`，触发器是
  // `T,trigger,start,end`。统一在这里解析，避免 .osu 和 .osb 走出不同结果。
  function parseStoryboardCommand(raw) {
      // osu! stable 允许用空格或下划线表示任意层级的缩进。
      // 缩进只用于建立 L/T 子命令树，真正的命令类型必须从缩进之后读取。
      const commandText = String(raw).replace(/^[\s_]+/, '');
      const parts = commandText.split(',').map(value => value.trim());
      const type = String(parts[0] || '').toUpperCase();
      const indentText = (raw.match(/^[\s_]*/) || [''])[0].replace(/\t/g, '  ');
      const indent = indentText.length;
      if (type === 'L') {
        // LegacyStoryboardDecoder 将文件中的次数转为额外次数 repeatCount - 1；
        // 此处保存总迭代次数，0 和 1 都只播放一遍。
        const start = Number(parts[1]) || 0;
        const repeatCount = Math.max(0, Number.parseInt(parts[2], 10) || 0);
        const iterations = Math.max(1, repeatCount);
        return { type, easing: 0, start, end: start, vals: [iterations], args: [String(iterations)], indent };
      }
      if (type === 'T') {
        const trigger = parts[1] || '';
        const start = parts[2] === undefined || parts[2] === '' ? -Infinity : Number(parts[2]);
        const end = parts[3] === undefined || parts[3] === '' ? Infinity : Number(parts[3]);
        return { type, trigger, easing: 0, start, end, vals: [], args: [], indent };
      }
      const easing = Number(parts[1]) || 0;
      const start = Number(parts[2]) || 0;
      const parsedEnd = parts[3] === undefined || parts[3] === '' ? start : Number(parts[3]);
      const end = Number.isFinite(parsedEnd) ? parsedEnd : start;
      const rawValues = parts.slice(4);
      const values = rawValues.map(value => {
        if (value === '') return undefined;
        const number = Number(value);
        return Number.isFinite(number) ? number : value;
      });
      // osu! 文件中的 R 使用弧度；渲染层统一保存为角度，最后再转换成
      // Canvas 使用的弧度。这样不会把 3.14 当成 3.14°。
      if (type === 'R') {
        for (let index = 0; index < Math.min(2, values.length); index++) {
          if (typeof values[index] === 'number') values[index] *= 180 / Math.PI;
        }
      }
      return { type, easing, start, end, vals: values, args: rawValues, indent };
  }

  function decodeStoryboardVariables(raw,variables){
    let text=String(raw);if(!text.includes('$'))return text;
    for(const [key,value] of Object.entries(variables))if(key.startsWith('$'))text=text.split(key).join(value);
    return text;
  }

  /** 解析 osu! Events 区段中的 Sprite / Animation 和命令。 */
  function parseStoryboardEvents(lines, variables = {}) {
    const events = [];
    const samples = [];
    let lastStoryboard = null;

    for (const sourceRaw of lines) {
      // osu! storyboard 变量是一次性纯文本替换；不递归展开，避免
      // `$a=$a` 这种定义造成死循环，这与官方 LegacyStoryboardDecoder 一致。
      const raw = decodeStoryboardVariables(sourceRaw,variables);
      const line = raw.trim();
      if (!line || line.startsWith('//')) continue;

      // Storyboard Sample events use absolute song time and are independent
      // from Sprite command trees. Keep them beside the visual events so the
      // runtime can schedule them on the same song clock.
      const sample = line.match(/^(?:Sample|5)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*([^,]+?)\s*,\s*(?:"([^"]+)"|'([^']+)'|([^,]+?))(?:\s*,\s*(-?\d+(?:\.\d+)?))?\s*$/i);
      if (sample) {
        const filename = (sample[3] ?? sample[4] ?? sample[5] ?? '').trim();
        if (filename) samples.push({
          time: Number(sample[1]) || 0,
          layer: sample[2].trim(),
          filename: filename.replace(/\\/g, '/'),
          volume: sample[6] === undefined || sample[6] === '' ? 100 : Math.max(0, Math.min(100, Number(sample[6]) || 0)),
        });
        continue;
      }

      // Storyboard 命令必须缩进，并归属于前一个 Sprite / Animation。
      if (/^[\s_]+(?:F|MX?|MY|R|V|S|C|P|L|T)\s*,/i.test(raw) && lastStoryboard) {
        lastStoryboard.commands.push(parseStoryboardCommand(raw));
        continue;
      }

      const sprite = line.match(/^(Sprite|Animation|4|6)\s*,\s*([^,]+)\s*,\s*([^,]+)\s*,\s*["']([^"']+)["']\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)(?:\s*,\s*(\d+))?(?:\s*,\s*(\d+(?:\.\d+)?))?(?:\s*,\s*([^,]+))?/i);
      if (!sprite) continue;

      lastStoryboard = {
        type: ['animation','6'].includes(sprite[1].toLowerCase())?'animation':'sprite',
        layer: ['Background','Fail','Pass','Foreground','Overlay','Video'][sprite[2].trim()]||sprite[2].trim(),
        origin: ['TopLeft','Centre','CentreLeft','TopRight','BottomCentre','TopCentre','Custom','CentreRight','BottomLeft','BottomRight'][sprite[3].trim()]||sprite[3].trim(),
        filename: sprite[4].replace(/\\/g, '/'),
        x: +sprite[5],
        y: +sprite[6],
        // Animation 的附加字段是帧数、帧间隔（毫秒）和循环类型。
        // Sprite 没有这些字段，保持 undefined 以便渲染路径自动回退。
        frameCount: sprite[7] ? Math.max(1, parseInt(sprite[7], 10)) : 0,
        frameDelay: sprite[8] ? Math.max(1, +sprite[8]) : 0,
        loopType: sprite[9] ? sprite[9].trim() : 'LoopForever',
        raw: line,
        commands: [],
      };
      events.push(lastStoryboard);
    }

    events.samples = samples;
    return events;
  }

  /** 把 .osu 文本拆成元数据、TimingPoint、Storyboard 和 HitObject。 */
  // Keep the synchronous public parser for small maps and tests. Large imports
  // consume hit rows immediately, without keeping a second array of raw strings.
  function* scanBeatmap(text, onHit) {
    const meta = {};
    const timing = [];
    const hits = [];
    let section = '';
    let lastStoryboard = null;
    const variables = {};

    let row = 0;
    for (let offset = 0; offset < text.length;) {
      const end = text.indexOf('\n', offset);
      const stop = end < 0 ? text.length : end;
      const raw = text.slice(offset, text.charCodeAt(stop - 1) === 13 ? stop - 1 : stop);
      offset = stop + 1;
      if (onHit && (++row & 2047) === 0) yield offset / text.length;
      const line = raw.trim();
      if (!line) continue;

      if (line[0] === '[' && line.endsWith(']')) {
        section = line.slice(1, -1).trim();
        continue;
      }

      if (section === 'General' || section === 'Metadata' || section === 'Difficulty') {
        const separator = line.indexOf(':');
        if (separator > 0) {
          const key = line.slice(0, separator).trim();
          meta[key] = line.slice(separator + 1).trim();
        }
        continue;
      }

      if (section === 'Variables') {
        const separator = line.indexOf('=');
        if (separator > 0) {
          const key = line.slice(0, separator).trim();
          const value = line.slice(separator + 1).trim();
          variables[key] = value;
          if (!key.startsWith('$')) variables[`$${key}`] = value;
        }
        continue;
      }

      if (section === 'TimingPoints') {
        if (line.startsWith('//') || line[0] === ',') continue;
        const parts = line.split(',');
        if (parts.length >= 8 && Number.isFinite(+parts[0]) && Number.isFinite(+parts[1]) && +parts[1]!==0) {
          timing.push({
            time: +parts[0],
            beatLength: +parts[1],
            uninherited: parts[6].trim() === '1',sampleSet:Number(parts[3])||0,sampleIndex:Number(parts[4])||0,sampleVolume:Number.isFinite(Number(parts[5]))?Number(parts[5]):100,
          });
        }
        continue;
      }

      if (section === 'Events') {
        // Storyboard 命令以空白缩进，归属于它前面的 Sprite / Animation。
        if (/^[\s_]+(?:F|MX?|MY|R|V|S|C|P|L|T)\s*,/i.test(raw) && lastStoryboard) {
          const decoded = decodeStoryboardVariables(raw,variables);
          lastStoryboard.commands.push(parseStoryboardCommand(decoded));
          continue;
        }

        const pause=line.match(/^(?:2|Break)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/i);if(pause)(meta.Breaks||=[]).push({start:Number(pause[1]),end:Number(pause[2])});
        const background = line.match(/^0\s*,\s*\d+\s*,\s*["']([^"']+)["']/);
        if (background) meta.BackgroundFilename = background[1].trim();

        const video = line.match(/^(?:Video|1)\s*,\s*(-?\d+)\s*,\s*["']([^"']+)["']/i);
        if (video) {
          meta.VideoStart = +video[1] || 0;
          meta.VideoFilename = video[2].trim();
        }

        const storyboard = parseStoryboardEvents([raw], variables);
        if (storyboard.samples?.length) (meta.StoryboardSamples ||= []).push(...storyboard.samples);
        if (storyboard.length) {
          lastStoryboard = storyboard[0];
          (meta.StoryboardEvents ||= []).push(lastStoryboard);
        }
        continue;
      }

      if (section === 'HitObjects' && /^\d+,/.test(line)) { if (onHit) onHit(line); else hits.push(line); }
    }

    return { meta, timing, hits };
  }

  function parseBeatmap(text) {
    return scanBeatmap(text).next().value;
  }

  // Prioritised continuations can starve timers for seconds. Periodically
  // rejoin the normal task queue as well, including during CRC validation.
  let nextTurn = 0;
  function yieldToBrowser() {
    const now = performance.now();
    if (now < nextTurn && globalThis.scheduler?.yield) return globalThis.scheduler.yield();
    nextTurn = now + 28;
    return new Promise(resolve => setTimeout(resolve, 0));
  }
  async function parseBeatmapAsync(text, onHit, onProgress) {
    const scan = scanBeatmap(text, onHit);
    let deadline = performance.now() + 8;
    for (let step = scan.next(); ; step = scan.next()) {
      if (step.done) return step.value;
      if (performance.now() < deadline) continue;
      onProgress?.(step.value);
      await yieldToBrowser();
      deadline = performance.now() + 8;
    }
  }

  /** 解析独立 .osb 故事板；其事件会应用到同一谱面包内的所有难度。 */
  function parseStoryboard(text) {
    const lines = text.split(/\r?\n/);
    const start = lines.findIndex(line => /^\s*\[Events\]\s*$/i.test(line));
    const variables = {};
    const storyboardMeta = {};
    let section = '';
    for (const raw of lines) {
      const line = raw.trim();
      if (line.startsWith('[') && line.endsWith(']')) {
        section = line.slice(1, -1).trim().toLowerCase();
        continue;
      }
      if (section === 'general') {
        const separator = line.indexOf(':');
        if (separator > 0) storyboardMeta[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
        continue;
      }
      if (section === 'variables') {
        const separator = line.indexOf('=');
        if (separator > 0) {
          const key = line.slice(0, separator).trim();
          const value = line.slice(separator + 1).trim();
          variables[key] = value;
          if (!key.startsWith('$')) variables[`$${key}`] = value;
        }
      }
    }
    const events = parseStoryboardEvents(start >= 0 ? lines.slice(start + 1) : lines, variables);
    events.storyboardMeta = storyboardMeta;
    events.storyboardSamples = events.samples || [];
    return events;
  }

  /** 在普通 ZIP 尾部寻找 End of Central Directory。ZIP64 不在此范围内。 */
  function findEndOfCentralDirectory(view) {
    const size = view.byteLength;
    if (size < 22) return -1;
    const minimumOffset = Math.max(0, size - 65557);

    for (let offset = size - 22; offset >= minimumOffset; offset--) {
      if (view.getUint32(offset, true) !== 0x06054b50) continue;
      const commentLength = view.getUint16(offset + 20, true);
      if (offset + 22 + commentLength === size) return offset;
    }
    return -1;
  }

  function zipView(buffer) {
    if (buffer instanceof DataView) return buffer;
    if (ArrayBuffer.isView(buffer)) {
      return new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    }
    if (buffer instanceof ArrayBuffer) return new DataView(buffer);
    throw new TypeError('ZIP 数据必须是 ArrayBuffer 或 TypedArray');
  }

  function zipError(message) {
    return new Error(`ZIP 结构无效：${message}`);
  }

  /** 读取 .osz / .osk 的中央目录，不在这里解压实际文件内容。 */
  function readZipMeta(buffer) {
    const view = zipView(buffer);
    const directoryEnd = findEndOfCentralDirectory(view);
    if (directoryEnd < 0) throw zipError('缺少结束记录，请检查 .osz 或 .osk 文件是否完整');

    const diskNumber = view.getUint16(directoryEnd + 4, true);
    const directoryDisk = view.getUint16(directoryEnd + 6, true);
    const entriesOnDisk = view.getUint16(directoryEnd + 8, true);
    const entryCount = view.getUint16(directoryEnd + 10, true);
    const directorySize = view.getUint32(directoryEnd + 12, true);
    const directoryOffset = view.getUint32(directoryEnd + 16, true);
    if (entriesOnDisk === 0xffff || entryCount === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
      throw new Error('不支持 ZIP64 压缩包');
    }
    if (diskNumber !== 0 || directoryDisk !== 0) {
      throw new Error('不支持分卷压缩包');
    }
    if (entriesOnDisk !== entryCount) throw zipError('中央目录条目数量不一致');
    if (directoryOffset > directoryEnd || directorySize > directoryEnd - directoryOffset) {
      throw zipError('中央目录越界');
    }
    if (directoryOffset + directorySize !== directoryEnd) {
      throw zipError('中央目录长度与结束记录不一致');
    }
    const entries = [];
    const decoder = new TextDecoder();
    let position = directoryOffset;
    const directoryLimit = directoryOffset + directorySize;

    for (let index = 0; index < entryCount; index++) {
      if (position + 46 > directoryLimit || view.getUint32(position, true) !== 0x02014b50) {
        throw zipError(`中央目录条目 ${index + 1} 损坏或缺失`);
      }
      const method = view.getUint16(position + 10, true);
      const flags = view.getUint16(position + 8, true);
      const crc32 = view.getUint32(position + 16, true);
      const compressedSize = view.getUint32(position + 20, true);
      const uncompressedSize = view.getUint32(position + 24, true);
      const nameLength = view.getUint16(position + 28, true);
      const extraLength = view.getUint16(position + 30, true);
      const commentLength = view.getUint16(position + 32, true);
      const diskStart = view.getUint16(position + 34, true);
      const localOffset = view.getUint32(position + 42, true);
      if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff || diskStart === 0xffff) {
        throw new Error('不支持 ZIP64 条目');
      }
      if (diskStart !== 0) throw new Error('不支持分卷压缩包');
      const recordSize = 46 + nameLength + extraLength + commentLength;
      if (recordSize > directoryLimit - position) {
        throw zipError(`中央目录条目 ${index + 1} 越界`);
      }
      const name = decoder.decode(
        new Uint8Array(view.buffer, view.byteOffset + position + 46, nameLength),
      );

      entries.push({
        name,
        flags,
        method,
        crc32,
        csize: compressedSize,
        usize: uncompressedSize,
        local: localOffset,
      });
      position += recordSize;
    }

    if (position !== directoryLimit) throw zipError('中央目录包含未声明的尾部数据');

    // 中央目录的排列不一定与文件顺序一致。按物理偏移确定读取上界，
    // 避免尺寸损坏时把下一个文件头或目录当成资源内容。
    let limit = directoryOffset;
    for (const entry of entries.slice().sort((a,b) => b.local - a.local)) {
      if (entry.local + 30 > limit) throw zipError(`条目“${entry.name}”局部文件头越界`);
      entry.limit = limit;
      limit = entry.local;
    }
    return { view, entries };
  }

  // 大型背景视频和音乐也会校验，逐字节查表以减少主线程占用。
  const crcTable = Uint32Array.from({length:256}, (_, value) => {
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
    return value;
  });

  async function crc32(bytes) {
    let crc = 0xffffffff;
    for (let start = 0; start < bytes.length; start += 2 ** 21) {
      const stop = Math.min(bytes.length, start + 2 ** 21);
      for (let i = start; i < stop; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255];
      if (stop < bytes.length) await yieldToBrowser();
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  /** 解压一个中央目录条目；osu! 常见的 Store 与 Deflate 均受支持。 */
  async function readEntry(view, entry) {
    view = zipView(view);
    const label = `条目“${entry?.name || '?'}”`;
    const limit = Math.min(entry?.limit ?? view.byteLength, view.byteLength);
    if (!entry || !Number.isInteger(limit) || !Number.isInteger(entry.local) || entry.local < 0 || entry.local + 30 > limit) {
      throw zipError(label + '局部文件头越界');
    }
    if (view.getUint32(entry.local, true) !== 0x04034b50) {
      throw zipError(label + '局部文件头损坏');
    }
    const localFlags = view.getUint16(entry.local + 6, true);
    if ((entry.flags | localFlags) & 1) throw new Error('不支持加密的 ZIP ' + label);
    if (view.getUint16(entry.local + 8, true) !== entry.method) throw zipError(label + '压缩方式不一致');
    const nameLength = view.getUint16(entry.local + 26, true);
    const extraLength = view.getUint16(entry.local + 28, true);
    const start = entry.local + 30 + nameLength + extraLength;
    if (!Number.isInteger(entry.csize) || entry.csize < 0 || entry.csize > limit - start) {
      throw zipError(label + '数据越界');
    }
    if (!Number.isInteger(entry.usize) || entry.usize < 0) throw zipError(label + '解压大小无效');
    // 流式打包时 bit 3 表示大小和 CRC 可写在数据描述符中，局部头通常填零。
    // 始终按中央目录划定实际内容，并用解压结果复核大小和 CRC。
    if (!((entry.flags | localFlags) & 8)) {
      const csize = view.getUint32(entry.local + 18, true);
      const usize = view.getUint32(entry.local + 22, true);
      if (csize !== 0xffffffff && csize !== entry.csize) throw zipError(label + '压缩大小不一致');
      if (usize !== 0xffffffff && usize !== entry.usize) throw zipError(label + '解压大小不一致');
      if (view.getUint32(entry.local + 14, true) !== entry.crc32) throw zipError(label + '局部头校验和不一致');
    }
    const compressed = new Uint8Array(view.buffer, view.byteOffset + start, entry.csize);

    let result;
    if (entry.method === 0) {
      if (entry.csize !== entry.usize) throw zipError(label + '解压大小不一致');
      result = new Uint8Array(compressed);
    } else if (entry.method === 8) {
      try {
        let remaining = entry.usize;
        const decoded = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        if (remaining >= 256 * 1024 && remaining <= 48 * 1024 * 1024) {
          // Avoid the transform/Response copy for ordinary large charts.
          // Cap allocation even when a ZIP reports an implausible size.
          const reader = decoded.getReader();
          result = new Uint8Array(remaining);
          let offset = 0, deadline = performance.now() + 8;
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value.length > result.length - offset) throw new Error('解压大小不一致，已超过目录声明值');
              result.set(value, offset);
              offset += value.length;
              if (performance.now() >= deadline) {
                await yieldToBrowser();
                deadline = performance.now() + 8;
              }
            }
          } catch (error) {
            try { await reader.cancel(); } catch {}
            throw error;
          } finally {
            reader.releaseLock();
          }
          if (offset !== entry.usize) throw new Error('解压大小不一致');
        } else {
          const stream = decoded.pipeThrough(new TransformStream({
            transform(chunk, controller) {
              remaining -= chunk.byteLength;
              if (remaining < 0) throw new Error('解压大小不一致，已超过目录声明值');
              controller.enqueue(chunk);
            },
          }));
          result = new Uint8Array(await new Response(stream).arrayBuffer());
        }
      } catch (error) {
        throw new Error(`ZIP ${label}解压失败：${error?.message || error}`);
      }
    } else {
      throw new Error(`ZIP ${label}不支持的压缩方式：${entry.method}`);
    }
    if (result.byteLength !== entry.usize) throw zipError(label + '解压大小不一致');
    if (await crc32(result) !== entry.crc32) throw zipError(label + '校验和不一致');
    return result;
  }

  window.ManiaBeatmapIO = Object.freeze({ parseBeatmap, parseBeatmapAsync, yieldToBrowser, parseStoryboard, readZipMeta, readEntry });
})();
