-- 011 checks: a team has a fact (by its text) once; a fact goes to the same friend once
-- (pending / accepted: never again; declined: again after 7 days; withdrawn: again). Run after 011_no_duplicates.sql.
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
truncate public.team_item_log, public.send_log;
insert into auth.users (id, email, raw_user_meta_data) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'k@example.com', '{"username":"kerim"}'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'b@example.com', '{"username":"bahruz"}'),
  ('cccccccc-0000-0000-0000-000000000003', 's@example.com', '{"username":"samir"}'),
  ('dddddddd-0000-0000-0000-000000000004', 'm@example.com', '{"username":"muha"}');
insert into public.app_admins (user_id) values ('dddddddd-0000-0000-0000-000000000004');

-- ====================================================================================
-- Team: K is the captain, B a member
-- ====================================================================================
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into public.team_requests (id, name) values ('22222222-0000-0000-0000-000000000001', 'Bilicilər');
set request.jwt.claim.sub = 'dddddddd-0000-0000-0000-000000000004';
update public.team_requests set status = 'approved' where id = '22222222-0000-0000-0000-000000000001';
reset role;
do $$ begin perform set_config('test.team', (select team_id::text from public.team_requests where id = '22222222-0000-0000-0000-000000000001'), false); end $$;
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into public.team_members (team_id, user_id) values (current_setting('test.team')::uuid, 'bbbbbbbb-0000-0000-0000-000000000002');
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
update public.team_members set status = 'active' where user_id = 'bbbbbbbb-0000-0000-0000-000000000002';

set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into public.team_items (id, team_id, type, data) values
  ('33333333-0000-0000-0000-000000000001', current_setting('test.team')::uuid, 'fact', '{"text":"Paytaxt Bakıdır"}'),
  ('33333333-0000-0000-0000-000000000002', current_setting('test.team')::uuid, 'fact', '{"text":"Başqa fakt"}'),
  ('33333333-0000-0000-0000-000000000003', current_setting('test.team')::uuid, 'question', '{"text":"Paytaxt Bakıdır"}');

set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
do $$
declare t uuid := current_setting('test.team')::uuid;
begin
  -- Another member, other case and spaces: still the same fact.
  begin
    insert into public.team_items (team_id, type, data) values (t, 'fact', '{"text":"  PAYTAXT   BAKIDIR "}');
    raise exception 'FAIL: the same fact twice in a team';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
    assert sqlerrm like '%already in the team%', sqlerrm;
  end;
  -- Two equal facts in one insert: the second is refused (and the whole insert with it).
  begin
    insert into public.team_items (team_id, type, data) values (t, 'fact', '{"text":"Yeni"}'), (t, 'fact', '{"text":"yeni"}');
    raise exception 'FAIL: two equal facts in one insert';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
  assert not exists (select 1 from public.team_items where data ->> 'text' ilike 'yeni'), 'half of a refused insert stayed';
  -- A question with the same text is not a fact: allowed (it was inserted above).
  -- A new fact goes.
  insert into public.team_items (team_id, type, data) values (t, 'fact', '{"text":"Yeni"}');
  -- The pre-check: which of the texts the team has.
  assert (select string_agg(i::text, ',' order by i) from public.team_fact_dups(array[t], array['paytaxt bakıdır', 'Heç yoxdur', 'YENİ'])) = '1,3',
    'team_fact_dups: ' || coalesce((select string_agg(i::text, ',' order by i) from public.team_fact_dups(array[t], array['paytaxt bakıdır', 'Heç yoxdur', 'YENİ'])), '');
end $$;
-- Editing a fact into another one's text: refused; saving it unchanged: fine.
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
do $$ begin
  update public.team_items set data = '{"text":"Paytaxt Bakıdır","answer":"Bakı"}' where id = '33333333-0000-0000-0000-000000000001';
  begin
    update public.team_items set data = '{"text":"paytaxt bakıdır"}' where id = '33333333-0000-0000-0000-000000000002';
    raise exception 'FAIL: edited into a duplicate';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
end $$;
-- An outsider (not the admin: 009 lets the admin read teams) learns nothing from the pre-check.
set request.jwt.claim.sub = 'cccccccc-0000-0000-0000-000000000003';
do $$ begin
  assert not exists (select 1 from public.team_fact_dups(array[current_setting('test.team')::uuid], array['Paytaxt Bakıdır'])), 'outsider sees team facts';
end $$;

-- ====================================================================================
-- Sends: K and B are friends
-- ====================================================================================
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into public.friendships (addressee) values ('bbbbbbbb-0000-0000-0000-000000000002');
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
update public.friendships set status = 'accepted' where requester = 'aaaaaaaa-0000-0000-0000-000000000001';

set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into public.sends (id, recipient, type, data) values
  ('11111111-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002', 'fact', '{"text":"Qəbul ediləcək"}'),
  ('11111111-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000002', 'fact', '{"text":"Rədd ediləcək"}'),
  ('11111111-0000-0000-0000-000000000003', 'bbbbbbbb-0000-0000-0000-000000000002', 'fact', '{"text":"Geri çəkiləcək"}'),
  ('11111111-0000-0000-0000-000000000004', 'bbbbbbbb-0000-0000-0000-000000000002', 'quote', '{"text":"Material"}'),
  ('11111111-0000-0000-0000-000000000005', 'bbbbbbbb-0000-0000-0000-000000000002', 'quote', '{"text":"Material"}');   -- not a fact: no limit
do $$ begin
  -- Pending: not again.
  begin
    insert into public.sends (recipient, type, data) values ('bbbbbbbb-0000-0000-0000-000000000002', 'fact', '{"text":"qəbul  ediləcək"}');
    raise exception 'FAIL: a pending fact sent again';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
  assert (select string_agg(i || ':' || status, ',' order by i) from public.send_blocks(array['bbbbbbbb-0000-0000-0000-000000000002'::uuid], array['Qəbul ediləcək', 'Təzə', 'Rədd ediləcək']))
    = '1:pending,3:pending', 'send_blocks while pending';
end $$;

set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
update public.sends set status = 'accepted' where id = '11111111-0000-0000-0000-000000000001';
update public.sends set status = 'declined' where id = '11111111-0000-0000-0000-000000000002';
-- B clears the answered ones: K still may not send them again.
delete from public.sends where id in ('11111111-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000002');
do $$ begin
  assert not exists (select 1 from public.send_blocks(array['aaaaaaaa-0000-0000-0000-000000000001'::uuid], array['Qəbul ediləcək'])), 'B reads K''s marks';
end $$;

set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
do $$
declare u timestamptz;
begin
  begin
    insert into public.sends (recipient, type, data) values ('bbbbbbbb-0000-0000-0000-000000000002', 'fact', '{"text":"Qəbul ediləcək"}');
    raise exception 'FAIL: an accepted fact sent again';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
  begin
    insert into public.sends (recipient, type, data) values ('bbbbbbbb-0000-0000-0000-000000000002', 'fact', '{"text":"Rədd ediləcək"}');
    raise exception 'FAIL: a declined fact sent again within 7 days';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
  select until into u from public.send_blocks(array['bbbbbbbb-0000-0000-0000-000000000002'::uuid], array['Rədd ediləcək']);
  assert u > now() + interval '6 days' and u <= now() + interval '7 days', 'until: ' || u;
  -- Withdrawn while pending: may go again.
  delete from public.sends where id = '11111111-0000-0000-0000-000000000003';
  insert into public.sends (recipient, type, data) values ('bbbbbbbb-0000-0000-0000-000000000002', 'fact', '{"text":"Geri çəkiləcək"}');
end $$;

-- 8 days later the declined one may go again; the accepted one never.
reset role;
update public.send_marks set at = now() - interval '8 days';
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
do $$ begin
  insert into public.sends (recipient, type, data) values ('bbbbbbbb-0000-0000-0000-000000000002', 'fact', '{"text":"Rədd ediləcək"}');
  begin
    insert into public.sends (recipient, type, data) values ('bbbbbbbb-0000-0000-0000-000000000002', 'fact', '{"text":"Qəbul ediləcək"}');
    raise exception 'FAIL: an accepted fact sent again later';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
  -- Nobody reads the marks directly.
  begin
    perform 1 from public.send_marks;
    raise exception 'FAIL: send_marks readable';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
set role anon;
do $$ begin
  begin
    perform public.send_blocks(array[]::uuid[], array[]::text[]);
    raise exception 'FAIL: anon calls send_blocks';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
select 'TƏKRAR FAKT TESTLƏRİ KEÇDİ';
