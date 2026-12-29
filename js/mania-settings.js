// Only the preferences registered here can cross browser origins. Never enumerate all site data.
(() => {
  'use strict';
  const FORMAT = 'mania-lab-settings';
  const MAX_BYTES = 128 * 1024;
  // The backup field stays compatible with existing files; live HUD settings use the active key.
  const HUD = 'mania-hud-layout-v1';
  const labels = {
    input: '键位与判定', audio: '音量与音频', visual: '轨道与画面',
    hud: 'HUD 组件布局', mods: 'Mod 与倍率', playback: '跳过与难度排序'
  };
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const within = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
  const invalid = message => { throw new Error(message); };
  function parse(text) {
    try { return JSON.parse(text); }
    catch { invalid('无法读取 JSON，请选择完整的设置备份。'); }
  }

  // DOM ids, localized labels and skin metadata come from the current game, never from the file.
  function layoutData(layout, exporting = false) {
    const fields = ['x', 'y', 'size', 'opacity', 'follow', 'visible', 'scope'];
    const definitions = window.ManiaHUD.defaults;
    if (!object(layout) || ![1,2].includes(layout.version) || typeof layout.followSkin !== 'boolean' ||
        !object(layout.components) || Object.keys(layout.components).length !== definitions.length ||
        Object.keys(layout).some(key => !['version', 'followSkin', 'components'].includes(key))) {
      invalid('HUD 布局不完整或版本不受支持。');
    }
    const components = {};
    for (const { id } of definitions) {
      const c = layout.components[id];
      if (!object(c) || !within(c.x, 0, 100) || !within(c.y, 0, 100) ||
          !within(c.size, 25, 250) || !within(c.opacity, 0, 100) ||
          typeof c.visible !== 'boolean' || typeof c.follow !== 'boolean' ||
          (!['screen', 'track'].includes(c.scope) && !(layout.version===1 && c.scope===undefined)) ||
          (!exporting && Object.keys(c).some(key => !fields.includes(key)))) {
        invalid('HUD 组件参数无效，请重新导出备份。');
      }
      components[id] = Object.fromEntries(fields.map(key => [key, c[key]]));
      if(layout.version===1&&!c.follow)components[id].scope='track';
      components[id].scope??='screen';
    }
    return JSON.stringify({version: 2, followSkin: layout.followSkin, components});
  }

  function registry({modControls, normaliseKeyCode, actionDefaults}) {
    const keys = new Map();
    const add = (group, names, valid) => {
      for (const name of names.split(' ')) keys.set('mania-' + name, {group, valid});
    };
    const flag = (group, names) => add(group, names, value => value === '0' || value === '1');
    const choice = (group, name, ...options) => add(group, name, value => options.includes(value));
    const range = (group, names, min, max) => add(group, names, value =>
      value.length <= 30 && /^-?\d+(?:\.\d+)?$/.test(value) && within(Number(value), min, max));
    const code = value => value.length <= 32 && value === normaliseKeyCode(value) && !!value;
    for (const name of Object.keys(actionDefaults)) add('input', 'action-' + name, code);
    for (let count = 1; count <= 18; count++) {
      for (let lane = 0; lane < count; lane++) add('input', 'key-' + count + '-' + lane, code);
    }
    range('input', 'input-offset', -100, 100);
    choice('input', 'timing-feedback', 'timing', 'grade', 'minimal');
    choice('input', 'canvas-latency', 'auto', 'fast', 'standard');
    range('audio', 'master-volume music-volume hitsound-volume', 0, 1);
    range('audio', 'hitsound-boost', 1, 6);
    range('audio', 'audio-offset', -200, 200);
    flag('audio', 'low-latency-hits prefer-builtin-hit');
    choice('audio', 'builtin-hit-tone', 'auto', 'normal', 'soft', 'drum', 'hitwhistle', 'hitfinish', 'hitclap');
    flag('visual', 'judge-guide lane-glow lane-separators show-key-hints health-enabled show-storyboard video-bg');
    range('visual', 'track-opacity line-position hit-flash-strength bg-dim', 0, 100);
    range('visual', 'track-top track-bottom track-left track-right', 0, 40);
    range('visual', 'playfield-width', 70, 150);
    range('visual', 'playfield-height', 60, 100);
    range('visual', 'playfield-offset-x playfield-offset-y', -100, 100);
    range('visual', 'line-width', .3, 1);
    range('visual', 'line-size health-size', 2, 16);
    range('visual', 'health-width', 20, 100);
    range('visual', 'health-y', 4, 96);
    range('visual', 'scroll-speed', .1, 8);
    range('visual', 'glow-height', .1, 1);
    range('visual', 'hit-flash-duration', 30, 500);
    range('visual', 'combo-scale', .6, 2);
    range('visual', 'combo-y', 120, 680);
    range('visual', 'bg-blur', 0, 24);
    choice('visual', 'health-style', 'side', 'top');
    choice('visual', 'health-side', 'left', 'right');
    choice('visual', 'hit-flash-color', 'white', 'skin');
    choice('visual', 'scroll-direction', 'down', 'up');
    choice('visual', 'storyboard-fit', 'native', 'cover', 'stretch');
    keys.set(HUD, {group: 'hud', valid: value => !!layoutData(parse(value))});
    for (const {storage} of Object.values(modControls)) flag('mods', storage.slice(6));
    choice('mods', 'mod-last-changed', ...Object.keys(modControls));
    flag('mods', 'mod-perfect-require sd-restart perfect-restart muted-inverse muted-hitsounds muted-metronome');
    flag('mods', 'custom-score-enabled da-extended da-override-hp da-override-od rate-pitch');
    range('mods', 'custom-score-multiplier', .05, 1);
    range('mods', 'od-adjust', -15, 15);
    range('mods', 'da-hp', 0, 11);
    range('mods', 'easy-retries', 0, 10);
    range('mods', 'muted-combo', 0, 500);
    range('mods', 'fast-rate', 1.01, 2);
    range('mods', 'slow-rate', .5, .99);
    range('mods', 'flashlight-size', .5, 3);
    range('mods', 'cover-coverage', 20, 80);
    choice('mods', 'cover-direction', 'top', 'bottom');
    flag('playback', 'auto-skip-intro skip-silence skip-outro autoplay-skip-silence autoplay-skip-outro');
    choice('playback', 'autoplay-timeline', 'music', 'notes');
    choice('playback', 'difficulty-sort', 'stars', 'duration', 'bpm', 'keys', 'notes', 'name');
    choice('playback', 'difficulty-sort-order', 'asc', 'desc');
    return keys;
  }

  function validate(data, keys, {actionDefaults, modControls}) {
    if (!object(data) || data.format !== FORMAT || data.version !== 1 ||
        typeof data.appVersion !== 'string' || !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(data.appVersion) ||
        Object.keys(data).some(k => !['format','version','appVersion','settings'].includes(k)) ||
        !object(data.settings) || !Object.keys(data.settings).length) {
      invalid('请选择受支持的 MANIA LAB 设置备份。');
    }
    const settings = data.settings;
    for (const [key, value] of Object.entries(settings)) {
      const rule = keys.get(key);
      if (!rule) invalid('备份包含不支持的字段，已取消导入。');
      if (typeof value !== 'string' || !rule.valid(value)) invalid(labels[rule.group] + '中有无效值（' + key + '）。');
    }
    const actions = Object.entries(actionDefaults).map(([id, fallback]) => settings['mania-action-' + id] ?? fallback);
    if (new Set(actions).size !== actions.length) invalid('操作快捷键有重复。');
    for (let count = 1; count <= 18; count++) {
      const lanes = new Set();
      for (let i = 0; i < count; i++) {
        const key = settings['mania-key-' + count + '-' + i];
        if (!key) continue;
        if (lanes.has(key)) invalid(count + 'K 的轨道键位有重复。');
        if (key === 'Escape' || actions.includes(key)) invalid(count + 'K 的轨道键与操作快捷键冲突。');
        lanes.add(key);
      }
    }
    const enabled = Object.keys(modControls).filter(id => settings[modControls[id].storage] === '1');
    if (enabled.some(a => enabled.some(b => a !== b && window.ManiaModRules.conflict(a, b)))) {
      invalid('备份中有不能同时启用的 Mod。');
    }
    return settings;
  }

  // Normal gameplay can fall back to memory. A restore must be persisted before reloading.
  function commit(changes) {
    const done = [];
    try {
      const target = window.localStorage;
      if (!target) throw new Error();
      const write = (key, value) => {
        if (value === null) target.removeItem(key);
        else target.setItem(key, value);
        if (target.getItem(key) !== value) throw new Error();
      };
      const previous = changes.map(({key, value}) => ({key, value, old: target.getItem(key)}));
      // Free space before growing existing records. Reverse the writes in reverse order on failure.
      previous.sort((a, b) => (a.value?.length ?? 0) - (a.old?.length ?? 0) -
                               ((b.value?.length ?? 0) - (b.old?.length ?? 0)));
      for (const {key, value, old} of previous) {
        if (old === value) continue;
        write(key, value);
        done.push(() => write(key, old));
      }
    } catch {
      let restored = true;
      for (const undo of done.reverse()) {
        try { undo(); } catch { restored = false; }
      }
      invalid(restored ? '写入失败，未应用备份。请检查站点存储权限或可用空间。'
                       : '写入失败，部分原设置未能恢复。请保留当前页面并导出设置。');
    }
  }

  // Earlier versions wrote a fraction to storage but required percentages in backups.
  function healthWidthPercent(storage) {
    const stored=storage.getItem('mania-health-width');
    const ratio=Number(stored);
    return within(ratio,.2,1) ? String(Math.round(ratio*100)) : stored;
  }

  function create(options) {
    const {storage, version, hud, canRestore, cancelCapture} = options;
    const keys = registry(options);
    const byId = id => document.getElementById(id);
    const dialog = byId('settingsPreview'), groups = byId('settingsGroups');
    const status = byId('settingsPortabilityStatus'), input = byId('settingsInput');
    const load = byId('importSettingsBtn'), save = byId('exportSettingsBtn');
    const apply = byId('settingsApply'), hint = status.textContent;
    let idle = false, generation = 0, changes = [];
    const ready = () => idle && canRestore();
    function notify(text, state = '') {
      status.dataset.state = state;
      status.textContent = text;
    }
    function getValue(key) {
      if(key === 'mania-health-width')return healthWidthPercent(storage);
      if(key !== HUD)return storage.getItem(key);
      const {key:activeKey,legacyKey}=window.ManiaHUD;
      return storage.getItem(activeKey)!==null||storage.getItem(legacyKey)!==null ? layoutData(hud.exportLayout(),true) : null;
    }
    save.onclick = () => {
      if (!ready()) return;
      cancelCapture();
      try {
        const settings = {};
        for (const key of keys.keys()) {
          const value = getValue(key);
          if (value !== null) settings[key] = value;
        }
        // An action may have been rebound since an inactive layout was last played.
        // Export the same bindings that switching to that layout would produce, without saving them.
        for (let count = 1; count <= 18; count++) {
          const prefix = 'mania-key-' + count + '-';
          if (!Object.hasOwn(settings, prefix + '0')) continue;
          options.resolveLaneCodes(count).forEach((value, lane) => { settings[prefix + lane] = value; });
        }
        const data = {format: FORMAT, version: 1, appVersion: version, settings};
        validate(data, keys, options);
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type:'application/json'}));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'mania-settings-' + new Date().toISOString().slice(0, 19).replaceAll(':', '-') + '.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        notify('已生成备份，包含 ' + Object.keys(settings).length + ' 项设置。', 'success');
      } catch (error) { notify('无法导出。' + error.message, 'error'); }
    };
    const selected = () => changes.filter(item => item.toggle.checked);
    function updateCount() {
      const n = selected().length;
      apply.disabled = n === 0;
      byId('settingsChanges').textContent = '将更改 ' + n + ' 项';
    }
    function preview(data) {
      const settings = validate(data, keys, options);
      groups.replaceChildren();
      changes = [];
      for (const [group, label] of Object.entries(labels)) {
        const toggle = document.createElement('input');
        toggle.type = 'checkbox';
        toggle.dataset.group = group;
        toggle.checked = true;
        const edits = [];
        for (const [key, rule] of keys) {
          if (rule.group !== group) continue;
          const value = key===HUD&&settings[key]!=null ? layoutData(parse(settings[key])) : settings[key]??null;
          if (value !== getValue(key)) edits.push({key, value, toggle});
        }
        if (!edits.length) continue;
        const row = document.createElement('label'), title = document.createElement('span');
        const detail = document.createElement('small');
        const reset = edits.filter(item => item.value === null).length;
        title.textContent = label;
        detail.textContent = [edits.length > reset && '更新 ' + (edits.length - reset) + ' 项',
                              reset && '恢复默认 ' + reset + ' 项'].filter(Boolean).join(' · ');
        row.append(toggle, title, detail);
        groups.append(row);
        changes.push(...edits);
      }
      if (!changes.length) return notify('备份与当前设置相同，无需恢复。', 'success');
      byId('settingsSource').textContent = '来自 MANIA LAB v' + data.appVersion + '，请选择要应用的更改。';
      updateCount();
      dialog.showModal();
    }
    load.onclick = () => {
      if (!ready()) return;
      cancelCapture();
      input.click();
    };
    input.onchange = async () => {
      const file = input.files?.[0];
      input.value = '';
      if (!file || !ready() || dialog.open) return;
      const request = ++generation;
      try {
        if (file.size > MAX_BYTES) invalid('设置文件超过 128 KB，请确认所选文件。');
        const text = await file.text();
        if (request !== generation || !ready()) return;
        notify(hint);
        preview(parse(text));
      } catch (error) {
        if (request === generation) notify('导入失败。' + error.message, 'error');
      }
    };
    groups.onchange = updateCount;
    byId('settingsCancel').onclick = () => dialog.close();
    dialog.onclose = () => { changes = []; };
    dialog.addEventListener('drop', event => { event.preventDefault(); event.stopPropagation(); });
    apply.onclick = () => {
      const edits = selected();
      if (!dialog.open || !ready() || !edits.length) return;
      apply.disabled = true;
      try {
        const {key:activeKey,legacyKey}=window.ManiaHUD;
        commit(edits.flatMap(edit=>{
          if(edit.key!==HUD)return [edit];
          const current={key:activeKey,value:edit.value};
          return edit.value===null ? [current,{key:legacyKey,value:null}] : [current];
        }));
      }
      catch (error) {
        dialog.close();
        notify(error.message, 'error');
        return;
      }
      location.reload();
    };
    return {
      get open() { return dialog.open; },
      setIdle(value) {
        idle = value;
        generation++;
        load.disabled = save.disabled = !value;
        if (!value && dialog.open) dialog.close();
        notify(value ? hint : '请返回菜单后再备份或恢复设置。');
      }
    };
  }
  window.ManiaSettings = Object.freeze({create,healthWidthPercent});
})();
