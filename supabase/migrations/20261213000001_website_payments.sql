-- Website → CRM idempotency and verified Razorpay payment confirmation.
-- All functions here are SECURITY DEFINER and executable by service_role only
-- (called from Edge Functions after they verify signatures).

-- ---------------------------------------------------------------- website submission id
alter table public.registrations add column if not exists source_submission_id text
  check (source_submission_id is null or length(source_submission_id) between 8 and 100);
create unique index if not exists registrations_source_submission_uq
  on public.registrations (source_submission_id) where source_submission_id is not null;

-- Razorpay wallets / EMI / pay-later have no specific label.
alter table public.payments drop constraint if exists payments_method_check;
alter table public.payments add constraint payments_method_check check (method in
  ('Razorpay UPI', 'Razorpay Card', 'Razorpay Netbanking', 'Razorpay Other', 'Bank Transfer', 'Cash', 'Complimentary'));

-- Same submission id → same registration (replays and retries are safe).
create or replace function public.website_registration(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_sub text := nullif(btrim(coalesce(p ->> 'submissionId', '')), ''); r public.registrations; res jsonb;
begin
  if v_sub is not null and length(v_sub) not between 8 and 100 then
    perform private.fail('submissionId must be 8-100 characters.', '22023');
  end if;
  if v_sub is not null then
    select * into r from public.registrations where source_submission_id = v_sub;
    if r.id is not null then return jsonb_build_object('registration', to_jsonb(r), 'duplicate', true); end if;
  end if;
  res := private.create_registration_core(p, 'website');
  if v_sub is not null and not coalesce((res ->> 'duplicate')::boolean, false) then
    update public.registrations set source_submission_id = v_sub
    where id = res -> 'registration' ->> 'id' returning * into r;
    res := jsonb_set(res, '{registration}', to_jsonb(r));
  end if;
  return res;
end $$;

-- ---------------------------------------------------------------- verified Razorpay payment
-- p: orderId, paymentId, amountPaise (from Razorpay's API, never the browser), method (razorpay method), source
create or replace function public.confirm_razorpay_payment(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.registrations; pay public.payments; v_amount numeric; v_due numeric; v_method text;
begin
  select * into r from public.registrations where razorpay_order_id = p ->> 'orderId' for update;
  if r.id is null then perform private.fail('No registration for this Razorpay order.', 'P0002'); end if;

  select * into pay from public.payments where razorpay_payment_id = p ->> 'paymentId';
  if pay.id is not null then   -- already processed (verify + webhook both arrive)
    return jsonb_build_object('payment', to_jsonb(pay), 'registration', to_jsonb(r), 'duplicate', true);
  end if;

  v_amount := (p ->> 'amountPaise')::numeric / 100;
  v_due := r.ticket_price - r.amount_paid;
  if v_amount is null or v_amount <> v_due then
    perform private.fail(format('Amount mismatch: paid %s, due %s.', round(v_amount, 2), round(v_due, 2)), '22023');
  end if;
  v_method := case lower(coalesce(p ->> 'method', '')) when 'upi' then 'Razorpay UPI' when 'card' then 'Razorpay Card'
                when 'netbanking' then 'Razorpay Netbanking' else 'Razorpay Other' end;

  insert into public.payments (id, workspace_id, transaction_id, registration_id, registration_number, attendee_name, event_id,
    amount, method, status, gateway_reference, razorpay_order_id, razorpay_payment_id, verified_by_backend, notes)
  values ('rzp_' || (p ->> 'paymentId'), r.workspace_id, p ->> 'paymentId', r.id, r.registration_number, r.full_name, r.event_id,
    v_amount, v_method, 'Paid', p ->> 'paymentId', p ->> 'orderId', p ->> 'paymentId', true,
    'Verified via ' || coalesce(p ->> 'source', 'razorpay'))
  on conflict (razorpay_payment_id) do nothing
  returning * into pay;
  if pay.id is null then   -- lost a race with the other callback
    select * into pay from public.payments where razorpay_payment_id = p ->> 'paymentId';
    return jsonb_build_object('payment', to_jsonb(pay), 'registration', to_jsonb(r), 'duplicate', true);
  end if;

  update public.registrations set payment_status = 'Paid', amount_paid = amount_paid + v_amount,
    registration_status = case when registration_status = 'Pending' then 'Confirmed' else registration_status end
  where id = r.id returning * into r;
  perform private.queue_notification(r.id, 'payment', 'Email');
  perform private.queue_notification(r.id, 'payment', 'WhatsApp');
  if private.is_ticket_eligible(r) then perform private.issue_and_deliver(r.id); end if;
  perform private.audit(r.workspace_id, r.event_id, 'payment', pay.id, 'Razorpay Payment Verified',
    format('%s · %s · %s', r.registration_number, v_amount, p ->> 'paymentId'));
  select * into r from public.registrations where id = r.id;
  return jsonb_build_object('payment', to_jsonb(pay), 'registration', to_jsonb(r), 'duplicate', false);
end $$;

create or replace function public.mark_razorpay_payment_failed(p_order_id text, p_payment_id text, p_reason text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare r public.registrations;
begin
  select * into r from public.registrations where razorpay_order_id = p_order_id for update;
  if r.id is null then return false; end if;
  update public.registrations set payment_status = 'Failed' where id = r.id and payment_status = 'Pending';
  perform private.audit(r.workspace_id, r.event_id, 'payment', coalesce(p_payment_id, p_order_id), 'Razorpay Payment Failed',
    left(coalesce(p_reason, ''), 300));
  return true;
end $$;

create or replace function public.razorpay_refund_processed(p_payment_id text, p_refund_id text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare pay public.payments;
begin
  select * into pay from public.payments where razorpay_payment_id = p_payment_id for update;
  if pay.id is null then return false; end if;
  if pay.status = 'Refunded' then return true; end if;
  update public.payments set status = 'Refunded', notes = concat_ws(' | ', notes, 'Razorpay refund ' || p_refund_id) where id = pay.id;
  update public.registrations set payment_status = 'Refunded' where id = pay.registration_id;
  update public.tickets set status = 'Revoked', revoked_at = now() where registration_id = pay.registration_id and status <> 'Revoked';
  perform private.audit(pay.workspace_id, pay.event_id, 'payment', pay.id, 'Razorpay Refund Processed', p_refund_id);
  return true;
end $$;

revoke execute on function public.website_registration(jsonb), public.confirm_razorpay_payment(jsonb),
  public.mark_razorpay_payment_failed(text, text, text), public.razorpay_refund_processed(text, text) from public, anon, authenticated;
grant execute on function public.website_registration(jsonb), public.confirm_razorpay_payment(jsonb),
  public.mark_razorpay_payment_failed(text, text, text), public.razorpay_refund_processed(text, text) to service_role;
