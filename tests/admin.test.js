'use strict';
// 010: "Profillər" only for the admin: every profile, a search, a user's facts (private ones too) read only;
// they never enter the admin's own notes; another user has no menu item and the server refuses him.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, fakeSupabase, user, device: mkDevice, signIn, uidOf } = require('./helpers');

let browser, srv;
before(async () => { srv = await startServer(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); srv?.server.close(); });
const device = supa => mkDevice(browser, srv, supa);

test('admin: Profillər, axtarış, istifadəçinin faktları (gizlilər də); öz qeydlərinə düşmür; başqası görmür', async () => {
  const supa = fakeSupabase({ users: { ...user('m@example.com', 'muha'), ...user('k@example.com', 'kerim'), ...user('s@example.com', 'samir') } });
  const um = uidOf(supa, 'm@example.com'), uk = uidOf(supa, 'k@example.com');
  supa.state.admins.add(um);
  const put = (id, type, data, extra = {}) => supa.state.rows.set(uk + '|' + id, { owner: uk, id, type, data: { id, type, ...data }, deleted: false, updated: 5, visibility: 'private', server_updated: '2026-12-16T00:00:00Z', server_seq: ++supa.state.seq, ...extra });
  put('f1', 'fact', { text: 'Gizli fakt Bakı haqqında', answer: 'Bakı', tags: ['coğrafiya'] });
  put('f2', 'fact', { text: 'İkinci fakt Gəncə', answer: 'Gəncə' });
  put('q1', 'question', { qtype: 'nhn', text: 'Sual, görünməməli' });
  put('d1', 'fact', { text: 'Silinmiş' }, { deleted: true });

  const M = await device(supa);
  await signIn(M.page, 'm@example.com');
  await M.page.click('#btn-menu');
  await M.page.locator('#btn-admin-profiles').waitFor();
  await M.page.click('#btn-admin-profiles');
  await M.page.locator('#aprof-list .aprof-row', { hasText: '@kerim' }).waitFor();
  assert.equal(await M.page.locator('#aprof-list .aprof-row').count(), 3);
  assert.match(await M.page.textContent('#aprof-list'), /@kerim\s*2 fakt/);
  await M.page.fill('#aprof-q', 'sam');
  await M.page.waitForFunction(() => document.querySelectorAll('#aprof-list .aprof-row').length === 1);
  assert.match(await M.page.textContent('#aprof-list'), /@samir/);
  await M.page.fill('#aprof-q', 'ker');
  await M.page.locator('#aprof-list .aprof-row', { hasText: '@kerim' }).click();
  await M.page.waitForFunction(() => /2 fakt/.test($('#aprof-sub').textContent));
  const text = await M.page.textContent('#aprof-list');
  assert.match(text, /Gizli fakt Bakı haqqında/);
  assert.match(text, /Bakı/, 'the answer shows');
  assert.doesNotMatch(text, /Sual, görünməməli|Silinmiş/);
  await M.page.fill('#aprof-q', 'gəncə');
  assert.equal(await M.page.locator('#aprof-list li.item').count(), 1, 'search in the facts');
  await M.page.click('#aprof-back');
  await M.page.locator('#aprof-list .aprof-row', { hasText: '@samir' }).waitFor();
  assert.equal(await M.page.evaluate(() => live().length), 0, "nobody's facts enter the admin's notes");

  const S = await device(supa);
  await signIn(S.page, 's@example.com');
  await S.page.click('#btn-menu');
  await S.page.waitForTimeout(300);
  assert.equal(await S.page.locator('#btn-admin-profiles').isVisible(), false);
  const res = await S.page.evaluate(async t => (await sb.rpc('admin_user_facts', { target: t })).error?.code, uk);
  assert.equal(res, '42501', 'the server refuses a non-admin');
  assert.deepEqual([...M.errors, ...S.errors], []);
});
