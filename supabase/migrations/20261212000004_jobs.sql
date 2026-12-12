-- Message dispatch (pg_net → Edge Function send-message) and scheduled jobs (pg_cron).
-- Configure once per project (SQL editor), never in Git:
--   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1', 'crm_functions_url');
--   select vault.create_secret('<random 32+ chars, same as INTERNAL_SECRET function secret>', 'crm_internal_secret');

create extension if not exists pg_net;
create extension if not exists pg_cron;

create or replace function private.dispatch_messages(p_ids text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare v_url text; v_secret text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'crm_functions_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'crm_internal_secret';
  if v_url is null or v_secret is null or cardinality(p_ids) = 0 then return; end if;  -- not configured: messages stay Queued
  perform net.http_post(
    url := v_url || '/send-message',
    body := jsonb_build_object('ids', p_ids),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-internal-secret', v_secret),
    timeout_milliseconds := 30000);
end $$;

create or replace function private.on_message_queued() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.dispatch_messages(array[new.id]);
  return new;
end $$;
create trigger dispatch_on_insert after insert on public.messages
  for each row when (new.status = 'Queued') execute function private.on_message_queued();

-- Retry sweep: messages still Queued after 2 minutes (max 5 attempts) are re-sent in batches.
create or replace function private.retry_queued_messages() returns void
language plpgsql security definer set search_path = '' as $$
declare v_ids text[];
begin
  select array_agg(id) into v_ids from (
    select id from public.messages
    where status = 'Queued' and attempts < 5 and updated_at < now() - interval '2 minutes'
    order by created_at limit 50) q;
  if v_ids is not null then perform private.dispatch_messages(v_ids); end if;
end $$;

select cron.schedule('crm-retry-messages', '*/5 * * * *', $$select private.retry_queued_messages()$$);
-- 08:00 IST = 02:30 UTC
select cron.schedule('crm-event-reminders', '30 2 * * *', $$select private.queue_event_reminders()$$);

-- ---------------------------------------------------------------- reference data
insert into public.org_settings (id) values (1) on conflict do nothing;

insert into public.workspaces (id, name, brand_name, primary_color) values
  ('ws_shepower', 'ShePower', 'ShePower', '#BE185D'),
  ('ws_channeliam', 'Channeliam', 'Channeliam', '#0F2544'),
  ('ws_iamentrepreneur', 'I Am Entrepreneur', 'I Am Entrepreneur', '#EA580C'),
  ('ws_jkg', 'JKG', 'JKG', '#0D9488')
on conflict (id) do nothing;

-- Badge colours: keep in sync with src/config/categories.ts
insert into public.badge_templates (id, category, header_bg, accent_color, text_color, label_text) values
  ('tpl_delegate', 'Delegate', '#1D4ED8', '#1E40AF', '#FFFFFF', 'DELEGATE'),
  ('tpl_media', 'Media', '#DC2626', '#B91C1C', '#FFFFFF', 'MEDIA'),
  ('tpl_student', 'Student', '#16A34A', '#15803D', '#FFFFFF', 'STUDENT'),
  ('tpl_speaker', 'Speaker', '#7E22CE', '#6B21A8', '#FFFFFF', 'SPEAKER'),
  ('tpl_vip', 'VIP', '#CA8A04', '#A16207', '#1F1300', 'VIP'),
  ('tpl_sponsor', 'Sponsor', '#EA580C', '#C2410C', '#FFFFFF', 'SPONSOR'),
  ('tpl_organiser', 'Organiser', '#0F2544', '#0A1A30', '#FFFFFF', 'ORGANISER'),
  ('tpl_volunteer', 'Volunteer', '#0D9488', '#0F766E', '#FFFFFF', 'VOLUNTEER')
on conflict (category) do nothing;

insert into public.integrations (id, name, subtitle) values
  ('supabase', 'Supabase Backend', 'Auth, Postgres, Edge Functions'),
  ('wordpress', 'Website Registration Webhook', 'HMAC-signed POST to website-registration'),
  ('razorpay', 'Razorpay', 'Payments'),
  ('email', 'Email (Resend)', 'Transactional email'),
  ('whatsapp', 'WhatsApp Cloud API', 'Meta'),
  ('google_sheets', 'Google Sheets', 'Not implemented — use CSV export')
on conflict (id) do nothing;
