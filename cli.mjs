#!/usr/bin/env node
import { open } from 'node:fs/promises';
import { MAX_BYTES, readTraces, TraceError } from './docs/trace.mjs';
import { elapsed } from './docs/time.mjs';

/** @param {string} file */
async function load(file) {
  const handle = await open(file, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > MAX_BYTES) throw new TraceError('Choose a regular JSON file up to 5 MiB.');
    return await handle.readFile('utf8');
  } finally {
    await handle.close();
  }
}

/** @param {import('./docs/trace.mjs').Trace} trace */
function print(trace) {
  console.log(trace.title + '  ·  ' + elapsed(trace.duration) + '  ·  ' + trace.rows.length +
    (trace.rows.length === 1 ? ' span' : ' spans') + '  ·  ' + trace.errors + (trace.errors === 1 ? ' error' : ' errors'));
  console.log('DURATION    SELF        PARALLEL    OPERATION');
  for (const span of trace.rows) {
    const times = [span.duration, span.self, span.parallel].map(n => elapsed(n).padEnd(12)).join('');
    console.log(times + '  '.repeat(Math.min(12, span.depth)) + span.name + ' [' + span.service + ']' +
      (span.status === 'error' ? ' ERROR' : '') + (span.warning ? ' (' + span.warning + ')' : ''));
  }
}

const args = process.argv.slice(2);
const file = args.find(arg => !arg.startsWith('--'));
const flags = args.filter(arg => arg.startsWith('--'));
if (!file || args.length !== flags.length + 1 || flags.some(flag => flag !== '--json')) {
  console.error('Usage: node cli.mjs <otlp.json> [--json]');
  process.exitCode = 2;
} else {
  try {
    const traces = readTraces(await load(file));
    if (flags.includes('--json')) {
      console.log(JSON.stringify(traces, (_, value) => typeof value === 'bigint' ? value.toString() : value, 2));
    } else {
      for (const trace of traces) print(trace);
    }
  } catch (error) {
    console.error(error instanceof TraceError ? error.message : 'Cannot read the trace file.');
    process.exitCode = 1;
  }
}
