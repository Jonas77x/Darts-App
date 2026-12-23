-- What is in the shared data right now (read only). Used by the workflow "Testdaten aufräumen".
select jsonb_build_object(
  'now', now(),
  'counts', (select jsonb_object_agg(coll, n) from (select coll, count(*) n from public.docs group by coll) c),
  'accounts', (select count(*) from auth.users),
  'members', (select jsonb_agg(jsonb_build_object('name', name, 'admin', is_admin) order by created_at) from public.members),
  'invites', (select count(*) from public.invites),
  'station_reports', (select count(*) from public.station_reports),
  'players', (select jsonb_agg(jsonb_build_object('id', id, 'name', data->>'name', 'account', data->>'userId' is not null) order by id) from public.docs where coll = 'players'),
  'seasons', (select jsonb_agg(jsonb_build_object('id', id, 'data', data) order by id) from public.docs where coll = 'seasons'),
  'tournaments', (select jsonb_agg(jsonb_build_object(
      'id', t.id, 'name', t.data->>'name', 'status', t.data->>'status', 'season', t.data->>'seasonId', 'excluded', t.data->'excluded',
      'mode', t.data->>'mode', 'created', to_timestamp((t.data->>'createdAt')::bigint / 1000), 'changed', t.updated_at,
      'games', (select count(*) from public.docs g where g.coll = 'games' and g.data->>'tournamentId' = t.id),
      'games_with_result', (select count(*) from public.docs g where g.coll = 'games' and g.data->>'tournamentId' = t.id and jsonb_typeof(g.data->'result') = 'object')
    ) order by t.data->>'createdAt') from public.docs t where t.coll = 'tournaments'),
  'games', (select jsonb_agg(jsonb_build_object(
      'id', id, 'tournament', data->>'tournamentId', 'mode', data->>'mode', 'players', data->'players',
      'created', to_timestamp((data->>'createdAt')::bigint / 1000), 'changed', updated_at,
      'turns', jsonb_array_length(data->'turns'), 'finished', jsonb_typeof(data->'result') = 'object'
    ) order by data->>'createdAt') from public.docs where coll = 'games')
) as overview;
