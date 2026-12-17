-- Yaddaş dəftəri (online): 009 — admin bütün komandalara baxa bilir (yalnız oxumaq).
-- 008_teams.sql-dən sonra Supabase SQL Editor-a bütövlükdə yapışdırın. Təkrar işlətmək təhlükəsizdir.
--
-- The site's admin (app_admins, 008) reads every team: its row, members, records, "Oynadım" marks and
-- the pictures of its records. Writing stays as in 008: only members add, only captains invite;
-- these policies are for SELECT alone, so the admin cannot change a team he is not in.

do $$ begin
  if to_regclass('public.team_items') is null then
    raise exception 'Əvvəl 008_teams.sql işlədin (009 ondan sonra gəlir).';
  end if;
end $$;

drop policy if exists "teams: admin reads" on public.teams;
create policy "teams: admin reads" on public.teams
  for select to authenticated
  using (public.is_admin());

drop policy if exists "team_members: admin reads" on public.team_members;
create policy "team_members: admin reads" on public.team_members
  for select to authenticated
  using (public.is_admin());

drop policy if exists "team_items: admin reads" on public.team_items;
create policy "team_items: admin reads" on public.team_items
  for select to authenticated
  using (public.is_admin());

drop policy if exists "team_plays: admin reads" on public.team_plays;
create policy "team_plays: admin reads" on public.team_plays
  for select to authenticated
  using (public.is_admin());

-- Pictures: can_read_team_image (008) is security invoker and looks through team_items' RLS,
-- so the policy above already lets the admin read the pictures of every team's records.
