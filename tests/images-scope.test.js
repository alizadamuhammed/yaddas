'use strict';
// Critic's finding after stage 4 (VACİB 1), kept for the account: a picture goes only to the
// Storage of the side (account) whose notes point at it. A picture of a signed-out note that was
// not moved never reaches the account, and neither does a picture no note points at.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startServer, fakeSupabase, user, device: mkDevice, signIn, uidOf } = require('./helpers');

let browser, srv;
before(async () => { srv = await startServer(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); srv?.server.close(); });
const device = (supa, opts) => mkDevice(browser, srv, supa, opts);

// A note with a picture, added through the app's own code path (putImageRec + changed()).
const addPictureNote = (page, text, name) => page.evaluate(async ([text, name]) => {
  const c = document.createElement('canvas'); c.width = c.height = 8;
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg'));
  const path = `images/${name}.jpg`;
  await putImageRec({ path, blob });
  const now = Date.now();
  items.push({ id: newId(), type: 'fact', text, answer: '', tags: [], source: '', note: '', link: '', star: false, images: [path], created: now, updated: now });
  changed();
  return path;
}, [text, name]);

test('VACİB 1: hesabsız (köçürülməmiş) qeydin şəkli və heç bir qeydin istinad etmədiyi şəkil hesabın Storage-ə getmir', async () => {
  const supa = fakeSupabase({ users: user('h@example.com', 'hesab') });
  const D = await device(supa);
  await addPictureNote(D.page, 'Qonaq şəkilli', 'qonaq-sekli');
  await D.page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = c.height = 8;
    await putImageRec({ path: 'images/yetim.jpg', blob: await new Promise(r => c.toBlob(r, 'image/jpeg')) });
  });
  D.answers = [false]; D.answer = false;   // keep the signed-out notes where they are
  await signIn(D.page, 'h@example.com');
  await addPictureNote(D.page, 'Hesab şəkilli', 'hesab-sekli');
  await D.page.waitForFunction(() => cloudState?.kind === 'ok' && pendingItems().length === 0 && cloud.imgs['images/hesab-sekli.jpg']);
  const uid = uidOf(supa, 'h@example.com');
  assert.deepEqual([...supa.state.files.keys()], [`images/${uid}/images/hesab-sekli.jpg`], 'only the account picture in the account Storage');
  assert.deepEqual(D.errors, []);
  await D.ctx.close();
});
