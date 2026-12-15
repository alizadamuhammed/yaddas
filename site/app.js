'use strict';

// ---------- Storage ----------
const STORE_KEY = 'yaddas.v1';

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    const data = raw ? JSON.parse(raw) : null;
    return Array.isArray(data?.items) ? data.items : [];
  } catch {
    return [];
  }
}

function save() {
  localStorage.setItem(STORE_KEY, JSON.stringify({ version: 1, items }));
}

// Ask the browser not to evict our data when disk is low.
navigator.storage?.persist?.();

let items = load();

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
  return items
    .filter(it => it.type === state.type)
    .filter(it => [...state.tags].every(t => it.tags?.includes(t)))
    .filter(it => state.type !== 'quote' || state.used === 'all' || (state.used === 'used') === !!it.used)
    .filter(it => { const h = haystack(it); return words.every(w => h.includes(w)); })
    .sort((a, b) => b.created - a.created);
}

function tagCounts(type) {
  const counts = new Map();
  for (const it of items) {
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
  // tabs + counters
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.type === state.type));
  $('#count-fact').textContent = items.filter(i => i.type === 'fact').length;
  $('#count-quote').textContent = items.filter(i => i.type === 'quote').length;
  $('#filter-used').hidden = state.type !== 'quote';

  // tags
  const counts = tagCounts(state.type);
  $('#active-tags').replaceChildren(...[...state.tags].map(t => tagChip(t, { on: true })));
  $('#tag-cloud').replaceChildren(...(counts.length
    ? counts.map(([t, n]) => tagChip(t, { count: n, on: state.tags.has(t) }))
    : [el('span', { className: 'muted', textContent: 'Hələ teq yoxdur.' })]));
  $('#tag-suggestions').replaceChildren(...tagCounts(state.type).map(([t]) => el('option', { value: t })));

  // list
  const words = fold(state.query).split(/\s+/).filter(Boolean);
  const rows = filtered();
  listEl.replaceChildren(...rows.map(it => renderItem(it, words)));

  const total = items.filter(i => i.type === state.type).length;
  const filtering = words.length || state.tags.size || (state.type === 'quote' && state.used !== 'all');
  $('#result-info').textContent = filtering ? `${rows.length} nəticə (cəmi ${total})` : '';
  const empty = $('#empty');
  empty.hidden = rows.length > 0;
  empty.textContent = total === 0
    ? (state.type === 'fact' ? 'Hələ fakt yoxdur. “+ Yeni” ilə ilkini əlavə edin.' : 'Hələ material yoxdur. Kitabdan bir parça əlavə edin.')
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
let editing = null;

function openEditor(it = null) {
  editing = it;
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
  form.text.focus();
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
  if (editing) Object.assign(editing, data);
  else items.push({ id: newId(), type, created: now, ...data });
  save();
  dialog.close();
  render();
}

form.addEventListener('submit', e => { e.preventDefault(); submitEditor(); });
form.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submitEditor(); });
$('#btn-cancel').addEventListener('click', () => dialog.close());
$('#btn-delete').addEventListener('click', () => {
  if (!editing || !confirm('Bu qeyd silinsin?')) return;
  items = items.filter(i => i !== editing);
  save();
  dialog.close();
  render();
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
  if (dialog.open || /input|textarea|select/i.test(document.activeElement?.tagName)) return;
  if (e.key === '/') { e.preventDefault(); $('#search').focus(); }
  if (e.key === 'n') { e.preventDefault(); openEditor(); }
});

// ---------- Backup ----------
$('#btn-export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ version: 1, exported: new Date().toISOString(), items }, null, 2)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `yaddas-${new Date().toISOString().slice(0, 10)}.json` });
  a.click();
  URL.revokeObjectURL(a.href);
});

$('#file-import').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const incoming = JSON.parse(await file.text()).items;
    if (!Array.isArray(incoming)) throw new Error('format');
    const byId = new Map(items.map(i => [i.id, i]));
    let added = 0, updated = 0;
    for (const it of incoming) {
      if (!it?.id || !it.text || !['fact', 'quote'].includes(it.type)) continue;
      const cur = byId.get(it.id);
      if (!cur) { byId.set(it.id, it); added++; }
      else if ((it.updated || 0) > (cur.updated || 0)) { byId.set(it.id, it); updated++; }
    }
    items = [...byId.values()];
    save();
    render();
    alert(`Bərpa olundu: ${added} yeni, ${updated} yenilənmiş qeyd.`);
  } catch {
    alert('Bu fayl oxunmadı. “Yedəklə” ilə yüklənmiş JSON faylı seçin.');
  }
});

render();
