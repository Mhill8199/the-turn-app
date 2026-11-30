alter table if exists public.wardrobe_items add column if not exists brand text;
alter table if exists public.wardrobe_items add column if not exists color text;
alter table if exists public.wardrobe_items add column if not exists layer_mode text;
alter table if exists public.wardrobe_items add column if not exists photo_url text;
notify pgrst, 'reload schema';
