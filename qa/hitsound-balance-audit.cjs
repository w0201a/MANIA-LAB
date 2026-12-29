'use strict';
// Run with node qa/hitsound-balance-audit.cjs [--single]. All WAV data is synthetic.
// Measure the output graph, including the limiter, independently of the player meter.
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { launch, serve, singlePath } = require('./browser-support.cjs');

async function measure() {
  const rate = 48000;
  const normal = 'normal-hitnormal.wav';
  const warnings = [];

  function wav(amplitude, { name = normal, hz = 1200, ms = 48, pad = 0, lead = 0 } = {}) {
    const active = Math.round(ms * rate / 1000);
    const start = Math.round(lead * rate / 1000);
    const count = start + active + Math.round(pad * rate / 1000);
    const data = new DataView(new ArrayBuffer(44 + 2 * count));
    const tag = (at, value) => data.setUint32(at, value);
    const u16 = (at, value) => data.setUint16(at, value, true);
    const u32 = (at, value) => data.setUint32(at, value, true);
    tag(0, 0x52494646); u32(4, 36 + 2 * count); tag(8, 0x57415645);
    tag(12, 0x666d7420); u32(16, 16); u16(20, 1); u16(22, 1);
    u32(24, rate); u32(28, rate * 2); u16(32, 2); u16(34, 16);
    tag(36, 0x64617461); u32(40, 2 * count);
    for (let i = 0; i < active; i++) {
      const value = amplitude * Math.exp(-4 * i / active) * Math.sin(2 * Math.PI * hz * i / rate);
      data.setInt16(44 + (start + i) * 2, Math.round(value * 32767), true);
    }
    return { name, file: new Blob([data], { type: 'audio/wav' }) };
  }

  async function render({ skin, map, note = {}, volume = 0.2, boost = 3, direct = true, count = 1,
    tone = 'auto', priority = false, seconds = 0.25 } = {}) {
    const ctx = new OfflineAudioContext(1, Math.round(rate * seconds), rate);
    ctx.resume = () => Promise.resolve();
    const player = window.ManiaAudio.createHitSoundPlayer({
      AudioContextClass: function () { return ctx; },
      readEntry: () => { throw Error('Expected a local synthetic WAV'); },
      onWarning: message => warnings.push(message),
      getBuiltinTone: () => tone, preferBuiltin: () => priority,
      getLowLatency: () => direct, getVolume: () => volume, getBoost: () => boost,
    });
    if (skin) await player.load(skin, null, { source: 'skin' });
    if (map) await player.load(map, null, { source: 'map' });
    for (let i = 0; i < count; ++i) player.play(note);
    // One judged hit can schedule multiple sources. Count them before rendering
    // completes and onended removes them from the active voice count.
    const { lastPlayed, played, voices } = player.getState();
    const { silent } = player.describe(note);
    const pcm = (await ctx.startRendering()).getChannelData(0);
    // A fixed 30 ms sliding window ignores trailing file padding and graph latency.
    const width = Math.round(rate * 0.03);
    let sum = 0, maxSum = 0, peak = 0;
    for (let i = 0; i < pcm.length; ++i) {
      if (!Number.isFinite(pcm[i])) throw Error('Non-finite audio output');
      peak = Math.max(peak, Math.abs(pcm[i]));
      sum += pcm[i] ** 2;
      if (i >= width) sum -= pcm[i - width] ** 2;
      maxSum = Math.max(maxSum, sum);
    }
    return { rms: Math.sqrt(maxSum / width), peak, played, voices, silent, source: lastPlayed?.source,
      key: lastPlayed?.key, first: pcm.findIndex(x => x !== 0), direct: lastPlayed?.lowLatency };
  }

  const skin = [wav(0.1)], map = [wav(0.8)];
  const layers = [normal, 'normal-hitclap.wav', 'normal-hitfinish.wav', 'normal-hitwhistle.wav']
    .map((name, i) => wav(0.55, { name, hz: 1200 + i * 400 }));
  const chord = { map: layers, note: { hitSound: 14 }, count: 18, boost: 6, volume: 1 };
  const named = { map: [...map, wav(0.1, { name: 'tap.wav' })], note: { customSample: 'Tap.wav' } };
  const forced = { tone: 'drum', priority: true };
  const story = { ...named, note: { ...named.note, storyboard: true } };
  const delayed = { map: [wav(0.45, { lead: 720 })], seconds: 1 };
  const additions = [];
  for (const [tone, hitSound] of [['hitwhistle', 2], ['hitfinish', 4], ['hitclap', 8]]) {
    additions.push({ tone, alone: await render({ tone }),
      matched: await render({ tone, note: { hitSound } }),
      stack: await render({ tone, note: { hitSound: 14 } }) });
  }
  return {
    builtIn: await render(),
    skin: await render({ skin }),
    quiet: await render({ map: skin }),
    loud: await render({ skin, map }),
    short: await render({ map: [wav(0.4, { ms: 24 })] }),
    long: await render({ map: [wav(0.4, { ms: 96 })] }),
    padded: await render({ map: [wav(0.8, { pad: 144 })] }),
    custom: await render(named),
    autoSoft: await render({ priority: true, note: { sampleBank: 'soft' } }),
    autoDrum: await render({ note: { sampleBank: 'drum' } }),
    keepCustom: await render({ ...named, tone: 'drum' }),
    keepSkin: await render({ skin, tone: 'drum' }),
    forceCustom: await render({ ...named, ...forced }),
    forceSkin: await render({ skin, ...forced }),
    forceLayers: await render({ map: layers, note: { hitSound: 14 }, ...forced }),
    forceQuarter: await render({ map, note: { sampleVolume: 0.25 }, ...forced }),
    forceZero: await render({ map, note: { sampleVolume: 0 }, ...forced }),
    forceEmpty: await render({ skin, map: [wav(0, { ms: 0 })], ...forced }),
    forceSilent: await render({ ...named, map: [wav(0, { name: 'tap.wav' })], ...forced }),
    forceLongSilent: await render({ skin, map: [wav(0, { ms: 1000 })], seconds: 1, ...forced }),
    delayed: await render(delayed),
    forceDelayed: await render({ ...delayed, ...forced }),
    story: await render(story),
    forceStory: await render({ ...story, ...forced }),
    missingStory: await render({ ...story, map, ...forced }),
    additions,
    fullBuiltIn: await render({ volume: 1 }),
    fullQuiet: await render({ volume: 1, map: skin }),
    fullLoud: await render({ volume: 1, map }),
    quarter: await render({ map, note: { sampleVolume: 0.25 } }),
    noBoost: await render({ map, boost: 1 }),
    zero: await render({ map, note: { sampleVolume: 0 } }),
    empty: await render({ skin, map: [wav(0, { ms: 0 })] }),
    silent: await render({ skin, map: [wav(0)] }),
    fallbackLayers: await render({ note: { hitSound: 14 } }),
    importedLayers: await render({ map: layers, note: { hitSound: 14 } }),
    chord: await render(chord),
    compressed: await render({ ...chord, direct: false }),
    warnings,
  };
}

(async () => {
  const single = process.argv.includes('--single');
  const browser = await launch();
  let server;
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let url;
    if (single) url = pathToFileURL(singlePath).href;
    else ({ server, url } = await serve());
    await page.goto(url);
    await page.waitForFunction(() => !!window.ManiaAudio?.createHitSoundPlayer);
    const r = await page.evaluate(measure);
    const db = (a, b) => 20 * Math.log10(a.rms / b.rms);
    function spread(...cases) {
      const levels = cases.map(item => item.rms);
      return 20 * Math.log10(Math.max(...levels) / Math.min(...levels));
    }
    const delta = spread(r.quiet, r.loud);
    const sources = spread(r.builtIn, r.skin, r.quiet, r.loud, r.custom);
    const full = spread(r.fullBuiltIn, r.fullQuiet, r.fullLoud);
    const duration = spread(r.short, r.long);
    console.log(single ? 'offline' : 'module', '30 ms RMS, dB', JSON.stringify({
      input: 20 * Math.log10(8), delta, sources, full, duration,
      padded: db(r.padded, r.loud), quarter: db(r.quarter, r.loud),
      fallbackLayers: db(r.fallbackLayers, r.builtIn), importedLayers: db(r.importedLayers, r.loud),
      chordPeaks: [r.chord.peak, r.compressed.peak],
    }));
    let passed = 0, failed = 0;
    function check(name, condition) {
      console.log(condition ? 'PASS' : 'FAIL', name);
      if (condition) passed++;
      else failed++;
    }
    check('map > skin > built-in, custom sample selected explicitly',
      r.builtIn.source === 'built-in' && r.skin.source === 'skin' &&
      r.loud.source === 'map' && r.custom.source === 'map' && r.custom.key === 'tap.wav');
    check('18 dB recording difference reduced to at most 4 dB', delta <= 4);
    check('default, map, skin and named short samples within 6 dB at both levels',
      sources <= 6 && full <= 6 && Math.abs(db(r.skin, r.quiet)) < 0.1);
    check('short/long hits within 6 dB, trailing silence changes level by under 0.25 dB',
      duration <= 6 && Math.abs(db(r.padded, r.loud)) < 0.25);
    check('explicit note gain and boost preserved below limiter threshold',
      Math.abs(r.quarter.rms / r.loud.rms - 0.25) < 0.005 && Math.abs(r.loud.rms / r.noBoost.rms - 3) < 0.02);
    check('zero volume, empty and silent PCM suppress audible fallback',
      [r.zero, r.empty, r.silent].every(item => item.peak === 0));
    check('additional hit flags avoid stacking identical fallback clicks at full level',
      r.fallbackLayers.played === 1 && r.fallbackLayers.rms > 0 && db(r.fallbackLayers, r.builtIn) < 7);
    check('multiple imported layers stay audible and controlled',
      r.importedLayers.played === 1 && r.importedLayers.rms > 0 && Math.abs(db(r.importedLayers, r.loud)) < 8);
    const sameOutput = (a, b) => a.source === b.source && a.key === b.key && a.voices === b.voices &&
      a.rms > 0 && Math.abs(a.rms - b.rms) < 1e-6 && Math.abs(a.peak - b.peak) < 1e-6;
    check('automatic mode follows the sample bank and all three addition flags',
      r.autoSoft.key === 'built-in-soft' && r.autoDrum.key === 'built-in-drum' && r.fallbackLayers.voices === 4);
    check('manual tone with priority off keeps named map and skin audio',
      sameOutput(r.keepCustom, r.custom) && sameOutput(r.keepSkin, r.skin));
    check('priority replaces map, skin and four imported layers with just one selected voice',
      r.importedLayers.voices === 4 && r.autoDrum.voices === 1 &&
      [r.forceCustom, r.forceSkin, r.forceLayers].every(item => sameOutput(item, r.autoDrum)));
    check('priority respects note gain and silent map slots, including empty PCM above a skin sample',
      Math.abs(r.forceQuarter.rms / r.autoDrum.rms - 0.25) < 0.005 &&
      [r.forceZero, r.forceEmpty, r.forceSilent].every(item => item.peak === 0));
    check('priority keeps a full second of silent PCM silent past the analysis window',
      r.forceLongSilent.silent && r.forceLongSilent.peak === 0);
    check('a 720 ms delayed attack stays audible and can be replaced by the chosen tone',
      !r.delayed.silent && r.delayed.source === 'map' && r.delayed.first >= 0.72 * 48000 &&
      r.delayed.peak > 0 && sameOutput(r.forceDelayed, r.autoDrum));
    check('priority leaves storyboard audio unchanged and missing events silent',
      r.story.source === 'map' && r.story.key === 'tap.wav' && sameOutput(r.forceStory, r.story) &&
      r.missingStory.voices === 0 && r.missingStory.peak === 0);
    check('matching manual whistle, finish and clap are not doubled, other additions remain',
      r.additions.every(({ tone, alone, matched, stack }) => alone.key === 'built-in-' + tone &&
        alone.voices === 1 && sameOutput(matched, alone) && stack.voices === 3));
    check('18-key 6x chords limited on both paths, direct onset precedes compressor',
      [r.chord, r.compressed].every(item => item.played === 18 && item.rms > 0 && item.peak <= 1) &&
      r.chord.direct && !r.compressed.direct && r.chord.first >= 0 && r.chord.first < r.compressed.first);
    check('no decoder warnings or uncaught exceptions', !r.warnings.length && !errors.length);
    if (failed) console.error(JSON.stringify({ results: r, errors }));
    console.log('SUMMARY', passed, 'passed', failed, 'failed');
    assert.equal(failed, 0);
  } finally {
    server?.close();
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
