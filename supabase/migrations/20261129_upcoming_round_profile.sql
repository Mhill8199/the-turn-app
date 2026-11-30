alter table public.profiles
  add column if not exists locked_fit jsonb,
  add column if not exists upcoming_round jsonb,
  add column if not exists scheduled_course_id text,
  add column if not exists scheduled_tee_date text;
