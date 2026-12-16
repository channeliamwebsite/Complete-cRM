-- Safe workspace deletion for Super Admins (additive: new functions only; no table, policy or data changes).
--
-- A workspace can be deleted only when nothing depends on it. The only row ever deleted is the workspace row
-- itself: every workspace_id foreign key is ON DELETE NO ACTION, so nothing cascades, and payments, activity history
-- and private.audit_logs are never removed. When anything still depends on the workspace, deletion is refused with
-- the reasons and the workspace can be archived instead.
--
--   public.workspace_deletion_check(p_workspace_id)            -- counts and blockers, read-only
--   public.delete_workspace(p_workspace_id, p_confirm_name)    -- deletes only an empty workspace; typed name must match
--   public.archive_workspace(p_workspace_id)                   -- the safe alternative (restore via Edit → Active)
--
-- Every delete call, refused or successful, is recorded in private.audit_logs (it has no foreign key, so the record
-- of a deleted workspace survives it).

-- ---------------------------------------------------------------- dependents (counts + reasons)
create or replace function private.workspace_dependents(ws text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c jsonb;
  b text[] := '{}';
begin
  c := jsonb_build_object(
    'events',        (select count(*) from public.events where workspace_id = ws),
    'registrations', (select count(*) from public.registrations where workspace_id = ws),
    'attendees',     (select count(*) from public.attendance where workspace_id = ws),
    'payments',      (select count(*) from public.payments where workspace_id = ws),
    'tickets',       (select count(*) from public.tickets where workspace_id = ws),
    'users',         (select count(*) from public.staff_profiles where ws = any (workspace_ids)),
    'contacts',      (select count(*) from public.contacts where workspace_id = ws),
    'leads',         (select count(*) from public.leads where workspace_id = ws),
    'sponsors',      (select count(*) from public.sponsors where workspace_id = ws),
    'campaigns',     (select count(*) from public.campaigns where workspace_id = ws),
    'messages',      (select count(*) from public.messages where workspace_id = ws),
    'badgeLogs',     (select count(*) from public.badge_logs where workspace_id = ws),
    'groupBookings', (select count(*) from public.group_bookings where workspace_id = ws),
    'activities',    (select count(*) from public.activities where workspace_id = ws));

  if ws = 'ws_shepower' then
    b := array_append(b, 'ShePower is the primary workspace used by the website registration flow and cannot be deleted.');
  end if;
  if (c ->> 'payments')::int > 0 then
    b := array_append(b, format('%s payment record(s): financial records and payment history are never deleted.', c ->> 'payments'));
  end if;
  if (c ->> 'activities')::int > 0 then
    b := array_append(b, format('%s activity log entries: audit history is never deleted.', c ->> 'activities'));
  end if;
  if (c ->> 'events')::int > 0 then b := array_append(b, format('%s event(s) belong to this workspace.', c ->> 'events')); end if;
  if (c ->> 'registrations')::int > 0 then
    b := array_append(b, format('%s registration(s) (attendee data) belong to this workspace.', c ->> 'registrations'));
  end if;
  if (c ->> 'tickets')::int + (c ->> 'attendees')::int + (c ->> 'badgeLogs')::int > 0 then
    b := array_append(b, 'Tickets, check-in or badge records exist for this workspace.');
  end if;
  if (c ->> 'contacts')::int + (c ->> 'leads')::int + (c ->> 'sponsors')::int
     + (c ->> 'campaigns')::int + (c ->> 'messages')::int + (c ->> 'groupBookings')::int > 0 then
    b := array_append(b, 'Contacts, leads, sponsors, campaigns, messages or group bookings belong to this workspace.');
  end if;
  if (c ->> 'users')::int > 0 then
    b := array_append(b, format('%s staff account(s) are assigned to this workspace. Remove it from them in Team Management first.',
                     c ->> 'users'));
  end if;
  return jsonb_build_object('counts', c, 'blockers', to_jsonb(b), 'canDelete', cardinality(b) = 0);
end $$;
revoke execute on function private.workspace_dependents(text) from public, anon, authenticated;

create or replace function private.log_workspace_action(ws text, act text, details text) returns void
language sql security definer set search_path = '' as $$
  insert into private.audit_logs (workspace_id, entity_type, entity_id, actor_id, actor_name, action, details)
  select ws, 'workspace', ws, a ->> 'id', a ->> 'name', act, details from (select private.actor() a) x $$;
revoke execute on function private.log_workspace_action(text, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- read-only check for the confirmation dialog
create or replace function public.workspace_deletion_check(p_workspace_id text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare w public.workspaces;
begin
  if auth.uid() is null or not private.is_super_admin() then
    perform private.fail('Only a Super Admin can delete workspaces.', '42501');
  end if;
  select * into w from public.workspaces where id = p_workspace_id;
  if w.id is null then perform private.fail('Workspace not found.', 'P0002'); end if;
  return jsonb_build_object('workspace', to_jsonb(w)) || private.workspace_dependents(w.id);
end $$;

-- ---------------------------------------------------------------- delete (only when nothing depends on it)
create or replace function public.delete_workspace(p_workspace_id text, p_confirm_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare w public.workspaces; chk jsonb;
begin
  -- Refusals return a result instead of raising, so the attempt stays in the audit log.
  if auth.uid() is null or not private.is_super_admin() then
    perform private.log_workspace_action(p_workspace_id, 'Workspace Deletion Refused', 'Caller is not a Super Admin.');
    return jsonb_build_object('deleted', false, 'blockers', jsonb_build_array('Only a Super Admin can delete workspaces.'));
  end if;
  -- Row lock: a concurrent insert into any child table waits on (or is blocked by) this lock, so the check below
  -- cannot be overtaken. The foreign keys are the final safety net: the delete fails rather than cascades.
  select * into w from public.workspaces where id = p_workspace_id for update;
  if w.id is null then
    perform private.log_workspace_action(p_workspace_id, 'Workspace Deletion Refused', 'Workspace not found.');
    return jsonb_build_object('deleted', false, 'blockers', jsonb_build_array('Workspace not found.'));
  end if;
  if p_confirm_name is distinct from w.name then
    perform private.log_workspace_action(w.id, 'Workspace Deletion Refused', 'Typed name did not match.');
    return jsonb_build_object('deleted', false, 'blockers', jsonb_build_array('The typed name does not match the workspace name.'));
  end if;
  chk := private.workspace_dependents(w.id);
  if not (chk ->> 'canDelete')::boolean then
    perform private.log_workspace_action(w.id, 'Workspace Deletion Blocked',
      w.name || ': ' || array_to_string(array(select jsonb_array_elements_text(chk -> 'blockers')), ' '));
    return jsonb_build_object('deleted', false) || chk;
  end if;
  delete from public.workspaces where id = w.id;
  perform private.log_workspace_action(w.id, 'Workspace Deleted',
    format('%s (%s, brand %s, status %s) deleted; it had no dependent records.', w.name, w.id, w.brand_name, w.status));
  return jsonb_build_object('deleted', true, 'workspace', to_jsonb(w));
end $$;

-- ---------------------------------------------------------------- archive (safe alternative)
create or replace function public.archive_workspace(p_workspace_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare w public.workspaces;
begin
  if auth.uid() is null or not private.is_super_admin() then
    perform private.fail('Only a Super Admin can archive workspaces.', '42501');
  end if;
  update public.workspaces set status = 'Archived' where id = p_workspace_id returning * into w;
  if w.id is null then perform private.fail('Workspace not found.', 'P0002'); end if;
  perform private.log_workspace_action(w.id, 'Workspace Archived', w.name || ' archived instead of deleted.');
  return to_jsonb(w);
end $$;

revoke execute on function public.workspace_deletion_check(text), public.delete_workspace(text, text),
  public.archive_workspace(text) from public, anon;
grant execute on function public.workspace_deletion_check(text), public.delete_workspace(text, text),
  public.archive_workspace(text) to authenticated;
