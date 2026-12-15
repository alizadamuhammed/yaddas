'use strict';
// Records of kinds this version does not know (made by a newer version or by yaddas-online)
// are kept, saved and synced, but not shown.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, openApp, fakeGithub } = require('./helpers');

let browser, srv;
before(async () => { srv = await startServer(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); srv?.server.close(); });

const T = Date.now() - 1e6;
const FACT = { id: 'f1', type: 'fact', text: 'Bakı Xəzərin sahilindədir', tags: ['yer'], created: T, updated: T };
const ALIEN = { id: 'c1', type: 'collection', text: 'Gələcək tip: yerlər', tags: ['yer', 'gizli'], created: T, updated: T, extra: { a: 1 } };

test('mergeItems: tanımadığı tipi saxlayır, id-siz olanları atır, yenisi qalib gəlir', async () => {
  const { ctx, page } = await openApp(browser, srv.base);
  const out = await page.evaluate(([f, c]) => {
    const local = [{ ...f }, { id: 'c1', type: 'collection', text: 'köhnə', updated: 1 }];
    const remote = [c, { type: 'fact', text: 'id yoxdur' }, null, { id: 'x1', type: 'yeni-tip', updated: 5 }];
    return mergeItems(local, remote).sort((a, b) => (a.id < b.id ? -1 : 1));
  }, [FACT, ALIEN]);
  assert.deepEqual(out.map(i => i.id), ['c1', 'f1', 'x1']);
  assert.deepEqual(out[0], ALIEN);
  await ctx.close();
});

test('UI tanımadığı tipi göstərmir, amma saxlanılır və yedəyə düşür', async () => {
  const { ctx, page, errors } = await openApp(browser, srv.base, {
    init: list => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('yaddas.v1', JSON.stringify({ version: 1, items: list })); sessionStorage.setItem('seeded', 1); } },
    arg: [FACT, ALIEN],
  });
  const r = await page.evaluate(() => {
    go('fact');
    const list = document.querySelector('#list').textContent;
    state.type = 'fact';
    $('#search').value = 'yer'; render();
    const search = document.querySelector('#list').textContent;
    $('#search').value = ''; render();
    const tags = tagCounts().map(([t]) => t);
    renameTag('yer', 'məkan');
    return { list, search, tags, live: live().map(i => i.id), all: items.map(i => i.id),
      saved: JSON.parse(localStorage.getItem(STORE_KEY)).items };
  });
  assert.match(r.list, /Bakı/);
  assert.doesNotMatch(r.list + r.search, /Gələcək tip/);
  assert.ok(!r.tags.includes('gizli'), 'gizli tipin teqləri sayılmır');
  assert.deepEqual(r.live, ['f1']);
  assert.deepEqual(r.all, ['f1', 'c1']);
  const savedAlien = r.saved.find(i => i.id === 'c1');
  assert.deepEqual(savedAlien, ALIEN, 'teq dəyişikliyi gizli qeydə toxunmur, qeyd olduğu kimi qalır');
  assert.deepEqual(r.saved.find(i => i.id === 'f1').tags, ['məkan']);

  // Backup file holds it too.
  const [dl] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => $('#btn-export').click())]);
  const backup = JSON.parse(require('fs').readFileSync(await dl.path(), 'utf8'));
  assert.deepEqual(backup.items.map(i => i.id).sort(), ['c1', 'f1']);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('GitHub sinxronu: köhnə versiya data.json-dakı tanımadığı tipi silmir', async () => {
  const TOMB = { id: 'del1', type: 'collection', deleted: true, updated: T };
  const { ctx, page, errors, extra: gh } = await openApp(browser, srv.base, {
    setup: c => fakeGithub(c, { items: [ALIEN, TOMB] }),
    init: list => {
      if (sessionStorage.getItem('seeded')) return;
      localStorage.setItem('yaddas.v1', JSON.stringify({ version: 1, items: list }));
      localStorage.setItem('yaddas.sync', JSON.stringify({ repo: 'u/yaddas-data', token: 't' }));
      sessionStorage.setItem('seeded', 1);
    },
    arg: [FACT],
  });
  const synced = () => page.waitForFunction(() => !syncRunning && $('#btn-sync').dataset.state === 'ok');
  await synced();
  const pushed = gh.items().sort((a, b) => (a.id < b.id ? -1 : 1));
  assert.deepEqual(pushed.map(i => i.id), ['c1', 'del1', 'f1']);
  assert.deepEqual(pushed[0], ALIEN);
  assert.equal(gh.puts.length, 1);
  const visible = await page.evaluate(() => { go('fact'); return document.querySelector('#list').textContent; });
  assert.match(visible, /Bakı/);
  assert.doesNotMatch(visible, /Gələcək tip/);
  // A second sync has nothing new to send.
  await page.evaluate(() => runSync());
  await synced();
  assert.equal(gh.puts.length, 1);
  assert.deepEqual(errors, []);
  await ctx.close();
});
