-- Darts-App: accounts only by invitation, shared data, live updates, push subscriptions.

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
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (coll, id)
);
create index if not exists docs_coll_parent on public.docs (coll, parent);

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

create or replace function public.touch_doc() returns trigger language plpgsql as $$
begin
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

drop policy if exists members_read on public.members;
create policy members_read on public.members for select using (public.is_member());
drop policy if exists members_rename on public.members;
create policy members_rename on public.members for update using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists invites_read on public.invites;
create policy invites_read on public.invites for select using (public.is_member());
drop policy if exists invites_create on public.invites;
create policy invites_create on public.invites for insert with check (public.is_member() and created_by = auth.uid());
drop policy if exists invites_delete on public.invites;
create policy invites_delete on public.invites for delete using (public.is_member() and used_by is null);

drop policy if exists docs_all on public.docs;
create policy docs_all on public.docs for all using (public.is_member()) with check (public.is_member());

drop policy if exists push_own on public.push_subscriptions;
create policy push_own on public.push_subscriptions for all using (user_id = auth.uid()) with check (user_id = auth.uid());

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
    where code = upper(invite_code) and used_by is null;
  if not found then raise exception 'Einladung ungültig oder schon benutzt'; end if;
  insert into members (user_id, name) values (uid, display_name);
end $$;
grant execute on function public.redeem_invite(text, text) to authenticated;

-- Live updates for the shared data.
do $$ begin
  alter publication supabase_realtime add table public.docs;
exception when duplicate_object then null; end $$;
