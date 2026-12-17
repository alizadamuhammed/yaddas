'use strict';
// 007: "Dosta göndər". A sends a copy to a friend; the friend accepts (a private copy with its
// pictures, once) or declines; "Sına" hides the answer until opened and reports knew / missed.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, fakeSupabase, user, device: mkDevice, signIn, addNote, uidOf } = require('./helpers');

let browser, srv;
before(async () => { srv = await startServer(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); srv?.server.close(); });
const device = (supa, opts) => mkDevice(browser, srv, supa, opts);

function friends(supa, a, b) {
  supa.state.friendships.push({ requester: a, addressee: b, status: 'accepted', created_at: '2026-12-15T00:00:00Z', accepted_at: '2026-12-15T00:00:00Z' });
}
const PNG = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 15, 4, 0, 9, 251, 3, 253, 227, 85, 242, 156, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130];

async function sendFrom(page, text, { quiz = false, message = '' } = {}) {
  await page.evaluate(t => openView(items.find(i => i.text === t)), text);
  await page.click('#view-send');
  await page.waitForSelector('#send-friends .send-friend');
  if (message) await page.fill('#send-message', message);
  if (quiz) await page.check('#send-quiz');
  await page.click('#send-go');
  await page.waitForFunction(() => /Göndərildi/.test($('#send-msg').textContent) || /Xəta|deyil/.test($('#send-msg').textContent));
  assert.match(await page.textContent('#send-msg'), /Göndərildi: @bahruz/);
  await page.click('#send-cancel');
  await page.evaluate(() => $('#view-dialog').close());
}
async function openInboxUI(page) {
  await page.click('#btn-menu');
  await page.click('#btn-inbox');
  await page.waitForFunction(() => inbox.loaded && $('#inbox-msg').textContent !== 'Yüklənir…');
}

test('göndər → qəbul: şəkilli şəxsi nüsxə, bir dəfə; göndərən statusu görür; şəxsi sahələr getmir', async () => {
  const supa = fakeSupabase({ users: { ...user('a@example.com', 'aysel'), ...user('b@example.com', 'bahruz') } });
  const ua = uidOf(supa, 'a@example.com'), ub = uidOf(supa, 'b@example.com');
  friends(supa, ua, ub);

  const A = await device(supa);
  await signIn(A.page, 'a@example.com');
  await A.page.evaluate(async png => putImageRec({ path: 'images/pic.png', blob: new Blob([new Uint8Array(png)], { type: 'image/png' }) }), PNG);
  await addNote(A.page, 'Azərbaycanın paytaxtı Bakıdır', { answer: 'Bakı', images: ['images/pic.png'], note: 'ŞƏXSİ', star: true, tags: ['coğrafiya'] });
  await sendFrom(A.page, 'Azərbaycanın paytaxtı Bakıdır', { message: 'Xəmsədə gəldi' });
  assert.equal(supa.state.sends.length, 1);
  const s = supa.state.sends[0];
  assert.equal(s.recipient, ub);
  assert.equal('note' in s.data || 'star' in s.data, false, 'personal fields were sent');
  assert.ok(supa.state.files.has(`images/${ua}/images/pic.png`), 'picture uploaded before sending');

  const B = await device(supa);
  await signIn(B.page, 'b@example.com');
  await B.page.waitForFunction(() => $('#count-inbox').textContent === '1 yeni');
  await openInboxUI(B.page);
  const card = await B.page.textContent('#inbox-list');
  assert.match(card, /Xəmsədə gəldi/);
  assert.match(card, /Azərbaycanın paytaxtı Bakıdır/);
  await B.page.click('.inbox-card button.primary');
  await B.page.waitForFunction(() => /Qəbul olundu/.test($('#inbox-msg').textContent));
  const copy = await B.page.evaluate(id => { const c = byId('s-' + id); return c && { ...c, pic: null }; }, s.id);
  assert.equal(copy.text, 'Azərbaycanın paytaxtı Bakıdır');
  assert.equal(copy.source, '@aysel');
  assert.equal(copy.visibility, 'private');
  assert.equal(copy.learn, false);
  assert.equal(copy.note, undefined);
  assert.equal(copy.images.length, 1);
  assert.notEqual(copy.images[0], 'images/pic.png', 'the picture is copied into my own files');
  assert.ok(await B.page.evaluate(p => getImageRec(p).then(r => !!r?.blob), copy.images[0]));
  assert.equal(supa.state.sends[0].status, 'accepted');
  assert.equal(await B.page.textContent('#count-inbox'), '');
  // A second accept (a retry) never makes a second copy.
  await B.page.evaluate(id => acceptCopy({ ...inbox.rows.find(r => r.id === id) }), s.id);
  assert.equal(await B.page.evaluate(() => items.filter(i => i.text === 'Azərbaycanın paytaxtı Bakıdır' && !i.deleted).length), 1);

  await openInboxUI(A.page);
  await A.page.click('[data-itab=out]');
  assert.match(await A.page.textContent('#inbox-list'), /Qəbul etdi ✓/);
  assert.deepEqual([...A.errors, ...B.errors], []);
});

test('Sına: cavab gizli, "Bilmədim" göndərənə görünür, qəbul edilən təkrara düşür; rədd və geri çəkmə', async () => {
  const supa = fakeSupabase({ users: { ...user('a@example.com', 'aysel'), ...user('b@example.com', 'bahruz') } });
  const ua = uidOf(supa, 'a@example.com'), ub = uidOf(supa, 'b@example.com');
  friends(supa, ub, ua);

  const A = await device(supa);
  await signIn(A.page, 'a@example.com');
  await addNote(A.page, 'Nobel mükafatını iki dəfə alan qadın Mariya Kürüdür', { answer: 'Mariya Küri' });
  await addNote(A.page, 'Rədd ediləcək fakt');
  await addNote(A.page, 'Geri çəkiləcək fakt');
  await sendFrom(A.page, 'Nobel mükafatını iki dəfə alan qadın Mariya Kürüdür', { quiz: true });
  await sendFrom(A.page, 'Rədd ediləcək fakt');
  await sendFrom(A.page, 'Geri çəkiləcək fakt');
  assert.equal(supa.state.sends[0].quiz, true);
  assert.equal(supa.state.sends[1].quiz, false, 'a fact without an answer is not a quiz');

  const B = await device(supa);
  await signIn(B.page, 'b@example.com');
  await openInboxUI(B.page);
  const quizCard = B.page.locator('.inbox-card.quiz');
  assert.equal(await quizCard.locator('.pick-answer').count(), 0, 'the answer line shows only after the guess');
  await quizCard.getByRole('button', { name: 'Cavabı göstər' }).click();
  assert.match(await B.page.locator('.inbox-card.quiz').textContent(), /Mariya Küri/);
  await B.page.locator('.inbox-card.quiz').getByRole('button', { name: '✗ Bilmədim' }).click();
  await B.page.locator('.inbox-card.quiz').getByText('Bilmədin').waitFor();
  assert.equal(supa.state.sends[0].result, 'missed');
  await B.page.locator('.inbox-card.quiz').getByRole('button', { name: 'Qəbul et' }).click();
  await B.page.waitForFunction(() => /Qəbul olundu/.test($('#inbox-msg').textContent));
  assert.equal(await B.page.evaluate(id => byId('s-' + id)?.learn, supa.state.sends[0].id), true, 'a missed quiz lands in repetition');

  await B.page.locator('.inbox-card', { hasText: 'Rədd ediləcək fakt' }).getByRole('button', { name: 'Rədd et' }).click();
  await B.page.waitForFunction(() => /Rədd edildi/.test($('#inbox-msg').textContent));
  assert.equal(supa.state.sends[1].status, 'declined');
  assert.equal(await B.page.evaluate(() => items.some(i => i.text === 'Rədd ediləcək fakt')), false);

  await openInboxUI(A.page);
  await A.page.click('[data-itab=out]');
  const out = await A.page.textContent('#inbox-list');
  assert.match(out, /Sına: bilmədi ✗/);
  assert.match(out, /Rədd etdi/);
  assert.match(out, /Gözləyir/);
  await A.page.locator('.sent-row', { hasText: 'Geri çəkiləcək fakt' }).getByRole('button', { name: 'Geri çək' }).click();
  await A.page.waitForFunction(() => !/Geri çəkiləcək/.test($('#inbox-list').textContent));
  assert.equal(supa.state.sends.length, 2);
  assert.deepEqual([...A.errors, ...B.errors], []);
});

test('dost olmayan siyahıda yoxdur; filtrdən bir neçəsi bir dəstə kimi gedir', async () => {
  const supa = fakeSupabase({ users: { ...user('a@example.com', 'aysel'), ...user('b@example.com', 'bahruz'), ...user('c@example.com', 'cavid') } });
  const ua = uidOf(supa, 'a@example.com'), ub = uidOf(supa, 'b@example.com');
  friends(supa, ua, ub);
  const A = await device(supa);
  await signIn(A.page, 'a@example.com');
  for (const t of ['Bir', 'İki', 'Üç']) await addNote(A.page, t);
  await A.page.evaluate(() => { state.type = 'fact'; render(); openSendDialog(filtered()); });
  await A.page.waitForSelector('#send-friends .send-friend');
  assert.match(await A.page.textContent('#send-what'), /3 qeyd/);
  const names = await A.page.locator('#send-friends .pc-user').allTextContents();
  assert.deepEqual(names, ['@bahruz']);
  await A.page.click('#send-go');
  await A.page.waitForFunction(() => /Göndərildi/.test($('#send-msg').textContent));
  assert.equal(supa.state.sends.length, 3);
  assert.equal(new Set(supa.state.sends.map(s => s.batch)).size, 1);
  assert.ok(supa.state.sends[0].batch);

  const B = await device(supa);
  await signIn(B.page, 'b@example.com');
  await openInboxUI(B.page);
  assert.match(await B.page.textContent('.inbox-group'), /3 qeyd/);
  await B.page.getByRole('button', { name: 'Hamısını qəbul et' }).click();
  await B.page.waitForFunction(() => items.filter(i => i.id.startsWith('s-')).length === 3);
  await B.page.waitForFunction(() => inbox.rows.every(r => r.status === 'accepted'));
  assert.ok(supa.state.sends.every(s => s.status === 'accepted'));
  assert.deepEqual([...A.errors, ...B.errors], []);
});
