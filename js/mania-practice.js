// Times remain absolute chart milliseconds. Only the lead-in is measured in wall time.
(() => {
  'use strict';
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const endOf = note => note.hold ? note.endTime : note.time;
  function format(time) {
    const ms = Math.round(Math.abs(time));
    return (time < 0 ? '-' : '') + Math.floor(ms / 60000) + ':' +
      String(Math.floor(ms / 1000) % 60).padStart(2, '0') + '.' + String(ms % 1000).padStart(3, '0');
  }
  function parse(text) {
    const m = /^(-)?(?:(\d+):)?(\d+)(?:[.,](\d{1,3}))?$/.exec(text.trim().replace('：', ':'));
    if (!m || (m[2] && Number(m[3]) >= 60)) return NaN;
    return (m[1] ? -1 : 1) * ((Number(m[2] || 0) * 60 + Number(m[3])) * 1000 +
      Number((m[4] || '').padEnd(3, '0')));
  }

  // Input is in playing order, after Invert and Hold Off have been applied.
  function bounds(notes) {
    const min = Math.min(0, Math.floor(notes[0]?.time || 0));
    return { min, max: Math.ceil(notes.reduce((last, n) => Math.max(last, endOf(n)), min + 1)) };
  }
  function select(notes, start, end) {
    const selected = [];
    let from = start, to = end, holds = 0;
    for (const n of notes) {
      if (n.time > end) break;
      if (endOf(n) < start) continue;
      selected.push(n);
      if (n.hold) holds++;
      from = Math.min(from, n.time);
      to = Math.max(to, endOf(n));
    }
    return { notes: selected, holds, from, to };
  }
  function dense(notes, { min, max }) {
    const span = Math.min(10000, max - min);
    let best = 0, start = min;
    for (let i = 0, j = 0; i < notes.length; i++) {
      while (notes[i].time - notes[j].time > span) j++;
      if (i - j + 1 > best) {
        best = i - j + 1;
        start = clamp(Math.round((notes[i].time + notes[j].time - span) / 2), min, max - span);
      }
    }
    return { start, end: start + span };
  }

  function createDialog(onStart) {
    const get = id => document.getElementById('practice' + id);
    const dialog = get('Dialog'), go = get('Go'), summary = get('Summary');
    const rate = get('Rate'), lead = get('Lead'), loop = get('Loop');
    const fields = [get('Start'), get('End')], ranges = [get('StartRange'), get('EndRange')];
    const band = get('Band'), bars = get('Bars');
    const saved = new WeakMap();
    let source, limits, chart;
    const ratio = ms => (ms - limits.min) / (limits.max - limits.min);
    function renderChart() {
      const counts = Array(96).fill(0);
      for (const n of source) counts[clamp(Math.floor(ratio(n.time) * counts.length), 0, counts.length - 1)]++;
      const peak = Math.max(1, ...counts);
      bars.replaceChildren(...counts.map(count => {
        const bar = document.createElement('i');
        bar.style.height = (count / peak * 100) + '%';
        return bar;
      }));
      get('Min').textContent = format(limits.min);
      get('Max').textContent = format(limits.max);
    }
    function invalid(message) {
      summary.textContent = message;
      summary.classList.add('invalid');
      band.hidden = true;
      go.disabled = true;
      return null;
    }
    function refresh() {
      if (!source) return null;
      const [a, b] = fields.map(input => parse(input.value));
      if (!source.length) return invalid('这个难度在当前 Mod 下没有可练音符，请先调整 Mod。');
      if (![a, b].every(Number.isSafeInteger)) return invalid('请输入有效时间，例如 12.5 或 0:12.500。');
      if (a >= b) return invalid('终点需要晚于起点。');
      if (a < limits.min || b > limits.max) return invalid('所选时间超出谱面范围，请参考密度图下方的时间。');
      [a, b].forEach((value, i) => {
        ranges[i].value = value;
        ranges[i].setAttribute('aria-valuetext', format(value));
      });
      const selection = select(source, a, b);
      if (!selection.notes.length) return invalid('这段没有音符，试试「最密集的 10 秒」。');
      const { from, to, notes, holds } = selection;
      band.hidden = false;
      band.style.left = ratio(from) * 100 + '%';
      band.style.width = (ratio(to) - ratio(from)) * 100 + '%';
      summary.classList.remove('invalid');
      summary.textContent = notes.length + ' 个音符 · ' + holds + ' 根长条 · ' +
        ((to - from) / 1000 / Number(rate.value)).toFixed(2) + ' 秒' +
        (from < a || to > b ? ' · 含完整长条 ' + format(from) + ' – ' + format(to) : '');
      go.disabled = false;
      return { ...selection, start: a, end: b, rate: Number(rate.value), lead: Number(lead.value), loop: loop.checked };
    }
    function setRange(start, end) {
      fields[0].value = format(clamp(start, limits.min, limits.max - 1));
      fields[1].value = format(clamp(end, limits.min + 1, limits.max));
      refresh();
    }
    function open(map, notes, title, initialRate, suggestion) {
      if (dialog.open) return;
      chart = map;
      source = notes;
      limits = bounds(notes);
      const previous = saved.get(map);
      get('Song').textContent = title;
      const speeds = [...new Set([0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1, 1.1, 1.2, 1.25, 1.5, initialRate, previous?.rate].filter(Number.isFinite))];
      rate.replaceChildren(...speeds.sort((a, b) => a - b).map(v => new Option(v.toFixed(2) + '×', v)));
      rate.value = previous?.rate ?? initialRate;
      lead.value = previous?.lead ?? 2000;
      loop.checked = previous?.loop ?? true;
      for (const input of ranges) { input.min = limits.min; input.max = limits.max; }
      renderChart();
      const range = suggestion || previous || { start: limits.min, end: limits.max };
      setRange(range.start, range.end);
      dialog.showModal();
    }
    ranges.forEach((input, i) => input.oninput = () => {
      if (!dialog.open || !source) return;
      const value = Number(input.value);
      const other = Number(ranges[1-i].value);
      fields[i].value = format(i ? Math.max(value, other + 1) : Math.min(value, other - 1));
      refresh();
    });
    fields.forEach(input => {
      input.oninput = refresh;
      input.onblur = () => { if (Number.isSafeInteger(parse(input.value))) input.value = format(parse(input.value)); };
    });
    rate.onchange = refresh;
    get('Full').onclick = () => { if (source) setRange(limits.min, limits.max); };
    get('Dense').onclick = () => {
      if (!source) return;
      const range = dense(source, limits);
      setRange(range.start, range.end);
    };
    get('Cancel').onclick = () => dialog.close();
    get('Form').onsubmit = event => {
      event.preventDefault();
      const plan = refresh();
      if (!plan) return;
      const { start, end, rate, lead, loop } = plan;
      saved.set(chart, { start, end, rate, lead, loop });
      dialog.close();
      onStart(chart, plan);
    };
    dialog.onclose = () => {
      if (!dialog.open) { source = null; chart = null; }
    };
    return { open };
  }
  window.ManiaPractice = { parse, format, select, bounds, dense, createDialog };
})();
