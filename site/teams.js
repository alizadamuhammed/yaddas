'use strict';
// Komandalar (supabase/008_teams.sql). A team is opened on a request that only the site's admin
// approves; the one who asked becomes its captain and invites members by username (they accept
// or decline). Members share facts and questions (apart from their own notes) and mark questions
// "Oynadım"; everyone in the team sees who played what. The server decides every right; the
// buttons here only follow what it allows.

const teamsDialog = $('#teams-dialog');
const teamDialog = $('#team-dialog');
const teamSendDialog = $('#team-send-dialog');
const teamReqDialog = $('#team-req-dialog');
const TEAM_TYPES = ['fact', 'question'];
const TEAM_PAGE = 1000;   // rows per request (the API's own limit)

// list: teams I see (member or invited); members: their member rows the server shows me;
// requests: my own team requests; admin: whether I decide on requests; adminRows: requests waiting
let teams = { uid: null, loaded: false, list: [], members: [], requests: [], admin: false, adminRows: [], newByTeam: new Map() };
// The open team: its records, the marks, the view's filters.
let team = null;
let teamsAttention = 0;   // invitations + new records + requests waiting for the admin: the menu dot (app.js)
let teamsSeq = 0, teamSeq = 0, teamBadgeSeq = 0;

function teamErrorText(err) {
  const msg = String(err?.message || err || '');
  const hint = err?.hint || '';
  if (!navigator.onLine || /failed to fetch|networkerror|load failed/i.test(msg)) return 'İnternet bağlantısı yoxdur.';
  if (['42P01', 'PGRST205', 'PGRST202', '42883'].includes(err?.code)) return 'Bazada komanda hissəsi yoxdur (supabase/008_teams.sql işlədilməyib).';
  if (hint === 'team_request_pending' || /already waiting/.test(msg)) return 'Bir sorğun artıq gözləyir: cavabını gözlə.';
  if (hint === 'team_request_daily' || /team requests today/.test(msg)) return 'Bu gün çox sorğu göndərmisən (gündə 3). Sabah yenidən cəhd et.';
  if (hint === 'team_full' || /team is full/.test(msg)) return 'Komanda doludur (ən çox 30 üzv).';
  if (hint === 'team_invites' || /too many invitations/.test(msg)) return 'Cavab gözləyən dəvət çoxdur (30). Bəzilərini ləğv et.';
  if (hint === 'team_captain_stays' || /captain cannot leave/.test(msg)) return 'Kapitan komandadan çıxa bilməz.';
  if (hint === 'team_items_daily' || /team records today/.test(msg)) return 'Bu gün komandalara çox qeyd yazmısan (gündə 300). Sabah davam et.';
  if (hint === 'team_items_limit' || /too many records/.test(msg)) return 'Komandada qeyd çoxdur (ən çox 5000). Köhnələrdən bəzilərini sil.';
  if (hint === 'team_dup' || /already in the team/.test(msg)) return 'Bu fakt onsuz da komandanızda var.';
  if (hint === 'item_too_large' || /too large|too many images/.test(msg)) return 'Qeyd çox böyükdür (mətn və ya şəkillər).';
  if (/already decided/.test(msg)) return 'Bu sorğuya artıq cavab verilib.';
  if (err?.code === '23505') return 'Bu istifadəçi artıq komandadadır və ya dəvət olunub.';
  if (err?.code === '23503') return 'Bu artıq yoxdur (silinib).';
  if (err?.code === '42501') return 'Buna icazən yoxdur (komandada deyilsən və ya hüququn çatmır).';
  if (err?.status === 401 || /jwt/i.test(msg)) return 'Sessiyanın vaxtı bitib: yenidən daxil ol.';
  return otherErrorText(err);
}
const teamsMsg = (text, ok = false) => setMsg($('#teams-msg'), text, ok);
// #team-msg: loading the team, at the top. What happens to one card goes to a toast (the card may be far down);
// the invitations have their own line in the members' tab.
const teamMsg = (text, ok = false) => setMsg($('#team-msg'), text, ok);
const inviteMsg = (text, ok = false) => setMsg($('#team-invite-msg'), text, ok);
// The editor's title: which team it writes to.
const teamLabel = () => '«' + (teams.list.find(t => t.id === team?.id)?.name || 'Komanda') + '»';
const who = id => social.people.get(id) || { id, username: '…' };
const whoName = id => { const p = who(id); return p.display_name || '@' + p.username; };

// Someone else's record: only known fields, of the right type (like the feed). A question keeps its comment.
function teamRecord(raw, type) {
  const d = sharedRecord(raw);
  delete d.note;
  if (type === 'question' && typeof raw?.comment === 'string' && raw.comment) d.comment = raw.comment.slice(0, 50000);
  return d;
}

// Everything paged: the API gives at most 1000 rows at a time.
async function allRows(query) {
  const out = [];
  for (let from = 0; ; from += TEAM_PAGE) {
    const { data, error } = await query().range(from, from + TEAM_PAGE - 1);
    if (error) throw error;
    out.push(...data);
    if (data.length < TEAM_PAGE) return out;
  }
}

// ---------- Loading ----------
const myRow = teamId => teams.members.find(m => m.team_id === teamId && m.user_id === account.user?.id);
const activeTeams = () => teams.list.filter(t => myRow(t.id)?.status === 'active');
const isTeamMember = teamId => myRow(teamId)?.status === 'active';
const isCaptain = teamId => { const r = myRow(teamId); return r?.status === 'active' && r.role === 'captain'; };

async function loadTeams() {
  const uid = account.user?.id, seq = ++teamsSeq;
  if (!sb || !uid) return false;
  const [m, t, r] = await Promise.all([
    sb.from('team_members').select('team_id, user_id, role, status, invited_by, created_at, joined_at'),
    sb.from('teams').select('id, name, captain, created_at').order('name'),
    sb.from('team_requests').select('*').eq('requester', uid).order('created_at', { ascending: false }).limit(10),
  ]);
  for (const x of [m, t, r]) if (x.error) throw x.error;
  if (seq !== teamsSeq || account.user?.id !== uid) return false;
  await loadAuthors([...m.data.flatMap(x => [x.user_id, x.invited_by]), ...t.data.map(x => x.captain)].filter(Boolean));
  if (seq !== teamsSeq || account.user?.id !== uid) return false;
  teams = { ...teams, uid, loaded: true, members: m.data, list: t.data, requests: r.data };
  viewTeamSync();
  await updateTeamsBadge();
  return true;
}

// ---------- "Yeni": what others added since I last looked at a team ----------
// Kept per team on this device; before the first look, everything older than my joining counts as seen.
const teamSeenKey = (uid, teamId) => scopePrefix(uid) + 'team-seen.' + teamId;
const teamSeen = (uid, teamId) => localStorage.getItem(teamSeenKey(uid, teamId)) || myRow(teamId)?.joined_at || myRow(teamId)?.created_at || '';

async function updateTeamsBadge() {
  const uid = account.user?.id, seq = ++teamBadgeSeq;
  const invites = teams.members.filter(x => x.user_id === uid && x.status === 'invited').length;
  const mine = activeTeams();
  const newBy = new Map();
  if (sb && uid && mine.length) {
    try {
      const since = mine.map(t => teamSeen(uid, t.id)).sort()[0] || '1970-01-01T00:00:00Z';
      const { data, error } = await sb.from('team_items').select('team_id, created_at').neq('author', uid).gt('created_at', since)
        .order('created_at', { ascending: false }).limit(500);
      if (error) throw error;
      if (seq !== teamBadgeSeq || account.user?.id !== uid) return;
      const mineIds = new Set(mine.map(t => t.id));   // 009: the admin reads other teams' records too
      for (const r of data) if (mineIds.has(r.team_id) && r.created_at > teamSeen(uid, r.team_id)) newBy.set(r.team_id, (newBy.get(r.team_id) || 0) + 1);
    } catch { /* offline or 008 not run: no badge */ }
  }
  teams.newByTeam = newBy;
  const n = [...newBy.values()].reduce((a, b) => a + b, 0);
  $('#count-teams').textContent = [invites ? `${invites} dəvət` : '', n ? `${n > 99 ? '99+' : n} yeni` : ''].filter(Boolean).join(' · ');
  setTeamsAttention();
  if (teamsDialog.open) renderTeams();
}
function setTeamsAttention() {
  const uid = account.user?.id;
  const was = teamsAttention;
  teamsAttention = teams.members.filter(x => x.user_id === uid && x.status === 'invited').length
    + [...teams.newByTeam.values()].reduce((a, b) => a + b, 0) + (teams.admin ? teams.adminRows.length : 0);
  if (!!was !== !!teamsAttention && typeof render === 'function') render();   // the menu dot
}

// ---------- The teams window ----------
async function openTeams() {
  $('#menu-sheet').open && $('#menu-sheet').close();
  if (!account.user) return;
  teamsMsg(teams.loaded ? '' : 'Yüklənir…');
  renderTeams();
  teamsDialog.open || teamsDialog.showModal();
  await reloadTeams();
}
async function reloadTeams() {
  try {
    if (await loadTeams() === false) return;
    teamsMsg('');
  } catch (err) { teamsMsg(teamErrorText(err)); }
  renderTeams();
}

// A team's mark in the list: the first letter of its name (the same shield on every row tells nothing).
const teamMono = name => el('span', { className: 'team-badge', ariaHidden: 'true', textContent: ([...(name || '').trim()][0] || '?').toLocaleUpperCase('az') });

function renderTeams() {
  const uid = account.user?.id;
  const invites = teams.members.filter(x => x.user_id === uid && x.status === 'invited');
  $('#teams-inv-box').hidden = !invites.length;
  $('#teams-inv').replaceChildren(...invites.map(inv => {
    const t = teams.list.find(x => x.id === inv.team_id);
    return el('div', { className: 'social-row team-invite' },
      el('div', { className: 'team-invite-text' },
        el('b', { textContent: t?.name || 'Komanda' }),
        el('span', { className: 'muted' }, `${whoName(inv.invited_by || t?.captain)} səni komandaya dəvət edir`)),
      el('div', { className: 'acts' },
        actBtn('Rədd et', b => answerInvite(inv.team_id, false, b)),
        actBtn('Qəbul et', b => answerInvite(inv.team_id, true, b), 'primary')));
  }));
  const mine = activeTeams();
  $('#teams-list').replaceChildren(...mine.map(t => {
    const n = teams.members.filter(x => x.team_id === t.id && x.status === 'active').length;
    const fresh = teams.newByTeam.get(t.id) || 0;
    return el('button', { type: 'button', className: 'team-row', onclick: () => openTeam(t.id) },
      teamMono(t.name),
      el('span', { className: 'team-row-text' },
        el('b', { textContent: t.name }),
        el('span', { className: 'muted' }, [isCaptain(t.id) ? 'Kapitansan' : `Kapitan: ${whoName(t.captain)}`, `${n} üzv`].join(' · '))),
      fresh ? el('span', { className: 'team-tag new' }, `${fresh > 99 ? '99+' : fresh} yeni`) : null,
      icon('chevron-right'));
  }));
  // 009: the admin sees every other team, to look inside (read only).
  const others = teams.admin ? teams.list.filter(t => !mine.includes(t)) : [];
  $('#teams-all-box').hidden = !others.length;
  $('#teams-all').replaceChildren(...others.map(t => el('button', { type: 'button', className: 'team-row', onclick: () => openTeam(t.id) },
    teamMono(t.name),
    el('span', { className: 'team-row-text' },
      el('b', { textContent: t.name }),
      el('span', { className: 'muted' }, `Kapitan: ${whoName(t.captain)} · ${teams.members.filter(x => x.team_id === t.id && x.status === 'active').length} üzv`)),
    icon('chevron-right'))));
  $('#teams-empty').hidden = !teams.loaded || mine.length > 0;
  $('#teams-empty').textContent = invites.length
    ? 'Dəvəti qəbul edəndən sonra komanda burada görünəcək.'
    : 'Hələ heç bir komandada deyilsən. Kapitan səni istifadəçi adınla dəvət edə bilər, ya da aşağıdan öz komandanı aç.';
  // My requests: the one waiting, then the latest answers.
  const pending = teams.requests.find(r => r.status === 'pending');
  $('#team-req-form').hidden = !!pending;
  const shown = teams.requests.slice(0, 3);
  $('#team-req-list').replaceChildren(...shown.map(r => el('p', { className: 'team-req ' + r.status },
    el('b', { textContent: r.name }),
    el('span', { className: 'team-req-status', textContent: r.status === 'pending' ? 'Cavab gözləyir' : r.status === 'approved' ? 'Təsdiqləndi' : 'Rədd edildi' }),
    el('span', { className: 'muted' }, feedDate(r.created_at)))));
}

async function answerInvite(teamId, yes, btn) {
  btn.disabled = true;
  const uid = account.user?.id;
  try {
    const q = sb.from('team_members');
    const { data, error } = yes
      ? await q.update({ status: 'active' }).eq('team_id', teamId).eq('user_id', uid).select('team_id')
      : await q.delete().eq('team_id', teamId).eq('user_id', uid).select('team_id');
    if (error) throw error;
    if (!data?.length) throw new Error('Bu dəvət artıq yoxdur (ləğv edilib).');
  } catch (err) { teamsMsg(teamErrorText(err)); btn.disabled = false; return; }
  const name = teams.list.find(t => t.id === teamId)?.name || '';
  await reloadTeams();
  if (!$('#teams-msg').textContent) teamsMsg(yes ? `«${name}» komandasına qoşuldun.` : 'Dəvət rədd edildi.', true);
}

$('#team-req-form').addEventListener('submit', async e => {
  e.preventDefault();
  const name = $('#team-req-name').value.replace(/\s+/g, ' ').trim();
  if (name.length < 2) { teamsMsg('Komandanın adını yaz (ən azı 2 hərf).'); $('#team-req-name').focus(); return; }
  const btn = $('#team-req-go');
  btn.disabled = true;
  try {
    const { error } = await sb.from('team_requests').insert({ id: crypto.randomUUID(), name });
    if (error) throw error;
    $('#team-req-name').value = '';
    await loadTeams().catch(() => {});
    renderTeams();
    teamsMsg('Sorğu göndərildi. Sayt sahibi təsdiq edəndə komanda burada görünəcək.', true);
  } catch (err) { teamsMsg(teamErrorText(err)); }
  btn.disabled = false;
});

// ---------- One team ----------
function newTeamView(id) {
  return { id, tab: 'fact', rows: [], plays: [], loaded: false, q: '', author: 'all', sort: 'new', showAnswers: false,
    unplayed: false, revealed: new Set(), rank: new Map(), newSince: '' };
}

async function openTeam(id, tab = 'fact') {
  const uid = account.user?.id;
  if (!uid) return;
  if (team?.id !== id) team = newTeamView(id);
  team.tab = tab;
  team.newSince = teamSeen(uid, id);
  $('#team-q').value = team.q;
  inviteMsg('');
  teamsDialog.open && teamsDialog.close();
  teamMsg('Yüklənir…');
  renderTeam();
  teamDialog.open || teamDialog.showModal();
  await reloadTeam();
}

async function loadTeam() {
  const uid = account.user?.id, id = team?.id, seq = ++teamSeq;
  if (!sb || !uid || !id) return false;
  const [rows, plays] = await Promise.all([
    allRows(() => sb.from('team_items').select('id, team_id, author, type, data, created_at, updated_at').eq('team_id', id).order('created_at', { ascending: false })),
    allRows(() => sb.from('team_plays').select('item_id, user_id, at').eq('team_id', id).order('at')),
  ]);
  if (seq !== teamSeq || team?.id !== id || account.user?.id !== uid) return false;
  const good = rows.filter(r => TEAM_TYPES.includes(r.type) && typeof r.id === 'string').map(r => ({ ...r, data: teamRecord(r.data, r.type) }));
  await loadAuthors([...good.map(r => r.author), ...plays.map(p => p.user_id)]);
  if (seq !== teamSeq || team?.id !== id) return false;
  team.rows = good;
  team.plays = plays;
  team.loaded = true;
  return true;
}
async function reloadTeam() {
  try {
    // The members too: someone may have joined or left.
    await loadTeams();
    if (!activeTeams().some(t => t.id === team?.id) && !(teams.admin && teams.list.some(t => t.id === team?.id))) {
      teamDialog.close();
      teamsMsg('Artıq bu komandada deyilsən.');
      openTeams();
      return;
    }
    if (await loadTeam() === false) return;
    teamMsg('');
  } catch (err) { teamMsg(teamErrorText(err)); }
  renderTeam();
  markTeamSeen();
}
// Everything loaded counts as seen from now on (the "Yeni" marks stay until the team is opened again).
function markTeamSeen() {
  const uid = account.user?.id;
  if (!uid || !team) return;
  const newest = team.rows.filter(r => r.author !== uid).reduce((m, r) => (r.created_at > m ? r.created_at : m), '');
  if (newest && newest > teamSeen(uid, team.id)) {
    lsSet(teamSeenKey(uid, team.id), newest);
    updateTeamsBadge();
  }
}

const playsOf = id => team.plays.filter(p => p.item_id === id);
const playedByMe = id => team.plays.some(p => p.item_id === id && p.user_id === account.user?.id);
const teamHay = r => {
  const it = r.data, p = who(r.author);
  return fold([it.text, it.answer, it.theme, it.source, it.sources, it.comment, it.accept, it.reject, ...(it.tags || []),
    ...(it.rows || []).flatMap(x => [x.q, x.a]), p.username, p.display_name].join(' '));
};
const teamTitle = r => r.data.answer || r.data.theme || r.data.text || '';

function teamFiltered() {
  const words = fold(team.q).split(/\s+/).filter(Boolean);
  let rows = team.rows.filter(r => r.type === team.tab)
    .filter(r => team.author === 'all' || r.author === team.author)
    .filter(r => team.tab !== 'question' || !team.unplayed || !playedByMe(r.id))
    .filter(r => !words.length || words.every(w => teamHay(r).includes(w)));
  const sort = team.tab === 'question' && team.sort === 'shuffle' ? 'new' : team.sort;
  if (sort === 'old') rows.sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  else if (sort === 'az') rows.sort((a, b) => teamTitle(a).localeCompare(teamTitle(b), 'az', { sensitivity: 'base' }));
  else if (sort === 'shuffle') {
    const rank = r => team.rank.get(r.id) ?? (team.rank.set(r.id, Math.random()), team.rank.get(r.id));
    rows.sort((a, b) => rank(a) - rank(b));
  } else rows.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  return { rows, words };
}

function renderTeam() {
  if (!team) return;
  const uid = account.user?.id;
  const t = teams.list.find(x => x.id === team.id);
  const members = teams.members.filter(x => x.team_id === team.id);
  const active = members.filter(x => x.status === 'active');
  $('#team-name').textContent = t?.name || 'Komanda';
  const viewer = !isTeamMember(team.id);   // the admin looking at a team he is not in (009): read only
  $('#team-sub').textContent = (viewer ? 'Yalnız baxış · ' : '') + (isCaptain(team.id) ? `Kapitansan · ${active.length} üzv` : `Kapitan: ${whoName(t?.captain)} · ${active.length} üzv`);
  $('#team-add').hidden = viewer;
  for (const b of document.querySelectorAll('#team-dialog [data-ttab]')) { const on = b.dataset.ttab === team.tab; b.classList.toggle('on', on); b.ariaPressed = String(on); }
  const n = type => team.rows.filter(r => r.type === type).length;
  $('#team-n-fact').textContent = team.loaded ? ` ${n('fact')}` : '';
  $('#team-n-question').textContent = team.loaded ? ` ${n('question')}` : '';
  $('#team-n-members').textContent = ` ${active.length}`;
  const isMembers = team.tab === 'members', isQ = team.tab === 'question';
  $('#team-tools').hidden = isMembers;
  $('#team-list').hidden = isMembers;
  $('#team-members').hidden = !isMembers;
  if (isMembers) { renderTeamMembers(members); return; }

  // Tools: the author filter lists who wrote something in this section.
  const authors = [...new Set(team.rows.filter(r => r.type === team.tab).map(r => r.author))]
    .sort((a, b) => whoName(a).localeCompare(whoName(b), 'az'));
  if (team.author !== 'all' && !authors.includes(team.author)) team.author = 'all';
  $('#team-author').replaceChildren(el('option', { value: 'all', textContent: 'Bütün müəlliflər' }),
    ...authors.map(a => el('option', { value: a, textContent: a === uid ? 'Mənimkilər' : '@' + who(a).username })));
  $('#team-author').value = team.author;
  $('#team-author').hidden = authors.length < 2 && team.author === 'all';
  $('#team-sort').value = team.sort === 'shuffle' ? 'new' : team.sort;
  // Nothing in this section yet: no filters and no counter, only the way to write the first one.
  const total = n(team.tab);
  $('#team-bar').hidden = $('#team-info-row').hidden = team.loaded && !total;
  $('#team-shuffle').hidden = $('#team-answers').hidden = isQ || (team.loaded && !total);   // questions: no shuffle; their answers open one by one
  $('#team-shuffle').classList.toggle('on', !isQ && team.sort === 'shuffle');
  $('#team-answers').replaceChildren(icon(team.showAnswers ? 'eye-off' : 'eye'));
  $('#team-answers').title = $('#team-answers').ariaLabel = team.showAnswers ? 'Cavabları gizlət' : 'Cavabları göstər';
  $('#team-answers').classList.toggle('on', team.showAnswers);
  $('#team-unplayed').hidden = !isQ;
  $('#team-unplayed').classList.toggle('on', team.unplayed);
  $('#team-unplayed').ariaPressed = String(team.unplayed);
  $('#team-add').querySelector('span').textContent = isQ ? 'Sual' : 'Fakt';
  $('#team-add').ariaLabel = isQ ? 'Yeni sual' : 'Yeni fakt';

  const { rows, words } = teamFiltered();
  // One bad record must not empty the whole list.
  $('#team-list').replaceChildren(...rows.flatMap(r => { try { return [isQ ? teamQuestionCard(r, words) : teamFactCard(r, words)]; } catch { return []; } }));
  const filtering = words.length || team.author !== 'all' || (isQ && team.unplayed);
  $('#team-info').textContent = !team.loaded || !total ? '' : filtering ? `${rows.length} nəticə · cəmi ${total}` : `${total} ${isQ ? 'sual' : 'fakt'}`;
  if (team.loaded && !rows.length && !$('#team-msg').textContent) {
    $('#team-list').replaceChildren(el('li', { className: 'muted empty-note' },
      total ? (isQ && team.unplayed ? 'Hamısını oynamısan.' : 'Heç nə tapılmadı.')
        : isQ ? 'Hələ sual yoxdur. «Sual» düyməsi ilə NHN sualı və ya Xəmsə mövzusu yaz.'
          : 'Hələ fakt yoxdur. «Fakt» düyməsi ilə ilkini yaz və ya öz faktını aç, «Komandaya göndər» seç.'));
  }
}

const isTeamNew = r => !!team.newSince && r.created_at > team.newSince && r.author !== account.user?.id;

// Author, date, "Yeni"; then what I may do with it: copy it, and (mine / captain) edit or delete.
// Two blocks, so the buttons stay together on the right when a narrow card wraps the line.
function teamFoot(r) {
  const uid = account.user?.id, mine = r.author === uid;
  const acts = el('div', { className: 'team-foot-acts' });
  // My own record has nothing to copy; one I already copied says so (text, not a dead button).
  if (!mine) {
    if (items.some(m => !m.deleted && m.copiedFrom?.id === 'team:' + r.id)) acts.append(el('span', { className: 'team-have' }, '✓ Məndə var'));
    else {
      const add = el('button', { type: 'button', className: 'small', title: 'Öz qeydlərimə köçür' }, icon('plus'), ' Mənə əlavə et');
      add.onclick = e => { e.stopPropagation(); copyTeamItem(r, add); };
      acts.append(add);
    }
  }
  if (mine) acts.append(el('button', { type: 'button', className: 'icon-btn', title: 'Redaktə et', ariaLabel: 'Redaktə et',
    onclick: e => { e.stopPropagation(); editTeamItem(r); } }, icon('pencil')));
  if (mine || isCaptain(team.id)) acts.append(el('button', { type: 'button', className: 'icon-btn danger-ic', title: 'Komandadan sil', ariaLabel: 'Komandadan sil',
    onclick: e => { e.stopPropagation(); deleteTeamItem(r, e.currentTarget); } }, icon('trash')));
  return el('div', { className: 'team-foot' },
    el('div', { className: 'team-foot-meta' },
      el('span', { className: 'team-author', title: who(r.author).display_name || '' }, '@' + who(r.author).username),
      el('span', { className: 'muted' }, feedDate(r.created_at)),
      isTeamNew(r) ? el('span', { className: 'team-tag new' }, 'Yeni') : null),
    acts.childNodes.length ? acts : null);
}

// After a card is drawn again, the keyboard stays where it was (not thrown back to the top of the page).
function teamRefocus(id, sel) {
  const li = [...$('#team-list').children].find(x => x.dataset.id === id);
  (li && (sel ? li.querySelector(sel) : li))?.focus();
}

function teamPics(r) {
  const box = el('div', { className: 'pick-pics' });
  for (const p of r.data.images || []) {
    const img = el('img', { alt: '', className: 'loading' });
    feedImage(r.author, p).then(url => { img.src = url; img.classList.remove('loading'); }, () => img.remove());
    img.onclick = e => { e.stopPropagation(); $('#lightbox-img').src = img.src; $('#lightbox').showModal(); };
    box.append(img);
  }
  return box;
}
function teamMeta(it, words) {
  const meta = el('div', { className: 'meta' });
  const src = (it.source || it.sources || '').split('\n')[0].slice(0, 120);
  if (src) meta.append(highlighted(src, words));
  const link = linkEl(it.link);
  if (link) meta.append(meta.childNodes.length ? ' · ' : '', link);
  if (it.tags?.length) meta.append(meta.childNodes.length ? ' · ' : '', highlighted(it.tags.map(t => '#' + t).join(' '), words));
  return meta.childNodes.length ? meta : null;
}

// Like a card in my facts list: the answer is the title, hidden until tapped (or "Cavabları göstər").
function teamFactCard(r, words) {
  const it = r.data;
  const li = el('li', { className: 'item fact team-item' + (isTeamNew(r) ? ' new' : ''), tabIndex: -1 });
  li.dataset.id = r.id;
  if (it.tags?.length) { li.classList.add('tinted'); li.style = tagStyle(it.tags[0]); }
  const hidden = it.answer && !(team.showAnswers || team.revealed.has(r.id) || words.length);
  if (it.answer) {
    li.classList.add('has-title');
    // Hidden: a real button (the dots are only a picture of it for the eye).
    li.append(hidden
      ? el('button', { type: 'button', className: 'title hidden-answer', ariaLabel: 'Cavabı göstər', title: 'Cavabı görmək üçün toxun' },
        el('span', { ariaHidden: 'true', textContent: '• • •' }))
      : el('p', { className: 'title' }, highlighted(it.answer, words)));
  }
  if (it.text) li.append(el('p', { className: 'text' }, highlighted(it.text, words)));
  const meta = teamMeta(it, words);
  if (meta) li.append(meta);
  if (it.images?.length) li.append(teamPics(r));
  li.append(teamFoot(r));
  const reveal = () => {
    if (!hidden) return;
    team.revealed.add(r.id);
    const next = teamFactCard(r, words);
    li.replaceWith(next);
    next.focus({ preventScroll: true });
  };
  li.addEventListener('click', reveal);   // the button, or anywhere on the card
  return li;
}

function teamQuestionCard(r, words) {
  const it = r.data, uid = account.user?.id;
  const li = el('li', { className: 'item question team-item' + (isTeamNew(r) ? ' new' : ''), tabIndex: -1 });
  li.dataset.id = r.id;
  if (it.tags?.length) { li.classList.add('tinted'); li.style = tagStyle(it.tags[0]); }
  const open = team.revealed.has(r.id) || words.length > 0;
  li.append(el('div', { className: 'q-head' },
    el('span', { className: 'q-kind ' + (it.qtype || 'nhn'), textContent: it.qtype === 'xemse' ? 'Xəmsə' : 'NHN' })));
  const spoiler = (label, show) => {
    if (open) return show();
    const b = el('button', { type: 'button', className: 'hidden-answer feed-spoiler', title: 'Cavabı görmək üçün toxun' }, label);
    b.style.letterSpacing = 'normal';
    b.onclick = () => {
      team.revealed.add(r.id);
      const next = teamQuestionCard(r, words);
      li.replaceWith(next);
      next.focus({ preventScroll: true });
    };
    return b;
  };
  if (it.qtype === 'xemse') {
    li.append(el('p', { className: 'q-theme' }, highlighted(it.theme || '', words)));
    const rows = (it.rows || []).filter(x => x.q || x.a);
    li.append(el('ol', { className: 'xemse-rows' }, ...rows.map(x => el('li', {},
      el('b', { textContent: (x.p || '') + ' ' }), highlighted(x.q, words),
      open && x.a ? el('span', { className: 'muted' }, ' → ', highlighted(x.a, words)) : null))));
    if (!open && rows.some(x => x.a)) li.append(spoiler('Cavablar · toxun', () => null));
  } else {
    li.append(el('p', { className: 'text' }, highlighted(it.text || '', words)));
    const answer = () => [
      it.answer ? el('p', { className: 'answer' }, el('span', { className: 'muted', textContent: 'Cavab: ' }), highlighted(it.answer, words)) : null,
      it.accept ? el('p', { className: 'meta' }, 'Qəbul olunur: ', highlighted(it.accept, words)) : null,
      it.reject ? el('p', { className: 'meta' }, 'Qəbul olunmur: ', highlighted(it.reject, words)) : null,
    ].filter(Boolean);
    if (it.answer || it.accept || it.reject) li.append(...[].concat(open ? answer() : spoiler('Cavab · toxun', answer)));
  }
  if (it.comment && open) li.append(el('p', { className: 'note' }, highlighted(it.comment, words)));
  const meta = teamMeta(it, words);
  if (meta) li.append(meta);
  if (it.images?.length) li.append(teamPics(r));
  // "Oynadım": my mark; under it, who has played it.
  const plays = playsOf(r.id);
  const mineOn = plays.some(p => p.user_id === uid);
  const others = plays.map(p => p.user_id === uid ? 'sən' : whoName(p.user_id));
  li.append(el('div', { className: 'team-play' },
    !isTeamMember(team.id) ? null : el('button', { type: 'button', className: 'chip play-btn' + (mineOn ? ' on' : ''), ariaPressed: String(mineOn),
      title: mineOn ? 'İşarəni götür' : 'Bu sualı oynamışam', onclick: e => togglePlay(r, e.currentTarget) },
    icon('check-circle'), ' Oynadım'),
    el('span', { className: 'muted team-played' }, others.length ? 'Oynayıb: ' + others.join(', ') : 'Hələ heç kim oynamayıb')));
  li.append(teamFoot(r));
  return li;
}

async function togglePlay(r, btn) {
  const uid = account.user?.id;
  btn.disabled = true;
  try {
    if (playedByMe(r.id)) {
      const { error } = await sb.from('team_plays').delete().eq('item_id', r.id).eq('user_id', uid);
      if (error) throw error;
      team.plays = team.plays.filter(p => !(p.item_id === r.id && p.user_id === uid));
    } else {
      const { error } = await sb.from('team_plays').insert({ team_id: team.id, item_id: r.id });
      if (error && error.code !== '23505') throw error;   // already marked (another device): fine
      team.plays.push({ item_id: r.id, user_id: uid, at: new Date().toISOString() });
    }
  } catch (err) { toast(teamErrorText(err), [], 6000); }
  renderTeam();
  teamRefocus(r.id, '.play-btn');
}

// ---------- Members ----------
function renderTeamMembers(members) {
  const uid = account.user?.id, cap = isCaptain(team.id);
  const order = m => (m.role === 'captain' ? 0 : m.status === 'active' ? 1 : 2);
  const list = [...members].sort((a, b) => order(a) - order(b) || who(a.user_id).username.localeCompare(who(b.user_id).username));
  $('#team-member-list').replaceChildren(...list.map(m => {
    const tag = m.role === 'captain' ? el('span', { className: 'team-tag' }, 'Kapitan')
      : m.status === 'invited' ? el('span', { className: 'team-tag soft' }, 'Dəvət olunub') : null;
    const act = cap && m.user_id !== uid
      ? actBtn(m.status === 'invited' ? 'Dəvəti ləğv et' : 'Çıxar', b => removeMember(m, b), m.status === 'invited' ? '' : 'danger')
      : null;
    return socialRow(who(m.user_id), tag, act);
  }));
  $('#team-invite-box').hidden = !cap;
  $('#team-leave').hidden = cap || !isTeamMember(team.id);
  renderInviteHits();
}

let inviteHits = [], inviteTimer = 0, inviteSeq = 0;
function renderInviteHits() {
  const here = new Map(teams.members.filter(x => x.team_id === team?.id).map(x => [x.user_id, x]));
  $('#team-invite-results').replaceChildren(...inviteHits.map(p => {
    const m = here.get(p.id);
    return socialRow(p, m ? el('span', { className: 'team-tag' + (m.status === 'active' ? '' : ' soft'), textContent: m.status === 'active' ? 'Komandadadır' : 'Dəvət olunub' })
      : actBtn('Dəvət et', b => inviteMember(p, b), 'primary'));
  }));
}
async function runInviteSearch() {
  const q = $('#team-invite-q').value.trim().replace(/^@/, '').toLowerCase();
  const seq = ++inviteSeq;
  if (q.length < 2 || !/^[a-z0-9_]+$/.test(q)) {
    inviteHits = [];
    renderInviteHits();
    inviteMsg(q && !/^[a-z0-9_]+$/.test(q) ? 'İstifadəçi adında yalnız kiçik latın hərfləri, rəqəm və _ olur.' : '');
    return;
  }
  try {
    const { data, error } = await sb.from('profiles').select('id, ' + PROFILE_COLS)
      .ilike('username', likeEscape(q) + '%').neq('id', account.user.id).order('username').limit(SOCIAL_LIMIT);
    if (error) throw error;
    if (seq !== inviteSeq) return;
    inviteHits = data.filter(p => p.username.startsWith(q));
    for (const p of inviteHits) social.people.set(p.id, p);
    inviteMsg(inviteHits.length ? '' : 'Belə istifadəçi tapılmadı.');
    renderInviteHits();
  } catch (err) { if (seq === inviteSeq) inviteMsg(teamErrorText(err)); }
}
$('#team-invite-q').addEventListener('input', () => { clearTimeout(inviteTimer); inviteTimer = setTimeout(runInviteSearch, 300); });

async function inviteMember(p, btn) {
  btn.disabled = true;
  try {
    const { error } = await sb.from('team_members').insert({ team_id: team.id, user_id: p.id });
    if (error) throw error;
    await loadTeams();
    inviteMsg(`@${p.username} dəvət olundu. Qəbul edəndən sonra komandada görünəcək.`, true);
  } catch (err) { inviteMsg(teamErrorText(err)); btn.disabled = false; }
  renderTeam();
  $('#team-invite-q').focus();
}
async function removeMember(m, btn) {
  const name = '@' + who(m.user_id).username;
  if (m.status === 'active' && !confirm(`${name} komandadan çıxarılsın? Yazdığı faktlar və suallar komandada qalacaq.`)) return;
  btn.disabled = true;
  try {
    const { data, error } = await sb.from('team_members').delete().eq('team_id', m.team_id).eq('user_id', m.user_id).select('user_id');
    if (error) throw error;
    if (!data?.length) throw Object.assign(new Error('denied'), { code: '42501' });
    await loadTeams();
    toast(m.status === 'active' ? `${name} komandadan çıxarıldı.` : 'Dəvət ləğv edildi.');
  } catch (err) { toast(teamErrorText(err), [], 6000); btn.disabled = false; }
  renderTeam();
}
$('#team-leave').addEventListener('click', async e => {
  const name = teams.list.find(t => t.id === team?.id)?.name || '';
  if (!confirm(`«${name}» komandasından çıxırsan? Yazdığın faktlar və suallar komandada qalacaq, "Oynadım" işarələrin silinəcək.`)) return;
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    const { error } = await sb.from('team_members').delete().eq('team_id', team.id).eq('user_id', account.user.id);
    if (error) throw error;
    team = null;
    teamDialog.close();
    await openTeams();
    teamsMsg(`«${name}» komandasından çıxdın.`, true);
  } catch (err) { toast(teamErrorText(err), [], 6000); }
  btn.disabled = false;
});

// ---------- Adding and editing: the usual editors, in team mode ----------
// The pictures must be in the author's Storage before the team can read them.
async function uploadTeamPics(paths) {
  const uid = account.user?.id;
  if (paths.length) await cloudUploadFiles(() => true, () => account.user?.id !== uid, uid, paths);
}
// What a team record keeps (the server cleans it again).
function teamData(data, type) {
  const d = { ...sharedRecord(data), type };
  delete d.note;
  if (type === 'question' && data.comment) d.comment = data.comment;
  return d;
}

function teamSaver(type, row, done) {
  const msgEl = type === 'fact' ? $('#form-team-msg') : $('#q-team-msg');
  const dlg = type === 'fact' ? dialog : qDialog;
  const submit = dlg.querySelector('button[type=submit]');
  return async data => {
    const teamId = team?.id, uid = account.user?.id;
    if (!teamId || !uid) return;
    submit.disabled = true;
    setMsg(msgEl, 'Yazılır…');
    try {
      const d = teamData(data, type);
      await uploadTeamPics(d.images);
      const res = row
        ? await sb.from('team_items').update({ data: d }).eq('id', row.id).select('id')
        : await sb.from('team_items').insert({ id: crypto.randomUUID(), team_id: teamId, type, data: d });
      if (res.error) throw res.error;
      if (row && !res.data?.length) throw Object.assign(new Error('denied'), { code: '42501' });
      // "Öz faktlarıma da yaz": the same fact, private, in my notes too.
      if (!row && type === 'fact' && $('#f-team-mine').checked && !sameText('fact', data.text)) {
        const now = Date.now();
        items.push({ ...data, id: newId(), type: 'fact', created: now, updated: now, visibility: 'private' });
        changed();
      }
      setMsg(msgEl, '');
      dlg.close();
      done?.();
      toast(row ? 'Dəyişiklik yazıldı.' : (type === 'fact' ? 'Fakt' : 'Sual') + ' komandaya əlavə olundu.');
      if (team?.id === teamId) {
        if (await loadTeam().catch(err => { teamMsg(teamErrorText(err)); return false; }) !== false) renderTeam();
        if (row) teamRefocus(row.id);
      }
    } catch (err) {
      setMsg(msgEl, teamErrorText(err));
    }
    submit.disabled = false;
  };
}

function addTeamItem() {
  if (!team) return;
  const type = team.tab === 'question' ? 'question' : 'fact';
  if (type === 'fact') {
    teamEditor = { title: `${teamLabel()}: yeni fakt`, mine: true, save: teamSaver('fact', null) };
    openEditor(null, { type: 'fact', text: '' });
  } else {
    teamEditor = { title: `${teamLabel()}: yeni sual`, save: teamSaver('question', null) };
    openQEditor(null, { qtype: 'nhn' });
  }
}
function editTeamItem(r) {
  const rec = { ...r.data, id: 'team:' + r.id, type: r.type, tags: r.data.tags || [], images: r.data.images || [] };
  if (r.type === 'fact') {
    teamEditor = { title: `${teamLabel()}: fakt`, save: teamSaver('fact', r) };
    openEditor(rec);
  } else {
    teamEditor = { title: `${teamLabel()}: sual`, save: teamSaver('question', r) };
    openQEditor(rec);
  }
}
async function deleteTeamItem(r, btn) {
  const mine = r.author === account.user?.id;
  if (!confirm(mine ? 'Bu qeyd komandadan silinsin?' : `@${who(r.author).username} istifadəçisinin qeydi komandadan silinsin?`)) return;
  btn.disabled = true;
  try {
    const { data, error } = await sb.from('team_items').delete().eq('id', r.id).select('id');
    if (error) throw error;
    if (!data?.length) throw Object.assign(new Error('denied'), { code: '42501' });
    // The keyboard goes on to the next card (or back to the search when none is left).
    const list = [...$('#team-list').children], at = list.findIndex(x => x.dataset.id === r.id);
    const nextId = (list[at + 1] || list[at - 1])?.dataset.id;
    team.rows = team.rows.filter(x => x.id !== r.id);
    toast('Komandadan silindi.');
    renderTeam();
    if (nextId) teamRefocus(nextId); else $('#team-q').focus();
  } catch (err) { toast(teamErrorText(err), [], 6000); btn.disabled = false; }
}

// "Mənə əlavə et": a private copy with its pictures (copyShared, feed.js).
async function copyTeamItem(r, btn) {
  btn.disabled = true;
  btn.textContent = 'Əlavə olunur…';
  try {
    const extra = { copiedFrom: { username: who(r.author).username, id: 'team:' + r.id } };
    if (r.type === 'question') Object.assign(extra, { status: 'idea', ...(r.data.comment ? { comment: r.data.comment } : {}) });
    await copyShared(r.author, r.type, r.data, extra);
    btn.textContent = '✓ Əlavə olundu';
  } catch (err) {
    btn.disabled = false;
    btn.replaceChildren(icon('plus'), ' Mənə əlavə et');
    toast('Əlavə olunmadı: ' + teamErrorText(err), [], 6000);
  }
}

// ---------- "Komandaya göndər": my facts, from a fact's view or from "Seç" ----------
let teamSendItems = [];
async function openTeamSend(list) {
  const all = [].concat(list).filter(it => it && !it.deleted && it.type === 'fact');
  if (!account.user || !all.length) return;
  const its = all.slice(0, SEND_MAX);
  teamSendItems = its;
  const it = its.length === 1 ? its[0] : null;
  const m = $('#team-send-msg');
  m.textContent = ''; m.classList.remove('ok');
  $('#team-send-what').textContent = it ? 'Fakt: ' + (it.text || it.answer || '').slice(0, 90)
    : `${its.length} fakt` + (all.length > SEND_MAX ? ` (seçilən ${all.length} faktdan ilk ${SEND_MAX}-i)` : '');
  $('#team-send-go').hidden = false;
  $('#team-send-go').disabled = false;
  $('#team-send-cancel').textContent = 'Ləğv et';
  $('#team-send-teams').replaceChildren(el('p', { className: 'muted', textContent: 'Komandalar yüklənir…' }));
  teamSendDialog.open || teamSendDialog.showModal();
  try { await loadTeams(); } catch (err) { m.textContent = teamErrorText(err); }
  const mine = activeTeams();
  // Which of these facts each team already has (by the text, whoever wrote it).
  const dups = mine.length ? await teamDups(mine.map(t => t.id), its) : new Map();
  if (teamSendItems !== its || !teamSendDialog.open) return;
  $('#team-send-go').hidden = !mine.length;
  $('#team-send-teams').replaceChildren(...(mine.length ? mine.map(t => {
    const n = dups.get(t.id)?.size || 0;
    const all = n === its.length;
    return el('label', { className: 'send-friend' },
      el('input', { type: 'checkbox', value: t.id, checked: mine.length === 1 && !all, disabled: all }),
      el('span', { className: 'team-row-text' }, el('b', { textContent: t.name }),
        n ? el('span', { className: 'badge-dup', textContent: it ? 'Bu fakt artıq orada var' : `${n} fakt artıq orada var` }) : null));
  }) : [el('p', { className: 'muted', textContent: 'Hələ heç bir komandada deyilsən.' })]));
}
// team id -> indexes (in `its`) of the facts it already has. Not knowing (an older database) finds none:
// the server refuses a duplicate anyway.
async function teamDups(teamIds, its) {
  const out = new Map();
  try {
    const { data, error } = await sb.rpc('team_fact_dups', { p_teams: teamIds, p_texts: its.map(it => it.text || '') });
    if (error) throw error;
    for (const r of data || []) (out.get(r.team_id) || out.set(r.team_id, new Set()).get(r.team_id)).add(r.i - 1);
  } catch { /* none known */ }
  return out;
}
$('#team-send-form').addEventListener('submit', async e => {
  e.preventDefault();
  const to = [...document.querySelectorAll('#team-send-teams input:checked')].map(i => i.value);
  const m = $('#team-send-msg');
  if (!to.length) { m.textContent = 'Hansı komandaya? Ən azı birini seç.'; return; }
  const its = teamSendItems;
  const btn = $('#team-send-go');
  btn.disabled = true;
  m.classList.remove('ok');
  m.textContent = 'Göndərilir…';
  try {
    // A fact the team already has is left out; the same text twice among these goes once.
    const dups = await teamDups(to, its);
    const rows = [];
    let skipped = 0;
    for (const team_id of to) {
      const seen = new Set();
      its.forEach((it, i) => {
        const k = textKey(it.text);
        if (dups.get(team_id)?.has(i) || seen.has(k)) { skipped++; return; }
        seen.add(k);
        rows.push({ id: crypto.randomUUID(), team_id, type: 'fact', it });
      });
    }
    if (!rows.length) throw new Error(its.length === 1 ? 'Bu fakt onsuz da komandanızda var.' : 'Seçilən faktların hamısı onsuz da komandanızda var.');
    const sent = new Set(rows.map(r => r.it));
    const data = new Map();
    for (const it of sent) {
      const d = teamData(it, 'fact');
      await uploadTeamPics(d.images);
      data.set(it, d);
    }
    const { error } = await sb.from('team_items').insert(rows.map(({ it, ...r }) => ({ ...r, data: data.get(it) })));
    if (error) throw error;
    const names = [...new Set(rows.map(r => r.team_id))].map(id => '«' + (teams.list.find(t => t.id === id)?.name || '') + '»').join(', ');
    m.textContent = (its.length > 1 ? `${sent.size} fakt göndərildi: ` : 'Göndərildi: ') + `${names}.`
      + (skipped ? ` ${skipped} fakt onsuz da komandada var idi, göndərilmədi.` : '');
    m.classList.add('ok');
    btn.hidden = true;
    $('#team-send-cancel').textContent = 'Bağla';
    if (team && to.includes(team.id)) team.loaded = false;
  } catch (err) {
    m.textContent = teamErrorText(err);
    btn.disabled = false;
  }
});
$('#team-send-cancel').addEventListener('click', () => teamSendDialog.close());

// ---------- Admin: team requests ----------
async function checkAdmin() {
  const uid = account.user?.id;
  let admin = false;
  if (sb && uid) {
    try {
      const { data, error } = await sb.rpc('is_admin');
      if (error) throw error;
      admin = data === true;
    } catch { /* 008 not run: nobody is admin */ }
  }
  if (account.user?.id !== uid) return;
  teams.admin = admin;
  $('#btn-team-requests').hidden = !admin;
  $('#btn-admin-profiles').hidden = !admin;
  if (teamsDialog.open) renderTeams();
  if (admin) await loadAdminRows().catch(() => {});
  else { teams.adminRows = []; setTeamsAttention(); }
}
async function loadAdminRows() {
  const uid = account.user?.id;
  const { data, error } = await sb.from('team_requests').select('*').eq('status', 'pending').order('created_at').limit(200);
  if (error) throw error;
  if (account.user?.id !== uid) return;
  await loadAuthors(data.map(r => r.requester));
  teams.adminRows = data;
  $('#count-team-requests').textContent = data.length ? `${data.length} gözləyir` : '';
  setTeamsAttention();
}
const reqMsg = (text, ok = false) => setMsg($('#team-req-msg'), text, ok);
async function openTeamRequests() {
  $('#menu-sheet').open && $('#menu-sheet').close();
  reqMsg('Yüklənir…');
  renderTeamRequests();
  teamReqDialog.open || teamReqDialog.showModal();
  try { await loadAdminRows(); reqMsg(''); } catch (err) { reqMsg(teamErrorText(err)); }
  renderTeamRequests();
}
function renderTeamRequests() {
  $('#team-req-admin').replaceChildren(...teams.adminRows.map(r => el('article', { className: 'friend-card team-req-card' },
    el('div', { className: 'feed-author' }, profileCard(who(r.requester), { size: 36 }),
      el('div', { className: 'friend-meta' }, el('span', { className: 'muted' }, feedDate(r.created_at)))),
    el('p', { className: 'pick-answer' }, r.name),
    el('div', { className: 'friend-actions' },
      actBtn('Rədd et', b => decideRequest(r, 'declined', b)),
      actBtn('Təsdiq et', b => decideRequest(r, 'approved', b), 'primary')))));
  if (!teams.adminRows.length && !$('#team-req-msg').textContent)
    $('#team-req-admin').replaceChildren(el('p', { className: 'muted empty-note', textContent: 'Gözləyən sorğu yoxdur.' }));
}
async function decideRequest(r, status, btn) {
  btn.disabled = true;
  try {
    const { data, error } = await sb.from('team_requests').update({ status }).eq('id', r.id).select('id');
    if (error) throw error;
    if (!data?.length) throw new Error('Sorğu tapılmadı və ya icazə yoxdur.');
    reqMsg(status === 'approved' ? `«${r.name}» təsdiqləndi: @${who(r.requester).username} kapitandır.` : `«${r.name}» rədd edildi.`, true);
    teams.adminRows = teams.adminRows.filter(x => x.id !== r.id);
    $('#count-team-requests').textContent = teams.adminRows.length ? `${teams.adminRows.length} gözləyir` : '';
    setTeamsAttention();
  } catch (err) { reqMsg(teamErrorText(err)); btn.disabled = false; }
  renderTeamRequests();
}

// ---------- Buttons ----------
$('#btn-teams').addEventListener('click', () => openTeams());
$('#teams-close').addEventListener('click', () => teamsDialog.close());
$('#teams-refresh').addEventListener('click', () => reloadTeams());
$('#team-close').addEventListener('click', () => teamDialog.close());
$('#team-back').addEventListener('click', () => { teamDialog.close(); openTeams(); });
$('#team-refresh').addEventListener('click', () => reloadTeam());
for (const b of document.querySelectorAll('#team-dialog [data-ttab]')) b.addEventListener('click', () => {
  team.tab = b.dataset.ttab;
  team.author = 'all';
  teamMsg('');
  renderTeam();
  $('#team-dialog .view-main').scrollTop = 0;
});
$('#team-q').addEventListener('input', e => { team.q = e.target.value; renderTeam(); });
$('#team-author').addEventListener('change', e => { team.author = e.target.value; renderTeam(); });
$('#team-sort').addEventListener('change', e => { team.sort = e.target.value; renderTeam(); });
$('#team-shuffle').addEventListener('click', () => { team.sort = 'shuffle'; team.rank = new Map(); renderTeam(); $('#team-dialog .view-main').scrollTop = 0; });
$('#team-answers').addEventListener('click', () => { team.showAnswers = !team.showAnswers; team.revealed.clear(); renderTeam(); });
$('#team-unplayed').addEventListener('click', () => { team.unplayed = !team.unplayed; renderTeam(); });
$('#team-add').addEventListener('click', addTeamItem);
$('#view-team').addEventListener('click', () => openTeamSend(byId(viewingId)));
$('#btn-team-requests').addEventListener('click', () => openTeamRequests());
$('#team-req-close').addEventListener('click', () => teamReqDialog.close());
$('#team-req-refresh').addEventListener('click', () => openTeamRequests());
teamDialog.addEventListener('close', () => { if (feedImgUrls.size > 150) clearFeedImages(); });

// "Komandaya göndər" only for facts of mine, once I am in a team.
const viewTeamSync = () => { const it = viewingId && byId(viewingId); $('#view-team').hidden = !account.user || it?.type !== 'fact' || !activeTeams().length; };
new MutationObserver(viewTeamSync).observe($('#view-body'), { childList: true });

accountListeners.push(({ user }) => {
  const uid = user?.id || null;
  $('#btn-teams').hidden = !uid;
  if (teams.uid !== uid) {
    teamsSeq++; teamSeq++; teamBadgeSeq++;
    teams = { uid, loaded: false, list: [], members: [], requests: [], admin: false, adminRows: [], newByTeam: new Map() };
    team = null;
    inviteHits = [];
    $('#btn-team-requests').hidden = true;
    $('#btn-admin-profiles').hidden = true;
    if ($('#aprof-dialog').open) $('#aprof-dialog').close();
    $('#count-teams').textContent = $('#count-team-requests').textContent = '';
    for (const d of [teamsDialog, teamDialog, teamSendDialog, teamReqDialog]) if (d.open) d.close();
    setTeamsAttention();
  }
  viewTeamSync();
  if (uid) {
    loadTeams().catch(() => {});   // for the badge and "Komandaya göndər"
    checkAdmin();
  }
});
setInterval(() => {
  if (document.visibilityState !== 'visible' || !account.user) return;
  loadTeams().catch(() => {});
  if (teams.admin) loadAdminRows().catch(() => {});
}, 5 * 60e3);
