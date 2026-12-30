/** @typedef {{ start: bigint, end: bigint }} Interval */

/**
 * Count wall time, not summed child durations. Work outside the parent
 * interval is clipped. Endpoints are half-open, so adjacent spans do not
 * overlap. Time and counts are updated once per timestamp.
 * @param {Interval} parent
 * @param {readonly Interval[]} children
 */
export function coverage(parent, children) {
  if (parent.end < parent.start) throw new RangeError('Parent ends before it starts.');
  /** @type {Map<bigint, number>} */
  const events = new Map();
  for (const child of children) {
    if (child.end < child.start) throw new RangeError('Child ends before it starts.');
    const start = child.start > parent.start ? child.start : parent.start;
    const end = child.end < parent.end ? child.end : parent.end;
    if (start >= end) continue;
    events.set(start, (events.get(start) ?? 0) + 1);
    events.set(end, (events.get(end) ?? 0) - 1);
  }
  let last = parent.start, covered = 0n, parallel = 0n;
  let active = 0, peak = 0;
  const times = [...events.keys()].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  for (const next of times) {
    if (active > 0) covered += next - last;
    if (active > 1) parallel += next - last;
    active += events.get(next) ?? 0;
    peak = Math.max(peak, active);
    last = next;
  }
  const duration = parent.end - parent.start;
  return { duration, covered, self: duration - covered, parallel, peak };
}

/** Format only elapsed intervals. Never round an absolute timestamp. @param {bigint} ns */
export function elapsed(ns) {
  if (ns < 1_000n) return ns + ' ns';
  if (ns < 1_000_000n) return Number((Number(ns) / 1e3).toFixed(2)) + ' µs';
  if (ns < 1_000_000_000n) return Number((Number(ns) / 1e6).toFixed(2)) + ' ms';
  return Number((Number(ns) / 1e9).toFixed(3)) + ' s';
}
