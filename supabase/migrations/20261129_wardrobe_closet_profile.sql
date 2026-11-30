alter table public.profiles
  add column if not exists wardrobe_closet jsonb;
