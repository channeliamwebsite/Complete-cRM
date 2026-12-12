-- Explicit table privileges.
-- Newer Supabase projects no longer auto-grant new public tables to the API roles,
-- so every privilege the app relies on is granted here. RLS policies (migration 2)
-- still decide which rows each role sees or changes.

grant usage on schema public to authenticated, service_role;

-- Edge Functions (service role) — bypasses RLS; used only after their own auth checks.
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role, authenticated;

-- Staff (authenticated): read everything RLS allows.
grant select on all tables in schema public to authenticated;
revoke all on public.event_counters from authenticated;   -- server-only counter

-- Tables the CRM edits directly (RLS limits role + workspace).
grant insert, update, delete on public.events, public.leads, public.contacts, public.campaigns,
  public.badge_templates, public.workspaces, public.sponsors to authenticated;
grant update on public.org_settings to authenticated;
grant insert on public.activities to authenticated;

-- Column-level edits only (trusted fields change through RPCs).
grant update (full_name, email, phone, whatsapp, company, designation, city, state, category, source)
  on public.registrations to authenticated;
grant update (last_active_at) on public.staff_profiles to authenticated;

-- Public / anonymous visitors get nothing.
revoke all on all tables in schema public from anon;
