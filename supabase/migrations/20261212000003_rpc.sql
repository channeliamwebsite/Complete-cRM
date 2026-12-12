-- Trusted operations as PostgreSQL functions (atomic; replaces Firestore transactions / Cloud Functions).
-- Public wrappers check auth.uid(), role and workspace; private.* hold shared logic.
-- Results are snake_case JSON; the frontend gateway converts them to the existing camelCase types.

-- ---------------------------------------------------------------- utilities
create or replace function private.fail(msg text, code text default 'P0001') returns void
language plpgsql set search_path = '' as $$ begin raise exception using message = msg, errcode = code; end $$;

create or replace function private.require_perm(perm text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then perform private.fail('Sign in required.', '42501'); end if;
  if not private.has_perm(perm) then perform private.fail('Your role cannot perform this action.', '42501'); end if;
end $$;

create or replace function private.require_ws(ws text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not private.in_workspace(ws) then
    perform private.fail('This record belongs to a workspace you are not assigned to.', '42501');
  end if;
end $$;

create or replace function private.actor() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((select jsonb_build_object('id', id::text, 'name', full_name) from public.staff_profiles where id = auth.uid()),
                  jsonb_build_object('id', 'system', 'name', 'System')) $$;

create or replace function private.audit(p_ws text, p_event text, p_type text, p_entity text, p_action text, p_details text)
returns void language plpgsql security definer set search_path = '' as $$
declare a jsonb := private.actor();
begin
  insert into private.audit_logs (workspace_id, event_id, entity_type, entity_id, actor_id, actor_name, action, details)
  values (p_ws, p_event, p_type, p_entity, a ->> 'id', a ->> 'name', p_action, p_details);
  if p_ws is not null then
    insert into public.activities (workspace_id, entity_type, entity_id, event_id, actor_id, actor_name, action, details)
    values (p_ws, p_type, p_entity, p_event, a ->> 'id', a ->> 'name', p_action, coalesce(p_details, ''));
  end if;
end $$;

create or replace function private.new_ticket_token() returns text
language sql volatile set search_path = '' as $$
  select 'CQ1.' || rtrim(translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/', '-_'), '=') $$;

create or replace function private.ticket_id(token text) returns text
language sql immutable set search_path = '' as $$ select encode(extensions.digest(token, 'sha256'), 'hex') $$;

create or replace function private.is_ticket_eligible(r public.registrations) returns boolean
language sql immutable set search_path = '' as $$
  select r.registration_status = 'Confirmed' and r.deleted_at is null
     and (r.payment_status in ('Paid', 'Complimentary') or r.ticket_price = 0) $$;

-- ---------------------------------------------------------------- notifications queue
create or replace function private.queue_notification(
  p_registration_id text, p_kind text, p_channel text,
  p_resend boolean default false, p_campaign_id text default null,
  p_subject text default null, p_body text default null, p_template text default null, p_ticket_id text default null
) returns public.messages language plpgsql security definer set search_path = '' as $$
declare
  r public.registrations; e public.events; m public.messages;
  v_key text; v_addr text; v_subject text; v_body text;
begin
  select * into r from public.registrations where id = p_registration_id;
  if r.id is null then perform private.fail('Registration not found for notification.'); end if;
  select * into e from public.events where id = r.event_id;
  v_key := case when p_resend then null
                else r.id || '_' || p_kind || '_' || p_channel || coalesce('_' || p_campaign_id, '') end;
  if v_key is not null then
    select * into m from public.messages where dedupe_key = v_key;
    if m.id is not null then return m; end if;
  end if;
  v_addr := case when p_channel = 'Email' then r.email else coalesce(nullif(r.whatsapp, ''), r.phone) end;
  v_subject := case p_kind
    when 'registration' then format('Registration received — %s (%s)', e.name, r.registration_number)
    when 'payment' then format('Payment confirmed — %s (%s)', e.name, r.registration_number)
    when 'ticket' then format('Your QR ticket — %s (%s)', e.name, r.registration_number)
    when 'reminder' then format('Reminder: %s on %s', e.name, e.start_date)
    else coalesce(p_subject, e.name, 'Update') end;
  v_body := case p_kind
    when 'registration' then format('Hello %s, we have received your registration %s for %s. %s', r.full_name, r.registration_number, e.name,
                               case when r.payment_status = 'Pending' then 'Complete payment to receive your QR ticket.' else '' end)
    when 'payment' then format('Hello %s, your payment for %s (%s) is confirmed.', r.full_name, e.name, r.registration_number)
    when 'ticket' then format('Hello %s, your QR ticket for %s is attached. Registration ID %s. Venue: %s, %s on %s %s. Show the QR at the registration desk.',
                         r.full_name, e.name, r.registration_number, e.venue, e.city, e.start_date, e.start_time)
    when 'reminder' then format('Hello %s, see you at %s on %s %s, %s. Keep your QR ticket ready.', r.full_name, e.name, e.start_date, e.start_time, e.venue)
    else replace(replace(replace(coalesce(p_body, ''), '{{name}}', r.full_name), '{{event}}', coalesce(e.name, '')), '{{ticket_id}}', r.registration_number) end;

  insert into public.messages (dedupe_key, workspace_id, contact_id, registration_id, event_id, campaign_id, ticket_id, kind,
    recipient_name, recipient_address, channel, type, whatsapp_template, subject, body, status, provider_response_note)
  values (v_key, r.workspace_id, r.contact_id, r.id, r.event_id, p_campaign_id, p_ticket_id, p_kind,
    r.full_name, coalesce(v_addr, ''), p_channel,
    case p_kind when 'registration' then 'Registration Confirmation' when 'payment' then 'Payment Notification'
                when 'ticket' then 'QR Ticket Delivery' when 'reminder' then 'Follow-up Message' else 'Campaign Message' end,
    p_template, case when p_channel = 'Email' then v_subject end, v_body,
    case when coalesce(v_addr, '') = '' then 'Failed' else 'Queued' end,
    case when coalesce(v_addr, '') = '' then 'No recipient address on registration.' else 'Queued for provider.' end)
  on conflict (dedupe_key) do nothing
  returning * into m;
  if m.id is null then select * into m from public.messages where dedupe_key = v_key; end if;
  return m;
end $$;

-- ---------------------------------------------------------------- tickets
create or replace function private.issue_ticket_core(p_registration_id text, p_rotate boolean, out ticket public.tickets, out created boolean)
language plpgsql security definer set search_path = '' as $$
declare r public.registrations; cur public.tickets; v_token text;
begin
  select * into r from public.registrations where id = p_registration_id for update;
  if r.id is null then perform private.fail('Registration not found.'); end if;
  if not private.is_ticket_eligible(r) then
    perform private.fail('A QR ticket is issued only for confirmed registrations with payment completed or complimentary.');
  end if;
  select * into cur from public.tickets where registration_id = r.id and status <> 'Revoked';
  if cur.id is not null and not p_rotate then ticket := cur; created := false; return; end if;
  if cur.id is not null then
    update public.tickets set status = 'Revoked', revoked_at = now() where id = cur.id;
  end if;
  v_token := private.new_ticket_token();
  insert into public.tickets (id, workspace_id, registration_id, registration_number, event_id, qr_token, regenerated_count)
  values (private.ticket_id(v_token), r.workspace_id, r.id, r.registration_number, r.event_id, v_token,
          coalesce(cur.regenerated_count + 1, 0))
  returning * into ticket;
  update public.registrations set ticket_id = ticket.id where id = r.id;
  perform private.audit(r.workspace_id, r.event_id, 'ticket', ticket.id,
    case when p_rotate and cur.id is not null then 'Ticket Regenerated' else 'Ticket Issued' end, r.registration_number);
  created := true;
end $$;

create or replace function private.issue_and_deliver(p_registration_id text) returns public.tickets
language plpgsql security definer set search_path = '' as $$
declare res record;
begin
  select * into res from private.issue_ticket_core(p_registration_id, false);
  if res.created then
    perform private.queue_notification(p_registration_id, 'ticket', 'Email', p_ticket_id => (res.ticket).id);
    perform private.queue_notification(p_registration_id, 'ticket', 'WhatsApp', p_ticket_id => (res.ticket).id);
  end if;
  return res.ticket;
end $$;

-- ---------------------------------------------------------------- registration core
create or replace function private.create_registration_core(p jsonb, p_origin text, p_pay_override text default null, p_reg_override text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  e public.events; r public.registrations; v_tier jsonb; v_price numeric; v_seq int; v_contact text;
  v_name text := btrim(coalesce(p ->> 'fullName', ''));
  v_email text := private.norm_email(p ->> 'email');
  v_phone text := btrim(coalesce(p ->> 'phone', ''));
  v_cat text := coalesce(nullif(p ->> 'category', ''), 'Delegate');
  v_errors text[] := '{}';
begin
  if length(v_name) < 2 then v_errors := array_append(v_errors, 'fullName is required'); end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_errors := array_append(v_errors, 'email is invalid'); end if;
  if length(regexp_replace(v_phone, '\D', '', 'g')) not between 10 and 15 then v_errors := array_append(v_errors, 'phone must have 10–15 digits'); end if;
  if not (v_cat = any (array['Delegate','Media','Student','Speaker','VIP','Sponsor','Organiser','Volunteer'])
          or (p_origin = 'staff' and v_cat = 'Partner')) then
    v_errors := array_append(v_errors, 'category must be one of Delegate, Media, Student, Speaker, VIP, Sponsor, Organiser, Volunteer');
  end if;
  if coalesce(p ->> 'eventId', p ->> 'eventCode') is null then v_errors := array_append(v_errors, 'eventId or eventCode is required'); end if;
  if cardinality(v_errors) > 0 then perform private.fail('Invalid registration: ' || array_to_string(v_errors, '; ') || '.', '22023'); end if;

  if p ? 'eventId' then select * into e from public.events where id = p ->> 'eventId';
  else select * into e from public.events where code = upper(p ->> 'eventCode'); end if;
  if e.id is null then perform private.fail('Event not found.', 'P0002'); end if;
  if e.status in ('Archived', 'Completed', 'Draft') then perform private.fail('Registrations are closed for this event.'); end if;
  if p_origin = 'website' and e.registration_close_date <> ''
     and (now() at time zone 'Asia/Kolkata')::date::text > e.registration_close_date then
    perform private.fail('Registration for this event has closed.');
  end if;
  if p_origin = 'staff' then perform private.require_ws(e.workspace_id); end if;

  select t into v_tier from jsonb_array_elements(e.ticket_tiers) t
  order by (lower(t ->> 'name') = lower(coalesce(p ->> 'ticketType', ''))) desc, (t ->> 'category' = v_cat) desc limit 1;
  if v_tier is null and p_origin = 'website' then perform private.fail('No ticket type configured for this event.'); end if;
  v_price := coalesce((v_tier ->> 'price')::numeric, 0);   -- price always from the server-side tier

  -- Duplicate: same event + email or phone, not cancelled/rejected
  select * into r from public.registrations
  where event_id = e.id and registration_status not in ('Cancelled', 'Rejected')
    and (email_norm = v_email or (phone_norm <> '' and phone_norm = private.norm_phone(v_phone)))
  limit 1;
  if r.id is not null then return jsonb_build_object('registration', to_jsonb(r), 'duplicate', true); end if;

  insert into public.event_counters (event_id, last_number) values (e.id, 1)
  on conflict (event_id) do update set last_number = public.event_counters.last_number + 1
  returning last_number into v_seq;

  select id into v_contact from public.contacts where workspace_id = e.workspace_id and email_norm = v_email limit 1;
  if v_contact is null then
    insert into public.contacts (workspace_id, full_name, email, phone, whatsapp, company, designation, location, category, tags, previous_event_ids)
    values (e.workspace_id, v_name, v_email, v_phone, coalesce(nullif(p ->> 'whatsapp', ''), v_phone),
      coalesce(p ->> 'company', ''), coalesce(p ->> 'designation', ''),
      concat_ws(', ', nullif(p ->> 'city', ''), nullif(p ->> 'state', '')),
      case v_cat when 'Delegate' then 'Entrepreneurs' when 'Media' then 'Media' when 'Student' then 'Students' when 'Speaker' then 'Speakers'
                 when 'VIP' then 'VIPs' when 'Sponsor' then 'Sponsors' else 'Partners' end,
      array[v_cat], array[e.id])
    returning id into v_contact;
  else
    update public.contacts set previous_event_ids = array(select distinct unnest(previous_event_ids || e.id)) where id = v_contact;
  end if;

  begin
    insert into public.registrations (workspace_id, registration_number, event_id, contact_id, full_name, email, phone, whatsapp,
      company, designation, city, state, category, ticket_type, ticket_price, source, payment_status, registration_status)
    values (e.workspace_id, e.code || '-' || lpad(v_seq::text, 4, '0'), e.id, v_contact, v_name, v_email, v_phone,
      coalesce(nullif(p ->> 'whatsapp', ''), v_phone), coalesce(p ->> 'company', ''), coalesce(p ->> 'designation', ''),
      coalesce(p ->> 'city', ''), coalesce(p ->> 'state', ''), v_cat,
      coalesce(v_tier ->> 'name', nullif(p ->> 'ticketType', ''), 'Pass'), v_price,
      coalesce(nullif(p ->> 'source', ''), case when p_origin = 'website' then 'Website' else 'Manual Entry' end),
      coalesce(p_pay_override, case when v_price = 0 then 'Complimentary' else 'Pending' end),
      coalesce(p_reg_override, case when v_price = 0 then 'Confirmed' else 'Pending' end))
    returning * into r;
  exception when unique_violation then
    -- concurrent duplicate submission: return the winner
    select * into r from public.registrations
    where event_id = e.id and registration_status not in ('Cancelled', 'Rejected')
      and (email_norm = v_email or (phone_norm <> '' and phone_norm = private.norm_phone(v_phone))) limit 1;
    return jsonb_build_object('registration', to_jsonb(r), 'duplicate', true);
  end;

  perform private.audit(e.workspace_id, e.id, 'registration', r.id, 'Registration Created',
    format('%s (%s) as %s via %s', v_name, r.registration_number, v_cat, p_origin));
  perform private.queue_notification(r.id, 'registration', 'Email');
  perform private.queue_notification(r.id, 'registration', 'WhatsApp');
  if private.is_ticket_eligible(r) then perform private.issue_and_deliver(r.id); end if;
  select * into r from public.registrations where id = r.id;
  return jsonb_build_object('registration', to_jsonb(r), 'duplicate', false);
end $$;

-- ---------------------------------------------------------------- public RPCs: registrations
create or replace function public.admin_create_registration(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare res jsonb; v_comp boolean := p ->> 'paymentStatus' = 'Complimentary';
begin
  perform private.require_perm('manage_registrations');
  -- 'Paid' is never accepted from a form; only Complimentary (and Confirmed) overrides.
  res := private.create_registration_core(p, 'staff',
    case when v_comp then 'Complimentary' end,
    case when v_comp or p ->> 'registrationStatus' = 'Confirmed' then 'Confirmed' end);
  if (res ->> 'duplicate')::boolean then
    perform private.fail(format('%s is already registered (%s).', res -> 'registration' ->> 'full_name',
      res -> 'registration' ->> 'registration_number'), '23505');
  end if;
  return res -> 'registration';
end $$;

create or replace function public.website_registration(p jsonb) returns jsonb
language sql security definer set search_path = '' as $$ select private.create_registration_core(p, 'website') $$;

create or replace function public.set_registration_status(p_registration_id text, p_action text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.registrations;
begin
  if p_action not in ('approve', 'reject', 'cancel', 'delete') then perform private.fail('Unknown action.', '22023'); end if;
  perform private.require_perm(case when p_action in ('approve', 'reject') then 'approve_registrations' else 'manage_registrations' end);
  select * into r from public.registrations where id = p_registration_id for update;
  if r.id is null then perform private.fail('Registration not found.', 'P0002'); end if;
  perform private.require_ws(r.workspace_id);
  if p_action = 'delete' and r.checked_in then perform private.fail('Checked-in registrations cannot be deleted.'); end if;
  update public.registrations set
    registration_status = case p_action when 'approve' then 'Confirmed' when 'reject' then 'Rejected' else 'Cancelled' end,
    payment_status = case when p_action = 'approve' and ticket_price = 0 then 'Complimentary' else payment_status end,
    deleted_at = case when p_action = 'delete' then now() else deleted_at end
  where id = r.id returning * into r;
  if r.registration_status <> 'Confirmed' and r.ticket_id is not null then
    update public.tickets set status = 'Revoked', revoked_at = now() where id = r.ticket_id and status <> 'Revoked';
  end if;
  perform private.audit(r.workspace_id, r.event_id, 'registration', r.id, 'Registration ' || p_action, r.registration_number);
  if p_action = 'approve' and private.is_ticket_eligible(r) then perform private.issue_and_deliver(r.id); end if;
  select * into r from public.registrations where id = r.id;
  return to_jsonb(r);
end $$;

-- ---------------------------------------------------------------- public RPCs: tickets
create or replace function public.issue_ticket(p_registration_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare ws text;
begin
  perform private.require_perm('manage_registrations');
  select workspace_id into ws from public.registrations where id = p_registration_id;
  perform private.require_ws(ws);
  return to_jsonb(private.issue_and_deliver(p_registration_id));
end $$;

create or replace function public.regenerate_ticket(p_registration_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare ws text; res record;
begin
  perform private.require_perm('manage_registrations');
  select workspace_id into ws from public.registrations where id = p_registration_id;
  perform private.require_ws(ws);
  select * into res from private.issue_ticket_core(p_registration_id, true);
  return to_jsonb(res.ticket);
end $$;

create or replace function public.send_ticket(p_registration_id text, p_channel text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.registrations; m public.messages;
begin
  perform private.require_perm('manage_registrations');
  select * into r from public.registrations where id = p_registration_id;
  if r.id is null then perform private.fail('Registration not found.', 'P0002'); end if;
  perform private.require_ws(r.workspace_id);
  if p_channel not in ('Email', 'WhatsApp') then perform private.fail('Invalid channel.', '22023'); end if;
  if r.ticket_id is null then perform private.fail('Issue the QR ticket first.'); end if;
  m := private.queue_notification(r.id, 'ticket', p_channel, true, p_ticket_id => r.ticket_id);
  update public.tickets set last_sent_email_at = case when p_channel = 'Email' then now() else last_sent_email_at end,
                            last_sent_whats_app_at = case when p_channel = 'WhatsApp' then now() else last_sent_whats_app_at end
  where id = r.ticket_id;
  return to_jsonb(m);
end $$;

-- ---------------------------------------------------------------- check-in
create or replace function private.invalid(reason text, scanned text) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('outcome', 'INVALID_TICKET', 'reason', reason, 'scanned_token', scanned) $$;

create or replace function private.check_in_core(p_ticket_id text, p_event_id text, p_method text, p_device text, p_scanned text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare t public.tickets; r public.registrations; a public.attendance; s public.org_settings; me jsonb := private.actor();
begin
  select * into t from public.tickets where id = p_ticket_id;
  if t.id is null then return private.invalid('Ticket identifier not found in system.', p_scanned); end if;
  select * into r from public.registrations where id = t.registration_id for update;
  if not private.in_workspace(r.workspace_id) then return private.invalid('Ticket belongs to another workspace.', p_scanned); end if;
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

create or replace function public.check_in_ticket(p_token text, p_event_id text default null, p_method text default 'Camera QR', p_device_id text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_scan text := left(btrim(coalesce(p_token, '')), 200); v_tid text;
begin
  perform private.require_perm('use_scanner');
  if p_method not in ('Camera QR', 'Image QR', 'Manual Search') then p_method := 'Camera QR'; end if;
  if v_scan = '' then return private.invalid('Empty scan.', v_scan); end if;
  if v_scan ~ '^CQ1\.[A-Za-z0-9_-]{16,64}$' then
    return private.check_in_core(private.ticket_id(v_scan), p_event_id, p_method, p_device_id, v_scan);
  end if;
  -- Typed registration number = manual check-in: needs authorisation.
  if not private.has_perm('manual_check_in') then
    return private.invalid('Registration-number entry needs an authorised user. Scan the QR code instead.', v_scan);
  end if;
  if coalesce(p_event_id, '') in ('', 'ALL') then return private.invalid('Select the event gate first.', v_scan); end if;
  select ticket_id into v_tid from public.registrations where event_id = p_event_id and registration_number = upper(v_scan);
  if v_tid is null then return private.invalid('No active ticket for that registration number.', v_scan); end if;
  return private.check_in_core(v_tid, p_event_id, 'Manual Search', p_device_id, v_scan);
end $$;

create or replace function public.manual_check_in(p_registration_id text, p_device_id text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.registrations;
begin
  perform private.require_perm('manual_check_in');
  select * into r from public.registrations where id = p_registration_id;
  if r.id is null then perform private.fail('Registration not found.', 'P0002'); end if;
  perform private.require_ws(r.workspace_id);
  if r.ticket_id is null then return private.invalid('No active QR ticket. Confirm registration and payment first.', r.registration_number); end if;
  return private.check_in_core(r.ticket_id, r.event_id, 'Manual Search', p_device_id, r.registration_number);
end $$;

-- ---------------------------------------------------------------- badge printing
create or replace function public.record_badge_print(
  p_registration_id text, p_status text, p_method text default 'Browser Dialog',
  p_station_id text default null, p_reprint_reason text default null, p_failure_reason text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.registrations; l public.badge_logs; v_reprint boolean; me jsonb := private.actor();
begin
  if not (private.has_perm('use_scanner') or private.has_perm('manage_badges')) then
    perform private.fail('Your role cannot print badges.', '42501');
  end if;
  if p_status not in ('Sent to Print Dialog', 'Printed', 'Failed') then perform private.fail('Invalid print status.', '22023'); end if;
  if p_method not in ('Browser Dialog', 'Print Agent', 'PDF Download') then p_method := 'Browser Dialog'; end if;
  select * into r from public.registrations where id = p_registration_id for update;   -- serialises stations
  if r.id is null then perform private.fail('Registration not found.', 'P0002'); end if;
  perform private.require_ws(r.workspace_id);
  if r.registration_status <> 'Confirmed' then perform private.fail('Badges print only for confirmed registrations.'); end if;
  v_reprint := r.badge_print_count > 0;
  if v_reprint and p_status <> 'Failed' then
    if not private.has_perm('reprint_badges') then perform private.fail('Badge already printed. Reprint needs an authorised user.', '42501'); end if;
    if length(btrim(coalesce(p_reprint_reason, ''))) < 3 then perform private.fail('A reprint reason is required.', '22023'); end if;
  end if;
  insert into public.badge_logs (workspace_id, registration_id, registration_number, attendee_name, event_id, category, printed_by,
    is_reprint, print_status, print_method, reprint_reason, station_id, failure_reason)
  values (r.workspace_id, r.id, r.registration_number, r.full_name, r.event_id, r.category, me ->> 'name',
    v_reprint, p_status, p_method, nullif(btrim(coalesce(p_reprint_reason, '')), ''), nullif(p_station_id, ''), nullif(p_failure_reason, ''))
  returning * into l;
  if p_status <> 'Failed' then update public.registrations set badge_print_count = badge_print_count + 1 where id = r.id; end if;
  update public.attendance set badge_print_status = p_status where id = r.id;
  perform private.audit(r.workspace_id, r.event_id, 'registration', r.id,
    case when v_reprint then 'Badge Reprinted' else 'Badge Printed' end, format('%s · %s · %s', r.registration_number, p_status, p_method));
  return to_jsonb(l);
end $$;

-- ---------------------------------------------------------------- manual payments (Razorpay is added with its Edge Functions later)
create or replace function public.record_manual_payment(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.registrations; pay public.payments; v_status text := p ->> 'status'; v_method text := p ->> 'method';
        v_amount numeric := coalesce((p ->> 'amount')::numeric, -1);
begin
  perform private.require_perm('manage_payments');
  select * into r from public.registrations where id = p ->> 'registrationId' for update;
  if r.id is null then perform private.fail('Registration not found.', 'P0002'); end if;
  perform private.require_ws(r.workspace_id);
  if v_amount < 0 then perform private.fail('Amount must be zero or more.', '22023'); end if;
  if v_status not in ('Paid', 'Pending', 'Failed', 'Complimentary') then perform private.fail('Invalid payment status.', '22023'); end if;
  if v_method like 'Razorpay%' and v_status = 'Paid' then
    perform private.fail('Razorpay payments are confirmed only by verified gateway callbacks.', '42501');
  end if;
  insert into public.payments (workspace_id, transaction_id, registration_id, registration_number, attendee_name, event_id,
    amount, method, status, gateway_reference, verified_by_backend, notes)
  values (r.workspace_id, 'TXN-' || upper(encode(extensions.gen_random_bytes(5), 'hex')), r.id, r.registration_number, r.full_name,
    r.event_id, v_amount, v_method, v_status, coalesce(p ->> 'gatewayReference', ''), false, p ->> 'notes')
  returning * into pay;
  if v_status in ('Paid', 'Complimentary') then
    update public.registrations set payment_status = v_status, amount_paid = amount_paid + v_amount,
      registration_status = case when registration_status = 'Pending' then 'Confirmed' else registration_status end
    where id = r.id returning * into r;
    perform private.queue_notification(r.id, 'payment', 'Email');
    perform private.queue_notification(r.id, 'payment', 'WhatsApp');
    if private.is_ticket_eligible(r) then perform private.issue_and_deliver(r.id); end if;
  elsif v_status = 'Failed' then
    update public.registrations set payment_status = 'Failed' where id = r.id and payment_status = 'Pending';
  end if;
  perform private.audit(r.workspace_id, r.event_id, 'payment', pay.id, 'Manual Payment Recorded',
    format('%s · %s %s · %s', r.registration_number, v_amount, v_method, v_status));
  return to_jsonb(pay);
end $$;

create or replace function public.mark_payment_refunded(p_payment_id text, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare pay public.payments;
begin
  perform private.require_perm('manage_payments');
  select * into pay from public.payments where id = p_payment_id for update;
  if pay.id is null then perform private.fail('Payment not found.', 'P0002'); end if;
  perform private.require_ws(pay.workspace_id);
  if pay.status = 'Refunded' then return to_jsonb(pay); end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then perform private.fail('A refund reason is required.', '22023'); end if;
  update public.payments set status = 'Refunded', notes = concat_ws(' | ', notes, 'Refund: ' || p_reason) where id = pay.id returning * into pay;
  update public.registrations set payment_status = 'Refunded' where id = pay.registration_id;
  update public.tickets set status = 'Revoked', revoked_at = now() where registration_id = pay.registration_id and status <> 'Revoked';
  perform private.audit(pay.workspace_id, pay.event_id, 'payment', pay.id, 'Payment Refunded', p_reason);
  return to_jsonb(pay);
end $$;

-- ---------------------------------------------------------------- campaigns: audience resolved server-side
create or replace function private.process_campaign() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  if new.channel = 'WhatsApp' and coalesce(new.whatsapp_template, '') = '' then
    update public.campaigns set status = 'Partial', note = 'WhatsApp campaigns need an approved template name.' where id = new.id;
    return new;
  end if;
  if new.segment not in ('Registered Attendees', 'Pending Registrations', 'Speakers', 'Sponsors', 'VIPs') then
    update public.campaigns set status = 'Partial', note = format('Segment "%s" is not sent automatically; export it from the CRM.', new.segment)
    where id = new.id;
    return new;
  end if;
  for r in
    select id from public.registrations
    where event_id = new.event_id and deleted_at is null and case new.segment
      when 'Registered Attendees' then registration_status = 'Confirmed'
      when 'Pending Registrations' then registration_status = 'Pending'
      when 'Speakers' then category = 'Speaker' and registration_status <> 'Cancelled'
      when 'Sponsors' then category = 'Sponsor' and registration_status <> 'Cancelled'
      else category = 'VIP' and registration_status <> 'Cancelled' end
  loop
    perform private.queue_notification(r.id, 'campaign', new.channel, false, new.id, new.subject, new.message_body, new.whatsapp_template);
    n := n + 1;
  end loop;
  -- sent_count = handed to the provider queue; delivery is tracked per message.
  update public.campaigns set status = 'Sent', sent_at = now(), sent_count = n, total_recipients = n where id = new.id;
  return new;
end $$;
create trigger process_campaign after insert or update of status on public.campaigns
  for each row when (new.status = 'Queued') execute function private.process_campaign();

-- ---------------------------------------------------------------- reminders (scheduled by pg_cron in the next migration)
create or replace function private.queue_event_reminders() returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  for r in
    select g.id from public.registrations g join public.events e on e.id = g.event_id
    where e.start_date = (now() at time zone 'Asia/Kolkata')::date + 1
      and g.registration_status = 'Confirmed' and g.deleted_at is null and g.ticket_id is not null
  loop
    perform private.queue_notification(r.id, 'reminder', 'Email');
    perform private.queue_notification(r.id, 'reminder', 'WhatsApp');
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------- grants
-- Supabase grants EXECUTE on new public functions to anon/authenticated by default: revoke, then grant explicitly.
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon;
grant execute on function public.admin_create_registration(jsonb), public.set_registration_status(text, text),
  public.issue_ticket(text), public.regenerate_ticket(text), public.send_ticket(text, text),
  public.check_in_ticket(text, text, text, text), public.manual_check_in(text, text),
  public.record_badge_print(text, text, text, text, text, text),
  public.record_manual_payment(jsonb), public.mark_payment_refunded(text, text) to authenticated;
grant execute on function public.website_registration(jsonb) to service_role;

-- ---------------------------------------------------------------- rate limiting for public endpoints (service role only)
create or replace function public.hit_rate_limit(p_key text, p_limit integer, p_window_seconds integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_count int;
begin
  insert into private.rate_limits as rl (key, window_start, count) values (p_key, now(), 1)
  on conflict (key) do update set
    count = case when rl.window_start < now() - make_interval(secs => p_window_seconds) then 1 else rl.count + 1 end,
    window_start = case when rl.window_start < now() - make_interval(secs => p_window_seconds) then now() else rl.window_start end
  returning count into v_count;
  return v_count <= p_limit;   -- true = allowed
end $$;
revoke execute on function public.hit_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.hit_rate_limit(text, integer, integer) to service_role;
