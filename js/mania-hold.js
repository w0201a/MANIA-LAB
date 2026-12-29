// MANIA PLAYER 的 Hold Note 无状态判定规则。
//
// 参考 ppy/osu：
// - TailNote.RELEASE_WINDOW_LENIENCE
// - DrawableHoldNote / DrawableHoldNoteTail
//
// 这个模块只根据传入的时间和状态返回结果，不读取 DOM，也不修改游戏状态。
(() => {
  'use strict';

  /**
   * osu!mania 为 Hold 尾部提供固定的 1.5 倍释放宽限。
   * 这个宽限属于 TailNote，本身不依赖 ScoreV2 是否开启。
   */
  const RELEASE_WINDOW_LENIENCE = 1.5;

  const MISS = Object.freeze({ name: 'MISS', value: 0 });
  const MEH = Object.freeze({ name: 'MEH', value: 50 });

  /** 返回应用尾部释放宽限后的新判定窗口。 */
  function tailWindows(windows) {
    return {
      perfect: windows.perfect * RELEASE_WINDOW_LENIENCE,
      great: windows.great * RELEASE_WINDOW_LENIENCE,
      good: windows.good * RELEASE_WINDOW_LENIENCE,
      ok: windows.ok * RELEASE_WINDOW_LENIENCE,
      meh: windows.meh * RELEASE_WINDOW_LENIENCE,
      miss: windows.miss * RELEASE_WINDOW_LENIENCE,
    };
  }

  /** Hold 尾部仍在可以接受释放输入的时间范围内。 */
  function canReleaseTail(now, endTime, windows) {
    return Math.abs(now - endTime) <= windows.miss * RELEASE_WINDOW_LENIENCE;
  }

  /** Hold 尾部已经超过最低成功判定的最晚释放时刻，应由游戏循环结算为 MISS。 */
  function isTailOverdue(now, endTime, windows) {
    return now - endTime > windows.meh * RELEASE_WINDOW_LENIENCE;
  }

  /**
   * 是否可以重新按住旧 Hold。
   *
   * OrderedHitPolicy 不允许旧物件的输入范围越过同轨下一物件的开始时间。
   * 因此除了尾部不能超时，还必须早于下一枚物件的 StartTime。
   */
  function canResumeHold(now, endTime, windows, nextStartTime = Infinity) {
    return !isTailOverdue(now, endTime, windows) && now < nextStartTime;
  }

  /**
   * 计算 Hold 尾部判定。
   *
   * judgeDelta 使用与普通 Note 相同的毫秒判定函数。若头部没有命中或
   * Hold 身体曾经断开，官方会把本来高于 MEH 的尾部结果限制为 MEH。
   * 完全没有在尾部释放时保持按键，则尾部必须是 MISS，而不是 MEH。
   */
  function judgeTail({
    releaseTime,
    endTime,
    windows,
    judgeDelta,
    headHit,
    holdBroken,
    releasedWhileHolding,
  }) {
    if (!releasedWhileHolding) return MISS;

    const result = judgeDelta(releaseTime - endTime, tailWindows(windows)) || MISS;
    const mustCapToMeh = !headHit || holdBroken;

    if (mustCapToMeh && result.value > MEH.value) return MEH;
    return result;
  }

  window.ManiaHoldRules = Object.freeze({
    RELEASE_WINDOW_LENIENCE,
    tailWindows,
    canReleaseTail,
    isTailOverdue,
    canResumeHold,
    judgeTail,
  });
})();
