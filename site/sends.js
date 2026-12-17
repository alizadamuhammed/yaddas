'use strict';
// "Dosta göndər" (supabase/007_sends.sql): a copy of a fact, material or question goes to chosen
// friends. They accept it (a private copy in their notes, with its pictures) or decline it; the
// sender sees the answer. "Sına": the answer travels hidden; the friend first tries, says
// "Bilirdim" / "Bilmədim", and the sender sees that too. A missed one lands in their repetition.

const SEND_TYPES = ['fact', 'quote', 'question'];
const SEND_MAX = 50;   // records in one batch
const sendDialog = $('#send-dialog');
const inboxDialog = $('#inbox-dialog');
let sendList = [];
// rows: sends the server shows me (both directions); tab: 'in' | 'out'
let inbox = { uid: null, rows: [], tab: 'in', loaded: false };
let inboxPending = 0;          // the menu badge and the dot (app.js reads it)
const inboxRevealed = new Set();   // quiz cards whose answer was opened
let inboxSeq = 0;   // the newest inbox load; an older answer that comes late is dropped
let badgeSeq = 0;

function sendErrorText(err) {
  const msg = String(err?.message || err || '');
  if (!navigator.onLine || /failed to fetch|networkerror|load failed/i.test(msg)) return 'İnternet bağlantısı yoxdur.';
  if (err?.code === '42P01' || err?.code === 'PGRST205') return 'Bazada göndərmə hissəsi yoxdur (supabase/007_sends.sql işlədilməyib).';
  if (/^send_once/.test(err?.hint || '') || /already sent to this friend/.test(msg)) return 'Bu fakt bu dosta artıq göndərilib.';
  if (err?.hint === 'send_daily_limit' || /too many sends/.test(msg)) return 'Bu gün çox göndərmisən (gündə 200). Sabah yenidən cəhd et.';
  if (err?.code === '42501') return 'Göndərilmədi: bu istifadəçi artıq dostun deyil.';
  if (/already answered/.test(msg)) return 'Buna artıq cavab verilib.';
  if (err?.status === 401 || /jwt/i.test(msg)) return 'Sessiyanın vaxtı bitib: yenidən daxil ol.';
  return otherErrorText(err);
}

// A fact with an answer, or a question with answers, can be sent as a quiz.
const canQuiz = it => (it.type === 'fact' && !!it.answer?.trim())
  || (it.type === 'question' && (!!it.answer?.trim() || (it.rows || []).some(r => r.a?.trim())));
const sendTitle = it => (it.type === 'question' && it.qtype === 'xemse' ? `Xəmsə: ${it.theme || ''}` : it.text || it.answer || '').slice(0, 90);

// ---------- Sending ----------
async function openSendDialog(list) {
  if (!sb || !account.user) { openAccount(); return; }
  const all = list.filter(it => it && !it.deleted && SEND_TYPES.includes(it.type));
  sendList = all.slice(0, SEND_MAX);
  if (!sendList.length) return;
  $('#send-what').textContent = sendList.length === 1
    ? `${TYPE_LABEL[sendList[0].type]}: ${sendTitle(sendList[0])}`
    : `${sendList.length} qeyd` + (all.length > SEND_MAX ? ` (göstərilən ${all.length} qeyddən ilk ${SEND_MAX}-i)` : '');
  $('#send-message').value = '';
  $('#send-quiz').checked = false;
  $('#send-quiz-row').hidden = !sendList.some(canQuiz);
  sendMsg('');
  $('#send-go').disabled = false;
  $('#send-go').textContent = 'Göndər';
  $('#send-friends').replaceChildren(el('p', { className: 'muted', textContent: 'Dostlar yüklənir…' }));
  $('#menu-sheet').open && $('#menu-sheet').close();
  $('#filter-sheet').open && $('#filter-sheet').close();
  sendDialog.open || sendDialog.showModal();
  try {
    if (!social.loaded || social.uid !== account.user.id) await loadSocial();
  } catch (err) { sendMsg(sendErrorText(err)); }
  renderSendFriends();
}
const sendMsg = (text, ok = false) => { const m = $('#send-msg'); m.textContent = text; m.classList.toggle('ok', ok); };

function renderSendFriends() {
  const me = account.user?.id;
  const friends = social.rows.filter(r => r.status === 'accepted')
    .map(r => social.people.get(r.requester === me ? r.addressee : r.requester)).filter(Boolean)
    .sort((a, b) => (a.display_name || a.username).localeCompare(b.display_name || b.username, 'az'));
  $('#send-go').hidden = !friends.length;
  if (!friends.length) {
    $('#send-friends').replaceChildren(el('p', { className: 'muted' }, 'Hələ dostun yoxdur. ',
      el('button', { type: 'button', className: 'link', textContent: 'Dost tap', onclick: () => { sendDialog.close(); openSocial(); } })));
    return;
  }
  $('#send-friends').replaceChildren(...friends.map(p => el('label', { className: 'send-friend' },
    el('input', { type: 'checkbox', value: p.id, checked: friends.length === 1 }),
    profileCard(p, { size: 36 }))));
}

// What leaves my notes: the feed's whitelist (the server cleans it again). The note only when shared.
function sendData(it) {
  const d = sharedRecord(it);
  if (!it.shareNote) delete d.note;
  return { ...d, id: it.id };
}

async function submitSend() {
  const to = [...document.querySelectorAll('#send-friends input:checked')].map(i => i.value);
  if (!to.length) { sendMsg('Kimə göndərək? Ən azı bir dost seç.'); return; }
  const uid = account.user?.id;
  if (!uid) return;
  const btn = $('#send-go');
  btn.disabled = true;
  btn.textContent = 'Göndərilir…';
  sendMsg('');
  try {
    // The pictures must be in my Storage before a friend can read them.
    const pics = new Set(sendList.flatMap(it => it.images || []));
    if (pics.size) await cloudUploadFiles(p => pics.has(p), () => false, uid);
    const quiz = $('#send-quiz').checked;
    const message = $('#send-message').value.trim() || null;
    const batch = sendList.length > 1 ? crypto.randomUUID() : null;
    // A fact goes to a friend once: not while it waits, never after "qəbul", after "rədd" in 7 days.
    const blocks = await sendBlocks(to);
    const rows = to.flatMap(recipient => sendList.filter((it, i) => !blocks.has(recipient + ':' + i)).map(it => ({
      id: crypto.randomUUID(), recipient, batch, type: it.type, data: sendData(it), message, quiz: quiz && canQuiz(it),
    })));
    if (!rows.length) throw new Error(blockText([...blocks.values()]));
    for (let i = 0; i < rows.length; i += 100) {
      const { error } = await sb.from('sends').insert(rows.slice(i, i + 100));
      if (error) throw error;
    }
    const names = [...new Set(rows.map(r => r.recipient))].map(id => '@' + (social.people.get(id)?.username || '…')).join(', ');
    sendMsg(`Göndərildi: ${names}. Cavabı "Gələnlər → Göndərdiklərim"-də görəcəksən.`
      + (blocks.size ? ' Göndərilmədi: ' + blockText([...blocks.values()]) : ''), true);
    btn.hidden = true;
    $('#send-cancel').textContent = 'Bağla';
    inbox.loaded = false;
  } catch (err) {
    sendMsg(sendErrorText(err));
    btn.disabled = false;
    btn.textContent = 'Yenidən göndər';
  }
}

// recipient:index (in sendList) -> why it cannot go now. Not knowing (an older database) finds none:
// the server refuses a repeat anyway.
async function sendBlocks(to) {
  const out = new Map();
  if (!sendList.some(it => it.type === 'fact')) return out;
  try {
    const { data, error } = await sb.rpc('send_blocks', { p_recipients: to, p_texts: sendList.map(it => it.type === 'fact' ? it.text || '' : '') });
    if (error) throw error;
    for (const r of data || []) out.set(r.recipient + ':' + (r.i - 1), { ...r, it: sendList[r.i - 1] });
  } catch { /* none known */ }
  return out;
}
function blockText(list) {
  const why = b => {
    const who = '@' + (social.people.get(b.recipient)?.username || '…');
    if (b.status === 'accepted') return `${who} bu faktı artıq qəbul edib.`;
    if (b.status === 'pending') return `${who} bu faktı hələ cavablamayıb.`;
    return `${who} bu faktı rədd edib: ${azDate(b.until)} tarixindən sonra yenə göndərə bilərsən.`;
  };
  if (list.length === 1) return (sendList.length > 1 ? `«${sendTitle(list[0].it)}»: ` : '') + why(list[0]);
  return `${list.length} göndəriş (bu faktlar həmin dostlara artıq göndərilib).`;
}

$('#send-form').addEventListener('submit', e => { e.preventDefault(); submitSend(); });
$('#send-cancel').addEventListener('click', () => sendDialog.close());
sendDialog.addEventListener('close', () => { $('#send-cancel').textContent = 'Ləğv et'; $('#send-go').hidden = false; });

// ---------- Gələnlər ----------
async function loadInbox() {
  const uid = account.user?.id, seq = ++inboxSeq;
  if (!sb || !uid) return false;
  const { data, error } = await sb.from('sends').select('*').order('created_at', { ascending: false }).limit(500);
  if (error) throw error;
  if (seq !== inboxSeq || account.user?.id !== uid) return false;
  // Whatever a friend sent is not trusted: only known fields, of the right type.
  const rows = data.filter(r => SEND_TYPES.includes(r.type)).map(r => ({ ...r, data: sharedRecord(r.data), rawId: r.data?.id }));
  const missing = [...new Set(rows.flatMap(r => [r.sender, r.recipient]))].filter(id => id !== uid && !social.people.has(id));
  if (missing.length) await loadAuthors(missing);
  inbox = { ...inbox, uid, rows, loaded: true };
  setInboxPending(rows.filter(r => r.recipient === uid && r.status === 'pending').length);
  return true;
}

function setInboxPending(n) {
  const was = inboxPending;
  inboxPending = n;
  $('#count-inbox').textContent = n ? `${n > 99 ? '99+' : n} yeni` : '';
  $('#inbox-in-n').textContent = n ? ` (${n})` : '';
  if (!!was !== !!n && typeof render === 'function') render();   // the menu dot
}

// The badge: how many wait for my answer (at most 100 counted).
async function updateInboxBadge() {
  const uid = account.user?.id, seq = ++badgeSeq;
  if (!sb || !uid) { setInboxPending(0); return; }
  try {
    const { data, error } = await sb.from('sends').select('id').eq('recipient', uid).eq('status', 'pending').limit(100);
    if (error) throw error;
    if (seq !== badgeSeq || account.user?.id !== uid) return;
    setInboxPending(data.length);
  } catch { /* offline or 007 not run: no badge */ }
}

const inboxMsg = (text, ok = false) => setMsg($('#inbox-msg'), text, ok);
const person = id => social.people.get(id) || { id, username: '…' };

async function openInbox(tab = 'in') {
  $('#menu-sheet').open && $('#menu-sheet').close();
  if (!account.user) return;
  inbox.tab = tab;
  inboxMsg('Yüklənir…');
  renderInbox();
  inboxDialog.open || inboxDialog.showModal();
  await reloadInbox();
}
async function reloadInbox() {
  try {
    if (await loadInbox() === false) return;
    inboxMsg('');
  } catch (err) { inboxMsg(sendErrorText(err)); }
  renderInbox();
}

function renderInbox() {
  const me = account.user?.id;
  for (const b of document.querySelectorAll('#inbox-dialog [data-itab]')) { const on = b.dataset.itab === inbox.tab; b.classList.toggle('on', on); b.ariaPressed = String(on); }
  const list = $('#inbox-list');
  if (inbox.tab === 'in') {
    const rows = inbox.rows.filter(r => r.recipient === me && r.status === 'pending');
    // Sent together (one batch, or one sender's single records of the same moment): one group.
    const groups = new Map();
    for (const r of rows) {
      const k = r.batch || r.id;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    }
    list.replaceChildren(...[...groups.values()].map(inboxGroup));
    if (inbox.loaded && !rows.length) list.replaceChildren(el('p', { className: 'muted empty-note', textContent: 'Gələn yoxdur. Dostların sənə fakt göndərəndə burada görünəcək.' }));
  } else {
    const rows = inbox.rows.filter(r => r.sender === me);
    const answered = rows.filter(r => r.status !== 'pending');
    list.replaceChildren(
      answered.length ? el('div', { className: 'friend-actions' }, el('button', {
        type: 'button', className: 'small', textContent: `Cavablanmışları təmizlə (${answered.length})`,
        onclick: e => removeSends(answered, e.currentTarget),
      })) : '',
      ...rows.map(sentRow));
    if (inbox.loaded && !rows.length) list.replaceChildren(el('p', { className: 'muted empty-note', textContent: 'Hələ heç nə göndərməmisən. Qeydi aç və "Dosta göndər" seç.' }));
  }
}

function inboxGroup(rows) {
  const r0 = rows[0];
  const box = el('section', { className: 'inbox-group' });
  box.append(el('div', { className: 'feed-author' },
    profileCard(person(r0.sender), { size: 36 }),
    el('div', { className: 'friend-meta' },
      rows.length > 1 ? el('span', { className: 'muted' }, `${rows.length} qeyd`) : null,
      el('span', { className: 'muted' }, feedDate(r0.created_at)))));
  if (r0.message) box.append(el('p', { className: 'send-message' }, r0.message));
  if (rows.length > 1) box.append(el('div', { className: 'friend-actions' },
    el('button', { type: 'button', className: 'small primary', onclick: e => acceptAll(rows, e.currentTarget) }, icon('plus'), ' Hamısını qəbul et')));
  box.append(...rows.map(inboxCard));
  return box;
}

// The answer of a quiz card stays hidden until opened; then "Bilirdim / Bilmədim", then the choice.
function inboxCard(r) {
  const it = r.data;
  const card = el('article', { className: 'friend-card inbox-card' + (r.quiz ? ' quiz' : '') });
  card.dataset.id = r.id;
  const hide = r.quiz && !r.result && !inboxRevealed.has(r.id);
  card.append(el('div', { className: 'friend-meta' },
    el('span', { className: 'muted' }, TYPE_LABEL[r.type] || ''),
    r.quiz ? el('span', { className: 'friend-new' }, 'Sına') : null,
    sameText(r.type, it.text) ? el('span', { className: 'badge-dup', title: 'Qeydlərində eyni mətnli qeyd var' }, 'Səndə artıq var') : null));
  if (r.type === 'question' && it.qtype === 'xemse') {
    card.append(el('h3', { className: 'pick-answer' }, `Xəmsə: ${it.theme || ''}`));
    const rows = (it.rows || []).filter(row => row.q);
    for (const row of rows) card.append(el('p', { className: 'pick-text' }, `${row.p ? row.p + '. ' : ''}${row.q}`));
    if (!hide) for (const row of rows.filter(row => row.a)) card.append(el('p', { className: 'pick-answer-line' }, `${row.p ? row.p + '. ' : ''}${row.a}`));
  } else if (r.type === 'fact') {
    if (it.text) card.append(el('p', { className: 'pick-text' }, it.text));
    if (it.answer && !hide) card.append(el('h3', { className: 'pick-answer' }, it.answer));
  } else {
    if (it.text) card.append(el('p', { className: 'pick-text' }, it.text));
    if (it.answer && !hide) card.append(el('h3', { className: 'pick-answer' }, it.answer));
  }
  if (!hide) {
    if (it.note) card.append(el('p', { className: 'note' }, it.note));
    if (it.images?.length) {
      const pics = el('div', { className: 'pick-pics' });
      for (const p of it.images) {
        const img = el('img', { alt: '', className: 'loading' });
        feedImage(r.sender, p).then(url => { img.src = url; img.classList.remove('loading'); }, () => img.remove());
        img.onclick = () => { $('#lightbox-img').src = img.src; $('#lightbox').showModal(); };
        pics.append(img);
      }
      card.append(pics);
    }
    const meta = [it.source || it.sources, it.author, ...it.tags.map(t => '#' + t)].filter(Boolean).join(' · ');
    if (meta) card.append(el('p', { className: 'meta' }, meta));
  }
  const acts = el('div', { className: 'friend-actions' });
  if (hide) {
    acts.append(el('button', { type: 'button', className: 'primary', onclick: () => { inboxRevealed.add(r.id); card.replaceWith(inboxCard(r)); } }, icon('eye'), ' Cavabı göstər'));
  } else if (r.quiz && !r.result) {
    acts.append(el('span', { className: 'muted', textContent: 'Bilirdin?' }),
      el('button', { type: 'button', textContent: '✓ Bilirdim', onclick: e => answerQuiz(r, 'knew', e.currentTarget) }),
      el('button', { type: 'button', textContent: '✗ Bilmədim', onclick: e => answerQuiz(r, 'missed', e.currentTarget) }));
  } else {
    if (r.result) acts.append(el('span', { className: 'muted', textContent: r.result === 'knew' ? 'Bilirdin ✓' : 'Bilmədin: qəbul etsən, təkrara düşəcək' }));
    acts.append(el('span', { className: 'spacer' }),
      el('button', { type: 'button', textContent: 'Rədd et', onclick: e => answerSend(r, 'declined', e.currentTarget) }),
      el('button', { type: 'button', className: 'primary', onclick: e => answerSend(r, 'accepted', e.currentTarget) }, icon('plus'), ' Qəbul et'));
  }
  card.append(acts);
  return card;
}

async function answerQuiz(r, result, btn) {
  btn.disabled = true;
  try {
    const { error } = await sb.from('sends').update({ result }).eq('id', r.id);
    if (error) throw error;
    r.result = result;
    btn.closest('.inbox-card').replaceWith(inboxCard(r));
  } catch (err) { btn.disabled = false; inboxMsg(sendErrorText(err)); }
}

// Accepting: the copy first (its id comes from the send, so a second try never makes two),
// then the answer. The pictures are readable only while the send is pending.
async function acceptCopy(r) {
  const id = 's-' + r.id;
  if (byId(id)) return;
  await copyShared(r.sender, r.type, r.data, {
    id, learn: r.result === 'missed', copiedFrom: { username: person(r.sender).username, id: r.rawId || '' },
  });
}
async function answerSend(r, status, btn) {
  btn.disabled = true;
  inboxMsg('');
  try {
    if (status === 'accepted') await acceptCopy(r);
    const { error } = await sb.from('sends').update({ status }).eq('id', r.id);
    if (error) throw error;
    r.status = status;
    inboxMsg(status === 'accepted' ? 'Qəbul olundu: qeydlərinə əlavə edildi.' : 'Rədd edildi.', status === 'accepted');
    setInboxPending(inbox.rows.filter(x => x.recipient === account.user?.id && x.status === 'pending').length);
    renderInbox();
  } catch (err) {
    btn.disabled = false;
    inboxMsg((status === 'accepted' ? 'Qəbul olunmadı. ' : '') + sendErrorText(err));
  }
}
async function acceptAll(rows, btn) {
  btn.disabled = true;
  // A fact I already have is left pending (to decline); the rest are accepted.
  const pending = rows.filter(x => x.status === 'pending');
  const dups = pending.filter(x => x.type === 'fact' && sameText('fact', x.data?.text));
  for (const r of pending.filter(x => !dups.includes(x))) {
    const b = document.querySelector(`.inbox-card[data-id="${r.id}"] button.primary`) || btn;
    await answerSend(r, 'accepted', b);
    if (r.status !== 'accepted') { btn.disabled = false; return; }
  }
  if (dups.length) { inboxMsg(`${dups.length} fakt onsuz da siyahında var: qəbul olunmadı.`); btn.disabled = false; }
}

// ---------- Göndərdiklərim ----------
function sentRow(r) {
  const it = r.data;
  const status = r.status === 'pending' ? 'Gözləyir' : r.status === 'accepted' ? 'Qəbul etdi ✓' : 'Rədd etdi';
  const quiz = !r.quiz ? null : r.result === 'knew' ? 'Sına: bildi ✓' : r.result === 'missed' ? 'Sına: bilmədi ✗' : 'Sına: hələ cavab yoxdur';
  return el('article', { className: 'friend-card sent-row ' + r.status },
    el('div', { className: 'feed-author' },
      profileCard(person(r.recipient), { size: 32 }),
      el('div', { className: 'friend-meta' },
        el('span', { className: 'send-status ' + r.status, textContent: status }),
        quiz ? el('span', { className: 'muted', textContent: quiz }) : null,
        el('span', { className: 'muted' }, feedDate(r.created_at)))),
    el('p', { className: 'pick-text' }, `${TYPE_LABEL[r.type] || ''}: ${sendTitle(it)}`),
    el('div', { className: 'friend-actions' }, el('button', {
      type: 'button', className: 'small', textContent: r.status === 'pending' ? 'Geri çək' : 'Siyahıdan sil',
      onclick: e => removeSends([r], e.currentTarget),
    })));
}

async function removeSends(rows, btn) {
  btn.disabled = true;
  try {
    const ids = rows.map(r => r.id);
    for (let i = 0; i < ids.length; i += 100) {
      const { error } = await sb.from('sends').delete().in('id', ids.slice(i, i + 100));
      if (error) throw error;
    }
    const gone = new Set(ids);
    inbox.rows = inbox.rows.filter(r => !gone.has(r.id));
    renderInbox();
  } catch (err) { btn.disabled = false; inboxMsg(sendErrorText(err)); }
}

// ---------- Buttons ----------
$('#btn-inbox').addEventListener('click', () => openInbox());
$('#inbox-close').addEventListener('click', () => inboxDialog.close());
$('#inbox-refresh').addEventListener('click', () => reloadInbox());
for (const b of document.querySelectorAll('#inbox-dialog [data-itab]')) b.addEventListener('click', () => { inbox.tab = b.dataset.itab; inboxMsg(''); renderInbox(); });
$('#view-send').addEventListener('click', () => { const it = byId(viewingId); if (it) openSendDialog([it]); });
$('#btn-q-send').addEventListener('click', () => { const it = byId(qEditingId); if (it) openSendDialog([it]); });
$('#btn-filter-send').addEventListener('click', () => openSendDialog(filtered()));

accountListeners.push(({ user }) => {
  const uid = user?.id || null;
  for (const id of ['#btn-inbox', '#view-send', '#btn-filter-send']) $(id).hidden = !uid;
  if (inbox.uid !== uid) {
    inboxSeq++;
    inbox = { uid, rows: [], tab: 'in', loaded: false };
    inboxRevealed.clear();
    if (inboxDialog.open) inboxDialog.close();
    if (sendDialog.open) sendDialog.close();
  }
  updateInboxBadge();
});
setInterval(() => { if (document.visibilityState === 'visible' && account.user) updateInboxBadge(); }, 5 * 60e3);
