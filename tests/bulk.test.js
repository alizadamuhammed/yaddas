'use strict';
// Ayarlar: "JSON nümunəsini kopyala" and importing a hand-written file (no id, no dates).
// Faktlar: "Faktları sil" in the filter sheet deletes what the filter shows, only after two "yes".
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, fakeSupabase, device: mkDevice, addNote } = require('./helpers');

let browser, srv;
before(async () => { srv = await startServer(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); srv?.server.close(); });
const device = () => mkDevice(browser, srv, fakeSupabase({}));
const liveOf = (page, type) => page.evaluate(t => live().filter(i => i.type === t).map(i => i.text), type);

test('JSON nümunəsi kopyalanır; idsiz fayl bərpa ilə yeni qeydlər kimi əlavə olunur', async () => {
  const D = await device();
  const { page } = D;
  await page.evaluate(() => { window.copied = null; navigator.clipboard.writeText = async t => { window.copied = t; }; });
  await page.click('#btn-menu');
  await page.click('#btn-settings');
  await page.click('#btn-sample');
  const sample = JSON.parse(await page.evaluate(() => window.copied));
  assert.ok(sample.items.length >= 3 && sample.items.every(i => !i.id), 'a sample without ids');

  await page.setInputFiles('#file-import', { name: 'menim.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sample)) });
  await page.waitForFunction(() => live().length >= 4);
  const got = await page.evaluate(() => live().map(i => ({ id: i.id, type: i.type, created: i.created, updated: i.updated })));
  assert.equal(got.length, sample.items.length);
  assert.ok(got.every(i => i.id && i.created && i.updated), 'id and dates filled in');
  assert.equal(new Set(got.map(i => i.id)).size, got.length);
  assert.match(D.dialogs.at(-1), /Bərpa olundu/);
  assert.deepEqual(D.errors, []);
});

test('"Faktları sil": filtrdə görünənləri silir, iki "bəli"dən sonra; material qalır', async () => {
  const D = await device();
  const { page } = D;
  await addNote(page, 'Alma ağacı haqqında birinci fakt', { answer: 'Alma' });
  await addNote(page, 'Alma ağacı haqqında ikinci fakt', { answer: 'Alma' });
  await addNote(page, 'Armud haqqında fakt', { answer: 'Armud' });
  await addNote(page, 'Alma haqqında material', { type: 'quote' });
  await page.click('.nav-btn[data-type=fact]');
  await page.fill('#search', 'alma');
  await page.click('#btn-filter');
  assert.equal((await page.textContent('#btn-filter-delete')).trim(), 'Göstərilən 2 faktı sil');

  D.answers = [false];   // "no" to the first question
  await page.click('#btn-filter-delete');
  D.answers = [true, false];   // "yes", then "no"
  await page.click('#btn-filter-delete');
  assert.equal((await liveOf(page, 'fact')).length, 3, 'nothing deleted without two "yes"');
  assert.equal(D.dialogs.length, 3);
  assert.match(D.dialogs[2], /Əminsən\? 2 fakt/);

  D.answers = [true, true];
  await page.click('#btn-filter-delete');
  assert.deepEqual(await liveOf(page, 'fact'), ['Armud haqqında fakt']);
  assert.deepEqual(await liveOf(page, 'quote'), ['Alma haqqında material']);
  assert.equal(await page.evaluate(() => items.filter(i => i.deleted).length), 2, 'tombstones for the other devices');

  // Without a filter: every fact; on Materiallar the button is not there.
  await page.fill('#search', '');
  await page.click('#btn-filter');
  assert.equal((await page.textContent('#btn-filter-delete')).trim(), 'Bütün faktları sil (1)');
  await page.click('#btn-filter-close');
  await page.click('.nav-btn[data-type=quote]');
  await page.click('#btn-filter');
  assert.equal(await page.locator('#btn-filter-delete').isVisible(), false);
  assert.deepEqual(D.errors, []);
});
