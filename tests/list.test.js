'use strict';
// A big list stays fast: search waits for a pause, the list is drawn in parts ("Daha çox"),
// a star redraws only its own row. Counts and saved data stay right.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, openApp } = require('./helpers');

let browser, srv;
before(async () => { srv = await startServer(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); srv?.server.close(); });

const N = 250;
const FACTS = Array.from({ length: N }, (_, i) => ({
  id: 'f' + i, type: 'fact', text: (i % 10 === 0 ? 'Şəhər Bakı ' : 'Dağ çay ') + 'fakt nömrə ' + i,
  tags: [i % 2 ? 'tarix' : 'yer'], created: 1000 + i, updated: 1000 + i,
}));

async function openWithFacts() {
  const r = await openApp(browser, srv.base, {
    init: a => { if (!sessionStorage.getItem('s')) { localStorage.setItem('yaddas.v1', JSON.stringify({ version: 1, items: a })); sessionStorage.setItem('s', 1); } },
    arg: FACTS,
  });
  await r.page.click('.nav-btn[data-type="fact"]');
  return r;
}
const rows = page => page.locator('#list > li').count();
const info = page => page.locator('#result-info').textContent();
const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem(STORE_KEY)).items);

test('"Daha çox": ilk 100, sonra hissə-hissə; sayğac həmişə hamısını sayır', async () => {
  const { ctx, page, errors } = await openWithFacts();
  assert.equal(await rows(page), 100);
  assert.equal(await info(page), `${N} fakt`);
  assert.equal(await page.locator('#list-more').isVisible(), true);
  // Newest first: the first part is f249..f150.
  assert.equal(await page.locator('#list > li').first().getAttribute('data-id'), 'f249');

  await page.evaluate(() => document.getElementById('list-more').click());   // no scrolling: only the click counts
  assert.equal(await rows(page), 200);
  assert.equal(await page.locator('#list > li').nth(100).getAttribute('data-id'), 'f149');
  await page.evaluate(() => document.getElementById('list-more').click());
  assert.equal(await rows(page), N);
  assert.equal(await page.locator('#list-more').isHidden(), true);
  const ids = await page.$$eval('#list > li', l => l.map(li => li.dataset.id));
  assert.equal(new Set(ids).size, N, 'heç bir qeyd iki dəfə çəkilmir');

  // A new filter starts from the first part again; its counter is right.
  await page.click('#btn-filter');
  await page.locator('#tag-cloud .tag', { hasText: 'tarix' }).click();
  await page.click('#btn-filter-close');
  assert.equal(await rows(page), 100);
  assert.equal(await info(page), `125 nəticə · cəmi ${N}`);
  assert.equal(await page.locator('#btn-filter-show').textContent(), '125 nəticəni göstər');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('"Daha çox" ekranın sonuna yaxınlaşanda özü yüklənir', async () => {
  const { ctx, page, errors } = await openWithFacts();
  assert.equal(await rows(page), 100);
  await page.locator('#list-more').scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelectorAll('#list > li').length > 100);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('axtarış: yazı dayananda bir dəfə süzür, hərflər qatlanır, təmizləmək dərhal qaytarır', async () => {
  const { ctx, page, errors } = await openWithFacts();
  await page.evaluate(() => { window.__renders = 0; const r = window.render; window.render = (...a) => { window.__renders++; return r(...a); }; });
  await page.locator('#search').pressSequentially('seher baki', { delay: 20 });
  await page.waitForFunction(() => document.querySelectorAll('#list > li').length === 25);
  assert.equal(await info(page), `25 nəticə · cəmi ${N}`);
  assert.ok(await page.evaluate(() => window.__renders) <= 2, 'hər hərfdə yenidən çəkilmir');
  assert.equal(await page.locator('#list-more').isHidden(), true);
  assert.match(await page.locator('#list > li mark').first().textContent(), /Şəhər/);

  // A record changed after the first search is found by its new text (the cache follows `updated`).
  await page.evaluate(() => { const it = byId('f1'); touch(it, { text: 'Şəhər Bakı yenisi' }); changed(); });
  await page.waitForFunction(() => document.querySelectorAll('#list > li').length === 26);

  await page.fill('#search', '');
  assert.equal(await rows(page), 100);
  assert.equal(await info(page), `${N} fakt`);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('ulduz: yalnız o sətir yenilənir, saxlanır; ulduz filtri və axtarışla düzgün qalır', async () => {
  const { ctx, page, errors } = await openWithFacts();
  // Mark a neighbour row: it must survive (no full redraw).
  await page.evaluate(() => { document.querySelector('#list > li[data-id="f248"]').dataset.keep = '1'; });
  await page.locator('#list > li[data-id="f249"] .star').click();
  assert.equal(await page.locator('#list > li[data-id="f249"] .star').textContent(), '★');
  assert.equal(await page.evaluate(() => document.querySelector('#list > li[data-id="f248"]').dataset.keep), '1');
  assert.equal(await rows(page), 100);
  assert.equal((await saved(page)).find(i => i.id === 'f249').star, true);

  // A row from a later part can be starred too.
  await page.evaluate(() => document.getElementById('list-more').click());
  await page.locator('#list > li[data-id="f120"] .star').click();
  assert.equal(await rows(page), 200, 'açılmış hissələr yerində qalır');
  assert.equal((await saved(page)).find(i => i.id === 'f120').star, true);

  // Star filter: unstarring removes the row and the counter follows.
  await page.click('#btn-filter');
  await page.click('#btn-star');
  await page.click('#btn-filter-close');
  assert.equal(await rows(page), 2);
  assert.equal(await info(page), `2 nəticə · cəmi ${N}`);
  await page.locator('#list > li[data-id="f120"] .star').click();
  assert.equal(await rows(page), 1);
  assert.equal(await info(page), `1 nəticə · cəmi ${N}`);

  // From the view window: the row in the list follows.
  await page.locator('#list > li[data-id="f249"]').click();
  await page.click('#view-star');
  assert.equal(await page.locator('#view-star').textContent(), '☆ Vacib et');
  assert.equal((await saved(page)).find(i => i.id === 'f249').star, false);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('byId: Map indeksi yeni qeydi, sinxronla əvəz olunan siyahını və dublikatı düzgün tapır', async () => {
  const { ctx, page, errors } = await openWithFacts();
  const r = await page.evaluate(() => {
    const out = [];
    out.push(byId('f7')?.id);
    items.push({ id: 'n1', type: 'fact', text: 'yeni', created: 1, updated: 1 });
    out.push(byId('n1')?.text);
    items = mergeItems(items, [{ id: 'f7', type: 'fact', text: 'uzaqdan', created: 1, updated: 9e12 }]);
    out.push(byId('f7')?.text);
    items = [{ id: 'd', type: 'fact', text: 'birinci' }, { id: 'd', type: 'fact', text: 'ikinci' }];
    out.push(byId('d')?.text, byId('yoxdur'));
    return out;
  });
  assert.deepEqual(r, ['f7', 'yeni', 'uzaqdan', 'birinci', undefined]);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('uzaqdakı qeydə keçid (goToItem) lazım olan hissəyə qədər açır', async () => {
  const { ctx, page, errors } = await openWithFacts();
  await page.evaluate(() => goToItem(byId('f3')));
  assert.equal(await page.locator('#list > li[data-id="f3"]').count(), 1);
  assert.equal(await rows(page), N);   // f3 is row 247 of 250 (newest first)
  assert.deepEqual(errors, []);
  await ctx.close();
});
