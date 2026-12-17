-- Yaddaş dəftəri (online): 011 — eyni fakt iki dəfə olmasın.
-- 010_admin_profiles.sql-dən sonra Supabase SQL Editor-a bütövlükdə yapışdırın. Təkrar işlətmək təhlükəsizdir.
--
-- 1) Komanda: eyni mətnli fakt bir komandada iki dəfə yazılmır (kim yazırsa yazsın).
-- 2) Dosta göndər: bir fakt eyni dosta bir dəfə gedir.
--      gözləyir və ya qəbul edib  -> bir daha göndərmək olmur;
--      rədd edib                  -> 7 gündən sonra yenə göndərmək olar;
--      göndərən gözləyəni geri çəkib -> yenə göndərmək olar.
--    Bunu `send_marks` saxlayır: göndərmələr silinəndə (30 gün, "təmizlə") yaddaş itmir.
-- "Eyni mətn": baş-sondakı boşluqlar, böyük-kiçik hərf və artıq boşluqlar sayılmır; ı, i, I, İ eyni sayılır.

do $$ begin
  if to_regclass('public.sends') is null or to_regclass('public.team_items') is null then
    raise exception 'Əvvəl 007_sends.sql və 008_teams.sql işlədin.';
  end if;
end $$;

create or replace function public.fact_key(t text)
returns text
language sql
immutable
set search_path = ''
-- İ, I and ı count as i: lower() does not know the Azerbaijani letters ("BAKIDIR" -> "bakidir").
as $$ select nullif(lower(translate(regexp_replace(btrim(coalesce(t, '')), '\s+', ' ', 'g'), 'İIı', 'iii')), '') $$;
grant execute on function public.fact_key(text) to authenticated;

-- ====================================================================================
-- 1) Komanda
-- ====================================================================================
-- Runs after team_items_before_insert / _before_update (trigger names in order), so the data is
-- already cleaned and the team is locked for the insert (parallel inserts wait for each other).
create or replace function public.team_items_no_dup()
returns trigger
language plpgsql
security definer   -- sees every record of the team
set search_path = ''
as $$
declare k text := public.fact_key(new.data ->> 'text');
begin
  if new.type = 'fact' and k is not null and exists (
    select 1 from public.team_items i
    where i.team_id = new.team_id and i.type = 'fact' and i.id <> new.id and public.fact_key(i.data ->> 'text') = k
  ) then
    raise exception 'this fact is already in the team' using errcode = 'P0001', hint = 'team_dup';
  end if;
  return new;
end;
$$;
revoke execute on function public.team_items_no_dup() from public, anon, authenticated;
drop trigger if exists team_items_no_dup on public.team_items;
create trigger team_items_no_dup
  before insert or update on public.team_items
  for each row execute function public.team_items_no_dup();

-- Before sending several facts: which of them each team already has (i: 1-based place in p_texts).
-- security invoker: only teams whose records the caller can read.
create or replace function public.team_fact_dups(p_teams uuid[], p_texts text[])
returns table (team_id uuid, i int)
language sql
stable
security invoker
set search_path = ''
as $$
  select distinct t.id, x.i::int
  from unnest(p_teams) as t(id)
  cross join unnest(p_texts) with ordinality as x(txt, i)
  where public.fact_key(x.txt) is not null
    and exists (select 1 from public.team_items it
                where it.team_id = t.id and it.type = 'fact' and public.fact_key(it.data ->> 'text') = public.fact_key(x.txt))
$$;
revoke execute on function public.team_fact_dups(uuid[], text[]) from public, anon;
grant execute on function public.team_fact_dups(uuid[], text[]) to authenticated;

-- ====================================================================================
-- 2) Dosta göndər
-- ====================================================================================
create table if not exists public.send_marks (
  sender    uuid not null references public.profiles (id) on delete cascade,
  recipient uuid not null references public.profiles (id) on delete cascade,
  key       text not null,
  status    text not null,
  at        timestamptz not null default now(),
  primary key (sender, recipient, key)
);
alter table public.send_marks drop constraint if exists send_marks_status;
alter table public.send_marks add constraint send_marks_status check (status in ('pending', 'accepted', 'declined'));
alter table public.send_marks enable row level security;   -- no policy: read only through send_blocks()
revoke all on public.send_marks from anon, authenticated;

-- Sends made before 011: the newest of each (sender, recipient, fact).
insert into public.send_marks (sender, recipient, key, status, at)
select distinct on (s.sender, s.recipient, public.fact_key(s.data ->> 'text'))
  s.sender, s.recipient, public.fact_key(s.data ->> 'text'), s.status, coalesce(s.answered_at, s.created_at)
from public.sends s
where s.type = 'fact' and public.fact_key(s.data ->> 'text') is not null
order by s.sender, s.recipient, public.fact_key(s.data ->> 'text'), s.created_at desc
on conflict do nothing;

-- Why this fact cannot go to this friend now (null: it can).
create or replace function public.send_block(m public.send_marks)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when m.status in ('pending', 'accepted') then m.status
    when m.status = 'declined' and m.at > now() - interval '7 days' then 'declined'
  end
$$;
revoke execute on function public.send_block(public.send_marks) from public, anon, authenticated;

-- Runs after sends_before_insert (trigger names in order): sender checked, sender locked.
create or replace function public.sends_once()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  k text := public.fact_key(new.data ->> 'text');
  m public.send_marks;
begin
  if new.type <> 'fact' or k is null then return new; end if;
  select * into m from public.send_marks x where x.sender = new.sender and x.recipient = new.recipient and x.key = k;
  if found and public.send_block(m) is not null then
    raise exception 'this fact was already sent to this friend' using errcode = 'P0001', hint = 'send_once_' || public.send_block(m);
  end if;
  insert into public.send_marks (sender, recipient, key, status, at) values (new.sender, new.recipient, k, 'pending', now())
  on conflict (sender, recipient, key) do update set status = 'pending', at = now();
  return new;
end;
$$;
revoke execute on function public.sends_once() from public, anon, authenticated;
drop trigger if exists sends_once on public.sends;
create trigger sends_once
  before insert on public.sends
  for each row execute function public.sends_once();

-- The friend's answer is remembered.
create or replace function public.sends_mark_answer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare k text := public.fact_key(new.data ->> 'text');
begin
  if new.type = 'fact' and k is not null and new.status is distinct from old.status then
    insert into public.send_marks (sender, recipient, key, status, at) values (new.sender, new.recipient, k, new.status, now())
    on conflict (sender, recipient, key) do update set status = excluded.status, at = excluded.at;
  end if;
  return null;
end;
$$;
revoke execute on function public.sends_mark_answer() from public, anon, authenticated;
drop trigger if exists sends_mark_answer on public.sends;
create trigger sends_mark_answer
  after update on public.sends
  for each row execute function public.sends_mark_answer();

-- A pending send that goes (withdrawn, or the friendship ended) may be sent again.
-- Deleting an answered one (clearing the list) forgets nothing.
create or replace function public.sends_mark_gone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.type = 'fact' and old.status = 'pending' then
    delete from public.send_marks x
    where x.sender = old.sender and x.recipient = old.recipient and x.key = public.fact_key(old.data ->> 'text') and x.status = 'pending';
  end if;
  return null;
end;
$$;
revoke execute on function public.sends_mark_gone() from public, anon, authenticated;
drop trigger if exists sends_mark_gone on public.sends;
create trigger sends_mark_gone
  after delete on public.sends
  for each row execute function public.sends_mark_gone();

-- Before sending: what cannot go now (i: 1-based place in p_texts; until: when a declined one may go again).
create or replace function public.send_blocks(p_recipients uuid[], p_texts text[])
returns table (recipient uuid, i int, status text, until timestamptz)
language sql
stable
security definer   -- send_marks has no policy; only the caller's own rows are read
set search_path = ''
as $$
  select m.recipient, x.i::int, public.send_block(m),
         case when m.status = 'declined' then m.at + interval '7 days' end
  from unnest(p_texts) with ordinality as x(txt, i)
  join public.send_marks m
    on m.sender = (select auth.uid()) and m.recipient = any (p_recipients) and m.key = public.fact_key(x.txt)
  where public.send_block(m) is not null
$$;
revoke execute on function public.send_blocks(uuid[], text[]) from public, anon;
grant execute on function public.send_blocks(uuid[], text[]) to authenticated;
