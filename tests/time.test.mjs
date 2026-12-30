import assert from 'node:assert/strict';
import test from 'node:test';
import { coverage, elapsed } from '../docs/time.mjs';

const interval = (start, end) => ({ start: BigInt(start), end: BigInt(end) });

test('a triple overlap counts once, distinct from covered wall time', () => {
  const stats = coverage(interval(0, 12), [interval(1, 7), interval(4, 10), interval(5, 6)]);
  assert.deepEqual(stats, {duration: 12n, covered: 9n, self: 3n, parallel: 3n, peak: 3});
});

test('adjacent intervals and zero lengths never coincide', () => {
  const stats = coverage(interval(0, 5), [interval(0, 3), interval(3, 4), interval(1, 1)]);
  assert.deepEqual(stats, {duration: 5n, covered: 4n, self: 1n, parallel: 0n, peak: 1});
});

test('clip a child that starts too early, ends too late or lies outside', () => {
  const stats = coverage(interval(3, 9), [interval(0, 1), interval(2, 4), interval(8, 12)]);
  assert.equal(stats.covered, 2n);
  assert.equal(stats.self, 4n);
  assert.throws(() => coverage(interval(5, 2), []), RangeError);
  assert.throws(() => coverage(interval(1, 8), [interval(6, 5)]), RangeError);
});

test('epoch nanoseconds far above the safe integer range stay exact', () => {
  const t = 1877000000000000001n;
  assert.equal(coverage(interval(t, t+5n), [interval(t+1n, t+4n)]).self, 2n);
  assert.deepEqual([0n, 999n, 1250n, 5100000n, 2300000000n].map(elapsed),
    ['0 ns', '999 ns', '1.25 µs', '5.1 ms', '2.3 s']);
});

test('the sweep agrees with independent unit bins across 300 interval sets', () => {
  let seed = 103;
  function rand(n) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; }
  for (let trial = 0; trial < 300; trial++) {
    const children = Array.from({ length: rand(18) }, () => {
      const start = rand(60);
      return interval(start, start + rand(23));
    });
    const stats = coverage(interval(10, 45), children);
    const counts = Array.from({ length: 35 }, (_, i) =>
      children.filter(c => c.start <= i + 10 && c.end > i + 10).length);
    assert.equal(stats.covered, BigInt(counts.filter(x => x > 0).length));
    assert.equal(stats.parallel, BigInt(counts.filter(x => x > 1).length));
    assert.equal(stats.self, BigInt(counts.filter(x => x === 0).length));
    assert.equal(stats.peak, Math.max(...counts));
  }
});
