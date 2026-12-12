-- Deletes the signed-in user's rows, wardrobe photos, profile, and auth login.
-- Ownership columns below are the ones this app writes. Tables or columns that
-- are not present are skipped. Shared course_geometries rows are not user-owned
-- and are left in place. Handicap history lives on profiles, not a separate table.

create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, auth, storage
as $$
declare
  uid uuid := auth.uid();
  uid_text text;
  spec record;
  fk record;
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  uid_text := uid::text;

  -- Reports filed by this user, and reports that name this user.
  if to_regclass('public.ugc_reports') is not null then
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'ugc_reports' and column_name = 'reporter_id'
    ) then
      delete from public.ugc_reports where reporter_id::text = uid_text;
    end if;
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'ugc_reports' and column_name = 'target_user_id'
    ) then
      delete from public.ugc_reports where target_user_id::text = uid_text;
    end if;
  end if;

  -- Members of lobbies this user hosts, before the hosted lobby rows.
  if to_regclass('public.round_lobby_members') is not null
     and to_regclass('public.round_lobbies') is not null
     and exists (
       select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'round_lobby_members' and column_name = 'lobby_id'
     )
     and exists (
       select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'round_lobbies' and column_name = 'host_id'
     )
     and exists (
       select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'round_lobbies' and column_name = 'id'
     ) then
    delete from public.round_lobby_members as member
    using public.round_lobbies as lobby
    where member.lobby_id::text = lobby.id::text
      and lobby.host_id::text = uid_text;
  end if;

  -- Seats on passes this user owns, including other members of that pass.
  if to_regclass('public.crew_pass_seats') is not null
     and to_regclass('public.crew_passes') is not null
     and exists (
       select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'crew_pass_seats' and column_name = 'pass_id'
     )
     and exists (
       select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'crew_passes' and column_name = 'id'
     )
     and exists (
       select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'crew_passes' and column_name = 'owner_id'
     ) then
    delete from public.crew_pass_seats as seat
    using public.crew_passes as pass
    where seat.pass_id::text = pass.id::text
      and pass.owner_id::text = uid_text;
  end if;

  -- Invite rows are shared codes. Clear this user's claim so it cannot block profile deletion.
  if to_regclass('public.beta_invites') is not null
     and exists (
       select 1 from information_schema.columns
       where table_schema = 'public'
         and table_name = 'beta_invites'
         and column_name = 'used_by'
         and is_nullable = 'YES'
     ) then
    update public.beta_invites
      set used_by = null
      where used_by::text = uid_text;
  elsif to_regclass('public.beta_invites') is not null
     and exists (
       select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'beta_invites' and column_name = 'used_by'
     ) then
    delete from public.beta_invites where used_by::text = uid_text;
  end if;

  for spec in
    select *
    from (
      values
        ('wardrobe_items', 'user_id'),
        ('scorecards', 'user_id'),
        ('rounds', 'user_id'),
        ('golf_clubs', 'user_id'),
        ('user_trips', 'user_id'),
        ('round_lobby_members', 'user_id'),
        ('round_lobbies', 'host_id'),
        ('social_activity', 'user_id'),
        ('crew_pass_seats', 'member_id'),
        ('crew_passes', 'owner_id'),
        ('beta_feedback', 'user_id'),
        ('beta_feedback', 'userId')
    ) as owned(table_name, column_name)
  loop
    if to_regclass('public.' || spec.table_name) is null then
      continue;
    end if;
    if not exists (
      select 1
      from information_schema.columns
      where table_schema = 'public'
        and table_name = spec.table_name
        and column_name = spec.column_name
    ) then
      continue;
    end if;

    execute format(
      'delete from public.%I where %I::text = $1',
      spec.table_name,
      spec.column_name
    )
    using uid_text;
  end loop;

  -- Any other public row that actually references this user or their profile.
  if to_regclass('auth.users') is not null then
    for fk in
      select
        n.nspname as schema_name,
        src.relname as table_name,
        att.attname as column_name
      from pg_constraint con
      join pg_class src on src.oid = con.conrelid
      join pg_namespace n on n.oid = src.relnamespace
      join pg_attribute att on att.attrelid = src.oid and att.attnum = con.conkey[1]
      where con.contype = 'f'
        and cardinality(con.conkey) = 1
        and n.nspname = 'public'
        and src.relname <> 'profiles'
        and (
          con.confrelid = 'auth.users'::regclass
          or (
            to_regclass('public.profiles') is not null
            and con.confrelid = to_regclass('public.profiles')
          )
        )
    loop
      execute format(
        'delete from %I.%I where %I::text = $1',
        fk.schema_name,
        fk.table_name,
        fk.column_name
      )
      using uid_text;
    end loop;
  end if;

  if to_regclass('storage.objects') is not null then
    delete from storage.objects
    where bucket_id = 'wardrobe-photos'
      and split_part(name, '/', 1) = uid_text;

    if exists (
      select 1 from information_schema.columns
      where table_schema = 'storage' and table_name = 'objects' and column_name = 'owner'
    ) and exists (
      select 1 from information_schema.columns
      where table_schema = 'storage' and table_name = 'objects' and column_name = 'owner_id'
    ) then
      delete from storage.objects
      where bucket_id = 'wardrobe-photos'
        and (owner = uid or owner_id = uid_text);
    elsif exists (
      select 1 from information_schema.columns
      where table_schema = 'storage' and table_name = 'objects' and column_name = 'owner'
    ) then
      delete from storage.objects
      where bucket_id = 'wardrobe-photos'
        and owner = uid;
    elsif exists (
      select 1 from information_schema.columns
      where table_schema = 'storage' and table_name = 'objects' and column_name = 'owner_id'
    ) then
      delete from storage.objects
      where bucket_id = 'wardrobe-photos'
        and owner_id = uid_text;
    end if;
  end if;

  if to_regclass('public.profiles') is not null then
    delete from public.profiles where id::text = uid_text;
  end if;

  delete from auth.users where id = uid;
end;
$$;

revoke all on function public.delete_own_account() from public, anon, authenticated;
grant execute on function public.delete_own_account() to authenticated;

notify pgrst, 'reload schema';
