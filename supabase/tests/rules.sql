-- Checks the access rules of 0001_init.sql. Every failing check stops with an error.
\set ON_ERROR_STOP 1
create or replace function pg_temp.fails(q text) returns boolean language plpgsql as $$
begin
  execute q;
  return false;
exception when others then
  return true;
end $$;
create or replace function pg_temp.ok(c boolean, what text) returns void language plpgsql as $$
begin
  if c is distinct from true then raise exception 'FAILED: %', what; end if;
  raise notice 'ok: %', what;
end $$;
create or replace procedure pg_temp.as_user(u text) language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', u, false);
end $$;

insert into auth.users(id) values ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b'), ('00000000-0000-0000-0000-00000000000c');
grant execute on function pg_temp.fails(text) to authenticated, anon;
grant execute on function pg_temp.ok(boolean, text) to authenticated, anon;
set role authenticated;

-- A starts the group with START and becomes admin.
call pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.ok(invite_ok('start'), 'START works while the group is empty');
select redeem_invite('start', 'Jonas');
select pg_temp.ok(is_admin(), 'first member is admin');
insert into docs(coll, id, data) values ('players', 'pa', '{"id":"pa","name":"Jonas","userId":"00000000-0000-0000-0000-00000000000a"}');
insert into docs(coll, id, data) values ('players', 'g1', '{"id":"g1","name":"Max","userId":null}');
insert into invites(code, created_by) values ('ABC123', '00000000-0000-0000-0000-00000000000a');

-- B signs up with the invitation.
call pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.ok((select count(*) from docs) = 0, 'non-members see nothing');
select pg_temp.ok(not invite_ok('START'), 'START is gone once someone joined');
select pg_temp.ok(invite_ok('abc123'), 'invitation code is valid');
select redeem_invite('abc123', 'Max');
select pg_temp.ok(not invite_ok('ABC123'), 'invitation works only once');
select pg_temp.ok(not is_admin(), 'invited member is no admin');
select pg_temp.ok((select count(*) from docs) = 2, 'members see the shared data');

-- B takes over the guest "Max" (played before having an account).
select claim_player('g1');
select pg_temp.ok((select data->>'userId' from docs where id = 'g1') = '00000000-0000-0000-0000-00000000000b', 'guest taken over');
select pg_temp.ok(pg_temp.fails($q$ select claim_player('pa') $q$), 'cannot take over a second player');

-- B can't change or delete A's player, nor create one for A.
update docs set data = data || '{"name":"Hacked"}' where id = 'pa';
select pg_temp.ok((select data->>'name' from docs where id = 'pa') = 'Jonas', 'other account''s player can''t be renamed');
delete from docs where id = 'pa';
select pg_temp.ok((select count(*) from docs where id = 'pa') = 1, 'other account''s player can''t be deleted');
select pg_temp.ok(pg_temp.fails($q$ insert into docs(coll, id, data) values ('players', 'px', '{"id":"px","name":"Fake","userId":"00000000-0000-0000-0000-00000000000a"}') $q$), 'no player for another account');
select pg_temp.ok(pg_temp.fails($q$ insert into docs(coll, id, data) values ('players', 'pa', '{"id":"pa","name":"X","userId":"00000000-0000-0000-0000-00000000000b"}') on conflict (coll, id) do update set data = excluded.data $q$), 'upsert can''t steal a player');
select pg_temp.ok(pg_temp.fails($q$ insert into docs(coll, id, data) values ('players', 'p2', '{"id":"p2","name":"Two","userId":"00000000-0000-0000-0000-00000000000b"}') $q$), 'only one player per account');

-- B edits own player, adds and edits a guest.
update docs set data = data || '{"name":"Maxi"}' where id = 'g1';
select pg_temp.ok((select data->>'name' from docs where id = 'g1') = 'Maxi', 'own player can be renamed');
insert into docs(coll, id, data) values ('players', 'g2', '{"id":"g2","name":"Gast"}');
update docs set data = data || '{"name":"Gast2"}' where id = 'g2';
select pg_temp.ok((select data->>'name' from docs where id = 'g2') = 'Gast2', 'own guest can be renamed');
select pg_temp.ok((select created_by from docs where id = 'g2') = '00000000-0000-0000-0000-00000000000b', 'creator is recorded');

-- Shared data: everybody can organise and score.
insert into docs(coll, id, data) values ('tournaments', 't1', '{"id":"t1"}');
select pg_temp.ok(pg_temp.fails($q$ update members set is_admin = true where user_id = auth.uid() $q$), 'nobody makes themselves admin');
update members set name = 'Maxx' where user_id = auth.uid();
select pg_temp.ok((select name from members where user_id = auth.uid()) = 'Maxx', 'member can rename themselves');
select pg_temp.ok(pg_temp.fails($q$ select admin_set_password('00000000-0000-0000-0000-00000000000a', 'hallo123') $q$), 'only admins set passwords');

-- A (admin): changes B's tournament, manages guests, can't touch B's player, resets B's password.
call pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
update docs set data = data || '{"name":"T"}' where id = 't1';
select pg_temp.ok((select data->>'name' from docs where id = 't1') = 'T', 'shared tournament can be changed by others');
select pg_temp.ok((select created_by from docs where id = 't1') = '00000000-0000-0000-0000-00000000000b', 'creator stays when others change');
update docs set data = data || '{"name":"G3"}' where id = 'g2';
select pg_temp.ok((select data->>'name' from docs where id = 'g2') = 'G3', 'admin can change any guest');
update docs set data = data || '{"name":"AdminHack"}' where id = 'g1';
select pg_temp.ok((select data->>'name' from docs where id = 'g1') = 'Maxi', 'admin can''t change another account''s player');
select admin_set_password('00000000-0000-0000-0000-00000000000b', 'neues123');
delete from docs where id = 'g2';
select pg_temp.ok((select count(*) from docs where id = 'g2') = 0, 'admin can delete a guest');

-- C has no invitation.
call pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.ok((select count(*) from docs) = 0, 'outsider sees nothing');
select pg_temp.ok(pg_temp.fails($q$ insert into docs(coll, id, data) values ('tournaments', 't2', '{"id":"t2"}') $q$), 'outsider can''t write');
select pg_temp.ok(pg_temp.fails($q$ select redeem_invite('abc123', 'C') $q$), 'used invitation is refused');

-- B deletes the account: the player stays as a guest.
call pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select delete_my_account();
reset role;
select pg_temp.ok((select data->>'userId' from docs where id = 'g1') is null, 'deleted account''s player became a guest');
select pg_temp.ok((select data->>'name' from docs where id = 'g1') = 'Maxi', 'its name stays');
select pg_temp.ok(not exists (select 1 from members where name = 'Maxx'), 'member removed');
select pg_temp.ok((select used_at is not null from invites where code = 'ABC123'), 'used invitation stays used');
set role anon;
select pg_temp.ok(pg_temp.fails($q$ select count(*) from docs $q$), 'not signed in: no access');
reset role;
-- Station reports: anyone may add, nobody may read them directly, only with the reader key.
insert into station_readers (key_hash) values (encode(extensions.digest('geheim-lesen', 'sha256'), 'hex'));
set role anon;
insert into station_reports (device, session, kind, data) values ('d1', 's1', 'still', '{"i":1}');
select pg_temp.ok(pg_temp.fails($q$ select count(*) from station_reports $q$), 'station reports can''t be read directly');
select pg_temp.ok(pg_temp.fails($q$ delete from station_reports $q$), 'station reports can''t be deleted');
select pg_temp.ok(pg_temp.fails($q$ select * from station_reports_since('falsch') $q$), 'wrong reader key is refused');
select pg_temp.ok((select count(*) from station_reports_since('geheim-lesen')) = 1, 'reader key reads the reports');
select pg_temp.ok(pg_temp.fails($q$ select count(*) from station_readers $q$), 'reader keys can''t be read');
select pg_temp.ok(pg_temp.fails($q$ select station_reports_tidy(0) $q$), 'only the database itself clears reports');
reset role;
-- The reports never fill the database: old ones go, then big pictures before darts, oldest first.
truncate station_reports restart identity;
insert into station_reports (device, session, kind, created_at) values ('d1', 's1', 'log', now() - interval '15 days');
insert into station_reports (device, session, kind, image)
  select 'd1', 's1', case when i % 2 = 0 then 'dart' else 'camera' end,
    (select string_agg(md5(random()::text || i || j), '') from generate_series(1, 320) j)
  from generate_series(1, 40) i;
select pg_temp.ok((select count(*) from station_reports where kind = 'log') = 0, 'reports older than 14 days are removed while new ones arrive');
select station_reports_tidy((select sum(pg_column_size(image)) * 3 / 4 from station_reports)::bigint);
select pg_temp.ok((select count(*) between 20 and 30 from station_reports), 'reports stay within the limit');
select pg_temp.ok((select count(*) filter (where kind = 'dart') = 20 and count(*) filter (where kind = 'camera') between 1 and 19 from station_reports), 'pictures go before darts');
select pg_temp.ok((select min(id) from station_reports where kind = 'camera') > (select min(id) from station_reports where kind = 'dart'), 'oldest pictures go first');
select 'ALL DATABASE RULE CHECKS PASSED';
