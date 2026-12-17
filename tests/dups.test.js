'use strict';
// 011: a fact is kept once. In my notes (editor, pack, a friend's copy), in a team, and to a friend:
// not while it waits, never after "qəbul", after "rədd" in 7 days.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, fakeSupabase, user, device: mkDevice, signIn, addNote, uidOf } = require('./helpers');

let browser, srv;
before(async () => { srv = await startServer(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); srv?.server.close(); });
const device = supa => mkDevice(browser, srv, supa);
const facts = page => page.evaluate(() => live().filter(i => i.type === 'fact').map(i => i.text));

test('öz siyahım: redaktor və paket eyni mətnli faktı ikinci dəfə əlavə etmir', async () => {
  const D = await device(fakeSupabase({}));
  const { page } = D;
  await page.click('.nav-btn[data-type=fact]');
  await addNote(page, 'Salam sözü ərəbcə sülh deməkdir', { answer: 'Salam' });
  await addNote(page, 'Başqa fakt');

  // The editor: other case and spaces are the same text.
  await page.click('#btn-add');
  await page.fill('#f-text', '  SALAM   sözü ərəbcə sülh deməkdir ');
  await page.click('#form button[type=submit]');
  assert.deepEqual(D.dialogs, ['Bu fakt onsuz da siyahınızda var.']);
  assert.equal(await page.locator('#editor[open]').count(), 1, 'the editor stays open');
  await page.keyboard.press('Escape');
  assert.equal((await facts(page)).length, 2);
  // Editing another fact into it: refused; saving a fact unchanged: fine.
  await page.evaluate(() => openEditor(live().find(i => i.text === 'Başqa fakt')));
  await page.fill('#f-text', 'salam sözü ərəbcə sülh deməkdir');
  await page.click('#form button[type=submit]');
  assert.equal(D.dialogs.length, 2);
  await page.keyboard.press('Escape');
  await page.evaluate(() => { openEditor(live().find(i => i.text.startsWith('Salam'))); submitEditor(); });
  assert.equal(D.dialogs.length, 2);

  // A pack: the card I have and a repeat inside the pack are left out.
  const pack = JSON.stringify({ id: 'p', title: 'P', items: [
    { id: 'p1', type: 'fact', text: 'salam sözü ərəbcə sülh deməkdir', answer: 'Salam' },
    { id: 'p2', type: 'fact', text: 'Yeni fakt', answer: 'A' },
    { id: 'p3', type: 'fact', text: 'yeni  fakt', answer: 'B' },
  ] });
  await page.click('#btn-menu');
  await page.setInputFiles('#file-pack', { name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(pack) });
  await page.waitForSelector('#pick-dialog[open]');
  await page.click('#pick-all-keep');
  await page.click('#pick-save');
  await page.locator('.toast', { hasText: '1 kart əlavə olundu. 2 kart onsuz da siyahında idi' }).waitFor();
  assert.deepEqual((await facts(page)).sort(), ['Başqa fakt', 'Salam sözü ərəbcə sülh deməkdir', 'Yeni fakt'].sort());
  assert.deepEqual(D.errors, []);
});

test('dosta: gözləyəni və qəbul ediləni yenə göndərmək olmur, rədd ediləni 7 gündən sonra olur; eyni faktı qəbul etmək olmur', async () => {
  const supa = fakeSupabase({ users: { ...user('a@example.com', 'aysel'), ...user('b@example.com', 'bahruz') } });
  const ua = uidOf(supa, 'a@example.com'), ub = uidOf(supa, 'b@example.com');
  supa.state.friendships.push({ requester: ua, addressee: ub, status: 'accepted', created_at: '2026-12-15T00:00:00Z', accepted_at: '2026-12-15T00:00:00Z' });
  const A = await device(supa);
  await signIn(A.page, 'a@example.com');
  await addNote(A.page, 'Qəbul ediləcək fakt', { answer: 'Q' });
  await addNote(A.page, 'Rədd ediləcək fakt', { answer: 'R' });
  const send = async text => {
    await A.page.evaluate(t => openView(items.find(i => i.text === t)), text);
    await A.page.click('#view-send');
    await A.page.waitForSelector('#send-friends .send-friend');
    await A.page.evaluate(() => $('#send-msg').textContent = '');
    await A.page.click('#send-go');
    await A.page.waitForFunction(() => $('#send-msg').textContent);
    const msg = await A.page.textContent('#send-msg');
    await A.page.click('#send-cancel');
    await A.page.evaluate(() => $('#view-dialog').close());
    return msg;
  };
  assert.match(await send('Qəbul ediləcək fakt'), /Göndərildi: @bahruz/);
  assert.match(await send('Rədd ediləcək fakt'), /Göndərildi: @bahruz/);
  assert.match(await send('Qəbul ediləcək fakt'), /@bahruz bu faktı hələ cavablamayıb/);
  assert.equal(supa.state.sends.length, 2);

  // B already has the first fact: accepting it is refused; the second is declined.
  const B = await device(supa);
  await signIn(B.page, 'b@example.com');
  await addNote(B.page, 'qəbul ediləcək  fakt');
  await B.page.click('#btn-menu');
  await B.page.click('#btn-inbox');
  await B.page.waitForFunction(() => inbox.loaded && $('#inbox-msg').textContent !== 'Yüklənir…');
  const card = text => B.page.locator('.inbox-card', { hasText: text });
  await card('Qəbul ediləcək').locator('button.primary').click();
  await B.page.waitForFunction(() => /Qəbul olunmadı\. Bu fakt onsuz da siyahınızda var\./.test($('#inbox-msg').textContent));
  assert.equal(supa.state.sends.find(s => s.data.text === 'Qəbul ediləcək fakt').status, 'pending');
  await card('Rədd ediləcək').getByRole('button', { name: 'Rədd et' }).click();
  await B.page.waitForFunction(() => /Rədd edildi/.test($('#inbox-msg').textContent));
  // B deletes the first one (only from its own notes) and accepts it now.
  await B.page.evaluate(() => { const it = live().find(i => i.text === 'qəbul ediləcək  fakt'); tombstone(it); changed(); });
  await card('Qəbul ediləcək').locator('button.primary').click();
  await B.page.waitForFunction(() => /Qəbul olundu/.test($('#inbox-msg').textContent));

  assert.match(await send('Qəbul ediləcək fakt'), /@bahruz bu faktı artıq qəbul edib/);
  assert.match(await send('Rədd ediləcək fakt'), /@bahruz bu faktı rədd edib: .+ tarixindən sonra yenə göndərə bilərsən/);
  assert.equal(supa.state.sends.length, 2);
  // A week later the declined one may go again; the accepted one never.
  for (const m of supa.state.sendMarks.values()) m.at -= 8 * 86400000;
  assert.match(await send('Rədd ediləcək fakt'), /Göndərildi: @bahruz/);
  assert.match(await send('Qəbul ediləcək fakt'), /artıq qəbul edib/);
  assert.equal(supa.state.sends.length, 3);
  assert.deepEqual([...A.errors, ...B.errors], []);
});

test('komanda: eyni mətnli fakt komandaya ikinci dəfə getmir (kim yazırsa yazsın)', async () => {
  const supa = fakeSupabase({ users: { ...user('m@example.com', 'muha'), ...user('k@example.com', 'kerim') } });
  const um = uidOf(supa, 'm@example.com'), uk = uidOf(supa, 'k@example.com');
  const tid = crypto.randomUUID(), at = '2026-12-01T00:00:00.000Z';
  supa.state.teams.push({ id: tid, name: 'Bilicilər', captain: um, created_at: at });
  supa.state.teamMembers.push({ team_id: tid, user_id: um, role: 'captain', status: 'active', invited_by: um, created_at: at, joined_at: at },
    { team_id: tid, user_id: uk, role: 'member', status: 'active', invited_by: um, created_at: at, joined_at: at });
  supa.state.teamItems.push({ id: crypto.randomUUID(), team_id: tid, author: uk, type: 'fact', data: { text: 'Kerimin faktı' }, created_at: at, updated_at: at });
  const D = await device(supa);
  const { page } = D;
  await signIn(page, 'm@example.com');
  await addNote(page, 'KERİMİN  faktı');
  await addNote(page, 'Təzə fakt');
  const teamSend = async texts => {
    await page.evaluate(ts => openTeamSend(live().filter(i => ts.includes(i.text))), texts);
    await page.waitForSelector('#team-send-teams .send-friend');
    return page;
  };
  // One fact the team has: marked, not ticked, cannot be ticked.
  await teamSend(['KERİMİN  faktı']);
  assert.match(await page.textContent('#team-send-teams'), /Bu fakt artıq orada var/);
  assert.equal(await page.locator('#team-send-teams input').isDisabled(), true);
  await page.click('#team-send-cancel');
  // Two facts: the new one goes, the other is left out.
  await teamSend(['KERİMİN  faktı', 'Təzə fakt']);
  assert.match(await page.textContent('#team-send-teams'), /1 fakt artıq orada var/);
  await page.click('#team-send-go');
  await page.waitForFunction(() => /1 fakt göndərildi: «Bilicilər»\. 1 fakt onsuz da komandada var idi/.test($('#team-send-msg').textContent));
  assert.deepEqual(supa.state.teamItems.map(r => r.data.text).sort(), ['Kerimin faktı', 'Təzə fakt']);
  await page.click('#team-send-cancel');
  assert.deepEqual(D.errors, []);
});
