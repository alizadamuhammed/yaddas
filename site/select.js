'use strict';
// "Seç": pick several records in Faktlar / Materiallar / Suallar, then star, tag, send to a friend,
// send to a team or delete them together. A long press on a record starts it too.

let sel = null;   // { type, ids: Set } while choosing
const SEL_TYPES = ['fact', 'quote', 'question'];
const selItems = () => (sel ? [...sel.ids].map(byId).filter(it => it && !it.deleted) : []);

// Called by render(): at its start (no rows) and after the list is drawn (rows).
function selSync(rows) {
  if (sel && (sel.type !== state.type || state.view !== 'list')) sel = null;
  $('#btn-select').hidden = !SEL_TYPES.includes(state.type) || state.view !== 'list';
  $('#btn-select').classList.toggle('on', !!sel);
  document.body.classList.toggle('selecting', !!sel);
  $('#sel-bar').hidden = !sel;
  if (!sel) return;
  for (const id of sel.ids) if (!byId(id) || byId(id).deleted) sel.ids.delete(id);
  if (rows) for (const li of $('#list').children) selMark(li);
  selBar();
}
function selMark(li) {
  if (!li.dataset.id) return;
  const on = sel?.ids.has(li.dataset.id);
  li.classList.toggle('sel', !!on);
  if (sel) { li.setAttribute('role', 'checkbox'); li.setAttribute('aria-checked', String(!!on)); }
}
function selBar() {
  const n = sel.ids.size;
  $('#sel-count').textContent = n ? `${n} seçildi` : 'Qeydlərə toxun';
  const shown = filtered().map(it => it.id);
  $('#sel-all').textContent = shown.length && shown.every(id => sel.ids.has(id)) ? 'Heç birini' : 'Hamısını seç';
  for (const b of document.querySelectorAll('#sel-bar .sel-actions button')) b.disabled = !n;
  $('#sel-team').hidden = sel.type !== 'fact' || !account.user;
  $('#sel-send').hidden = !account.user;
}
function selStart(id) {
  sel = { type: state.type, ids: new Set(id ? [id] : []) };
  render();
}
function selStop() { sel = null; render(); }
function selToggle(li) {
  const id = li.dataset.id;
  sel.ids.has(id) ? sel.ids.delete(id) : sel.ids.add(id);
  selMark(li);
  selBar();
}

$('#btn-select').addEventListener('click', () => (sel ? selStop() : selStart()));
$('#sel-done').addEventListener('click', selStop);
$('#sel-all').addEventListener('click', () => {
  const shown = filtered().map(it => it.id);
  const all = shown.every(id => sel.ids.has(id));
  for (const id of shown) all ? sel.ids.delete(id) : sel.ids.add(id);
  render();
});

// While choosing, a tap (or Enter / Space) toggles the record instead of opening it.
const list = $('#list');
let pressTimer = null, longPressed = false;
list.addEventListener('click', e => {
  const li = e.target.closest('li.item');
  if (longPressed) { longPressed = false; e.preventDefault(); e.stopPropagation(); return; }
  if (!sel || !li?.dataset.id) return;
  e.preventDefault(); e.stopPropagation();
  selToggle(li);
}, true);
list.addEventListener('keydown', e => {
  if (!sel || (e.key !== 'Enter' && e.key !== ' ')) return;
  const li = e.target.closest('li.item');
  if (!li?.dataset.id || e.target !== li) return;
  e.preventDefault(); e.stopPropagation();
  selToggle(li);
}, true);
// A long press starts choosing with that record.
list.addEventListener('pointerdown', e => {
  longPressed = false;
  clearTimeout(pressTimer);
  const li = e.target.closest('li.item');
  if (sel || e.button || !li?.dataset.id || !SEL_TYPES.includes(state.type)) return;
  const x = e.clientX, y = e.clientY;
  const off = () => { clearTimeout(pressTimer); list.removeEventListener('pointermove', move); };
  const move = ev => { if (Math.hypot(ev.clientX - x, ev.clientY - y) > 10) off(); };
  list.addEventListener('pointermove', move);
  list.addEventListener('pointerup', off, { once: true });
  list.addEventListener('pointercancel', off, { once: true });
  pressTimer = setTimeout(() => { off(); longPressed = true; navigator.vibrate?.(15); selStart(li.dataset.id); }, 550);
});
list.addEventListener('contextmenu', e => { if (sel) e.preventDefault(); });

// ---------- Actions ----------
$('#sel-star').addEventListener('click', () => {
  const its = selItems();
  const on = !its.every(it => it.star);
  for (const it of its) touch(it, { star: on });
  changed();
  toast(on ? `${its.length} qeyd ulduzlandı.` : `${its.length} qeydin ulduzu götürüldü.`);
});
$('#sel-send').addEventListener('click', () => openSendDialog(selItems()));
$('#sel-team').addEventListener('click', () => openTeamSend(selItems()));
$('#sel-del').addEventListener('click', () => {
  const its = selItems();
  if (!its.length) return;
  if (!confirm(`${its.length} qeyd silinsin?`)) return;
  if (!confirm(`Əminsən? ${its.length} qeyd bütün cihazlarından silinəcək və geri qaytarılmayacaq.`)) return;
  for (const it of its) tombstone(it);
  sel = null;
  changed();
  toast(`${its.length} qeyd silindi.`);
});

// Tags: add one or more to every chosen record, or take one away from all of them.
const selTagDialog = $('#sel-tag-dialog');
function renderSelTags() {
  const its = selItems();
  $('#sel-tag-what').textContent = `${its.length} qeyd seçilib`;
  const have = [...new Set(its.flatMap(it => it.tags || []))].sort((a, b) => a.localeCompare(b, 'az'));
  $('#sel-tag-have').replaceChildren(...(have.length
    ? have.map(t => el('button', { type: 'button', className: 'tag', style: tagStyle(t), title: 'Bu teqi seçilmiş qeydlərdən götür',
      onclick: () => {
        for (const it of its) if (it.tags?.includes(t)) touch(it, { tags: it.tags.filter(x => x !== t) });
        changed();
        renderSelTags();
      } }, '#' + t, ' ', icon('x')))
    : [el('span', { className: 'muted', textContent: 'Seçilmiş qeydlərdə teq yoxdur.' })]));
}
$('#sel-tag').addEventListener('click', () => {
  $('#sel-tag-input').value = '';
  $('#sel-tag-list').replaceChildren(...tagCounts().map(([t]) => el('option', { value: t })));
  renderSelTags();
  selTagDialog.showModal();
});
$('#sel-tag-form').addEventListener('submit', e => {
  e.preventDefault();
  const add = parseTags($('#sel-tag-input').value);
  if (!add.length) { $('#sel-tag-input').focus(); return; }
  const its = selItems();
  for (const it of its) {
    const tags = [...new Set([...(it.tags || []), ...add])];
    if (tags.length !== (it.tags || []).length) touch(it, { tags });
  }
  changed();
  selTagDialog.close();
  toast(`${its.length} qeydə əlavə olundu: ${add.map(t => '#' + t).join(' ')}`);
});
$('#sel-tag-cancel').addEventListener('click', () => selTagDialog.close());
