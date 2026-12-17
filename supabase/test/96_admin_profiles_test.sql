-- 010 checks: the admin lists every profile and reads each user's facts (private ones too, no other types);
-- anyone else gets 42501; the admin's own items still show only his records. Run after 010_admin_profiles.sql.
-- LOCAL ONLY: never on the real project.
\set ON_ERROR_STOP 1
-- QORUYUCU: real Supabase layihəsində bu fayl dərhal dayanır (orada supabase_admin rolu var).
do $$ begin
  if exists (select 1 from pg_roles where rolname in ('supabase_admin', 'supabase_auth_admin', 'authenticator')) then
    raise exception 'Bu fayl yalnız lokal test üçündür. Real Supabase-də İŞLƏTMƏYİN: bütün istifadəçiləri silir (truncate auth.users).';
  end if;
end $$;
reset role;
truncate auth.users cascade;
insert into auth.users (id, email, raw_user_meta_data) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'k@example.com', '{"username":"kerim"}'),
  ('cccccccc-0000-0000-0000-000000000003', 's@example.com', '{"username":"samir"}'),
  ('dddddddd-0000-0000-0000-000000000004', 'm@example.com', '{"username":"muha"}');
insert into public.app_admins (user_id) values ('dddddddd-0000-0000-0000-000000000004');

set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into public.items (id, type, data, updated) values
  ('f1', 'fact', '{"id":"f1","type":"fact","text":"Gizli fakt","answer":"Cavab"}', 1),
  ('f2', 'fact', '{"id":"f2","type":"fact","text":"Açıq fakt","visibility":"public"}', 2),
  ('q1', 'question', '{"id":"q1","type":"question","qtype":"nhn","text":"Sual"}', 3),
  ('m1', 'quote', '{"id":"m1","type":"quote","text":"Material"}', 4),
  ('f3', 'fact', '{"id":"f3","type":"fact","text":"Silinəcək"}', 5);
update public.items set deleted = true, data = '{"id":"f3","type":"fact","deleted":true}', updated = 6 where id = 'f3';

-- ---------- Not the admin: refused ----------
set request.jwt.claim.sub = 'cccccccc-0000-0000-0000-000000000003';
do $$ begin
  begin
    perform public.admin_profiles('');
    raise exception 'FAIL: a user lists profiles';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.admin_user_facts('aaaaaaaa-0000-0000-0000-000000000001');
    raise exception 'FAIL: a user reads another user''s facts';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
set role anon;
do $$ begin
  begin
    perform public.admin_user_facts('aaaaaaaa-0000-0000-0000-000000000001');
    raise exception 'FAIL: anon reads facts';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
set role authenticated;

-- ---------- The admin ----------
set request.jwt.claim.sub = 'dddddddd-0000-0000-0000-000000000004';
do $$ begin
  assert (select count(*) from public.admin_profiles('')) = 3, 'admin does not list everyone';
  assert (select string_agg(username, ',') from public.admin_profiles('KER')) = 'kerim', 'search by username';
  assert (select count(*) from public.admin_profiles('%')) = 0, '% is a letter, not a wildcard';
  assert (select facts from public.admin_profiles('kerim')) = 2, 'fact count: live facts only';
  assert (select string_agg(id, ',' order by id) from public.admin_user_facts('aaaaaaaa-0000-0000-0000-000000000001')) = 'f1,f2',
    'facts: ' || coalesce((select string_agg(id, ',' order by id) from public.admin_user_facts('aaaaaaaa-0000-0000-0000-000000000001')), '-');
  assert (select data ->> 'answer' from public.admin_user_facts('aaaaaaaa-0000-0000-0000-000000000001') where id = 'f1') = 'Cavab',
    'the whole record, private one too';
  -- His own sync reads public.items: still only his records.
  assert not exists (select 1 from public.items where owner <> 'dddddddd-0000-0000-0000-000000000004'), 'admin sync would pull others';
end $$;

reset role;
select 'ADMİN PROFİL TESTLƏRİ KEÇDİ' as result;
