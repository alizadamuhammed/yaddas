'use strict';
// 008: Komandalar. Only the admin approves a team; the captain invites, the invited user accepts;
// members share facts and questions (whitelisted copies), mark questions "Oynadım", see who played.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, fakeSupabase, user, device: mkDevice, signIn, addNote, uidOf } = require('./helpers');

let browser, srv;
before(async () => { srv = await startServer(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); srv?.server.close(); });
const device = supa => mkDevice(browser, srv, supa);

const people = () => ({ ...user('k@example.com', 'kerim'), ...user('r@example.com', 'ramazan'), ...user('s@example.com', 'samir'), ...user('m@example.com', 'muha') });

// A team made on the server side, as if approved: the captain and active members.
function seedTeam(supa, name, captain, members = []) {
  const t = { id: crypto.randomUUID(), name, captain, created_at: '2026-12-01T00:00:00.000Z' };
  supa.state.teams.push(t);
  for (const [u, role] of [[captain, 'captain'], ...members.map(u => [u, 'member'])])
    supa.state.teamMembers.push({ team_id: t.id, user_id: u, role, status: 'active', invited_by: captain, created_at: t.created_at, joined_at: t.created_at });
  return t.id;
}
async function openMenu(page) {
  await page.click('#btn-menu');
  await page.waitForSelector('#menu-sheet[open]');
}
async function openTeamUI(page, name) {
  await openMenu(page);
  await page.click('#btn-teams');
  await page.waitForFunction(() => teams.loaded && $('#teams-msg').textContent !== 'Yüklənir…');
  await page.locator('.team-row', { hasText: name }).click();
  await page.waitForFunction(() => team?.loaded && !$('#team-msg').textContent.startsWith('Yüklənir'));
}

test('sorğu → admin təsdiqi → kapitan dəvət edir → üzv qəbul edir; admin olmayan sorğuları görmür', async () => {
  const supa = fakeSupabase({ users: people() });
  const uk = uidOf(supa, 'k@example.com'), ur = uidOf(supa, 'r@example.com');
  supa.state.admins.add(uidOf(supa, 'm@example.com'));

  const K = await device(supa);
  await signIn(K.page, 'k@example.com');
  await openMenu(K.page);
  assert.equal(await K.page.locator('#btn-team-requests').isVisible(), false, 'a non-admin sees "Komanda sorğuları"');
  await K.page.click('#btn-teams');
  await K.page.waitForFunction(() => teams.loaded);
  assert.equal(await K.page.locator('#teams-empty').isVisible(), true);
  await K.page.fill('#team-req-name', '  Bakı   Bilicilər ');
  await K.page.click('#team-req-go');
  await K.page.waitForFunction(() => /Sorğu göndərildi/.test($('#teams-msg').textContent));
  assert.equal(supa.state.teamRequests.length, 1);
  assert.equal(supa.state.teamRequests[0].name, 'Bakı Bilicilər');
  assert.equal(await K.page.locator('#team-req-form').isVisible(), false, 'a second request while one waits');
  assert.match(await K.page.textContent('#team-req-list'), /Bakı Bilicilər\s*Cavab gözləyir/);

  const M = await device(supa);
  await signIn(M.page, 'm@example.com');
  await M.page.waitForFunction(() => $('#count-team-requests').textContent === '1 gözləyir');
  assert.equal(await M.page.locator('#menu-dot').isVisible(), true);
  await openMenu(M.page);
  await M.page.click('#btn-team-requests');
  await M.page.locator('.team-req-card', { hasText: 'Bakı Bilicilər' }).getByRole('button', { name: 'Təsdiq et' }).click();
  await M.page.waitForFunction(() => /təsdiqləndi: @kerim kapitandır/.test($('#team-req-msg').textContent));
  assert.equal(supa.state.teams.length, 1);
  const teamId = supa.state.teams[0].id;
  assert.equal(supa.state.teams[0].captain, uk);

  // The captain invites by username.
  await K.page.click('#teams-refresh');
  await K.page.locator('.team-row', { hasText: 'Bakı Bilicilər' }).waitFor();
  assert.match(await K.page.textContent('#team-req-list'), /Təsdiqləndi/);
  await K.page.locator('.team-row', { hasText: 'Bakı Bilicilər' }).click();
  await K.page.waitForFunction(() => team?.loaded);
  assert.match(await K.page.textContent('#team-sub'), /Kapitansan · 1 üzv/);
  await K.page.click('[data-ttab=members]');
  await K.page.fill('#team-invite-q', 'ram');
  await K.page.locator('#team-invite-results .social-row', { hasText: '@ramazan' }).getByRole('button', { name: 'Dəvət et' }).click();
  await K.page.waitForFunction(() => /@ramazan dəvət olundu/.test($('#team-invite-msg').textContent) && /Dəvət olunub/.test($('#team-member-list').textContent));
  assert.deepEqual(supa.state.teamMembers.find(x => x.user_id === ur), { ...supa.state.teamMembers.find(x => x.user_id === ur), status: 'invited', role: 'member' });
  assert.match(await K.page.textContent('#team-member-list'), /Dəvət olunub/);
  assert.equal(await K.page.evaluate(() => document.activeElement.id), 'team-invite-q', 'the keyboard stays in the invite field');
  assert.equal(await K.page.locator('#team-leave').isVisible(), false, 'the captain gets "Komandadan çıx"');

  // The invited user: a badge, then accepts.
  const R = await device(supa);
  await signIn(R.page, 'r@example.com');
  await R.page.waitForFunction(() => $('#count-teams').textContent === '1 dəvət');
  await openMenu(R.page);
  assert.equal(await R.page.locator('#btn-team-requests').isVisible(), false);
  await R.page.click('#btn-teams');
  await R.page.locator('#teams-inv .team-invite', { hasText: 'Bakı Bilicilər' }).getByRole('button', { name: 'Qəbul et' }).click();
  await R.page.waitForFunction(() => /komandasına qoşuldun/.test($('#teams-msg').textContent));
  await R.page.locator('.team-row', { hasText: 'Bakı Bilicilər' }).waitFor();
  assert.equal(supa.state.teamMembers.find(x => x.user_id === ur).status, 'active');
  assert.equal(await R.page.textContent('#count-teams'), '');
  assert.ok(supa.state.teamMembers.some(x => x.team_id === teamId && x.user_id === ur));
  assert.deepEqual([...K.errors, ...M.errors, ...R.errors], []);
});

test('faktlar: şəkilli fakt + "öz faktlarıma da yaz", müəllif, Yeni, cavablar, filtr, "Mənə əlavə et", "Komandaya göndər", silmə', async () => {
  const supa = fakeSupabase({ users: people() });
  const uk = uidOf(supa, 'k@example.com'), ur = uidOf(supa, 'r@example.com');
  const teamId = seedTeam(supa, 'Bakı Bilicilər', uk, [ur]);

  const K = await device(supa);
  await signIn(K.page, 'k@example.com');
  await openTeamUI(K.page, 'Bakı Bilicilər');
  assert.match(await K.page.textContent('#team-list'), /Hələ fakt yoxdur/);
  await K.page.click('#team-add');
  await K.page.waitForSelector('#editor[open]');
  assert.equal(await K.page.textContent('#form-title'), '«Bakı Bilicilər»: yeni fakt');
  for (const personal of ['[name=star]', '[name=note]', '#btn-delete']) assert.equal(await K.page.locator('#form ' + personal).isVisible(), false, personal + ' in team mode');
  await K.page.fill('#f-text', 'Rus dilindəki «vokzal» sözü Londondakı Vauxhall stansiyasının adından gəlir');
  await K.page.fill('#form [name=answer]', 'Vauxhall');
  await K.page.fill('#form [name=source]', 'Vikipediya');
  const png = await K.page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 40; c.height = 30;
    const g = c.getContext('2d'); g.fillStyle = '#c33'; g.fillRect(0, 0, 40, 30);
    return c.toDataURL('image/png').split(',')[1];
  });
  await K.page.setInputFiles('#image-input', { name: 'p.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await K.page.waitForFunction(() => draftImages.length === 1);
  await K.page.check('#f-team-mine');
  await K.page.click('#form button[type=submit]');
  await K.page.waitForFunction(() => !$('#editor').open && [...document.querySelectorAll('.toast')].some(t => /Fakt komandaya əlavə olundu/.test(t.textContent)));
  assert.equal(supa.state.teamItems.length, 1);
  const item = supa.state.teamItems[0];
  assert.equal(item.author, uk);
  assert.equal(item.data.answer, 'Vauxhall');
  assert.equal('star' in item.data || 'note' in item.data || 'visibility' in item.data, false, 'personal fields reached the team');
  assert.equal(item.data.images.length, 1);
  assert.ok(supa.state.files.has(`images/${uk}/${item.data.images[0]}`), 'picture uploaded before adding');
  const mine = await K.page.evaluate(() => live().filter(i => i.type === 'fact').map(i => ({ text: i.text, vis: i.visibility, images: i.images.length })));
  assert.deepEqual(mine, [{ text: item.data.text, vis: 'private', images: 1 }], '"öz faktlarıma da yaz" did not write my own copy');
  // My own fact in the editor afterwards is a normal one again.
  await K.page.evaluate(() => openEditor(null));
  assert.equal(await K.page.locator('#form [name=star]').isVisible(), true, 'the editor stayed in team mode');
  await K.page.evaluate(() => $('#editor').close());

  // R: a "Yeni" badge, the author, the hidden answer, the picture.
  const R = await device(supa);
  await signIn(R.page, 'r@example.com');
  await R.page.waitForFunction(() => $('#count-teams').textContent === '1 yeni');
  await addNote(R.page, 'Ramazanın öz faktı', { answer: 'Öz', note: 'ŞƏXSİ', star: true });
  await openTeamUI(R.page, 'Bakı Bilicilər');
  const card = R.page.locator('.team-item', { hasText: 'Vauxhall stansiyasının' });
  assert.match(await card.textContent(), /@kerim/);
  assert.match(await card.textContent(), /Yeni/);
  assert.equal(await card.locator('.title.hidden-answer').count(), 1, 'the answer is hidden');
  // The hidden answer is a button (keyboard, screen reader); after it opens the keyboard stays on the card.
  await card.getByRole('button', { name: 'Cavabı göstər' }).focus();
  await R.page.keyboard.press('Enter');
  assert.match(await R.page.locator('.team-item', { hasText: 'Vauxhall stansiyasının' }).locator('.title').textContent(), /Vauxhall/);
  assert.equal(await R.page.evaluate(() => document.activeElement.classList.contains('team-item')), true, 'focus is lost after opening the answer');
  await card.locator('.pick-pics img:not(.loading)').waitFor();
  await R.page.click('#team-answers');
  assert.match(await R.page.locator('.team-item').first().locator('.title').textContent(), /Vauxhall/);
  assert.equal(await R.page.locator('.team-item').first().locator('[title="Redaktə et"], [title="Komandadan sil"]').count(), 0, 'a member may edit or delete the captain\'s fact');
  assert.equal(await R.page.textContent('#count-teams'), '', 'seen: the badge goes');

  // "Mənə əlavə et": a private copy with the picture in my own files.
  await R.page.locator('.team-item').first().getByRole('button', { name: 'Mənə əlavə et' }).click();
  await R.page.locator('.team-item').first().getByText('✓ Əlavə olundu').waitFor();
  const copy = await R.page.evaluate(() => { const c = items.find(i => i.copiedFrom?.id?.startsWith('team:')); return c && { source: c.source, images: c.images, vis: c.visibility }; });
  assert.equal(copy.source, 'Vikipediya', 'the source travels with the copy');
  assert.equal(copy.vis, 'private');
  assert.equal(copy.images.length, 1);
  assert.notEqual(copy.images[0], item.data.images[0]);
  assert.ok(await R.page.evaluate(p => getImageRec(p).then(r => !!r?.blob), copy.images[0]));

  // "Komandaya göndər" from my own fact's view: no note, no star.
  await R.page.click('#team-close');
  await R.page.evaluate(() => openView(items.find(i => i.text === 'Ramazanın öz faktı')));
  await R.page.locator('#view-team').waitFor();
  await R.page.click('#view-team');
  await R.page.waitForSelector('#team-send-teams .send-friend input:checked');
  await R.page.click('#team-send-go');
  await R.page.waitForFunction(() => /Göndərildi: «Bakı Bilicilər»/.test($('#team-send-msg').textContent));
  const sent = supa.state.teamItems.find(r => r.author === ur);
  assert.equal(sent.data.text, 'Ramazanın öz faktı');
  assert.equal('note' in sent.data || 'star' in sent.data, false);
  await R.page.click('#team-send-cancel');
  // Sent once: the next time the team says so and is not ticked.
  await R.page.click('#view-team');
  await R.page.locator('#team-send-teams .badge-dup', { hasText: 'Bu fakt artıq orada var' }).waitFor();
  assert.equal(await R.page.locator('#team-send-teams input:checked').count(), 0);
  await R.page.click('#team-send-cancel');
  await R.page.evaluate(() => $('#view-dialog').close());

  // Filters: by author, A–Z; shuffle keeps them all.
  await openTeamUI(R.page, 'Bakı Bilicilər');
  assert.equal(await R.page.locator('.team-item').count(), 2);
  await R.page.selectOption('#team-author', ur);
  assert.deepEqual(await R.page.locator('.team-item .text').allTextContents(), ['Ramazanın öz faktı']);
  await R.page.selectOption('#team-author', 'all');
  await R.page.selectOption('#team-sort', 'az');
  assert.match(await R.page.locator('.team-item .text').first().textContent(), /^Ramazanın/);   // "Öz" < "Vauxhall"
  await R.page.click('#team-shuffle');
  assert.equal(await R.page.locator('.team-item').count(), 2);
  // My own fact: nothing to copy, only edit or delete.
  assert.equal(await R.page.locator('.team-item', { hasText: 'Ramazanın öz faktı' }).getByRole('button', { name: 'Mənə əlavə et' }).count(), 0);
  await R.page.locator('.team-item', { hasText: 'Ramazanın öz faktı' }).getByRole('button', { name: 'Redaktə et' }).click();
  await R.page.waitForSelector('#editor[open]');
  assert.equal(await R.page.locator('#f-team-mine-row').isVisible(), false, '"öz faktlarıma da yaz" while editing');
  await R.page.fill('#f-text', 'Ramazanın öz faktı (düzəldilib)');
  await R.page.click('#form button[type=submit]');
  await R.page.waitForFunction(() => [...document.querySelectorAll('.toast')].some(t => /Dəyişiklik yazıldı/.test(t.textContent)));
  assert.equal(sent.data.text, 'Ramazanın öz faktı (düzəldilib)');
  assert.equal(await R.page.evaluate(() => items.some(i => i.text === 'Ramazanın öz faktı (düzəldilib)')), false, 'editing a team fact changed my notes');

  // The captain deletes anyone's fact.
  K.answer = true;
  await K.page.click('#team-refresh');
  await K.page.locator('.team-item', { hasText: 'düzəldilib' }).getByRole('button', { name: 'Komandadan sil' }).click();
  await K.page.waitForFunction(() => [...document.querySelectorAll('.toast')].some(t => /Komandadan silindi/.test(t.textContent)));
  assert.equal(supa.state.teamItems.some(r => r.author === ur), false);
  assert.equal(await K.page.locator('.team-item').count(), 1);
  assert.deepEqual([...K.errors, ...R.errors], []);
});

test('suallar: NHN sualı, "Oynadım" və "Oynayıb", "Oynamadıqlarım"; üzv çıxır, sualı qalır', async () => {
  const supa = fakeSupabase({ users: people() });
  const uk = uidOf(supa, 'k@example.com'), ur = uidOf(supa, 'r@example.com');
  seedTeam(supa, 'Xəmsəçilər', uk, [ur]);

  const K = await device(supa);
  await signIn(K.page, 'k@example.com');
  await openTeamUI(K.page, 'Xəmsəçilər');
  await K.page.click('[data-ttab=question]');
  assert.equal(await K.page.locator('#team-shuffle').isVisible(), false, 'questions are not shuffled');
  await K.page.click('#team-add');
  await K.page.waitForSelector('#q-dialog[open]');
  assert.equal(await K.page.textContent('#q-title'), '«Xəmsəçilər»: yeni sual');
  for (const personal of ['[name=status]', '[name=star]', '#btn-q-delete', '#btn-q-send']) assert.equal(await K.page.locator('#q-form ' + personal).isVisible(), false, personal + ' in team mode');
  await K.page.fill('#q-form [name=text]', 'Bu şəhərin adı fars dilində "küləklər şəhəri" deməkdir');
  await K.page.fill('#q-form [name=answer]', 'Bakı');
  await K.page.fill('#q-form [name=comment]', 'Badkubə');
  await K.page.click('#q-form button[type=submit]');
  await K.page.waitForFunction(() => [...document.querySelectorAll('.toast')].some(t => /Sual komandaya əlavə olundu/.test(t.textContent)));
  const q = supa.state.teamItems[0];
  assert.equal(q.type, 'question');
  assert.equal(q.data.comment, 'Badkubə');
  assert.equal('status' in q.data || 'star' in q.data, false);
  assert.equal(await K.page.evaluate(() => live().filter(i => i.type === 'question').length), 0, 'a team question landed in my own questions');
  const qcard = K.page.locator('.team-item.question');
  assert.doesNotMatch(await qcard.textContent(), /Bakı|Badkubə/, 'the answer is open');
  assert.match(await qcard.textContent(), /Hələ heç kim oynamayıb/);

  // R plays it; K sees who.
  const R = await device(supa);
  await signIn(R.page, 'r@example.com');
  await openTeamUI(R.page, 'Xəmsəçilər');
  await R.page.click('[data-ttab=question]');
  await R.page.click('#team-unplayed');
  assert.equal(await R.page.locator('.team-item.question').count(), 1);
  await R.page.locator('.team-item.question .play-btn').click();
  await R.page.waitForFunction(() => /Hamısını oynamısan/.test($('#team-list').textContent));
  assert.deepEqual(supa.state.teamPlays.map(x => x.user_id), [ur]);
  await R.page.click('#team-unplayed');
  assert.match(await R.page.locator('.team-item.question').textContent(), /Oynayıb: sən/);

  await K.page.click('#team-refresh');
  await K.page.waitForFunction(() => /Oynayıb: @ramazan/.test($('#team-list').textContent));
  await K.page.locator('.team-item.question .play-btn').click();
  await K.page.waitForFunction(() => /Oynayıb: @ramazan, sən/.test($('#team-list').textContent));
  assert.equal(await K.page.evaluate(() => document.activeElement.classList.contains('play-btn')), true, 'focus is lost after "Oynadım"');
  await K.page.locator('.team-item.question .play-btn').click();   // and takes it back
  await K.page.waitForFunction(() => /Oynayıb: @ramazan$/.test($('.team-played').textContent));
  assert.deepEqual(supa.state.teamPlays.map(x => x.user_id), [ur]);
  // The answer opens on a tap; "Mənə əlavə et" keeps the comment.
  await K.page.getByRole('button', { name: 'Cavab · toxun' }).click();
  assert.match(await K.page.locator('.team-item.question').textContent(), /Cavab: Bakı.*Badkubə/s);

  await R.page.locator('.team-item.question').getByRole('button', { name: 'Mənə əlavə et' }).click();
  await R.page.locator('.team-item.question').getByText('✓ Əlavə olundu').waitFor();
  const mineQ = await R.page.evaluate(() => { const c = items.find(i => i.type === 'question'); return { comment: c.comment, answer: c.answer, status: c.status }; });
  assert.deepEqual(mineQ, { comment: 'Badkubə', answer: 'Bakı', status: 'idea' });

  // R leaves: the question stays, R's mark goes.
  await R.page.click('[data-ttab=members]');
  await R.page.click('#team-leave');
  await R.page.waitForFunction(() => /komandasından çıxdın/.test($('#teams-msg').textContent));
  assert.equal(await R.page.locator('.team-row').count(), 0);
  assert.equal(supa.state.teamItems.length, 1);
  assert.equal(supa.state.teamPlays.length, 0);
  assert.deepEqual([...K.errors, ...R.errors], []);
});

test('008 işlədilməyib: menyu işləyir, Komandalar aydın xəta göstərir; çıxanda düymələr gizlənir', async () => {
  const supa = fakeSupabase({ users: people() });
  supa.state.noTeams = true;
  const K = await device(supa);
  await signIn(K.page, 'k@example.com');
  await openMenu(K.page);
  assert.equal(await K.page.locator('#btn-team-requests').isVisible(), false);
  await K.page.click('#btn-teams');
  await K.page.waitForFunction(() => /008_teams\.sql işlədilməyib/.test($('#teams-msg').textContent));
  await K.page.click('#teams-close');
  await addNote(K.page, 'Bir fakt');
  await K.page.evaluate(() => openView(items.find(i => i.text === 'Bir fakt')));
  assert.equal(await K.page.locator('#view-team').isVisible(), false, '"Komandaya göndər" without a team');
  assert.deepEqual(K.errors, []);
});

test('admin (009): "Bütün komandalar" siyahısı, istənilən komandaya yalnız baxış; başqası siyahını görmür', async () => {
  const supa = fakeSupabase({ users: people() });
  const uk = uidOf(supa, 'k@example.com'), ur = uidOf(supa, 'r@example.com'), um = uidOf(supa, 'm@example.com');
  supa.state.admins.add(um);
  const tid = seedTeam(supa, 'Gəncə Ulduzları', uk, [ur]);
  const at = '2026-12-02T00:00:00.000Z';
  supa.state.teamItems.push(
    { id: crypto.randomUUID(), team_id: tid, author: uk, type: 'fact', data: { type: 'fact', text: 'Komandanın gizli faktı', answer: 'Cavab', tags: [], images: [] }, created_at: at, updated_at: at },
    { id: 'q1', team_id: tid, author: ur, type: 'question', data: { type: 'question', qtype: 'nhn', text: 'Komandanın sualı', answer: 'Sualın cavabı', tags: [], images: [] }, created_at: at, updated_at: at });
  supa.state.teamPlays.push({ team_id: tid, item_id: 'q1', user_id: uk, at });

  const M = await device(supa);
  await signIn(M.page, 'm@example.com');
  await openMenu(M.page);
  await M.page.click('#btn-teams');
  await M.page.waitForFunction(() => teams.loaded && teams.admin);
  await M.page.locator('#teams-all .team-row', { hasText: 'Gəncə Ulduzları' }).waitFor();
  assert.match(await M.page.textContent('#teams-all'), /Kapitan: @kerim · 2 üzv|Kapitan: kerim · 2 üzv/);
  assert.equal(await M.page.locator('#teams-list .team-row').count(), 0, 'not his own team');
  await M.page.locator('#teams-all .team-row', { hasText: 'Gəncə Ulduzları' }).click();
  await M.page.waitForFunction(() => team?.loaded && !$('#team-msg').textContent.startsWith('Yüklənir'));
  assert.match(await M.page.textContent('#team-sub'), /Yalnız baxış/);
  assert.match(await M.page.textContent('#team-list'), /Komandanın gizli faktı/);
  assert.equal(await M.page.locator('#team-add').isVisible(), false, 'the admin may not add');
  await M.page.click('[data-ttab=question]');
  assert.match(await M.page.textContent('#team-list'), /Oynayıb: (@kerim|kerim)/);
  assert.equal(await M.page.locator('.play-btn').count(), 0, 'the admin may not mark "Oynadım"');
  await M.page.click('[data-ttab=members]');
  assert.equal(await M.page.locator('#team-invite-box').isVisible(), false);
  assert.equal(await M.page.locator('#team-leave').isVisible(), false);
  // Still open after a refresh (not "Artıq bu komandada deyilsən").
  await M.page.click('#team-refresh');
  await M.page.waitForFunction(() => team?.loaded && !$('#team-msg').textContent.startsWith('Yüklənir'));
  assert.equal(await M.page.locator('#team-dialog').isVisible(), true);

  // Someone else (not admin, not a member) sees no list.
  const S = await device(supa);
  await signIn(S.page, 's@example.com');
  await openMenu(S.page);
  await S.page.click('#btn-teams');
  await S.page.waitForFunction(() => teams.loaded);
  assert.equal(await S.page.locator('#teams-all-box').isVisible(), false);
  assert.deepEqual([...M.errors, ...S.errors], []);
});
