-- GHIN columns. If a profiles UPDATE policy already requires auth.uid() = id,
-- that policy covers these columns. This migration does not replace it.

alter table public.profiles
  add column if not exists ghin_number text,
  add column if not exists ghin_verified boolean default false,
  add column if not exists ghin_index numeric(4,1),
  add column if not exists ghin_last_synced_at timestamptz,
  add column if not exists ghin_consent_granted boolean default false,
  add column if not exists handicap_source text default 'estimated',
  add column if not exists gamer_ball jsonb;

alter table public.profiles drop constraint if exists profiles_handicap_source_check;
alter table public.profiles
  add constraint profiles_handicap_source_check
  check (handicap_source in ('ghin', 'turn_gps', 'estimated'));

comment on column public.profiles.ghin_number is
  'Covered by an existing profiles policy of auth.uid() = id when that policy is already present.';

do $$
begin
  if to_regclass('public.rounds') is not null then
    alter table public.rounds
      add column if not exists ghin_posted boolean default false,
      add column if not exists ghin_posted_at timestamptz,
      add column if not exists ghin_post_receipt jsonb;
  end if;
  if to_regclass('public.scorecards') is not null then
    alter table public.scorecards
      add column if not exists ghin_posted boolean default false,
      add column if not exists ghin_posted_at timestamptz,
      add column if not exists ghin_post_receipt jsonb;
  end if;
end $$;

do $$
begin
  if to_regclass('public.profiles') is null then
    return;
  end if;
  if exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'profiles'
      and cmd in ('UPDATE', 'ALL')
  ) then
    -- Existing auth.uid() = id policy covers ghin_* and handicap_source.
    return;
  end if;
  alter table public.profiles enable row level security;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'profiles' and policyname = 'profiles_select_own'
  ) then
    create policy profiles_select_own on public.profiles
      for select using (auth.uid() = id);
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'profiles' and policyname = 'profiles_update_own'
  ) then
    create policy profiles_update_own on public.profiles
      for update using (auth.uid() = id) with check (auth.uid() = id);
  end if;
end $$;
