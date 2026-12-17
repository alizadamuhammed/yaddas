'use strict';
// Review: the text as it is; a pack card's own review question (prompt).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, fakeSupabase, device: mkDevice, addNote } = require('./helpers');

let browser, srv;
before(async () => { srv = await startServer(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); srv?.server.close(); });
async function phone() {
  const D = await mkDevice(browser, srv, fakeSupabase({}));
  await D.page.setViewportSize({ width: 390, height: 844 });
  return D;
}

test('təkrar sualı: redaktorda sahə yoxdur; paketdən gələn sual təkrarda soruşulur, redaktə onu saxlayır', async () => {
  const D = await phone();
  const page = D.page;
  await page.evaluate(() => openEditor(null, { type: 'fact' }));
  assert.equal(await page.locator('#form [name=prompt]').count(), 0, 'no "Təkrar sualı" field');
  await page.evaluate(() => $('#editor').close());
  // A fact with a review question, as a card pack brings it.
  await addNote(page, 'Tomas Hardinin "Bir cüt mavi göz" romanında qəhrəman qayadan asılı qalıb.', { answer: 'Kliffhenqer', prompt: 'Hansı termin Hardinin romanından yaranıb?' });
  const rec = await page.evaluate(() => live().find(i => i.answer === 'Kliffhenqer'));
  assert.equal(rec.prompt, 'Hansı termin Hardinin romanından yaranıb?');
  // A fact without one: no "prompt" field is written at all.
  await page.evaluate(() => openEditor(null, { type: 'fact' }));
  await page.fill('#form [name=text]', 'İngilis yazıçısı Tomas Hardi "Qaranlıq Cud"dan sonra yalnız şeir yazıb.');
  await page.fill('#form [name=answer]', 'Tomas Hardi');
  await page.evaluate(() => submitEditor());
  const plain = await page.evaluate(() => live().find(i => i.answer === 'Tomas Hardi'));
  assert.equal('prompt' in plain, false);

  // Editing and saving keeps it.
  await page.evaluate(id => openEditor(byId(id)), rec.id);
  await page.evaluate(() => submitEditor());
  assert.equal(await page.evaluate(id => byId(id).prompt, rec.id), 'Hansı termin Hardinin romanından yaranıb?');

  // Review: with the prompt, the text stays hidden until the answer.
  await page.click('.nav-btn[data-type=review]');
  await page.evaluate(id => startReview([byId(id)]), rec.id);
  assert.equal(await page.locator('#review .card-q').innerText(), 'Hansı termin Hardinin romanından yaranıb?');
  assert.equal(await page.locator('#review').innerText().then(t => t.includes('qayadan')), false);
  await page.click('#review .card');
  await page.waitForSelector('#review .card.revealed');
  assert.equal(await page.locator('#review .card-a').innerText(), 'Kliffhenqer');
  assert.match(await page.locator('#review .card-text').innerText(), /qayadan asılı/);
  await page.evaluate(() => endReview());

  // Without a prompt: the text as it is, nothing hidden.
  await page.evaluate(id => startReview([byId(id)]), plain.id);
  assert.match(await page.locator('#review .card-q').innerText(), /Tomas Hardi "Qaranlıq/);
  assert.equal(await page.locator('#review').innerText().then(t => t.includes('___')), false);
  await page.evaluate(() => endReview());
  assert.equal(await page.locator('#review').innerText().then(t => t.includes('cavabı gizlət')), false);
  assert.deepEqual(D.errors, []);
});
