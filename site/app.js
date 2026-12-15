'use strict';

// ---------- Local storage ----------
const STORE_KEY = 'yaddas.v1';
const SYNC_KEY = 'yaddas.sync';

function loadLocal() {
  try {
    const data = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    return Array.isArray(data?.items) ? data.items : [];
  } catch {
    return [];
  }
}

function saveLocal() {
  localStorage.setItem(STORE_KEY, JSON.stringify({ version: 1, items }));
}

// Ask the browser not to evict our data when disk is low.
navigator.storage?.persist?.();

// All records, including deleted ones (kept as tombstones so a deletion
// on one device also reaches the others).
let items = loadLocal();
const live = () => items.filter(i => !i.deleted);

// Any local change: save, redraw, and schedule a sync.
function changed() {
  saveLocal();
  render();
  scheduleSync();
}

// Merge two lists by id; the newer `updated` wins.
function mergeItems(local, remote) {
  const byId = new Map(local.map(i => [i.id, i]));
  for (const it of remote) {
    if (!it?.id || !['fact', 'quote'].includes(it.type)) continue;
    const cur = byId.get(it.id);
    if (!cur || (it.updated || 0) > (cur.updated || 0)) byId.set(it.id, it);
  }
  return [...byId.values()];
}

// ---------- Text helpers ----------
// Fold Azerbaijani letters so "seher" finds "şəhər". One char in, one char out,
// so positions stay aligned for highlighting.
const FOLD = {
  'ə': 'e', 'Ə': 'e', 'ı': 'i', 'I': 'i', 'İ': 'i', 'ö': 'o', 'Ö': 'o',
  'ü': 'u', 'Ü': 'u', 'ş': 's', 'Ş': 's', 'ç': 'c', 'Ç': 'c', 'ğ': 'g', 'Ğ': 'g',
};
function fold(s) {
  let out = '';
  for (const ch of String(s ?? '')) {
    if (FOLD[ch]) { out += FOLD[ch]; continue; }
    const low = ch.toLowerCase();
    out += low.length === ch.length ? low : ch;
  }
  return out;
}

function parseTags(s) {
  const seen = new Set();
  return String(s || '')
    .split(/[,;\n]/)
    .map(t => t.trim().replace(/^#/, '').toLocaleLowerCase('az'))
    .filter(t => t && !seen.has(t) && seen.add(t));
}

function newId() {
  return crypto.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  for (const c of children) if (c != null) node.append(c);
  return node;
}

// Text with search words wrapped in <mark>, built safely from DOM nodes.
function highlighted(text, words) {
  const frag = document.createDocumentFragment();
  if (!words.length) { frag.append(text); return frag; }
  const folded = fold(text);
  const ranges = [];
  for (const w of words) {
    let i = folded.indexOf(w);
    while (i !== -1) { ranges.push([i, i + w.length]); i = folded.indexOf(w, i + w.length); }
  }
  ranges.sort((a, b) => a[0] - b[0]);
  let pos = 0;
  for (const [s, e] of ranges) {
    if (s < pos) continue;
    frag.append(text.slice(pos, s), el('mark', { textContent: text.slice(s, e) }));
    pos = e;
  }
  frag.append(text.slice(pos));
  return frag;
}

// ---------- State ----------
const state = {
  type: 'fact',          // 'fact' | 'quote'
  query: '',
  tags: new Set(),       // active tag filters (AND)
  used: 'all',           // quote filter
};

const $ = sel => document.querySelector(sel);
const listEl = $('#list');

// ---------- Rendering ----------
function haystack(it) {
  return fold([it.text, it.source, it.author, it.page, it.note, (it.tags || []).join(' ')].join(' \n '));
}

function filtered() {
  const words = fold(state.query).split(/\s+/).filter(Boolean);
  return live()
    .filter(it => it.type === state.type)
    .filter(it => [...state.tags].every(t => it.tags?.includes(t)))
    .filter(it => state.type !== 'quote' || state.used === 'all' || (state.used === 'used') === !!it.used)
    .filter(it => { const h = haystack(it); return words.every(w => h.includes(w)); })
    .sort((a, b) => b.created - a.created);
}

function tagCounts(type) {
  const counts = new Map();
  for (const it of live()) {
    if (it.type !== type) continue;
    for (const t of it.tags || []) counts.set(t, (counts.get(t) || 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'az'));
}

function tagChip(t, { count, on } = {}) {
  const chip = el('button', { type: 'button', className: 'tag' + (on ? ' on' : ''), textContent: '#' + t });
  if (count != null) chip.append(el('small', { textContent: count }));
  if (on) chip.title = 'Filtri götür';
  chip.addEventListener('click', e => { e.stopPropagation(); toggleTag(t); });
  return chip;
}

function toggleTag(t) {
  state.tags.has(t) ? state.tags.delete(t) : state.tags.add(t);
  render();
}

function render() {
  const all = live();
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.type === state.type));
  $('#count-fact').textContent = all.filter(i => i.type === 'fact').length;
  $('#count-quote').textContent = all.filter(i => i.type === 'quote').length;
  $('#filter-used').hidden = state.type !== 'quote';

  const counts = tagCounts(state.type);
  $('#active-tags').replaceChildren(...[...state.tags].map(t => tagChip(t, { on: true })));
  $('#tag-cloud').replaceChildren(...(counts.length
    ? counts.map(([t, n]) => tagChip(t, { count: n, on: state.tags.has(t) }))
    : [el('span', { className: 'muted', textContent: 'Hələ teq yoxdur.' })]));
  $('#tag-suggestions').replaceChildren(...counts.map(([t]) => el('option', { value: t })));

  const words = fold(state.query).split(/\s+/).filter(Boolean);
  const rows = filtered();
  listEl.replaceChildren(...rows.map(it => renderItem(it, words)));

  const total = all.filter(i => i.type === state.type).length;
  const filtering = words.length || state.tags.size || (state.type === 'quote' && state.used !== 'all');
  $('#result-info').textContent = filtering ? `${rows.length} nəticə (cəmi ${total})` : '';
  const empty = $('#empty');
  empty.hidden = rows.length > 0;
  empty.textContent = total === 0
    ? (state.type === 'fact' ? 'Hələ fakt yoxdur. “+” ilə ilkini əlavə edin.' : 'Hələ material yoxdur. Kitabdan bir parça əlavə edin.')
    : 'Heç nə tapılmadı.';
}

function renderItem(it, words) {
  const li = el('li', { className: 'item ' + it.type, tabIndex: 0 });
  li.append(el('p', { className: 'text' }, highlighted(it.text, words)));

  const meta = [];
  if (it.source) meta.push(it.source);
  if (it.author) meta.push(it.author);
  if (it.page) meta.push('s. ' + it.page);
  const metaEl = el('div', { className: 'meta' });
  if (meta.length) metaEl.append(highlighted(meta.join(' · '), words));
  if (it.type === 'quote' && it.used) metaEl.append(meta.length ? ' · ' : '', el('span', { className: 'badge-used', textContent: '✓ sualda istifadə olunub' }));
  if (metaEl.childNodes.length) li.append(metaEl);

  if (it.note) li.append(el('p', { className: 'note' }, highlighted(it.note, words)));
  if (it.tags?.length) li.append(el('div', { className: 'tags' }, ...it.tags.map(t => tagChip(t, { on: state.tags.has(t) }))));

  li.addEventListener('click', () => openEditor(it));
  li.addEventListener('keydown', e => { if (e.key === 'Enter') openEditor(it); });
  return li;
}

// ---------- Editor ----------
const dialog = $('#editor');
const form = $('#form');
let editingId = null;

function openEditor(it = null) {
  editingId = it?.id ?? null;
  const type = it?.type ?? state.type;
  form.dataset.type = type;
  $('#form-title').textContent = (it ? 'Redaktə: ' : 'Yeni ') + (type === 'fact' ? 'fakt' : 'material');
  form.querySelectorAll('[data-only]').forEach(n => { n.hidden = n.dataset.only !== type; });
  form.text.value = it?.text ?? '';
  form.source.value = it?.source ?? '';
  form.author.value = it?.author ?? '';
  form.page.value = it?.page ?? '';
  form.tags.value = (it?.tags ?? [...state.tags]).join(', ');
  form.note.value = it?.note ?? '';
  form.used.checked = !!it?.used;
  $('#btn-delete').hidden = !it;
  dialog.showModal();
  if (!it) form.text.focus();
}

function submitEditor() {
  const text = form.text.value.trim();
  if (!text) { form.text.focus(); return; }
  const type = form.dataset.type;
  const now = Date.now();
  const data = {
    text,
    source: form.source.value.trim(),
    tags: parseTags(form.tags.value),
    note: form.note.value.trim(),
    updated: now,
  };
  if (type === 'quote') Object.assign(data, {
    author: form.author.value.trim(),
    page: form.page.value.trim(),
    used: form.used.checked,
  });
  // Look the record up by id: a sync may have replaced the object meanwhile.
  const cur = editingId && items.find(i => i.id === editingId);
  if (cur) Object.assign(cur, data);
  else items.push({ id: newId(), type, created: now, ...data });
  dialog.close();
  changed();
}

form.addEventListener('submit', e => { e.preventDefault(); submitEditor(); });
form.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submitEditor(); });
$('#btn-cancel').addEventListener('click', () => dialog.close());
$('#btn-delete').addEventListener('click', () => {
  const cur = items.find(i => i.id === editingId);
  if (!cur || !confirm('Bu qeyd silinsin?')) return;
  // Keep only a tombstone so other devices learn about the deletion.
  for (const k of Object.keys(cur)) if (!['id', 'type', 'created'].includes(k)) delete cur[k];
  Object.assign(cur, { deleted: true, text: '', tags: [], updated: Date.now() });
  dialog.close();
  changed();
});

// ---------- Toolbar ----------
document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => {
  state.type = b.dataset.type;
  state.tags.clear();
  render();
}));
$('#search').addEventListener('input', e => { state.query = e.target.value; render(); });
$('#filter-used').addEventListener('change', e => { state.used = e.target.value; render(); });
$('#btn-add').addEventListener('click', () => openEditor());
document.addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]') || /input|textarea|select/i.test(document.activeElement?.tagName)) return;
  if (e.key === '/') { e.preventDefault(); $('#search').focus(); }
  if (e.key === 'n') { e.preventDefault(); openEditor(); }
});

// ---------- Backup file ----------
$('#btn-export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ version: 1, exported: new Date().toISOString(), items: live() }, null, 2)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `yaddas-${new Date().toISOString().slice(0, 10)}.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

$('#file-import').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const incoming = JSON.parse(await file.text()).items;
    if (!Array.isArray(incoming)) throw new Error('format');
    const before = live().length;
    items = mergeItems(items, incoming.filter(i => i?.text || i?.deleted));
    changed();
    alert(`Bərpa olundu. Qeyd sayı: ${before} → ${live().length}.`);
  } catch {
    alert('Bu fayl oxunmadı. “Yedəklə” ilə yüklənmiş JSON faylı seçin.');
  }
});

// ---------- GitHub sync ----------
// Records live in data.json in the user's own private repository.
// The token stays on this device (localStorage) and is sent only to api.github.com.
const DATA_PATH = 'data.json';
let syncCfg = JSON.parse(localStorage.getItem(SYNC_KEY) || 'null'); // { repo: 'owner/name', token }
let syncTimer = null, syncRunning = false, syncAgain = false;

function b64encode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function b64decode(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
}

async function gh(path, { method = 'GET', body, cfg = syncCfg } = {}) {
  const res = await fetch(`https://api.github.com/repos/${cfg.repo}${path}`, {
    method,
    cache: 'no-store',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${cfg.token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res;
}

function httpError(res) {
  const msg = {
    401: 'Token yanlışdır və ya vaxtı bitib',
    403: 'Tokenin bu repoya yazmaq icazəsi yoxdur',
    404: 'Repo tapılmadı (adı və ya token icazəsi yanlışdır)',
  }[res.status] || `GitHub xətası ${res.status}`;
  return new Error(msg);
}

async function fetchRemote() {
  const res = await gh(`/contents/${DATA_PATH}`);
  if (res.status === 404) return { items: [], sha: null };
  if (!res.ok) throw httpError(res);
  const meta = await res.json();
  let b64 = meta.encoding === 'base64' ? meta.content : '';
  if (!b64) { // files over 1 MB come without content here
    const blob = await gh(`/git/blobs/${meta.sha}`);
    if (!blob.ok) throw httpError(blob);
    b64 = (await blob.json()).content;
  }
  return { items: JSON.parse(b64decode(b64)).items || [], sha: meta.sha };
}

// Returns the new sha, or null if someone else wrote first (sha mismatch).
async function pushRemote(list, sha) {
  const res = await gh(`/contents/${DATA_PATH}`, {
    method: 'PUT',
    body: {
      message: `Yeniləmə: ${list.filter(i => !i.deleted).length} qeyd`,
      content: b64encode(JSON.stringify({ version: 1, items: list }, null, 1)),
      ...(sha ? { sha } : {}),
    },
  });
  if (res.status === 409 || res.status === 422) return null;
  if (!res.ok) throw httpError(res);
  return (await res.json()).content.sha;
}

const canon = list => JSON.stringify([...list].sort((a, b) => (a.id < b.id ? -1 : 1)));

async function runSync() {
  if (!syncCfg) return;
  if (syncRunning) { syncAgain = true; return; }
  if (!navigator.onLine) { setSyncStatus('offline'); return; }
  syncRunning = true;
  setSyncStatus('busy');
  try {
    for (let attempt = 0; ; attempt++) {
      const remote = await fetchRemote();
      items = mergeItems(items, remote.items);
      saveLocal();
      render();
      if (canon(items) === canon(remote.items)) break;      // nothing new to send
      if (await pushRemote(items, remote.sha)) break;
      if (attempt >= 3) throw new Error('Başqa cihazla toqquşma, sonra yenidən cəhd ediləcək');
    }
    localStorage.setItem(SYNC_KEY + '.last', Date.now());
    setSyncStatus('ok');
  } catch (err) {
    setSyncStatus('error', err.message);
  } finally {
    syncRunning = false;
    if (syncAgain) { syncAgain = false; runSync(); }
  }
}

function scheduleSync(delay = 1500) {
  if (!syncCfg) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(runSync, delay);
}

function setSyncStatus(kind, detail = '') {
  const btn = $('#btn-sync');
  const last = +localStorage.getItem(SYNC_KEY + '.last') || 0;
  const time = last ? new Date(last).toLocaleTimeString('az', { hour: '2-digit', minute: '2-digit' }) : '';
  const text = {
    off: 'Sinxron deyil',
    busy: 'Sinxronlaşır…',
    ok: `Sinxron ✓ ${time}`,
    offline: 'Offline',
    error: 'Sinxron xətası',
  }[kind];
  btn.textContent = text;
  btn.dataset.state = kind;
  btn.title = detail || text;
  const msg = $('#sync-msg');
  msg.textContent = kind === 'error' ? detail : (kind === 'ok' ? `Qoşulub. Son sinxronizasiya: ${time}` : '');
  msg.classList.toggle('ok', kind === 'ok');
  $('#storage-note').textContent = syncCfg
    ? `Qeydlər GitHub-da (${syncCfg.repo}) saxlanılır və cihazlar arasında sinxronlaşır.`
    : 'Qeydlər yalnız bu brauzerdə saxlanılır. Sinxronizasiyanı qoşun və ya vaxtaşırı yedəkləyin.';
}

// Settings dialog
const syncDialog = $('#sync-dialog');
const syncForm = $('#sync-form');
$('#btn-sync').addEventListener('click', () => {
  syncForm.repo.value = syncCfg?.repo ?? '';
  syncForm.token.value = syncCfg?.token ?? '';
  $('#btn-sync-off').hidden = !syncCfg;
  $('#btn-sync-now').hidden = !syncCfg;
  syncDialog.showModal();
});
$('#btn-sync-close').addEventListener('click', () => syncDialog.close());
$('#btn-sync-now').addEventListener('click', () => runSync());
$('#btn-sync-off').addEventListener('click', () => {
  if (!confirm('Bu cihazda sinxronizasiya söndürülsün? Qeydlər bu cihazda qalacaq.')) return;
  syncCfg = null;
  localStorage.removeItem(SYNC_KEY);
  setSyncStatus('off');
  syncDialog.close();
});
syncForm.addEventListener('submit', async e => {
  e.preventDefault();
  const repo = syncForm.repo.value.trim()
    .replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
  const token = syncForm.token.value.trim();
  const msg = $('#sync-msg');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { msg.textContent = 'Repo “istifadəçi/ad” formatında olmalıdır.'; return; }
  msg.classList.remove('ok');
  msg.textContent = 'Yoxlanılır…';
  try {
    const res = await gh('', { cfg: { repo, token } });
    if (!res.ok) throw httpError(res);
    const info = await res.json();
    if (!info.private) throw new Error('Bu repo public-dir: qeydləriniz hamıya görünər. Private repo seçin.');
    if (info.permissions && !info.permissions.push) throw new Error('Tokenin bu repoya yazmaq icazəsi yoxdur (Contents: Read and write).');
    syncCfg = { repo, token };
    localStorage.setItem(SYNC_KEY, JSON.stringify(syncCfg));
    $('#btn-sync-off').hidden = false;
    $('#btn-sync-now').hidden = false;
    await runSync();
  } catch (err) {
    msg.classList.remove('ok');
    msg.textContent = err.message === 'Failed to fetch' ? 'İnternet bağlantısı yoxdur.' : err.message;
  }
});

// Sync when the app comes back to the foreground or goes online.
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') scheduleSync(200); });
window.addEventListener('online', () => scheduleSync(200));
window.addEventListener('offline', () => syncCfg && setSyncStatus('offline'));

// ---------- Offline / installable app ----------
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

render();
setSyncStatus(syncCfg ? 'busy' : 'off');
if (syncCfg) runSync();
