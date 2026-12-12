-- Channeliam Event CRM — core schema.
-- Text primary keys keep the ids the frontend already uses (ws_shepower, evt_…, createId()).
-- Status fields use CHECK constraints (not enums) so values can evolve without type migrations.

create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;

-- ---------------------------------------------------------------- shared helpers
create or replace function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

create or replace function private.norm_email(t text) returns text
language sql immutable set search_path = '' as $$ select lower(btrim(coalesce(t, ''))) $$;

create or replace function private.norm_phone(t text) returns text
language sql immutable set search_path = '' as $$
  select right(regexp_replace(coalesce(t, ''), '\D', '', 'g'), 10) $$;

-- ---------------------------------------------------------------- organisation
create table public.workspaces (
  id text primary key default gen_random_uuid()::text,
  name text not null check (length(name) between 2 and 80),
  brand_name text not null default '',
  primary_color text not null default '#0F2544',
  status text not null default 'Active' check (status in ('Active', 'Archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.staff_profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null,
  email text not null unique,
  phone text not null default '',
  role text not null check (role in ('SUPER_ADMIN', 'ADMIN', 'REGISTRATION_TEAM', 'SCANNER_VOLUNTEER', 'MARKETING_TEAM')),
  workspace_ids text[] not null default '{}',   -- ignored for SUPER_ADMIN (all workspaces)
  assigned_event_ids text[] not null default '{}',
  status text not null default 'Active' check (status in ('Active', 'Inactive')),
  last_active_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index staff_profiles_ws_idx on public.staff_profiles using gin (workspace_ids);

create table public.org_settings (
  id smallint primary key default 1 check (id = 1),
  organization_name text not null default 'Channeliam Events',
  brand_name text not null default 'Channeliam',
  support_email text not null default '',
  support_phone text not null default '',
  currency text not null default 'INR' check (currency = 'INR'),
  timezone text not null default 'Asia/Kolkata',
  registration_id_prefix text not null default '',
  allow_duplicate_emails_across_events boolean not null default true,
  require_payment_for_check_in boolean not null default true,
  updated_at timestamptz not null default now()
);

create table public.integrations (
  id text primary key check (id in ('wordpress', 'supabase', 'google_sheets', 'email', 'whatsapp', 'razorpay')),
  name text not null,
  subtitle text not null default '',
  status text not null default 'not_connected' check (status in ('not_connected', 'configured_unverified', 'connected', 'error')),
  last_verified_at timestamptz,
  verification_message text,
  fields jsonb not null default '{}',   -- never secrets; provider secrets live in Edge Function secrets
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- events
create table public.events (
  id text primary key default gen_random_uuid()::text,
  workspace_id text not null references public.workspaces (id),
  code text not null unique check (code ~ '^[A-Z0-9]{2,10}$'),
  name text not null,
  edition text not null default '',
  description text not null default '',
  start_date date not null,
  end_date date not null,
  start_time text not null default '',
  end_time text not null default '',
  venue text not null default '',
  city text not null default '',
  banner_url text not null default '',
  registration_open_date text not null default '',
  registration_close_date text not null default '',
  capacity integer not null default 0 check (capacity >= 0),
  status text not null default 'Draft' check (status in ('Draft', 'Published', 'Ongoing', 'Completed', 'Archived')),
  ticket_tiers jsonb not null default '[]' check (jsonb_typeof(ticket_tiers) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date)
);
create index events_ws_idx on public.events (workspace_id);

create table public.event_counters (
  event_id text primary key references public.events (id) on delete cascade,
  last_number integer not null default 0
);

-- ---------------------------------------------------------------- CRM
create table public.contacts (
  id text primary key default gen_random_uuid()::text,
  workspace_id text not null references public.workspaces (id),
  full_name text not null,
  email text not null default '',
  email_norm text generated always as (lower(btrim(email))) stored,
  phone text not null default '',
  whatsapp text not null default '',
  company text not null default '',
  designation text not null default '',
  location text not null default '',
  industry text not null default '',
  category text not null default 'Entrepreneurs',
  tags text[] not null default '{}',
  previous_event_ids text[] not null default '{}',
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index contacts_ws_email_idx on public.contacts (workspace_id, email_norm);

create table public.leads (
  id text primary key default gen_random_uuid()::text,
  workspace_id text not null references public.workspaces (id),
  full_name text not null,
  email text not null default '',
  phone text not null default '',
  whatsapp text not null default '',
  company text not null default '',
  designation text not null default '',
  location text not null default '',
  industry text not null default '',
  source text not null default 'Manual Entry',
  interested_event_id text references public.events (id) on delete set null,
  category text not null default 'Entrepreneurs',
  assigned_to_user_id text not null default '',
  status text not null default 'New' check (status in ('New', 'Contacted', 'Interested', 'Follow-up', 'Converted', 'Not Interested', 'Lost')),
  priority text not null default 'Medium' check (priority in ('Low', 'Medium', 'High', 'Urgent')),
  follow_up_date text not null default '',
  notes text not null default '',
  internal_notes jsonb not null default '[]',
  converted_contact_id text,
  converted_registration_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index leads_ws_idx on public.leads (workspace_id);

-- ---------------------------------------------------------------- registrations / tickets / attendance
create table public.registrations (
  id text primary key default gen_random_uuid()::text,
  workspace_id text not null references public.workspaces (id),
  registration_number text not null,
  event_id text not null references public.events (id),
  contact_id text references public.contacts (id) on delete set null,
  full_name text not null,
  email text not null,
  email_norm text generated always as (lower(btrim(email))) stored,
  phone text not null default '',
  phone_norm text generated always as (right(regexp_replace(phone, '\D', '', 'g'), 10)) stored,
  whatsapp text not null default '',
  company text not null default '',
  designation text not null default '',
  city text not null default '',
  state text not null default '',
  category text not null check (category in ('Delegate', 'Media', 'Student', 'Speaker', 'VIP', 'Sponsor', 'Organiser', 'Volunteer', 'Partner')),
  ticket_type text not null default 'Pass',
  ticket_price numeric(10, 2) not null default 0 check (ticket_price >= 0),
  amount_paid numeric(10, 2) not null default 0,
  source text not null default 'Manual Entry',
  registration_date date not null default (now() at time zone 'Asia/Kolkata')::date,
  payment_status text not null default 'Pending' check (payment_status in ('Paid', 'Pending', 'Failed', 'Complimentary', 'Refunded')),
  registration_status text not null default 'Pending' check (registration_status in ('Pending', 'Confirmed', 'Cancelled', 'Rejected')),
  ticket_id text,
  razorpay_order_id text,
  checked_in boolean not null default false,
  checked_in_at timestamptz,
  checked_in_by text,
  badge_print_count integer not null default 0,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, registration_number)
);
create index registrations_ws_idx on public.registrations (workspace_id, created_at desc);
-- Duplicate protection (replaces Firestore registrationKeys): one live registration per email / phone per event.
create unique index registrations_event_email_uq on public.registrations (event_id, email_norm)
  where registration_status not in ('Cancelled', 'Rejected');
create unique index registrations_event_phone_uq on public.registrations (event_id, phone_norm)
  where registration_status not in ('Cancelled', 'Rejected') and phone_norm <> '';

create table public.tickets (
  id text primary key,                          -- sha256 hex of the QR token
  workspace_id text not null references public.workspaces (id),
  registration_id text not null references public.registrations (id) on delete cascade,
  registration_number text not null,
  event_id text not null references public.events (id),
  qr_token text not null unique,                -- opaque random token; no personal data. Readable only by registration staff.
  status text not null default 'Active' check (status in ('Active', 'Used', 'Revoked')),
  issued_at timestamptz not null default now(),
  revoked_at timestamptz,
  regenerated_count integer not null default 0,
  last_sent_email_at timestamptz,
  last_sent_whats_app_at timestamptz
);
create unique index tickets_one_active_uq on public.tickets (registration_id) where status <> 'Revoked';

create table public.attendance (
  id text primary key,                          -- = registration_id: atomic duplicate check-in guard
  workspace_id text not null references public.workspaces (id),
  ticket_id text not null references public.tickets (id),
  qr_token text not null,
  registration_id text not null unique references public.registrations (id) on delete cascade,
  registration_number text not null,
  event_id text not null references public.events (id),
  attendee_name text not null,
  category text not null,
  company text not null default '',
  checked_in_at timestamptz not null default now(),
  checked_in_by_user_id text not null,
  checked_in_by_name text not null,
  method text not null check (method in ('Camera QR', 'Image QR', 'Manual Search')),
  scanner_device_id text,
  badge_print_status text not null default 'Not Printed' check (badge_print_status in ('Not Printed', 'Sent to Print Dialog', 'Printed', 'Failed')),
  check (id = registration_id)
);
create index attendance_event_idx on public.attendance (event_id, checked_in_at desc);

create table public.badge_templates (
  id text primary key default gen_random_uuid()::text,
  category text not null unique,
  header_bg text not null,
  accent_color text not null,
  text_color text,
  label_text text not null,
  show_company boolean not null default true,
  show_designation boolean not null default true,
  show_event_logo boolean not null default true,
  show_lanyard_hole boolean not null default true,
  paper_size text not null default 'A6' check (paper_size in ('A6', '4x6', 'CR80', 'A4_4UP')),
  updated_at timestamptz not null default now()
);

create table public.badge_logs (
  id text primary key default gen_random_uuid()::text,
  workspace_id text not null references public.workspaces (id),
  registration_id text not null references public.registrations (id) on delete cascade,
  registration_number text not null,
  attendee_name text not null,
  event_id text not null references public.events (id),
  category text not null,
  printed_by text not null,
  printed_at timestamptz not null default now(),
  is_reprint boolean not null default false,
  print_status text check (print_status in ('Sent to Print Dialog', 'Printed', 'Failed')),
  print_method text check (print_method in ('Browser Dialog', 'Print Agent', 'PDF Download')),
  reprint_reason text,
  station_id text,
  failure_reason text
);

create table public.payments (
  id text primary key default gen_random_uuid()::text,   -- 'rzp_{paymentId}' for Razorpay (idempotency)
  workspace_id text not null references public.workspaces (id),
  transaction_id text not null,
  registration_id text not null references public.registrations (id),
  registration_number text not null,
  attendee_name text not null,
  event_id text not null references public.events (id),
  amount numeric(10, 2) not null check (amount >= 0),
  currency text not null default 'INR',
  method text not null check (method in ('Razorpay UPI', 'Razorpay Card', 'Razorpay Netbanking', 'Bank Transfer', 'Cash', 'Complimentary')),
  payment_date timestamptz not null default now(),
  status text not null check (status in ('Paid', 'Pending', 'Failed', 'Complimentary', 'Refunded')),
  gateway_reference text not null default '',
  razorpay_order_id text,
  razorpay_payment_id text unique,
  verified_by_backend boolean not null default false,
  notes text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- sponsors
-- Sponsorship deals per event (the Sponsors page also lists Sponsor-category registrations).
create table public.sponsors (
  id text primary key default gen_random_uuid()::text,
  workspace_id text not null references public.workspaces (id),
  event_id text not null references public.events (id) on delete cascade,
  contact_id text references public.contacts (id) on delete set null,
  registration_id text references public.registrations (id) on delete set null,
  company_name text not null,
  contact_name text not null default '',
  email text not null default '',
  phone text not null default '',
  tier text not null default 'Partner' check (tier in ('Title', 'Platinum', 'Gold', 'Silver', 'Bronze', 'Partner', 'In-kind')),
  amount numeric(12, 2) not null default 0 check (amount >= 0),
  amount_received numeric(12, 2) not null default 0 check (amount_received >= 0),
  status text not null default 'Prospect' check (status in ('Prospect', 'Negotiating', 'Confirmed', 'Paid', 'Cancelled')),
  logo_url text not null default '',
  deliverables text not null default '',
  badge_quota integer not null default 0 check (badge_quota >= 0),
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index sponsors_event_idx on public.sponsors (event_id);

-- ---------------------------------------------------------------- messaging / logs
create table public.campaigns (
  id text primary key default gen_random_uuid()::text,
  workspace_id text not null references public.workspaces (id),
  name text not null,
  channel text not null check (channel in ('Email', 'WhatsApp')),
  event_id text not null references public.events (id),
  segment text not null,
  filter_category text,
  subject text,
  message_body text not null,
  whatsapp_template text,
  status text not null default 'Draft' check (status in ('Draft', 'Scheduled', 'Queued', 'Sent', 'Partial')),
  scheduled_for timestamptz,
  sent_at timestamptz,
  note text,
  total_recipients integer not null default 0,
  sent_count integer not null default 0,
  delivered_count integer not null default 0,
  failed_count integer not null default 0,
  opened_count integer not null default 0,
  clicked_count integer not null default 0,
  created_by text not null,
  created_at timestamptz not null default now()
);

create table public.messages (
  id text primary key default gen_random_uuid()::text,
  dedupe_key text unique,                       -- idempotency for automatic messages
  workspace_id text not null references public.workspaces (id),
  contact_id text,
  registration_id text references public.registrations (id) on delete cascade,
  lead_id text,
  event_id text,
  campaign_id text references public.campaigns (id) on delete set null,
  ticket_id text,
  kind text not null default 'campaign' check (kind in ('registration', 'payment', 'ticket', 'reminder', 'campaign')),
  recipient_name text not null,
  recipient_address text not null,
  channel text not null check (channel in ('Email', 'WhatsApp')),
  type text not null,
  whatsapp_template text,
  subject text,
  body text not null,
  status text not null default 'Queued' check (status in ('Pending Provider', 'Queued', 'Sent', 'Delivered', 'Failed')),
  provider_message_id text,
  provider_response_note text not null default '',
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index messages_provider_idx on public.messages (provider_message_id);
create index messages_queue_idx on public.messages (status, created_at) where status = 'Queued';

create table public.activities (
  id text primary key default gen_random_uuid()::text,
  workspace_id text not null references public.workspaces (id),
  entity_type text not null,
  entity_id text not null,
  event_id text,
  actor_id text not null,
  actor_name text not null,
  action text not null,
  details text not null default '',
  created_at timestamptz not null default now()
);
create index activities_ws_idx on public.activities (workspace_id, created_at desc);

-- internal (no client access)
create table private.audit_logs (
  id bigint generated always as identity primary key,
  workspace_id text, event_id text, entity_type text, entity_id text,
  actor_id text, actor_name text, action text not null, details text,
  created_at timestamptz not null default now()
);
create table private.rate_limits (
  key text primary key, window_start timestamptz not null, count integer not null
);
create table private.webhook_events (
  id text primary key, provider text not null, received_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- triggers
do $$
declare t text;
begin
  foreach t in array array['workspaces','staff_profiles','events','contacts','leads','registrations','sponsors','messages','badge_templates','org_settings','integrations'] loop
    execute format('create trigger touch_updated_at before update on public.%I for each row execute function private.touch_updated_at()', t);
  end loop;
end $$;

-- workspace_id always follows the event (client cannot place rows in another workspace)
create or replace function private.stamp_workspace_from_event() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_event_id text := to_jsonb(new) ->> 'event_id';
  v_ws text;
begin
  if tg_table_name = 'leads' then v_event_id := to_jsonb(new) ->> 'interested_event_id'; end if;
  if v_event_id is not null then
    select workspace_id into v_ws from public.events where id = v_event_id;
    if v_ws is not null then new.workspace_id := v_ws; end if;
  end if;
  if tg_op = 'UPDATE' and new.workspace_id is distinct from old.workspace_id and v_event_id is null then
    new.workspace_id := old.workspace_id;  -- workspace never moves except with its event
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['registrations','tickets','attendance','badge_logs','payments','sponsors','campaigns','leads'] loop
    execute format('create trigger stamp_workspace before insert or update on public.%I for each row execute function private.stamp_workspace_from_event()', t);
  end loop;
end $$;
