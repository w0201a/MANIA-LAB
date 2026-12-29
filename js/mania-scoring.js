// MANIA PLAYER 的标准化计分状态。
//
// 公式对照 ppy/osu@48c4800 的 ManiaScoreProcessor 与 ScoreProcessor：
// - 总分由 15% 连击表现和 85% 准确率表现组成；
// - 满分为 1,000,000，再应用 Mod 分数倍率；
// - Hold 的头和尾是两个普通计分判定，Hold 身体只可能打断连击；
// - ScoreV2 Mod 不切换计分公式，只由判定模块改变判定窗口。
(() => {
  'use strict';

  const MAX_SCORE = 1_000_000;
  const COMBO_SCORE_PORTION = 150_000;
  const ACCURACY_SCORE_PORTION = 850_000;
  const COMBO_LOG_BASE = 4;
  const MAX_COMBO_WEIGHT = Math.log(400) / Math.log(COMBO_LOG_BASE);

  // 计分先写入纯数据状态，再由主运行时同步 HUD；这样 Seek 检查点和回放
  // 可以恢复同一状态而不会依赖页面显示内容。

  // ManiaScoreProcessor 会让 PERFECT(MAX) 的准确率权重略高于 GREAT(300)。
  const ACCURACY_VALUES = Object.freeze({
    PERFECT: 305,
    GREAT: 300,
    GOOD: 200,
    OK: 100,
    MEH: 50,
    MISS: 0,
  });

  // 连击部分中 PERFECT 和 GREAT 的基础值相同。
  const COMBO_VALUES = Object.freeze({
    PERFECT: 300,
    GREAT: 300,
    GOOD: 200,
    OK: 100,
    MEH: 50,
    MISS: 0,
  });

  const COUNT_KEYS = Object.freeze({
    PERFECT: 'perfect',
    GREAT: 'great',
    GOOD: 'good',
    OK: 'ok',
    MEH: 'meh',
    MISS: 'miss',
  });

  const maximumComboCache = new Map();

  function emptyCounts() {
    return { perfect: 0, great: 0, good: 0, ok: 0, meh: 0, miss: 0 };
  }

  function normaliseResult(result) {
    const name = String(result || '').toUpperCase();
    if (!(name in ACCURACY_VALUES)) throw new Error(`未知 Mania 判定：${result}`);
    return name;
  }

  /** 官方 Mania 连击分使用 log4，并把低连击权重至少限制为 0.5。 */
  function comboWeight(comboAfterJudgement) {
    const logarithm = Math.log(Math.max(1, comboAfterJudgement)) / Math.log(COMBO_LOG_BASE);
    return Math.min(Math.max(0.5, logarithm), MAX_COMBO_WEIGHT);
  }

  /** 预先模拟全 PERFECT，得到当前谱面的连击部分满值。 */
  function maximumComboPortion(totalJudgements) {
    const total = Math.max(0, Math.trunc(Number(totalJudgements) || 0));
    if (maximumComboCache.has(total)) return maximumComboCache.get(total);

    let maximum = 0;
    for (let combo = 1; combo <= total; combo++) {
      maximum += COMBO_VALUES.PERFECT * comboWeight(combo);
    }

    maximumComboCache.set(total, maximum);
    return maximum;
  }

  /** 创建可序列化的 Mania 计分状态。 */
  function createScoreState(totalJudgements = 0, scoreMultiplier = 1) {
    const total = Math.max(0, Math.trunc(Number(totalJudgements) || 0));
    return {
      totalJudgements: total,
      scoreMultiplier: Math.max(0, Number(scoreMultiplier) || 0),
      maximumComboPortion: maximumComboPortion(total),
      currentBaseScore: 0,
      currentMaximumBaseScore: 0,
      currentAccuracyJudgementCount: 0,
      currentComboPortion: 0,
      combo: 0,
      maxCombo: 0,
      scoreWithoutMods: 0,
      score: 0,
      counts: emptyCounts(),
    };
  }

  function accuracy(state) {
    return state.currentMaximumBaseScore > 0
      ? state.currentBaseScore / state.currentMaximumBaseScore
      : 1;
  }

  /** 与 C# Math.Round 默认的“中点取偶”保持一致。 */
  function roundToEven(value) {
    const lower = Math.floor(value);
    const fraction = value - lower;
    if (fraction < 0.5) return lower;
    if (fraction > 0.5) return lower + 1;
    return lower % 2 === 0 ? lower : lower + 1;
  }

  function updateScore(state) {
    const currentAccuracy = accuracy(state);
    const comboProgress = state.maximumComboPortion > 0
      ? state.currentComboPortion / state.maximumComboPortion
      : 1;
    const accuracyProgress = state.totalJudgements > 0
      ? state.currentAccuracyJudgementCount / state.totalJudgements
      : 1;

    const rawScore = COMBO_SCORE_PORTION * comboProgress
      + ACCURACY_SCORE_PORTION
        * Math.pow(currentAccuracy, 2 + 2 * currentAccuracy)
        * accuracyProgress;

    state.scoreWithoutMods = roundToEven(Math.max(0, rawScore));
    state.score = roundToEven(state.scoreWithoutMods * state.scoreMultiplier);
    return state.score;
  }

  function applyJudgement(state, result) {
    const name = normaliseResult(result);
    state.counts[COUNT_KEYS[name]]++;

    if (name === 'MISS') state.combo = 0;
    else state.combo++;
    state.maxCombo = Math.max(state.maxCombo, state.combo);

    state.currentMaximumBaseScore += ACCURACY_VALUES.PERFECT;
    state.currentBaseScore += ACCURACY_VALUES[name];
    state.currentAccuracyJudgementCount++;

    if (name !== 'MISS') {
      state.currentComboPortion += COMBO_VALUES[name] * comboWeight(state.combo);
    }

    updateScore(state);
    return state;
  }

  // A run of individually verified PERFECT results needs one final HUD
  // score. Preserve the exact addition order of the combo weights.
  function applyPerfectRun(state, count) {
    if (!Number.isSafeInteger(count) || count <= 0) return state;
    state.counts.perfect += count;
    state.currentBaseScore += ACCURACY_VALUES.PERFECT * count;
    state.currentMaximumBaseScore += ACCURACY_VALUES.PERFECT * count;
    state.currentAccuracyJudgementCount += count;
    for (let i = 0; i < count; i++) {
      state.currentComboPortion += COMBO_VALUES.PERFECT * comboWeight(++state.combo);
    }
    state.maxCombo = Math.max(state.maxCombo, state.combo);
    updateScore(state);
    return state;
  }

  // Consecutive misses add no points or combo weight. This is equivalent
  // to applying MISS count times when no intermediate HUD update is needed.
  function applyMisses(state, count) {
    if (!Number.isSafeInteger(count) || count <= 0) return state;
    state.counts.miss += count;
    state.combo = 0;
    state.currentMaximumBaseScore += ACCURACY_VALUES.PERFECT * count;
    state.currentAccuracyJudgementCount += count;
    updateScore(state);
    return state;
  }

  /** Hold 身体断开只清空 Combo，不增加判定数，也不直接增加或扣除分数。 */
  function breakCombo(state) {
    state.combo = 0;
    return state;
  }

  /**
   * 返回玩家看到的等级名称。osu! 内部将 SS 称为 ScoreRank.X。
   * 已失败的游玩始终是 F；正常完成时最低等级是 D。
   */
  function rankFromScore(state, failed = false) {
    if (failed) return 'F';
    // 没有任何判定时 accuracy() 为了避免除零会返回 1，但这不代表
    // 玩家完成了 SS；例如音频错误或提前退出的结算应显示最低正常等级 D。
    const judgementCount = Number(state.currentAccuracyJudgementCount);
    if (!Number.isFinite(judgementCount) || judgementCount <= 0) return 'D';

    const value = accuracy(state);
    let rank = value === 1 ? 'SS'
      : value >= 0.95 ? 'S'
        : value >= 0.9 ? 'A'
          : value >= 0.8 ? 'B'
            : value >= 0.7 ? 'C'
              : 'D';

    // Mania 的特殊规则：只要所有判定都是 PERFECT 或 GREAT，S 会提升为 SS。
    if (rank === 'S'
      && state.counts.good === 0
      && state.counts.ok === 0
      && state.counts.meh === 0
      && state.counts.miss === 0) {
      rank = 'SS';
    }

    return rank;
  }

  function snapshot(state) {
    return {
      ...state,
      counts: { ...state.counts },
    };
  }

  function restore(savedState) {
    const state = createScoreState(savedState.totalJudgements, savedState.scoreMultiplier);
    Object.assign(state, savedState, { counts: { ...savedState.counts } });
    return state;
  }

  /** 小型确定性回归；真实浏览器测试还会覆盖 AutoPlay、Seek 和 Hold。 */
  function selfTest() {
    const checks = [];

    const perfect = createScoreState(2, 1);
    applyJudgement(perfect, 'PERFECT');
    checks.push(perfect.score === 500_000 && accuracy(perfect) === 1);
    applyJudgement(perfect, 'PERFECT');
    checks.push(perfect.score === MAX_SCORE && rankFromScore(perfect) === 'SS');
    checks.push(rankFromScore(createScoreState(2, 1)) === 'D');
    checks.push(rankFromScore(createScoreState(2, 1), true) === 'F');

    const allGreat = createScoreState(2, 1);
    applyJudgement(allGreat, 'GREAT');
    applyJudgement(allGreat, 'GREAT');
    checks.push(
      Math.abs(accuracy(allGreat) - 300 / 305) < 1e-12
      && rankFromScore(allGreat) === 'SS'
      && allGreat.score < MAX_SCORE
    );

    const miss = createScoreState(2, 1);
    applyJudgement(miss, 'PERFECT');
    applyJudgement(miss, 'MISS');
    checks.push(miss.score === 181_250 && miss.combo === 0 && miss.counts.miss === 1);

    const held = createScoreState(4, 1);
    applyJudgement(held, 'PERFECT');
    applyJudgement(held, 'PERFECT');
    breakCombo(held);
    applyJudgement(held, 'PERFECT');
    applyJudgement(held, 'PERFECT');
    checks.push(held.combo === 2 && held.maxCombo === 2 && held.score < MAX_SCORE);

    const reduced = createScoreState(1, 0.25);
    applyJudgement(reduced, 'PERFECT');
    checks.push(reduced.score === 250_000);

    const run = createScoreState(4098, .5), singles = createScoreState(4098, .5);
    for (const state of [run, singles]) {
      applyJudgement(state, 'GREAT');
      applyJudgement(state, 'MISS');
    }
    applyPerfectRun(run, 4096);
    for (let i = 0; i < 4096; i++) applyJudgement(singles, 'PERFECT');
    checks.push(JSON.stringify(run) === JSON.stringify(singles));

    const restored = restore(snapshot(held));
    checks.push(JSON.stringify(restored) === JSON.stringify(held));

    return { passed: checks.every(Boolean), checks };
  }

  window.ManiaScoring = Object.freeze({
    MAX_SCORE,
    ACCURACY_VALUES,
    COMBO_VALUES,
    createScoreState,
    applyJudgement,
    applyMisses,
    applyPerfectRun,
    breakCombo,
    accuracy,
    rankFromScore,
    snapshot,
    restore,
    selfTest,
  });
})();
