'use strict';
// "Seç": several records at once (star, tag, delete after two "yes", to a friend, to a team); long press starts it.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, fakeSupabase, user, device: mkDevice, signIn, addNote, uidOf } = require('./helpers');

let browser, srv;
before(async () => { srv = await startServer(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); srv?.server.close(); });
const device = supa => mkDevice(browser, srv, supa || fakeSupabase({}));
const item = (page, text) => page.locator('#list li.item', { hasText: text });
const facts = page => page.evaluate(() => live().filter(i => i.type === 'fact').map(i => ({ text: i.text, star: !!i.star, tags: i.tags || [] })));

async function fourFacts(page) {
  for (const t of ['Birinci', 'İkinci', 'Üçüncü', 'Dördüncü']) await addNote(page, t + ' fakt', { answer: t, tags: ['köhnə'] });
  await page.click('.nav-btn[data-type=fact]');
}

test('Seç: ulduz, teq əlavə et və götür, iki "bəli" ilə sil; başqa bölməyə keçəndə bitir', async () => {
  const D = await device();
  const { page } = D;
  await fourFacts(page);
  await page.click('#btn-select');
  assert.equal(await page.locator('#sel-bar').isVisible(), true);
  assert.equal(await page.locator('#btn-add').isVisible(), false, 'the "+" hides while choosing');
  assert.equal(await page.locator('#sel-star').isDisabled(), true, 'nothing chosen yet');
  await item(page, 'Birinci').click();
  await item(page, 'İkinci').click();
  assert.equal(await page.textContent('#sel-count'), '2 seçildi');
  assert.equal(await page.locator('#view-dialog[open]').count(), 0, 'a tap chooses, it does not open the record');
  assert.equal(await item(page, 'Birinci').getAttribute('aria-checked'), 'true');
  // Without an account: no "Dosta" / "Komandaya".
  assert.equal(await page.locator('#sel-send').isVisible(), false);
  assert.equal(await page.locator('#sel-team').isVisible(), false);

  await page.click('#sel-star');
  let f = await facts(page);
  assert.deepEqual(f.filter(x => x.star).map(x => x.text).sort(), ['Birinci fakt', 'İkinci fakt']);

  await page.click('#sel-tag');
  await page.fill('#sel-tag-input', 'Yeni, tarix');
  await page.click('#sel-tag-form button[type=submit]');
  f = await facts(page);
  assert.deepEqual(f.find(x => x.text === 'Birinci fakt').tags, ['köhnə', 'yeni', 'tarix']);
  assert.deepEqual(f.find(x => x.text === 'Üçüncü fakt').tags, ['köhnə'], 'not chosen, not changed');
  await page.click('#sel-tag');
  await page.locator('#sel-tag-have .tag', { hasText: 'köhnə' }).click();
  await page.click('#sel-tag-cancel');
  f = await facts(page);
  assert.deepEqual(f.find(x => x.text === 'İkinci fakt').tags, ['yeni', 'tarix']);
  assert.deepEqual(f.find(x => x.text === 'Dördüncü fakt').tags, ['köhnə']);

  D.answers = [true, false];
  await page.click('#sel-del');
  assert.equal((await facts(page)).length, 4, 'one "yes" deletes nothing');
  D.answers = [true, true];
  await page.click('#sel-del');
  assert.deepEqual((await facts(page)).map(x => x.text).sort(), ['Dördüncü fakt', 'Üçüncü fakt']);
  assert.equal(await page.evaluate(() => items.filter(i => i.deleted).length), 2);
  assert.equal(await page.locator('#sel-bar').isVisible(), false, 'done after deleting');

  // "Hamısını seç", then another section ends choosing.
  await page.click('#btn-select');
  await page.click('#sel-all');
  assert.equal(await page.textContent('#sel-count'), '2 seçildi');
  assert.equal(await page.textContent('#sel-all'), 'Heç birini');
  await page.click('.nav-btn[data-type=quote]');
  assert.equal(await page.locator('#sel-bar').isVisible(), false);
  assert.equal(await page.evaluate(() => sel), null);
  assert.deepEqual(D.errors, []);
});

test('uzun basma seçimi başladır; sonrakı toxunuş seçimi götürür, kart açılmır', async () => {
  const D = await device();
  const { page } = D;
  await fourFacts(page);
  const box = await item(page, 'Üçüncü').boundingBox();
  await page.mouse.move(box.x + 60, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(750);
  await page.mouse.up();
  assert.equal(await page.textContent('#sel-count'), '1 seçildi');
  assert.equal(await page.locator('#view-dialog[open]').count(), 0);
  await item(page, 'Üçüncü').click();
  assert.equal(await page.textContent('#sel-count'), 'Qeydlərə toxun');
  await page.click('#sel-done');
  await item(page, 'Üçüncü').click();   // the answer opens first (hidden answer)
  await item(page, 'Üçüncü').click();
  await page.waitForSelector('#view-dialog[open]');
  assert.deepEqual(D.errors, []);
});

test('Seç: dosta göndər və komandaya göndər birdən bir neçə fakt', async () => {
  const supa = fakeSupabase({ users: { ...user('m@example.com', 'muha'), ...user('k@example.com', 'kerim') } });
  const um = uidOf(supa, 'm@example.com'), uk = uidOf(supa, 'k@example.com');
  supa.state.friendships.push({ requester: um, addressee: uk, status: 'accepted', created_at: '2026-12-01T00:00:00Z', accepted_at: '2026-12-01T00:00:00Z' });
  const tid = crypto.randomUUID(), at = '2026-12-01T00:00:00.000Z';
  supa.state.teams.push({ id: tid, name: 'Bakı Bilicilər', captain: um, created_at: at });
  supa.state.teamMembers.push({ team_id: tid, user_id: um, role: 'captain', status: 'active', invited_by: um, created_at: at, joined_at: at });
  const D = await device(supa);
  const { page } = D;
  await signIn(page, 'm@example.com');
  await fourFacts(page);
  await page.click('#btn-select');
  await item(page, 'Birinci').click();
  await item(page, 'İkinci').click();
  await item(page, 'Üçüncü').click();

  await page.click('#sel-send');
  await page.waitForSelector('#send-dialog[open]');
  assert.equal(await page.textContent('#send-what'), '3 qeyd');
  await page.click('#send-cancel');

  await page.click('#sel-team');
  await page.waitForSelector('#team-send-teams input[type=checkbox]');
  assert.equal(await page.textContent('#team-send-what'), '3 fakt');
  assert.equal(await page.locator('#team-send-teams input').isChecked(), true, 'the only team is ticked');
  await page.click('#team-send-go');
  await page.waitForFunction(() => /3 fakt göndərildi: «Bakı Bilicilər»/.test($('#team-send-msg').textContent));
  assert.deepEqual(supa.state.teamItems.map(r => r.data.text).sort(), ['Birinci fakt', 'Üçüncü fakt', 'İkinci fakt'].sort());
  assert.ok(supa.state.teamItems.every(r => r.team_id === tid && r.author === um));
  assert.deepEqual(D.errors, []);
});
