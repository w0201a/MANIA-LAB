// MANIA PLAYER 的击打偏差与完成度统计。
//
// 参考 ppy/osu@48c4800 的 HitEventExtensions：
// - 只有有效命中参与偏差统计，MISS 不参与；
// - UR 使用 Welford 在线算法，并将谱面时间偏差除以 GameplayRate；
// - 平均与中位偏差保留谱面时间轴的原始 TimeOffset。
(() => {
  'use strict';

  function createTimingState(gameplayRate = 1) {
    return {
      gameplayRate: Math.max(0.01, Number(gameplayRate) || 1),
      offsets: [],
      eventCount: 0,
      realTimeMean: 0,
      realTimeSumOfSquares: 0,
    };
  }

  /** 记录一次有效命中的谱面时间偏差，单位为毫秒。 */
  function recordHitOffset(state, offsetMs) {
    const offset = Number(offsetMs);
    if (!Number.isFinite(offset)) return state;

    state.offsets.push(offset);
    state.eventCount++;

    const realTimeOffset = offset / state.gameplayRate;
    const difference = realTimeOffset - state.realTimeMean;
    state.realTimeMean += difference / state.eventCount;
    state.realTimeSumOfSquares += difference * (realTimeOffset - state.realTimeMean);
    return state;
  }

  function unstableRate(state) {
    if (state.eventCount === 0) return 0;
    return 10 * Math.sqrt(state.realTimeSumOfSquares / state.eventCount);
  }

  function median(values) {
    if (!values.length) return null;
    const sorted = [...values].sort((left, right) => left - right);
    const centre = Math.floor(sorted.length / 2);
    return sorted.length % 2
      ? sorted[centre]
      : (sorted[centre - 1] + sorted[centre]) / 2;
  }

  function summary(state) {
    const offsets = state.offsets;
    const averageOffsetMs = offsets.length
      ? offsets.reduce((sum, value) => sum + value, 0) / offsets.length
      : null;
    let early=null,late=null;
    for(const value of offsets){if(value<0)early=early===null?value:Math.min(early,value);if(value>0)late=late===null?value:Math.max(late,value);}

    return {
      eventCount: state.eventCount,
      unstableRate: unstableRate(state),
      averageOffsetMs,
      medianOffsetMs: median(offsets),
      maximumEarlyOffsetMs: early,
      maximumLateOffsetMs: late,
    };
  }

  function completionRate(judgedParts, totalParts) {
    const total = Math.max(0, Number(totalParts) || 0);
    if (total === 0) return 0;
    return Math.max(0, Math.min(1, (Number(judgedParts) || 0) / total));
  }

  /** 兼容原调试接口：返回已经换算到真实时间的偏差列表。 */
  function realTimeOffsets(state) {
    return state.offsets.map(offset => offset / state.gameplayRate);
  }

  function snapshot(state) {
    return {
      gameplayRate: state.gameplayRate,
      offsets: Float64Array.from(state.offsets),
      eventCount: state.eventCount,
      realTimeMean: state.realTimeMean,
      realTimeSumOfSquares: state.realTimeSumOfSquares,
    };
  }

  function restore(savedState) {
    const state = createTimingState(savedState.gameplayRate);
    state.offsets = Array.from(savedState.offsets || []);
    state.eventCount = Number(savedState.eventCount) || 0;
    state.realTimeMean = Number(savedState.realTimeMean) || 0;
    state.realTimeSumOfSquares = Number(savedState.realTimeSumOfSquares) || 0;
    return state;
  }

  function selfTest() {
    const base = createTimingState(1);
    [-10, 0, 10].forEach(offset => recordHitOffset(base, offset));
    const baseSummary = summary(base);

    const doubleTime = createTimingState(2);
    [-10, 0, 10].forEach(offset => recordHitOffset(doubleTime, offset));
    const doubleTimeSummary = summary(doubleTime);

    const restored = restore(snapshot(base));
    const checks = [
      Math.abs(baseSummary.unstableRate - 10 * Math.sqrt(200 / 3)) < 1e-12,
      Math.abs(doubleTimeSummary.unstableRate - baseSummary.unstableRate / 2) < 1e-12,
      baseSummary.averageOffsetMs === 0,
      baseSummary.medianOffsetMs === 0,
      baseSummary.maximumEarlyOffsetMs === -10,
      baseSummary.maximumLateOffsetMs === 10,
      completionRate(3, 4) === 0.75,
      JSON.stringify(summary(restored)) === JSON.stringify(baseSummary),
    ];

    return { passed: checks.every(Boolean), checks };
  }

  window.ManiaStatistics = Object.freeze({
    createTimingState,
    recordHitOffset,
    unstableRate,
    summary,
    completionRate,
    realTimeOffsets,
    snapshot,
    restore,
    selfTest,
  });
})();
