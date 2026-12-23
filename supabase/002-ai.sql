-- RoadEye: рамки дефектов, журнал проверенных мест и смена статусов.
-- Выполнить после setup.sql: SQL Editor → New query → вставить → Run.
-- Повторный запуск ничего не ломает.

-- 1. Где именно дефект на фото и что с ним
alter table public.defects add column if not exists box jsonb;
alter table public.defects add column if not exists description text;

-- 2. Каждый кадр, который посмотрел ИИ, даже если дефектов нет.
--    По этому журналу отчёт считает километры и показывает чистые участки.
create table if not exists public.road_checks (
  id         bigint generated always as identity primary key,
  checked_at timestamptz not null default now(),
  latitude   double precision not null check (latitude between -90 and 90),
  longitude  double precision not null check (longitude between -180 and 180),
  condition  text not null check (condition in ('good', 'worn', 'bad', 'unknown')),
  defects    integer not null default 0 check (defects >= 0),
  model      text
);

create index if not exists road_checks_checked_at_idx on public.road_checks (checked_at desc);

alter table public.road_checks enable row level security;
revoke all on public.road_checks from anon, authenticated;
grant select, insert on public.road_checks to anon;
grant all on public.road_checks to service_role;

do $$ begin
  create policy "site reads road checks" on public.road_checks
    for select to anon using (true);
exception when duplicate_object then null; end $$;

do $$ begin
  create policy "site adds road checks" on public.road_checks
    for insert to anon with check (true);
exception when duplicate_object then null; end $$;

-- 3. Администратор меняет статус дефекта; «rejected» — проверили, дефекта нет.
--    Ключу сайта разрешено менять только эти две колонки.
alter table public.defects add column if not exists status_changed_at timestamptz;
alter table public.defects drop constraint if exists defects_status_check;
alter table public.defects add constraint defects_status_check
  check (status in ('new', 'in_progress', 'fixed', 'rejected'));
grant update (status, status_changed_at) on public.defects to anon;

do $$ begin
  create policy "site changes defect status" on public.defects
    for update to anon using (true) with check (true);
exception when duplicate_object then null; end $$;

-- 4. API узнаёт о новых колонках сразу
notify pgrst, 'reload schema';

select 'готово' as result;
