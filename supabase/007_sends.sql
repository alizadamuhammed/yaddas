-- Yaddaş dəftəri (online): 007 — dosta göndər, Gələnlər, "Sına".
-- 006_hardening.sql-dən sonra Supabase SQL Editor-a bütövlükdə yapışdırın. Təkrar işlətmək təhlükəsizdir.
--
-- One row per (record, recipient): a COPY of the record, made when it is sent (data goes through
-- items_public_data, the feed's whitelist), so the sender may edit or delete the original later.
--   sender      sends to a friend; may delete own rows (withdraw while pending, clear later)
--   recipient   answers once: pending -> accepted | declined; for a quiz also says knew | missed;
--               may delete rows already answered
-- Nobody else sees the row. Ending a friendship removes what is still pending between the two.
-- The recipient may read the pictures of a pending send (to copy them into their own files).

do $$ begin
  if to_regclass('public.item_usage') is null then
    raise exception 'Əvvəl 006_hardening.sql işlədin (007 onun items_public_data funksiyasından istifadə edir).';
  end if;
end $$;

create table if not exists public.sends (
  id          uuid primary key default gen_random_uuid(),
  sender      uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  recipient   uuid not null references public.profiles (id) on delete cascade,
  batch       uuid,                           -- several records sent together
  type        text not null,
  data        jsonb not null,
  message     text,
  quiz        boolean not null default false,
  status      text not null default 'pending',
  result      text,
  created_at  timestamptz not null default now(),
  answered_at timestamptz
);
alter table public.sends drop constraint if exists sends_not_self;
alter table public.sends add constraint sends_not_self check (sender <> recipient);
alter table public.sends drop constraint if exists sends_type;
alter table public.sends add constraint sends_type check (type in ('fact', 'quote', 'question'));
alter table public.sends drop constraint if exists sends_status;
alter table public.sends add constraint sends_status check (status in ('pending', 'accepted', 'declined'));
alter table public.sends drop constraint if exists sends_result;
alter table public.sends add constraint sends_result check (result is null or (quiz and result in ('knew', 'missed')));
alter table public.sends drop constraint if exists sends_message;
alter table public.sends add constraint sends_message check (message is null or char_length(message) <= 300);
create index if not exists sends_recipient_idx on public.sends (recipient, status, created_at desc);
create index if not exists sends_sender_idx on public.sends (sender, created_at desc);

-- Every send is logged: deleting rows does not lift the daily limit.
create table if not exists public.send_log (
  sender uuid not null,
  at     timestamptz not null default now()
);
create index if not exists send_log_idx on public.send_log (sender, at);
alter table public.send_log enable row level security;   -- no policy: nobody reads it through the API
revoke all on public.send_log from anon, authenticated;

-- ---------- Insert: a clean copy, friends only, limits ----------
create or replace function public.sends_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  me  uuid := (select auth.uid());
  lim jsonb := public.limits();
begin
  if me is null or new.sender is distinct from me then
    raise exception 'new row violates row-level security policy for table "sends"' using errcode = '42501';
  end if;
  if not public.are_friends(new.sender, new.recipient) then
    raise exception 'new row violates row-level security policy for table "sends"' using errcode = '42501';
  end if;
  if jsonb_typeof(new.data) is distinct from 'object' then
    raise exception 'send data must be an object' using errcode = '22023';
  end if;
  new.data := public.items_public_data(new.data) || jsonb_build_object('type', new.type);
  if octet_length(new.data::text) > (lim ->> 'item_bytes')::int then
    raise exception 'send too large' using errcode = '54000';
  end if;
  if jsonb_array_length(new.data -> 'images') > (lim ->> 'item_images')::int then
    raise exception 'too many images' using errcode = '54000';
  end if;
  new.message := nullif(btrim(new.message), '');
  new.status := 'pending';
  new.result := null;
  new.answered_at := null;
  new.created_at := now();

  -- At most 200 sends a day (one lock per sender, so parallel inserts cannot pass it together).
  perform pg_advisory_xact_lock(hashtext('sends:' || me::text));
  if (select count(*) from public.send_log l where l.sender = me and l.at > now() - interval '1 day') >= 200 then
    raise exception 'too many sends today' using errcode = 'P0001', hint = 'send_daily_limit';
  end if;
  insert into public.send_log (sender) values (me);
  delete from public.send_log l where l.sender = me and l.at < now() - interval '2 days';
  -- Answered rows of this sender are kept 30 days.
  delete from public.sends s where s.sender = me and s.status <> 'pending' and s.answered_at < now() - interval '30 days';
  return new;
end;
$$;
revoke execute on function public.sends_before_insert() from public, anon, authenticated;
drop trigger if exists sends_before_insert on public.sends;
create trigger sends_before_insert
  before insert on public.sends
  for each row execute function public.sends_before_insert();

-- ---------- Update: only the recipient's answer, once ----------
create or replace function public.sends_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.id, new.sender, new.recipient, new.batch, new.type, new.data, new.message, new.quiz, new.created_at)
     is distinct from (old.id, old.sender, old.recipient, old.batch, old.type, old.data, old.message, old.quiz, old.created_at) then
    raise exception 'only status and result can change' using errcode = '42501';
  end if;
  if new.status is distinct from old.status then
    if old.status <> 'pending' or new.status not in ('accepted', 'declined') then
      raise exception 'already answered' using errcode = 'P0001';
    end if;
    new.answered_at := now();
  else
    new.answered_at := old.answered_at;
  end if;
  if new.result is distinct from old.result and (old.result is not null or old.status <> 'pending') then
    raise exception 'quiz already answered' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function public.sends_before_update() from public, anon, authenticated;
drop trigger if exists sends_before_update on public.sends;
create trigger sends_before_update
  before update on public.sends
  for each row execute function public.sends_before_update();

-- ---------- RLS ----------
alter table public.sends enable row level security;
revoke all on public.sends from anon, authenticated;
grant select, delete on public.sends to authenticated;
grant insert (id, recipient, batch, type, data, message, quiz) on public.sends to authenticated;
grant update (status, result) on public.sends to authenticated;

drop policy if exists "sends: both sides read" on public.sends;
create policy "sends: both sides read" on public.sends
  for select to authenticated
  using ((select auth.uid()) in (sender, recipient));

drop policy if exists "sends: sender sends to a friend" on public.sends;
create policy "sends: sender sends to a friend" on public.sends
  for insert to authenticated
  with check (sender = (select auth.uid()) and public.are_friends(sender, recipient));

drop policy if exists "sends: recipient answers" on public.sends;
create policy "sends: recipient answers" on public.sends
  for update to authenticated
  using (recipient = (select auth.uid()))
  with check (recipient = (select auth.uid()));

drop policy if exists "sends: sender or answered recipient deletes" on public.sends;
create policy "sends: sender or answered recipient deletes" on public.sends
  for delete to authenticated
  using (sender = (select auth.uid()) or (recipient = (select auth.uid()) and status <> 'pending'));

-- ---------- Ending a friendship: what is still pending between the two goes ----------
create or replace function public.sends_friendship_gone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'accepted' then
    delete from public.sends s
      where s.status = 'pending'
        and ((s.sender = old.requester and s.recipient = old.addressee) or (s.sender = old.addressee and s.recipient = old.requester));
  end if;
  return null;
end;
$$;
revoke execute on function public.sends_friendship_gone() from public, anon, authenticated;
drop trigger if exists sends_friendship_gone on public.friendships;
create trigger sends_friendship_gone
  after delete on public.friendships
  for each row execute function public.sends_friendship_gone();

-- ---------- Pictures of a pending send ----------
-- security invoker: looked up through the reader's own RLS on sends (only rows sent to them).
create or replace function public.can_read_sent_image(object_name text)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/images/[^/.][^/]*$'
    and exists (
      select 1 from public.sends s
      where s.recipient = (select auth.uid()) and s.status = 'pending'
        and s.sender = split_part(object_name, '/', 1)::uuid
        and (s.data -> 'images') ? substr(object_name, 38)
    );
$$;
revoke execute on function public.can_read_sent_image(text) from public, anon;
grant execute on function public.can_read_sent_image(text) to authenticated;

drop policy if exists "images: pictures sent to me" on storage.objects;
create policy "images: pictures sent to me" on storage.objects
  for select to authenticated
  using (bucket_id = 'images' and public.can_read_sent_image(name));
