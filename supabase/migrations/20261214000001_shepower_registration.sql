-- ShePower 2027 website registrations: Mega Summit (SP27-KOCHI) and Roadshows (SP27-TVM / SP27-CLT / SP27-TCR).
-- Additive: new columns, one new table, new functions and a private Storage bucket.
-- Existing functions (website_registration, confirm_razorpay_payment, ...) are not modified.
-- Every new function is SECURITY DEFINER with search_path = '' and executable by service_role only.

-- ---------------------------------------------------------------- 1. event codes may contain hyphens
-- Old rule ^[A-Z0-9]{2,10}$ rejected SP27-KOCHI. Every code valid before is still valid.
alter table public.events drop constraint if exists events_code_check;
alter table public.events add constraint events_code_check check (code ~ '^[A-Z0-9][A-Z0-9-]{0,14}[A-Z0-9]$');

-- ---------------------------------------------------------------- 2. group bookings (student groups)
create table if not exists public.group_bookings (
  id text primary key default gen_random_uuid()::text,
  workspace_id text not null references public.workspaces (id),
  event_id text not null references public.events (id),
  booking_number text not null,
  institution text not null check (length(institution) between 2 and 160),
  coordinator_name text not null check (length(coordinator_name) between 2 and 120),
  email text not null,
  phone text not null,
  student_count integer not null check (student_count between 1 and 100),
  ticket_type text not null default 'Student Pass',
  unit_price numeric(10, 2) not null default 0 check (unit_price >= 0),     -- from the event's Student tier, never the client
  total_amount numeric(10, 2) not null default 0 check (total_amount >= 0),
  amount_paid numeric(10, 2) not null default 0,
  payment_status text not null default 'Pending' check (payment_status in ('Paid', 'Pending', 'Failed', 'Complimentary', 'Refunded')),
  status text not null default 'Submitted' check (status in ('Submitted', 'Payment Pending', 'Confirmed', 'Cancelled')),
  razorpay_order_id text unique,
  source_submission_id text unique check (source_submission_id is null or length(source_submission_id) between 8 and 100),
  details jsonb not null default '{}' check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, booking_number)
);
create index if not exists group_bookings_ws_idx on public.group_bookings (workspace_id, created_at desc);
drop trigger if exists touch_updated_at on public.group_bookings;
create trigger touch_updated_at before update on public.group_bookings for each row execute function private.touch_updated_at();

alter table public.group_bookings enable row level security;
revoke all on public.group_bookings from anon, authenticated;
grant select on public.group_bookings to authenticated;
drop policy if exists group_bookings_read on public.group_bookings;
create policy group_bookings_read on public.group_bookings for select to authenticated using (private.in_workspace(workspace_id));

-- ---------------------------------------------------------------- 3. registrations / payments columns
alter table public.registrations
  add column if not exists approval_status text not null default 'Not Required'
    check (approval_status in ('Not Required', 'Pending Approval', 'Approved', 'Rejected')),
  add column if not exists details jsonb not null default '{}' check (jsonb_typeof(details) = 'object'),
  add column if not exists group_booking_id text references public.group_bookings (id),
  add column if not exists media_document_path text;
create index if not exists registrations_group_idx on public.registrations (group_booking_id) where group_booking_id is not null;
create index if not exists registrations_pending_approval_idx on public.registrations (event_id) where approval_status = 'Pending Approval';

alter table public.payments add column if not exists group_booking_id text references public.group_bookings (id);

-- Students in a group may share or omit contact details; the one-per-email/phone rule applies to individual registrations.
drop index if exists public.registrations_event_email_uq;
create unique index registrations_event_email_uq on public.registrations (event_id, email_norm)
  where registration_status not in ('Cancelled', 'Rejected') and group_booking_id is null;
drop index if exists public.registrations_event_phone_uq;
create unique index registrations_event_phone_uq on public.registrations (event_id, phone_norm)
  where registration_status not in ('Cancelled', 'Rejected') and phone_norm <> '' and group_booking_id is null;

-- ---------------------------------------------------------------- 4. approval follows the staff decision
create or replace function private.sync_approval_status() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.approval_status = 'Pending Approval' and new.approval_status = old.approval_status then
    if new.registration_status = 'Confirmed' then new.approval_status := 'Approved';
    elsif new.registration_status = 'Rejected' then new.approval_status := 'Rejected';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists sync_approval_status on public.registrations;
create trigger sync_approval_status before update of registration_status on public.registrations
  for each row execute function private.sync_approval_status();

-- ---------------------------------------------------------------- 5. website registration (ShePower)
-- p: channel ('summit' | 'roadshow'), form ('delegate'|'speaker'|'media'|'student'|'tvm'|'calicut'|'thrissur'),
--    eventCode, submissionId, consent, fullName, email, phone, organization, designation, details (object),
--    student form: institution, coordinator, studentCount, students [{name, email, phone}]
create or replace function private.shepower_form_map(p_channel text, p_form text)
returns table (event_code text, category text, needs_approval boolean)
language sql immutable set search_path = '' as $$
  select m.event_code, m.category, m.needs_approval from (values
    ('summit',   'delegate', 'SP27-KOCHI', 'Delegate', false),
    ('summit',   'speaker',  'SP27-KOCHI', 'Speaker',  true),
    ('summit',   'media',    'SP27-KOCHI', 'Media',    true),
    ('summit',   'student',  'SP27-KOCHI', 'Student',  false),
    ('roadshow', 'tvm',      'SP27-TVM',   'Delegate', false),
    ('roadshow', 'calicut',  'SP27-CLT',   'Delegate', false),
    ('roadshow', 'thrissur', 'SP27-TCR',   'Delegate', false)
  ) as m (channel, form, event_code, category, needs_approval)
  where m.channel = p_channel and m.form = p_form $$;

create or replace function private.shepower_group_registration(p jsonb, e public.events, v_sub text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  g public.group_bookings; v_tier jsonb; v_unit numeric; v_count int; v_seq int; s jsonb; i int := 0;
  v_inst text := btrim(coalesce(p ->> 'institution', ''));
  v_coord text := btrim(coalesce(p ->> 'coordinator', ''));
  v_email text := private.norm_email(p ->> 'email');
  v_phone text := btrim(coalesce(p ->> 'phone', ''));
  v_students jsonb := coalesce(p -> 'students', '[]');
  v_errors text[] := '{}';
  v_free boolean;
begin
  v_count := case when coalesce(p ->> 'studentCount', '') ~ '^\d{1,3}$' then (p ->> 'studentCount')::int end;
  if length(v_inst) < 2 then v_errors := array_append(v_errors, 'institution is required'); end if;
  if length(v_coord) < 2 then v_errors := array_append(v_errors, 'coordinator is required'); end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_errors := array_append(v_errors, 'email is invalid'); end if;
  if length(regexp_replace(v_phone, '\D', '', 'g')) not between 10 and 15 then v_errors := array_append(v_errors, 'phone must have 10–15 digits'); end if;
  if jsonb_typeof(v_students) <> 'array' or v_count is null or v_count not between 1 and 100
     or jsonb_array_length(v_students) <> v_count then
    v_errors := array_append(v_errors, 'studentCount must be 1–100 and match the student list');
  elsif exists (select 1 from jsonb_array_elements(v_students) x where length(btrim(coalesce(x ->> 'name', ''))) < 2) then
    v_errors := array_append(v_errors, 'every student needs a name');
  end if;
  if cardinality(v_errors) > 0 then perform private.fail('Invalid registration: ' || array_to_string(v_errors, '; ') || '.', '22023'); end if;

  -- Same coordinator + institution for this event = the same booking (double-click, refresh).
  select * into g from public.group_bookings
  where event_id = e.id and status <> 'Cancelled' and private.norm_email(email) = v_email and lower(institution) = lower(v_inst)
  limit 1;
  if g.id is not null then return jsonb_build_object('kind', 'group', 'groupBooking', to_jsonb(g), 'duplicate', true); end if;

  select t into v_tier from jsonb_array_elements(e.ticket_tiers) t where t ->> 'category' = 'Student' order by (t ->> 'price')::numeric limit 1;
  if v_tier is null then perform private.fail('No Student ticket type configured for this event.'); end if;
  v_unit := coalesce((v_tier ->> 'price')::numeric, 0);
  v_free := v_unit = 0;

  perform pg_advisory_xact_lock(hashtext('group_booking:' || e.id));
  insert into public.group_bookings (workspace_id, event_id, booking_number, institution, coordinator_name, email, phone,
    student_count, ticket_type, unit_price, total_amount, payment_status, status, source_submission_id, details)
  values (e.workspace_id, e.id,
    e.code || '-G' || lpad(((select count(*) from public.group_bookings where event_id = e.id) + 1)::text, 3, '0'),
    v_inst, v_coord, v_email, v_phone, v_count, coalesce(v_tier ->> 'name', 'Student Pass'), v_unit, v_unit * v_count,
    case when v_free then 'Complimentary' else 'Pending' end,
    case when v_free then 'Confirmed' else 'Payment Pending' end,
    v_sub, coalesce(p -> 'details', '{}'))
  returning * into g;

  for s in select * from jsonb_array_elements(v_students) loop
    i := i + 1;
    insert into public.event_counters (event_id, last_number) values (e.id, 1)
    on conflict (event_id) do update set last_number = public.event_counters.last_number + 1
    returning last_number into v_seq;
    insert into public.registrations (workspace_id, registration_number, event_id, full_name, email, phone, whatsapp, company,
      category, ticket_type, ticket_price, source, payment_status, registration_status, group_booking_id, details)
    values (e.workspace_id, e.code || '-' || lpad(v_seq::text, 4, '0'), e.id, left(btrim(s ->> 'name'), 120),
      private.norm_email(s ->> 'email'), btrim(coalesce(s ->> 'phone', '')), btrim(coalesce(s ->> 'phone', '')), v_inst,
      'Student', g.ticket_type, v_unit, 'Website',
      case when v_free then 'Complimentary' else 'Pending' end,
      case when v_free then 'Confirmed' else 'Pending' end,
      g.id, jsonb_build_object('groupBooking', g.booking_number, 'institution', v_inst, 'coordinator', v_coord, 'position', i));
  end loop;

  if v_free then perform private.issue_group_tickets(g.id); end if;
  perform private.audit(e.workspace_id, e.id, 'group_booking', g.id, 'Group Booking Created',
    format('%s · %s students · %s', g.booking_number, v_count, v_inst));
  return jsonb_build_object('kind', 'group', 'groupBooking', to_jsonb(g), 'duplicate', false);
end $$;

-- One unique QR ticket per student. Delivered to the student's own email / phone when given;
-- students without contact details are covered by the coordinator ticket pack (Phase 7).
create or replace function private.issue_group_tickets(p_group_id text) returns integer
language plpgsql security definer set search_path = '' as $$
declare r public.registrations; res record; n int := 0;
begin
  for r in select * from public.registrations where group_booking_id = p_group_id and deleted_at is null order by registration_number loop
    if private.is_ticket_eligible(r) then
      select * into res from private.issue_ticket_core(r.id, false);
      if res.created then
        n := n + 1;
        if r.email <> '' then perform private.queue_notification(r.id, 'ticket', 'Email', p_ticket_id => (res.ticket).id); end if;
        if r.phone <> '' then perform private.queue_notification(r.id, 'ticket', 'WhatsApp', p_ticket_id => (res.ticket).id); end if;
      end if;
    end if;
  end loop;
  return n;
end $$;

create or replace function public.shepower_website_registration(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  m record; e public.events; r public.registrations; g public.group_bookings; res jsonb; v_details jsonb;
  v_channel text := lower(coalesce(p ->> 'channel', ''));
  v_form text := lower(coalesce(p ->> 'form', ''));
  v_sub text := nullif(btrim(coalesce(p ->> 'submissionId', '')), '');
begin
  select * into m from private.shepower_form_map(v_channel, v_form);
  if m.event_code is null then perform private.fail('Unknown registration form.', '22023'); end if;
  -- The event is decided by the form, never by the browser; a mismatching code is rejected, not corrected.
  if upper(coalesce(p ->> 'eventCode', '')) <> m.event_code then
    perform private.fail(format('Event code does not match the %s form.', v_form), '22023');
  end if;
  if coalesce(p ->> 'consent', '') <> 'true' then perform private.fail('Consent is required.', '22023'); end if;
  if v_sub is null or length(v_sub) not between 8 and 100 then perform private.fail('submissionId must be 8-100 characters.', '22023'); end if;

  -- Replays of the same submission return the original result.
  select * into r from public.registrations where source_submission_id = v_sub;
  if r.id is not null then return jsonb_build_object('kind', 'registration', 'registration', to_jsonb(r), 'duplicate', true); end if;
  select * into g from public.group_bookings where source_submission_id = v_sub;
  if g.id is not null then return jsonb_build_object('kind', 'group', 'groupBooking', to_jsonb(g), 'duplicate', true); end if;

  select * into e from public.events where code = m.event_code;
  if e.id is null then perform private.fail('Event not found.', 'P0002'); end if;
  if e.status in ('Archived', 'Completed', 'Draft') then perform private.fail('Registrations are closed for this event.'); end if;
  if e.registration_close_date <> '' and (now() at time zone 'Asia/Kolkata')::date::text > e.registration_close_date then
    perform private.fail('Registration for this event has closed.');
  end if;

  if m.category = 'Student' then return private.shepower_group_registration(p, e, v_sub); end if;

  -- Speaker / Media: never auto-confirmed, whatever the tier price. Approval issues the ticket.
  res := private.create_registration_core(
    jsonb_build_object('eventCode', m.event_code, 'category', m.category, 'fullName', p ->> 'fullName', 'email', p ->> 'email',
      'phone', p ->> 'phone', 'company', left(btrim(coalesce(p ->> 'organization', '')), 160),
      'designation', left(btrim(coalesce(p ->> 'designation', '')), 120), 'source', 'Website'),
    'website',
    case when m.needs_approval then 'Complimentary' end,
    case when m.needs_approval then 'Pending' end);
  if (res ->> 'duplicate')::boolean then return res || jsonb_build_object('kind', 'registration'); end if;
  if m.needs_approval and (res -> 'registration' ->> 'ticket_price')::numeric > 0 then
    perform private.fail(format('%s tier must be free; set its price to 0 in the CRM.', m.category));
  end if;

  v_details := jsonb_strip_nulls(coalesce(p -> 'details', '{}') || jsonb_build_object('channel', v_channel, 'form', v_form,
    'organization', p ->> 'organization', 'consentAt', now()));
  update public.registrations set
    details = v_details,
    source_submission_id = v_sub,
    approval_status = case when m.needs_approval then 'Pending Approval' else 'Not Required' end
  where id = res -> 'registration' ->> 'id' returning * into r;
  return jsonb_build_object('kind', 'registration', 'registration', to_jsonb(r), 'duplicate', false);
end $$;

-- ---------------------------------------------------------------- 6. Razorpay dispatchers (single registration or group)
create or replace function private.confirm_group_payment(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare g public.group_bookings; pay public.payments; first_reg public.registrations; v_amount numeric; v_due numeric; v_method text;
begin
  select * into g from public.group_bookings where razorpay_order_id = p ->> 'orderId' for update;
  select * into pay from public.payments where razorpay_payment_id = p ->> 'paymentId';
  if pay.id is not null then return jsonb_build_object('kind', 'group', 'payment', to_jsonb(pay), 'groupBooking', to_jsonb(g), 'duplicate', true); end if;

  v_amount := (p ->> 'amountPaise')::numeric / 100;
  v_due := g.total_amount - g.amount_paid;
  if v_amount is null or v_amount <> v_due then
    perform private.fail(format('Amount mismatch: paid %s, due %s.', round(v_amount, 2), round(v_due, 2)), '22023');
  end if;
  v_method := case lower(coalesce(p ->> 'method', '')) when 'upi' then 'Razorpay UPI' when 'card' then 'Razorpay Card'
                when 'netbanking' then 'Razorpay Netbanking' else 'Razorpay Other' end;
  select * into first_reg from public.registrations where group_booking_id = g.id order by registration_number limit 1;

  insert into public.payments (id, workspace_id, transaction_id, registration_id, registration_number, attendee_name, event_id,
    amount, method, status, gateway_reference, razorpay_order_id, razorpay_payment_id, verified_by_backend, notes, group_booking_id)
  values ('rzp_' || (p ->> 'paymentId'), g.workspace_id, p ->> 'paymentId', first_reg.id, g.booking_number,
    g.coordinator_name || ' (' || g.institution || ')', g.event_id, v_amount, v_method, 'Paid', p ->> 'paymentId', p ->> 'orderId',
    p ->> 'paymentId', true, format('Group booking %s · %s students · verified via %s', g.booking_number, g.student_count, coalesce(p ->> 'source', 'razorpay')), g.id)
  on conflict (razorpay_payment_id) do nothing
  returning * into pay;
  if pay.id is null then
    select * into pay from public.payments where razorpay_payment_id = p ->> 'paymentId';
    return jsonb_build_object('kind', 'group', 'payment', to_jsonb(pay), 'groupBooking', to_jsonb(g), 'duplicate', true);
  end if;

  update public.group_bookings set payment_status = 'Paid', amount_paid = amount_paid + v_amount, status = 'Confirmed'
  where id = g.id returning * into g;
  update public.registrations set payment_status = 'Paid', amount_paid = ticket_price,
    registration_status = case when registration_status = 'Pending' then 'Confirmed' else registration_status end
  where group_booking_id = g.id and deleted_at is null;
  perform private.issue_group_tickets(g.id);
  perform private.audit(g.workspace_id, g.event_id, 'payment', pay.id, 'Razorpay Group Payment Verified',
    format('%s · %s · %s', g.booking_number, v_amount, p ->> 'paymentId'));
  return jsonb_build_object('kind', 'group', 'payment', to_jsonb(pay), 'groupBooking', to_jsonb(g), 'duplicate', false);
end $$;

create or replace function public.confirm_razorpay_order(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.group_bookings where razorpay_order_id = p ->> 'orderId') then
    return private.confirm_group_payment(p);
  end if;
  return public.confirm_razorpay_payment(p) || jsonb_build_object('kind', 'registration');
end $$;

create or replace function public.mark_razorpay_order_failed(p_order_id text, p_payment_id text, p_reason text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare g public.group_bookings;
begin
  select * into g from public.group_bookings where razorpay_order_id = p_order_id for update;
  if g.id is null then return public.mark_razorpay_payment_failed(p_order_id, p_payment_id, p_reason); end if;
  update public.group_bookings set payment_status = 'Failed' where id = g.id and payment_status = 'Pending';
  update public.registrations set payment_status = 'Failed' where group_booking_id = g.id and payment_status = 'Pending';
  perform private.audit(g.workspace_id, g.event_id, 'payment', coalesce(p_payment_id, p_order_id), 'Razorpay Group Payment Failed',
    left(coalesce(p_reason, ''), 300));
  return true;
end $$;

create or replace function public.razorpay_refund_processed_any(p_payment_id text, p_refund_id text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare pay public.payments;
begin
  select * into pay from public.payments where razorpay_payment_id = p_payment_id for update;
  if pay.id is null or pay.group_booking_id is null then return public.razorpay_refund_processed(p_payment_id, p_refund_id); end if;
  if pay.status = 'Refunded' then return true; end if;
  update public.payments set status = 'Refunded', notes = concat_ws(' | ', notes, 'Razorpay refund ' || p_refund_id) where id = pay.id;
  update public.group_bookings set payment_status = 'Refunded', status = 'Cancelled' where id = pay.group_booking_id;
  update public.registrations set payment_status = 'Refunded' where group_booking_id = pay.group_booking_id;
  update public.tickets t set status = 'Revoked', revoked_at = now()
  from public.registrations r where r.id = t.registration_id and r.group_booking_id = pay.group_booking_id and t.status <> 'Revoked';
  perform private.audit(pay.workspace_id, pay.event_id, 'payment', pay.id, 'Razorpay Group Refund Processed', p_refund_id);
  return true;
end $$;

-- ---------------------------------------------------------------- 7. media accreditation documents (private bucket)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media-accreditation', 'media-accreditation', false, 5242880, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Path: {registration_id}/{random}.{ext}. Uploads only by the Edge Function (service role); staff who approve
-- registrations may read documents of registrations in their workspace.
drop policy if exists media_accreditation_staff_read on storage.objects;
create policy media_accreditation_staff_read on storage.objects for select to authenticated using (
  bucket_id = 'media-accreditation'
  and (select private.has_perm('approve_registrations'))
  and exists (select 1 from public.registrations r
              where r.id = (storage.foldername(name))[1] and private.in_workspace(r.workspace_id)));

-- ---------------------------------------------------------------- grants
revoke execute on function private.shepower_form_map(text, text), private.shepower_group_registration(jsonb, public.events, text),
  private.issue_group_tickets(text), private.confirm_group_payment(jsonb), private.sync_approval_status()
  from public, anon, authenticated;
revoke execute on function public.shepower_website_registration(jsonb), public.confirm_razorpay_order(jsonb),
  public.mark_razorpay_order_failed(text, text, text), public.razorpay_refund_processed_any(text, text)
  from public, anon, authenticated;
grant execute on function public.shepower_website_registration(jsonb), public.confirm_razorpay_order(jsonb),
  public.mark_razorpay_order_failed(text, text, text), public.razorpay_refund_processed_any(text, text)
  to service_role;
