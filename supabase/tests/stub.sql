-- Minimal stand-in for what Supabase provides (roles, auth schema, auth.uid(), realtime publication),
-- so the database rules can be tested on a plain Postgres.
do $$ begin create role anon nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
create schema auth;
create schema extensions;
grant usage on schema auth, public, extensions to anon, authenticated;
create table auth.users (id uuid primary key, encrypted_password text, updated_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant execute on function auth.uid() to anon, authenticated;
create publication supabase_realtime;
