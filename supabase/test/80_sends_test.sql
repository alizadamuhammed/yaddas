-- 007 checks: sending only to friends and only in my name, a whitelisted copy, one answer by the
-- recipient, quiz result, deletes, ending a friendship, pictures of a pending send, daily limit.
-- Run after 007_sends.sql. LOCAL ONLY: never on the real project.
\set ON_ERROR_STOP 1
-- QORUYUCU: real Supabase layihəsində bu fayl dərhal dayanır (orada supabase_admin rolu var).
do $$ begin
  if exists (select 1 from pg_roles where rolname in ('supabase_admin', 'supabase_auth_admin', 'authenticator')) then
    raise exception 'Bu fayl yalnız lokal test üçündür. Real Supabase-də İŞLƏTMƏYİN: bütün istifadəçiləri silir (truncate auth.users).';
  end if;
end $$;
truncate auth.users cascade;
truncate public.send_log, public.friend_declines, storage.objects;
insert into auth.users (id, email, raw_user_meta_data) values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'a@example.com', '{"username":"aysel"}'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'b@example.com', '{"username":"bahruz"}'),
  ('cccccccc-0000-0000-0000-000000000003', 'c@example.com', '{"username":"cavid"}');
insert into storage.objects (bucket_id, name, metadata) values
  ('images', 'aaaaaaaa-0000-0000-0000-000000000001/images/p1.jpg', '{"size":10}'),
  ('images', 'aaaaaaaa-0000-0000-0000-000000000001/images/other.jpg', '{"size":10}');

set role authenticated;
-- A and B are friends; C is not anyone's friend.
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into public.friendships (addressee) values ('bbbbbbbb-0000-0000-0000-000000000002');
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
update public.friendships set status = 'accepted' where requester = 'aaaaaaaa-0000-0000-0000-000000000001';

-- ---------- A sends ----------
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into public.sends (id, recipient, type, data, message, quiz) values
  ('11111111-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000002', 'fact',
   '{"text":"Paytaxt Bakıdır","answer":"Bakı","note":"ŞƏXSİ","srs":{"due":1},"star":true,"tags":["coğrafiya"],"images":["images/p1.jpg","../x"]}',
   '  Xəmsədə gəldi  ', true),
  ('11111111-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000002', 'quote', '{"text":"Material"}', null, false);
do $$
declare d jsonb;
begin
  d := (select data from public.sends where id = '11111111-0000-0000-0000-000000000001');
  assert not (d ?| array['note', 'srs', 'star']), 'personal fields were sent: ' || d::text;
  assert d -> 'images' = '["images/p1.jpg"]'::jsonb, 'images not cleaned: ' || (d -> 'images')::text;
  assert d ->> 'type' = 'fact', 'type not set';
  assert (select message from public.sends where id = '11111111-0000-0000-0000-000000000001') = 'Xəmsədə gəldi', 'message not trimmed';
  -- To a stranger: no.
  begin
    insert into public.sends (recipient, type, data) values ('cccccccc-0000-0000-0000-000000000003', 'fact', '{"text":"x"}');
    raise exception 'FAIL: sent to a stranger';
  exception when insufficient_privilege then null;
  end;
  -- In someone else's name: no (the column is not granted).
  begin
    insert into public.sends (sender, recipient, type, data) values ('bbbbbbbb-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'fact', '{"text":"x"}');
    raise exception 'FAIL: sent in another name';
  exception when insufficient_privilege then null;
  end;
  -- Already answered on insert: ignored.
  begin
    insert into public.sends (recipient, type, data, status) values ('bbbbbbbb-0000-0000-0000-000000000002', 'fact', '{"text":"x"}', 'accepted');
    raise exception 'FAIL: wrote status on insert';
  exception when insufficient_privilege then null;
  end;
  -- The sender cannot answer for the recipient (no rows match the update policy).
  update public.sends set status = 'accepted' where id = '11111111-0000-0000-0000-000000000002';
  assert (select status from public.sends where id = '11111111-0000-0000-0000-000000000002') = 'pending', 'sender accepted';
end $$;

-- ---------- C sees nothing, reads no picture ----------
set request.jwt.claim.sub = 'cccccccc-0000-0000-0000-000000000003';
do $$ begin
  assert not exists (select 1 from public.sends), 'stranger reads sends';
  assert not public.can_read_sent_image('aaaaaaaa-0000-0000-0000-000000000001/images/p1.jpg'), 'stranger reads the picture';
end $$;

-- ---------- B answers ----------
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
do $$ begin
  assert (select count(*) from public.sends) = 2, 'recipient sees ' || (select count(*) from public.sends);
  assert public.can_read_sent_image('aaaaaaaa-0000-0000-0000-000000000001/images/p1.jpg'), 'recipient cannot read the sent picture';
  assert not public.can_read_sent_image('aaaaaaaa-0000-0000-0000-000000000001/images/other.jpg'), 'recipient reads a picture not sent';
  assert (select count(*) from storage.objects where name like 'aaaaaaaa%') = 1, 'storage policy: ' || (select count(*) from storage.objects where name like 'aaaaaaaa%');
  -- Data cannot change (not granted).
  begin
    update public.sends set data = '{"text":"saxta"}' where id = '11111111-0000-0000-0000-000000000001';
    raise exception 'FAIL: recipient changed data';
  exception when insufficient_privilege then null;
  end;
  -- Result on a non-quiz: no.
  begin
    update public.sends set result = 'knew' where id = '11111111-0000-0000-0000-000000000002';
    raise exception 'FAIL: result on a non-quiz';
  exception when check_violation then null;
  end;
  -- Pending rows cannot be deleted by the recipient (decline instead).
  delete from public.sends where id = '11111111-0000-0000-0000-000000000002';
  assert exists (select 1 from public.sends where id = '11111111-0000-0000-0000-000000000002'), 'recipient deleted a pending send';
  update public.sends set result = 'missed', status = 'accepted' where id = '11111111-0000-0000-0000-000000000001';
  assert (select answered_at from public.sends where id = '11111111-0000-0000-0000-000000000001') is not null, 'answered_at not set';
  -- Once only.
  begin
    update public.sends set status = 'declined' where id = '11111111-0000-0000-0000-000000000001';
    raise exception 'FAIL: answered twice';
  exception when raise_exception then null;
  end;
  begin
    update public.sends set result = 'knew' where id = '11111111-0000-0000-0000-000000000001';
    raise exception 'FAIL: quiz answered twice';
  exception when raise_exception then null;
  end;
  -- After accepting, the picture is no longer readable through the send.
  assert not public.can_read_sent_image('aaaaaaaa-0000-0000-0000-000000000001/images/p1.jpg'), 'picture readable after answer';
  update public.sends set status = 'declined' where id = '11111111-0000-0000-0000-000000000002';
  delete from public.sends where id = '11111111-0000-0000-0000-000000000002';
  assert not exists (select 1 from public.sends where id = '11111111-0000-0000-0000-000000000002'), 'recipient cannot clear an answered send';
end $$;

-- ---------- A sees the answer; ending the friendship removes what is pending ----------
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
do $$ begin
  assert (select status || '/' || result from public.sends where id = '11111111-0000-0000-0000-000000000001') = 'accepted/missed', 'sender does not see the answer';
end $$;
insert into public.sends (id, recipient, type, data) values
  ('11111111-0000-0000-0000-000000000003', 'bbbbbbbb-0000-0000-0000-000000000002', 'fact', '{"text":"gözləyir"}');
delete from public.friendships where requester = 'aaaaaaaa-0000-0000-0000-000000000001';
do $$ begin
  assert not exists (select 1 from public.sends where id = '11111111-0000-0000-0000-000000000003'), 'pending send kept after the friendship ended';
  assert exists (select 1 from public.sends where id = '11111111-0000-0000-0000-000000000001'), 'answered send removed with the friendship';
end $$;

-- ---------- Daily limit (200), counted even after deleting ----------
insert into public.friendships (addressee) values ('bbbbbbbb-0000-0000-0000-000000000002');
set request.jwt.claim.sub = 'bbbbbbbb-0000-0000-0000-000000000002';
update public.friendships set status = 'accepted' where requester = 'aaaaaaaa-0000-0000-0000-000000000001';
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
insert into public.sends (recipient, type, data)
  select 'bbbbbbbb-0000-0000-0000-000000000002', 'fact', jsonb_build_object('text', 'n' || g) from generate_series(1, 197) g;
delete from public.sends where sender = 'aaaaaaaa-0000-0000-0000-000000000001';
do $$ begin
  begin
    insert into public.sends (recipient, type, data) values ('bbbbbbbb-0000-0000-0000-000000000002', 'fact', '{"text":"201"}');
    raise exception 'FAIL: daily limit passed';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
  end;
end $$;
reset role;
select 'GÖNDƏRMƏ TESTLƏRİ KEÇDİ';
