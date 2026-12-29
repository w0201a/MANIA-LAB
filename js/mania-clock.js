// MANIA PLAYER 的谱面时钟。
//
// ppy/osu 的 GameplayClockContainer 会把音轨、暂停、跳转和播放速率统一成
// 一条“游戏时间”时间轴。这里采用同样的职责边界：游戏逻辑只读取谱面毫秒，
// HTMLAudioElement 的秒数、用户音频偏移和墙钟回退都留在本模块内部。
(() => {
  'use strict';

  // 唯一的谱面时间来源：统一处理音频、暂停、AudioLeadIn、Seek 与墙钟续接。

  function finiteNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function createGameClock({
    audioElement = null,
    hasAudioSource = () => Boolean(audioElement?.src ?? audioElement?.currentSrc),
    now = () => performance.now(),
    getRate = () => 1,
    getOffset = () => 0,
  } = {}) {
    let running = false;
    let paused = true;
    let waitingForAudioLead = false;
    let audioExhausted = false;
    let anchorNow = finiteNumber(now());
    let anchorSongMs = 0;
    let frozenSongMs = 0;
    let lastReportedSongMs = 0;
    let source = 'stopped';

    function rate() {
      const value = finiteNumber(getRate(), 1);
      return value > 0 ? value : 1;
    }

    function offset() {
      return finiteNumber(getOffset());
    }

    function audioSecondsToSongMs(seconds) {
      return finiteNumber(seconds) * 1000 + offset();
    }

    function songMsToAudioSeconds(songTime) {
      return Math.max(0, (finiteNumber(songTime) - offset()) / 1000);
    }

    function audioDurationSongMs() {
      if (!hasAudioSource()) return 0;
      const duration = Number(audioElement?.duration);
      return Number.isFinite(duration) && duration > 0
        ? audioSecondsToSongMs(duration)
        : 0;
    }

    function pauseAudio() {
      try {
        audioElement?.pause?.();
      } catch (error) {
        // 时钟仍可使用墙钟继续；媒体错误由主运行时显示给用户。
      }
    }

    function setAudioTime(seconds) {
      if (!audioElement) return;
      const duration = Number(audioElement.duration);
      const maximum = Number.isFinite(duration) && duration > 0 ? duration : Infinity;
      try {
        audioElement.currentTime = Math.max(0, Math.min(maximum, finiteNumber(seconds)));
      } catch (error) {
        // 元数据尚未载入时，部分浏览器拒绝 seek。墙钟锚点仍保证谱面时间正确。
      }
    }

    function setWallAnchor(songTime) {
      anchorNow = finiteNumber(now());
      anchorSongMs = finiteNumber(songTime);
    }

    function report(songTime) {
      let value = finiteNumber(songTime, lastReportedSongMs);
      // 音频从“尚未开始播放”切到“正在播放”的一帧内可能短暂回退。
      // 正常推进时不允许倒退；显式 Seek 会先重置 lastReportedSongMs。
      if (running && !paused && value < lastReportedSongMs) value = lastReportedSongMs;
      lastReportedSongMs = value;
      return value;
    }

    function wallSongTime() {
      const elapsed = Math.max(0, finiteNumber(now()) - anchorNow);
      return report(anchorSongMs + elapsed * rate());
    }

    function continueFromAudioEnd() {
      if (!running || paused || waitingForAudioLead) return frozenSongMs;
      if (!hasAudioSource()) return wallSongTime();
      // The render loop can observe .ended before the media event arrives.
      if (audioExhausted) return wallSongTime();
      const durationTime = audioDurationSongMs();
      const currentAudioTime = audioSecondsToSongMs(audioElement?.currentTime || 0);
      const continuationTime = Math.max(lastReportedSongMs, durationTime || currentAudioTime);
      audioExhausted = true;
      setWallAnchor(continuationTime);
      source = 'wall-after-audio';
      return report(continuationTime);
    }

    function songTime() {
      if (!running || paused) return frozenSongMs;
      if (waitingForAudioLead) {
        source = 'wall-lead-in';
        return wallSongTime();
      }

      const useAudio = !audioExhausted && hasAudioSource();
      if (useAudio && audioElement.ended) return continueFromAudioEnd();
      const audioTime = useAudio ? Number(audioElement.currentTime) : NaN;
      if (useAudio && !audioElement.paused && Number.isFinite(audioTime)) {
        const value = report(audioSecondsToSongMs(audioTime));
        // 每次读取音轨都同步备用墙钟。音轨结束或意外停止时，下一帧会从
        // 最后一个真实音频时间继续，不会跳回游戏开始时的旧锚点。
        setWallAnchor(value);
        source = 'audio';
        return value;
      }

      source = audioExhausted ? 'wall-after-audio' : 'wall';
      return wallSongTime();
    }

    function positionAudio(songTime) {
      const target = finiteNumber(songTime);
      const targetAudioSeconds = (target - offset()) / 1000;
      const duration = Number(audioElement?.duration);
      const beyondKnownAudio = hasAudioSource()
        && Number.isFinite(duration)
        && duration > 0
        && targetAudioSeconds >= duration;

      if (hasAudioSource() && targetAudioSeconds < 0) {
        waitingForAudioLead = true;
        audioExhausted = false;
        pauseAudio();
        setAudioTime(0);
        source = 'wall-lead-in';
      } else if (beyondKnownAudio) {
        waitingForAudioLead = false;
        audioExhausted = true;
        pauseAudio();
        setAudioTime(duration);
        source = 'wall-after-audio';
      } else {
        waitingForAudioLead = false;
        audioExhausted = false;
        if (hasAudioSource()) setAudioTime(songMsToAudioSeconds(target));
        source = hasAudioSource() ? 'audio-ready' : 'wall';
      }
    }

    function startAt(songTime, options = {}) {
      const target = finiteNumber(songTime);
      running = true;
      paused = false;
      frozenSongMs = target;
      lastReportedSongMs = target;
      setWallAnchor(target);
      positionAudio(target);

      // AudioLeadIn 是显式的谱面前奏状态。即使偏移恰好使目标不小于
      // 音频零点，调用方仍可以要求先使用墙钟等待。
      if (options.waitingForAudioLead && hasAudioSource()) {
        waitingForAudioLead = true;
        audioExhausted = false;
        pauseAudio();
        setAudioTime(0);
        source = 'wall-lead-in';
      }
      return getState(false);
    }

    function seek(songTime) {
      const target = finiteNumber(songTime);
      frozenSongMs = target;
      lastReportedSongMs = target;
      setWallAnchor(target);
      positionAudio(target);
      if (paused) source = 'paused';
      return getState(false);
    }

    function pause() {
      if (!running || paused) return frozenSongMs;
      frozenSongMs = songTime();
      paused = true;
      setWallAnchor(frozenSongMs);
      pauseAudio();
      source = 'paused';
      return frozenSongMs;
    }

    function resume() {
      if (!running || !paused) return getState(false);
      paused = false;
      lastReportedSongMs = frozenSongMs;
      setWallAnchor(frozenSongMs);
      source = waitingForAudioLead
        ? 'wall-lead-in'
        : (audioExhausted ? 'wall-after-audio' : (hasAudioSource() ? 'audio-ready' : 'wall'));
      return getState(false);
    }

    function startAudioAtLeadBoundary() {
      if (!running || paused || !waitingForAudioLead) return getState(false);
      // A late frame may already have exposed a time past audio zero to
      // input and replay. Start at that position without rewinding either.
      return seek(Math.max(offset(), lastReportedSongMs));
    }

    function stop() {
      if (running && !paused) frozenSongMs = songTime();
      running = false;
      paused = true;
      waitingForAudioLead = false;
      pauseAudio();
      setWallAnchor(frozenSongMs);
      source = 'stopped';
      return frozenSongMs;
    }

    function canPlayAudio() {
      return running && !paused && hasAudioSource() && !waitingForAudioLead && !audioExhausted;
    }

    function getState(includeCurrentTime = true) {
      return {
        running,
        paused,
        waitingForAudioLead,
        audioExhausted,
        source,
        rate: rate(),
        offset: offset(),
        songTime: includeCurrentTime ? songTime() : (paused ? frozenSongMs : lastReportedSongMs),
        audioTime: finiteNumber(audioElement?.currentTime),
        audioDuration: Number.isFinite(Number(audioElement?.duration)) ? Number(audioElement.duration) : 0,
        canPlayAudio: canPlayAudio(),
      };
    }

    return Object.freeze({
      audioSecondsToSongMs,
      songMsToAudioSeconds,
      audioDurationSongMs,
      startAt,
      seek,
      pause,
      resume,
      stop,
      songTime,
      startAudioAtLeadBoundary,
      continueFromAudioEnd,
      canPlayAudio,
      isWaitingForAudioLead: () => waitingForAudioLead,
      isPaused: () => paused,
      getState,
    });
  }

  function createFakeAudio(source = true) {
    return {
      currentTime: 0,
      duration: source ? 10 : NaN,
      paused: true,
      ended: false,
      currentSrc: source ? 'test.mp3' : '',
      src: source ? 'test.mp3' : '',
      getAttribute: () => source ? 'test.mp3' : '',
      pause() { this.paused = true; },
    };
  }

  function selfTest() {
    let currentNow = 0;
    let currentRate = 1;
    let currentOffset = 0;
    const audio = createFakeAudio();
    const clock = createGameClock({
      audioElement: audio,
      now: () => currentNow,
      getRate: () => currentRate,
      getOffset: () => currentOffset,
    });
    const checks = [];

    checks.push(clock.audioSecondsToSongMs(0) === 0);
    currentOffset = 50;
    checks.push(clock.audioSecondsToSongMs(1.25) === 1300);
    checks.push(clock.songMsToAudioSeconds(1300) === 1.25);
    currentOffset = -50;
    checks.push(clock.audioSecondsToSongMs(1.25) === 1200);
    checks.push(clock.songMsToAudioSeconds(1200) === 1.25);

    currentOffset = 50;
    clock.startAt(1300);
    audio.paused = false;
    audio.currentTime = 1.25;
    checks.push(clock.songTime() === 1300);

    const wallAudio = createFakeAudio(false);
    currentNow = 0;
    currentRate = 1.5;
    currentOffset = 0;
    const wallClock = createGameClock({
      audioElement: wallAudio,
      now: () => currentNow,
      getRate: () => currentRate,
      getOffset: () => currentOffset,
    });
    wallClock.startAt(-500);
    currentNow = 1000;
    checks.push(wallClock.songTime() === 1000);

    currentNow = 0;
    currentRate = 1;
    currentOffset = 50;
    audio.ended = false;
    audio.paused = true;
    const leadClock = createGameClock({
      audioElement: audio,
      now: () => currentNow,
      getRate: () => currentRate,
      getOffset: () => currentOffset,
    });
    leadClock.startAt(-500, { waitingForAudioLead: true });
    currentNow = 550;
    checks.push(leadClock.songTime() === 50 && leadClock.isWaitingForAudioLead());
    leadClock.startAudioAtLeadBoundary();
    checks.push(!leadClock.isWaitingForAudioLead() && leadClock.songTime() === 50);

    currentNow = 0;
    currentRate = 1;
    currentOffset = 0;
    const pauseClock = createGameClock({
      audioElement: createFakeAudio(false),
      now: () => currentNow,
      getRate: () => currentRate,
      getOffset: () => currentOffset,
    });
    pauseClock.startAt(0);
    currentNow = 100;
    checks.push(pauseClock.pause() === 100);
    currentNow = 1000;
    checks.push(pauseClock.songTime() === 100);
    pauseClock.seek(750);
    checks.push(pauseClock.songTime() === 750);
    pauseClock.resume();
    currentNow = 1100;
    checks.push(pauseClock.songTime() === 850);

    currentNow = 0;
    currentRate = 0.75;
    const rateClock = createGameClock({
      audioElement: createFakeAudio(false),
      now: () => currentNow,
      getRate: () => currentRate,
      getOffset: () => 0,
    });
    rateClock.startAt(0);
    currentNow = 1000;
    checks.push(rateClock.songTime() === 750);

    currentNow = 0;
    currentOffset = 50;
    currentRate = 1;
    audio.ended = false;
    audio.paused = false;
    const offsetClock = createGameClock({
      audioElement: audio,
      now: () => currentNow,
      getRate: () => currentRate,
      getOffset: () => currentOffset,
    });
    offsetClock.startAt(1300);
    audio.paused = false;
    audio.currentTime = 1.25;
    const beforeOffsetChange = offsetClock.songTime();
    currentOffset = -50;
    offsetClock.seek(beforeOffsetChange);
    checks.push(audio.currentTime === 1.35 && offsetClock.songTime() === beforeOffsetChange);
    currentOffset = 100;
    offsetClock.seek(50);
    checks.push(offsetClock.isWaitingForAudioLead() && offsetClock.songTime() === 50);

    currentNow = 0;
    currentOffset = 0;
    audio.ended = false;
    audio.paused = false;
    audio.currentTime = 9.9;
    const endingClock = createGameClock({
      audioElement: audio,
      now: () => currentNow,
      getRate: () => 1,
      getOffset: () => currentOffset,
    });
    endingClock.startAt(9900);
    audio.paused = false;
    audio.currentTime = 9.9;
    checks.push(endingClock.songTime() === 9900);
    audio.currentTime = 10;
    audio.paused = true;
    audio.ended = true;
    checks.push(endingClock.songTime() === 10000);
    currentNow = 100;
    checks.push(endingClock.songTime() === 10100);

    return { passed: checks.every(Boolean), checks };
  }

  window.ManiaClock = Object.freeze({ createGameClock, selfTest });
})();
