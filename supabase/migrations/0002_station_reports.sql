-- Station reports: the camera station sends what it saw and did (log, flattened
-- pictures of the board) so Claude can look over the player's shoulder.
-- Running it again is safe.
--
-- Rules:
-- - Any station may add reports (the station page also works without signing in).
-- - Nobody can read, change or delete them through the app's key. Reading goes
--   only through station_reports_since() with a reader key; only the hash of
--   that key is stored (station_readers, set by the "Station-Speicher einrichten"
--   workflow). Reports older than 14 days are removed.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.station_reports (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  device text not null check (length(device) <= 64),
  session text not null check (length(session) <= 64),
  kind text not null check (length(kind) <= 32),
  data jsonb not null default '{}'::jsonb check (octet_length(data::text) <= 300000),
  image text check (image is null or length(image) <= 800000)
);
create index if not exists station_reports_created on public.station_reports (created_at);
alter table public.station_reports enable row level security;
revoke all on public.station_reports from anon, authenticated;
grant insert on public.station_reports to anon, authenticated;
drop policy if exists station_reports_add on public.station_reports;
create policy station_reports_add on public.station_reports for insert to anon, authenticated with check (true);

create table if not exists public.station_readers (
  key_hash text primary key,
  created_at timestamptz not null default now()
);
alter table public.station_readers enable row level security;
revoke all on public.station_readers from anon, authenticated;

create or replace function public.station_reports_since(reader_key text, after_id bigint default 0, max_rows integer default 50)
returns setof public.station_reports
language plpgsql security definer set search_path = public, extensions
as $$
begin
  if not exists (select 1 from station_readers where key_hash = encode(extensions.digest(reader_key, 'sha256'), 'hex')) then
    raise exception 'not allowed';
  end if;
  delete from station_reports where created_at < now() - interval '14 days';
  return query select * from station_reports where id > after_id order by id limit least(greatest(max_rows, 1), 200);
end;
$$;
revoke all on function public.station_reports_since(text, bigint, integer) from public;
grant execute on function public.station_reports_since(text, bigint, integer) to anon, authenticated;
