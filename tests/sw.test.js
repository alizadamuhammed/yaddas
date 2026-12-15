'use strict';
// The service worker runs in node with fake `self` and `caches`: only the activate step is checked.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'site', 'sw.js'), 'utf8');

function loadSw(cacheNames) {
  const names = new Set(cacheNames);
  const handlers = {};
  const ctx = {
    self: { addEventListener: (type, fn) => { handlers[type] = fn; }, clients: { claim: async () => {} } },
    caches: {
      keys: async () => [...names],
      delete: async k => names.delete(k),
    },
    location: { origin: 'https://example.github.io' },
    URL, Request: class {}, Promise,
  };
  vm.runInNewContext(SRC, ctx);
  return { names, handlers, ctx };
}

async function activate(names) {
  const sw = loadSw(names);
  let done;
  sw.handlers.activate({ waitUntil: p => { done = p; } });
  await done;
  return [...sw.names].sort();
}

test('activate: yalnız öz köhnə keşlərini silir, yaddas-online-* keşlərinə toxunmur', async () => {
  const own = SRC.match(/const CACHE = '([^']+)'/)[1];
  const cdn = SRC.match(/const CDN_CACHE = '([^']+)'/)[1];
  const left = await activate([own, cdn, 'yaddas-v1', 'yaddas-v16', 'yaddas-cdn-v0',
    'yaddas-online-v10', 'yaddas-online-cdn-v1', 'yaddas-online-v11', 'başqa-tətbiq']);
  assert.deepEqual(left, [own, cdn, 'yaddas-online-v10', 'yaddas-online-cdn-v1', 'yaddas-online-v11', 'başqa-tətbiq'].sort());
});

test('keş versiyası artırılıb (v16-dan böyük)', () => {
  const n = +SRC.match(/const CACHE = 'yaddas-v(\d+)'/)[1];
  assert.ok(n > 16, `CACHE versiyası ${n}`);
});
