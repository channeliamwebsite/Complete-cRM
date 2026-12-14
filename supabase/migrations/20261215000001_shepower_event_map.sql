-- ShePower website forms: configurable event codes (additive).
-- Why: private.shepower_form_map hard-coded SP27-KOCHI / SP27-TVM / SP27-CLT / SP27-TCR, so the forms could not be tested
-- against the existing SP27-TEST event without creating or renaming events. This adds an override table that only an
-- administrator can write (SQL Editor). Category and approval rules stay hard-coded: an override can change WHICH event a
-- form registers into, never whether Speaker / Media need approval.
--
-- Point the Delegate form at the test event:
--   insert into private.shepower_event_map (channel, form, event_code) values ('summit', 'delegate', 'SP27-TEST')
--   on conflict (channel, form) do update set event_code = excluded.event_code;
-- Remove the override (back to SP27-KOCHI):
--   delete from private.shepower_event_map where channel = 'summit' and form = 'delegate';
-- WordPress must send the same code: define('SHEPOWER_SUMMIT_EVENT', 'SP27-TEST') in wp-config.php.

create table if not exists private.shepower_event_map (
  channel text not null check (channel in ('summit', 'roadshow')),
  form text not null check (form in ('delegate', 'speaker', 'media', 'student', 'tvm', 'calicut', 'thrissur')),
  event_code text not null check (event_code ~ '^[A-Z0-9][A-Z0-9-]{0,14}[A-Z0-9]$'),
  updated_at timestamptz not null default now(),
  primary key (channel, form),
  check ((channel = 'summit') = (form in ('delegate', 'speaker', 'media', 'student')))
);
revoke all on private.shepower_event_map from public, anon, authenticated;

create or replace function private.shepower_form_map(p_channel text, p_form text)
returns table (event_code text, category text, needs_approval boolean)
language sql stable set search_path = '' as $$
  select coalesce(o.event_code, m.event_code), m.category, m.needs_approval from (values
    ('summit',   'delegate', 'SP27-KOCHI', 'Delegate', false),
    ('summit',   'speaker',  'SP27-KOCHI', 'Speaker',  true),
    ('summit',   'media',    'SP27-KOCHI', 'Media',    true),
    ('summit',   'student',  'SP27-KOCHI', 'Student',  false),
    ('roadshow', 'tvm',      'SP27-TVM',   'Delegate', false),
    ('roadshow', 'calicut',  'SP27-CLT',   'Delegate', false),
    ('roadshow', 'thrissur', 'SP27-TCR',   'Delegate', false)
  ) as m (channel, form, event_code, category, needs_approval)
  left join private.shepower_event_map o on o.channel = m.channel and o.form = m.form
  where m.channel = p_channel and m.form = p_form $$;
revoke execute on function private.shepower_form_map(text, text) from public, anon, authenticated;
