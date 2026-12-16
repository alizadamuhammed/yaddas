-- Yaddaş dəftəri (online): 008 — komandalar.
-- 007_sends.sql-dən sonra Supabase SQL Editor-a bütövlükdə yapışdırın. Təkrar işlətmək təhlükəsizdir.
--
-- A team is opened only by the site's admin (app_admins: user ids, not names), on a request:
--   anyone          asks for a team (team_requests: 3 a day, 1 waiting at a time)
--   admin           approves or declines; approving makes the team and its captain at once
--   captain         invites by username; the invited user accepts or declines (nobody joins without saying yes);
--                   removes members and cancels invitations; deletes any record of the team
--   member          adds facts and questions (team_items: a whitelisted copy, like the feed and sends),
--                   edits and deletes own ones, marks questions "Oynadım" (team_plays: own marks only),
--                   leaves the team (own records stay, own marks go)
-- Nobody outside a team reads anything of it (records, members, marks); an invited user sees only
-- the team row and their own invitation. Members may read the pictures of their team's records.
-- At most 30 members, 5000 records a team, 300 new records a day per member.

do $$ begin
  if to_regclass('public.sends') is null then
    raise exception 'Əvvəl 007_sends.sql işlədin (008 ondan sonra gəlir).';
  end if;
end $$;

-- ====================================================================================
-- Admins
-- ====================================================================================
create table if not exists public.app_admins (
  user_id uuid primary key references public.profiles (id) on delete cascade
);
alter table public.app_admins enable row level security;   -- no policy: read only through is_admin()
revoke all on public.app_admins from anon, authenticated;

-- The owner of the site, by the id of the name he has now (a later rename changes nothing).
do $$
declare uid uuid := (select id from public.profiles where lower(username) = 'muha');
begin
  if uid is null then
    raise notice 'Diqqət: "muha" adlı istifadəçi tapılmadı, admin yazılmadı.';
  else
    insert into public.app_admins (user_id) values (uid) on conflict do nothing;
  end if;
end $$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.app_admins a where a.user_id = (select auth.uid()));
$$;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- ====================================================================================
-- Tables
-- ====================================================================================
create table if not exists public.teams (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  captain    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.teams drop constraint if exists teams_name;
alter table public.teams add constraint teams_name check (char_length(name) between 2 and 60 and name = btrim(name) and name !~ '[[:cntrl:]]');

create table if not exists public.team_requests (
  id         uuid primary key default gen_random_uuid(),
  requester  uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  name       text not null,
  status     text not null default 'pending',
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references public.profiles (id) on delete set null,
  team_id    uuid references public.teams (id) on delete set null
);
alter table public.team_requests drop constraint if exists team_requests_status;
alter table public.team_requests add constraint team_requests_status check (status in ('pending', 'approved', 'declined'));
alter table public.team_requests drop constraint if exists team_requests_name;
alter table public.team_requests add constraint team_requests_name check (char_length(name) between 2 and 60 and name = btrim(name) and name !~ '[[:cntrl:]]');
create index if not exists team_requests_requester_idx on public.team_requests (requester, created_at desc);
create index if not exists team_requests_pending_idx on public.team_requests (created_at) where status = 'pending';

create table if not exists public.team_members (
  team_id    uuid not null references public.teams (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  role       text not null default 'member',
  status     text not null default 'invited',
  invited_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  joined_at  timestamptz,
  primary key (team_id, user_id)
);
alter table public.team_members drop constraint if exists team_members_role;
alter table public.team_members add constraint team_members_role check (role in ('captain', 'member'));
alter table public.team_members drop constraint if exists team_members_status;
alter table public.team_members add constraint team_members_status check (status in ('invited', 'active'));
create index if not exists team_members_user_idx on public.team_members (user_id);

create table if not exists public.team_items (
  id         uuid primary key default gen_random_uuid(),
  team_id    uuid not null references public.teams (id) on delete cascade,
  author     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  type       text not null,
  data       jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, team_id)   -- for team_plays: a mark always points into the same team
);
alter table public.team_items drop constraint if exists team_items_type;
alter table public.team_items add constraint team_items_type check (type in ('fact', 'question'));
create index if not exists team_items_team_idx on public.team_items (team_id, created_at desc);
create index if not exists team_items_images_idx on public.team_items using gin ((data -> 'images'));

create table if not exists public.team_plays (
  team_id uuid not null,
  item_id uuid not null,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  at      timestamptz not null default now(),
  primary key (item_id, user_id),
  foreign key (item_id, team_id) references public.team_items (id, team_id) on delete cascade
);
create index if not exists team_plays_team_idx on public.team_plays (team_id);

-- Every new record is logged: deleting records does not lift the daily limit.
create table if not exists public.team_item_log (
  author uuid not null,
  at     timestamptz not null default now()
);
create index if not exists team_item_log_idx on public.team_item_log (author, at);
alter table public.team_item_log enable row level security;   -- no policy: nobody reads it through the API
revoke all on public.team_item_log from anon, authenticated;

-- ====================================================================================
-- Who is who (security definer: a policy runs as the reader, who may not see the rows asked about;
-- they answer only about the caller)
-- ====================================================================================
create or replace function public.is_team_member(t uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.team_members m
                 where m.team_id = t and m.user_id = (select auth.uid()) and m.status = 'active');
$$;
revoke execute on function public.is_team_member(uuid) from public, anon;
grant execute on function public.is_team_member(uuid) to authenticated;

create or replace function public.is_team_captain(t uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.team_members m
                 where m.team_id = t and m.user_id = (select auth.uid()) and m.status = 'active' and m.role = 'captain');
$$;
revoke execute on function public.is_team_captain(uuid) from public, anon;
grant execute on function public.is_team_captain(uuid) to authenticated;

-- Member or invited: may see the team's row (its name, its captain).
create or replace function public.is_team_invited_or_member(t uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.team_members m where m.team_id = t and m.user_id = (select auth.uid()));
$$;
revoke execute on function public.is_team_invited_or_member(uuid) from public, anon;
grant execute on function public.is_team_invited_or_member(uuid) to authenticated;

-- What a team record keeps: the feed's whitelist (no note, SRS, star, reviews...), its type,
-- and for a question its comment (part of a tournament question: "Şərh").
create or replace function public.team_item_data(d jsonb, t text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select (public.items_public_data(d) - 'id' - 'note')
    || jsonb_build_object('type', t)
    || case when t = 'question' and jsonb_typeof(d -> 'comment') = 'string' and d ->> 'comment' <> ''
         then jsonb_build_object('comment', d -> 'comment') else '{}'::jsonb end;
$$;
revoke execute on function public.team_item_data(jsonb, text) from public, anon;
grant execute on function public.team_item_data(jsonb, text) to authenticated;

-- ====================================================================================
-- Team requests
-- ====================================================================================
create or replace function public.team_requests_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare me uuid := (select auth.uid());
begin
  if me is null or new.requester is distinct from me then
    raise exception 'new row violates row-level security policy for table "team_requests"' using errcode = '42501';
  end if;
  new.name := btrim(regexp_replace(coalesce(new.name, ''), '\s+', ' ', 'g'));
  new.status := 'pending';
  new.created_at := now();
  new.decided_at := null;
  new.decided_by := null;
  new.team_id := null;
  perform pg_advisory_xact_lock(hashtext('team_requests:' || me::text));
  if exists (select 1 from public.team_requests r where r.requester = me and r.status = 'pending') then
    raise exception 'a team request is already waiting' using errcode = 'P0001', hint = 'team_request_pending';
  end if;
  if (select count(*) from public.team_requests r where r.requester = me and r.created_at > now() - interval '1 day') >= 3 then
    raise exception 'too many team requests today' using errcode = 'P0001', hint = 'team_request_daily';
  end if;
  return new;
end;
$$;
revoke execute on function public.team_requests_before_insert() from public, anon, authenticated;
drop trigger if exists team_requests_before_insert on public.team_requests;
create trigger team_requests_before_insert
  before insert on public.team_requests
  for each row execute function public.team_requests_before_insert();

-- Only the admin decides, once. Approving makes the team and its captain in the same step.
create or replace function public.team_requests_before_update()
returns trigger
language plpgsql
security definer   -- writes teams and team_members, which nobody writes directly
set search_path = ''
as $$
declare t uuid;
begin
  -- A deleted admin account or team: the foreign keys only clear decided_by / team_id.
  if (new.id, new.requester, new.name, new.status, new.created_at, new.decided_at) is not distinct from
     (old.id, old.requester, old.name, old.status, old.created_at, old.decided_at)
     and (new.decided_by is null or new.decided_by = old.decided_by) and (new.team_id is null or new.team_id = old.team_id) then
    return new;
  end if;
  if not public.is_admin() then
    raise exception 'only the admin decides on team requests' using errcode = '42501';
  end if;
  if (new.id, new.requester, new.name, new.created_at) is distinct from (old.id, old.requester, old.name, old.created_at) then
    raise exception 'only the status can change' using errcode = '42501';
  end if;
  if old.status <> 'pending' or new.status not in ('approved', 'declined') then
    raise exception 'already decided' using errcode = 'P0001';
  end if;
  new.decided_at := now();
  new.decided_by := (select auth.uid());
  new.team_id := null;
  if new.status = 'approved' then
    insert into public.teams (name, captain) values (new.name, new.requester) returning id into t;
    insert into public.team_members (team_id, user_id, role, status, invited_by, joined_at)
      values (t, new.requester, 'captain', 'active', new.requester, now());
    new.team_id := t;
  end if;
  return new;
end;
$$;
revoke execute on function public.team_requests_before_update() from public, anon, authenticated;
drop trigger if exists team_requests_before_update on public.team_requests;
create trigger team_requests_before_update
  before update on public.team_requests
  for each row execute function public.team_requests_before_update();

alter table public.team_requests enable row level security;
revoke all on public.team_requests from anon, authenticated;
grant select on public.team_requests to authenticated;
grant insert (id, name) on public.team_requests to authenticated;
grant update (status) on public.team_requests to authenticated;

drop policy if exists "team_requests: own or admin reads" on public.team_requests;
create policy "team_requests: own or admin reads" on public.team_requests
  for select to authenticated
  using (requester = (select auth.uid()) or public.is_admin());

drop policy if exists "team_requests: in my own name" on public.team_requests;
create policy "team_requests: in my own name" on public.team_requests
  for insert to authenticated
  with check (requester = (select auth.uid()));

drop policy if exists "team_requests: admin decides" on public.team_requests;
create policy "team_requests: admin decides" on public.team_requests
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ====================================================================================
-- Teams: read by members and invited users; written only by the approval above
-- ====================================================================================
alter table public.teams enable row level security;
revoke all on public.teams from anon, authenticated;
grant select on public.teams to authenticated;

drop policy if exists "teams: members and invited read" on public.teams;
create policy "teams: members and invited read" on public.teams
  for select to authenticated
  using (public.is_team_invited_or_member(id));

-- ====================================================================================
-- Members: the captain invites, the invited user accepts; leaving and removing
-- ====================================================================================
create or replace function public.team_members_before_insert()
returns trigger
language plpgsql
security definer   -- counts every row of the team
set search_path = ''
as $$
declare me uuid := (select auth.uid());
begin
  -- The captain row comes from the approval (team_requests_before_update), inside that trigger.
  -- No other trigger writes this table, and a user's own insert is never nested.
  if pg_trigger_depth() > 1 then
    return new;
  end if;
  if me is null or not public.is_team_captain(new.team_id) then
    raise exception 'new row violates row-level security policy for table "team_members"' using errcode = '42501';
  end if;
  new.role := 'member';
  new.status := 'invited';
  new.invited_by := me;
  new.created_at := now();
  new.joined_at := null;
  perform pg_advisory_xact_lock(hashtext('team:' || new.team_id::text));
  if (select count(*) from public.team_members m where m.team_id = new.team_id and m.status = 'active') >= 30 then
    raise exception 'the team is full' using errcode = 'P0001', hint = 'team_full';
  end if;
  if (select count(*) from public.team_members m where m.team_id = new.team_id and m.status = 'invited') >= 30 then
    raise exception 'too many invitations waiting' using errcode = 'P0001', hint = 'team_invites';
  end if;
  return new;
end;
$$;
revoke execute on function public.team_members_before_insert() from public, anon, authenticated;
drop trigger if exists team_members_before_insert on public.team_members;
create trigger team_members_before_insert
  before insert on public.team_members
  for each row execute function public.team_members_before_insert();

create or replace function public.team_members_before_update()
returns trigger
language plpgsql
security definer   -- counts every row of the team
set search_path = ''
as $$
begin
  -- invited_by may only become null: the inviter's account was deleted (on delete set null).
  if (new.team_id, new.user_id, new.role, new.created_at) is distinct from (old.team_id, old.user_id, old.role, old.created_at)
     or (new.invited_by is not null and new.invited_by is distinct from old.invited_by) then
    raise exception 'only the invitation can be accepted' using errcode = '42501';
  end if;
  if new.status is distinct from old.status then
    if old.status <> 'invited' or new.status <> 'active' or new.user_id is distinct from (select auth.uid()) then
      raise exception 'only the invited user accepts, once' using errcode = '42501';
    end if;
    perform pg_advisory_xact_lock(hashtext('team:' || new.team_id::text));
    if (select count(*) from public.team_members m where m.team_id = new.team_id and m.status = 'active') >= 30 then
      raise exception 'the team is full' using errcode = 'P0001', hint = 'team_full';
    end if;
    new.joined_at := now();
  else
    new.joined_at := old.joined_at;
  end if;
  return new;
end;
$$;
revoke execute on function public.team_members_before_update() from public, anon, authenticated;
drop trigger if exists team_members_before_update on public.team_members;
create trigger team_members_before_update
  before update on public.team_members
  for each row execute function public.team_members_before_update();

-- The captain does not leave (the team would have nobody to run it); the team's own deletion
-- (or the captain's account) takes the row with it.
create or replace function public.team_members_before_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.role = 'captain' and exists (select 1 from public.teams t where t.id = old.team_id and t.captain = old.user_id)
     and exists (select 1 from public.profiles p where p.id = old.user_id) then
    raise exception 'the captain cannot leave the team' using errcode = 'P0001', hint = 'team_captain_stays';
  end if;
  return old;
end;
$$;
revoke execute on function public.team_members_before_delete() from public, anon, authenticated;
drop trigger if exists team_members_before_delete on public.team_members;
create trigger team_members_before_delete
  before delete on public.team_members
  for each row execute function public.team_members_before_delete();

-- Leaving: own records stay, own "Oynadım" marks go.
create or replace function public.team_members_after_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.team_plays p where p.team_id = old.team_id and p.user_id = old.user_id;
  return null;
end;
$$;
revoke execute on function public.team_members_after_delete() from public, anon, authenticated;
drop trigger if exists team_members_after_delete on public.team_members;
create trigger team_members_after_delete
  after delete on public.team_members
  for each row execute function public.team_members_after_delete();

alter table public.team_members enable row level security;
revoke all on public.team_members from anon, authenticated;
grant select, delete on public.team_members to authenticated;
grant insert (team_id, user_id) on public.team_members to authenticated;
grant update (status) on public.team_members to authenticated;

drop policy if exists "team_members: members and the invited read" on public.team_members;
create policy "team_members: members and the invited read" on public.team_members
  for select to authenticated
  using (user_id = (select auth.uid()) or public.is_team_member(team_id));

drop policy if exists "team_members: captain invites" on public.team_members;
create policy "team_members: captain invites" on public.team_members
  for insert to authenticated
  with check (public.is_team_captain(team_id) and status = 'invited' and role = 'member');

drop policy if exists "team_members: invited user accepts" on public.team_members;
create policy "team_members: invited user accepts" on public.team_members
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "team_members: leave, decline or captain removes" on public.team_members;
create policy "team_members: leave, decline or captain removes" on public.team_members
  for delete to authenticated
  using (user_id = (select auth.uid()) or public.is_team_captain(team_id));

-- ====================================================================================
-- Records: members add; the author edits and deletes own; the captain deletes any
-- ====================================================================================
create or replace function public.team_items_check(r public.team_items)
returns void
language plpgsql
stable
set search_path = ''
as $$
declare lim jsonb := public.limits();
begin
  if octet_length(r.data::text) > (lim ->> 'item_bytes')::int then
    raise exception 'team record too large' using errcode = '54000', hint = 'item_too_large';
  end if;
  if jsonb_array_length(r.data -> 'images') > (lim ->> 'item_images')::int then
    raise exception 'too many images' using errcode = '54000', hint = 'item_too_large';
  end if;
  if r.type = 'fact' and coalesce(btrim(r.data ->> 'text'), '') = '' then
    raise exception 'a fact needs its text' using errcode = '22023', hint = 'item_invalid';
  end if;
  if r.type = 'question' and coalesce(btrim(r.data ->> 'text'), '') = '' and coalesce(btrim(r.data ->> 'theme'), '') = '' then
    raise exception 'a question needs its text or theme' using errcode = '22023', hint = 'item_invalid';
  end if;
end;
$$;
revoke execute on function public.team_items_check(public.team_items) from public, anon;
grant execute on function public.team_items_check(public.team_items) to authenticated;   -- the update trigger runs as the author

create or replace function public.team_items_before_insert()
returns trigger
language plpgsql
security definer   -- counts the team's records and writes the log
set search_path = ''
as $$
declare me uuid := (select auth.uid());
begin
  if me is null or new.author is distinct from me or not public.is_team_member(new.team_id) then
    raise exception 'new row violates row-level security policy for table "team_items"' using errcode = '42501';
  end if;
  if jsonb_typeof(new.data) is distinct from 'object' then
    raise exception 'team record data must be an object' using errcode = '22023', hint = 'item_invalid';
  end if;
  new.data := public.team_item_data(new.data, new.type);
  new.created_at := now();
  new.updated_at := now();
  perform public.team_items_check(new);
  -- One writer of a team at a time: parallel inserts cannot pass the limits together.
  perform pg_advisory_xact_lock(hashtext('team_items:' || new.team_id::text));
  perform pg_advisory_xact_lock(hashtext('team_item_log:' || me::text));
  if (select count(*) from public.team_items i where i.team_id = new.team_id) >= 5000 then
    raise exception 'the team has too many records' using errcode = '54000', hint = 'team_items_limit';
  end if;
  if (select count(*) from public.team_item_log l where l.author = me and l.at > now() - interval '1 day') >= 300 then
    raise exception 'too many team records today' using errcode = 'P0001', hint = 'team_items_daily';
  end if;
  insert into public.team_item_log (author) values (me);
  delete from public.team_item_log l where l.author = me and l.at < now() - interval '2 days';
  return new;
end;
$$;
revoke execute on function public.team_items_before_insert() from public, anon, authenticated;
drop trigger if exists team_items_before_insert on public.team_items;
create trigger team_items_before_insert
  before insert on public.team_items
  for each row execute function public.team_items_before_insert();

create or replace function public.team_items_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.id, new.team_id, new.author, new.type, new.created_at) is distinct from (old.id, old.team_id, old.author, old.type, old.created_at) then
    raise exception 'only the data of a team record can change' using errcode = '42501';
  end if;
  if jsonb_typeof(new.data) is distinct from 'object' then
    raise exception 'team record data must be an object' using errcode = '22023', hint = 'item_invalid';
  end if;
  new.data := public.team_item_data(new.data, new.type);
  new.updated_at := now();
  perform public.team_items_check(new);
  return new;
end;
$$;
revoke execute on function public.team_items_before_update() from public, anon, authenticated;
drop trigger if exists team_items_before_update on public.team_items;
create trigger team_items_before_update
  before update on public.team_items
  for each row execute function public.team_items_before_update();

alter table public.team_items enable row level security;
revoke all on public.team_items from anon, authenticated;
grant select, delete on public.team_items to authenticated;
grant insert (id, team_id, type, data) on public.team_items to authenticated;
grant update (data) on public.team_items to authenticated;

drop policy if exists "team_items: members read" on public.team_items;
create policy "team_items: members read" on public.team_items
  for select to authenticated
  using (public.is_team_member(team_id));

drop policy if exists "team_items: members add" on public.team_items;
create policy "team_items: members add" on public.team_items
  for insert to authenticated
  with check (author = (select auth.uid()) and public.is_team_member(team_id));

drop policy if exists "team_items: author edits" on public.team_items;
create policy "team_items: author edits" on public.team_items
  for update to authenticated
  using (author = (select auth.uid()) and public.is_team_member(team_id))
  with check (author = (select auth.uid()) and public.is_team_member(team_id));

drop policy if exists "team_items: author or captain deletes" on public.team_items;
create policy "team_items: author or captain deletes" on public.team_items
  for delete to authenticated
  using ((author = (select auth.uid()) and public.is_team_member(team_id)) or public.is_team_captain(team_id));

-- ====================================================================================
-- "Oynadım": each member writes and deletes only their own marks; members read all
-- ====================================================================================
create or replace function public.team_plays_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.user_id is distinct from (select auth.uid()) or not public.is_team_member(new.team_id) then
    raise exception 'new row violates row-level security policy for table "team_plays"' using errcode = '42501';
  end if;
  if not exists (select 1 from public.team_items i where i.id = new.item_id and i.team_id = new.team_id and i.type = 'question') then
    raise exception 'only a question of the team can be marked' using errcode = '22023';
  end if;
  new.at := now();
  return new;
end;
$$;
revoke execute on function public.team_plays_before_insert() from public, anon, authenticated;
drop trigger if exists team_plays_before_insert on public.team_plays;
create trigger team_plays_before_insert
  before insert on public.team_plays
  for each row execute function public.team_plays_before_insert();

alter table public.team_plays enable row level security;
revoke all on public.team_plays from anon, authenticated;
grant select, delete on public.team_plays to authenticated;
grant insert (team_id, item_id) on public.team_plays to authenticated;

drop policy if exists "team_plays: members read" on public.team_plays;
create policy "team_plays: members read" on public.team_plays
  for select to authenticated
  using (public.is_team_member(team_id));

drop policy if exists "team_plays: own mark" on public.team_plays;
create policy "team_plays: own mark" on public.team_plays
  for insert to authenticated
  with check (user_id = (select auth.uid()) and public.is_team_member(team_id));

drop policy if exists "team_plays: own mark goes" on public.team_plays;
create policy "team_plays: own mark goes" on public.team_plays
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- ====================================================================================
-- Pictures of a team record
-- ====================================================================================
-- security invoker: looked up through the reader's own RLS on team_items (only their teams).
create or replace function public.can_read_team_image(object_name text)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/images/[^/.][^/]*$'
    and exists (
      select 1 from public.team_items i
      where i.author = split_part(object_name, '/', 1)::uuid
        and (i.data -> 'images') ? substr(object_name, 38)
    );
$$;
revoke execute on function public.can_read_team_image(text) from public, anon;
grant execute on function public.can_read_team_image(text) to authenticated;

drop policy if exists "images: pictures of my teams" on storage.objects;
create policy "images: pictures of my teams" on storage.objects
  for select to authenticated
  using (bucket_id = 'images' and public.can_read_team_image(name));
