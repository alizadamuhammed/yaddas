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
    iso: isNetworkError(new TypeError("Failed to execute 'fetch' on 'Window': Failed to read the 'headers' property from 'RequestInit': String contains non ISO-8859-1 code point.")),
    byteString: isNetworkError(new TypeError('Window.fetch: Cannot convert value in record<ByteString, ByteString> branch of (sequence<sequence<ByteString>> or record<ByteString, ByteString>) to ByteString because the character at index 14 has value 8203 which is greater than 255.')),
    parseUrl: isNetworkError(new TypeError("Failed to parse URL from /x y")),
    body: isNetworkError(new TypeError('Request with GET/HEAD method cannot have body.')),
    circular: isNetworkError(new TypeError('Converting circular structure to JSON')),
    bigint: isNetworkError(new TypeError('Cannot mix BigInt and other types, use explicit conversions')),
  }));
  assert.deepEqual(r, {
    chrome: true, safari: true, safariLost: true, firefox: true, bareType: true, abort: true,
    http500: false, http401: false, plain: false, bug: false, bug2: false, none: false,
    iso: false, byteString: false, parseUrl: false, body: false, circular: false, bigint: false,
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

const recFull = (page) => page.evaluate(p => getImageRec(p).then(r => ({ pending: r.pending, tries: r.tries || 0, softTries: r.softTries || 0, failed: !!r.failed, wait: (r.nextTry || 0) - Date.now() })), PATH);
const due = page => page.evaluate(p => getImageRec(p).then(r => putImageRec({ ...r, nextTry: 0 })), PATH);

test('5xx cavabı: şəkil gözləyir, fasilə artır, qeydlər sinxronlaşır; 10 cəhddən sonra imtina', async () => {
  const { ctx, page, extra: gh } = await pendingApp();
  gh.failImage = (route, json) => json(502, { message: 'Bad gateway' });
  await page.evaluate(() => { items.push({ id: 'n1', type: 'fact', text: 'yeni', created: Date.now(), updated: Date.now() }); saveLocal(); });
  assert.equal((await sync(page)).state, 'ok');
  let r = await recFull(page);
  assert.deepEqual([r.pending, r.tries, r.softTries, r.failed], [true, 0, 1, false]);
  assert.ok(r.wait > 50e3 && r.wait <= 60e3, 'ilk fasilə ~1 dəq');
  assert.ok(gh.items().some(i => i.id === 'n1'));
  // During the wait the file is not sent again.
  const puts = gh.imagePuts;
  for (let i = 0; i < 3; i++) assert.equal((await sync(page)).state, 'ok');
  assert.equal(gh.imagePuts, puts);
  // Waits grow: 2nd try 2 min, 3rd 4 min.
  await due(page); await sync(page);
  r = await recFull(page); assert.ok(r.wait > 110e3 && r.wait <= 120e3, 'ikinci fasilə ~2 dəq: ' + r.wait);
  await due(page); await sync(page);
  r = await recFull(page); assert.ok(r.wait > 230e3 && r.wait <= 240e3, 'üçüncü fasilə ~4 dəq: ' + r.wait);
  for (let i = 4; i <= 10; i++) { await due(page); await sync(page); }
  r = await recFull(page);
  assert.deepEqual([r.pending, r.tries, r.softTries, r.failed], [false, 0, 10, true]);
  await ctx.close();
});

test('5xx-dən sonra şəbəkə qayıdanda şəkil yüklənir', async () => {
  const { ctx, page, extra: gh } = await pendingApp();
  gh.failImage = (route, json) => json(503, { message: 'Unavailable' });
  await sync(page);
  gh.failImage = null;
  await due(page);
  assert.equal((await sync(page)).state, 'ok');
  assert.equal((await recFull(page)).pending, false);
  assert.ok(gh.files.has('/contents/' + PATH));
  await ctx.close();
});

test('429 və 409: rədd sayılmır, yalnız bir dəqiqə gözlənilir', async () => {
  const { ctx, page, extra: gh } = await pendingApp();
  for (const status of [429, 409, 429, 409, 429]) {
    gh.failImage = (route, json) => json(status, { message: 'busy' });
    await due(page);
    assert.equal((await sync(page)).state, 'ok');
  }
  const r = await recFull(page);
  assert.deepEqual([r.pending, r.tries, r.softTries, r.failed], [true, 0, 0, false]);
  assert.ok(r.wait > 50e3 && r.wait <= 60e3);
  await ctx.close();
});

test('HTTP olmayan, şəbəkə olmayan xəta (RangeError) ayrıca sayılır, sinxronu dayandırmır', async () => {
  const { ctx, page } = await pendingApp();
  await page.evaluate(() => {
    const f = window.fetch;
    window.fetch = (url, opts) => (String(url).includes('/contents/images/') ? Promise.reject(new RangeError('Invalid string length')) : f(url, opts));
  });
  assert.equal((await sync(page)).state, 'ok');
  const r = await recFull(page);
  assert.deepEqual([r.pending, r.tries, r.softTries, r.failed], [true, 0, 1, false]);
  await ctx.close();
});

test('token yoxlaması: görünməz simvol və Azərbaycan hərfi aydın xəta verir, sorğu getmir', async () => {
  const { ctx, page } = await openApp(browser, srv.base, { setup: c => fakeGithub(c) });
  await page.evaluate(() => openSettings());
  for (const token of ['ghp_abc\u200bdef', 'ghp_şəkil', 'ghp abc']) {
    await page.fill('#sync-form [name=repo]', 'u/yaddas-data');
    await page.fill('#sync-form [name=token]', token);
    await page.click('#btn-sync-save');
    assert.match(await page.locator('#sync-msg').textContent(), /Tokendə icazəsiz simvol/);
  }
  assert.equal(await page.evaluate(() => syncCfg), null);
  // A good token goes through.
  await page.fill('#sync-form [name=token]', 'ghp_Abc123');
  await page.click('#btn-sync-save');
  await page.waitForFunction(() => syncCfg && $('#btn-sync').dataset.state === 'ok');
  assert.equal(await page.evaluate(() => syncCfg.token), 'ghp_Abc123');
  await ctx.close();
});

test('dost formu: səhv token aydın xəta verir', async () => {
  const { ctx, page } = await openApp(browser, srv.base);
  const msg = await page.evaluate(() => {
    const form = $('#friend-form');
    form.fname.value = 'Əli'; form.frepo.value = 'ali/yaddas-data'; form.ftoken.value = 'ghp_ə';
    form.requestSubmit();
    return $('#friend-form-msg').textContent;
  });
  assert.match(msg, /Tokendə icazəsiz simvol/);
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
