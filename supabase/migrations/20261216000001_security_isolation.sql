-- Phase 1 security fixes (additive: no data is changed or deleted).
--
-- 1. Staff profile isolation: ADMIN sees only staff who share an active workspace with them (was: every profile).
-- 2. Effective archiving: an Archived workspace is invisible to non-Super-Admin staff, accepts no new registrations
--    (website or staff), and refuses staff changes, including from Super Admins, until it is restored to Active.
--    Payment confirmations and delivery updates from Razorpay / providers (service role) still apply, so money
--    received is never lost.
-- 3. Event assignment: staff with a non-empty assigned_event_ids may only read and change rows of those events
--    (empty list = every event in their workspaces, as before). Enforced in RLS (reads), in a write guard trigger
--    that also covers the SECURITY DEFINER RPCs, and in check-in with a clear scanner message.
--
-- Super Admin keeps global read access and is the only role that can restore a workspace (ws_update policy).
--
-- Before deploying, see who these rules will affect:
--   select id, name, status from public.workspaces where status <> 'Active';
--   select full_name, email, role, workspace_ids, assigned_event_ids from public.staff_profiles
--   where status = 'Active' and role <> 'SUPER_ADMIN' and cardinality(assigned_event_ids) > 0;

-- ---------------------------------------------------------------- helpers
create or replace function private.workspace_active(ws text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspaces w where w.id = ws and w.status = 'Active') $$;

-- Archived workspaces are reachable only by Super Admins (to review and restore them).
create or replace function private.in_workspace(ws text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.staff_profiles p
    where p.id = auth.uid() and p.status = 'Active'
      and (p.role = 'SUPER_ADMIN'
           or (ws = any (p.workspace_ids) and private.workspace_active(ws)))
  ) $$;

-- True when the signed-in staff member may work on this event. NULL event (row not tied to an event) is allowed.
create or replace function private.event_allowed(ev text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when ev is null then true
    else coalesce((
      select p.role = 'SUPER_ADMIN' or cardinality(p.assigned_event_ids) = 0 or ev = any (p.assigned_event_ids)
      from public.staff_profiles p where p.id = auth.uid() and p.status = 'Active'), false)
  end $$;

revoke execute on function private.workspace_active(text), private.event_allowed(text) from public, anon;
grant execute on function private.workspace_active(text), private.event_allowed(text) to authenticated, service_role;

-- ---------------------------------------------------------------- 1. staff profile isolation
drop policy if exists staff_read on public.staff_profiles;
create policy staff_read on public.staff_profiles for select to authenticated
  using (
    id = auth.uid()
    or (select private.is_super_admin())
    or ((select private.has_role(array['ADMIN']))
        and exists (select 1 from unnest(workspace_ids) w where private.in_workspace(w)))
  );

-- ---------------------------------------------------------------- 3. event assignment: reads (restrictive = ANDed with existing policies)
do $$
declare t text; col text;
begin
  foreach t in array array['events','leads','registrations','tickets','attendance','badge_logs','payments','sponsors',
                           'campaigns','messages','activities','group_bookings'] loop
    col := case t when 'events' then 'id' when 'leads' then 'interested_event_id' else 'event_id' end;
    execute format('drop policy if exists %I on public.%I', t || '_event_assignment', t);
    execute format('create policy %I on public.%I as restrictive for select to authenticated using (private.event_allowed(%I))',
                   t || '_event_assignment', t, col);
  end loop;
end $$;

-- ---------------------------------------------------------------- 2 + 3. write guard (covers direct writes and staff RPCs)
-- Staff requests (auth.uid() set): the workspace must be Active and the event must be assigned.
-- Server requests (website relay, Razorpay, providers; auth.uid() null): only new registrations / group bookings
-- in an archived workspace are refused; payment and delivery updates still apply.
create or replace function private.guard_staff_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_new jsonb := case when tg_op = 'DELETE' then null else to_jsonb(new) end;
  v_old jsonb := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  v_col text := case tg_table_name when 'events' then 'id' when 'leads' then 'interested_event_id' else 'event_id' end;
  v_row jsonb := coalesce(v_new, v_old);
  v_ws text := v_row ->> 'workspace_id';
begin
  if auth.uid() is null then
    if tg_op = 'INSERT' and tg_table_name in ('registrations', 'group_bookings')
       and v_ws is not null and not private.workspace_active(v_ws) then
      raise exception using message = 'Registrations are closed for this event.', errcode = 'P0001';
    end if;
  else
    if v_ws is not null and not private.workspace_active(v_ws) then
      raise exception using message = 'This workspace is archived. A Super Admin must restore it before changes can be made.',
                            errcode = '42501';
    end if;
    if tg_op = 'UPDATE' and (v_old ->> 'workspace_id') is distinct from v_ws
       and not private.workspace_active(v_old ->> 'workspace_id') then
      raise exception using message = 'This workspace is archived.', errcode = '42501';
    end if;
    if not private.event_allowed(v_row ->> v_col)
       or (tg_op = 'UPDATE' and not private.event_allowed(v_old ->> v_col)) then
      raise exception using message = 'You are not assigned to this event.', errcode = '42501';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke execute on function private.guard_staff_write() from public, anon, authenticated;

-- "zz_" so it runs after stamp_workspace (BEFORE triggers fire in name order) and sees the final workspace_id.
do $$
declare t text;
begin
  foreach t in array array['events','contacts','leads','registrations','tickets','attendance','badge_logs','payments',
                           'sponsors','campaigns','group_bookings'] loop
    execute format('drop trigger if exists zz_guard_staff_write on public.%I', t);
    execute format('create trigger zz_guard_staff_write before insert or update or delete on public.%I '
                   'for each row execute function private.guard_staff_write()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- check-in: clear scanner messages
-- Same as 20261212000003, plus the archived-workspace and event-assignment checks (returned as INVALID_TICKET,
-- not as an error, so the scanner shows the reason).
create or replace function private.check_in_core(p_ticket_id text, p_event_id text, p_method text, p_device text, p_scanned text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare t public.tickets; r public.registrations; a public.attendance; s public.org_settings; me jsonb := private.actor();
begin
  select * into t from public.tickets where id = p_ticket_id;
  if t.id is null then return private.invalid('Ticket identifier not found in system.', p_scanned); end if;
  select * into r from public.registrations where id = t.registration_id for update;
  if not private.in_workspace(r.workspace_id) then return private.invalid('Ticket belongs to another workspace.', p_scanned); end if;
  if not private.workspace_active(r.workspace_id) then
    return private.invalid('This workspace is archived. Check-in is closed.', p_scanned);
  end if;
  if not private.event_allowed(r.event_id) then
    return private.invalid('You are not assigned to this ticket''s event.', p_scanned);
  end if;
  if t.status = 'Revoked' or r.ticket_id is distinct from t.id then
    return private.invalid('This QR has been replaced or revoked. Ask the attendee for the latest ticket.', p_scanned);
  end if;
  if coalesce(p_event_id, '') not in ('', 'ALL') and t.event_id <> p_event_id then
    return private.invalid('Ticket is for a different event.', p_scanned);
  end if;
  if r.deleted_at is not null or r.registration_status <> 'Confirmed' then
    return private.invalid('Registration is ' || lower(r.registration_status) || ', not confirmed.', p_scanned);
  end if;
  select * into s from public.org_settings where id = 1;
  if coalesce(s.require_payment_for_check_in, true) and r.ticket_price > 0 and r.payment_status not in ('Paid', 'Complimentary') then
    return private.invalid('Payment is ' || lower(r.payment_status) || '. Send the attendee to the payment desk.', p_scanned);
  end if;

  insert into public.attendance (id, workspace_id, ticket_id, qr_token, registration_id, registration_number, event_id,
    attendee_name, category, company, checked_in_by_user_id, checked_in_by_name, method, scanner_device_id)
  values (r.id, r.workspace_id, t.id, t.qr_token, r.id, r.registration_number, r.event_id, r.full_name, r.category,
    r.company, me ->> 'id', me ->> 'name', p_method, nullif(p_device, ''))
  on conflict (id) do nothing
  returning * into a;

  if a.id is null then
    select * into a from public.attendance where id = r.id;
    return jsonb_build_object('outcome', 'ALREADY_CHECKED_IN', 'registration', to_jsonb(r), 'ticket', to_jsonb(t),
      'previous_check_in_at', a.checked_in_at, 'previous_check_in_by', a.checked_in_by_name,
      'badge_already_printed', r.badge_print_count > 0);
  end if;

  update public.registrations set checked_in = true, checked_in_at = a.checked_in_at, checked_in_by = me ->> 'name'
  where id = r.id returning * into r;
  update public.tickets set status = 'Used' where id = t.id returning * into t;
  perform private.audit(r.workspace_id, r.event_id, 'registration', r.id, 'Checked In', format('%s via %s', r.registration_number, p_method));
  return jsonb_build_object('outcome', 'SUCCESS', 'registration', to_jsonb(r), 'ticket', to_jsonb(t), 'attendance', to_jsonb(a),
    'badge_already_printed', r.badge_print_count > 0);
end $$;

-- ---------------------------------------------------------------- report who is affected (shown in the SQL Editor output)
do $$
declare v_arch int; v_assigned int;
begin
  select count(*) into v_arch from public.workspaces where status <> 'Active';
  select count(*) into v_assigned from public.staff_profiles
   where status = 'Active' and role <> 'SUPER_ADMIN' and cardinality(assigned_event_ids) > 0;
  raise notice 'security_isolation: % archived workspace(s); % active staff limited to assigned events.', v_arch, v_assigned;
end $$;
