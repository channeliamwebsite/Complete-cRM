-- Remove default TABLE privileges for anon and authenticated on new tables in schema public.
-- Production showed that the defaults for owners postgres and supabase_admin grant ALL
-- (including TRUNCATE and MAINTAIN) to anon and authenticated on every new table.
-- Every privilege the CRM needs is granted explicitly (migration 5), so future migrations
-- must also grant explicitly. Existing tables, RLS policies, functions, sequences and data
-- are not changed. service_role and postgres keep their privileges.
-- Safe to re-run: revoking a privilege that is not granted does nothing.

-- Tables created by postgres (all CRM migrations run as postgres).
alter default privileges for role postgres in schema public
  revoke all on tables from anon, authenticated;

-- Tables created by supabase_admin. Changing another role's defaults requires membership in
-- that role (or superuser). The SQL Editor's postgres role is usually not a member of
-- supabase_admin, so this step is skipped with a warning instead of failing the migration.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'supabase_admin') then
    raise notice 'Role supabase_admin does not exist; skipped.';
  elsif pg_has_role(current_user, 'supabase_admin', 'MEMBER')
     or (select rolsuper from pg_roles where rolname = current_user) then
    execute 'alter default privileges for role supabase_admin in schema public revoke all on tables from anon, authenticated';
  else
    raise warning 'Not permitted to change supabase_admin default privileges as %; skipped. Tables created by supabase_admin will still grant ALL to anon and authenticated.', current_user;
  end if;
exception when insufficient_privilege then
  raise warning 'Not permitted to change supabase_admin default privileges as %; skipped.', current_user;
end $$;
