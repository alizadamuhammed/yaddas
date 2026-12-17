'use strict';
// Shared test helpers: a static server for site/ and a fake Supabase Auth/REST API.
const http = require('http');
const fs = require('fs');
const path = require('path');

const SITE = path.join(__dirname, '..', 'site');
const SUPA = 'https://lqugnykkxpnsjvcyzfdx.supabase.co';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };

function startServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    let file = path.join(SITE, decodeURIComponent(url.pathname));
    if (!file.startsWith(SITE)) { res.writeHead(403); return res.end(); }
    if (file.endsWith(path.sep)) file = path.join(file, 'index.html');
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
      res.end(buf);
    });
  });
  return new Promise(ok => server.listen(0, '127.0.0.1', () => ok({ server, base: `http://127.0.0.1:${server.address().port}/` })));
}

// PostgREST filters used by the app: eq, neq, in.(…), ilike/like with a trailing % (prefix).
function filterRows(list, q, cols) {
  for (const c of cols) {
    const v = q.get(c);
    if (v == null) continue;
    // A JSON field ("data->>text") is read from inside its column.
    if (c.includes('->>')) {
      const [col, key] = c.split('->>');
      list = filterRows(list.map(r => ({ r, json: r[col]?.[key] ?? null })), new URLSearchParams({ json: v }), ['json']).map(x => x.r);
      continue;
    }
    const dot = v.indexOf('.'), op = v.slice(0, dot), val = v.slice(dot + 1);
    if (op === 'eq') list = list.filter(r => String(r[c]) === val);
    else if (op === 'neq') list = list.filter(r => String(r[c]) !== val);
    else if (op === 'in') { const set = new Set(val.replace(/^\(|\)$/g, '').split(',').map(x => x.replace(/^"|"$/g, ''))); list = list.filter(r => set.has(String(r[c]))); }
    else if (op === 'ilike' || op === 'like') {
      const pre = val.replace(/[%*]$/, '').replace(/\\(.)/g, '$1');
      if (/[%*_]/.test(val.replace(/\\./g, '').replace(/[%*]$/, ''))) throw new Error('mock: only prefix patterns, got ' + val);
      list = list.filter(r => (op === 'ilike' ? String(r[c]).toLowerCase().startsWith(pre.toLowerCase()) : String(r[c]).startsWith(pre)));
    } else throw new Error('mock: filter ' + op);
  }
  return list;
}

// Fake Supabase. users: email -> { password, confirmed, username, id }
function fakeSupabase(opts = {}) {
  const state = {
    confirmEmails: opts.confirmEmails ?? false,
    users: new Map(Object.entries(opts.users || {})),
    calls: [],
    offline: false,
    rows: new Map(),     // 'owner|id' -> items row, like the real table
    seq: 0,
    files: new Map(),    // 'images/<uid>/<path>' -> { body: Buffer, type }
    failUpserts: 0,      // answer the next N upserts with 500
    friendships: [],     // { requester, addressee, status, created_at, accepted_at }
    sends: [],           // 007: { id, sender, recipient, batch, type, data, message, quiz, status, result, created_at, answered_at }
    admins: new Set(opts.admins || []),   // 008: user ids
    teamRequests: [],    // { id, requester, name, status, created_at, decided_at, decided_by, team_id }
    teams: [],           // { id, name, captain, created_at }
    teamMembers: [],     // { team_id, user_id, role, status, invited_by, created_at, joined_at }
    teamItems: [],       // { id, team_id, author, type, data, created_at, updated_at }
    teamPlays: [],       // { team_id, item_id, user_id, at }
    sendMarks: new Map(), // 011: 'sender|recipient|key' -> { status, at }
  };
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*', 'Access-Control-Expose-Headers': '*' };
  const json = (route, status, body) => route.fulfill({ status, headers: { ...cors, 'Content-Type': 'application/json', 'x-supabase-api-version': '2024-01-01' }, body: JSON.stringify(body) });
  const err = (route, status, code, msg, hint) => json(route, status, { code, error_code: code, msg, message: msg, hint: hint ?? null });
  // 011_no_duplicates.sql: a fact's text, case and spaces aside.
  const fkey = t => String(t ?? '').trim().replace(/\s+/g, ' ').replace(/[İIı]/g, 'i').toLowerCase() || null;
  const markBlock = m => !m ? null : ['pending', 'accepted'].includes(m.status) ? m.status
    : m.status === 'declined' && m.at > Date.now() - 7 * 86400000 ? 'declined' : null;
  const userObj = (email, u) => ({
    id: u.id, aud: 'authenticated', role: 'authenticated', email,
    email_confirmed_at: u.confirmed ? '2026-12-15T00:00:00Z' : null,
    user_metadata: { username: u.username }, app_metadata: { provider: 'email' },
    identities: [{ id: u.id, provider: 'email' }], created_at: '2026-12-15T00:00:00Z',
  });
  const sessionFor = (email, u) => ({
    access_token: 'fake-access-' + u.id, token_type: 'bearer', expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'fake-refresh-' + u.id, user: userObj(email, u),
  });
  // Each user's profiles row, made on first use (the sign-up trigger in the real database).
  const profileOf = u => (u.profile ??= { id: u.id, username: u.profileName || u.username, display_name: null, avatar_path: null, updated_at: '2026-12-15T00:00:00.000Z' });
  // 006_hardening.sql: items are the owner's alone; others see shared ones through shared_items
  // (feed_page), and only public_data: a whitelist of the record's fields.
  const friendsWith = (a, b) => state.friendships.some(f => f.status === 'accepted' && ((f.requester === a && f.addressee === b) || (f.requester === b && f.addressee === a)));
  const canSee = (uid, r) => r.owner !== uid && !r.deleted && r.shared_at && (r.visibility === 'public' || (r.visibility === 'friends' && friendsWith(uid, r.owner)));
  const str = v => (typeof v === 'string' ? v : undefined);
  const publicData = d => {
    d = d && typeof d === 'object' && !Array.isArray(d) ? d : {};
    const out = {};
    for (const k of ['id', 'type', 'text', 'answer', 'source', 'sources', 'author', 'theme', 'accept', 'reject']) if (str(d[k]) != null) out[k] = d[k];
    if (typeof d.page === 'string' || typeof d.page === 'number') out.page = String(d.page);
    if (typeof d.link === 'string' && /^https?:\/\//i.test(d.link)) out.link = d.link;
    if (['nhn', 'xemse'].includes(d.qtype)) out.qtype = d.qtype;
    if (d.shareNote === true && str(d.note) != null) out.note = d.note;
    out.tags = Array.isArray(d.tags) ? d.tags.filter(t => typeof t === 'string') : [];
    out.images = Array.isArray(d.images) ? d.images.filter(p => typeof p === 'string' && /^images\/[^/.][^/]*$/.test(p)) : [];
    if (Array.isArray(d.rows)) out.rows = d.rows.filter(x => x && typeof x === 'object' && !Array.isArray(x)).map(x => ({ p: x.p, q: str(x.q), a: str(x.a) }));
    return out;
  };
  const sharedView = r => ({ owner: r.owner, id: r.id, type: r.type, visibility: r.visibility, shared_at: r.shared_at, data: publicData(r.data) });
  // feed_page(scope, type, before...): newest first, keyset (shared_at, owner, id).
  const feedPage = (uid, b) => {
    const key = r => [r.shared_at, r.owner, r.id];
    const less = (x, y) => { for (let i = 0; i < 3; i++) { if (x[i] < y[i]) return true; if (x[i] > y[i]) return false; } return false; };
    let rows = [...state.rows.values()].filter(r => canSee(uid, r) && ['fact', 'quote', 'question'].includes(r.type));
    if (b.p_scope === 'public') rows = rows.filter(r => r.visibility === 'public');
    else if (b.p_scope === 'friends') rows = rows.filter(r => friendsWith(uid, r.owner));
    else rows = [];
    if (b.p_type) rows = rows.filter(r => r.type === b.p_type);
    if (b.p_before_at) rows = rows.filter(r => less(key(r), [b.p_before_at, b.p_before_owner || 'ffffffff', b.p_before_id || '']));
    rows.sort((x, y) => (less(key(x), key(y)) ? 1 : -1));
    return rows.slice(0, Math.min(Math.max(b.p_limit || 30, 1), 100)).map(sharedView);
  };
  // Distinct, increasing timestamps (like now() in separate transactions).
  let lastStamp = 0;
  const stamp = () => { lastStamp = Math.max(Date.now(), lastStamp + 1); return new Date(lastStamp).toISOString(); };
  const byToken = auth => [...state.users.entries()].find(([, u]) => auth === 'Bearer fake-access-' + u.id);

  async function handler(route) {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (state.offline) return route.abort('internetdisconnected');
    const isJson = (req.headers()['content-type'] || '').includes('json');
    const body = isJson && req.postData() ? JSON.parse(req.postData()) : {};
    state.calls.push({ method: req.method(), path: url.pathname + url.search, body, apikey: req.headers().apikey });
    const p = url.pathname;
    if (p === '/auth/v1/signup') {
      if (!body.password || body.password.length < 6) return err(route, 422, 'weak_password', 'Password should be at least 6 characters.');
      const existing = state.users.get(body.email);
      if (existing) {
        if (state.confirmEmails) return json(route, 200, { ...userObj(body.email, existing), identities: [] });
        return err(route, 422, 'user_already_exists', 'User already registered');
      }
      const u = { id: crypto.randomUUID(), password: body.password, confirmed: !state.confirmEmails, username: body.data?.username };
      state.users.set(body.email, u);
      return json(route, 200, state.confirmEmails ? userObj(body.email, u) : sessionFor(body.email, u));
    }
    if (p === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
      const u = state.users.get(body.email);
      if (!u || u.password !== body.password) return err(route, 400, 'invalid_credentials', 'Invalid login credentials');
      if (!u.confirmed) return err(route, 400, 'email_not_confirmed', 'Email not confirmed');
      return json(route, 200, sessionFor(body.email, u));
    }
    if (p === '/auth/v1/token' && url.searchParams.get('grant_type') === 'refresh_token') {
      const hit = [...state.users.entries()].find(([, u]) => body.refresh_token === 'fake-refresh-' + u.id);
      return hit ? json(route, 200, sessionFor(...hit)) : err(route, 400, 'refresh_token_not_found', 'Invalid Refresh Token');
    }
    if (p === '/auth/v1/user') {
      const hit = byToken(req.headers().authorization);
      if (!hit) return err(route, 401, 'bad_jwt', 'invalid JWT');
      if (req.method() === 'PUT' && body.password) hit[1].password = body.password;
      if (req.method() === 'PUT' && body.data?.username) hit[1].username = body.data.username;
      return json(route, 200, userObj(...hit));
    }
    if (p === '/auth/v1/logout') return route.fulfill({ status: 204, headers: cors });
    if (p === '/auth/v1/recover') return json(route, 200, {});
    if (p === '/rest/v1/profiles') {
      if (state.profileDelay) await new Promise(r => setTimeout(r, state.profileDelay));
      const hit = byToken(req.headers().authorization);
      if (!hit) return err(route, 401, 'PGRST301', 'JWT expired');
      const q = url.searchParams;
      const eq = k => (q.get(k) || '').replace(/^eq\./, '');
      const asObject = (req.headers().accept || '').includes('vnd.pgrst.object');
      const cols = (q.get('select') || '*').split(',').map(c => c.trim());
      if (state.noProfileUpdatedAt && cols.includes('updated_at')) return err(route, 400, '42703', 'column profiles.updated_at does not exist');
      const pick = r => (cols[0] === '*' ? r : Object.fromEntries(cols.map(c => [c, r[c]])));
      const answer = list => {
        if (!asObject) return json(route, 200, list.map(pick));
        if (list.length !== 1) return err(route, 406, 'PGRST116', 'JSON object requested, multiple (or no) rows returned');
        return json(route, 200, pick(list[0]));
      };
      let list = [...state.users.values()].map(profileOf);
      list = filterRows(list, q, ['id', 'username']);
      if (req.method() === 'GET') {
        if (q.get('order')) list.sort((a, b) => (a.username < b.username ? -1 : 1));
        if (q.get('limit')) list = list.slice(0, +q.get('limit'));
        return answer(list);
      }
      if (req.method() === 'PATCH') {
        list = list.filter(r => r.id === hit[1].id);   // RLS: own row only
        if (!list.length) return answer([]);
        const prof = list[0];
        if ('username' in body && !/^[a-z0-9_]{3,20}$/.test(body.username || '')) return err(route, 400, '23514', 'new row for relation "profiles" violates check constraint "profiles_username_format"');
        if ('display_name' in body && body.display_name != null && (body.display_name.length > 50 || body.display_name !== body.display_name.trim() || !body.display_name || /[\x00-\x1f\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B\u200D-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\u3164\uFEFF\uFFA0]|(^|\s|\u200C)\u200C|\u200C(\s|$)/.test(body.display_name)))
          return err(route, 400, '23514', 'new row for relation "profiles" violates check constraint "profiles_display_name_clean"');
        if ('avatar_path' in body && body.avatar_path != null && body.avatar_path !== prof.id + '/avatar.jpg') return err(route, 400, '23514', 'violates check constraint "profiles_avatar_path_format"');
        if ('username' in body && [...state.users.values()].some(u => u.id !== prof.id && profileOf(u).username.toLowerCase() === body.username.toLowerCase()))
          return err(route, 409, '23505', 'duplicate key value violates unique constraint "profiles_username_lower_idx"');
        Object.assign(prof, body, { updated_at: new Date(Math.max(Date.now(), Date.parse(prof.updated_at) + 1)).toISOString() });
        return answer([prof]);
      }
    }
    if (p === '/rest/v1/friendships') {
      // Like 004_friends.sql: members see their rows; only the requester sends, only the addressee accepts.
      const hit = byToken(req.headers().authorization);
      if (!hit) return err(route, 401, 'PGRST301', 'JWT expired');
      const uid = hit[1].id, q = url.searchParams;
      if (state.noFriendships) return err(route, 404, 'PGRST205', 'Could not find the table public.friendships in the schema cache');
      const mine = () => filterRows(state.friendships.filter(r => r.requester === uid || r.addressee === uid), q, ['requester', 'addressee', 'status']);
      const cols = (q.get('select') || '*').split(',').map(c => c.trim());
      const pick = r => (cols[0] === '*' ? r : Object.fromEntries(cols.map(c => [c, r[c]])));
      if (req.method() === 'GET') return json(route, 200, mine().map(pick));
      if (req.method() === 'POST') {
        const r = { requester: uid, ...body };
        if (r.requester !== uid || (r.status && r.status !== 'pending')) return err(route, 403, '42501', 'new row violates row-level security policy for table "friendships"');
        if (r.addressee === uid) return err(route, 400, '23514', 'violates check constraint "friendships_not_self"');
        if (state.friendships.some(f => (f.requester === uid && f.addressee === r.addressee) || (f.requester === r.addressee && f.addressee === uid)))
          return err(route, 409, '23505', 'duplicate key value violates unique constraint "friendships_pair_idx"');
        if (state.friendLimit != null && state.friendships.filter(f => f.requester === uid && f.status === 'pending').length >= state.friendLimit)
          return err(route, 400, 'P0001', 'too many pending friend requests');
        state.friendships.push({ requester: uid, addressee: r.addressee, status: 'pending', created_at: new Date().toISOString(), accepted_at: null });
        return route.fulfill({ status: 201, headers: cors });
      }
      if (req.method() === 'PATCH') {
        const rows = mine().filter(r => r.addressee === uid && r.status === 'pending');
        if (body.status !== 'accepted' || Object.keys(body).length !== 1) return err(route, 403, '42501', 'permission denied');
        for (const r of rows) Object.assign(r, { status: 'accepted', accepted_at: new Date().toISOString() });
        return json(route, 200, rows.map(pick));
      }
      if (req.method() === 'DELETE') {
        const gone = new Set(mine());
        state.friendships = state.friendships.filter(r => !gone.has(r));
        return route.fulfill({ status: 204, headers: cors });
      }
    }
    // 007_sends.sql: both sides read; only to friends, in my name, a whitelisted copy;
    // the recipient answers once; the sender deletes any, the recipient only answered ones.
    if (p === '/rest/v1/sends') {
      const hit = byToken(req.headers().authorization);
      if (!hit) return err(route, 401, 'PGRST301', 'JWT expired');
      const uid = hit[1].id, q = url.searchParams;
      if (state.noSends) return err(route, 404, 'PGRST205', 'Could not find the table public.sends in the schema cache');
      const mine = () => filterRows(state.sends.filter(r => r.sender === uid || r.recipient === uid), q, ['id', 'recipient', 'sender', 'status']);
      if (req.method() === 'GET') {
        let rows = mine().sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
        if (q.get('limit')) rows = rows.slice(0, +q.get('limit'));
        const cols = (q.get('select') || '*').split(',');
        return json(route, 200, rows.map(r => (cols[0] === '*' ? r : Object.fromEntries(cols.map(c => [c, r[c]])))));
      }
      if (req.method() === 'POST') {
        const list = [].concat(body);
        for (const r of list) {
          if ('sender' in r || 'status' in r || 'result' in r) return err(route, 401, '42501', 'permission denied for table sends');
          if (!friendsWith(uid, r.recipient)) return err(route, 403, '42501', 'new row violates row-level security policy for table "sends"');
        }
        const marks = new Map(state.sendMarks);
        for (const r of list) {
          const k = r.type === 'fact' && fkey(r.data?.text);
          if (!k) continue;
          const mk = `${uid}|${r.recipient}|${k}`, b = markBlock(marks.get(mk));
          if (b) return err(route, 400, 'P0001', 'this fact was already sent to this friend', 'send_once_' + b);
          marks.set(mk, { status: 'pending', at: Date.now() });
        }
        state.sendMarks = marks;
        for (const r of list) state.sends.push({ id: r.id, sender: uid, recipient: r.recipient, batch: r.batch ?? null, type: r.type,
          data: { ...publicData(r.data), type: r.type }, message: (r.message || '').trim() || null, quiz: !!r.quiz,
          status: 'pending', result: null, created_at: new Date(Date.now() + state.sends.length).toISOString(), answered_at: null });
        return route.fulfill({ status: 201, headers: cors });
      }
      if (req.method() === 'PATCH') {
        if (Object.keys(body).some(k => !['status', 'result'].includes(k))) return err(route, 401, '42501', 'permission denied for table sends');
        const rows = mine().filter(r => r.recipient === uid);
        for (const r of rows) {
          if ('status' in body && body.status !== r.status) {
            if (r.status !== 'pending' || !['accepted', 'declined'].includes(body.status)) return err(route, 400, 'P0001', 'already answered');
          }
          if ('result' in body && body.result !== r.result && (r.result || r.status !== 'pending' || !r.quiz)) return err(route, 400, 'P0001', 'quiz already answered');
        }
        for (const r of rows) {
          if ('status' in body && body.status !== r.status) {
            Object.assign(r, { status: body.status, answered_at: new Date().toISOString() });
            const k = r.type === 'fact' && fkey(r.data?.text);
            if (k) state.sendMarks.set(`${r.sender}|${r.recipient}|${k}`, { status: r.status, at: Date.now() });
          }
          if ('result' in body) r.result = body.result;
        }
        return route.fulfill({ status: 204, headers: cors });
      }
      if (req.method() === 'DELETE') {
        const gone = new Set(mine().filter(r => r.sender === uid || r.status !== 'pending'));
        state.sends = state.sends.filter(r => !gone.has(r));
        for (const r of gone) {
          const mk = `${r.sender}|${r.recipient}|${fkey(r.data?.text)}`;
          if (r.type === 'fact' && r.status === 'pending' && state.sendMarks.get(mk)?.status === 'pending') state.sendMarks.delete(mk);
        }
        return route.fulfill({ status: 204, headers: cors });
      }
    }
    // 008_teams.sql: the admin decides on requests; members read their team; the captain invites,
    // the invited user accepts; members add records (a whitelisted copy), the author edits, the author
    // or the captain deletes; "Oynadım" in my own name only.
    if (p === '/rest/v1/rpc/send_blocks' || p === '/rest/v1/rpc/team_fact_dups') {
      const hit = byToken(req.headers().authorization);
      if (!hit) return err(route, 401, 'PGRST301', 'JWT expired');
      if (state.noDupCheck) return err(route, 404, 'PGRST202', 'Could not find the function ' + p + ' in the schema cache');
      const uid = hit[1].id;
      const texts = (body.p_texts || []).map(fkey);
      if (p === '/rest/v1/rpc/send_blocks') {
        const out = [];
        for (const recipient of body.p_recipients || []) texts.forEach((k, i) => {
          const m = k && state.sendMarks.get(`${uid}|${recipient}|${k}`), b = markBlock(m);
          if (b) out.push({ recipient, i: i + 1, status: b, until: m.status === 'declined' ? new Date(m.at + 7 * 86400000).toISOString() : null });
        });
        return json(route, 200, out);
      }
      const out = [];
      for (const team_id of body.p_teams || []) {
        if (!state.teamMembers.some(x => x.team_id === team_id && x.user_id === uid && x.status === 'active') && !state.admins.has(uid)) continue;
        texts.forEach((k, i) => {
          if (k && state.teamItems.some(r => r.team_id === team_id && r.type === 'fact' && fkey(r.data?.text) === k)) out.push({ team_id, i: i + 1 });
        });
      }
      return json(route, 200, out);
    }
    if (p === '/rest/v1/rpc/is_admin' || p.startsWith('/rest/v1/rpc/admin_') || p.startsWith('/rest/v1/team')) {
      const hit = byToken(req.headers().authorization);
      if (!hit) return err(route, 401, 'PGRST301', 'JWT expired');
      if (state.noTeams) return err(route, 404, p.includes('/rpc/') ? 'PGRST202' : 'PGRST205', 'Could not find ' + p + ' in the schema cache');
      const uid = hit[1].id, q = url.searchParams, m = req.method();
      if (p === '/rest/v1/rpc/is_admin') return json(route, 200, state.admins.has(uid));
      // 010_admin_profiles.sql: only the admin; every profile with its live fact count, one user's facts.
      if (p === '/rest/v1/rpc/admin_profiles' || p === '/rest/v1/rpc/admin_user_facts') {
        if (!state.admins.has(uid)) return err(route, 403, '42501', 'only the admin');
        const facts = owner => [...state.rows.values()].filter(r => r.owner === owner && r.type === 'fact' && !r.deleted);
        if (p.endsWith('admin_user_facts')) return json(route, 200, facts(body.target).sort((a, b) => b.updated - a.updated).map(r => ({ id: r.id, data: r.data, updated: r.updated })));
        const needle = (body.q || '').toLowerCase();
        return json(route, 200, [...state.users.values()].map(u => ({ ...profileOf(u), facts: facts(u.id).length }))
          .filter(x => !needle || x.username.includes(needle) || (x.display_name || '').toLowerCase().includes(needle))
          .sort((x, y) => x.username.localeCompare(y.username)));
      }
      const isMember = t => state.teamMembers.some(x => x.team_id === t && x.user_id === uid && x.status === 'active');
      // 009: the admin reads every team (GET only; writing stays as for anyone else).
      const reads = t => isMember(t) || (m === 'GET' && state.admins.has(uid));
      const isCaptain = t => state.teamMembers.some(x => x.team_id === t && x.user_id === uid && x.status === 'active' && x.role === 'captain');
      const keysOnly = (b, ok) => [].concat(b).every(r => Object.keys(r).every(k => ok.includes(k)));
      const denied = () => err(route, 403, '42501', 'new row violates row-level security policy');
      const noGrant = () => err(route, 401, '42501', 'permission denied');
      const page = rows => {
        const [col, dir] = (q.get('order') || '').split('.');
        if (col) rows = [...rows].sort((a, b) => (a[col] < b[col] ? -1 : a[col] > b[col] ? 1 : 0) * (dir === 'desc' ? -1 : 1));
        const from = +(q.get('offset') || 0);
        return q.get('limit') ? rows.slice(from, from + +q.get('limit')) : rows.slice(from);
      };
      const cols = (q.get('select') || '*').split(',').map(c => c.trim());
      const pick = r => (cols[0] === '*' ? r : Object.fromEntries(cols.map(c => [c, r[c]])));
      const done = rows => ((req.headers().prefer || '').includes('return=representation') ? json(route, m === 'POST' ? 201 : 200, rows.map(pick)) : route.fulfill({ status: m === 'POST' ? 201 : 204, headers: cors }));
      const gt = (rows, c) => { const v = q.get(c); return v && v.startsWith('gt.') ? rows.filter(r => r[c] > v.slice(3)) : rows; };
      const teamData = (d, type) => {
        const out = { ...publicData(d), type };
        delete out.id; delete out.note;
        if (type === 'question' && typeof d?.comment === 'string' && d.comment) out.comment = d.comment;
        return out;
      };
      if (p === '/rest/v1/team_requests') {
        const seen = () => filterRows(state.teamRequests.filter(r => r.requester === uid || state.admins.has(uid)), q, ['id', 'requester', 'status']);
        if (m === 'GET') return json(route, 200, page(seen()).map(pick));
        if (m === 'POST') {
          if (!keysOnly(body, ['id', 'name'])) return noGrant();
          const name = String(body.name || '').replace(/\s+/g, ' ').trim();
          if (state.teamRequests.some(r => r.requester === uid && r.status === 'pending')) return json(route, 400, { code: 'P0001', hint: 'team_request_pending', message: 'a team request is already waiting' });
          if (state.teamRequests.filter(r => r.requester === uid && Date.now() - Date.parse(r.created_at) < 864e5).length >= 3) return json(route, 400, { code: 'P0001', hint: 'team_request_daily', message: 'too many team requests today' });
          const r = { id: body.id || crypto.randomUUID(), requester: uid, name, status: 'pending', created_at: stamp(), decided_at: null, decided_by: null, team_id: null };
          state.teamRequests.push(r);
          return done([r]);
        }
        if (m === 'PATCH') {
          if (!keysOnly(body, ['status'])) return noGrant();
          const rows = state.admins.has(uid) ? seen() : [];
          for (const r of rows) if (r.status !== 'pending' || !['approved', 'declined'].includes(body.status)) return err(route, 400, 'P0001', 'already decided');
          for (const r of rows) {
            Object.assign(r, { status: body.status, decided_at: stamp(), decided_by: uid });
            if (body.status === 'approved') {
              const t = { id: crypto.randomUUID(), name: r.name, captain: r.requester, created_at: stamp() };
              state.teams.push(t);
              state.teamMembers.push({ team_id: t.id, user_id: r.requester, role: 'captain', status: 'active', invited_by: r.requester, created_at: t.created_at, joined_at: t.created_at });
              r.team_id = t.id;
            }
          }
          return done(rows);
        }
      }
      if (p === '/rest/v1/teams' && m === 'GET') {
        return json(route, 200, page(filterRows(state.teams.filter(t => state.admins.has(uid) || state.teamMembers.some(x => x.team_id === t.id && x.user_id === uid)), q, ['id'])).map(pick));
      }
      if (p === '/rest/v1/team_members') {
        const seen = () => filterRows(state.teamMembers.filter(x => x.user_id === uid || reads(x.team_id)), q, ['team_id', 'user_id', 'status']);
        if (m === 'GET') return json(route, 200, page(seen()).map(pick));
        if (m === 'POST') {
          if (!keysOnly(body, ['team_id', 'user_id'])) return noGrant();
          if (!isCaptain(body.team_id)) return denied();
          if (state.teamMembers.some(x => x.team_id === body.team_id && x.user_id === body.user_id)) return err(route, 409, '23505', 'duplicate key value violates unique constraint "team_members_pkey"');
          if (state.teamMembers.filter(x => x.team_id === body.team_id && x.status === 'active').length >= (state.teamMax ?? 30)) return json(route, 400, { code: 'P0001', hint: 'team_full', message: 'the team is full' });
          const r = { team_id: body.team_id, user_id: body.user_id, role: 'member', status: 'invited', invited_by: uid, created_at: stamp(), joined_at: null };
          state.teamMembers.push(r);
          return done([r]);
        }
        if (m === 'PATCH') {
          if (!keysOnly(body, ['status'])) return noGrant();
          const rows = seen().filter(x => x.user_id === uid);
          for (const r of rows) if (r.status !== 'invited' || body.status !== 'active') return err(route, 403, '42501', 'only the invited user accepts, once');
          for (const r of rows) Object.assign(r, { status: 'active', joined_at: stamp() });
          return done(rows);
        }
        if (m === 'DELETE') {
          const rows = seen().filter(x => x.user_id === uid || isCaptain(x.team_id));
          if (rows.some(x => x.role === 'captain')) return json(route, 400, { code: 'P0001', hint: 'team_captain_stays', message: 'the captain cannot leave the team' });
          state.teamMembers = state.teamMembers.filter(x => !rows.includes(x));
          state.teamPlays = state.teamPlays.filter(pl => !rows.some(x => x.team_id === pl.team_id && x.user_id === pl.user_id));
          return done(rows);
        }
      }
      if (p === '/rest/v1/team_items') {
        const seen = () => gt(filterRows(state.teamItems.filter(r => reads(r.team_id)), q, ['id', 'team_id', 'author', 'type', 'data->>text']), 'created_at');
        if (m === 'GET') return json(route, 200, page(seen()).map(pick));
        if (m === 'POST') {
          if (!keysOnly(body, ['id', 'team_id', 'type', 'data'])) return noGrant();
          const list = [].concat(body);
          if (list.some(r => !isMember(r.team_id))) return denied();
          if (list.some(r => !['fact', 'question'].includes(r.type))) return err(route, 400, '23514', 'violates check constraint "team_items_type"');
          const rows = list.map(r => ({ id: r.id || crypto.randomUUID(), team_id: r.team_id, author: uid, type: r.type, data: teamData(r.data, r.type), created_at: stamp() }));
          for (const r of rows) r.updated_at = r.created_at;
          const has = state.teamItems.slice();
          for (const r of rows) {
            const k = r.type === 'fact' && fkey(r.data?.text);
            if (k && has.some(x => x.team_id === r.team_id && x.type === 'fact' && fkey(x.data?.text) === k)) return err(route, 400, 'P0001', 'this fact is already in the team', 'team_dup');
            has.push(r);
          }
          state.teamItems.push(...rows);
          return done(rows);
        }
        if (m === 'PATCH') {
          if (!keysOnly(body, ['data'])) return noGrant();
          const rows = seen().filter(r => r.author === uid);
          const k = fkey(body.data?.text);
          if (k && rows.some(r => r.type === 'fact' && state.teamItems.some(x => x !== r && x.team_id === r.team_id && x.type === 'fact' && fkey(x.data?.text) === k))) return err(route, 400, 'P0001', 'this fact is already in the team', 'team_dup');
          for (const r of rows) Object.assign(r, { data: teamData(body.data, r.type), updated_at: stamp() });
          return done(rows);
        }
        if (m === 'DELETE') {
          const rows = seen().filter(r => r.author === uid || isCaptain(r.team_id));
          state.teamItems = state.teamItems.filter(r => !rows.includes(r));
          state.teamPlays = state.teamPlays.filter(pl => !rows.some(r => r.id === pl.item_id));
          return done(rows);
        }
      }
      if (p === '/rest/v1/team_plays') {
        const seen = () => filterRows(state.teamPlays.filter(r => reads(r.team_id)), q, ['team_id', 'item_id', 'user_id']);
        if (m === 'GET') return json(route, 200, page(seen()).map(pick));
        if (m === 'POST') {
          if (!keysOnly(body, ['team_id', 'item_id'])) return noGrant();
          if (!isMember(body.team_id)) return denied();
          if (!state.teamItems.some(r => r.id === body.item_id && r.team_id === body.team_id && r.type === 'question')) return err(route, 400, '22023', 'only a question of the team can be marked');
          if (state.teamPlays.some(r => r.item_id === body.item_id && r.user_id === uid)) return err(route, 409, '23505', 'duplicate key value violates unique constraint "team_plays_pkey"');
          const r = { team_id: body.team_id, item_id: body.item_id, user_id: uid, at: stamp() };
          state.teamPlays.push(r);
          return done([r]);
        }
        if (m === 'DELETE') {
          const rows = seen().filter(r => r.user_id === uid);
          state.teamPlays = state.teamPlays.filter(r => !rows.includes(r));
          return done(rows);
        }
      }
      return err(route, 405, 'PGRST', 'no mock for ' + m + ' ' + p);
    }
    if (p === '/rest/v1/rpc/username_available') {
      const hit = byToken(req.headers().authorization);
      if (!hit) return err(route, 401, 'PGRST301', 'JWT expired');
      const name = String(body.name || '').trim().toLowerCase();
      return json(route, 200, ![...state.users.values()].some(u => u.id !== hit[1].id && profileOf(u).username === name));
    }
    if (p === '/rest/v1/rpc/feed_page' || p === '/rest/v1/rpc/feed_count') {
      const hit = byToken(req.headers().authorization);
      if (!hit) return err(route, 401, 'PGRST301', 'JWT expired');
      if (state.noFeedRpc) return err(route, 404, 'PGRST202', 'Could not find the function public.feed_page in the schema cache');
      if (state.feedDelay) await new Promise(r => setTimeout(r, state.feedDelay));
      if (p.endsWith('feed_page')) return json(route, 200, feedPage(hit[1].id, body));
      const rows = feedPage(hit[1].id, { p_scope: body.p_scope, p_limit: 100 });
      return json(route, 200, rows.filter(r => !body.p_since || r.shared_at > body.p_since).length);
    }
    if (p === '/rest/v1/items') {
      const hit = byToken(req.headers().authorization);
      if (!hit) return err(route, 401, 'PGRST301', 'JWT expired');
      const uid = hit[1].id;
      if (req.method() === 'GET') {
        if (state.pullDelay) await new Promise(r => setTimeout(r, state.pullDelay));
        const q = url.searchParams;
        const val = (k, op) => { const v = q.get(k); return v && v.startsWith(op + '.') ? v.slice(op.length + 1) : null; };
        let rows = [...state.rows.values()].filter(r => r.owner === uid);   // RLS (001 + 006: owner only)
        rows = filterRows(rows, q, ['owner', 'deleted', 'visibility', 'type']);
        if (val('server_seq', 'gt') != null) rows = rows.filter(r => r.server_seq > +val('server_seq', 'gt'));
        if (val('server_updated', 'gte') != null) rows = rows.filter(r => Date.parse(r.server_updated) >= Date.parse(val('server_updated', 'gte')));
        if (val('shared_at', 'lt') != null) rows = rows.filter(r => r.shared_at && r.shared_at < val('shared_at', 'lt'));
        if (val('shared_at', 'gt') != null) rows = rows.filter(r => r.shared_at && r.shared_at > val('shared_at', 'gt'));
        if (q.get('order') === 'shared_at.desc') rows.sort((a, b) => (a.shared_at < b.shared_at ? 1 : -1));
        else rows.sort((a, b) => a.server_seq - b.server_seq);
        if (q.get('limit')) rows = rows.slice(0, +q.get('limit'));
        const cols = (q.get('select') || '*').split(',');
        return json(route, 200, rows.map(r => cols[0] === '*' ? r : Object.fromEntries(cols.map(c => [c, r[c]]))));
      }
      if (req.method() === 'POST') {
        if (url.searchParams.get('on_conflict') !== 'owner,id') return err(route, 400, 'PGRST', 'expected on_conflict=owner,id');
        if (state.failUpserts > 0) { state.failUpserts--; return err(route, 500, 'XX000', 'boom'); }
        for (const r of [].concat(body)) {
          if ((r.owner ?? uid) !== uid) return err(route, 403, '42501', 'new row violates row-level security policy for table "items"');
        }
        // 006_hardening.sql (a part): types, sizes, the record quota. One bad row fails the whole request.
        for (const r of [].concat(body)) {
          const d = r.data || {};
          const bad = (code, hint, message) => json(route, 400, { code, hint, message, details: null });
          if (['fact', 'quote', 'question'].includes(d.type)) {
            if (d.tags != null && !Array.isArray(d.tags)) return bad('22023', 'item_invalid', 'invalid record: tags must be an array');
            for (const k of ['text', 'answer', 'source', 'note', 'comment']) if (d[k] != null && typeof d[k] !== 'string') return bad('22023', 'item_invalid', `invalid record: ${k} must be a string`);
            if (typeof d.text === 'string' && d.text.length > (state.maxText ?? 50000)) return bad('54000', 'item_too_large', 'invalid record: text is too long');
          }
          if (state.maxItems != null && !state.rows.has(uid + '|' + r.id)
            && [...state.rows.values()].filter(x => x.owner === uid && !x.deleted).length >= state.maxItems)
            return bad('54000', 'user_limit_items', 'too many records');
        }
        for (const r of [].concat(body)) {
          const key = uid + '|' + r.id;
          const old = state.rows.get(key);
          if (old && r.updated < old.updated) continue;   // the trigger keeps the newer copy
          // 005_sharing.sql: the column follows data.visibility; shared_at marks the moment it was shared.
          const want = r.data?.visibility;
          const visibility = ['fact', 'quote', 'question'].includes(r.type) && !r.deleted && ['friends', 'public'].includes(want) ? want : 'private';
          // 006: kept when the record goes private, so sharing it again does not lift it to the top.
          const shared_at = old?.shared_at || (visibility === 'private' ? null : stamp());
          state.rows.set(key, { owner: uid, id: r.id, type: r.type, data: r.data, updated: r.updated, deleted: !!r.deleted,
            visibility, shared_at, server_updated: new Date().toISOString(), server_seq: ++state.seq });
        }
        return route.fulfill({ status: 201, headers: cors });
      }
    }
    if (p.startsWith('/storage/v1/object/public/')) {   // public buckets: no token needed
      const name = decodeURIComponent(p.replace(/^\/storage\/v1\/object\/public\//, ''));
      const f = name.startsWith('avatars/') && state.files.get(name);
      if (!f) return err(route, 400, 'not_found', 'Object not found');
      return route.fulfill({ status: 200, headers: { ...cors, 'Content-Type': f.type }, body: f.body });
    }
    if (p.startsWith('/storage/v1/object/')) {
      const hit = byToken(req.headers().authorization);
      if (!hit) return err(route, 400, 'InvalidJWT', 'invalid JWT');
      const name = decodeURIComponent(p.replace(/^\/storage\/v1\/object\/(authenticated\/)?/, ''));   // <bucket>/<uid>/...
      const [bucket, folder] = name.split('/');
      const uid = hit[1].id;
      // 005: a picture of a record the reader may read (GET only).
      const shared = req.method() === 'GET' && bucket === 'images' && [...state.rows.values()].some(r => r.owner === folder &&
        canSee(uid, r) && publicData(r.data).images.includes(name.split('/').slice(2).join('/')));
      // 007: a picture of a send to me that is still pending.
      const sent = req.method() === 'GET' && bucket === 'images' && state.sends.some(r => r.sender === folder && r.recipient === uid
        && r.status === 'pending' && r.data.images.includes(name.split('/').slice(2).join('/')));
      // 008: a picture of a record of my team.
      const teamPic = req.method() === 'GET' && bucket === 'images' && state.teamItems.some(r => r.author === folder
        && state.teamMembers.some(x => x.team_id === r.team_id && x.user_id === uid && x.status === 'active')
        && (r.data.images || []).includes(name.split('/').slice(2).join('/')));
      const allowed = shared || sent || teamPic || (bucket === 'images' ? folder === uid : bucket === 'avatars' ? name === `avatars/${uid}/avatar.jpg` : false);
      if (!allowed) return err(route, 403, 'Unauthorized', 'new row violates row-level security policy');
      if (state.noBucket || (bucket === 'avatars' && state.noAvatarBucket)) return json(route, 400, { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' });
      if (req.method() === 'POST' && state.denyUploads) return json(route, 403, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' });
      if (req.method() === 'POST') {
        if (bucket === 'avatars' && req.headers()['content-type'] !== 'image/jpeg') return json(route, 400, { statusCode: '415', error: 'invalid_mime_type', message: 'mime type not supported' });
        state.files.set(name, { body: req.postDataBuffer(), type: req.headers()['content-type'] });
        return json(route, 200, { Key: name });
      }
      if (req.method() === 'DELETE') {
        state.files.delete(name);
        return json(route, 200, { message: 'Successfully deleted' });
      }
      const f = state.files.get(name);
      if (!f) return err(route, 400, 'not_found', 'Object not found');
      return route.fulfill({ status: 200, headers: { ...cors, 'Content-Type': f.type }, body: f.body });
    }
    return err(route, 404, 'not_found', 'no mock for ' + p);
  }
  return { state, handler };
}

const user = (email, username, password = 'secret1xy') => ({ [email]: { id: crypto.randomUUID(), password, confirmed: true, username } });

async function device(browser, srv, supa) {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const d = { ctx, page, errors: [], dialogs: [], answer: true, answers: [] };   // answers: one per confirm, then `answer`
  page.on('pageerror', e => d.errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) d.errors.push('console: ' + m.text()); });
  page.on('dialog', dl => {
    d.dialogs.push(dl.message());
    const yes = dl.type() !== 'confirm' || (d.answers.length ? d.answers.shift() : d.answer);
    yes ? dl.accept() : dl.dismiss();
  });
  await page.route('**/config.js', async route => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: (await res.text()).replace(/SUPABASE_ANON_KEY = '[^']*'/, "SUPABASE_ANON_KEY = 'test-anon-key'") });
  });
  await page.route(SUPA + '/**', supa.handler);
  await page.goto(srv.base);
  await page.waitForSelector('#home');
  return d;
}

async function signIn(page, email, password = 'secret1xy') {
  await page.click('#btn-menu');
  await page.click('#btn-account-menu');
  await page.waitForSelector('#account-dialog[open]');
  if (await page.locator('#acc-signout').isVisible()) throw new Error('already signed in');
  await page.fill('#account-form [name=email]', email);
  await page.fill('#account-form [name=password]', password);
  await page.click('#acc-submit');
  await page.locator('#btn-account').waitFor({ state: 'visible' });
  await page.waitForFunction(() => itemsLoaded && scopeUid === account.user?.id);
  await page.click('#acc-close');
}

async function signOut(page) {
  await page.click('#btn-account');
  await page.click('#acc-signout');
  await page.locator('#btn-account').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => itemsLoaded && scopeUid === null);
}

// Add a note through the app's own code path (same as the editor's save).
const addNote = (page, text, extra = {}) => page.evaluate(([text, extra]) => {
  const now = Date.now();
  items.push({ id: newId(), type: 'fact', text, answer: '', tags: [], source: '', note: '', link: '', star: false, images: [], created: now, updated: now, ...extra });
  changed();
}, [text, extra]);
const texts = page => page.evaluate(() => live().filter(i => i.type === 'fact').map(i => i.text).sort());
const syncNow = page => page.click('#btn-sync');
const pillOk = page => page.locator('#btn-sync[data-state=ok]').waitFor({ timeout: 10000 });
const serverTexts = (supa, uid) => [...supa.state.rows.values()].filter(r => r.owner === uid && !r.deleted).map(r => r.data.text).sort();
const uidOf = (supa, email) => supa.state.users.get(email).id;

module.exports = { startServer, fakeSupabase, SUPA, SITE, user, device, signIn, signOut, addNote, texts, syncNow, pillOk, serverTexts, uidOf };

