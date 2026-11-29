'use strict';

// Train dashboard: reads every button press from the REST API and lets you
// zoom through time to see when (and at what time of day) the train runs.
// Timestamps from the API are local time (Europe/Copenhagen) without offset,
// so they are parsed as local time in the browser.

const API_URL = 'api/train/detection';
const REFRESH_MS = 5_000;          // poll the API this often while the page is visible
const REDRAW_MS = 60_000;          // redraw at least this often so presets follow "now"
// Trips: the train needs about TRIP_MS for one round trip (measured 29 Nov 2026:
// two presses 44 s apart, the second right as the first trip ended). A press
// only starts a new trip if the previous trip has had time to finish; presses
// while the train is still out are not counted. The tolerance absorbs small
// speed differences and timestamps rounded to whole seconds.
const TRIP_MS = 44_000;
const TRIP_TOLERANCE_MS = 4_000;
const MIN_SPAN = 30 * 60_000;          // can't zoom in closer than 30 minutes
const MAX_BUCKETS = 120;               // timeline bar count target
const DAY_MS = 86_400_000;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const SVG_NS = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- time units
// Buckets are aligned to local calendar boundaries so "a day" is midnight to
// midnight even across DST changes.
const UNITS = [
  { u: 'minute', n: 1 }, { u: 'minute', n: 5 }, { u: 'minute', n: 15 }, { u: 'minute', n: 30 },
  { u: 'hour', n: 1 }, { u: 'hour', n: 3 }, { u: 'hour', n: 6 }, { u: 'hour', n: 12 },
  { u: 'day', n: 1 }, { u: 'week', n: 1 }, { u: 'month', n: 1 }, { u: 'month', n: 3 }, { u: 'year', n: 1 },
];
const APPROX_MS = { minute: 60_000, hour: 3_600_000, day: DAY_MS, week: 7 * DAY_MS, month: 30.44 * DAY_MS, year: 365.25 * DAY_MS };
const approx = (unit) => APPROX_MS[unit.u] * unit.n;

function floorTo(t, unit) {
  const d = new Date(t);
  switch (unit.u) {
    case 'minute': return new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), Math.floor(d.getMinutes() / unit.n) * unit.n).getTime();
    case 'hour': return new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(d.getHours() / unit.n) * unit.n).getTime();
    case 'day': return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    case 'week': return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime();
    case 'month': return new Date(d.getFullYear(), Math.floor(d.getMonth() / unit.n) * unit.n, 1).getTime();
    case 'year': return new Date(d.getFullYear(), 0, 1).getTime();
  }
}

function addUnit(t, unit, k = 1) {
  const d = new Date(t);
  const s = unit.n * k;
  switch (unit.u) {
    case 'minute': return new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes() + s).getTime();
    case 'hour': return new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + s).getTime();
    case 'day': return new Date(d.getFullYear(), d.getMonth(), d.getDate() + s).getTime();
    case 'week': return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * s).getTime();
    case 'month': return new Date(d.getFullYear(), d.getMonth() + s, 1).getTime();
    case 'year': return new Date(d.getFullYear() + s, 0, 1).getTime();
  }
}

const pickUnit = (span, maxCount) => UNITS.find((u) => span / approx(u) <= maxCount) || UNITS[UNITS.length - 1];

function unitName(unit) {
  if (unit.u === 'month' && unit.n === 3) return 'one quarter';
  return unit.n === 1 ? `one ${unit.u}` : `${unit.n} ${unit.u}s`;
}

// ---------------------------------------------------------------- formatting
const pad = (n) => String(n).padStart(2, '0');
const fmtTime = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtDate = (t, withYear) => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) });
const fmtDateTime = (t) => `${fmtDate(t, true)} ${fmtTime(t)}`;
const plural = (n, word) => `${n.toLocaleString('en-GB')} ${word}${n === 1 ? '' : 'es'}`;   // press -> presses
const slotLabel = (minuteOfDay, size) => `${pad(Math.floor(minuteOfDay / 60))}:${pad(minuteOfDay % 60)}–${pad(Math.floor((minuteOfDay + size) / 60) % 24)}:${pad((minuteOfDay + size) % 60)}`;

function bucketLabel(start, end, unit) {
  if (unit.u === 'minute' || unit.u === 'hour') {
    return `${fmtDate(start, true)}, ${fmtTime(start)}–${fmtTime(end)}`;
  }
  if (unit.u === 'day') return fmtDate(start, true);
  if (unit.u === 'week') return `Week of ${fmtDate(start, true)}`;
  if (unit.u === 'month') {
    const opts = { month: 'long', year: 'numeric' };
    const a = new Date(start).toLocaleDateString('en-GB', opts);
    return unit.n === 1 ? a : `${a} – ${new Date(end - 1).toLocaleDateString('en-GB', opts)}`;
  }
  return String(new Date(start).getFullYear());
}

function tickLabel(t, unit, span) {
  const d = new Date(t);
  if (unit.u === 'minute' || unit.u === 'hour') {
    // show the date at midnight so a multi-day zoom stays readable
    return d.getHours() === 0 && d.getMinutes() === 0 && span > DAY_MS / 2
      ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
      : fmtTime(t);
  }
  if (unit.u === 'day' || unit.u === 'week') return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  if (unit.u === 'month') return d.toLocaleDateString('en-GB', { month: 'short', year: '2-digit' });
  return String(d.getFullYear());
}

// ---------------------------------------------------------------- svg helpers
function el(name, attrs = {}, parent) {
  const node = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (parent) parent.appendChild(node);
  return node;
}

// Bar with 4px rounded top, square at the baseline.
function barPath(x, y, w, h) {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

// Whole-number y scale (counts of presses): ~4 gridlines at 1/2/5 x 10^k.
function yScale(maxValue) {
  const raw = Math.max(1, maxValue) / 4;
  const exp = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * exp).find((s) => s >= raw));
  const max = Math.max(step, Math.ceil(Math.max(1, maxValue) / step) * step);
  const ticks = [];
  for (let v = 0; v <= max; v += step) ticks.push(v);
  return { max, ticks };
}

// ---------------------------------------------------------------- tooltip
const tip = $('tooltip');
function showTip(html, evt) {
  tip.innerHTML = html;
  tip.hidden = false;
  const pad = 12;
  const { innerWidth: W, innerHeight: H } = window;
  const r = tip.getBoundingClientRect();
  let x = evt.clientX + pad;
  let y = evt.clientY - r.height - pad;
  if (x + r.width > W - 8) x = evt.clientX - r.width - pad;
  if (y < 8) y = evt.clientY + pad;
  tip.style.left = `${Math.max(8, x)}px`;
  tip.style.top = `${Math.min(H - r.height - 8, y)}px`;
}
const hideTip = () => { tip.hidden = true; };

// ---------------------------------------------------------------- state
const state = {
  times: [],            // sorted press times (ms)
  last: null,           // newest press record
  view: null,           // { start, end }
  dataStart: 0,
  dataEnd: 0,
  slot: 60,             // time-of-day resolution in minutes
  range: '7',           // active preset, or null after a manual zoom
  trips: [],            // press times that started a trip
  ignored: [],          // press times while the train was already running
  dragging: false,      // true while the user drags a zoom selection
  loading: false,
  drawnAt: 0,           // when the charts were last drawn
};

function parseTime(s) {
  // "2026-11-29T14:03:12" (optionally with fractions) -> local time
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(s || '');
  if (!m) return NaN;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)).getTime();
}

// Split presses into trip starts and presses while the train was still running.
function computeTrips(times) {
  const trips = [];
  const ignored = [];
  let lastStart = -Infinity;
  for (const t of times) {
    if (t - lastStart >= TRIP_MS - TRIP_TOLERANCE_MS) { trips.push(t); lastStart = t; }
    else ignored.push(t);
  }
  return { trips, ignored };
}
const between = (arr, a, b) => arr.slice(lowerBound(arr, a), lowerBound(arr, b));

// binary search: first index with times[i] >= t
function lowerBound(arr, t) {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] < t) lo = mid + 1; else hi = mid; }
  return lo;
}
const inView = () => state.times.slice(lowerBound(state.times, state.view.start), lowerBound(state.times, state.view.end));

function setView(start, end, range = null) {
  const lo = Math.min(state.dataStart, Date.now() - DAY_MS);
  const hi = Date.now() + 60_000;
  if (end - start < MIN_SPAN) {
    const mid = (start + end) / 2;
    start = mid - MIN_SPAN / 2;
    end = mid + MIN_SPAN / 2;
  }
  if (start < lo) { end += lo - start; start = lo; }
  if (end > hi) { start -= end - hi; end = hi; }
  state.view = { start: Math.max(lo, start), end: Math.min(hi, end) };
  state.range = range;
  render();
}

function applyPreset(range) {
  const now = Date.now();
  if (range === 'all') {
    setView(state.dataStart, now, 'all');
  } else {
    setView(now - Number(range) * DAY_MS, now, range);
  }
}

function zoomOut() {
  const { start, end } = state.view;
  const span = end - start;
  setView(start - span / 2, end + span / 2);
}

// ---------------------------------------------------------------- data
async function load() {
  if (state.loading) return;
  state.loading = true;
  try {
    const res = await fetch(API_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error(`API answered ${res.status}`);
    const rows = await res.json();
    const times = rows.map((r) => parseTime(r.timestamp)).filter(Number.isFinite).sort((a, b) => a - b);
    const changed = times.length !== state.times.length || times.some((t, i) => t !== state.times[i]);
    // Background refresh: leave the charts alone unless there is a new press,
    // or it's time to slide the window forward. Never redraw mid-drag.
    const stale = Date.now() - state.drawnAt >= REDRAW_MS;
    if (state.view && (state.dragging || (!changed && !stale))) {
      $('status').textContent = `${plural(times.length, 'press')} in total · updated ${fmtTime(Date.now())}`;
      return;
    }
    if (changed) hideTip();
    state.times = times;
    Object.assign(state, computeTrips(times));
    state.last = times.length ? times[times.length - 1] : null;
    state.dataStart = times.length ? floorTo(times[0], { u: 'day', n: 1 }) : Date.now() - DAY_MS;
    state.dataEnd = Date.now();
    $('status').textContent = `${plural(times.length, 'press')} in total · updated ${fmtTime(Date.now())}`;
    if (!state.view) applyPreset(state.range);
    else if (state.range) applyPreset(state.range);    // presets follow "now"
    else render();
  } catch (err) {
    $('status').textContent = `Could not load data: ${err.message} · retrying`;
    if (!state.view) { state.view = { start: Date.now() - 7 * DAY_MS, end: Date.now() }; render(); }
  } finally {
    state.loading = false;
  }
}

// ---------------------------------------------------------------- render
function render() {
  state.drawnAt = Date.now();
  hideTip();
  const pts = inView();
  renderTiles(pts);
  renderTimeline();
  renderTrips();
  renderHours(pts);
  renderHeatmap(pts);
  for (const b of document.querySelectorAll('[data-range]')) b.setAttribute('aria-pressed', String(b.dataset.range === state.range));
  for (const b of document.querySelectorAll('[data-slot]')) b.setAttribute('aria-pressed', String(Number(b.dataset.slot) === state.slot));
  const { start, end } = state.view;
  $('range-label').textContent = `${fmtDateTime(start)} → ${fmtDateTime(end)}`;
}

function hourCounts(pts, slot) {
  const counts = new Array((24 * 60) / slot).fill(0);
  for (const t of pts) {
    const d = new Date(t);
    counts[Math.floor((d.getHours() * 60 + d.getMinutes()) / slot)]++;
  }
  return counts;
}

function renderTiles(pts) {
  $('t-total').textContent = pts.length.toLocaleString('en-GB');
  $('t-trips').textContent = between(state.trips, state.view.start, state.view.end).length.toLocaleString('en-GB');
  const byHour = hourCounts(pts, 60);
  const max = Math.max(...byHour);
  $('t-peak').textContent = max ? `${slotLabel(byHour.indexOf(max) * 60, 60)}` : '–';
  const days = Math.max(1, (state.view.end - state.view.start) / DAY_MS);
  $('t-avg').textContent = days >= 1 && pts.length ? (pts.length / days).toLocaleString('en-GB', { maximumFractionDigits: 1 }) : '–';
  $('t-last').textContent = state.last ? (Date.now() - state.last < DAY_MS ? fmtTime(state.last) : fmtDate(state.last)) : '–';
  $('t-last').title = state.last ? fmtDateTime(state.last) : '';
}

// --- timeline -------------------------------------------------------------
function renderTimeline() {
  const host = $('timeline');
  host.innerHTML = '';
  const W = Math.max(320, host.clientWidth);
  const H = W < 600 ? 220 : 280;
  const m = { top: 12, right: 8, bottom: 28, left: 36 };
  const iw = W - m.left - m.right;
  const ih = H - m.top - m.bottom;

  const { start, end } = state.view;
  const span = end - start;
  const unit = pickUnit(span, Math.min(MAX_BUCKETS, Math.floor(iw / 4)));
  $('bucket-label').textContent = `Each bar covers ${unitName(unit)}.`;

  // buckets
  const buckets = [];
  for (let b = floorTo(start, unit); b < end; b = addUnit(b, unit)) buckets.push({ start: b, end: addUnit(b, unit), count: 0 });
  let bi = 0;
  for (const t of state.times) {
    if (t < buckets[0].start) continue;
    if (t >= end) break;
    while (bi < buckets.length && t >= buckets[bi].end) bi++;
    if (bi < buckets.length) buckets[bi].count++;
  }

  const x = (t) => m.left + ((t - start) / span) * iw;
  const ys = yScale(Math.max(...buckets.map((b) => b.count)));
  const y = (v) => m.top + ih - (v / ys.max) * ih;

  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Button presses over time' }, host);
  const clipId = 'tl-clip';
  el('rect', { x: m.left, y: 0, width: iw, height: H }, el('clipPath', { id: clipId }, el('defs', {}, svg)));

  // y grid + labels
  const grid = el('g', { class: 'grid' }, svg);
  const axis = el('g', { class: 'axis' }, svg);
  for (const v of ys.ticks) {
    if (v > 0) el('line', { x1: m.left, x2: W - m.right, y1: y(v), y2: y(v) }, grid);
    el('text', { x: m.left - 8, y: y(v) + 4, 'text-anchor': 'end' }, axis).textContent = v;
  }

  // x ticks: a coarser unit than the bars, ~6-9 labels
  const tickUnit = pickUnit(span, Math.max(4, Math.floor(iw / 45)));
  for (let t = addUnit(floorTo(start, tickUnit), tickUnit, start === floorTo(start, tickUnit) ? 0 : 1); t <= end; t = addUnit(t, tickUnit)) {
    const tx = x(t);
    if (tx < m.left + 12 || tx > W - m.right - 12) continue;
    el('line', { x1: tx, x2: tx, y1: m.top + ih, y2: m.top + ih + 4, class: 'baseline' }, axis);
    el('text', { x: tx, y: H - 8, 'text-anchor': 'middle' }, axis).textContent = tickLabel(t, tickUnit, span);
  }

  // bars (2px gap between neighbours)
  const bars = el('g', { 'clip-path': `url(#${clipId})` }, svg);
  const barNodes = [];
  for (const b of buckets) {
    const x0 = x(b.start), x1 = x(b.end);
    const w = Math.max(1, x1 - x0 - 2);
    if (b.count > 0) {
      const top = y(b.count);
      b.node = el('path', { class: 'bar', d: barPath(x0 + 1, top, w, m.top + ih - top) }, bars);
    }
    b.x0 = x0; b.x1 = x1;
    barNodes.push(b);
  }
  el('line', { class: 'baseline', x1: m.left, x2: W - m.right, y1: m.top + ih, y2: m.top + ih }, svg);

  if (!state.times.length) {
    el('text', { class: 'empty', x: m.left + iw / 2, y: m.top + ih / 2, 'text-anchor': 'middle' }, svg).textContent = 'No button presses recorded yet';
  }

  // interaction: hover = tooltip, drag = zoom to selection, click = zoom into bar
  const overlay = el('rect', { x: m.left, y: m.top, width: iw, height: ih, class: 'hit' }, svg);
  const brush = el('rect', { class: 'brush', y: m.top, height: ih, width: 0, visibility: 'hidden' }, svg);
  const toLocalX = (evt) => {
    const r = svg.getBoundingClientRect();
    return ((evt.clientX - r.left) / r.width) * W;
  };
  const bucketAt = (px) => barNodes.find((b) => px >= b.x0 && px < b.x1);
  let hovered = null;
  let drag = null;

  const setHover = (b) => {
    if (hovered && hovered.node) hovered.node.classList.remove('is-hover');
    hovered = b;
    if (b && b.node) b.node.classList.add('is-hover');
  };

  overlay.addEventListener('pointerdown', (evt) => {
    drag = { x0: toLocalX(evt), moved: false };
    state.dragging = true;
    overlay.setPointerCapture(evt.pointerId);
  });
  overlay.addEventListener('pointermove', (evt) => {
    const px = Math.min(W - m.right, Math.max(m.left, toLocalX(evt)));
    if (drag) {
      if (Math.abs(px - drag.x0) > 4) drag.moved = true;
      if (drag.moved) {
        hideTip();
        setHover(null);
        brush.setAttribute('visibility', 'visible');
        brush.setAttribute('x', Math.min(px, drag.x0));
        brush.setAttribute('width', Math.abs(px - drag.x0));
        return;
      }
    }
    const b = bucketAt(px);
    setHover(b);
    if (b) {
      const more = b.count > 0 && b.end - b.start > MIN_SPAN ? '<br><span style="opacity:.75">Click to zoom in</span>' : '';
      showTip(`${bucketLabel(b.start, b.end, unit)}<br><strong>${plural(b.count, 'press')}</strong>${more}`, evt);
    } else hideTip();
  });
  overlay.addEventListener('pointerleave', () => { if (!drag) { setHover(null); hideTip(); } });
  overlay.addEventListener('pointerup', (evt) => {
    if (!drag) return;
    const px = Math.min(W - m.right, Math.max(m.left, toLocalX(evt)));
    const t = (p) => start + ((p - m.left) / iw) * span;
    const d = drag;
    drag = null;
    state.dragging = false;
    if (d.moved) {
      setView(t(Math.min(px, d.x0)), t(Math.max(px, d.x0)));
    } else {
      const b = bucketAt(px);
      if (b && b.count > 0 && b.end - b.start > MIN_SPAN) setView(b.start, b.end);
    }
  });
  overlay.addEventListener('pointercancel', () => { drag = null; state.dragging = false; brush.setAttribute('visibility', 'hidden'); });

  $('zoom-out').disabled = state.view.start <= Math.min(state.dataStart, Date.now() - DAY_MS) + 1 && state.view.end >= Date.now() - 1;
}

// --- time of day ----------------------------------------------------------
function renderHours(pts) {
  const host = $('hours');
  host.innerHTML = '';
  const slot = state.slot;
  const counts = hourCounts(pts, slot);
  const n = counts.length;

  const W = Math.max(320, host.clientWidth);
  const H = W < 600 ? 200 : 240;
  const m = { top: 18, right: 8, bottom: 28, left: 36 };
  const iw = W - m.left - m.right;
  const ih = H - m.top - m.bottom;
  const maxVal = Math.max(...counts);
  const ys = yScale(maxVal);
  const bw = iw / n;
  const y = (v) => m.top + ih - (v / ys.max) * ih;

  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Button presses by time of day' }, host);
  const grid = el('g', { class: 'grid' }, svg);
  const axis = el('g', { class: 'axis' }, svg);
  for (const v of ys.ticks) {
    if (v > 0) el('line', { x1: m.left, x2: W - m.right, y1: y(v), y2: y(v) }, grid);
    el('text', { x: m.left - 8, y: y(v) + 4, 'text-anchor': 'end' }, axis).textContent = v;
  }
  const labelEvery = W < 600 ? 6 : 3;     // hours between x labels
  for (let h = 0; h < 24; h += labelEvery) {
    el('text', { x: m.left + ((h * 60) / slot) * bw, y: H - 8, 'text-anchor': 'start' }, axis).textContent = `${pad(h)}:00`;
  }

  const bars = el('g', {}, svg);
  const peak = maxVal > 0 ? counts.indexOf(maxVal) : -1;
  counts.forEach((c, i) => {
    const x0 = m.left + i * bw;
    let node = null;
    if (c > 0) {
      const top = y(c);
      node = el('path', { class: 'bar', d: barPath(x0 + 1, top, Math.max(1, bw - 2), m.top + ih - top) }, bars);
    }
    const hit = el('rect', { class: 'hit', x: x0, y: m.top, width: bw, height: ih }, svg);
    const label = `${slotLabel(i * slot, slot)}<br><strong>${plural(c, 'press')}</strong>${pts.length ? ` · ${Math.round((c / pts.length) * 100)}%` : ''}`;
    hit.addEventListener('pointermove', (evt) => { node && node.classList.add('is-hover'); showTip(label, evt); });
    hit.addEventListener('pointerleave', () => { node && node.classList.remove('is-hover'); hideTip(); });
  });
  if (peak >= 0) {
    const px = m.left + peak * bw + bw / 2;
    el('text', { class: 'peak-label', x: Math.min(W - m.right - 20, Math.max(m.left + 20, px)), y: y(maxVal) - 6, 'text-anchor': 'middle' }, svg).textContent = `Peak ${slotLabel(peak * slot, slot).split('–')[0]}`;
  }
  el('line', { class: 'baseline', x1: m.left, x2: W - m.right, y1: m.top + ih, y2: m.top + ih }, svg);
  if (!pts.length) {
    el('text', { class: 'empty', x: m.left + iw / 2, y: m.top + ih / 2, 'text-anchor': 'middle' }, svg).textContent = 'No presses in this period';
  }

  // table view
  const rows = counts.map((c, i) => `<tr><td>${slotLabel(i * slot, slot)}</td><td>${c}</td></tr>`).join('');
  $('hours-table').innerHTML = `<table><thead><tr><th>Time</th><th>Presses</th></tr></thead><tbody>${rows}</tbody></table>`;
}

// --- trips (running total) ------------------------------------------------
function renderTrips() {
  const host = $('trips');
  host.innerHTML = '';
  const { start, end } = state.view;
  const span = end - start;
  const trips = between(state.trips, start, end);
  const ignored = between(state.ignored, start, end);
  const n = trips.length;
  $('trips-summary').textContent = `${n.toLocaleString('en-GB')} trip${n === 1 ? '' : 's'} in this period`
    + (ignored.length ? ` · ${plural(ignored.length, 'press')} while the train was already running` : '');

  const W = Math.max(320, host.clientWidth);
  const H = W < 600 ? 200 : 240;
  const m = { top: 12, right: 8, bottom: 28, left: 36 };
  const iw = W - m.left - m.right;
  const ih = H - m.top - m.bottom;
  const x = (t) => m.left + ((t - start) / span) * iw;
  const ys = yScale(n);
  const y = (v) => m.top + ih - (v / ys.max) * ih;

  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Running total of train trips: ${n} in this period` }, host);
  const grid = el('g', { class: 'grid' }, svg);
  const axis = el('g', { class: 'axis' }, svg);
  for (const v of ys.ticks) {
    if (v > 0) el('line', { x1: m.left, x2: W - m.right, y1: y(v), y2: y(v) }, grid);
    el('text', { x: m.left - 8, y: y(v) + 4, 'text-anchor': 'end' }, axis).textContent = v;
  }
  const tickUnit = pickUnit(span, Math.max(4, Math.floor(iw / 45)));
  for (let t = addUnit(floorTo(start, tickUnit), tickUnit, start === floorTo(start, tickUnit) ? 0 : 1); t <= end; t = addUnit(t, tickUnit)) {
    const tx = x(t);
    if (tx < m.left + 12 || tx > W - m.right - 12) continue;
    el('line', { x1: tx, x2: tx, y1: m.top + ih, y2: m.top + ih + 4, class: 'baseline' }, axis);
    el('text', { x: tx, y: H - 8, 'text-anchor': 'middle' }, axis).textContent = tickLabel(t, tickUnit, span);
  }

  // step line: +1 at every trip start, drawn up to now (or the end of the view)
  const stop = Math.min(end, Math.max(Date.now(), trips[n - 1] || start));
  let d = `M${x(start)},${y(0)}`;
  trips.forEach((t, i) => { d += `H${x(t)}V${y(i + 1)}`; });
  d += `H${x(stop)}`;
  el('path', { class: 'step', d }, svg);
  el('line', { class: 'baseline', x1: m.left, x2: W - m.right, y1: m.top + ih, y2: m.top + ih }, svg);

  // markers + tooltips (skipped when there are too many to tell apart)
  const countBefore = (t) => lowerBound(trips, t + 1);
  const marks = el('g', {}, svg);
  const showMarks = n + ignored.length <= 400;
  const mark = (t, cls, label) => {
    const cx = x(t);
    const cy = y(countBefore(t));
    const dot = showMarks ? el('circle', { class: cls, cx, cy, r: cls === 'trip-dot' ? 3.5 : 3 }, marks) : null;
    const hit = el('circle', { class: 'hit', cx, cy, r: 8 }, svg);
    hit.addEventListener('pointermove', (evt) => { dot && dot.classList.add('is-hover'); showTip(label, evt); });
    hit.addEventListener('pointerleave', () => { dot && dot.classList.remove('is-hover'); hideTip(); });
  };
  if (showMarks) {
    ignored.forEach((t) => mark(t, 'ignored-dot', `${fmtDateTime(t)}:${pad(new Date(t).getSeconds())}<br>Press while the train was running, not counted`));
    trips.forEach((t, i) => mark(t, 'trip-dot', `${fmtDateTime(t)}:${pad(new Date(t).getSeconds())}<br><strong>Trip ${i + 1}</strong> in this period`));
  }
  if (n) {
    el('text', { class: 'peak-label', x: Math.min(W - m.right - 4, x(stop) - 4), y: y(n) - 8, 'text-anchor': 'end' }, svg).textContent = `${n.toLocaleString('en-GB')} trip${n === 1 ? '' : 's'}`;
  } else {
    el('text', { class: 'empty', x: m.left + iw / 2, y: m.top + ih / 2, 'text-anchor': 'middle' }, svg).textContent = 'No trips in this period';
  }
}

// --- weekday x hour heatmap -----------------------------------------------
function renderHeatmap(pts) {
  const host = $('heatmap');
  host.innerHTML = '';
  const grid = Array.from({ length: 7 }, () => new Array(24).fill(0));
  for (const t of pts) {
    const d = new Date(t);
    grid[(d.getDay() + 6) % 7][d.getHours()]++;
  }
  const max = Math.max(0, ...grid.flat());

  const W = Math.max(320, host.clientWidth);
  const m = { top: 4, right: 4, bottom: 22, left: 36 };
  const iw = W - m.left - m.right;
  const cw = iw / 24;
  const ch = Math.max(16, Math.min(30, cw));
  const H = m.top + ch * 7 + m.bottom;
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Button presses by weekday and hour' }, host);
  const axis = el('g', { class: 'axis' }, svg);
  WEEKDAYS.forEach((name, r) => {
    el('text', { x: m.left - 8, y: m.top + r * ch + ch / 2 + 4, 'text-anchor': 'end' }, axis).textContent = name;
  });
  const every = W < 600 ? 6 : 3;
  for (let h = 0; h < 24; h += every) {
    el('text', { x: m.left + h * cw, y: H - 6, 'text-anchor': 'start' }, axis).textContent = `${pad(h)}`;
  }

  const level = (v) => (v === 0 ? 0 : Math.min(6, 1 + Math.floor((v / max) * 5.999)));
  grid.forEach((row, r) => row.forEach((v, h) => {
    const lv = level(v);
    const cell = el('rect', {
      class: lv ? 'cell' : 'cell zero',
      x: m.left + h * cw, y: m.top + r * ch, width: cw, height: ch, rx: 3,
      ...(lv ? { style: `fill: var(--seq-${lv})` } : {}),
    }, svg);
    const label = `${WEEKDAYS[r]} ${slotLabel(h * 60, 60)}<br><strong>${plural(v, 'press')}</strong>`;
    cell.addEventListener('pointermove', (evt) => { cell.classList.add('is-hover'); showTip(label, evt); });
    cell.addEventListener('pointerleave', () => { cell.classList.remove('is-hover'); hideTip(); });
  }));

  const legend = document.createElement('div');
  legend.className = 'legend';
  legend.innerHTML = `<span>Fewer</span>${[1, 2, 3, 4, 5, 6].map((i) => `<i style="background: var(--seq-${i})"></i>`).join('')}<span>More${max ? ` (max ${max} in one hour)` : ''}</span>`;
  host.appendChild(legend);
}

// ---------------------------------------------------------------- wiring
for (const b of document.querySelectorAll('[data-range]')) b.addEventListener('click', () => applyPreset(b.dataset.range));
for (const b of document.querySelectorAll('[data-slot]')) b.addEventListener('click', () => { state.slot = Number(b.dataset.slot); render(); });
$('zoom-out').addEventListener('click', zoomOut);

let resizeTimer;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => state.view && render(), 150); });

// Auto refresh: poll while the tab is visible, and catch up as soon as it is shown again.
load();
setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
