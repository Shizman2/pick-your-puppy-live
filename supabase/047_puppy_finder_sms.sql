-- Puppy Finder: SMS consent records and Roezan "Puppy Finder" list + confirmation text.
--
-- puppy_finder_sms: one row per Puppy Finder request.
--  - Two independent SMS consent records, each with the exact wording agreed
--    to, its version and the server time it was received (null when not
--    given):
--      updates_*  "Puppy Finder Updates" (transactional texts about the request)
--      offers_*   "Offers & Puppy Updates" (marketing; recorded only, never sent to Roezan)
--    plus where both came from: consent_source ('puppy_finder_form'),
--    source_url, consent_ip, consent_user_agent. Not changed afterwards.
--  - The Roezan work for rows with Puppy Finder Updates consent and a usable
--    mobile number: subscribe to the "Puppy Finder" list and send one
--    confirmation text (Idempotency-Key 'pf-confirm-<id>'). Every other row
--    is status 'skipped' with skip_reason (not_consented, no_phone,
--    invalid_phone, consent_version_mismatch, roezan_opted_out,
--    roezan_contact_deleted, roezan_invalid_number, roezan_invalid_phone,
--    confirmation_sent_recently).
--
-- Own table, like pypl_sms_registrations (043): inquiries rows are written by
-- submit_website_inquiry() (035), shared by every website form. The
-- inquiries.sms_inquiry_consent / sms_marketing_consent columns keep being
-- filled as before.
--
-- Purely additive: one new table and its indexes. No existing table, column,
-- row, function or policy is changed. Server-only (see the grants at the end).
-- Apply before deploying the code that uses it.

create table if not exists puppy_finder_sms (
  id uuid primary key default gen_random_uuid(),
  -- set null, not cascade: deleting an inquiry or contact must keep the consent record.
  inquiry_id uuid unique references inquiries (id) on delete set null,
  contact_id uuid references contacts (id) on delete set null,

  -- Consent 1: Puppy Finder Updates (transactional)
  updates_consent boolean not null,
  updates_consent_text text,
  updates_consent_version text,
  updates_consented_at timestamptz,

  -- Consent 2: Offers & Puppy Updates (marketing)
  offers_consent boolean not null,
  offers_consent_text text,
  offers_consent_version text,
  offers_consented_at timestamptz,

  consent_source text not null,
  source_url text,
  consent_ip text,
  consent_user_agent text,

  -- Details sent to Roezan, snapshotted so every retry sends identical requests
  phone_e164 text,
  first_name text,
  last_name text,
  email text,

  -- Roezan state
  status text not null check (status in ('skipped', 'pending', 'in_progress', 'sent', 'failed', 'expired')),
  skip_reason text,
  roezan_list_id integer,
  roezan_contact_id integer,
  list_status text check (list_status is null or list_status in ('subscribed', 'already_subscribed')),
  confirmation_text text,
  confirmation_sent_at timestamptz,
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz,
  claimed_at timestamptz,
  last_error text,                        -- Roezan/network error, no secrets
  last_http_status integer,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- Each consent is all-or-nothing: given with wording, version and time, or not given.
  constraint puppy_finder_sms_updates_record check (
    (updates_consent and updates_consent_text is not null and updates_consent_version is not null and updates_consented_at is not null)
    or (not updates_consent and updates_consent_text is null and updates_consented_at is null)
  ),
  constraint puppy_finder_sms_offers_record check (
    (offers_consent and offers_consent_text is not null and offers_consent_version is not null and offers_consented_at is not null)
    or (not offers_consent and offers_consent_text is null and offers_consented_at is null)
  ),
  -- Nothing goes to Roezan without Puppy Finder Updates consent and a number.
  constraint puppy_finder_sms_send_requires_consent check (
    status in ('skipped', 'expired') or (updates_consent and phone_e164 is not null)
  )
);

create index if not exists puppy_finder_sms_due_idx on puppy_finder_sms (status, next_attempt_at)
  where status in ('pending', 'in_progress');
create index if not exists puppy_finder_sms_phone_idx on puppy_finder_sms (phone_e164, created_at)
  where phone_e164 is not null;
create index if not exists puppy_finder_sms_contact_idx on puppy_finder_sms (contact_id);

-- Server-only, like pypl_sms_registrations: RLS on, no policies. Supabase
-- grants new tables to anon/authenticated by default, so revoke explicitly.
alter table puppy_finder_sms enable row level security;
revoke all on table public.puppy_finder_sms from public, anon, authenticated;
grant all on table public.puppy_finder_sms to service_role;

notify pgrst, 'reload schema';
