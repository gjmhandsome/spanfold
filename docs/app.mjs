import { readTraces, MAX_BYTES, TraceError } from './trace.mjs';
import { elapsed } from './time.mjs';

/** @typedef {import('./trace.mjs').Trace} Trace */
/** @typedef {import('./trace.mjs').Row} Row */
/** @template {keyof HTMLElementTagNameMap} T
 * @param {T} tag @param {string} [className] @param {string} [text] */
function node(tag, className = '', text = '') {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

/** @template {keyof HTMLElementTagNameMap} T @param {string} id @param {T} tag */
function get(id, tag) {
  const element = document.getElementById(id);
  if (!element || element.localName !== tag) throw new Error('Missing ' + id);
  return /** @type {HTMLElementTagNameMap[T]} */ (element);
}

const pageSize = 100;
const palette = ['#6450ce', '#09867c', '#c87419', '#3673c6', '#ac408c', '#4c7883', '#6e812e'];
const rows = get('rows', 'div');
const detail = get('detail', 'aside');
const picker = get('picker', 'dialog');
const sheet = get('sheet', 'dialog');
const menu = get('traces', 'select');
const samples = get('samples', 'select');
const examples = new Set(['sample', 'agentlab-parallel', 'agentlab-serial']);
const initial = () => examples.has(location.hash.slice(1)) ? location.hash.slice(1) : 'sample';
let current = 'sample';
const search = get('search', 'input');
const errors = get('errors', 'input');
const paste = get('paste', 'textarea');
const file = get('file', 'input');
const compact = matchMedia('(max-width:1050px)');

/** @type {Trace[]} */
let traces = [];
/** @type {Trace} */
let trace;
let selection = '';
let limit = pageSize;
let generation = 0;
/** @type {Map<string, string>} */
const colors = new Map();

/** @param {string} text @param {string} color */
function label(text, color) {
  const badge = node('span','label');
  const dot = node('span', 'dot');
  dot.style.setProperty('--color', color);
  badge.append(dot, node('span', '', text));
  return badge;
}

/** Scale only elapsed values so rounding cannot erase span differences.
 * @param {bigint} value @param {bigint} total */
function ratio(value, total) {
  return total > 0n ? Number(value * 1000000n / total) / 10000 : 0;
}

/** @param {string} name @param {string} value @param {string} [color] */
function line(name, value, color) {
  const el = node('div', 'summary-line');
  el.append(color ? label(name, color) : node('span', '', name), node('b', '', value));
  return el;
}

/** @param {Row} span */
function inspect(span) {
  const title = node('h2', '', span.name);
  const pills = node('div', 'pills');
  const status = { ok: 'OK', error:'Error', unset:'No status', unknown:'Unknown status' }[span.status];
  pills.append(label(span.service, colors.get(span.service) ?? '#555'), node('span','state ' + span.status, status));
  const times = node('div', 'duration');
  for (const [name, value] of Object.entries({Duration:span.duration, 'Start offset':span.start-trace.start})) {
    const metric = node('div','',name);
    metric.append(node('strong','',elapsed(value)));
    times.append(metric);
  }
  const timing = node('section');
  timing.append(node('h3', '', 'Time breakdown'));
  if (span.duration > 0n) {
    const meter = node('div','meter');
    meter.setAttribute('aria-hidden', 'true');
    const part = ratio(span.self, span.duration);
    for (const [color, share] of Object.entries({'#6351c8':part,'#cbc4f6':100-part})) {
      if (!share) continue;
      const bar = node('span');
      bar.style.setProperty('--share',String(share));
      bar.style.setProperty('--color',color);
      meter.append(bar);
    }
    timing.append(meter);
  }
  timing.append(line('Self time', elapsed(span.self), '#6351c8'),
    line('Child coverage', elapsed(span.covered), '#b5ade9'));
  const overlap = node('section');
  overlap.append(node('h3', '', 'Parallel work'),
    line('Time in parallel', elapsed(span.parallel)),
    line('Peak active children', String(span.peak)));
  const note = span.parallel > 0n
    ? 'At least two children ran together for ' + elapsed(span.parallel) + '. This interval counts only once toward coverage.'
    : span.childCount ? 'No children overlap inside this span. Time outside the parent is excluded.'
      : 'No direct children were recorded. Self time can include waiting or missing instrumentation.';
  overlap.append(node('p','note',note));
  const ids = node('details', 'details-id');
  ids.append(node('summary', '', 'Span and trace IDs'), node('code', '', 'Span  ' + span.id),
    node('code', '', 'Trace  ' + span.traceId));
  if (span.parentId) ids.append(node('code', '', 'Parent  ' + span.parentId));
  detail.replaceChildren(node('p','overline','Span details'),title,pills,times);
  if (span.warning) detail.append(node('p','warning',span.warning));
  detail.append(timing,overlap,ids);
}

/** @param {Row} span @param {boolean} filtered */
function renderRow(span, filtered) {
  const row = node('div', 'row' + (span.status === 'error' ? ' failed' : ''));
  row.style.setProperty('--color', colors.get(span.service) ?? '#555');
  row.style.setProperty('--indent', (filtered ? 0 : Math.min(span.depth, 5) * 14) + 'px');
  const control = node('button','columns');
  control.type = 'button';
  control.title = span.name + ' · ' + span.service;
  control.dataset.id = span.id;
  control.setAttribute('aria-pressed', String(span.id === selection && !compact.matches));
  const op = node('span','op');
  op.append(node('span','dot'),node('span','text',span.name));
  if (span.status === 'error' || span.warning) {
    const icon = node('span','alert-icon','!');
    icon.setAttribute('aria-hidden','true');
    op.append(icon);
  }
  const track = node('span','track');
  const band = node('span','band');
  track.setAttribute('aria-hidden','true');
  band.style.setProperty('--left', ratio(span.start - trace.start, trace.duration) + '%');
  band.style.setProperty('--size', ratio(span.duration, trace.duration) + '%');
  track.append(band);
  // Keep the visible operation and duration together for voice navigation.
  const description = [span.service, span.status === 'error' ? 'Error' : '', span.warning].filter(Boolean);
  control.append(op,track,node('span','time',elapsed(span.duration)),
    node('span','sr',description.join(', ')));
  control.addEventListener('click', () => {
    selection = span.id;
    rows.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed','false');
    control.setAttribute('aria-pressed', String(!compact.matches));
    inspect(span);
    if (compact.matches) sheet.showModal();
  });
  row.append(control);
  return row;
}

function renderRows() {
  const query = search.value.trim().toLowerCase();
  const matches = trace.rows.filter(row => (!errors.checked || row.status === 'error') &&
    (!query || row.name.toLowerCase().includes(query) || row.service.toLowerCase().includes(query)));
  const visible = matches.slice(0, limit);
  const selected = visible.find(span => span.id === selection) ?? visible[0];
  selection = selected?.id ?? '';
  rows.replaceChildren(...visible.map(span => renderRow(span, Boolean(query || errors.checked))));
  get('empty','p').hidden = !!visible.length;
  get('more','button').hidden = visible.length === matches.length;
  get('results','span').textContent = 'Showing ' + visible.length + ' of ' + matches.length + ' matching spans';
  if (selected) inspect(selected);
  else detail.replaceChildren(node('p','note','Select a matching span to inspect it.'));
}

function filter() {
  limit = pageSize;
  renderRows();
}

/** @param {number} index @param {boolean} sample */
function selectTrace(index, sample) {
  const next = traces[index];
  if (!next) return;
  trace = next;
  colors.clear();
  trace.services.forEach((name,i) => colors.set(name, palette[i % palette.length] ?? '#555'));
  get('mode','span').textContent = sample ? 'Sample trace' : 'Local trace';
  get('reset','button').hidden = sample;
  samples.hidden = !sample;
  samples.value = current;
  const measured = sample && current !== 'sample';
  get('comparison', 'p').hidden = !measured;
  if (measured) {
    const root = trace.rows[0];
    const parallel = current === 'agentlab-parallel';
    get('observation','span').textContent = 'Two local file lookups ' +
      (parallel ? 'overlapped for ' + elapsed(root?.parallel ?? 0n) : 'ran one at a time') +
      '. Both finished before the approval request. Each recording uses its own time scale.';
    get('order', 'a').href = 'https://gjmhandsome.github.io/trace-review/#' + (parallel ? 'approved' : 'serial');
  }
  const download = get('download','a');
  download.href = (sample ? current : 'sample') + '.json';
  download.download = 'spanfold-' + (sample ? current : 'sample') + '.json';
  get('title','h1').textContent = trace.title;
  const metrics = get('metrics','div');
  metrics.replaceChildren();
  for (const [name,value] of Object.entries({duration:trace.duration,span:trace.rows.length,service:trace.services.length,error:trace.errors})) {
    const item = node('span',name === 'error' && value ? 'alert' : '');
    const text = typeof value === 'bigint' ? elapsed(value) : String(value);
    item.append(node('strong','',text), name==='duration' ? '' : ' ' + name + (value===1?'':'s'));
    metrics.append(item);
  }
  const ticks = get('ticks','div');
  ticks.replaceChildren();
  if (trace.duration > 0n) {
    for (let i=0;i<=4;i++) {
      const tick = node('span','',elapsed(trace.duration * BigInt(i) / 4n));
      tick.style.left = i * 25 + '%';
      ticks.append(tick);
    }
  }
  const legend = get('legend','div');
  legend.replaceChildren(...trace.services.slice(0,8).map(name=>label(name, colors.get(name) ?? '#555')));
  if (trace.services.length > 8) legend.append(node('span','label','+' + (trace.services.length - 8) + ' more'));
  search.value = '';
  errors.checked = false;
  selection = trace.rows.find(row => row.parallel > 0n)?.id ?? trace.rows[0]?.id ?? '';
  filter();
  get('viewer','div').hidden = false;
  get('notice','p').textContent = '';
}

/** @param {string} input @param {boolean} sample */
function display(input, sample) {
  const result = readTraces(input);
  traces = result;
  menu.replaceChildren(...result.map((item, i) => new Option(
    (i + 1) + ' · ' + item.title.slice(0,40) + ' · ' + item.id.slice(-6),String(i))));
  menu.hidden = result.length < 2;
  selectTrace(0,sample);
}

async function loadSample(key = initial()) {
  if (!examples.has(key)) return;
  const request = ++generation;
  try {
    const response = await fetch('./' + key + '.json');
    if (!response.ok) throw new Error();
    const data = await response.text();
    if (request === generation) {
      current = key;
      display(data, true);
      if (key !== initial()) history.replaceState(null, '', '#' + key);
    }
  } catch {
    if (request === generation) {
      samples.value = current;
      get('notice','p').textContent = 'The sample could not load. Open a local JSON trace to continue.';
    }
  }
}

/** @param {File|string} source */
async function loadLocal(source) {
  const request = ++generation;
  const problem = get('problem','p');
  problem.textContent = '';
  try {
    if (source instanceof File && source.size > MAX_BYTES) throw new TraceError('Choose a file up to 5 MiB.');
    const value = typeof source === 'string' ? source : await source.text();
    if (request !== generation || !picker.open) return;
    display(value, false);
    picker.close();
  } catch (err) {
    if (request !== generation) return;
    problem.textContent = err instanceof TraceError ? err.message : 'Cannot read this file. Try a different export.';
  }
}

function positionInspector() {
  if (sheet.open) sheet.close();
  if (compact.matches) sheet.append(detail);
  else get('side','div').append(detail);
  if (trace) renderRows();
}
compact.addEventListener('change',positionInspector);
positionInspector();
menu.addEventListener('change', () => selectTrace(Number(menu.value), false));
get('open','button').addEventListener('click',()=>picker.showModal());
get('help','button').addEventListener('click',()=>get('guide','dialog').showModal());
samples.addEventListener('change', () => loadSample(samples.value));
window.addEventListener('hashchange', () => {
  if (examples.has(location.hash.slice(1))) void loadSample();
});
get('reset','button').addEventListener('click',()=>loadSample());
get('apply','button').addEventListener('click',()=>loadLocal(paste.value));
picker.addEventListener('close',()=>{
  generation++;
  paste.value = '';
  file.value = '';
  get('problem','p').textContent = '';
  if (!traces.length) void loadSample();
});
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.querySelector('button.close')?.addEventListener('click',()=>dialog.close());
}
file.addEventListener('change',()=>{
  const chosen = file.files?.[0];
  if (chosen) void loadLocal(chosen);
  file.value = '';
});
search.addEventListener('input',filter);
errors.addEventListener('change',filter);
get('clear','button').addEventListener('click',()=>{
  search.value = '';
  errors.checked = false;
  filter();
  search.focus();
});
get('more','button').addEventListener('click',()=>{
  const previous = limit;
  limit += pageSize;
  renderRows();
  rows.querySelectorAll('button')[previous]?.focus();
});
void loadSample();
