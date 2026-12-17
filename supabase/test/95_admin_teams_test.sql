-- 009 checks: the admin reads every team (row, members, records, marks, pictures) and changes nothing;
-- an outsider still reads nothing. Run after 009_admin_teams.sql. LOCAL ONLY: never on the real project.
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
  ('cccccccc-0000-0000-0000-000000000003', 's@example.com', '{"username":"samir"}'),
  ('dddddddd-0000-0000-0000-000000000004', 'm@example.com', '{"username":"muha"}');
insert into public.app_admins (user_id) values ('dddddddd-0000-0000-0000-000000000004');
insert into storage.objects (bucket_id, name, metadata) values
  ('images', 'aaaaaaaa-0000-0000-0000-000000000001/images/k1.jpg', '{"size":10}');

set role authenticated;
-- K asks, muha approves, K writes a fact with a picture and marks a question.
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into public.team_requests (id, name) values ('22222222-0000-0000-0000-000000000001', 'Bilicilər');
set request.jwt.claim.sub = 'dddddddd-0000-0000-0000-000000000004';
update public.team_requests set status = 'approved' where id = '22222222-0000-0000-0000-000000000001';
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into public.team_items (id, team_id, type, data)
  select '33333333-0000-0000-0000-000000000001', id, 'fact', '{"text":"Paytaxt Bakıdır","images":["images/k1.jpg"]}' from public.teams;
insert into public.team_items (id, team_id, type, data)
  select '33333333-0000-0000-0000-000000000002', id, 'question', '{"text":"Sual","answer":"Cavab"}' from public.teams;
insert into public.team_plays (team_id, item_id) select team_id, id from public.team_items where type = 'question';

-- ---------- An outsider: nothing ----------
set request.jwt.claim.sub = 'cccccccc-0000-0000-0000-000000000003';
do $$ begin
  assert not exists (select 1 from public.teams), 'outsider reads teams';
  assert not exists (select 1 from public.team_members), 'outsider reads members';
  assert not exists (select 1 from public.team_items), 'outsider reads records';
  assert not exists (select 1 from public.team_plays), 'outsider reads marks';
  assert not public.can_read_team_image('aaaaaaaa-0000-0000-0000-000000000001/images/k1.jpg'), 'outsider reads the picture';
end $$;

-- ---------- The admin: reads everything, writes nothing ----------
set request.jwt.claim.sub = 'dddddddd-0000-0000-0000-000000000004';
do $$
declare t uuid := (select id from public.teams);
begin
  assert t is not null, 'admin does not see the team';
  assert (select count(*) from public.team_members) = 1, 'admin does not see the members';
  assert (select count(*) from public.team_items) = 2, 'admin does not see the records';
  assert (select count(*) from public.team_plays) = 1, 'admin does not see the marks';
  assert public.can_read_team_image('aaaaaaaa-0000-0000-0000-000000000001/images/k1.jpg'), 'admin cannot read the picture';
  assert (select count(*) from storage.objects where name like 'aaaaaaaa%') = 1, 'storage policy hides the picture from the admin';
  begin
    insert into public.team_items (team_id, type, data) values (t, 'fact', '{"text":"admin"}');
    raise exception 'FAIL: admin added a record';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.team_plays (team_id, item_id) values (t, '33333333-0000-0000-0000-000000000002');
    raise exception 'FAIL: admin marked a question';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.team_members (team_id, user_id) values (t, 'cccccccc-0000-0000-0000-000000000003');
    raise exception 'FAIL: admin invited into a team he is not in';
  exception when insufficient_privilege then null;
  end;
  update public.team_items set data = '{"text":"dəyişdi"}' where id = '33333333-0000-0000-0000-000000000001';
  delete from public.team_items;
  delete from public.team_members;
  delete from public.team_plays;
end $$;
reset role;
do $$ begin
  assert (select data ->> 'text' from public.team_items where id = '33333333-0000-0000-0000-000000000001') = 'Paytaxt Bakıdır', 'admin changed a record';
  assert (select count(*) from public.team_items) = 2, 'admin deleted records';
  assert (select count(*) from public.team_members) = 1, 'admin removed a member';
  assert (select count(*) from public.team_plays) = 1, 'admin removed a mark';
end $$;
select 'ADMİN BAXIŞI TESTLƏRİ KEÇDİ';
