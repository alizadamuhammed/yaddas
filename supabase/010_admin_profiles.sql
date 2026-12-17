-- Yaddaş dəftəri (online): 010 — admin "Profillər": hamının siyahısı və hər istifadəçinin faktları (yalnız oxumaq).
-- 009_admin_teams.sql-dən sonra Supabase SQL Editor-a bütövlükdə yapışdırın. Təkrar işlətmək təhlükəsizdir.
--
-- The site's admin (app_admins, 008) lists every profile and reads each user's facts, private ones too.
-- Only through these two functions: items' RLS stays owner-only, so the admin's own sync (which reads
-- public.items) never pulls other people's records into his notes. Nothing here writes.

do $$ begin
  if to_regclass('public.app_admins') is null then
    raise exception 'Əvvəl 008_teams.sql işlədin (010 ondan sonra gəlir).';
  end if;
end $$;

-- Every profile (a search by username or display name narrows it), with the number of facts.
create or replace function public.admin_profiles(q text default '')
returns table (id uuid, username text, display_name text, avatar_path text, updated_at timestamptz,
               created_at timestamptz, facts bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare pat text := '%' || replace(replace(replace(coalesce(q, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';
begin
  if not public.is_admin() then
    raise exception 'only the admin' using errcode = '42501';
  end if;
  return query
    select p.id, p.username, p.display_name, p.avatar_path, p.updated_at, p.created_at,
           (select count(*) from public.items i where i.owner = p.id and i.type = 'fact' and not i.deleted)
    from public.profiles p
    where coalesce(q, '') = '' or p.username ilike pat or coalesce(p.display_name, '') ilike pat
    order by p.username
    limit 500;
end;
$$;

-- One user's facts, newest first.
create or replace function public.admin_user_facts(target uuid)
returns table (id text, data jsonb, updated bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'only the admin' using errcode = '42501';
  end if;
  return query
    select i.id, i.data, i.updated
    from public.items i
    where i.owner = target and i.type = 'fact' and not i.deleted
    order by i.updated desc
    limit 5000;
end;
$$;

revoke execute on function public.admin_profiles(text) from public, anon;
revoke execute on function public.admin_user_facts(uuid) from public, anon;
grant execute on function public.admin_profiles(text) to authenticated;
grant execute on function public.admin_user_facts(uuid) to authenticated;
