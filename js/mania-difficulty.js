// osu!mania 星级计算。
//
// 算法结构对照 ppy/osu 2026-09-06 的 ManiaDifficultyCalculator、
// ManiaDifficultyHitObject、Strain、IndividualStrainEvaluator 和
// OverallStrainEvaluator。引用版本和许可证记录在 THIRD_PARTY_NOTICES.md。
(() => {
  'use strict';

  const { legacySortByRoundedStartTime, roundLikeDotNet } = window.ManiaRules;
  const LARGE_MAP_THRESHOLD = 120000;

  function isLargeMap(map) {
    return Array.isArray(map?.notes) && map.notes.length > LARGE_MAP_THRESHOLD;
  }

  function estimateManiaDifficulty(map, clockRate = 1) {
    const notes = Array.isArray(map?.notes) ? map.notes : [];
    if (notes.length < 2) return 0;
    const first = Number(notes[0]?.time) || 0;
    const last = Number(map.lastNoteTime) || Number(notes[notes.length - 1]?.endTime) || first;
    const durationSeconds = Math.max(1, (last - first) / Math.max(0.01, Number(clockRate) || 1) / 1000);
    const density = notes.length / durationSeconds;
    const columns = Math.max(1, Math.min(18, Number(map.keyCount) || 4));
    return Math.max(0, Math.min(99999, Math.sqrt(density) * 0.12 + Math.log1p(notes.length) * 0.18 + columns * 0.03));
  }

  // 主线程和 Worker 使用同一套精确算法。只有取偶后的时间严格递增，才能跳过
  // 旧版 .NET 不稳定排序。相同毫秒的和弦也会影响第一枚对象和各列的应变。
  function difficultyOrder(times) {
    let previous = -Infinity;
    for (let i = 0; i < times.length; i++) {
      const current = roundLikeDotNet(times[i]);
      if (current <= previous) {
        const order = new Uint32Array(times.length);
        if (legacySortByRoundedStartTime.length < 2) {
          // 兼容浏览器中仍缓存的旧版 ManiaRules。
          const sorted = legacySortByRoundedStartTime(Array.from(times, (time, index) => ({ time, index })));
          for (let j = 0; j < times.length; j++) order[j] = sorted[j].index;
          return order;
        }
        const rounded = new Float64Array(times.length);
        for (let j = 0; j < times.length; j++) {
          order[j] = j;
          rounded[j] = roundLikeDotNet(times[j]);
        }
        return legacySortByRoundedStartTime(order, rounded);
      }
      previous = current;
    }
    return null;
  }

  function calculateExact({ times, ends, lanes, columns, rate }, report) {
    const SECTION_LENGTH = 400;
    const INDIVIDUAL_DECAY = 0.125;
    const OVERALL_DECAY = 0.30;
    const DECAY_WEIGHT = 0.9;
    const DIFFICULTY_MULTIPLIER = 0.018;
    const applyDecay = (value, elapsedMs, base) => value * Math.pow(base, Math.max(0, elapsedMs) / 1000);
    const releaseDifficulty = diff => 1 / (1 + Math.exp(0.27 * (30 - diff)));
    const count = times.length;
    if (count < 2) return 0;
    const order = difficultyOrder(times);
    report?.(0.55);
    const previousStart = new Float64Array(columns);
    const previousEnd = new Float64Array(columns);
    const previousValid = new Uint8Array(columns);
    const individualStrains = new Float64Array(columns);
    const sectionPeaks = [];
    let highestIndividualStrain = 0;
    let overallStrain = 1;
    let currentStrain = 0;
    let currentSectionEnd = 0;
    let currentSectionPeak = 0;
    let previousDifficultyStart = 0;

    // 从第二个排序对象开始。第一枚对象不产生 strain，也不作为同列上一枚对象。
    for (let i = 1; i < count; i++) {
      const currentIndex = order ? order[i] : i;
      const previousIndex = order ? order[i - 1] : i - 1;
      const lane = lanes[currentIndex];
      const start = times[currentIndex] / rate;
      const end = ends[currentIndex] / rate;
      const deltaTime = (times[currentIndex] - times[previousIndex]) / rate;
      const columnStrainTime = previousValid[lane] ? start - previousStart[lane] : start;

      // StrainSkill 在计算当前对象前保存跨过的 400ms 区段峰值。
      if (i === 1) currentSectionEnd = Math.ceil(start / SECTION_LENGTH) * SECTION_LENGTH;
      while (start > currentSectionEnd) {
        sectionPeaks.push(currentSectionPeak);
        const elapsed = currentSectionEnd - previousDifficultyStart;
        currentSectionPeak = applyDecay(highestIndividualStrain, elapsed, INDIVIDUAL_DECAY)
          + applyDecay(overallStrain, elapsed, OVERALL_DECAY);
        currentSectionEnd += SECTION_LENGTH;
        // 空白段的衰减为零后，后续空段也全为零，汇总时本就会被过滤。
        if (!currentSectionPeak && start > currentSectionEnd) {
          currentSectionEnd = Math.ceil(start / SECTION_LENGTH) * SECTION_LENGTH;
        }
      }

      // IndividualStrainEvaluator 与 OverallStrainEvaluator 共享 Hold 包含关系。
      // 只需保留各列最后对象的开始和结束时间，避免对象间互相引用整个历史。
      let holdFactor = 1;
      let overlapsPreviousHold = false;
      let closestEndTime = Math.abs(end - start);
      for (let column = 0; column < columns; column++) {
        if (!previousValid[column]) continue;
        const priorStart = previousStart[column];
        const priorEnd = previousEnd[column];
        if (priorEnd > end + 1 && start > priorStart + 1) holdFactor = 1.25;
        if (priorEnd > start + 1 && end > priorEnd + 1 && start > priorStart + 1) overlapsPreviousHold = true;
        closestEndTime = Math.min(closestEndTime, Math.abs(end - priorEnd));
      }

      individualStrains[lane] = applyDecay(individualStrains[lane], columnStrainTime, INDIVIDUAL_DECAY) + 2 * holdFactor;
      highestIndividualStrain = deltaTime <= 1
        ? Math.max(highestIndividualStrain, individualStrains[lane]) : individualStrains[lane];
      const holdAddition = overlapsPreviousHold ? releaseDifficulty(closestEndTime) : 0;
      overallStrain = applyDecay(overallStrain, deltaTime, OVERALL_DECAY) + (1 + holdAddition) * holdFactor;
      currentStrain += highestIndividualStrain + overallStrain - currentStrain;
      currentSectionPeak = Math.max(currentSectionPeak, currentStrain);
      previousStart[lane] = start;
      previousEnd[lane] = end;
      previousValid[lane] = 1;
      previousDifficultyStart = start;
      if (report && (i & 65535) === 0) report(0.55 + 0.4 * i / count);
    }

    sectionPeaks.push(currentSectionPeak);
    let difficultyValue = 0;
    let weight = 1;
    for (const peak of sectionPeaks.filter(value => value > 0).sort((left, right) => right - left)) {
      difficultyValue += peak * weight;
      weight *= DECAY_WEIGHT;
    }
    return Math.max(0, difficultyValue * DIFFICULTY_MULTIPLIER);
  }

  function runWorker() {
    self.onmessage = event => {
      try {
        const stars = calculateExact(event.data, progress => self.postMessage({ progress }));
        self.postMessage({ stars });
      } catch (error) {
        self.postMessage({ error: String(error?.message || error) });
      }
    };
  }

  // 单文件离线版同样可用，无需 importScripts 或外部请求。
  function workerSource() {
    return [
      "'use strict';",
      roundLikeDotNet, legacySortByRoundedStartTime, difficultyOrder, calculateExact, runWorker,
      'runWorker();',
    ].join('\n');
  }

  function parameters(map, clockRate) {
    const notes = Array.isArray(map?.notes) ? map.notes : [];
    const rate = Math.max(0.01, Number(clockRate) || 1);
    const columns = Math.max(1, Math.min(18, Math.floor(Number(map?.keyCount) || 4)));
    const revision = Number.isInteger(map?._maniaDifficultyRevision) ? map._maniaDifficultyRevision : 0;
    const key = [rate, columns, revision].join('|');
    return { map, notes, rate, columns, key };
  }

  function cached({ map, notes, key }) {
    return map._maniaStarsCacheNotes === notes && map._maniaStarsCacheKey === key && Number.isFinite(map._maniaStars);
  }

  function saveRating({ map, notes, key }, stars, exact) {
    map._maniaStars = stars;
    map._maniaStarsCacheKey = key;
    map._maniaStarsCacheNotes = notes;
    map._maniaStarsExact = exact;
    map._maniaStarsApprox = !exact;
    map._maniaStarsError = '';
    return stars;
  }

  function allocate({ notes, columns, rate }) {
    const count = notes.length;
    return {
      times: new Float64Array(count), ends: new Float64Array(count),
      lanes: new Uint8Array(count), columns, rate,
    };
  }

  function pack(notes, data, from, to) {
    const { times, ends, lanes, columns } = data;
    for (let i = from; i < to; i++) {
      const note = notes[i];
      times[i] = Number(note.time) || 0;
      ends[i] = note.hold && Number.isFinite(note.endTime) ? note.endTime : times[i];
      lanes[i] = Math.max(0, Math.min(columns - 1, Math.floor(Number(note.lane) || 0)));
    }
  }

  // 每次仅给一个大谱分配传输缓冲区。等待中的任务只保留谱面引用。
  const pendingJobs = new Map();
  let activeJob = null;

  function cancelled() {
    const error = new Error('已取消难度计算');
    error.name = 'AbortError';
    return error;
  }

  function sameInput(job, input) {
    return job.notes === input.notes && job.key === input.key;
  }

  function finish(job, error, stars) {
    if (pendingJobs.get(job.map) !== job) return;
    pendingJobs.delete(job.map);
    if (job.worker) {
      job.worker.onmessage = job.worker.onerror = job.worker.onmessageerror = null;
      job.worker.terminate();
    }
    if (activeJob === job) activeJob = null;
    if (!error && !sameInput(job, parameters(job.map, job.rate))) error = cancelled();
    if (!error && (!Number.isFinite(stars) || stars < 0)) error = new Error('无效的后台星级结果');
    if (error) {
      job.reject(error);
    } else {
      saveRating(job, stars, true);
      job.resolve(stars);
      notify(job, 1);
    }
    if (pendingJobs.size) queueMicrotask(startNext);
  }

  function cancelDifficultyCalculations() {
    for (const job of pendingJobs.values()) finish(job, cancelled());
  }

  function matchingJob(input) {
    const job = pendingJobs.get(input.map);
    if (!job || sameInput(job, input)) return job;
    finish(job, cancelled());
    return null;
  }

  function notify(job, progress) {
    for (const callback of job.listeners) {
      try { callback(progress); }
      catch (error) { console.warn('难度进度回调失败', error); }
    }
  }

  function yieldToBrowser() {
    if (window.ManiaBeatmapIO?.yieldToBrowser) return window.ManiaBeatmapIO.yieldToBrowser();
    return new Promise(resolve => setTimeout(resolve, 0));
  }

  async function prepare(job) {
    if (typeof Worker !== 'function' || typeof Blob !== 'function' || typeof globalThis.URL?.createObjectURL !== 'function') {
      throw new Error('浏览器不支持后台难度计算');
    }
    const data = allocate(job);
    const count = job.notes.length;
    notify(job, 0);
    let from = 0;
    while (from < count) {
      if (activeJob !== job) return;
      const end = performance.now() + 5;
      do {
        const to = Math.min(count, from + 8192);
        pack(job.notes, data, from, to);
        from = to;
      } while (from < count && performance.now() < end);
      notify(job, 0.25 * from / count);
      if (from < count) await yieldToBrowser();
    }
    if (activeJob !== job) return;
    const url = URL.createObjectURL(new Blob([workerSource()], { type: 'text/javascript' }));
    try { job.worker = new Worker(url); }
    finally { URL.revokeObjectURL(url); }
    const worker = job.worker;
    worker.onmessage = ({ data: result }) => {
      if (activeJob !== job) return;
      if (Number.isFinite(result?.progress)) notify(job, result.progress);
      else if (result?.error) finish(job, new Error(result.error));
      else finish(job, null, result?.stars);
    };
    worker.onerror = event => {
      event.preventDefault?.();
      finish(job, new Error(event.message || '后台难度计算失败'));
    };
    worker.onmessageerror = () => finish(job, new Error('无法读取后台难度结果'));
    worker.postMessage(data, [data.times.buffer, data.ends.buffer, data.lanes.buffer]);
  }

  function startNext() {
    if (activeJob || !pendingJobs.size) return;
    const job = pendingJobs.values().next().value;
    activeJob = job;
    prepare(job).catch(error => finish(job, error));
  }

  function calculateManiaDifficulty(map, clockRate = 1) {
    const input = parameters(map, clockRate);
    matchingJob(input);
    if (input.notes.length < 2) return 0;
    if (cached(input)) return map._maniaStars;
    // 旧速率或旧音符数组的精确结果不能让新输入走主线程全谱计算。
    if (isLargeMap(map)) return saveRating(input, estimateManiaDifficulty(map, input.rate), false);
    const data = allocate(input);
    pack(input.notes, data, 0, input.notes.length);
    return saveRating(input, calculateExact(data), true);
  }

  async function calculateManiaDifficultyAsync(map, clockRate = 1, { onProgress } = {}) {
    if (!isLargeMap(map)) return calculateManiaDifficulty(map, clockRate);
    const input = parameters(map, clockRate);
    const existing = matchingJob(input);
    if (cached(input) && map._maniaStarsExact) return map._maniaStars;
    if (existing) {
      if (onProgress) existing.listeners.add(onProgress);
      return existing.promise;
    }
    if (!cached(input)) saveRating(input, estimateManiaDifficulty(map, input.rate), false);
    const job = { ...input, listeners: new Set(onProgress ? [onProgress] : []) };
    job.promise = new Promise((resolve, reject) => {
      job.resolve = resolve;
      job.reject = reject;
    });
    pendingJobs.set(map, job);
    queueMicrotask(startNext);
    return job.promise;
  }

  function invalidateManiaDifficulty(map) {
    if (!map || typeof map !== 'object') return;
    const job = pendingJobs.get(map);
    if (job) finish(job, cancelled());
    const revision = Number.isInteger(map._maniaDifficultyRevision) ? map._maniaDifficultyRevision : 0;
    map._maniaDifficultyRevision = revision + 1;
    map._maniaStars = undefined;
    map._maniaStarsCacheKey = '';
    map._maniaStarsCacheNotes = null;
    map._maniaStarsExact = false;
    map._maniaStarsApprox = false;
    map._maniaStarsError = '';
  }

  function selfTest() {
    const twoNotes = {
      keyCount: 4,
      notes: [
        { time: 0, endTime: 0, lane: 0, hold: false },
        { time: 1000, endTime: 1000, lane: 1, hold: false },
      ],
    };
    const baseRating = calculateManiaDifficulty(twoNotes, 1);
    const doubleTimeRating = calculateManiaDifficulty(twoNotes, 1.5);

    const taps = {
      keyCount: 4,
      notes: [
        { time: 0, endTime: 0, lane: 3, hold: false },
        { time: 100, endTime: 100, lane: 0, hold: false },
        { time: 200, endTime: 200, lane: 1, hold: false },
      ],
    };
    const overlappingHolds = {
      keyCount: 4,
      notes: [
        { time: 0, endTime: 0, lane: 3, hold: false },
        { time: 100, endTime: 1000, lane: 0, hold: true },
        { time: 200, endTime: 1200, lane: 1, hold: true },
      ],
    };

    const fractional = {
      keyCount: 4,
      notes: [
        { time: 0, endTime: 0, lane: 0, hold: false },
        { time: 1000, endTime: 1000, lane: 1, hold: false },
      ],
    };
    calculateManiaDifficulty(fractional, 1);
    const firstFractionalKey = fractional._maniaStarsCacheKey;
    fractional.notes[1].time += 0.25;
    fractional.notes[1].endTime += 0.25;
    invalidateManiaDifficulty(fractional);
    calculateManiaDifficulty(fractional, 1);

    const checks = [
      calculateManiaDifficulty({ keyCount: 4, notes: [] }, 1) === 0,
      // 第一枚排序对象不产生 DifficultyHitObject；第二枚对象的解析结果可手算为 3.3 × 0.018。
      Math.abs(baseRating - 0.0594) < 1e-12,
      doubleTimeRating > baseRating,
      calculateManiaDifficulty(overlappingHolds, 1) > calculateManiaDifficulty(taps, 1),
      fractional._maniaStarsCacheKey !== firstFractionalKey,
    ];

    return {
      passed: checks.every(Boolean),
      checks,
      reference: { baseRating, doubleTimeRating },
    };
  }

  window.ManiaDifficulty = Object.freeze({ calculateManiaDifficulty, calculateManiaDifficultyAsync, estimateManiaDifficulty, isLargeMap, LARGE_MAP_THRESHOLD, invalidateManiaDifficulty, cancelDifficultyCalculations, selfTest });
})();
