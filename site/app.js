'use strict';
// Core: records, rendering, editor, tags, sources, random fact, backup.
// Loaded first; images.js, sync.js, ocr.js, review.js add to it; main.js starts the app.

// ---------- Local storage ----------
const STORE_KEY = 'yaddas.v1';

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

navigator.storage?.persist?.();

// All records, including deleted ones (kept as tombstones so a deletion
// on one device also reaches the others).
let items = loadLocal();
const live = () => items.filter(i => !i.deleted);
const byId = id => items.find(i => i.id === id);

// Any local change: save, redraw, and schedule a sync.
function changed() {
  saveLocal();
  render();
  scheduleSync();
}

// Change one record and stamp it.
function touch(it, patch) {
  Object.assign(it, patch, { updated: Date.now() });
}

// Merge two lists by id; the newer `updated` wins.
function mergeItems(local, remote) {
  const map = new Map(local.map(i => [i.id, i]));
  for (const it of remote) {
    if (!it?.id || !['fact', 'quote', 'book'].includes(it.type)) continue;
    const cur = map.get(it.id);
    if (!cur || (it.updated || 0) > (cur.updated || 0)) map.set(it.id, it);
  }
  return [...map.values()];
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

const normTag = t => String(t).trim().replace(/^#/, '').toLocaleLowerCase('az');
function parseTags(s) {
  const seen = new Set();
  return String(s || '')
    .split(/[,;\n]/)
    .map(normTag)
    .filter(t => t && !seen.has(t) && seen.add(t));
}

function newId() {
  return crypto.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else node[k] = v;
  }
  for (const c of children) if (c != null && c !== false) node.append(c);
  return node;
}

const searchWords = () => fold(state.query).split(/\s+/).filter(Boolean);

// Text with search words wrapped in <mark>, built safely from DOM nodes.
function highlighted(text, words) {
  text = String(text ?? '');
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

// "[[hidden]]" parts of a fact: shown bold in the list, blanked in review.
const plainText = t => String(t || '').replace(/\[\[(.+?)\]\]/g, '$1');
function textWithCloze(text, words) {
  const frag = document.createDocumentFragment();
  String(text).split(/(\[\[.+?\]\])/).forEach(part => {
    const m = part.match(/^\[\[(.+)\]\]$/);
    frag.append(m ? el('b', { className: 'cloze' }, highlighted(m[1], words)) : highlighted(part, words));
  });
  return frag;
}

// ---------- State ----------
const state = {
  type: 'fact',          // 'fact' | 'quote' | 'review' | 'books'
  query: '',
  tags: new Set(),       // active tag filters (AND)
  source: null,          // active source/book filter (folded name)
  star: false,           // only starred
  used: 'all',           // quote filter
  view: 'list',          // 'list' | 'sources'
};

const $ = sel => document.querySelector(sel);

// ---------- Filtering ----------
function haystack(it) {
  return fold([plainText(it.text), it.answer, it.source, it.author, it.page, it.note, (it.tags || []).join(' ')].join(' \n '));
}

// Sources are grouped ignoring case and Azerbaijani letters.
const sourceKey = it => fold((it.source || '').trim());

function filtered() {
  const words = searchWords();
  return live()
    .filter(it => it.type === state.type)
    .filter(it => [...state.tags].every(t => it.tags?.includes(t)))
    .filter(it => !state.source || sourceKey(it) === state.source)
    .filter(it => !state.star || it.star)
    .filter(it => state.type !== 'quote' || state.used === 'all' || (state.used === 'used') === !!it.used)
    .filter(it => { const h = haystack(it); return words.every(w => h.includes(w)); })
    .sort((a, b) => b.created - a.created);
}

function tagCounts(type) {
  const counts = new Map();
  for (const it of live()) {
    if (type && it.type !== type) continue;
    for (const t of it.tags || []) counts.set(t, (counts.get(t) || 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'az'));
}

// ---------- Rendering ----------
function tagChip(t, { count, on } = {}) {
  const chip = el('button', { type: 'button', className: 'tag' + (on ? ' on' : ''), textContent: '#' + t });
  if (count != null) chip.append(el('small', { textContent: count }));
  if (on) chip.title = 'Filtri götür';
  chip.addEventListener('click', e => { e.stopPropagation(); toggleTag(t); });
  return chip;
}

function toggleTag(t) {
  if (state.type === 'review') return;
  state.tags.has(t) ? state.tags.delete(t) : state.tags.add(t);
  state.view = 'list';
  $('#random-dialog').open && $('#random-dialog').close();
  render();
}

function render() {
  const all = live();
  const isReview = state.type === 'review';
  const isBooks = state.type === 'books';
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.type === state.type));
  $('#count-fact').textContent = all.filter(i => i.type === 'fact').length;
  $('#count-quote').textContent = all.filter(i => i.type === 'quote').length;
  $('#count-review').textContent = all.filter(i => i.learn && isCard(i)).length || '';
  $('#count-books').textContent = all.filter(i => i.type === 'book').length;

  $('#browse').hidden = isReview || isBooks;
  $('#review').hidden = !isReview;
  $('#library').hidden = !isBooks;
  $('.bottom').hidden = isReview;
  if (isReview) { renderReview(); return; }
  if (isBooks) { renderLibrary(); return; }

  $('#filter-used').hidden = state.type !== 'quote';
  $('#btn-star').classList.toggle('on', state.star);
  $('#btn-sources').classList.toggle('on', state.view === 'sources');

  // Active filters line
  const active = [...state.tags].map(t => tagChip(t, { on: true }));
  if (state.source) {
    const name = all.find(i => sourceKey(i) === state.source)?.source || state.source;
    active.unshift(el('button', { type: 'button', className: 'tag on', textContent: '📖 ' + name, title: 'Filtri götür',
      onclick: () => { state.source = null; render(); } }));
  }
  if (state.star) active.unshift(el('button', { type: 'button', className: 'tag on', textContent: '★ ulduzlu', title: 'Filtri götür',
    onclick: () => { state.star = false; render(); } }));
  $('#active-tags').replaceChildren(...active);

  const counts = tagCounts(state.type);
  $('#tag-cloud').replaceChildren(...(counts.length
    ? counts.map(([t, n]) => tagChip(t, { count: n, on: state.tags.has(t) }))
    : [el('span', { className: 'muted', textContent: 'Hələ teq yoxdur.' })]));

  const empty = $('#empty');
  if (state.view === 'sources') {
    $('#result-info').textContent = '';
    const n = renderSources();
    empty.hidden = n > 0;
    empty.textContent = 'Hələ mənbə yazılmış qeyd yoxdur.';
    return;
  }

  const words = searchWords();
  const rows = filtered();
  $('#list').replaceChildren(...rows.map(it => renderItem(it, words)));

  const total = all.filter(i => i.type === state.type).length;
  const filtering = words.length || state.tags.size || state.source || state.star || (state.type === 'quote' && state.used !== 'all');
  $('#result-info').textContent = filtering ? `${rows.length} nəticə (cəmi ${total})` : '';
  empty.hidden = rows.length > 0;
  empty.textContent = total === 0
    ? (state.type === 'fact' ? 'Hələ fakt yoxdur. “+” ilə ilkini əlavə edin.' : 'Hələ material yoxdur. Kitabdan bir parça əlavə edin.')
    : 'Heç nə tapılmadı.';
}

function renderItem(it, words = [], { inDialog = false } = {}) {
  const li = el('li', { className: 'item ' + it.type, tabIndex: 0 });

  li.append(el('button', {
    type: 'button', className: 'star' + (it.star ? ' on' : ''), textContent: it.star ? '★' : '☆',
    title: it.star ? 'Ulduzu götür' : 'Ulduzla (vacib)',
    onclick: e => { e.stopPropagation(); touch(it, { star: !it.star }); changed(); if (inDialog) showRandom(it); },
  }));
  li.append(el('p', { className: 'text' }, textWithCloze(it.text, words)));
  if (it.answer) li.append(el('p', { className: 'answer' }, el('span', { className: 'muted', textContent: 'Cavab: ' }), highlighted(it.answer, words)));

  const meta = [];
  if (it.source) meta.push(it.source);
  if (it.author) meta.push(it.author);
  if (it.page) meta.push('s. ' + it.page);
  const metaEl = el('div', { className: 'meta' });
  if (meta.length) metaEl.append(highlighted(meta.join(' · '), words));
  const badges = [];
  const book = it.bookId && byId(it.bookId);
  if (book && !book.deleted) badges.push(el('button', {
    type: 'button', className: 'link book-link', textContent: `📖 səh. ${it.bookPage || it.page || 1}`, title: 'Kitabda bu səhifəni aç',
    onclick: e => { e.stopPropagation(); if (inDialog) $('#random-dialog').close(); openReader(book, +(it.bookPage || it.page) || 1); },
  }));
  if (it.type === 'quote' && it.used) badges.push(el('span', { className: 'badge-used', textContent: '✓ sualda istifadə olunub' }));
  if (it.learn && isCard(it)) badges.push(el('span', { className: 'badge-learn', textContent: '↻ təkrarlanmalı' }));
  for (const b of badges) metaEl.append(metaEl.childNodes.length ? ' · ' : '', b);
  if (metaEl.childNodes.length) li.append(metaEl);

  if (it.note) li.append(el('p', { className: 'note' }, highlighted(it.note, words)));
  if (it.images?.length) li.append(el('div', { className: 'thumbs' },
    ...it.images.map(p => thumb(p, { onclick: e => { e.stopPropagation(); openLightbox(p); } }))));
  if (it.tags?.length) li.append(el('div', { className: 'tags' }, ...it.tags.map(t => tagChip(t, { on: state.tags.has(t) }))));

  const open = () => { if (inDialog) $('#random-dialog').close(); openEditor(it); };
  li.addEventListener('click', open);
  li.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target === li) open(); });
  return li;
}

// ---------- Sources / books view ----------
const latestFromSource = key => live()
  .filter(i => i.type === state.type && sourceKey(i) === key)
  .sort((a, b) => b.created - a.created)[0];

function renderSources() {
  const groups = new Map();
  for (const it of live()) {
    if (it.type !== state.type || !it.source?.trim()) continue;
    const k = sourceKey(it);
    const g = groups.get(k) || { key: k, name: it.source.trim(), authors: new Set(), n: 0, last: 0 };
    if (it.author?.trim()) g.authors.add(it.author.trim());
    g.n++;
    g.last = Math.max(g.last, it.created || 0);
    groups.set(k, g);
  }
  const words = searchWords();
  const rows = [...groups.values()]
    .filter(g => words.every(w => fold(g.name + ' ' + [...g.authors].join(' ')).includes(w)))
    .sort((a, b) => b.last - a.last);
  $('#list').replaceChildren(...rows.map(g => el('li', {
    className: 'item source-row', tabIndex: 0,
    onclick: () => { state.source = g.key; state.view = 'list'; render(); },
  },
    el('div', { className: 'source-name' }, '📖 ', highlighted(g.name, words)),
    el('div', { className: 'meta' }, [...g.authors].join(', ') + (g.authors.size ? ' · ' : '') + `${g.n} qeyd`),
    state.type === 'quote' ? el('button', {
      type: 'button', className: 'small add-from', textContent: '+ Bu kitabdan',
      onclick: e => { e.stopPropagation(); const l = latestFromSource(g.key); openEditor(null, { source: l.source, author: l.author }); },
    }) : null,
  )));
  return rows.length;
}

// ---------- Editor ----------
const dialog = $('#editor');
const form = $('#form');
let editingId = null;
let draftImages = [];
let draftBook = null; // { bookId, bookPage } when the record comes from a book being read

function openEditor(it = null, prefill = null) {
  editingId = it?.id ?? null;
  const type = it?.type ?? prefill?.type ?? (state.type === 'quote' ? 'quote' : 'fact');
  form.dataset.type = type;
  draftBook = it?.bookId ? { bookId: it.bookId, bookPage: it.bookPage } : prefill?.bookId ? { bookId: prefill.bookId, bookPage: prefill.bookPage } : null;
  $('#form-title').textContent = (it ? 'Redaktə: ' : 'Yeni ') + (type === 'fact' ? 'fakt' : 'material');
  form.querySelectorAll('[data-only]').forEach(n => { n.hidden = n.dataset.only !== type; });

  // A new record starts from the book being viewed, or for quotes from the last book used.
  let pre = prefill;
  let lastPage = '';
  if (!it && !pre && state.source) {
    const l = latestFromSource(state.source);
    if (l) pre = { source: l.source, author: l.author, auto: true };
  }
  if (!it && !pre && type === 'quote') {
    const last = live().filter(i => i.type === 'quote').sort((a, b) => b.created - a.created)[0];
    if (last?.source) { pre = { source: last.source, author: last.author, auto: true }; lastPage = last.page || ''; }
  }

  form.text.value = it?.text ?? pre?.text ?? '';
  form.answer.value = it?.answer ?? '';
  form.source.value = it?.source ?? pre?.source ?? '';
  form.author.value = it?.author ?? pre?.author ?? '';
  form.page.value = it?.page ?? pre?.page ?? '';
  form.page.placeholder = lastPage ? `əvvəlki: ${lastPage}` : '';
  form.tags.value = (it?.tags ?? [...state.tags]).join(', ');
  form.note.value = it?.note ?? '';
  form.used.checked = !!it?.used;
  form.star.checked = it ? !!it.star : state.star;
  $('#prefill-note').hidden = !(!it && pre?.auto && pre.source);
  $('#from-book').hidden = !(!it && pre?.bookId);
  if (!it && pre?.bookId) $('#from-book').textContent = `📖 Kitabdan: ${pre.source}${type === 'quote' ? ', səh. ' + pre.page : ''}`;
  $('#btn-delete').hidden = !it;
  draftImages = [...(it?.images ?? [])];
  renderDraftImages();
  $('#similar').hidden = true;

  $('#tag-suggestions').replaceChildren(...tagCounts().map(([t]) => el('option', { value: t })));
  const sources = new Map();
  for (const i of live()) if (i.type === type && i.source?.trim()) sources.set(sourceKey(i), i.source.trim());
  $('#source-suggestions').replaceChildren(...[...sources.values()].map(s => el('option', { value: s })));

  dialog.showModal();
  dialog.scrollTop = 0;
  if (!it) form.text.focus();
  if (pre?.text) checkSimilar();
}

$('#btn-clear-prefill').addEventListener('click', () => {
  form.source.value = form.author.value = '';
  form.page.placeholder = '';
  $('#prefill-note').hidden = true;
  form.source.focus();
});

function renderDraftImages() {
  $('#draft-images').replaceChildren(...draftImages.map(p => el('div', { className: 'draft-img' },
    thumb(p, { onclick: () => openLightbox(p) }),
    el('button', { type: 'button', className: 'remove', textContent: '×', title: 'Şəkli götür',
      onclick: () => { draftImages = draftImages.filter(x => x !== p); renderDraftImages(); } }),
  )));
}

$('#image-input').addEventListener('change', async e => {
  const files = [...e.target.files];
  e.target.value = '';
  const label = $('#image-label');
  label.textContent = 'Hazırlanır…';
  try {
    for (const f of files) draftImages.push(await addImage(f));
  } catch {
    alert('Şəkil oxunmadı.');
  }
  label.textContent = '🖼 Şəkil əlavə et';
  renderDraftImages();
});

function submitEditor() {
  const text = form.text.value.trim();
  if (!text) { form.text.focus(); return; }
  const type = form.dataset.type;
  const data = {
    text,
    source: form.source.value.trim(),
    tags: parseTags(form.tags.value),
    note: form.note.value.trim(),
    star: form.star.checked,
    images: draftImages,
  };
  if (draftBook) Object.assign(data, draftBook);
  if (type === 'fact') data.answer = form.answer.value.trim();
  if (type === 'quote') Object.assign(data, {
    author: form.author.value.trim(),
    page: form.page.value.trim(),
    used: form.used.checked,
  });
  // Look the record up by id: a sync may have replaced the object meanwhile.
  const cur = editingId && byId(editingId);
  if (cur) touch(cur, data);
  else items.push({ id: newId(), type, created: Date.now(), updated: Date.now(), ...data });
  dialog.close();
  changed();
}

form.addEventListener('submit', e => { e.preventDefault(); submitEditor(); });
form.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submitEditor(); });
$('#btn-cancel').addEventListener('click', () => dialog.close());
$('#btn-delete').addEventListener('click', () => {
  const cur = byId(editingId);
  if (!cur || !confirm('Bu qeyd silinsin?')) return;
  // Keep only a tombstone so other devices learn about the deletion.
  for (const k of Object.keys(cur)) if (!['id', 'type', 'created'].includes(k)) delete cur[k];
  Object.assign(cur, { deleted: true, text: '', tags: [], updated: Date.now() });
  dialog.close();
  changed();
});

// ---------- Duplicate warning ----------
const words3 = s => new Set(fold(plainText(s)).split(/[^\p{L}\p{N}]+/u).filter(w => w.length >= 3));

function findSimilar(text, type, exceptId) {
  const a = words3(text);
  if (a.size < 3) return [];
  const out = [];
  for (const it of live()) {
    if (it.type !== type || it.id === exceptId) continue;
    const b = words3(it.text);
    if (b.size < 3) continue;
    let common = 0;
    for (const w of a) if (b.has(w)) common++;
    const score = common / Math.min(a.size, b.size);
    if (score >= 0.75) out.push([score, it]);
  }
  return out.sort((x, y) => y[0] - x[0]).slice(0, 2).map(x => x[1]);
}

let similarTimer = null;
function checkSimilar() {
  clearTimeout(similarTimer);
  similarTimer = setTimeout(() => {
    const box = $('#similar');
    const found = findSimilar(form.text.value, form.dataset.type, editingId);
    box.hidden = !found.length;
    box.replaceChildren(
      el('b', { textContent: '⚠ Oxşar qeyd artıq var:' }),
      ...found.map(it => {
        const t = plainText(it.text);
        return el('div', { className: 'similar-item', textContent: '«' + t.slice(0, 140) + (t.length > 140 ? '…' : '') + '»' });
      }),
    );
  }, 250);
}
form.text.addEventListener('input', checkSimilar);

// ---------- Tag manager ----------
const tagDialog = $('#tag-dialog');
function renderTagManager() {
  const rows = tagCounts();
  $('#tag-rows').replaceChildren(...(rows.length ? rows.map(([t, n]) => {
    const input = el('input', { type: 'text', value: t, ariaLabel: 'Teqin adı' });
    input.addEventListener('change', () => {
      const to = normTag(input.value);
      if (!to || to === t) { input.value = t; return; }
      const merging = tagCounts().some(([x]) => x === to);
      if (merging && !confirm(`“${to}” teqi artıq var. “${t}” onunla birləşdirilsin?`)) { input.value = t; return; }
      renameTag(t, to);
    });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
    return el('div', { className: 'tag-row' },
      el('span', { className: 'muted', textContent: '#' }), input,
      el('span', { className: 'muted', textContent: n }),
      el('button', { type: 'button', className: 'danger small', textContent: 'Sil',
        onclick: () => { if (confirm(`“${t}” teqi ${n} qeyddən götürülsün? Qeydlərin özü qalacaq.`)) renameTag(t, null); } }),
    );
  }) : [el('p', { className: 'muted', textContent: 'Hələ teq yoxdur.' })]));
}

// Rename (merging into an existing tag), or remove when `to` is null.
function renameTag(from, to) {
  for (const it of live()) {
    if (!it.tags?.includes(from)) continue;
    const tags = it.tags.flatMap(x => (x === from ? (to ? [to] : []) : [x]));
    touch(it, { tags: [...new Set(tags)] });
  }
  if (state.tags.delete(from) && to) state.tags.add(to);
  changed();
  renderTagManager();
}

$('#btn-tags').addEventListener('click', () => { renderTagManager(); tagDialog.showModal(); });
$('#btn-tags-close').addEventListener('click', () => tagDialog.close());

// ---------- Random fact ----------
const randomDialog = $('#random-dialog');
let randomPool = [];
let randomLast = null;
function showRandom(keep) {
  let it = keep;
  if (!it) {
    const pool = randomPool.length > 1 ? randomPool.filter(i => i !== randomLast) : randomPool;
    it = pool[Math.floor(Math.random() * pool.length)];
  }
  randomLast = it;
  $('#random-body').replaceChildren(el('ul', { className: 'list' }, renderItem(it, [], { inDialog: true })));
}
$('#btn-random').addEventListener('click', () => {
  randomPool = filtered();
  if (!randomPool.length) { alert('Göstərmək üçün qeyd yoxdur.'); return; }
  showRandom();
  randomDialog.showModal();
});
$('#btn-random-next').addEventListener('click', () => showRandom());
$('#btn-random-close').addEventListener('click', () => randomDialog.close());

// ---------- Toolbar ----------
document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => {
  if (state.type === b.dataset.type) return;
  state.type = b.dataset.type;
  state.tags.clear();
  state.source = null;
  state.view = 'list';
  render();
}));
$('#search').addEventListener('input', e => { state.query = e.target.value; render(); });
$('#filter-used').addEventListener('change', e => { state.used = e.target.value; render(); });
$('#btn-star').addEventListener('click', () => { state.star = !state.star; render(); });
$('#btn-sources').addEventListener('click', () => { state.view = state.view === 'sources' ? 'list' : 'sources'; render(); });
$('#btn-add').addEventListener('click', () => openEditor(null));
document.addEventListener('keydown', e => {
  if (rd || document.querySelector('dialog[open]') || /input|textarea|select/i.test(document.activeElement?.tagName)) return;
  if (state.type === 'review') { reviewKey(e); return; }
  if (e.key === '/') { e.preventDefault(); $('#search').focus(); }
  if (e.key === 'n') { e.preventDefault(); openEditor(null); }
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
