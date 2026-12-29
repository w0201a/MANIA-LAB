'use strict';
// Measure only the audio graph, without the browser/device output queue.
const assert = require('node:assert/strict');
const path = require('node:path');
const { root, launch } = require('./browser-support.cjs');

(async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addScriptTag({ path: path.join(root, 'js/mania-audio.js') });
    const data = await page.evaluate(async () => {
      const rate = 48000, warnings = [];
      // One short impulse for identifying the decoded map/skin path.
      function sample(amplitude) {
        const count = amplitude ? 128 : 0, bytes = new DataView(new ArrayBuffer(44 + count * 2));
        bytes.setUint32(0, 0x52494646);
        bytes.setUint32(4, 36 + count * 2, true);
        bytes.setUint32(8, 0x57415645);
        bytes.setUint32(12, 0x666d7420);
        bytes.setUint32(16, 16, true);
        bytes.setUint16(20, 1, true);
        bytes.setUint16(22, 1, true);
        bytes.setUint32(24, rate, true);
        bytes.setUint32(28, rate * 2, true);
        bytes.setUint16(32, 2, true);
        bytes.setUint16(34, 16, true);
        bytes.setUint32(36, 0x64617461);
        bytes.setUint32(40, count * 2, true);
        if (count) bytes.setInt16(44, amplitude, true);
        return { name: 'normal-hitnormal.wav', file: new Blob([bytes]) };
      }
      async function render(modes, { boost = 1, volume = 0.05, muted = false, map, noLimiter = false } = {}) {
        const context = new OfflineAudioContext(1, 4096, rate);
        context.resume = () => Promise.resolve();
        if (noLimiter) context.createWaveShaper = undefined;
        let current = modes[0], hint, buffers = 0;
        const createBuffer = context.createBuffer.bind(context);
        context.createBuffer = (...args) => { ++buffers; return createBuffer(...args); };
        const player = ManiaAudio.createHitSoundPlayer({
          readEntry: () => {}, getVolume: () => volume, getBoost: () => boost, isMuted: () => muted,
          ...(current === undefined ? {} : { getLowLatency: () => current }),
          AudioContextClass: function (options) { hint = options?.latencyHint; return context; },
          onWarning: message => warnings.push(message),
        });
        player.resume();
        const prewarmed = buffers;
        if (map !== undefined) {
          await player.load([sample(4096)], null, { source: 'skin' });
          if (map !== null) await player.load([sample(map)]);
        }
        const routes = [];
        for (current of modes) {
          player.play();
          const { lowLatency, lastPlayed } = player.getState();
          if (lastPlayed && lastPlayed.lowLatency !== lowLatency) throw Error('Mode and audio routing differ');
          routes.push(lastPlayed?.lowLatency);
        }
        const { played, lastPlayed } = player.getState();
        const audio = await context.startRendering(), samples = audio.getChannelData(0);
        let peak = 0, squareSum = 0;
        for (const value of samples) {
          if (!Number.isFinite(value)) throw Error('Non-finite sample');
          peak = Math.max(peak, Math.abs(value));
          squareSum += value * value;
        }
        const first = samples.findIndex(v => v !== 0);
        return { samples, first, peak, rms: Math.sqrt(squareSum / samples.length), played, routes,
          source: lastPlayed?.source, hint, prewarmed, buffers };
      }
      const legacy = await render([undefined]), compressed = await render([false]), direct = await render([true]);
      const switched = await render([true, false, true, false]);
      let mixedError = 0;
      for (let i = 0; i < switched.samples.length; i++) {
        mixedError = Math.max(mixedError, Math.abs(switched.samples[i] - 2 * (direct.samples[i] + compressed.samples[i])));
      }
      const loud = { boost: 6, volume: 1 };
      const cases = {
        legacy, compressed, direct, switched,
        boosted: await render([true], { boost: 3 }),
        chord: await render(Array(18).fill(true), loud),
        mixedChord: await render(Array.from({ length: 18 }, (_, i) => i % 2 === 0), loud),
        compressedChord: await render(Array(18).fill(false), loud),
        muted: await render([true], { muted: true }), zero: await render([true], { volume: 0 }),
        skin: await render([true], { map: null }), map: await render([true], { map: 8192 }),
        empty: await render([true], { map: 0 }), fallback: await render([true], { noLimiter: true }),
      };
      for (const result of Object.values(cases)) delete result.samples;
      return { ...cases, rate, mixedError, warnings };
    });
    const { legacy, compressed, direct, switched, mixedError, rate } = data;
    assert.deepEqual(legacy, compressed);
    assert.deepEqual(direct.routes, [true]);
    assert.deepEqual(compressed.routes, [false]);
    for (const mode of [compressed, direct]) {
      assert.equal(mode.hint, 'interactive');
      assert.equal(mode.prewarmed, 1);
      assert.equal(mode.buffers, 1);
    }
    assert(direct.first >= 0 && direct.first <= 1 && compressed.first > direct.first);
    console.log('PASS prewarm, interactive hint and graph onset', {
      sampleRate: rate, compressed: compressed.first, direct: direct.first,
      savedMs: (compressed.first - direct.first) * 1000 / rate,
    });
    assert.deepEqual(switched.routes, [true, false, true, false]);
    assert.equal(switched.played, 4);
    assert(mixedError < 0.00001, String(mixedError));
    assert.deepEqual(data.fallback.routes, [false]);
    assert.equal(data.fallback.first, compressed.first);
    console.log('PASS independent voices across mode changes and safe fallback', { mixedError });
    for (const chord of [data.chord, data.mixedChord, data.compressedChord]) {
      assert.equal(chord.played, 18);
      assert(chord.rms > 0.01 && chord.peak <= 1);
    }
    assert(Math.abs(data.boosted.rms / direct.rms - 3) < 0.001);
    console.log('PASS 18 lanes at 6x and linear quiet boost', {
      peakDirect: data.chord.peak, peakMixed: data.mixedChord.peak, peakCompressed: data.compressedChord.peak,
    });
    for (const silent of [data.muted, data.zero, data.empty]) {
      assert.equal(silent.peak, 0);
      assert.equal(silent.played, 0);
    }
    assert.equal(data.skin.source, 'skin');
    assert.equal(data.map.source, 'map');
    assert.equal(data.map.first, 0);
    assert(Math.abs(data.map.peak / data.skin.peak - 2) < 0.001);
    assert.deepEqual(data.warnings, []);
    assert.deepEqual(errors, []);
    console.log('PASS mute, zero volume, empty PCM and imported sample priority');
    console.log('SUMMARY 4 passed 0 failed');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
