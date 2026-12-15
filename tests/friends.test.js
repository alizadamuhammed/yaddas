'use strict';
// "➕ Mənə əlavə et": only the content of a friend's record is copied, never their own state.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, openApp } = require('./helpers');

let browser, srv;
before(async () => { srv = await startServer(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); srv?.server.close(); });

test('dostun qeydini köçürmək: ağ siyahı sahələri, şəxsi sahələr düşmür', async () => {
  const { ctx, page, errors } = await openApp(browser, srv.base);
  const FRIEND = { name: 'Orxan', repo: 'orxan/yaddas-data', token: 't' };
  const fact = {
    id: 'ff1', type: 'fact', text: 'Fakt mətni', answer: 'Cavab', tags: ['tarix'], source: '', note: 'qeyd', link: 'https://az.wikipedia.org',
    images: ['images/a.jpg'], created: 100, updated: 200,
    star: true, learn: true, misses: 4, srs: { due: 1 }, reviews: [1, 2], visibility: 'friends', used: true,
    bookId: 'b9', bookPage: 12, deleted: false, owner: 'x', copiedFrom: { name: 'Başqası', id: 'zz' },
  };
  const question = {
    id: 'fq1', type: 'question', qtype: 'xemse', theme: 'Mövzu', rows: [{ q: 'S1', a: 'C1' }], accept: 'qəbul', reject: 'yox',
    comment: 'şərh', sources: 'mənbələr', status: 'played', venue: 'Bakı kuboku', fromQuote: 'q7', updated: 5,
  };
  const r = await page.evaluate(([f, a, b]) => {
    const t0 = Date.now();
    const x = friendCopy(f, a, ['images/yeni.jpg']);
    const y = friendCopy(f, b, []);
    a.tags.push('dəyişdi'); b.rows[0].q = 'dəyişdi';   // copies must not share arrays with the friend's data
    return { x, y, t0 };
  }, [FRIEND, fact, question]);

  const { x, y, t0 } = r;
  assert.notEqual(x.id, 'ff1');
  assert.ok(x.updated >= t0 && x.created === x.updated);
  assert.deepEqual(x.copiedFrom, { name: 'Orxan', id: 'ff1' });
  assert.equal(x.source, 'Dost: Orxan');
  assert.deepEqual(x.images, ['images/yeni.jpg']);
  assert.deepEqual(Object.keys(x).sort(), ['answer', 'copiedFrom', 'created', 'id', 'images', 'link', 'note', 'source', 'tags', 'text', 'type', 'updated'].sort());
  assert.deepEqual(x.tags, ['tarix']);
  for (const k of ['star', 'learn', 'misses', 'srs', 'reviews', 'visibility', 'used', 'bookId', 'bookPage', 'owner', 'deleted']) assert.ok(!(k in x), k);

  assert.deepEqual(Object.keys(y).sort(), ['accept', 'comment', 'copiedFrom', 'created', 'id', 'images', 'qtype', 'reject', 'rows', 'source', 'sources', 'theme', 'type', 'updated'].sort());
  assert.deepEqual(y.rows, [{ q: 'S1', a: 'C1' }]);
  for (const k of ['status', 'venue', 'fromQuote']) assert.ok(!(k in y), k);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('UI: "Mənə əlavə et" köçürülmüş qeydi siyahıya əlavə edir, şəxsi sahələr olmadan', async () => {
  const { ctx, page, errors } = await openApp(browser, srv.base);
  const saved = await page.evaluate(async () => {
    const f = { name: 'Orxan', repo: 'orxan/yaddas-data', token: 't' };
    const it = { id: 'ff2', type: 'fact', text: 'Dostdan fakt', answer: 'X', star: true, learn: true, misses: 3, srs: { due: 1 }, visibility: 'public', updated: 1 };
    const btn = document.createElement('button');
    await copyFromFriend(f, it, btn);
    return { btn: btn.textContent, rec: JSON.parse(localStorage.getItem(STORE_KEY)).items.find(i => i.copiedFrom?.id === 'ff2') };
  });
  assert.match(saved.btn, /Əlavə olundu/);
  assert.equal(saved.rec.text, 'Dostdan fakt');
  for (const k of ['star', 'learn', 'misses', 'srs', 'visibility']) assert.ok(!(k in saved.rec), k);
  await page.evaluate(() => go('fact'));
  assert.match(await page.locator('#list').textContent(), /Dostdan fakt/);
  assert.deepEqual(errors, []);
  await ctx.close();
});
