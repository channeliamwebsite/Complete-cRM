-- WhatsApp sends only the QR ticket (approved Meta template shepower_ticket, through the WhatsApp Hub).
-- Registration, payment and reminder notifications are no longer queued for WhatsApp; their email
-- notifications, QR tickets, campaigns and manual ticket resends are unchanged.
-- Additive: the existing function is kept as-is under a new name and wrapped. Existing messages are not touched.

alter function private.queue_notification(text, text, text, boolean, text, text, text, text, text)
  rename to queue_notification_core;

create or replace function private.queue_notification(
  p_registration_id text, p_kind text, p_channel text,
  p_resend boolean default false, p_campaign_id text default null,
  p_subject text default null, p_body text default null, p_template text default null, p_ticket_id text default null
) returns public.messages language plpgsql security definer set search_path = '' as $$
begin
  if p_channel = 'WhatsApp' and p_kind in ('registration', 'payment', 'reminder') then
    return null; -- not sent on WhatsApp: only the QR ticket template is approved
  end if;
  return private.queue_notification_core(p_registration_id, p_kind, p_channel, p_resend, p_campaign_id,
                                         p_subject, p_body, p_template, p_ticket_id);
end $$;

revoke all on function private.queue_notification(text, text, text, boolean, text, text, text, text, text) from public;
