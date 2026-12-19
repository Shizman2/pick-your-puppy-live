-- Pick Your Puppy Live: SMS consent records and Roezan event registration.
--
-- 1. events.roezan_event_id: the Roezan custom event (integer id from the
--    Roezan dashboard) whose reminders go to this show's registrants. Set in
--    the admin dashboard for each show. Registrations are only sent to Roezan
--    when that event's start time matches show_at.
--
-- 2. pypl_sms_registrations: one row per Pick Your Puppy Live registration.
--    - The SMS consent record: whether the person ticked the optional SMS box
--      (sms_consent), the exact wording they agreed to (consent_text) and its
--      version, when (consented_at, server time), and where
--      (registration_source, source_url, consent_ip, consent_user_agent).
--      Written once and not changed afterwards.
--    - The state of registering them on the Roezan event. Only rows with
--      sms_consent = true and a usable mobile number are ever sent; all
--      others are status 'skipped' with skip_reason.
--    external_id ('pypl-reg-<inquiry id>') is the stable id sent to Roezan,
--    which answers a repeat with "already registered" and sends nothing again.
--
-- Kept in its own table rather than new inquiries columns because inquiries
-- rows are written by submit_website_inquiry() (035), which lists its
-- columns explicitly and is shared by every website form.
--
-- Purely additive. Must be applied before deploying the code that uses it:
-- the admin dashboard saves every events column, including roezan_event_id.

alter table events add column if not exists roezan_event_id integer
  check (roezan_event_id is null or roezan_event_id > 0);

create table if not exists pypl_sms_registrations (
  id uuid primary key default gen_random_uuid(),
  -- set null, not cascade: deleting a registration must keep the consent record.
  inquiry_id uuid unique references inquiries (id) on delete set null,
  event_id uuid references events (id) on delete set null,
  show_at timestamptz not null,

  -- Consent record
  sms_consent boolean not null,
  consent_text text,                      -- exact wording agreed to; null when not consented
  consent_version text,                   -- wording version the form showed
  consented_at timestamptz,               -- server time the consent was received; null when not consented
  registration_source text not null,      -- e.g. 'pypl_registration_form'
  source_url text,
  consent_ip text,
  consent_user_agent text,

  -- Details sent to Roezan, snapshotted so every retry sends the identical request
  phone_e164 text,
  first_name text,
  last_name text,
  email text,

  -- Roezan sync state
  external_id text not null unique,
  status text not null check (status in ('skipped', 'pending', 'in_progress', 'registered', 'already_registered', 'failed', 'expired')),
  skip_reason text,                       -- not_consented, no_phone, invalid_phone, consent_version_mismatch, external_id_conflict, roezan_contact_deleted
  roezan_event_id integer,
  roezan_contact_id integer,
  roezan_registrant_id integer,
  contact_created boolean,
  registration_texts_queued boolean,
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz,
  claimed_at timestamptz,
  last_error text,                        -- Roezan/network error, no secrets
  last_http_status integer,
  synced_at timestamptz,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- A row can only be sent with a recorded consent and a number.
  constraint pypl_sms_send_requires_consent check (
    status in ('skipped', 'expired') or (sms_consent and consent_text is not null and consented_at is not null and phone_e164 is not null)
  )
);

create index if not exists pypl_sms_registrations_due_idx on pypl_sms_registrations (status, next_attempt_at);
create index if not exists pypl_sms_registrations_show_idx on pypl_sms_registrations (event_id, show_at);

-- Server-only, like events and pypl_email_sends: RLS on, no policies.
alter table pypl_sms_registrations enable row level security;
