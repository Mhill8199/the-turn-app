alter table if exists public.wardrobe_items alter column user_id set default auth.uid();
alter table if exists public.wardrobe_items enable row level security;

do $$
declare
  pol record;
begin
  if to_regclass('public.wardrobe_items') is null then
    return;
  end if;

  alter table public.wardrobe_items alter column user_id set default auth.uid();
  alter table public.wardrobe_items enable row level security;

  for pol in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'wardrobe_items'
  loop
    execute format('drop policy if exists %I on public.wardrobe_items', pol.policyname);
  end loop;

  create policy wardrobe_items_select_own
    on public.wardrobe_items
    for select
    to authenticated
    using (auth.uid() = user_id);

  create policy wardrobe_items_insert_own
    on public.wardrobe_items
    for insert
    to authenticated
    with check (auth.uid() = user_id);

  create policy wardrobe_items_update_own
    on public.wardrobe_items
    for update
    to authenticated
    using (auth.uid() = user_id)
    with check (auth.uid() = user_id);

  create policy wardrobe_items_delete_own
    on public.wardrobe_items
    for delete
    to authenticated
    using (auth.uid() = user_id);
end $$;

notify pgrst, 'reload schema';
