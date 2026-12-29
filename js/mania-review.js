// 结算页复盘只读取本局已经判定的部件，不修改谱面、计分或回放。
(() => {
  'use strict';

  const results = new Set(['perfect', 'great', 'good', 'ok', 'meh', 'miss']);
  const focusWidth = 8000;
  const practiceWidth = 10000;

  // 判定发生顺序可能与音符时序不同。只排序本地收集的 MISS 时间。
  function chooseFocus(times) {
    if (!times.length) return null;
    times.sort((a, b) => a - b);
    let left = 0, first = 0, count = 0;
    for (let right = 0; right < times.length; right++) {
      while (times[right] - times[left] > focusWidth) left++;
      if (right - left + 1 > count) {
        first = left;
        count = right - left + 1;
      }
    }
    const firstMiss = times[first], lastMiss = times[first + count - 1];
    const start = Math.max(0, Math.round((firstMiss + lastMiss - practiceWidth) / 2));
    return { start, end: start + practiceWidth, firstMiss, lastMiss, count };
  }

  function analyse(events = [], keyCount = 4) {
    const size = Number.isInteger(keyCount) ? Math.max(1, Math.min(18, keyCount)) : 4;
    const lanes = Array.from({ length: size }, (_, lane) => ({
      lane, hits: 0, misses: 0, early: 0, late: 0, timed: 0, mean: null
    }));
    const times = [];
    let judged = 0, misses = 0;
    for (const event of events) {
      if (!Number.isInteger(event?.lane) || !results.has(event.result)) continue;
      const row = lanes[event.lane];
      if (!row) continue;
      judged++;
      if (event.result === 'miss') {
        row.misses++;
        misses++;
        if (Number.isFinite(event.time) && event.time >= 0) times.push(event.time);
        continue;
      }
      row.hits++;
      const delta = event.offset;
      if (!Number.isFinite(delta)) continue;
      if (delta < 0) row.early++;
      if (delta > 0) row.late++;
      row.mean = ((row.mean ?? 0) * row.timed + delta) / (row.timed + 1);
      row.timed++;
    }
    return { lanes, judged, misses, focus: chooseFocus(times) };
  }

  function formatTime(ms) {
    const seconds = Math.floor(ms / 1000);
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
      + '.' + String(Math.floor(ms % 1000)).padStart(3, '0');
  }

  function formatMean(mean) {
    if (mean === null) return '—';
    const value = Number(mean.toFixed(2));
    return (value > 0 ? '+' : '') + value.toFixed(2);
  }

  function add(parent, tag, text, className) {
    const child = parent.ownerDocument.createElement(tag);
    if (text !== undefined) child.textContent = text;
    if (className) child.className = className;
    parent.append(child);
    return child;
  }

  // 一组和弦只给一个样本权重。松键、自动尾判和 MISS 不参与设备校准。
  function calibration(events, rate, current) {
    const groups = new Map();
    for (const event of events) {
      if (event.part === 'tail' || event.result === 'miss' || !Number.isFinite(event.offset)) continue;
      if (!groups.has(event.time)) groups.set(event.time, []);
      groups.get(event.time).push(event.offset / rate);
    }
    if (groups.size < 12) return null;
    function median(values) {
      values.sort((a, b) => a - b);
      const mid = values.length >> 1;
      return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
    }
    const offsets = Array.from(groups.values(), median);
    const bias = median(offsets);
    const deviation = median(offsets.map(ms => Math.abs(ms - bias)));
    const next = Math.min(100, Math.max(-100, current + Math.round(bias)));
    // 偏差不稳定时只报告观察结果，不建议为一次表现改变设备补偿。
    const stable = deviation <= 25 && Math.abs(bias) >= 3 && Math.abs(bias) >= deviation * 0.5;
    return { count: offsets.length, bias, deviation, current, next: stable && next !== current ? next : null };
  }

  function renderCalibration(container, report, apply) {
    container.replaceChildren();
    container.hidden = !report;
    if (!report) return;
    const { count, bias, current, next } = report;
    const signed = value => (value > 0 ? '+' : '') + value + ' ms';
    const info = add(container, 'div');
    const direction = Math.abs(bias) < 0.05 ? '正好' : (bias < 0 ? '偏早 ' : '偏晚 ') + Math.abs(bias).toFixed(1) + ' ms';
    add(info, 'strong', '按键中位数 · ' + direction);
    const status = add(info, 'p', count + ' 个落点 · 已换算为实际时间 · 本轮补偿 ' + signed(current));
    status.setAttribute('aria-live', 'polite');
    if (next === null) return;
    let applied = false;
    const button = add(container, 'button', '补偿调至 ' + signed(next));
    button.type = 'button';
    button.addEventListener('click', () => {
      applied = !applied;
      apply(applied ? next : current);
      button.textContent = applied ? '撤销调整' : '补偿调至 ' + signed(next);
      status.textContent = applied ? '下局生效 · 输入补偿 ' + signed(next) : '已恢复本轮补偿 ' + signed(current);
    });
  }

  function render(container, { events, keyCount, labels = [], onPractice }) {
    const report = analyse(events, keyCount);
    container.replaceChildren();
    container.hidden = !report.judged;
    if (container.hidden) return report;

    const { lanes, focus } = report;
    const canPractice = focus && typeof onPractice === 'function';
    const panel = add(container, 'details', undefined, 'mania-review');
    const title = add(panel, 'summary');
    add(title, 'strong', '逐轨分析');
    add(title, 'span', canPractice ? '查看失误片段并复练' : report.judged + ' 次判定');

    if (focus) {
      const section = add(panel, 'div', undefined, 'review-window');
      const caption = add(section, 'div');
      add(caption, 'strong', '8 秒内最多 ' + focus.count + ' 个 MISS');
      add(caption, 'p', '首个失误在 ' + formatTime(focus.firstMiss) + '，并列时选最早的片段。');
      if (canPractice) {
        const { start, end } = focus;
        const button = add(section, 'button', '复练此段 · ' + formatTime(start), 'review-practice');
        button.type = 'button';
        button.addEventListener('click', () => onPractice({ start, end }));
      }
    }

    const table = add(panel, 'table');
    table.setAttribute('aria-label', '各轨道命中、失误与谱面时间偏差');
    const headers = add(table.createTHead(), 'tr');
    for (const name of ['轨道', '命中', 'MISS', '早 / 晚', '平均偏差']) {
      add(headers, 'th', name).scope = 'col';
    }
    const body = table.createTBody();
    for (const row of lanes) {
      const tr = add(body, 'tr');
      tr.dataset.lane = row.lane;
      const track = add(tr, 'th', String(row.lane + 1));
      track.scope = 'row';
      if (labels[row.lane]) {
        const key = add(track, 'kbd', labels[row.lane]);
        key.title = key.textContent;
      }
      add(tr, 'td', row.hits);
      add(tr, 'td', row.misses, row.misses ? 'review-missed' : '');
      add(tr, 'td', row.timed ? row.early + ' / ' + row.late : '—');
      add(tr, 'td', formatMean(row.mean), 'review-mean');
    }
    add(panel, 'p', '仅统计已判定的音符，长条头尾分开。偏差按谱面毫秒计算，负值偏早，正值偏晚，零不算早晚。MISS 不计入偏差。', 'review-note');
    return report;
  }

  function renderLatency(panel, report) {
    const rows = panel.querySelector('#latencyRows');
    rows.replaceChildren();
    panel.open = false;
    panel.hidden = !report?.processing.count;
    if (panel.hidden) return;
    const format = n => n == null ? '—' : n >= 1000 ? '≥1000' : n < .1 ? '<0.1' : n.toFixed(1);
    const {input, keyboard, pointer, processing, audio, visual, invalid} = report;
    panel.querySelector('#latencySummary').textContent = input.count
      ? '接收 ' + format(input.median) + ' ms · 处理 ' + format(processing.median) + ' ms'
      : '处理 ' + format(processing.median) + ' ms';
    for (const [label, values] of [
      ['接收延迟', input], ['处理耗时', processing], ['打击声提交', audio], ['画面提交', visual]
    ]) {
      const tr = add(rows, 'tr');
      add(tr, 'th', label).scope = 'row';
      add(tr, 'td', values.count);
      add(tr, 'td', format(values.median));
      add(tr, 'td', format(values.p95));
    }
    panel.querySelector('#latencyNote').textContent =
      '本局共 ' + processing.count + ' 次按下和松开。' +
      (keyboard.count ? '键盘接收中位数 ' + format(keyboard.median) + ' ms。' : '') +
      (pointer.count ? '触屏或鼠标接收中位数 ' + format(pointer.median) + ' ms。' : '') +
      '声音只统计实际触发的打击声，画面只统计已绘制的输入。' +
      (invalid ? '其中 ' + invalid + ' 次时间戳不可用，仅统计处理耗时。' : '');
  }

  window.ManiaReview = Object.freeze({ analyse, render, calibration, renderCalibration, renderLatency });
})();
