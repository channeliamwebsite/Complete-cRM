-- Row Level Security: workspace isolation + role permissions (mirrors src/services/authService.ts).
-- Trusted writes (tickets, attendance, payments, badge logs, messages, staff) happen only in
-- SECURITY DEFINER RPCs or Edge Functions using the service role.

-- ---------------------------------------------------------------- helpers
create or replace function private.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select role from public.staff_profiles where id = auth.uid() and status = 'Active' $$;

create or replace function private.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$ select private.my_role() is not null $$;

create or replace function private.is_super_admin() returns boolean
language sql stable security definer set search_path = '' as $$ select private.my_role() = 'SUPER_ADMIN' $$;

create or replace function private.has_role(roles text[]) returns boolean
language sql stable security definer set search_path = '' as $$ select coalesce(private.my_role() = any (roles), false) $$;

create or replace function private.in_workspace(ws text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.staff_profiles p
    where p.id = auth.uid() and p.status = 'Active'
      and (p.role = 'SUPER_ADMIN' or ws = any (p.workspace_ids))
  ) $$;

create or replace function private.has_perm(perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(perm = any (case private.my_role()
    when 'SUPER_ADMIN' then array['manage_registrations','approve_registrations','use_scanner','manual_check_in','manage_badges',
      'reprint_badges','manage_payments','manage_team','manage_integrations','manage_campaigns','manage_workspaces','manage_contacts','manage_events']
    when 'ADMIN' then array['manage_registrations','approve_registrations','use_scanner','manual_check_in','manage_badges',
      'reprint_badges','manage_payments','manage_campaigns','manage_contacts','manage_events']
    when 'REGISTRATION_TEAM' then array['manage_registrations','approve_registrations','use_scanner','manual_check_in','manage_badges','reprint_badges','manage_contacts']
    when 'SCANNER_VOLUNTEER' then array['use_scanner']
    when 'MARKETING_TEAM' then array['manage_campaigns','manage_contacts']
    else array[]::text[] end), false) $$;

grant usage on schema private to authenticated, service_role;
grant execute on all functions in schema private to authenticated, service_role;

-- ---------------------------------------------------------------- enable RLS everywhere
do $$
declare t text;
begin
  foreach t in array array['workspaces','staff_profiles','org_settings','integrations','events','event_counters','contacts','leads',
    'registrations','tickets','attendance','badge_templates','badge_logs','payments','sponsors','campaigns','messages','activities'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

revoke all on all tables in schema private from anon, authenticated;
revoke all on public.event_counters from anon, authenticated;
revoke all on all tables in schema public from anon;

-- ---------------------------------------------------------------- staff & org
create policy staff_read on public.staff_profiles for select to authenticated
  using (id = auth.uid() or (select private.has_role(array['SUPER_ADMIN','ADMIN'])));
-- writes: Edge Function staff-api (service role) only. Staff may update their own last_active_at.
grant update (last_active_at) on public.staff_profiles to authenticated;
create policy staff_touch_self on public.staff_profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy org_read on public.org_settings for select to authenticated using ((select private.is_staff()));
create policy org_write on public.org_settings for all to authenticated
  using ((select private.is_super_admin())) with check ((select private.is_super_admin()));

create policy integrations_read on public.integrations for select to authenticated using ((select private.is_super_admin()));

create policy ws_read on public.workspaces for select to authenticated using (private.in_workspace(id));
create policy ws_insert on public.workspaces for insert to authenticated with check ((select private.is_super_admin()));
create policy ws_update on public.workspaces for update to authenticated
  using ((select private.is_super_admin())) with check ((select private.is_super_admin()));

-- ---------------------------------------------------------------- events
create policy events_read on public.events for select to authenticated using (private.in_workspace(workspace_id));
create policy events_insert on public.events for insert to authenticated
  with check ((select private.has_perm('manage_events')) and private.in_workspace(workspace_id));
create policy events_update on public.events for update to authenticated
  using ((select private.has_perm('manage_events')) and private.in_workspace(workspace_id))
  with check (private.in_workspace(workspace_id));
create policy events_delete on public.events for delete to authenticated using ((select private.is_super_admin()));

-- ---------------------------------------------------------------- contacts / leads / sponsors
create policy contacts_read on public.contacts for select to authenticated using (private.in_workspace(workspace_id));
create policy contacts_insert on public.contacts for insert to authenticated
  with check ((select private.has_perm('manage_contacts')) and private.in_workspace(workspace_id));
create policy contacts_update on public.contacts for update to authenticated
  using ((select private.has_perm('manage_contacts')) and private.in_workspace(workspace_id))
  with check (private.in_workspace(workspace_id));
create policy contacts_delete on public.contacts for delete to authenticated
  using ((select private.has_role(array['SUPER_ADMIN','ADMIN'])) and private.in_workspace(workspace_id));

create policy leads_read on public.leads for select to authenticated using (private.in_workspace(workspace_id));
create policy leads_insert on public.leads for insert to authenticated
  with check ((select private.has_perm('manage_contacts')) and private.in_workspace(workspace_id));
create policy leads_update on public.leads for update to authenticated
  using ((select private.has_perm('manage_contacts')) and private.in_workspace(workspace_id))
  with check (private.in_workspace(workspace_id));
create policy leads_delete on public.leads for delete to authenticated
  using ((select private.has_role(array['SUPER_ADMIN','ADMIN'])) and private.in_workspace(workspace_id));

create policy sponsors_read on public.sponsors for select to authenticated using (private.in_workspace(workspace_id));
create policy sponsors_insert on public.sponsors for insert to authenticated
  with check ((select private.has_role(array['SUPER_ADMIN','ADMIN','MARKETING_TEAM'])) and private.in_workspace(workspace_id));
create policy sponsors_update on public.sponsors for update to authenticated
  using ((select private.has_role(array['SUPER_ADMIN','ADMIN','MARKETING_TEAM'])) and private.in_workspace(workspace_id))
  with check (private.in_workspace(workspace_id));
create policy sponsors_delete on public.sponsors for delete to authenticated
  using ((select private.has_role(array['SUPER_ADMIN','ADMIN'])) and private.in_workspace(workspace_id));

-- ---------------------------------------------------------------- registrations
-- Create / status / payment / ticket / check-in fields change only through RPCs.
create policy registrations_read on public.registrations for select to authenticated using (private.in_workspace(workspace_id));
create policy registrations_update on public.registrations for update to authenticated
  using ((select private.has_perm('manage_registrations')) and private.in_workspace(workspace_id))
  with check (private.in_workspace(workspace_id));
revoke insert, update, delete on public.registrations from authenticated;
grant update (full_name, email, phone, whatsapp, company, designation, city, state, category, source) on public.registrations to authenticated;

-- ---------------------------------------------------------------- campaigns
create policy campaigns_read on public.campaigns for select to authenticated using (private.in_workspace(workspace_id));
create policy campaigns_insert on public.campaigns for insert to authenticated
  with check ((select private.has_perm('manage_campaigns')) and private.in_workspace(workspace_id)
              and status in ('Draft', 'Queued') and sent_count = 0);
create policy campaigns_update on public.campaigns for update to authenticated
  using ((select private.has_perm('manage_campaigns')) and private.in_workspace(workspace_id) and status = 'Draft')
  with check (private.in_workspace(workspace_id) and status in ('Draft', 'Queued'));
create policy campaigns_delete on public.campaigns for delete to authenticated
  using ((select private.has_role(array['SUPER_ADMIN','ADMIN'])) and private.in_workspace(workspace_id) and status = 'Draft');

-- ---------------------------------------------------------------- badge templates (global)
create policy badge_templates_read on public.badge_templates for select to authenticated using ((select private.is_staff()));
create policy badge_templates_write on public.badge_templates for all to authenticated
  using ((select private.has_perm('manage_badges'))) with check ((select private.has_perm('manage_badges')));

-- ---------------------------------------------------------------- activities (append-only)
create policy activities_read on public.activities for select to authenticated using (private.in_workspace(workspace_id));
create policy activities_insert on public.activities for insert to authenticated
  with check (private.in_workspace(workspace_id) and actor_id = auth.uid()::text);
revoke update, delete on public.activities from authenticated;

-- ---------------------------------------------------------------- server-written (read-only to clients)
create policy tickets_read on public.tickets for select to authenticated
  using ((select private.has_perm('manage_registrations')) and private.in_workspace(workspace_id));
create policy attendance_read on public.attendance for select to authenticated using (private.in_workspace(workspace_id));
create policy badge_logs_read on public.badge_logs for select to authenticated using (private.in_workspace(workspace_id));
create policy payments_read on public.payments for select to authenticated
  using ((select private.has_perm('manage_payments')) and private.in_workspace(workspace_id));
create policy messages_read on public.messages for select to authenticated
  using ((select private.has_role(array['SUPER_ADMIN','ADMIN','REGISTRATION_TEAM','MARKETING_TEAM'])) and private.in_workspace(workspace_id));
revoke insert, update, delete on public.tickets, public.attendance, public.badge_logs, public.payments, public.messages,
  public.integrations, public.staff_profiles from authenticated;
grant update (last_active_at) on public.staff_profiles to authenticated;

-- ---------------------------------------------------------------- realtime (RLS applies to change feeds)
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['workspaces','events','contacts','leads','registrations','tickets','attendance','badge_templates',
      'badge_logs','payments','sponsors','campaigns','messages','activities','staff_profiles','org_settings','integrations'] loop
      execute format('alter publication supabase_realtime add table public.%I', t);
    end loop;
  end if;
end $$;
