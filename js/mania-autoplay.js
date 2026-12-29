// MANIA PLAYER 的 AutoPlay 回放帧与检查点工具。
//
// 回放帧行为参考 ppy/osu 的 ManiaAutoGenerator：普通 Note 在按下 20ms
// 后松开，正常 Hold 在尾部松开，同轨下一物件过近时在两者之间松开。
// 本模块只处理数据，不读取 DOM，也不直接修改分数或判定。
(() => {
  'use strict';

  const TAP_RELEASE_DELAY = 20;
  const SHORT_HOLD_RELEASE_DELAY = 1;

  const JUDGEMENTS = Object.freeze([
    null,
    Object.freeze({ name: 'PERFECT', value: 320 }),
    Object.freeze({ name: 'GREAT', value: 300 }),
    Object.freeze({ name: 'GOOD', value: 200 }),
    Object.freeze({ name: 'OK', value: 100 }),
    Object.freeze({ name: 'MEH', value: 50 }),
    Object.freeze({ name: 'MISS', value: 0 }),
  ]);

  const judgementCode = judgement => {
    if (!judgement) return 0;
    if (judgement.name === 'PERFECT') return 1;
    if (judgement.name === 'MISS') return 6;
    const index = JUDGEMENTS.findIndex(item => item?.name === judgement.name);
    return Math.max(0, index);
  };

  /** 按官方 Auto 的按键状态生成顺序建立回放帧。 */
  function buildAutoPlayFrames(notes, keyCount) {
    const nextInLane = Array(keyCount).fill(null);
    const nextForNote = new Map();
    const actionPoints = [];
    let sequence = 0;

    for (let index = notes.length - 1; index >= 0; index--) {
      const note = notes[index];
      nextForNote.set(note, nextInLane[note.lane]);
      nextInLane[note.lane] = note;
    }

    for (const note of notes) {
      const endTime = note.hold ? note.endTime : note.time;
      const nextNote = nextForNote.get(note);
      let releaseTime;

      if (note.hold && note.endTime > note.time) {
        releaseTime = note.endTime;
      } else {
        const delay = note.hold ? SHORT_HOLD_RELEASE_DELAY : TAP_RELEASE_DELAY;
        const hasRoomForDelay = !nextNote || nextNote.time > endTime + delay;
        releaseTime = endTime + (hasRoomForDelay ? delay : (nextNote.time - endTime) * 0.9);
      }

      actionPoints.push({ time: note.time, lane: note.lane, pressed: true, sequence: sequence++ });
      actionPoints.push({ time: releaseTime, lane: note.lane, pressed: false, sequence: sequence++ });
    }

    actionPoints.sort((a, b) => a.time - b.time || a.sequence - b.sequence);

    const frames = [];
    const pressedLanes = new Set();
    const changed = new Set();
    for (let index = 0; index < actionPoints.length;) {
      const time = actionPoints[index].time;
      changed.clear();
      while (index < actionPoints.length && actionPoints[index].time === time) {
        const point = actionPoints[index++];
        // 长条尾部可与同轨下一个音符同刻。先提交松开帧，否则两次变化相互抵消。
        if (changed.has(point.lane)) {
          frames.push({ time, pressed: new Set(pressedLanes) });
          changed.clear();
        }
        changed.add(point.lane);
        if (point.pressed) pressedLanes.add(point.lane);
        else pressedLanes.delete(point.lane);
      }
      frames.push({ time, pressed: new Set(pressedLanes) });
    }

    return frames;
  }

  // 每块储存帧时刻和按下的轨道序列。0 表示结尾，1–18 表示轨道号 + 1。
  // .at() 只解码实际读取的一帧，整首曲子不持有逐帧 Set 或全局状态缓存。
  function createFrameBuffer(keyCount) {
    const blockSize = 8192;
    const blocks = [];
    let length = 0;

    function append(time, pressed) {
      const index = length % blockSize;
      if (!index) blocks.push({
        times: new Float64Array(blockSize),
        lanes: new Uint8Array(blockSize * keyCount),
      });
      const block = blocks[blocks.length - 1];
      block.times[index] = time;
      let position = index * keyCount;
      for (const lane of pressed) block.lanes[position++] = lane + 1;
      length++;
    }

    function timeAt(index) {
      if (index < 0) index += length;
      if (!Number.isInteger(index) || index < 0 || index >= length) return undefined;
      return blocks[Math.floor(index / blockSize)].times[index % blockSize];
    }

    function at(index) {
      if (index < 0) index += length;
      if (!Number.isInteger(index) || index < 0 || index >= length) return undefined;
      const block = blocks[Math.floor(index / blockSize)];
      const slot = index % blockSize;
      const start = slot * keyCount;
      const pressed = new Set();
      for (let i = start; i < start + keyCount && block.lanes[i]; i++) pressed.add(block.lanes[i] - 1);
      return { time: block.times[slot], pressed };
    }

    function maskAt(index) {
      const block = blocks[Math.floor(index / blockSize)];
      const start = index % blockSize * keyCount;
      let mask = 0;
      for (let i = start; i < start + keyCount && block.lanes[i]; i++) {
        mask |= 1 << (block.lanes[i] - 1);
      }
      return mask;
    }

    return { append, finish: () => Object.freeze({ length, at, timeAt, maskAt }) };
  }

  /** 输入已按时间排序且由判定队列写入 nextLaneTime，按原动作顺序合并按下与松开。 */
  async function buildLargeAutoPlayFrames(notes, keyCount, onProgress) {
    if (!Number.isInteger(keyCount) || keyCount < 1 || keyCount > 18) throw new RangeError('AutoPlay 键数超出范围');
    const frames = createFrameBuffer(keyCount);
    // 按下事件本身有序。松开事件用最小堆，键为 (松开时间, 原音符下标)。
    // 最坏情形所有长条同时悬挂，每个待松开的音符仍只占 12 字节。
    const times = new Float64Array(notes.length);
    const ids = new Uint32Array(notes.length);
    let pending = 0;

    function before(t1, i1, t2, i2) {
      return t1 < t2 || (t1 === t2 && i1 < i2);
    }

    function enqueue(time, id) {
      let slot = pending++;
      while (slot) {
        const parent = (slot - 1) >>> 1;
        if (!before(time, id, times[parent], ids[parent])) break;
        times[slot] = times[parent];
        ids[slot] = ids[parent];
        slot = parent;
      }
      times[slot] = time;
      ids[slot] = id;
    }

    function dequeue() {
      if (!--pending) return;
      const time = times[pending], id = ids[pending];
      let slot = 0;
      while (slot * 2 + 1 < pending) {
        let child = slot * 2 + 1;
        const right = child + 1;
        if (right < pending && before(times[right], ids[right], times[child], ids[child])) child = right;
        if (!before(times[child], ids[child], time, id)) break;
        times[slot] = times[child];
        ids[slot] = ids[child];
        slot = child;
      }
      times[slot] = time;
      ids[slot] = id;
    }

    const pressed = new Set();
    let head = 0, changed = 0, lastTime;
    let deadline = performance.now() + 8;
    const total = notes.length * 2;
    for (let done = 0; done < total; done++) {
      if ((done & 1023) === 0 && performance.now() >= deadline) {
        onProgress?.(done / total);
        if (window.ManiaBeatmapIO?.yieldToBrowser) await window.ManiaBeatmapIO.yieldToBrowser();
        else if (globalThis.scheduler?.yield) await globalThis.scheduler.yield();
        else await new Promise(resolve => setTimeout(resolve, 0));
        deadline = performance.now() + 8;
      }

      // 同一时刻，已入堆的松开一定来自更早的音符，应先于未读的按下。
      const release = pending > 0 && (head === notes.length || times[0] <= notes[head].time);
      const note = notes[release ? ids[0] : head];
      const time = release ? times[0] : note.time;
      const bit = 1 << note.lane;
      if (changed && (time !== lastTime || (changed & bit))) {
        frames.append(lastTime, pressed);
        changed = 0;
      }
      changed |= bit;
      lastTime = time;

      if (release) {
        dequeue();
        pressed.delete(note.lane);
      } else {
        pressed.add(note.lane);
        const end = note.hold ? note.endTime : time;
        const delay = note.hold ? SHORT_HOLD_RELEASE_DELAY : TAP_RELEASE_DELAY;
        const next = note.nextLaneTime ?? Infinity;
        const releaseTime = note.hold && end > time ? end
          : end + (next > end + delay ? delay : (next - end) * 0.9);
        enqueue(releaseTime, head++);
      }
    }
    if (changed) frames.append(lastTime, pressed);
    onProgress?.(1);
    return frames.finish();
  }


  /**
   * 将每个 Note 的可变生命周期压缩到 TypedArray。
   * 一个检查点每个 Note 只占少量字节，避免保存整份对象图。
   */
  function captureNoteStates(notes, pendingHoldTails, autoPlayHolds, holdCount) {
    // In large sessions the immutable hold flags and total part count are
    // known. A tap needs just its three state bits and a judgement code.
    const compact = Number.isInteger(holdCount) && holdCount >= 0 && holdCount <= notes.length;
    const slots = compact ? holdCount : notes.length;
    const flags = new Uint8Array(notes.length);
    const headJudges = new Uint8Array(slots);
    const tailJudges = new Uint8Array(slots);
    const headErrors = new Float64Array(slots);
    let slot = 0;

    for (let index = 0; index < notes.length; index++) {
      const note = notes[index];
      let value = 0;
      if (note.headHit) value |= 1;
      if (note.headJudged) value |= 2;
      if (note.judged) value |= 4;
      if (compact && !note.hold) {
        flags[index] = value | (judgementCode(note.headJudge) << 3);
        continue;
      }
      if (note.holdBroken) value |= 8;
      if (note.holding) value |= 16;
      if (pendingHoldTails.has(note)) value |= 32;
      if (autoPlayHolds.has(note)) value |= 64;
      flags[index] = value;
      headJudges[slot] = judgementCode(note.headJudge);
      tailJudges[slot] = judgementCode(note.tailJudge);
      headErrors[slot++] = Number.isFinite(Number(note.headError)) ? Number(note.headError) : 0;
    }
    if (slot !== slots) throw new Error('AutoPlay 长条计数与实际音符不符');
    return { flags, headJudges, tailJudges, headErrors, compact };
  }

  /** 恢复 Note 生命周期，并返回需要重建的 Hold 集合。 */
  function restoreNoteStates(notes, state) {
    if (!state || state.flags.length !== notes.length) {
      throw new Error('AutoPlay 检查点与当前谱面不匹配');
    }

    const activeHolds = [];
    const pendingHoldTails = [];
    const autoPlayHolds = [];
    let slot = 0;

    for (let index = 0; index < notes.length; index++) {
      const note = notes[index];
      const flags = state.flags[index];
      note.headHit = Boolean(flags & 1);
      note.headJudged = Boolean(flags & 2);
      note.judged = Boolean(flags & 4);
      if (state.compact && !note.hold) {
        note.headJudge = JUDGEMENTS[flags >>> 3] || null;
        note.headOffset = null;
        continue;
      }
      note.holdBroken = Boolean(flags & 8);
      note.holding = Boolean(flags & 16);
      note.headJudge = JUDGEMENTS[state.headJudges[slot]] || null;
      note.tailJudge = JUDGEMENTS[state.tailJudges[slot]] || null;
      note.headError = state.headErrors[slot++];
      if (note.holding) activeHolds.push(note);
      if (flags & 32) pendingHoldTails.push(note);
      if (flags & 64) autoPlayHolds.push(note);
    }

    return { activeHolds, pendingHoldTails, autoPlayHolds };
  }

  /**
   * 保存少量按时间排序的检查点。达到上限时移除最密集的一项，保留首尾
   * 和分布较远的检查点，避免长谱面反复拖动导致内存持续增长。
   */
  function createCheckpointStore(limit = 16) {
    const checkpoints = [];

    function add(checkpoint) {
      const duplicate = checkpoints.findIndex(item => item.frameIndex === checkpoint.frameIndex);
      if (duplicate >= 0) checkpoints[duplicate] = checkpoint;
      else checkpoints.push(checkpoint);
      checkpoints.sort((a, b) => a.time - b.time || a.frameIndex - b.frameIndex);

      while (checkpoints.length > Math.max(2, limit)) {
        let removeIndex = 1;
        let smallestSpan = Infinity;
        for (let index = 1; index < checkpoints.length - 1; index++) {
          const span = checkpoints[index + 1].frameIndex - checkpoints[index - 1].frameIndex;
          if (span < smallestSpan) {
            smallestSpan = span;
            removeIndex = index;
          }
        }
        checkpoints.splice(removeIndex, 1);
      }
    }

    function findAtOrBefore(time) {
      let low = 0;
      let high = checkpoints.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (checkpoints[middle].time <= time) low = middle + 1;
        else high = middle;
      }
      return checkpoints[Math.max(0, low - 1)] || null;
    }

    return Object.freeze({
      add,
      findAtOrBefore,
      clear: () => { checkpoints.length = 0; },
      size: () => checkpoints.length,
    });
  }

  window.ManiaAutoPlay = Object.freeze({
    TAP_RELEASE_DELAY,
    SHORT_HOLD_RELEASE_DELAY,
    buildAutoPlayFrames,
    buildLargeAutoPlayFrames,
    captureNoteStates,
    restoreNoteStates,
    createCheckpointStore,
  });
})();
