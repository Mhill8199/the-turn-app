alter table public.profiles
  add column if not exists display_name text,
  add column if not exists scoring_goal numeric,
  add column if not exists handicap_index numeric,
  add column if not exists onboarding_completed boolean default false,
  add column if not exists home_course_id text,
  add column if not exists home_course_name text,
  add column if not exists home_course_city text,
  add column if not exists home_course_state text,
  add column if not exists home_course_lat double precision,
  add column if not exists home_course_lon double precision,
  add column if not exists club_distances jsonb;
