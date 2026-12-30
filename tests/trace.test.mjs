import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_BYTES, MAX_SPANS, readTraces, TraceError } from '../docs/trace.mjs';

const hex = n => n.toString(16).padStart(16, '0');
const span = (n, parent, start, end, extra = {}) => ({
  traceId: 'A'.repeat(32), spanId: hex(n),
  ...(parent ? {parentSpanId: hex(parent)} : {}), name: 'task ' + n,
  startTimeUnixNano: String(start), endTimeUnixNano: String(end), ...extra
});
const encode = (...spans) => JSON.stringify({resourceSpans:[{scopeSpans:[{spans}]}]});
const trace = (...spans) => readTraces(encode(...spans))[0];

test('measured AgentLab lookups overlap only in the parallel recording', () => {
  for (const [mode, overlap, duration] of [['parallel',399792n,2996500n],['serial',0n,2635917n]]) {
    const [run] = readTraces(readFileSync(new URL('../docs/agentlab-' + mode + '.json',import.meta.url),'utf8'));
    const [root, first, second, approval, guide] = run.rows;
    assert.equal(root.parallel,overlap);
    assert.equal(root.peak,mode === 'parallel' ? 2 : 1);
    assert.equal(run.duration,duration);
    assert.equal(approval.name, 'Approval · guide');
    assert(first.end <= approval.start && second.end <= approval.start && approval.end <= guide.start);
    assert.equal(run.warnings,0);
  }
});

test('sample includes an error, four services and two parallel lookups', () => {
  const result = readTraces(readFileSync(new URL('../docs/sample.json', import.meta.url), 'utf8'));
  const [sample] = result;
  assert.equal(result.length, 1);
  assert.equal(sample.rows.length, 11);
  assert.equal(sample.services.length, 4);
  assert.equal(sample.errors, 1);
  assert.equal(sample.warnings, 0);
  assert.equal(sample.duration, 1240000000n);
  assert.equal(sample.rows[0].self, 101000000n);
  const lookup = sample.rows.find(row => row.name === 'Find passages');
  assert.equal(lookup.parallel, 125000000n);
  assert.equal(lookup.self, 64000000n);
  assert.equal(lookup.peak, 2);
});

test('children arriving first are sorted by start, preserving nested relationships', () => {
  const t = trace(span(3,2,3,4), span(4,1,6,8), span(2,1,2,5), span(1,null,0,10));
  assert.deepEqual(t.rows.map(r => r.depth), [0,1,2,1]);
  assert.deepEqual(t.rows.map(r => r.id), [1,2,3,4].map(hex));
  assert.equal(t.rows[0].covered, 5n);
});

test('isolate traces with the same span ID and normalize case', () => {
  const traces = readTraces('\uFEFF' + encode(span(1,null,0,2), span(1,null,0,2,{traceId:'b'.repeat(32)})));
  assert.equal(traces.length, 2);
  assert.equal(traces[0].id, 'a'.repeat(32));
  assert.equal(traces[1].rows.length, 1);
});

test('missing parents, shifted clocks and multiple roots remain inspectable', () => {
  const t = trace(span(1,99,5,15), span(2,1,1,10), span(3,null,16,21));
  assert.equal(t.start, 1n);
  assert.equal(t.duration, 20n);
  assert.equal(t.warnings, 2);
  assert.match(t.rows[0].warning, /missing/i);
  assert.equal(t.rows[0].self, 5n);
  assert.match(t.rows[1].warning, /outside/i);
  assert.equal(t.rows[2].depth, 0);
});

test('unknown fields are ignored, payloads and control codes stay out of results', () => {
  const t = trace(span(1,null,0,0,{
    name:'\u001b[1mread\nname\u202e',
    attributes:[{key:'content', value:{stringValue:'SAMPLE_SENTINEL'}}],
    status:{code:43,message:'SAMPLE_SENTINEL'}, futureField:'SAMPLE_SENTINEL'
  }));
  assert.equal(t.rows[0].duration, 0n);
  assert.equal(t.rows[0].name, '[1mread name');
  assert.equal(t.rows[0].status, 'unknown');
  assert.doesNotMatch(JSON.stringify(t, (_,v)=>typeof v === 'bigint' ? String(v) : v),/SAMPLE_SENTINEL/);
});

test('broken input reports the field without repeating the user content', () => {
  for (const text of ['bad SAMPLE_SENTINEL','[]','{}',encode(),encode(false),
    encode(span(1,null,3,1)), encode(span(0,null,1,2)), encode(span(1,null,1,2,{traceId:'SAMPLE_SENTINEL'})),
    encode(span(1,null,1,2,{startTimeUnixNano:1.8e18})),encode(span(1,null,1,2,{endTimeUnixNano:'18446744073709551616'}))
  ]) assert.throws(() => readTraces(text), err => err instanceof TraceError && !err.message.includes('SAMPLE_SENTINEL'));
});

test('duplicate IDs and cycles fail before a partial trace can be shown', () => {
  assert.throws(() => trace(span(1,null,0,2),span(1,null,4,8)), /twice/);
  assert.throws(() => trace(span(2,3,1,2),span(3,2,0,3),span(4,null,5,6)), /cycle/);
  assert.throws(() => trace(span(1,1,0,3)), /cycle/);
});

test('deep traces use an iterative walk and the byte and span limits are enforced', () => {
  const chain = Array.from({length:MAX_SPANS},(_,i) => span(i+1,i,0,1));
  assert.equal(trace(...chain).rows.at(-1).depth, MAX_SPANS - 1);
  assert.throws(() => trace(...chain,span(MAX_SPANS+1,null,0,1)),/5,000/);
  assert.throws(() => readTraces('界'.repeat(Math.ceil(MAX_BYTES/3))),/5 MiB/);
});
