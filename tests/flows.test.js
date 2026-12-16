'use strict';
// Main flows through the real UI: add, edit, search, review. Nothing may break.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, openApp } = require('./helpers');

let browser, srv;
before(async () => { srv = await startServer(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); srv?.server.close(); });

const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem(STORE_KEY)).items);

test('əlavə et, redaktə et, axtar, təkrar et; tanımadığı tip hər addımda qalır', async () => {
  const ALIEN = { id: 'c1', type: 'collection', text: 'Bakı kolleksiyası', created: 1, updated: 1 };
  const { ctx, page, errors } = await openApp(browser, srv.base, {
    init: a => { if (!sessionStorage.getItem('s')) { localStorage.setItem('yaddas.v1', JSON.stringify({ version: 1, items: [a] })); sessionStorage.setItem('s', 1); } },
    arg: ALIEN,
  });
  await page.click('.nav-btn[data-type="fact"]');

  // Add two facts, one with an answer (a review card).
  for (const [text, answer] of [['Azərbaycanın paytaxtı hansı şəhərdir', 'Bakı'], ['Şəhər Xəzər dənizinin sahilindədir', '']]) {
    await page.click('#btn-add');
    await page.fill('#f-text', text);
    if (answer) await page.fill('#form input[name=answer]', answer);
    await page.click('#form button[type=submit]');
    await page.waitForSelector('#editor', { state: 'hidden' });
  }
  assert.equal(await page.locator('#list > li').count(), 2);
  assert.equal((await saved(page)).length, 3);

  // Edit the second one through its view window.
  await page.locator('#list > li', { hasText: 'Xəzər dənizinin' }).click();
  await page.click('#view-edit');
  await page.fill('#f-text', 'Bakı Xəzər dənizinin sahilindədir');
  await page.click('#form button[type=submit]');
  await page.waitForSelector('#editor', { state: 'hidden' });
  assert.match(await page.locator('#list').textContent(), /Bakı Xəzər dənizinin/);

  // Search folds Azerbaijani letters: "seher" finds "şəhər".
  // Search waits for a pause in typing (debounce), so wait for the list to settle.
  const listCount = n => page.waitForFunction(n => document.querySelectorAll('#list > li').length === n, n);
  await page.fill('#search', 'seher');
  await listCount(1);
  assert.match(await page.locator('#list').textContent(), /paytaxtı/);
  await page.fill('#search', 'baki');
  await listCount(2);   // the unknown kind never shows up in search
  await page.fill('#search', '');
  await listCount(2);

  // Review: one card, "Bilmirdim" puts it into the learn list.
  await page.click('.nav-btn[data-type="review"]');
  await page.click('#review button.start');
  await page.locator('#review .card').click();
  await page.click('#review button.no');
  const after = await saved(page);
  const card = after.find(i => i.answer === 'Bakı');
  assert.equal(card.learn, true);
  assert.ok(after.some(i => i.type === 'session'), 'təkrar arxivə yazılır');
  assert.deepEqual(after.find(i => i.id === 'c1'), ALIEN);
  assert.deepEqual(errors, []);
  await ctx.close();
});
