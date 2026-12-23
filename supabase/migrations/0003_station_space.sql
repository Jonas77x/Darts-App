-- Keeps the station reports small. Running it again is safe.
--
-- Every camera game sends its darts now, and anyone may add reports, so the
-- table must never fill the database that also holds the accounts and results.
-- Every 25th report clears out: first everything older than 14 days, then
-- whatever goes beyond 200 MB. The darts (what the detection learns from) stay
-- longest, big pictures and logs go first, the oldest first.

create or replace function public.station_reports_tidy(max_bytes bigint default 200 * 1024 * 1024)
returns void
language sql security definer set search_path = public
as $$
  delete from station_reports where created_at < now() - interval '14 days';
  delete from station_reports r using (
    select id, sum(pg_column_size(data) + coalesce(pg_column_size(image), 0) + 200)
      over (order by (kind = 'dart') desc, id desc) as used
    from station_reports
  ) s where s.id = r.id and s.used > max_bytes;
$$;
revoke all on function public.station_reports_tidy(bigint) from public, anon, authenticated;

create or replace function public.station_reports_added()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.id % 25 = 0 then
    perform station_reports_tidy();
  end if;
  return null;
end;
$$;
revoke all on function public.station_reports_added() from public, anon, authenticated;

drop trigger if exists station_reports_added on public.station_reports;
create trigger station_reports_added after insert on public.station_reports
  for each row execute function public.station_reports_added();
