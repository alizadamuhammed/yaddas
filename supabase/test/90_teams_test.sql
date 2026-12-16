-- 008 checks: only the admin (by id) approves a team; approval makes the team and its captain;
-- nobody joins without accepting; outsiders read nothing; records are whitelisted copies; the
-- author edits own, the captain deletes any; "Oynadım" only in my own name; pictures of team
-- records; leaving; limits (requests 3/day + 1 waiting, 30 members, 300 records a day, 5000 a team).
-- Run after 008_teams.sql. LOCAL ONLY: never on the real project.
\set ON_ERROR_STOP 1
-- QORUYUCU: real Supabase layihəsində bu fayl dərhal dayanır (orada supabase_admin rolu var).
do $$ begin
  if exists (select 1 from pg_roles where rolname in ('supabase_admin', 'supabase_auth_admin', 'authenticator')) then
    raise exception 'Bu fayl yalnız lokal test üçündür. Real Supabase-də İŞLƏTMƏYİN: bütün istifadəçiləri silir (truncate auth.users).';
  end if;
end $$;
reset role;
truncate auth.users cascade;
truncate public.team_item_log, storage.objects;
insert into auth.users (id, email, raw_user_meta_data) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'k@example.com', '{"username":"kerim"}'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'r@example.com', '{"username":"ramazan"}'),
  ('cccccccc-0000-0000-0000-000000000003', 's@example.com', '{"username":"samir"}'),
  ('dddddddd-0000-0000-0000-000000000004', 'm@example.com', '{"username":"muha"}');
insert into storage.objects (bucket_id, name, metadata) values
  ('images', 'aaaaaaaa-0000-0000-0000-000000000001/images/k1.jpg', '{"size":10}'),
  ('images', 'aaaaaaaa-0000-0000-0000-000000000001/images/secret.jpg', '{"size":10}');

-- The file again, now that "muha" exists: the admin is written by id; a third run changes nothing.
\ir ../008_teams.sql
\ir ../008_teams.sql
do $$ begin
  assert (select array_agg(user_id) from public.app_admins) = array['dddddddd-0000-0000-0000-000000000004'::uuid], 'admin not seeded by id';
end $$;

set role authenticated;

-- ---------- K asks for a team ----------
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into public.team_requests (id, name) values ('22222222-0000-0000-0000-000000000001', '  Bakı    Bilicilər ');
do $$ begin
  assert (select name from public.team_requests where id = '22222222-0000-0000-0000-000000000001') = 'Bakı Bilicilər', 'name not tidied';
  assert not public.is_admin(), 'K is admin';
  -- A second one while the first waits: no.
  begin
    insert into public.team_requests (name) values ('İkinci');
    raise exception 'FAIL: two requests waiting';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
  -- In someone else's name: no (the column is not granted).
  begin
    insert into public.team_requests (requester, name) values ('bbbbbbbb-0000-0000-0000-000000000002', 'Saxta');
    raise exception 'FAIL: asked in another name';
  exception when insufficient_privilege then null;
  end;
  -- Approving it myself: no row matches (only the admin), nothing changes.
  update public.team_requests set status = 'approved' where id = '22222222-0000-0000-0000-000000000001';
  assert (select status from public.team_requests where id = '22222222-0000-0000-0000-000000000001') = 'pending', 'non-admin approved';
  -- Writing the team directly: no.
  begin
    insert into public.teams (name, captain) values ('Saxta', 'aaaaaaaa-0000-0000-0000-000000000001');
    raise exception 'FAIL: wrote a team without approval';
  exception when insufficient_privilege then null;
  end;
  assert not exists (select 1 from public.teams), 'a team before approval';
end $$;

-- ---------- S sees nobody's request and cannot decide ----------
set request.jwt.claim.sub = 'cccccccc-0000-0000-0000-000000000003';
do $$ begin
  assert not exists (select 1 from public.team_requests), 'stranger reads requests';
  update public.team_requests set status = 'approved';
  -- Even a row the policy let through is refused by the trigger (checked as the table owner below).
end $$;
reset role;
do $$ begin
  assert (select status from public.team_requests where id = '22222222-0000-0000-0000-000000000001') = 'pending', 'stranger approved';
end $$;
-- The trigger alone also refuses a non-admin (as if the policy were missing).
set request.jwt.claim.sub = 'cccccccc-0000-0000-0000-000000000003';
do $$ begin
  begin
    update public.team_requests set status = 'approved' where id = '22222222-0000-0000-0000-000000000001';
    raise exception 'FAIL: trigger let a non-admin approve';
  exception when insufficient_privilege then null;
  end;
end $$;
set role authenticated;

-- ---------- The admin approves: the team and its captain ----------
set request.jwt.claim.sub = 'dddddddd-0000-0000-0000-000000000004';
do $$ begin
  assert public.is_admin(), 'muha is not admin';
  assert (select count(*) from public.team_requests) = 1, 'admin does not see the request';
end $$;
update public.team_requests set status = 'approved' where id = '22222222-0000-0000-0000-000000000001';
do $$ begin
  begin
    update public.team_requests set status = 'declined' where id = '22222222-0000-0000-0000-000000000001';
    raise exception 'FAIL: decided twice';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
  begin
    update public.team_requests set name = 'Başqa' where id = '22222222-0000-0000-0000-000000000001';
    raise exception 'FAIL: admin renamed a request';
  exception when insufficient_privilege then null;
  end;
  -- The admin is not a member: reads nothing of the team.
  assert not exists (select 1 from public.teams), 'admin reads the team';
end $$;
reset role;
-- A rename does not take the admin away (the id stays).
update public.profiles set username = 'muha_yeni' where id = 'dddddddd-0000-0000-0000-000000000004';
do $$ begin perform set_config('test.team', (select team_id::text from public.team_requests where id = '22222222-0000-0000-0000-000000000001'), false); end $$;
set role authenticated;
set request.jwt.claim.sub = 'dddddddd-0000-0000-0000-000000000004';
do $$ begin assert public.is_admin(), 'admin lost by a rename'; end $$;

-- ---------- K is the captain: invites ----------
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
do $$
declare t uuid := current_setting('test.team')::uuid;
begin
  assert (select name || '/' || captain from public.teams where id = t) = 'Bakı Bilicilər/aaaaaaaa-0000-0000-0000-000000000001', 'team row';
  assert (select role || '/' || status from public.team_members where team_id = t and user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 'captain/active', 'captain row';
  assert public.is_team_captain(t), 'K is not captain';
  insert into public.team_members (team_id, user_id) values (t, 'bbbbbbbb-0000-0000-0000-000000000002');
  assert (select status from public.team_members where team_id = t and user_id = 'bbbbbbbb-0000-0000-0000-000000000002') = 'invited', 'invite not pending';
  -- Straight in, or as a captain: no (columns not granted).
  begin
    insert into public.team_members (team_id, user_id, status) values (t, 'cccccccc-0000-0000-0000-000000000003', 'active');
    raise exception 'FAIL: added a member without acceptance';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.team_members (team_id, user_id, role) values (t, 'cccccccc-0000-0000-0000-000000000003', 'captain');
    raise exception 'FAIL: made a second captain';
  exception when insufficient_privilege then null;
  end;
  -- The captain cannot accept for the invited user.
  begin
    update public.team_members set status = 'active' where team_id = t and user_id = 'bbbbbbbb-0000-0000-0000-000000000002';
  exception when insufficient_privilege then null;
  end;
  assert (select status from public.team_members where team_id = t and user_id = 'bbbbbbbb-0000-0000-0000-000000000002') = 'invited', 'captain accepted for R';
  -- Records: personal fields go, pictures are checked, the question keeps its comment.
  insert into public.team_items (id, team_id, type, data) values
    ('33333333-0000-0000-0000-000000000001', t, 'fact',
     '{"id":"my-own-id","text":"Paytaxt Bakıdır","answer":"Bakı","note":"ŞƏXSİ","shareNote":true,"srs":{"due":1},"star":true,"learn":true,"tags":["coğrafiya"],"images":["images/k1.jpg","../x"]}'),
    ('33333333-0000-0000-0000-000000000002', t, 'question',
     '{"qtype":"nhn","text":"Nə?","answer":"Bu","comment":"Şərh","status":"ready","venue":"turnir","star":true}');
  -- A fact without text: no.
  begin
    insert into public.team_items (team_id, type, data) values (t, 'fact', '{"text":"  "}');
    raise exception 'FAIL: empty fact';
  exception when invalid_parameter_value then null;
  end;
  -- A record in someone else's name: no.
  begin
    insert into public.team_items (team_id, author, type, data) values (t, 'bbbbbbbb-0000-0000-0000-000000000002', 'fact', '{"text":"x"}');
    raise exception 'FAIL: record in another name';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ---------- R is only invited: sees the team row and the invitation, nothing else ----------
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
do $$
declare t uuid := current_setting('test.team')::uuid;
begin
  assert (select count(*) from public.teams) = 1, 'invited user cannot see the team name';
  assert (select count(*) from public.team_members) = 1, 'invited user sees other members: ' || (select count(*) from public.team_members);
  assert not exists (select 1 from public.team_items), 'invited user reads records';
  assert not public.can_read_team_image('aaaaaaaa-0000-0000-0000-000000000001/images/k1.jpg'), 'invited user reads a picture';
  begin
    insert into public.team_items (team_id, type, data) values (t, 'fact', '{"text":"x"}');
    raise exception 'FAIL: invited user added a record';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.team_plays (team_id, item_id) values (t, '33333333-0000-0000-0000-000000000002');
    raise exception 'FAIL: invited user marked a play';
  exception when insufficient_privilege then null;
  end;
  -- Accepting: only the status; the role stays.
  begin
    update public.team_members set role = 'captain' where team_id = t and user_id = 'bbbbbbbb-0000-0000-0000-000000000002';
    raise exception 'FAIL: made myself captain';
  exception when insufficient_privilege then null;
  end;
  update public.team_members set status = 'active' where team_id = t and user_id = 'bbbbbbbb-0000-0000-0000-000000000002';
  assert (select joined_at from public.team_members where team_id = t and user_id = 'bbbbbbbb-0000-0000-0000-000000000002') is not null, 'joined_at';
  -- Now a member: reads everything of the team.
  assert (select count(*) from public.team_members) = 2, 'member does not see the members';
  assert (select count(*) from public.team_items) = 2, 'member does not see the records';
end $$;
do $$
declare d jsonb; q jsonb;
begin
  d := (select data from public.team_items where id = '33333333-0000-0000-0000-000000000001');
  assert not (d ?| array['id', 'note', 'srs', 'star', 'learn', 'shareNote']), 'personal fields reached the team: ' || d::text;
  assert d -> 'images' = '["images/k1.jpg"]'::jsonb, 'images not cleaned: ' || (d -> 'images')::text;
  assert d ->> 'type' = 'fact' and d ->> 'answer' = 'Bakı', 'fact data: ' || d::text;
  q := (select data from public.team_items where id = '33333333-0000-0000-0000-000000000002');
  assert q ->> 'comment' = 'Şərh', 'question lost its comment: ' || q::text;
  assert not (q ?| array['status', 'venue', 'star']), 'personal question fields reached the team: ' || q::text;
  -- Pictures: only those of a team record.
  assert public.can_read_team_image('aaaaaaaa-0000-0000-0000-000000000001/images/k1.jpg'), 'member cannot read the picture';
  assert not public.can_read_team_image('aaaaaaaa-0000-0000-0000-000000000001/images/secret.jpg'), 'member reads a picture not in the team';
  assert (select count(*) from storage.objects where name like 'aaaaaaaa%') = 1, 'storage policy: ' || (select count(*) from storage.objects where name like 'aaaaaaaa%');
end $$;
do $$
declare t uuid := current_setting('test.team')::uuid;
begin
  -- My own records: add, edit; someone else's: neither edit nor delete.
  insert into public.team_items (id, team_id, type, data) values
    ('33333333-0000-0000-0000-000000000003', t, 'fact', '{"text":"Ramazanın faktı"}'),
    ('33333333-0000-0000-0000-000000000004', t, 'fact', '{"text":"Ramazanın qalan faktı"}');
  update public.team_items set data = '{"text":"Ramazanın faktı (düzəldilib)","star":true}' where id = '33333333-0000-0000-0000-000000000003';
  assert (select data from public.team_items where id = '33333333-0000-0000-0000-000000000003') = '{"text":"Ramazanın faktı (düzəldilib)","type":"fact","tags":[],"images":[]}'::jsonb,
    'edit not cleaned: ' || (select data from public.team_items where id = '33333333-0000-0000-0000-000000000003')::text;
  update public.team_items set data = '{"text":"sındırıldı"}' where id = '33333333-0000-0000-0000-000000000001';
  delete from public.team_items where id = '33333333-0000-0000-0000-000000000001';
  assert (select data ->> 'text' from public.team_items where id = '33333333-0000-0000-0000-000000000001') = 'Paytaxt Bakıdır', 'member changed or deleted the captain''s record';
  begin
    update public.team_items set author = 'bbbbbbbb-0000-0000-0000-000000000002' where id = '33333333-0000-0000-0000-000000000001';
    raise exception 'FAIL: took over a record';
  exception when insufficient_privilege then null;
  end;
  -- Not a captain: no invitations.
  begin
    insert into public.team_members (team_id, user_id) values (t, 'cccccccc-0000-0000-0000-000000000003');
    raise exception 'FAIL: a member invited';
  exception when insufficient_privilege then null;
  end;
  -- "Oynadım": mine, on a question only; never in someone else's name.
  insert into public.team_plays (team_id, item_id) values (t, '33333333-0000-0000-0000-000000000002');
  begin
    insert into public.team_plays (team_id, item_id, user_id) values (t, '33333333-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001');
    raise exception 'FAIL: marked a play for someone else';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.team_plays (team_id, item_id) values (t, '33333333-0000-0000-0000-000000000001');
    raise exception 'FAIL: marked a fact as played';
  exception when invalid_parameter_value then null;
  end;
end $$;

-- ---------- K: sees R's mark, cannot remove it; deletes R's record as captain ----------
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
do $$
declare t uuid := current_setting('test.team')::uuid;
begin
  assert (select count(*) from public.team_plays) = 1, 'captain does not see the mark';
  delete from public.team_plays where user_id = 'bbbbbbbb-0000-0000-0000-000000000002';
  assert (select count(*) from public.team_plays) = 1, 'captain removed someone else''s mark';
  begin
    update public.team_plays set user_id = 'aaaaaaaa-0000-0000-0000-000000000001';
    raise exception 'FAIL: took over a mark';
  exception when insufficient_privilege then null;
  end;
  insert into public.team_plays (team_id, item_id) values (t, '33333333-0000-0000-0000-000000000002');
  assert (select count(*) from public.team_plays) = 2, 'own mark';
  delete from public.team_items where id = '33333333-0000-0000-0000-000000000003';
  assert not exists (select 1 from public.team_items where id = '33333333-0000-0000-0000-000000000003'), 'captain could not delete a record';
  -- The captain does not edit someone else's record.
  update public.team_items set data = '{"text":"kapitan dəyişdi"}' where id = '33333333-0000-0000-0000-000000000004';
  assert (select data ->> 'text' from public.team_items where id = '33333333-0000-0000-0000-000000000004') = 'Ramazanın qalan faktı', 'captain edited a member''s record';
  -- The captain does not leave.
  begin
    delete from public.team_members where team_id = t and user_id = 'aaaaaaaa-0000-0000-0000-000000000001';
    raise exception 'FAIL: the captain left';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
  -- S: invited, then declines.
  insert into public.team_members (team_id, user_id) values (t, 'cccccccc-0000-0000-0000-000000000003');
end $$;

-- ---------- S: declines; an outsider reads nothing ----------
set request.jwt.claim.sub = 'cccccccc-0000-0000-0000-000000000003';
delete from public.team_members where user_id = 'cccccccc-0000-0000-0000-000000000003';
do $$
declare t uuid := current_setting('test.team')::uuid;
begin
  assert not exists (select 1 from public.teams), 'outsider reads the team';
  assert not exists (select 1 from public.team_members), 'outsider reads the members';
  assert not exists (select 1 from public.team_items), 'outsider reads the records';
  assert not exists (select 1 from public.team_plays), 'outsider reads the marks';
  assert not public.is_team_member(t), 'outsider is a member';
  assert not public.can_read_team_image('aaaaaaaa-0000-0000-0000-000000000001/images/k1.jpg'), 'outsider reads a picture';
  assert (select count(*) from storage.objects where name like 'aaaaaaaa%') = 0, 'outsider sees a file';
  begin
    insert into public.team_items (team_id, type, data) values (t, 'fact', '{"text":"x"}');
    raise exception 'FAIL: outsider added a record';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.team_members (team_id, user_id) values (t, 'cccccccc-0000-0000-0000-000000000003');
    raise exception 'FAIL: outsider joined';
  exception when insufficient_privilege then null;
  end;
  delete from public.team_items;
  update public.team_items set data = '{"text":"x"}';
end $$;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
do $$ begin
  assert (select count(*) from public.team_items) = 3, 'outsider deleted or the decline went wrong';
  assert (select count(*) from public.team_members) = 2, 'S still in the team';
end $$;

-- ---------- R leaves: R's records stay, R's marks go ----------
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
delete from public.team_members where user_id = 'bbbbbbbb-0000-0000-0000-000000000002';
do $$ begin
  assert not exists (select 1 from public.team_items), 'R reads after leaving';
end $$;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
do $$ begin
  assert exists (select 1 from public.team_items where author = 'bbbbbbbb-0000-0000-0000-000000000002'), 'R''s records left with R';
  assert not exists (select 1 from public.team_plays where user_id = 'bbbbbbbb-0000-0000-0000-000000000002'), 'R''s marks stayed';
  assert exists (select 1 from public.team_plays where user_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 'K''s mark went';
end $$;

-- ---------- Limits: requests (3 a day) ----------
set request.jwt.claim.sub = 'cccccccc-0000-0000-0000-000000000003';
insert into public.team_requests (id, name) values ('22222222-0000-0000-0000-000000000002', 'Birinci');
set request.jwt.claim.sub = 'dddddddd-0000-0000-0000-000000000004';
update public.team_requests set status = 'declined' where id = '22222222-0000-0000-0000-000000000002';
set request.jwt.claim.sub = 'cccccccc-0000-0000-0000-000000000003';
insert into public.team_requests (id, name) values ('22222222-0000-0000-0000-000000000003', 'İkinci');
set request.jwt.claim.sub = 'dddddddd-0000-0000-0000-000000000004';
update public.team_requests set status = 'declined' where id = '22222222-0000-0000-0000-000000000003';
do $$ begin
  assert (select team_id from public.team_requests where id = '22222222-0000-0000-0000-000000000003') is null, 'a declined request made a team';
end $$;
set request.jwt.claim.sub = 'cccccccc-0000-0000-0000-000000000003';
insert into public.team_requests (name) values ('Üçüncü');
set request.jwt.claim.sub = 'dddddddd-0000-0000-0000-000000000004';
update public.team_requests set status = 'declined' where requester = 'cccccccc-0000-0000-0000-000000000003' and status = 'pending';
set request.jwt.claim.sub = 'cccccccc-0000-0000-0000-000000000003';
do $$ begin
  begin
    insert into public.team_requests (name) values ('Dördüncü');
    raise exception 'FAIL: 4 requests a day';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
end $$;

-- ---------- Limits: 30 members ----------
reset role;
insert into auth.users (id, email, raw_user_meta_data)
  select ('eeeeeeee-0000-0000-0000-0000000000' || lpad(g::text, 2, '0'))::uuid, 'u' || g || '@example.com', jsonb_build_object('username', 'uzv' || lpad(g::text, 2, '0'))
  from generate_series(1, 31) g;
alter table public.team_members disable trigger user;
insert into public.team_members (team_id, user_id, role, status)
  select current_setting('test.team')::uuid, ('eeeeeeee-0000-0000-0000-0000000000' || lpad(g::text, 2, '0'))::uuid, 'member', 'active'
  from generate_series(1, 28) g;   -- with K: 29
alter table public.team_members enable trigger user;
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into public.team_members (team_id, user_id) values (current_setting('test.team')::uuid, 'eeeeeeee-0000-0000-0000-000000000029');
insert into public.team_members (team_id, user_id) values (current_setting('test.team')::uuid, 'eeeeeeee-0000-0000-0000-000000000030');
set request.jwt.claim.sub = 'eeeeeeee-0000-0000-0000-000000000029';
update public.team_members set status = 'active' where user_id = 'eeeeeeee-0000-0000-0000-000000000029';   -- 30
set request.jwt.claim.sub = 'eeeeeeee-0000-0000-0000-000000000030';
do $$ begin
  begin
    update public.team_members set status = 'active' where user_id = 'eeeeeeee-0000-0000-0000-000000000030';
    raise exception 'FAIL: 31st member accepted';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
end $$;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
do $$ begin
  begin
    insert into public.team_members (team_id, user_id) values (current_setting('test.team')::uuid, 'eeeeeeee-0000-0000-0000-000000000031');
    raise exception 'FAIL: invited into a full team';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
  -- The captain removes a member and cancels an invitation.
  delete from public.team_members where user_id in ('eeeeeeee-0000-0000-0000-000000000001', 'eeeeeeee-0000-0000-0000-000000000030');
  assert (select count(*) from public.team_members) = 29, 'captain could not remove: ' || (select count(*) from public.team_members);
end $$;

-- ---------- Limits: 300 new records a day per member (deleting does not lift it) ----------
reset role;
insert into public.team_item_log (author, at)
  select 'aaaaaaaa-0000-0000-0000-000000000001', now() from generate_series(1, 297);   -- with the 2 above and 1 below: 300
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into public.team_items (id, team_id, type, data) values ('33333333-0000-0000-0000-000000000009', current_setting('test.team')::uuid, 'fact', '{"text":"300-cü"}');
delete from public.team_items where id = '33333333-0000-0000-0000-000000000009';
do $$ begin
  begin
    insert into public.team_items (team_id, type, data) values (current_setting('test.team')::uuid, 'fact', '{"text":"301-ci"}');
    raise exception 'FAIL: daily limit passed';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
end $$;

-- ---------- Limits: 5000 records a team ----------
reset role;
truncate public.team_item_log;
alter table public.team_items disable trigger user;
insert into public.team_items (team_id, author, type, data)
  select current_setting('test.team')::uuid, 'aaaaaaaa-0000-0000-0000-000000000001', 'fact', jsonb_build_object('text', 'n' || g, 'type', 'fact')
  from generate_series(1, 4999 - (select count(*) from public.team_items)) g;
alter table public.team_items enable trigger user;
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into public.team_items (team_id, type, data) values (current_setting('test.team')::uuid, 'fact', '{"text":"5000-ci"}');
do $$ begin
  begin
    insert into public.team_items (team_id, type, data) values (current_setting('test.team')::uuid, 'fact', '{"text":"5001-ci"}');
    raise exception 'FAIL: 5001 records in a team';
  exception when program_limit_exceeded then null;
  end;
end $$;

-- ---------- The captain's account goes: the team goes with it (no "captain cannot leave") ----------
reset role;
delete from auth.users where id = 'aaaaaaaa-0000-0000-0000-000000000001';
do $$ begin
  assert not exists (select 1 from public.teams), 'team kept after the captain''s account was deleted';
  assert not exists (select 1 from public.team_members), 'members kept';
  assert not exists (select 1 from public.team_items), 'records kept';
end $$;
-- The admin's account goes: the decisions stay, decided_by becomes empty.
delete from auth.users where id = 'dddddddd-0000-0000-0000-000000000004';
do $$ begin
  assert not exists (select 1 from public.app_admins), 'admin row kept';
  assert (select count(*) from public.team_requests where decided_by is null and status <> 'pending') = 3, 'decisions lost with the admin';
end $$;
select 'KOMANDA TESTLƏRİ KEÇDİ';
