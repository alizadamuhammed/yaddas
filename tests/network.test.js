'use strict';
// isNetworkError(): one rule for every browser's wording; a picture counts as
// failed only when GitHub answers 4xx, never on network trouble.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, openApp, fakeGithub } = require('./helpers');

let browser, srv;
before(async () => { srv = await startServer(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); srv?.server.close(); });

test('isNetworkError: Chrome, Safari, Firefox xətaları şəbəkədir; HTTP cavabı və kod səhvi deyil', async () => {
  const { ctx, page } = await openApp(browser, srv.base);
  const r = await page.evaluate(() => ({
    chrome: isNetworkError(new TypeError('Failed to fetch')),
    safari: isNetworkError(new TypeError('Load failed')),
    safariLost: isNetworkError(new TypeError('The network connection was lost.')),
    firefox: isNetworkError(new TypeError('NetworkError when attempting to fetch resource.')),
    bareType: isNetworkError(new TypeError('cancelled')),
    abort: isNetworkError(new DOMException('aborted', 'AbortError')),
    http500: isNetworkError(Object.assign(new Error('GitHub xətası 500'), { status: 500 })),
    http401: isNetworkError(Object.assign(new TypeError('Failed to fetch'), { status: 401 })),
    plain: isNetworkError(new Error('Token yanlışdır')),
    bug: isNetworkError(new TypeError("Cannot read properties of undefined (reading 'x')")),
    bug2: isNetworkError(new TypeError('foo is not a function')),
    none: isNetworkError(null),
  }));
  assert.deepEqual(r, {
    chrome: true, safari: true, safariLost: true, firefox: true, bareType: true, abort: true,
    http500: false, http401: false, plain: false, bug: false, bug2: false, none: false,
  });
  await ctx.close();
});

const SYNC = () => {
  if (sessionStorage.getItem('seeded')) return;
  localStorage.setItem('yaddas.sync', JSON.stringify({ repo: 'u/yaddas-data', token: 't' }));
  sessionStorage.setItem('seeded', 1);
};
const PATH = 'images/test.jpg';

async function pendingApp() {
  const app = await openApp(browser, srv.base, { setup: c => fakeGithub(c), init: SYNC });
  await app.page.waitForFunction(() => !syncRunning && $('#btn-sync').dataset.state === 'ok');
  await app.page.evaluate(p => putImageRec({ path: p, blob: new Blob(['x'], { type: 'image/jpeg' }), pending: true }), PATH);
  return app;
}
const rec = page => page.evaluate(p => getImageRec(p).then(r => ({ pending: r.pending, tries: r.tries || 0, failed: !!r.failed })), PATH);
const sync = async page => {
  await page.evaluate(() => runSync());
  await page.waitForFunction(() => !syncRunning && ['ok', 'error'].includes($('#btn-sync').dataset.state));
  return page.evaluate(() => ({ state: $('#btn-sync').dataset.state, msg: $('#sync-msg').textContent }));
};

test('Safari "Load failed": şəkil 5 cəhddən sonra da gözləyir, uğursuz sayılmır', async () => {
  const { ctx, page, errors } = await pendingApp();
  // Safari's wording for a dropped connection, while navigator.onLine stays true.
  await page.evaluate(() => {
    const f = window.fetch;
    window.fetch = (url, opts) => (String(url).includes('/contents/images/') ? Promise.reject(new TypeError('Load failed')) : f(url, opts));
  });
  for (let i = 0; i < 5; i++) {
    const s = await sync(page);
    assert.equal(s.state, 'error');
    assert.match(s.msg, /İnternet bağlantısı yoxdur/);
  }
  assert.deepEqual(await rec(page), { pending: true, tries: 0, failed: false });
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('5xx cavabı: şəkil gözləyir, qeydlər yenə sinxronlaşır', async () => {
  const { ctx, page, extra: gh } = await pendingApp();
  gh.failImage = (route, json) => json(502, { message: 'Bad gateway' });
  await page.evaluate(() => { items.push({ id: 'n1', type: 'fact', text: 'yeni', created: Date.now(), updated: Date.now() }); saveLocal(); });
  for (let i = 0; i < 4; i++) assert.equal((await sync(page)).state, 'ok');
  assert.deepEqual(await rec(page), { pending: true, tries: 0, failed: false });
  assert.ok(gh.items().some(i => i.id === 'n1'));
  // Network back: the picture goes up.
  gh.failImage = null;
  assert.equal((await sync(page)).state, 'ok');
  assert.deepEqual(await rec(page), { pending: false, tries: 0, failed: false });
  assert.ok(gh.files.has('/contents/' + PATH));
  await ctx.close();
});

test('4xx cavabı (413): 3 cəhddən sonra uğursuz sayılır, sinxronu bloklamır', async () => {
  const { ctx, page, extra: gh } = await pendingApp();
  gh.failImage = (route, json) => json(413, { message: 'Too large' });
  for (let i = 1; i <= 3; i++) {
    assert.equal((await sync(page)).state, 'ok');
    assert.deepEqual(await rec(page), { pending: i < 3, tries: i, failed: i >= 3 });
  }
  await ctx.close();
});
