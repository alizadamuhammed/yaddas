'use strict';
// Admin "Profillər" (010_admin_profiles.sql): every profile, a search, and each user's facts, read only.
// The server checks the admin (admin_profiles / admin_user_facts); the menu item only hides for others.

const aprofDialog = $('#aprof-dialog');
let aprof = { list: [], user: null, facts: [], seq: 0 };

function aprofMsg(t) { $('#aprof-msg').textContent = t; }
function aprofError(err) {
  if (err?.code === 'PGRST202') return 'Əvvəl 010_admin_profiles.sql-i bazada işlət.';
  if (err?.code === '42501') return 'Bu bölmə yalnız admin üçündür.';
  return 'Yüklənmədi: ' + (err?.message || err);
}

async function openAdminProfiles() {
  $('#menu-sheet').open && $('#menu-sheet').close();
  aprof.user = null;
  $('#aprof-q').value = '';
  aprofDialog.open || aprofDialog.showModal();
  await loadAprofList();
}
async function loadAprofList() {
  const seq = ++aprof.seq;
  renderAprof();
  aprofMsg('Yüklənir…');
  try {
    const { data, error } = await sb.rpc('admin_profiles', { q: $('#aprof-q').value.trim().replace(/^@/, '') });
    if (error) throw error;
    if (seq !== aprof.seq || aprof.user) return;
    aprof.list = data;
    aprofMsg(data.length ? '' : 'Heç kim tapılmadı.');
  } catch (err) { if (seq === aprof.seq) aprofMsg(aprofError(err)); }
  renderAprof();
}
async function openAprofUser(p) {
  const seq = ++aprof.seq;
  aprof.user = p;
  aprof.facts = [];
  $('#aprof-q').value = '';
  renderAprof();
  aprofMsg('Yüklənir…');
  try {
    const { data, error } = await sb.rpc('admin_user_facts', { target: p.id });
    if (error) throw error;
    if (seq !== aprof.seq) return;
    // Another user's pictures are not readable here: the facts show without them.
    aprof.facts = data.map(r => ({ ...r.data, id: 'admin-' + r.id, type: 'fact', images: [], star: false, bookId: undefined }));
    aprofMsg(aprof.facts.length ? '' : 'Bu istifadəçinin faktı yoxdur.');
  } catch (err) { if (seq === aprof.seq) aprofMsg(aprofError(err)); }
  renderAprof();
}

function renderAprof() {
  const u = aprof.user;
  $('#aprof-back').hidden = !u;
  $('#aprof-title').textContent = u ? (u.display_name || u.username) : 'Profillər';
  $('#aprof-sub').textContent = u ? `@${u.username} · ${aprof.facts.length} fakt` : (aprof.list.length ? `${aprof.list.length} istifadəçi` : '');
  $('#aprof-q').placeholder = u ? 'Faktlarda axtar…' : 'Ad və ya istifadəçi adı…';
  const box = $('#aprof-list');
  if (!u) {
    box.replaceChildren(...aprof.list.map(p => el('button', { type: 'button', className: 'people-row aprof-row', onclick: () => openAprofUser(p) },
      profileCard(p, { size: 44 }),
      el('span', { className: 'muted', textContent: `${p.facts} fakt` }), icon('chevron-right'))));
    return;
  }
  const words = fold($('#aprof-q').value).split(/\s+/).filter(Boolean);
  const rows = aprof.facts.filter(it => { const h = fold([it.text, it.answer, it.source, ...(it.tags || [])].join(' ')); return words.every(w => h.includes(w)); });
  box.replaceChildren(el('ul', { className: 'list' }, ...rows.map(it => renderItem(it, words, { mode: 'view' }))));
}

let aprofTimer = null;
$('#aprof-q').addEventListener('input', () => {
  if (aprof.user) { renderAprof(); return; }
  clearTimeout(aprofTimer);
  aprofTimer = setTimeout(loadAprofList, 300);
});
$('#aprof-back').addEventListener('click', () => { aprof.user = null; $('#aprof-q').value = ''; loadAprofList(); });
$('#aprof-close').addEventListener('click', () => aprofDialog.close());
$('#btn-admin-profiles').addEventListener('click', () => openAdminProfiles());
aprofDialog.addEventListener('close', () => { aprof = { list: [], user: null, facts: [], seq: aprof.seq + 1 }; $('#aprof-list').replaceChildren(); });
