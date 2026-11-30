-- Hardens round_lobbies, round_lobby_members, and social_activity.
-- Missing tables are skipped. Existing policies are left in place.

do $$
begin
  if to_regclass('public.round_lobbies') is null then
    return;
  end if;
  alter table public.round_lobbies add column if not exists min_verification_tier text default 'any';
  alter table public.round_lobbies add column if not exists max_players integer default 4;
  alter table public.round_lobbies add column if not exists current_players integer default 0;
  alter table public.round_lobbies enable row level security;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'round_lobbies' and policyname = 'round_lobbies_select_authenticated'
  ) and not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'round_lobbies' and cmd in ('SELECT', 'ALL')
  ) then
    create policy round_lobbies_select_authenticated on public.round_lobbies
      for select to authenticated using (true);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'round_lobbies' and policyname = 'round_lobbies_insert_host'
  ) and not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'round_lobbies' and cmd = 'INSERT'
  ) then
    create policy round_lobbies_insert_host on public.round_lobbies
      for insert to authenticated with check (auth.uid() = host_id);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'round_lobbies' and cmd = 'UPDATE'
  ) then
    create policy round_lobbies_update_host on public.round_lobbies
      for update to authenticated
      using (auth.uid() = host_id)
      with check (auth.uid() = host_id);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'round_lobbies' and cmd = 'DELETE'
  ) then
    create policy round_lobbies_delete_host on public.round_lobbies
      for delete to authenticated
      using (auth.uid() = host_id);
  end if;
end $$;

do $$
begin
  if to_regclass('public.round_lobby_members') is null or to_regclass('public.round_lobbies') is null then
    return;
  end if;
  alter table public.round_lobby_members enable row level security;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'round_lobby_members' and cmd in ('SELECT', 'ALL')
  ) then
    create policy round_lobby_members_select_authenticated on public.round_lobby_members
      for select to authenticated using (true);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'round_lobby_members' and cmd = 'INSERT'
  ) then
    create policy round_lobby_members_insert_own on public.round_lobby_members
      for insert to authenticated
      with check (
        auth.uid() = user_id
        and exists (
          select 1
          from public.round_lobbies lobby
          where lobby.id = lobby_id
            and coalesce(lobby.current_players, lobby.spots_filled, 0) < coalesce(lobby.max_players, lobby.spots_total, 4)
            and (
              coalesce(lobby.min_verification_tier, 'any') = 'any'
              or (
                lobby.min_verification_tier = 'turn_gps'
                and exists (
                  select 1 from public.profiles profile
                  where profile.id = auth.uid()
                    and (profile.ghin_verified is true or profile.handicap_source = 'turn_gps')
                )
              )
              or (
                lobby.min_verification_tier = 'ghin'
                and exists (
                  select 1 from public.profiles profile
                  where profile.id = auth.uid()
                    and profile.ghin_verified is true
                )
              )
            )
        )
      );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'round_lobby_members' and cmd = 'DELETE'
  ) then
    create policy round_lobby_members_delete_own on public.round_lobby_members
      for delete to authenticated
      using (auth.uid() = user_id);
  end if;
end $$;

do $$
begin
  if to_regclass('public.social_activity') is null then
    return;
  end if;
  alter table public.social_activity enable row level security;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'social_activity' and cmd in ('SELECT', 'ALL')
  ) then
    create policy social_activity_select_authenticated on public.social_activity
      for select to authenticated using (true);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'social_activity' and cmd = 'INSERT'
  ) then
    create policy social_activity_insert_own on public.social_activity
      for insert to authenticated
      with check (auth.uid() = user_id);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'social_activity' and cmd = 'DELETE'
  ) then
    create policy social_activity_delete_own on public.social_activity
      for delete to authenticated
      using (auth.uid() = user_id);
  end if;
end $$;
