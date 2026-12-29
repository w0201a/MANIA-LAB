// 手动输入在这里转换为谱面毫秒。回放保存转换后的值，播放时直接消费。
(() => {
  'use strict';

  // Each distribution is fixed in size. Only counts are retained, no key names,
  // per-note history or wall-clock dates. Percentiles are read at results time.
  function distribution() {
    const bins = new Uint32Array(10001); // 0.1 ms up to 1 s
    let count = 0, max = 0;
    function add(ms) {
      if (!(ms >= 0) || !Number.isFinite(ms)) return;
      bins[Math.min(10000, Math.round(ms * 10))]++;
      count++;
      max = Math.max(max, ms);
    }
    function percentile(p) {
      if (!count) return null;
      let left = Math.ceil(p * count);
      for (let i = 0; i < bins.length; i++) {
        left -= bins[i];
        if (left <= 0) return i / 10;
      }
    }
    return {
      add, clear() { bins.fill(0); count = max = 0; },
      read: () => ({ count, median: percentile(.5), p95: percentile(.95), max: count ? max : null })
    };
  }

  function eventTime(event) {
    const t = Number(event?.timeStamp);
    return t > 1e12 ? t - performance.timeOrigin : t;
  }

  function createTimeline() {
    let rate = 1, offset = 0, lastEdge = -Infinity, delay = 0;
    let frameSong = 0, committed = -Infinity, guard = 16, boundary = -Infinity;
    let reserve = 16;
    let stamp = NaN, pendingCount = 0, invalid = 0, protectedFrames = 0;
    const keyboard = distribution(), pointer = distribution();
    const input = distribution(), processing = distribution(), audio = distribution(), visual = distribution();
    const pending = new Float64Array(256);
    const corrected = song => song - offset * rate;
    function rebase(song) {
      // A pause, jump or restart must not look like a slow frame. An event
      // queued before the new clock segment cannot be mapped onto this one.
      boundary = performance.now();
      frameSong = song;
      guard = 16;
      pendingCount = 0;
      stamp = NaN;
      lastEdge = Math.max(lastEdge, corrected(song));
      committed = lastEdge;
    }
    function start(song, speed, compensation, hasTouch = false) {
      rate = speed;
      offset = compensation;
      // Protect the first touch before any delivery samples exist. No input waits here.
      reserve = hasTouch ? 34 : 16;
      lastEdge = -Infinity;
      delay = invalid = protectedFrames = 0;
      keyboard.clear(); pointer.clear(); input.clear(); processing.clear(); audio.clear(); visual.clear();
      rebase(song);
      return lastEdge;
    }
    function sample(song, event, now = performance.now()) {
      const t = eventTime(event);
      const valid = t > 0 && t <= now && now - t <= 1000;
      delay = valid ? now - t : 0;
      return corrected(song) - delay * rate;
    }
    function edge(song, event, received) {
      const now = performance.now();
      const t = eventTime(event);
      stamp = t > 0 && t >= boundary && t <= now && now - t <= 1000 ? t : NaN;
      delay = Number.isFinite(stamp) ? now - stamp : 0;
      if (Number.isFinite(stamp)) {
        const arrival = Math.max(0, (received ?? now) - stamp);
        // Follow recent touch queueing, decay isolated spikes and switch back on keyboard input.
        reserve = event.pointerType === 'touch' || event.pointerType === 'pen'
          ? Math.min(80, Math.max(34, reserve - 4, arrival + 4)) : 16;
        input.add(arrival);
        (event.pointerId == null ? keyboard : pointer).add(arrival);
        if (pendingCount < pending.length) pending[pendingCount++] = stamp;
      } else if (event) invalid++;
      // 和弦可以同刻。不同设备先后送达时，录制与判定都使用同一条有序时间轴。
      lastEdge = Math.max(lastEdge, corrected(song) - delay * rate);
      return lastEdge;
    }
    function expiry(song) {
      // Only hold back automatic expiry. A real down/up still judges immediately
      // at its timestamp, including the unchanged upper bound of MEH.
      const elapsed = (song - frameSong) / rate;
      guard = Math.min(80, Math.max(reserve, elapsed));
      if (elapsed > 20) protectedFrames++;
      frameSong = song;
      committed = Math.max(committed, lastEdge, corrected(song) - guard * rate);
      return committed;
    }
    function submittedSound() {
      if (Number.isFinite(stamp)) audio.add(performance.now() - stamp);
    }
    function submittedFrame() {
      if (!pendingCount) return;
      const now = performance.now();
      for (let i = 0; i < pendingCount; i++) visual.add(now - pending[i]);
      pendingCount = 0;
    }
    return {
      start, rebase, sample, edge, corrected, expiry, submittedSound, submittedFrame,
      // Only an irreversible automatic judgement limits replay time. Ordinary
      // render ticks must never move a queued press or release forward.
      commitExpiry() { lastEdge = Math.max(lastEdge, committed); },
      discardQueued() { boundary = performance.now(); },
      predatesSegment(event) {
        const t = eventTime(event);
        return t > 0 && t < boundary;
      },
      processed: received => processing.add(performance.now() - received),
      report: () => ({ input: input.read(), keyboard: keyboard.read(), pointer: pointer.read(),
        processing: processing.read(), audio: audio.read(),
        visual: visual.read(), invalid, protectedFrames }),
      snapshot: () => ({ offset, delay, rate, lastEdge, guard, committed })
    };
  }

  // 各个物理来源独立持有轨道，同一轨道只向游戏发送第一下按键和最后一次松键。
  function createLaneInput(press, release) {
    const sources = new Map(), counts = new Map();
    function down(source, lane, event, received) {
      if (sources.has(source)) return;
      const t = eventTime(event);
      sources.set(source, {lane, since: t > 0 && t <= received ? t : 0});
      const count = counts.get(lane) || 0;
      counts.set(lane, count + 1);
      if (!count) press(lane, event, received);
    }
    function up(source, event, received) {
      const held = sources.get(source);
      if (!held) return;
      // A delayed release can belong to the previous use of the same key or pointer.
      // Equal timestamps are possible for a fast tap on a coarse browser clock.
      const t = eventTime(event);
      if (t > 0 && t < held.since) return;
      const lane = held.lane;
      sources.delete(source);
      const count = counts.get(lane) - 1;
      if (count) counts.set(lane, count);
      else {
        counts.delete(lane);
        release(lane, event, received);
      }
    }
    function clear() {
      sources.clear();
      counts.clear();
    }
    return { down, up, clear };
  }

  window.ManiaInput = Object.freeze({ createTimeline, createLaneInput });
})();
