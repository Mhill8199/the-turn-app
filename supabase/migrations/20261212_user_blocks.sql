-- Signed-in golfers keep their own block list. Other users cannot read it.

create table if not exists public.user_blocks (
  blocker_id uuid not null references auth.users (id) on delete cascade,
  blocked_user_id text not null,
  created_at timestamptz not null default now(),
  unique (blocker_id, blocked_user_id)
);

alter table public.user_blocks enable row level security;

revoke all on public.user_blocks from public, anon;
grant select, insert, delete on public.user_blocks to authenticated;

drop policy if exists user_blocks_insert_own on public.user_blocks;
create policy user_blocks_insert_own
  on public.user_blocks
  for insert
  to authenticated
  with check (auth.uid() = blocker_id);

drop policy if exists user_blocks_select_own on public.user_blocks;
create policy user_blocks_select_own
  on public.user_blocks
  for select
  to authenticated
  using (auth.uid() = blocker_id);

drop policy if exists user_blocks_delete_own on public.user_blocks;
create policy user_blocks_delete_own
  on public.user_blocks
  for delete
  to authenticated
  using (auth.uid() = blocker_id);

notify pgrst, 'reload schema';
