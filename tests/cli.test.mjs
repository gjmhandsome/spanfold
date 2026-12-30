import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const cli = (...args) => spawnSync(process.execPath, ['cli.mjs',...args], {
  encoding:'utf8', cwd:new URL('../',import.meta.url), timeout:5000
});

test('text output explains parallel work and names errors', () => {
  const run = cli('docs/sample.json');
  assert.equal(run.status, 0);
  assert.match(run.stdout,/11 spans  ·  1 error\n/);
  assert.match(run.stdout,/416 ms +64 ms +125 ms +Find passages/);
  assert.match(run.stdout,/Primary model.*ERROR/);
});

test('JSON output keeps decimal strings down to a single nanosecond', () => {
  const run = cli('docs/sample.json','--json');
  assert.equal(run.status, 0);
  const [item] = JSON.parse(run.stdout);
  assert.equal(item.start, '1800000000000000000');
  assert.equal(item.duration, '1240000000');
});

test('usage errors and unreadable input return different exit codes', () => {
  assert.equal(cli().status,2);
  assert.equal(cli('docs/sample.json','--unknown').status,2);
  for (const file of ['docs','package.json','missing-example.json']) {
    const run = cli(file);
    assert.equal(run.status, 1);
    assert.equal(run.stdout, '');
    assert.doesNotMatch(run.stderr, /node_modules|\/Users\//);
  }
});
