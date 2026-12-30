import { coverage } from './time.mjs';

export const MAX_BYTES = 5 * 1024 * 1024;
export const MAX_SPANS = 5000;
const MAX_TIMESTAMP = (1n << 64n) - 1n;

/** Expected errors contain field names and positions only. */
export class TraceError extends Error {}

/** @param {unknown} value @param {string} field @returns {Record<string, unknown>} */
function record(value, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TraceError('Expected an object for ' + field + '.');
  return /** @type {Record<string, unknown>} */ (value);
}

/** @param {unknown} value @param {string} field @returns {unknown[]} */
function list(value, field) {
  if (!Array.isArray(value)) throw new TraceError('Expected an array for ' + field + '.');
  return value;
}

/** @param {unknown} value @param {number} length @param {string} field */
function id(value, length, field) {
  if (typeof value !== 'string' || value.length !== length || !/^[a-f0-9]+$/i.test(value) || /^0+$/.test(value)) {
    throw new TraceError(field + ' must contain ' + length + ' hexadecimal characters and cannot be all zeroes.');
  }
  return value.toLowerCase();
}

/** @param {unknown} value @param {string} field */
function timestamp(value, field) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === 'string' && /^\d{1,20}$/.test(value) && BigInt(value) <= MAX_TIMESTAMP) return BigInt(value);
  throw new TraceError('Use an unsigned decimal string for ' + field + ' to preserve nanoseconds.');
}

/** @param {unknown} value @param {string} fallback */
function label(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ').trim();
  return text.length > 200 ? text.slice(0, 199) + '…' : text || fallback;
}

/** Ignore all resource attributes except service.name. @param {unknown} resource */
function serviceName(resource) {
  if (resource == null) return 'Unknown service';
  const attributes = record(resource, 'resource').attributes;
  for (const item of list(attributes ?? [], 'resource.attributes')) {
    const attribute = record(item, 'resource attribute');
    if (attribute.key === 'service.name') return label(record(attribute.value, 'service.name').stringValue, 'Unknown service');
  }
  return 'Unknown service';
}

/** @param {unknown} value @param {string} service */
function readSpan(value, service) {
  const span = record(value, 'span');
  const traceId = id(span.traceId, 32, 'traceId');
  const spanId = id(span.spanId, 16, 'spanId');
  const parent = span.parentSpanId;
  const parentId = parent === undefined || parent === '' || parent === null ? null : id(parent, 16, 'parentSpanId');
  const start = timestamp(span.startTimeUnixNano, 'startTimeUnixNano');
  const end = timestamp(span.endTimeUnixNano, 'endTimeUnixNano');
  if (end < start) throw new TraceError('A span ends before it starts.');
  const code = span.status == null ? 0 : record(span.status, 'status').code ?? 0;
  const status = code === 2 ? 'error' : code === 1 ? 'ok' : code === 0 ? 'unset' : 'unknown';
  return { traceId, id: spanId, name: label(span.name, 'Unnamed span'), service, parentId, start, end, status };
}

/** @typedef {ReturnType<typeof readSpan>} Span */

/**
 * Lay out a forest, even when a sampled export omits an ancestor.
 * Every span has at most one parent. Nodes unreachable from any root form
 * or depend on a cycle. The iterative walk also handles very deep exports.
 * @param {string} traceId
 * @param {Map<string, Span>} spans
 */
function assemble(traceId, spans) {
  /** @type {Map<string, Span[]>} */
  const children = new Map();
  /** @type {Span[]} */
  const roots = [];
  const ordered = [...spans.values()].sort((a,b) =>
    a.start < b.start ? -1 : a.start > b.start ? 1 : a.id.localeCompare(b.id));
  const first = ordered[0];
  if (!first) throw new TraceError('No spans found in trace.');
  let end = first.end;
  for (const span of ordered) {
    if (span.end > end) end = span.end;
    if (!span.parentId || !spans.has(span.parentId)) {
      roots.push(span);
    } else {
      const group = children.get(span.parentId) ?? [];
      group.push(span);
      children.set(span.parentId, group);
    }
  }
  const queue = [...roots].reverse().map(span => ({span, depth: 0}));
  const rows = [];
  while (queue.length) {
    const current = queue.pop();
    if (!current) break;
    const {span, depth} = current;
    const direct = children.get(span.id) ?? [];
    const parent = span.parentId && spans.get(span.parentId);
    const warning = span.parentId && !parent ? 'Parent missing from export'
      : parent && (span.start < parent.start || span.end > parent.end) ? 'Outside parent interval'
      : span.status === 'unknown' ? 'Unknown status code' : '';
    rows.push({ ...span, depth, warning, childCount: direct.length, ...coverage(span, direct) });
    for (const child of [...direct].reverse()) queue.push({span: child, depth: depth + 1});
  }
  if (rows.length !== spans.size) throw new TraceError('Parent references form a cycle.');
  return {
    id: traceId, title: roots[0]?.name ?? 'Trace', rows,
    start: first.start, duration: end - first.start,
    services: [...new Set(rows.map(row => row.service))],
    errors: rows.filter(row => row.status === 'error').length,
    warnings: rows.filter(row => row.warning).length,
  };
}

/** @typedef {ReturnType<typeof assemble>} Trace */
/** @typedef {Trace['rows'][number]} Row */

/**
 * Parse a single OTLP/HTTP JSON trace request. The returned objects do not
 * hold the input, span attributes, event payloads or status messages.
 * @param {string} text
 * @returns {Trace[]}
 */
export function readTraces(text) {
  if (typeof text !== 'string' || text.length > MAX_BYTES || new TextEncoder().encode(text).length > MAX_BYTES) {
    throw new TraceError('Choose a text file up to 5 MiB.');
  }
  /** @type {unknown} */
  let parsed;
  try { parsed = JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { throw new TraceError('Expected one JSON object. Check the file format.'); }
  const resources = list(record(parsed, 'trace export').resourceSpans, 'resourceSpans');
  /** @type {Map<string, Map<string, Span>>} */
  const traces = new Map();
  let total = 0;
  for (const item of resources) {
    const resource = record(item, 'resource group');
    const service = serviceName(resource.resource);
    for (const scope of list(resource.scopeSpans ?? [], 'scopeSpans')) {
      for (const value of list(record(scope, 'scope').spans ?? [], 'spans')) {
        if (++total > MAX_SPANS) throw new TraceError('Choose a smaller export with up to 5,000 spans.');
        const span = readSpan(value, service);
        const group = traces.get(span.traceId) ?? new Map();
        if (group.has(span.id)) throw new TraceError('A span ID appears twice within one trace.');
        group.set(span.id, span);
        traces.set(span.traceId, group);
      }
    }
  }
  if (!total) throw new TraceError('No spans found. Expected resourceSpans → scopeSpans → spans.');
  return [...traces].map(([traceId, spans]) => assemble(traceId, spans));
}
