const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { root, serve, launch } = require('./browser-support.cjs');

function makeSilentWav() {
  const sampleRate = 22050;
  const sampleCount = Math.round(sampleRate * 0.1);
  const dataSize = sampleCount;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate, 28);
  buffer.writeUInt16LE(1, 32);
  buffer.writeUInt16LE(8, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);
  buffer.fill(128, 44);
  return [...buffer];
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeStoredZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, input] of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const data = Buffer.isBuffer(input) ? input : Buffer.from(input);
    const crc = crc32(data);
    const local = Buffer.alloc(30 + nameBytes.length + data.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    nameBytes.copy(local, 30);
    data.copy(local, 30 + nameBytes.length);
    locals.push(local);

    const central = Buffer.alloc(46 + nameBytes.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBytes.copy(central, 46);
    centrals.push(central);
    offset += local.length;
  }
  const centralOffset = offset;
  const centralSize = centrals.reduce((sum, item) => sum + item.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(centralOffset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, ...centrals, end]);
}

(async () => {
  const { server, url } = await serve();
  const browser = await launch();
  const checks = [];
  const errors = [];
  const test = async (name, fn) => {
    try {
      const detail = await fn();
      checks.push({ name, passed: true, detail });
      console.log('PASS', name, JSON.stringify(detail ?? ''));
    } catch (error) {
      checks.push({ name, passed: false, error: error.stack });
      console.log('FAIL', name, error.message);
    }
  };

  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    await page.waitForFunction(() => !!window.__maniaDebug);

    const osuText = [
      'osu file format v14',
      '[General]',
      'AudioFilename: song.mp3',
      'Mode: 3',
      '[Metadata]',
      'Title: Storyboard Sample Audit',
      'Version: Test',
      '[Difficulty]',
      'CircleSize: 4',
      'OverallDifficulty: 8',
      '[TimingPoints]',
      '0,500,4,1,0,100,1,0',
      '[HitObjects]',
      '256,192,4000,1,0',
    ].join('\n');
    const osbText = [
      '[General]',
      'UseSkinSprites: 0',
      '[Events]',
      'Sample,2500,Foreground,"click.wav",80',
      'Sample,2550,Foreground,click.wav,0',
    ].join('\n');
    const wavBytes = makeSilentWav();

    await test('browser / load loose .osu + shared .osb samples', async () => {
      const state = await page.evaluate(async ({ osuText, osbText, wavBytes }) => {
        const files = [
          new File([osuText], 'sample.osu', { type: 'text/plain' }),
          new File([osbText], 'sample.osb', { type: 'text/plain' }),
          new File([new Uint8Array(wavBytes)], 'click.wav', { type: 'audio/wav' }),
        ];
        await __maniaDebug.loadLooseOsu(files);
        return __maniaDebug.getState();
      }, { osuText, osbText, wavBytes });
      assert.equal(state.storyboardSamples, 2, JSON.stringify(state));
      assert.equal(state.hitsounds.lastLoad.requested, 1, JSON.stringify(state.hitsounds));
      assert.equal(state.hitsounds.lastLoad.loaded, 1, JSON.stringify(state.hitsounds));
      assert(state.skip.storyboardEnd >= 2550, JSON.stringify(state.skip));
      return { samples: state.storyboardSamples, storyboardEnd: state.skip.storyboardEnd, load: state.hitsounds.lastLoad };
    });

    await test('browser / samples follow song clock and skip zero-volume events', async () => {
      await page.evaluate(() => {
        const input = document.getElementById('autoSkipIntro');
        input.checked = true;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await page.evaluate(() => __maniaDebug.startGame());
      await page.waitForTimeout(1700);
      await page.evaluate(() => __maniaDebug.pauseGame());
      const state = await page.evaluate(() => __maniaDebug.getState());
      assert.equal(state.storyboardSamples, 2, JSON.stringify(state));
      assert.equal(state.storyboardSamplesPlayed, 1, JSON.stringify(state));
      assert.equal(state.storyboardSampleIndex, 2, JSON.stringify(state));
      assert.equal(state.hitsounds.played, 1, JSON.stringify(state.hitsounds));
      return { songMs: state.songMs, samplesPlayed: state.storyboardSamplesPlayed, sampleIndex: state.storyboardSampleIndex, hitsounds: state.hitsounds.played };
    });

    await test('browser / paused clock does not replay an already consumed sample', async () => {
      const before = await page.evaluate(() => __maniaDebug.getState());
      await page.waitForTimeout(80);
      const after = await page.evaluate(() => __maniaDebug.getState());
      assert.equal(after.storyboardSamplesPlayed, before.storyboardSamplesPlayed);
      assert.equal(after.hitsounds.played, before.hitsounds.played);
      return { before: before.storyboardSamplesPlayed, after: after.storyboardSamplesPlayed };
    });

    await test('browser / .osz shared .osb samples apply to the loaded difficulty', async () => {
      await page.evaluate(() => __maniaDebug.quitToMenu());
      const archive = makeStoredZip([
        ['sample.osu', osuText],
        ['shared.osb', osbText],
        ['click.wav', Buffer.from(wavBytes)],
      ]);
      const state = await page.evaluate(async archiveBytes => {
        await __maniaDebug.loadOsz(new File([new Uint8Array(archiveBytes)], 'sample.osz', { type: 'application/octet-stream' }));
        return __maniaDebug.getState();
      }, [...archive]);
      assert.equal(state.storyboardSamples, 2, JSON.stringify(state));
      assert.equal(state.hitsounds.lastLoad.loaded, 1, JSON.stringify(state.hitsounds));
      assert(state.skip.storyboardEnd >= 2550, JSON.stringify(state.skip));
      return { samples: state.storyboardSamples, storyboardEnd: state.skip.storyboardEnd, load: state.hitsounds.lastLoad };
    });

    await test('browser / zero-frame PCM stays silent and malformed files still warn', async () => {
      const empty=Buffer.from(wavBytes.slice(0,44));
      empty.writeUInt32LE(36,4);empty.writeUInt32LE(0,40);
      const result=await page.evaluate(async ({empty,normal})=>{
        const warnings=[];
        const player=ManiaAudio.createHitSoundPlayer({readEntry:()=>{},onWarning:message=>warnings.push(message)});
        const entry=(name,bytes)=>({name,file:new File([new Uint8Array(bytes)],name)});
        await player.load([entry('normal-hitnormal.wav',normal)],null,{source:'skin'});
        const loaded=await player.load([entry('normal-hitnormal.wav',empty), entry('broken.wav',new Array(44).fill(0))]);
        const custom=player.play({customSample:'normal-hitnormal.wav'});
        const standard=player.play({});
        const voices=player.getState().voices;
        player.clear();
        const fallback=player.play({});
        player.stopAll();
        return {loaded,custom,standard,voices,fallback,warnings};
      },{empty:[...empty],normal:wavBytes});
      assert.deepEqual(result.loaded,{requested:2,loaded:1,failed:1});
      assert(!result.custom&&!result.standard&&result.voices===0&&result.fallback);
      assert.equal(result.warnings.length,1);
      assert.match(result.warnings[0],/broken\.wav/);
      return {silent:!result.standard,malformedRejected:result.loaded.failed};
    });

    await test('browser / no uncaught runtime errors', () => {
      assert.deepEqual(errors, []);
      return { errors };
    });
    await page.close();
  } finally {
    await browser.close();
    server.close();
    const report = {
      at: new Date().toISOString(),
      checks,
      errors,
      passed: checks.filter(check => check.passed).length,
      failed: checks.filter(check => !check.passed).length,
    };
    fs.writeFileSync(path.join(root, 'qa/results/storyboard-sample-audit.json'), JSON.stringify(report, null, 2));
    console.log(`SUMMARY ${report.passed} passed, ${report.failed} failed`);
    process.exitCode = report.failed ? 1 : 0;
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
