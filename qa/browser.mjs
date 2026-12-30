import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const local = !process.argv.includes('--live');
const server = local && spawn(process.execPath,['serve.mjs'], {
  cwd: new URL('../',import.meta.url),
  stdio:['ignore','pipe','inherit'],
  env: { PORT:'0' }
});
const origin = server ? await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.once('exit', () => reject(new Error('Preview stopped')));
  server.stdout.once('data', data => resolve(String(data).trim().slice(5)));
}) : 'https://gjmhandsome.github.io/spanfold/';
const failures = [];
const axeScript = fileURLToPath(import.meta.resolve('axe-core/axe.min.js'));

async function scan(page, label) {
  const problems = await page.evaluate(async () => {
    const { violations } = await axe.run(document, {
      runOnly:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']
    });
    return violations.map(rule => [rule.id, rule.nodes[0]?.target]);
  });
  if (problems.length) failures.push({ label, problems });
}

let browser;
try {
  browser = await chromium.launch({ channel:'chrome', headless:true });
  console.log(browser.version(), origin);
  for (const width of [320,390,768,1051,1140,1440,1920]) {
    const phone = width < 500;
    const page = await browser.newPage({
      viewport: {width,height:phone ? 844 : 960}, isMobile:phone, hasTouch:phone,
      bypassCSP:width === 390 || width === 1440
    });
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => failures.push(error.message));
    page.on('console', msg => { if (msg.type() === 'error') failures.push(msg.text()); });
    page.on('requestfailed', request => failures.push(request.url()));
    const response = await page.goto(origin, { waitUntil:'networkidle' });
    assert.equal(response.status(), 200);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow at ' + width);
    if (width === 390 || width === 1440) {
      await page.addScriptTag({ path:axeScript });
      await scan(page, width);
    }
    await exercise(page, width);
    await page.close();
    console.log('Passed interactions at',width);
  }
  assert.deepEqual(failures, []);
  console.log('All browser checks passed.');
} finally {
  if (server) server.kill();
  await browser?.close();
}

async function exercise(page, width) {
  const phone = width <= 1050;
  const rows = page.locator('#rows button');
  assert.equal(await rows.count(), 11);
  const retrieval = rows.filter({hasText:'Find passages'});
  assert.equal(await page.getByRole('button', {name:/Find passages\s+416 ms\s+retrieval/}).count(), 1);
  assert.equal(await page.getByRole('button', {name:/Primary model\s+174 ms\s+inference, Error/}).count(), 1);
  await retrieval.focus();
  await page.keyboard.press('Enter');
  assert(await page.locator('#detail').isVisible());
  assert.match(await page.locator('#detail').innerText(), /125 ms/);
  if (phone) {
    assert(await page.locator('#sheet').isVisible());
    if (width === 390) await scan(page, 'details');
    await page.keyboard.press('Escape');
    assert(await retrieval.evaluate(el => el === document.activeElement));
  }
  await page.locator('#errors').check();
  assert.equal(await rows.count(),1);
  assert.match(await rows.first().innerText(),/Primary model/);
  await page.locator('#search').fill('no matches');
  assert(await page.locator('#empty').isVisible());
  await page.locator('#clear').click();
  await page.locator('#search').fill('INDEX');
  assert.equal(await rows.count(), 2);
  await page.locator('#help').click();
  assert(await page.locator('#guide').isVisible());
  await page.keyboard.press('Escape');

  const imports = [];
  page.on('request', request => imports.push(request.url()));
  await page.locator('#open').click();
  if (width === 390 || width === 1440) await scan(page,'picker ' + width);
  await page.locator('#paste').fill('invalid json');
  await page.locator('#apply').click();
  assert.match(await page.locator('#problem').innerText(),/JSON/);
  const span = { traceId:'a'.repeat(32),spanId:'b'.repeat(16),name:'Example <b>row</b>',startTimeUnixNano:'7',endTimeUnixNano:'8' };
  const data = spans => JSON.stringify({resourceSpans:[{scopeSpans:[{spans}]}]});
  await page.locator('#paste').fill(data([span, {...span, traceId:'c'.repeat(32), name:'Other trace'}]));
  await page.locator('#apply').click();
  assert.equal(await page.locator('h1').innerText(), span.name);
  assert.equal(await page.locator('h1 b').count(),0);
  await page.locator('#traces').selectOption('1');
  assert.equal(await page.locator('h1').innerText(), 'Other trace');
  await page.locator('#open').click();
  assert.equal(await page.locator('#paste').inputValue(), '');
  const many = Array.from({length:105},(_,i)=>({...span,spanId:(i+1).toString(16).padStart(16,'0')}));
  await page.locator('#file').setInputFiles({name:'local.json',mimeType:'application/json',buffer:Buffer.from(data(many))});
  await page.locator('#picker').waitFor({state:'hidden'});
  assert.equal(await rows.count(), 100);
  await page.locator('#more').click();
  assert.equal(await rows.count(), 105);
  assert.deepEqual(imports, [], 'import must not start any network requests');
  await page.locator('#reset').click();
  await page.waitForFunction(() => document.getElementById('mode').textContent === 'Sample trace');
  assert.equal(await rows.count(),11);
  await page.selectOption('#samples','agentlab-parallel');
  await page.waitForFunction(() => document.getElementById('comparison').textContent.includes('399.79'));
  assert.equal(await rows.count(),5);
  assert.match(await page.getAttribute('#order','href'), /trace-review\/#approved$/);
  assert.match(await page.getAttribute('#download','href'), /agentlab-parallel\.json$/);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (width === 390 || width === 1440) await scan(page, 'parallel ' + width);
  await page.selectOption('#samples','agentlab-serial');
  await page.waitForFunction(() => document.getElementById('comparison').textContent.includes('one at a time'));
  assert.match(await page.getAttribute('#order','href'), /trace-review\/#serial$/);
  await page.reload({waitUntil:'networkidle'});
  assert.equal(await page.inputValue('#samples'), 'agentlab-serial');
  await page.selectOption('#samples','sample');
  await page.waitForFunction(() => document.getElementById('comparison').hidden);
  assert.equal(await rows.count(),11);
}
