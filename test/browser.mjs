// Runs a whole show in real Chrome: npm run test:browser
// Set SHOTS=/some/folder to save screenshots.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { createServer } from '../server/index.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openmic-e2e-'));
let server, http, port = 0;
const start = async () => {
  server = createServer({ dataDir: dir });
  http = server.app.listen(port);
  await new Promise((r) => http.once('listening', r));
  port = http.address().port;
};
const stop = async () => { server.close(); http.closeAllConnections(); await new Promise((r) => http.close(r)); };
await start();
const base = `http://localhost:${port}`;

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
});
const problems = [];
const PHONE = { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
async function open(url, viewport = PHONE) {
  const page = await (await browser.createBrowserContext()).newPage();
  await page.setViewport(viewport);
  page.setDefaultTimeout(6000);
  page.on('pageerror', (e) => problems.push(`${url}: ${e.message}`));
  page.on('dialog', (d) => { problems.push(`${url}: unexpected alert`); d.dismiss(); });
  await page.goto(base + url);
  return page;
}
const sees = (page, text) => page.waitForFunction((t) => document.body.innerText.includes(t), {}, text);
const lacks = (page, text) => page.waitForFunction((t) => !document.body.innerText.includes(t), {}, text);
const tap = async (page, text, scope = '') => {
  const el = await page.waitForSelector(`${scope} ::-p-xpath(.//*[self::button or self::a][starts-with(normalize-space(.), "${text}")])`.trim());
  await el.evaluate((n) => n.click());
};
const shot = async (page, name) => {
  if (!process.env.SHOTS) return;
  await new Promise((r) => setTimeout(r, name.startsWith('screen') ? 750 : 100));
  await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) });
};
const step = (text) => console.log(`✔ ${text}`);
const order = (page) => page.$$eval('.queue .who', (els) => els.map((e) => e.textContent.replace(/^\d+\. /, '')));

try {
  const host = await open('/');
  await shot(host, 'home');
  await host.type('#night', 'Tuesday Open Mic');
  await host.click('input[type=checkbox]');
  await Promise.all([host.waitForNavigation(), tap(host, 'Create room')]);
  await sees(host, 'Host controls');
  const code = host.url().slice(-4);
  assert.ok(!host.url().includes('#'));

  const screen = await open('/', { width: 1920, height: 1080 });
  await screen.type('#code', code.toLowerCase());
  await Promise.all([screen.waitForNavigation(), tap(screen, 'Show on projector')]);
  await sees(screen, 'The stage is open');
  await shot(screen, 'screen-empty');
  step('room created on phone, projector opened with the code');

  const signUp = async (name, extra = {}) => {
    const page = await open(`/r/${code}/signup`);
    await page.waitForSelector('#f-name');
    await page.type('#f-name', name);
    for (const [k, v] of Object.entries(extra)) await page.type(`#f-${k}`, v);
    await tap(page, 'Get in the queue');
    return page;
  };
  const ana = await signUp('<img src=x onerror=alert(1)>', { website: 'javascript:alert(1)' });
  await sees(ana, 'Enter a full Website link');
  await shot(ana, 'signup-error');
  await ana.$eval('#f-website', (e) => { e.value = ''; });
  await tap(ana, 'Get in the queue');
  await sees(ana, 'Waiting for the host');
  await sees(host, 'Waiting for approval (1)');
  assert.ok(!(await screen.evaluate(() => document.body.innerText)).includes('onerror'));
  await tap(host, 'Approve');
  await sees(ana, 'You’re up next');
  await sees(screen, '<img src=x onerror=alert(1)>');
  assert.equal(await screen.$('img[src=x]'), null);
  step('approval works; unsafe link refused and HTML in a name is harmless');

  await tap(ana, 'Edit my info');
  await ana.waitForSelector('#f-name');
  await ana.$eval('#f-name', (e) => { e.value = 'Ana Reyes'; });
  await ana.type('#f-act', 'Singer-songwriter');
  await ana.type('#f-instagram', '@anareyes');
  await ana.type('#f-spotify', 'open.spotify.com/artist/123');
  await tap(ana, 'Save changes');
  await sees(ana, 'waiting for the host’s approval');
  await sees(host, 'Wants to change their info');
  await tap(host, 'Approve change');
  await sees(screen, 'Ana Reyes');
  step('performer edit goes through approval and keeps the spot');

  await tap(host, 'Room settings', 'details') .catch(() => {});
  await host.$eval('details', (d) => { d.open = true; });
  await (await host.$$('details input'))[1].evaluate((n) => n.click());
  await host.waitForFunction(() => !document.querySelectorAll('details input')[1].checked);
  const ben = await signUp('Ben', { act: 'Comedy' });
  await sees(ben, 'You’re number 2');
  await shot(ben, 'performer-status');
  const cy = await signUp('Cyrus and the Extremely Long Band Name Ensemble', { act: 'Folk trio' });
  await sees(cy, 'You’re number 3');
  await sees(host, 'Queue (3)');

  // Finger drag: Cyrus to the top, while someone else signs up mid-drag.
  const drag = async (from, to, during) => {
    await host.bringToFront();
    await host.$eval('.queue', (q) => q.scrollIntoView({ block: 'center' }));
    const grips = await host.$$('.queue .grip');
    const a = await grips[from].boundingBox(), b = await grips[to].boundingBox();
    const x = a.x + 20, y0 = a.y + 20, y1 = b.y + 5;
    await host.touchscreen.touchStart(x, y0);
    for (let i = 1; i <= 15; i++) {
      await host.touchscreen.touchMove(x, y0 + ((y1 - y0) * i) / 15);
      await new Promise((r) => setTimeout(r, 30));
    }
    await during?.();
    await host.bringToFront();
    await host.touchscreen.touchMove(x, y1 - 2);
    await new Promise((r) => setTimeout(r, 200));
    await host.touchscreen.touchEnd();
  };
  let dee;
  await drag(2, 0, async () => { dee = await signUp('Dee'); await sees(dee, 'You’re number 4'); });
  await sees(host, 'Queue (4)');
  await host.waitForFunction(() => document.querySelector('.queue .who').textContent.includes('Cyrus'));
  assert.deepEqual(await order(host), ['Cyrus and the Extremely Long Band Name Ensemble', 'Ana Reyes', 'Ben', 'Dee']);
  await sees(cy, 'You’re up next');
  await shot(host, 'host');
  step('drag to reorder works, and a sign-up mid-drag is kept');

  await tap(host, 'Start: Cyrus');
  await sees(cy, 'You’re on!');
  await screen.waitForFunction(() => document.querySelector('.now-name').textContent.startsWith('Cyrus'));
  await shot(screen, 'screen-long-name');
  assert.ok(!(await cy.evaluate(() => document.body.innerText)).includes('Remove me'));
  await tap(host, 'Next: Ana');
  await sees(ana, 'You’re on!');
  await shot(screen, 'screen-live');
  const nameSize = await screen.$eval('.now-name', (e) => parseFloat(getComputedStyle(e).fontSize) / innerHeight);
  assert.ok(nameSize > 0.15, `a short name should be huge on the projector, got ${nameSize}`);

  await host.click('[aria-label="Options for Ben"]');
  await tap(host, 'Remove', '.queue');
  await tap(host, 'Remove', 'dialog');
  await sees(ben, 'You’re off the list');
  await tap(host, 'Undo', '.toast');
  await sees(ben, 'You’re up next');
  await tap(ben, 'Remove me');
  await tap(ben, 'Remove me', 'dialog');
  await lacks(screen, 'Ben');
  await sees(dee, 'You’re up next');
  step('host remove + undo, and performer self-removal, update everywhere');

  await stop();
  await sees(screen, 'Reconnecting');
  await start();
  await lacks(screen, 'Reconnecting');
  await sees(screen, 'Ana Reyes');
  await signUp('After restart');
  await sees(screen, 'After restart');
  step('restart mid-show: queue survives and the projector reconnects');

  await host.reload();
  await sees(host, 'Room settings');
  await host.$eval('details', (d) => { d.open = true; });
  await tap(host, 'Move control to my phone');
  const pairReply = host.waitForResponse((r) => r.url().endsWith('/host/pair'));
  await tap(host, 'Show QR code');
  const pairUrl = new URL((await (await pairReply).json()).url);
  const second = await open(pairUrl.pathname + pairUrl.hash);
  await sees(second, 'Host controls');
  assert.ok(!second.url().includes('#'));
  const third = await open(pairUrl.pathname + pairUrl.hash);
  await sees(third, 'already used');
  const stranger = await open(`/host/${code}`);
  await sees(stranger, 'Host access needed');
  step('pairing works once; strangers get no controls');

  for (let i = 0; i < 25; i++) server.store.addWalkUp(code, { name: `Performer number ${i + 1}`, act: 'Music' });
  await sees(screen, 'more');
  await shot(screen, 'screen-25');
  await screen.setViewport({ width: 1280, height: 720 });
  await shot(screen, 'screen-25-720');
  for (const page of [screen]) {
    const ok = await page.evaluate(() => {
      const c = document.querySelector('.coming');
      return c.scrollHeight <= c.clientHeight + 1 && document.documentElement.scrollHeight <= innerHeight;
    });
    assert.ok(ok, 'projector content must not be cut off');
  }
  const audience = await open(`/r/${code}`);
  await sees(audience, 'Coming up');
  await sees(audience, 'Instagram');
  await shot(audience, 'audience');
  const wide = await audience.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  assert.equal(wide, false, 'phone page must not scroll sideways');

  // The same drag with a mouse, on a laptop-sized host page.
  await second.setViewport({ width: 1280, height: 800 });
  await second.bringToFront();
  const before = await order(second);
  await second.$eval('.queue', (q) => q.scrollIntoView({ block: 'start' }));
  const grips = await second.$$('.queue .grip');
  const from = await grips[2].boundingBox(), to = await grips[0].boundingBox();
  await second.mouse.move(from.x + 20, from.y + 20);
  await second.mouse.down();
  await second.mouse.move(to.x + 20, to.y + 5, { steps: 15 });
  await new Promise((r) => setTimeout(r, 200));
  await second.mouse.up();
  await second.waitForFunction((n) => document.querySelector('.queue .who').textContent.endsWith(n), {}, before[2]);
  assert.deepEqual((await order(second)).slice(0, 3), [before[2], before[0], before[1]]);
  step('drag to reorder also works with a mouse');

  await second.$eval('details', (d) => { d.open = true; });
  await tap(second, 'End the show');
  await tap(second, 'End the show', 'dialog');
  await sees(screen, 'That’s a wrap');
  await sees(host, 'The show has ended');
  await sees(audience, 'Follow your favorites');
  await shot(screen, 'screen-ended');
  step('25-act queue fits the projector; ending the show updates everyone');

  assert.deepEqual(problems, []);
  console.log('All browser checks passed.');
} catch (err) {
  console.error(err, problems);
  for (const [i, ctx] of browser.browserContexts().entries()) for (const p of await ctx.pages()) {
    if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, `fail-${i}.png`) }).catch(() => {});
  }
  process.exitCode = 1;
} finally {
  await browser.close();
  await stop();
  fs.rmSync(dir, { recursive: true, force: true });
}
