-- Owner-scoped user reports for foursome members, chat, and feed items.

create table if not exists public.ugc_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null,
  target_user_id text,
  content_id text,
  content_type text,
  reason text not null,
  created_at timestamptz not null default now()
);

alter table public.ugc_reports enable row level security;

revoke all on public.ugc_reports from public, anon;
grant select, insert on public.ugc_reports to authenticated;

drop policy if exists ugc_reports_insert_own on public.ugc_reports;
create policy ugc_reports_insert_own
  on public.ugc_reports
  for insert
  to authenticated
  with check (auth.uid() = reporter_id);

drop policy if exists ugc_reports_select_own on public.ugc_reports;
create policy ugc_reports_select_own
  on public.ugc_reports
  for select
  to authenticated
  using (auth.uid() = reporter_id);

notify pgrst, 'reload schema';
