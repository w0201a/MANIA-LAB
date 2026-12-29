'use strict';
// node qa/skin-storyboard-audit.cjs [--single]
// All files are generated here. Check the live storyboard pixels, including the
// renderer's cached scene, without sending any pointer or keyboard events.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { root, serve, launch, singlePath } = require('./browser-support.cjs');

async function audit(format) {
  const d = window.__maniaDebug;
  const checks = [];
  const encoder = new TextEncoder();
  const png = async (color, width, height) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, width, height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve));
    return new Uint8Array(await blob.arrayBuffer());
  };
  function zip(name, entries) {
    const local = [], central = [];
    let offset = 0, length = 0;
    for (const [file, value] of entries) {
      const key = encoder.encode(file);
      const data = typeof value === 'string' ? encoder.encode(value) : value;
      let crc = 0xffffffff;
      for (const byte of data) {
        crc ^= byte;
        for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
      const header = new DataView(new ArrayBuffer(30));
      header.setUint32(0, 0x04034b50, true);
      header.setUint16(4, 20, true);
      header.setUint16(6, 0x800, true);
      header.setUint32(14, ~crc, true);
      header.setUint32(18, data.length, true);
      header.setUint32(22, data.length, true);
      header.setUint16(26, key.length, true);
      local.push(header, key, data);
      const record = new DataView(new ArrayBuffer(46));
      record.setUint32(0, 0x02014b50, true);
      record.setUint16(4, 20, true);
      new Uint8Array(record.buffer, 6, 26).set(new Uint8Array(header.buffer, 4));
      record.setUint32(42, offset, true);
      central.push(record, key);
      offset += 30 + key.length + data.length;
      length += 46 + key.length;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, entries.length, true);
    end.setUint16(10, entries.length, true);
    end.setUint32(12, length, true);
    end.setUint32(16, offset, true);
    return new File([...local, ...central, end], name, {type: 'application/zip'});
  }

  const note = await png('white', 12, 4);
  const decoy = await png('yellow', 12, 12);
  const local = await png('blue', 34, 20);
  async function skin(label, color, width) {
    return zip(label + '.osk', [
      ['Wrapper/skin.ini', '[Mania]\nKeys: 4\n'],
      ['Wrapper/mania-note1.png', note],
      ['Wrapper/Scene.png', decoy],
      ['Wrapper/Map.png', decoy],
      ['Wrapper/Decor/Scene.png', await png(color, width, 20)],
      ['Wrapper/Decor/Twirl0.png', await png(color, width + 4, 20)],
      ['Wrapper/Decor/Twirl1.png', await png(color, width + 10, 20)],
    ]);
  }
  const first = await skin('Red', 'red', 24);
  const second = await skin('Green', 'lime', 48);
  let title;
  async function chart(label, enabled = true) {
    title = format + '-' + label;
    const osu = [
      'osu file format v14', '[General]', 'Mode: 3',
      '[Metadata]', 'Title: ' + title, 'Version: Test',
      '[Difficulty]', 'CircleSize: 4', 'OverallDifficulty: 5',
      '[Events]', 'Sprite,Foreground,Centre,"Map.png",320,240', ' F,0,0,5000,1',
      '[TimingPoints]', '0,500,4,1,0,100,1,0',
      '[HitObjects]', '64,192,4200,1,0', '192,192,6200,1,0',
    ].join('\n');
    const osb = [
      '[General]', 'UseSkinSprites: ' + Number(enabled),
      '[Events]', 'Sprite,Foreground,Centre,"DECOR\\Scene.PNG",180,240', ' F,0,0,9000,1',
      'Animation,Foreground,Centre,"Decor/Twirl.png",460,240,2,100,LoopForever', ' F,0,0,9000,1',
    ].join('\n');
    const files = [['Test.osu', osu], ['Shared.osb', osb], ['Map.png', local]];
    // An earlier basename match must never shadow a map's exact path.
    if (format === 'osz') await d.loadOsz(zip('Test.osz', [['Other/Map.png', decoy], ...files]));
    else await d.loadLooseOsu(files.map(([name, data]) => new File([data], name,
      { type: name.endsWith('.png') ? 'image/png' : 'text/plain' })));
    if (d.getState().map?.Title !== title) throw new Error('Failed to import ' + title);
  }

  // The 960 x 720 viewport maps the 640 x 480 storyboard to 1.5x. Read a
  // horizontal line immediately after drawing, before WebGL discards its buffer.
  function scan(time) {
    d.draw(time);
    const {backend, drawn} = d.getState().storyboardRender.under;
    const canvas = document.getElementById('storyboardLayer');
    const w = canvas.width, y = canvas.height >> 1;
    let row;
    if (backend === 'WebGL') {
      const gl = canvas.getContext('webgl');
      row = new Uint8Array(w * 4);
      gl.readPixels(0, y, w, 1, gl.RGBA, gl.UNSIGNED_BYTE, row);
    } else row = canvas.getContext('2d').getImageData(0, y, w, 1).data;
    const sprite = x => {
      const center = Math.round(x * w / 640);
      let left = center, right = center;
      while (left > 0 && row[4 * (left - 1) + 3] > 128) left--;
      while (right < w && row[4 * right + 3] > 128) right++;
      const rgba = Array.from(row.slice(center * 4, center * 4 + 4));
      return { rgba, width: (right - left) * 640 / w };
    };
    return {backend, drawn, scene: sprite(180), local: sprite(320), twirl: sprite(460)};
  }
  function matches(sprite, channel, width) {
    if (channel === null) return sprite.rgba[3] === 0 && sprite.width === 0;
    // The player's background dim affects intensity, but not the dominant channel.
    return Math.abs(sprite.width - width) <= 1 && sprite.rgba[3] > 250 &&
      sprite.rgba.slice(0, 3).every((value, i) => i === channel ? value > 20 : value < 5);
  }
  async function verify(label, channel = null, width = 0) {
    const count = channel === null ? 1 : 3;
    const deadline = performance.now() + 3000;
    let assets;
    do {
      assets = d.getState().storyboardAssets;
      if (assets.length === count && assets.every(item => item.imageReady)) break;
      await new Promise(resolve => requestAnimationFrame(resolve));
    } while (performance.now() < deadline);
    await d.startGame();
    try {
      d.pauseGame();
      const state = d.getState();
      const frames = [1050, 1150].map(scan);
      const storyEnd = state.skip.storyboardEnd;
      const passed = storyEnd === (channel === null ? 5000 : 9000) && state.paused && state.map?.Title === title && state.storyboardEnabled &&
        assets.length === count && assets.every(item => item.imageReady) &&
        (channel === null || assets.some(item => item.frames === 2)) &&
        frames.every((frame, i) => frame.drawn === count &&
          matches(frame.local, 2, 34) && matches(frame.scene, channel, width) &&
          matches(frame.twirl, channel, width + (i ? 10 : 4)));
      checks.push({ name: format + ' / ' + label, passed, detail: { title, storyEnd, assets, frames } });
    } finally { d.quitToMenu(); }
  }

  await d.loadSkin(first);
  await chart('skin-first');
  await verify('skin first, nested images and map priority', 0, 24);
  await d.loadSkin(second);
  await verify('replace the active skin, including both animation frames', 1, 48);
  await d.resetSkin();
  await verify('reset removes all skin sprites but retains map image');
  await chart('map-first');
  await verify('map first, no skin');
  await d.loadSkin(first);
  await verify('late import restores missing sprites', 0, 24);
  await chart('disabled', false);
  await verify('UseSkinSprites 0 blocks fallback');
  await d.loadSkin(second);
  await verify('UseSkinSprites 0 survives replacement');
  return checks;
}

async function main() {
  const mode = process.argv.includes('--single') ? 'single' : 'module';
  const version = require('../package.json').version;
  const report = {mode, version, checks: []};
  let host, browser;
  try {
    if (mode === 'module') host = await serve();
    browser = await launch();
    for (const format of ['loose', 'osz']) {
      const errors = [];
      const page = await browser.newPage({viewport: {width: 960, height: 720}, offline: mode === 'single'});
      page.on('pageerror', error => errors.push(error.message));
      try {
        await page.goto(host?.url || pathToFileURL(singlePath).href);
        await page.waitForFunction(() => !!window.__maniaDebug);
        const actual = await page.evaluate(() => window.__maniaDebug.getState().version);
        report.checks.push(...await page.evaluate(audit, format));
        report.checks.push({name: format + ' / entry version and page errors',
          passed: version === actual && errors.length === 0, detail: {actual, errors}});
      } catch (error) {
        report.checks.push({name: format + ' / runtime', passed: false, detail: {error: error.stack, errors}});
      } finally { await page.close(); }
    }
  } finally {
    await browser?.close();
    host?.server.close();
  }
  report.passed = report.checks.filter(item => item.passed).length;
  report.failed = report.checks.length - report.passed;
  for (const item of report.checks) console.log(item.passed ? 'PASS' : 'FAIL', item.name,
    item.passed ? '' : JSON.stringify(item.detail));
  const stamp = new Date().toISOString().replace(/\D/g, '');
  const filename = ['skin-storyboard-v' + version.replaceAll('.', ''), mode, stamp].join('-') + '.json';
  fs.writeFileSync(path.join(root, 'qa', 'results', filename), JSON.stringify(report, null, 2), {flag: 'wx'});
  console.log('SUMMARY', report.passed, 'passed', report.failed, 'failed', filename);
  if (report.failed) process.exitCode = 1;
}

main().catch(error => { console.error(error); process.exitCode = 1; });
