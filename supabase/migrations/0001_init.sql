-- Darts-App: accounts only by invitation, shared data, live updates, push subscriptions.
-- Run this whole file once in the Supabase SQL editor. Running it again is safe.
--
-- Rules:
-- - Only members (people who redeemed an invitation) can read or write anything.
-- - Seasons, tournaments and games are shared: every member can score and organise.
-- - A player that belongs to an account can only be changed by that account.
--   Nobody can delete it (deleting your own account turns it into a guest, so old games stay).
-- - Guests (players without account) can be changed or deleted by whoever added them, or by an admin.

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.members (
  user_id uuid primary key references auth.users on delete cascade,
  name text not null,
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.invites (
  code text primary key,
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  used_by uuid references auth.users on delete set null,
  used_at timestamptz
);

create table if not exists public.docs (
  coll text not null,
  id text not null,
  parent text,
  data jsonb not null,
  created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (coll, id)
);
alter table public.docs add column if not exists created_by uuid default auth.uid();
create index if not exists docs_coll_parent on public.docs (coll, parent);
-- One player per account.
create unique index if not exists docs_one_player_per_account on public.docs ((data->>'userId')) where coll = 'players' and data->>'userId' is not null;

create table if not exists public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references auth.users on delete cascade,
  subscription jsonb not null,
  created_at timestamptz not null default now()
);

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where user_id = auth.uid());
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where user_id = auth.uid() and is_admin);
$$;

-- May the current account change or delete this player row?
create or replace function public.may_edit_player(d jsonb, creator uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when d->>'userId' is not null then d->>'userId' = auth.uid()::text
    else creator = auth.uid() or public.is_admin()
  end;
$$;

create or replace function public.touch_doc() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
  else
    new.created_by := old.created_by;
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
drop trigger if exists docs_touch on public.docs;
create trigger docs_touch before insert or update on public.docs for each row execute function public.touch_doc();

alter table public.members enable row level security;
alter table public.invites enable row level security;
alter table public.docs enable row level security;
alter table public.push_subscriptions enable row level security;

-- New Supabase projects no longer open tables to the app automatically: grant explicitly.
revoke all on public.members, public.invites, public.docs, public.push_subscriptions from anon;
grant select, update on public.members to authenticated;
grant select, insert, delete on public.invites to authenticated;
grant select, insert, update, delete on public.docs to authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;

drop policy if exists members_read on public.members;
create policy members_read on public.members for select to authenticated using (public.is_member());
drop policy if exists members_rename on public.members;
create policy members_rename on public.members for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
-- Only the name may be changed by the member (is_admin stays as it is).
revoke update on public.members from authenticated;
grant update (name) on public.members to authenticated;

drop policy if exists invites_read on public.invites;
create policy invites_read on public.invites for select to authenticated using (public.is_member());
drop policy if exists invites_create on public.invites;
create policy invites_create on public.invites for insert to authenticated with check (public.is_member() and created_by = auth.uid() and used_by is null and used_at is null);
drop policy if exists invites_delete on public.invites;
create policy invites_delete on public.invites for delete to authenticated using (public.is_member() and used_at is null);

drop policy if exists docs_all on public.docs;
drop policy if exists docs_read on public.docs;
create policy docs_read on public.docs for select to authenticated using (public.is_member());
drop policy if exists docs_insert on public.docs;
create policy docs_insert on public.docs for insert to authenticated with check (
  public.is_member() and (coll <> 'players' or data->>'userId' is null or data->>'userId' = auth.uid()::text)
);
drop policy if exists docs_update on public.docs;
create policy docs_update on public.docs for update to authenticated
  using (public.is_member() and (coll <> 'players' or public.may_edit_player(data, created_by)))
  with check (public.is_member() and (coll <> 'players' or public.may_edit_player(data, created_by)));
drop policy if exists docs_delete on public.docs;
create policy docs_delete on public.docs for delete to authenticated using (
  public.is_member() and (coll <> 'players' or (data->>'userId' is null and public.may_edit_player(data, created_by)))
);

drop policy if exists push_own on public.push_subscriptions;
create policy push_own on public.push_subscriptions for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Before signing up: is this invitation code usable? (START works only while nobody is in yet.)
create or replace function public.invite_ok(invite_code text) returns boolean
language sql stable security definer set search_path = public as $$
  select (upper(invite_code) = 'START' and not exists (select 1 from members))
      or exists (select 1 from invites where code = upper(invite_code) and used_at is null);
$$;
grant execute on function public.invite_ok(text) to anon, authenticated;

-- Join the group with an invitation code. The very first account joins with the code START.
create or replace function public.redeem_invite(invite_code text, display_name text) returns void
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Nicht angemeldet'; end if;
  if exists (select 1 from members where user_id = uid) then return; end if;
  if not exists (select 1 from members) and upper(invite_code) = 'START' then
    insert into members (user_id, name, is_admin) values (uid, display_name, true);
    return;
  end if;
  update invites set used_by = uid, used_at = now()
    where code = upper(invite_code) and used_at is null;
  if not found then raise exception 'Einladung ungültig oder schon benutzt'; end if;
  insert into members (user_id, name) values (uid, display_name);
end $$;
revoke execute on function public.redeem_invite(text, text) from public, anon;
grant execute on function public.redeem_invite(text, text) to authenticated;

-- "I already played as a guest": link a guest player to my account (only if I have no player yet).
create or replace function public.claim_player(player_id text) returns void
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
begin
  if not public.is_member() then raise exception 'Kein Mitglied'; end if;
  if exists (select 1 from docs where coll = 'players' and data->>'userId' = uid::text) then
    raise exception 'Du hast schon einen Spieler';
  end if;
  update docs set data = jsonb_set(data, '{userId}', to_jsonb(uid::text))
    where coll = 'players' and id = player_id and data->>'userId' is null;
  if not found then raise exception 'Diesen Gast gibt es nicht mehr'; end if;
end $$;
revoke execute on function public.claim_player(text) from public, anon;
grant execute on function public.claim_player(text) to authenticated;

-- Delete my own account. My player stays as a guest so old games and tables keep their names.
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'Nicht angemeldet'; end if;
  update docs set data = (data - 'userId') || jsonb_build_object('updatedAt', (extract(epoch from now()) * 1000)::bigint)
    where coll = 'players' and data->>'userId' = uid::text;
  delete from auth.users where id = uid;
end $$;
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- Admin: set a new password for someone who forgot theirs (the app sends no e-mails).
create or replace function public.admin_set_password(member_id uuid, new_password text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.is_admin() then raise exception 'Nur für Admins'; end if;
  if length(new_password) < 6 then raise exception 'Passwort zu kurz (mindestens 6 Zeichen)'; end if;
  if not exists (select 1 from members where user_id = member_id) then raise exception 'Kein Mitglied'; end if;
  update auth.users set encrypted_password = extensions.crypt(new_password, extensions.gen_salt('bf')), updated_at = now()
    where id = member_id;
end $$;
revoke execute on function public.admin_set_password(uuid, text) from public, anon;
grant execute on function public.admin_set_password(uuid, text) to authenticated;

-- Admin: make another member admin too (or take it back; never your own).
create or replace function public.admin_set_admin(member_id uuid, make_admin boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Nur für Admins'; end if;
  if member_id = auth.uid() then raise exception 'Nicht bei dir selbst'; end if;
  update members set is_admin = make_admin where user_id = member_id;
end $$;
revoke execute on function public.admin_set_admin(uuid, boolean) from public, anon;
grant execute on function public.admin_set_admin(uuid, boolean) to authenticated;

-- Helpers used by row level security must not be callable as a way to probe data.
revoke execute on function public.may_edit_player(jsonb, uuid) from public, anon;
grant execute on function public.may_edit_player(jsonb, uuid) to authenticated;
grant execute on function public.is_member() to authenticated;
grant execute on function public.is_admin() to authenticated;

-- Live updates for the shared data.
do $$ begin
  alter publication supabase_realtime add table public.docs;
exception when duplicate_object then null; end $$;
