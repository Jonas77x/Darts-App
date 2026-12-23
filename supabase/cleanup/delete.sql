-- Backs up all shared data, then deletes tournaments and games. Used by the workflow "Testdaten aufräumen".
--
-- __KEEP__ (comma separated tournament ids) stay, together with their games.
-- __TOURNAMENTS__ and __GAMES__ are the numbers expected to go: with any other
-- number nothing happens at all, so nothing new is deleted by accident.
-- Players, seasons, accounts, invitations and station reports are not touched.
-- The backup lives in a schema the app cannot reach.
do $$
declare
  keep text[] := string_to_array('__KEEP__', ',');
  run timestamptz := now();
  n_docs bigint;
  n_saved bigint;
  n_games bigint;
  n_tournaments bigint;
  others_before bigint;
begin
  create schema if not exists backup;
  revoke all on schema backup from public, anon, authenticated;
  create table if not exists backup.docs (saved_at timestamptz not null, like public.docs);
  revoke all on backup.docs from public, anon, authenticated;

  -- Nobody writes between backup and deletion.
  lock table public.docs in share row exclusive mode;
  select count(*) into n_docs from public.docs;
  select count(*) into others_before from public.docs where coll not in ('games', 'tournaments');
  insert into backup.docs select run, d.* from public.docs d;
  get diagnostics n_saved = row_count;
  if n_saved <> n_docs then raise exception 'backup incomplete: % of %', n_saved, n_docs; end if;

  delete from public.docs where coll = 'games' and not (coalesce(data->>'tournamentId', '') = any (keep));
  get diagnostics n_games = row_count;
  delete from public.docs where coll = 'tournaments' and not (id = any (keep));
  get diagnostics n_tournaments = row_count;

  if n_tournaments <> __TOURNAMENTS__ or n_games <> __GAMES__ then
    raise exception 'expected % tournaments and % games, found % and %: nothing deleted', __TOURNAMENTS__, __GAMES__, n_tournaments, n_games;
  end if;
  if (select count(*) from public.docs where coll not in ('games', 'tournaments')) <> others_before then
    raise exception 'other data changed: nothing deleted';
  end if;
end $$;
select (select count(*) from public.docs where coll = 'tournaments') as tournaments,
       (select count(*) from public.docs where coll = 'games') as games,
       (select count(*) from public.docs where coll = 'players') as players,
       (select count(*) from public.docs where coll = 'seasons') as seasons,
       (select count(*) from auth.users) as accounts,
       (select count(*) from backup.docs where saved_at = (select max(saved_at) from backup.docs)) as saved;
