'use strict';
// saveLocal: a full localStorage must not lose changes silently.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, openApp } = require('./helpers');

let browser, srv;
before(async () => { srv = await startServer(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); srv?.server.close(); });

test('kvota dolanda: xəbərdarlıq görünür, qeyd yaddaşda qalır, render və sinxron davam edir', async () => {
  const { ctx, page, errors } = await openApp(browser, srv.base);
  const warn = page.locator('#store-warn');
  assert.equal(await warn.isVisible(), false);

  // Make the notes key throw like a full storage.
  await page.evaluate(() => {
    const orig = Storage.prototype.setItem;
    window.__full = true;
    Storage.prototype.setItem = function (k, v) {
      if (window.__full && k === STORE_KEY) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      return orig.call(this, k, v);
    };
    window.__syncCalls = 0;
    const s = scheduleSync;
    scheduleSync = (...a) => { window.__syncCalls++; return s(...a); };
  });
  const res = await page.evaluate(() => {
    items.push({ id: 'q1', type: 'fact', text: 'Kvota testi', created: Date.now(), updated: Date.now() });
    state.type = 'fact';
    changed();   // must not throw
    return { ok: saveLocal(), inMemory: !!byId('q1'), syncCalls: window.__syncCalls };
  });
  assert.equal(res.ok, false);
  assert.ok(res.inMemory);
  assert.equal(res.syncCalls, 1, 'changed() scheduleSync-ə çatmalıdır');
  assert.ok(await warn.isVisible());
  assert.match(await warn.textContent(), /yaddaşı dolub/);
  assert.match(await page.locator('#list').textContent(), /Kvota testi/);

  // Space freed: the next save clears the banner.
  await page.evaluate(() => { window.__full = false; changed(); });
  assert.equal(await warn.isVisible(), false);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem(STORE_KEY)).items.map(i => i.id));
  assert.deepEqual(saved, ['q1']);
  assert.deepEqual(errors, []);
  await ctx.close();
});
