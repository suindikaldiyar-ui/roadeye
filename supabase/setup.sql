-- RoadEye: база с нуля для нового проекта Supabase.
-- SQL Editor → New query → вставить целиком → Run. Повторный запуск ничего не ломает.

-- 1. Таблица дефектов
create table if not exists public.defects (
  id            uuid primary key default gen_random_uuid(),
  type          text not null check (type in ('pothole', 'crack', 'manhole')),
  severity      text not null check (severity in ('low', 'medium', 'high')),
  latitude      double precision not null check (latitude between -90 and 90),
  longitude     double precision not null check (longitude between -180 and 180),
  address       text,
  photo_url     text,
  status        text not null default 'new' check (status in ('new', 'in_progress', 'fixed')),
  ai_confidence double precision check (ai_confidence between 0 and 1),
  source        text,
  detected_at   timestamptz not null default now(),
  created_at    timestamptz not null default now()
);

create index if not exists defects_detected_at_idx on public.defects (detected_at desc);

-- 2. Доступ сайта: только читать и добавлять. Менять и удалять записи этим ключом нельзя.
-- grant обязателен: в новых проектах Supabase таблицы сами в API не попадают.
alter table public.defects enable row level security;
revoke all on public.defects from anon, authenticated;
grant select, insert on public.defects to anon;
grant all on public.defects to service_role;

do $$ begin
  create policy "site reads defects" on public.defects
    for select to anon using (true);
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "site adds defects" on public.defects
    for insert to anon with check (true);
exception when duplicate_object then null; end $$;

-- 3. Хранилище фотографий: до 10 МБ, только JPEG
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('defect-photos', 'defect-photos', true, 10485760, array['image/jpeg'])
on conflict (id) do nothing;

do $$ begin
  create policy "site uploads defect photos" on storage.objects
    for insert to anon with check (bucket_id = 'defect-photos');
exception when duplicate_object then null; end $$;

-- 4. Проверка: должна появиться строка «готово»
select 'готово' as result,
       (select count(*) from public.defects) as defects,
       (select count(*) from storage.buckets where id = 'defect-photos') as photo_bucket;
