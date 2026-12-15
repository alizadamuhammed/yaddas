'use strict';
// Card packs: a prepared JSON file of candidate cards (with pictures inside it).
// Each card is marked "keep" or "drop"; only the kept ones are added to the notes.
// Decisions are remembered per pack on this device, so the choosing can be done in several sittings.

const pickDialog = $('#pick-dialog');
let pack = null;          // the opened file
let pickMarks = {};       // card id -> 'keep' | 'drop'
let pickOnlyOpen = false;
let pickWhy = {};          // card id -> why it was dropped (optional)

const pickKey = () => `yaddas.pick.${pack.id}`;
const savePickMarks = () => {
  localStorage.setItem(pickKey(), JSON.stringify(pickMarks));
  localStorage.setItem(pickKey() + '.why', JSON.stringify(pickWhy));
};
const inNotes = id => !!byId(id) && !byId(id).deleted;

function packStats() {
  const ids = pack.items.map(c => c.id);
  const keep = ids.filter(id => pickMarks[id] === 'keep' && !inNotes(id)).length;
  const drop = ids.filter(id => pickMarks[id] === 'drop').length;
  const added = ids.filter(inNotes).length;
  const open = ids.length - ids.filter(id => pickMarks[id] || inNotes(id)).length;
  return { total: ids.length, keep, drop, added, open };
}

function renderPickStats() {
  const s = packStats();
  $('#pick-stat').textContent = ` · ${s.total} kart · ✓ ${s.keep} · ✕ ${s.drop} · seçilməyib ${s.open}` + (s.added ? ` · artıq əlavə olunub ${s.added}` : '');
  $('#pick-save').textContent = s.keep ? `Əlavə et (${s.keep})` : 'Əlavə et';
  $('#pick-save').disabled = !s.keep;
  $('#pick-foot-note').textContent = s.open ? `${s.open} kart hələ seçilməyib` : 'Hamısı seçilib';
  $('#pick-only-open').classList.toggle('on', pickOnlyOpen);
  $('#pick-send-drop').textContent = `📤 Qalmasınları göndər (${s.drop})`;
  $('#pick-send-drop').disabled = !s.drop;
}

function pickCard(c) {
  const mark = inNotes(c.id) ? 'added' : (pickMarks[c.id] || '');
  const card = el('article', { className: `pick-card ${mark}` });
  card.dataset.id = c.id;
  const pics = (c.images || []).map(p => pack.images?.[p]).filter(Boolean);
  if (pics.length) card.append(el('div', { className: 'pick-pics' }, ...pics.map(src =>
    el('img', { src, alt: '', loading: 'lazy', onclick: e => e.currentTarget.classList.toggle('big') }))));
  card.append(el('h3', { className: 'pick-answer' }, c.answer || ''));
  card.append(el('p', { className: 'pick-text' }, c.text || ''));
  if (c.tags?.length) card.append(el('div', { className: 'pick-tags' },
    ...c.tags.map(t => { const s = el('span', { className: 'tag' }, '#' + t); s.style.cssText = tagStyle(t); return s; })));
  if (c.check) card.append(el('p', { className: 'pick-check' }, '⚠ ' + c.check));
  if (mark === 'added') {
    card.append(el('p', { className: 'pick-added' }, '✓ Artıq qeydlərinizdədir'));
    return card;
  }
  const btn = (val, label) => el('button', {
    type: 'button', className: `pick-btn ${val}${pickMarks[c.id] === val ? ' on' : ''}`,
    onclick: () => {
      pickMarks[c.id] = pickMarks[c.id] === val ? undefined : val;
      if (!pickMarks[c.id]) delete pickMarks[c.id];
      savePickMarks();
      card.replaceWith(pickCard(c));
      renderPickStats();
    },
  }, label);
  card.append(el('div', { className: 'pick-actions' }, btn('keep', '✓ Qalsın'), btn('drop', '✕ Qalmasın')));
  if (pickMarks[c.id] === 'drop') {
    const why = el('input', { type: 'text', className: 'pick-why', placeholder: 'Niyə? (istəyə görə)', value: pickWhy[c.id] || '' });
    why.addEventListener('input', () => { pickWhy[c.id] = why.value; if (!why.value.trim()) delete pickWhy[c.id]; savePickMarks(); });
    card.append(why);
  }
  return card;
}

function renderPick() {
  $('#pick-name').textContent = pack.title || 'Kart paketi';
  const groups = new Map((pack.groups || []).map(g => [String(g.key), { ...g, cards: [] }]));
  const loose = { key: '', title: '', cards: [] };
  for (const c of pack.items) {
    if (pickOnlyOpen && (pickMarks[c.id] || inNotes(c.id))) continue;
    (groups.get(String(c.group)) || loose).cards.push(c);
  }
  const out = [];
  for (const g of [...groups.values(), loose]) {
    if (!g.cards.length) continue;
    if (g.title) out.push(el('h2', { className: 'pick-group' }, g.title));
    out.push(...g.cards.map(pickCard));
  }
  if (!out.length) out.push(el('p', { className: 'muted' }, 'Seçilməmiş kart qalmayıb.'));
  $('#pick-list').replaceChildren(...out);
  renderPickStats();
}

function openPack(data) {
  if (!Array.isArray(data?.items) || !data.id) throw new Error('format');
  pack = data;
  try { pickMarks = JSON.parse(localStorage.getItem(pickKey())) || {}; } catch { pickMarks = {}; }
  try { pickWhy = JSON.parse(localStorage.getItem(pickKey() + '.why')) || {}; } catch { pickWhy = {}; }
  pickOnlyOpen = false;
  renderPick();
  pickDialog.showModal();
  $('#pick-list').scrollTop = 0;
}

async function savePick() {
  const chosen = pack.items.filter(c => pickMarks[c.id] === 'keep' && !inNotes(c.id));
  if (!chosen.length) return;
  $('#pick-save').disabled = true;
  const now = Date.now();
  const add = [];
  for (const [i, c] of chosen.entries()) {
    const paths = [];
    for (const p of c.images || []) {
      const src = pack.images?.[p];
      if (!src) continue;
      const blob = await (await fetch(src)).blob();
      await putImageRec({ path: p, blob, pending: true });
      paths.push(p);
    }
    add.push({
      id: c.id, type: c.type || 'fact', text: c.text || '', answer: c.answer || '', tags: c.tags || [],
      source: c.source || '', note: c.note || '', link: c.link || '', star: false, images: paths,
      created: now + i, updated: now + i,   // keep the pack's order among "newest first"
    });
  }
  items = mergeItems(items, add);
  changed();
  renderPick();
  alert(`${add.length} kart əlavə olundu.`);
}

$('#file-pack').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  $('#menu-sheet').close();
  if (!file) return;
  try { openPack(JSON.parse(await file.text())); }
  catch { alert('Bu fayl kart paketi deyil.'); }
});
$('#pick-close').addEventListener('click', () => pickDialog.close());
$('#pick-save').addEventListener('click', () => savePick().catch(err => { alert('Əlavə olunmadı: ' + err.message); renderPickStats(); }));
$('#pick-all-keep').addEventListener('click', () => {
  for (const c of pack.items) if (!inNotes(c.id) && pickMarks[c.id] !== 'drop') pickMarks[c.id] = 'keep';
  savePickMarks(); renderPick();
});
$('#pick-all-clear').addEventListener('click', () => {
  if (!confirm('Bütün seçimlər silinsin?')) return;
  pickMarks = {}; savePickMarks(); renderPick();
});
$('#pick-only-open').addEventListener('click', () => { pickOnlyOpen = !pickOnlyOpen; renderPick(); });

// The dropped cards as plain text, to send back to whoever prepared the pack.
function droppedText() {
  const dropped = pack.items.filter(c => pickMarks[c.id] === 'drop');
  const lines = [`${pack.title || pack.id} — qalmasın dediyim kartlar (${dropped.length}):`, ''];
  for (const c of dropped) {
    lines.push(`• ${c.id.replace(/^p\d+-/, '').replace(/-/g, '.')} — ${c.answer}`);
    if (pickWhy[c.id]?.trim()) lines.push(`  Niyə: ${pickWhy[c.id].trim()}`);
  }
  return lines.join('\n');
}
$('#pick-send-drop').addEventListener('click', async () => {
  const text = droppedText();
  if (navigator.share) {
    try { await navigator.share({ title: 'Qalmasın dediyim kartlar', text }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(text); alert('Siyahı kopyalandı. İndi istədiyiniz yerə yapışdırın.'); return; } catch {}
  const blob = new Blob([text], { type: 'text/plain' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `${pack.id}-qalmasin.txt` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
