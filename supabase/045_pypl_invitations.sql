-- Pick Your Puppy Live: "Invite to Showcase" email invitations.
--
-- 1. pypl_invitations: one row per invitation per person per show. The
--    unique index (event, show time, email) is the duplicate guard: an
--    address can be invited to a given show once. Rows are also the send
--    log (queued -> sending -> sent / failed) and count toward the shared
--    daily sending limit together with pypl_email_sends.
--    token: random, unguessable; carried in the invitation's registration
--    link (?inv=) to credit registrations, and in its unsubscribe link.
--
-- 2. email_unsubscribes: addresses that opted out of marketing email
--    (invitations). Checked before every invitation. Registration
--    confirmations and show reminders to people who registered are
--    transactional and are not affected.
--
-- 3. Widens two existing check constraints so the admin template editor can
--    store and test the new "invitation" template. Only the allowed values
--    grow; every existing row stays valid. Same pattern as 009 (content_blocks).
--
-- The business mailing address required in invitations is stored in the
-- existing content_blocks "settings" bucket (section_key
-- 'business_mailing_address'); no schema change is needed for it.
--
-- Additive otherwise. No existing row is changed or removed.
-- Apply before deploying the code that uses it.

create table if not exists pypl_invitations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events (id) on delete cascade,
  show_at timestamptz not null,
  email text not null,                          -- normalized: trimmed, lower-case
  first_name text,
  -- set null: deleting a contact keeps the invitation (and its count toward the sending limit).
  contact_id uuid references contacts (id) on delete set null,
  source text not null check (source in ('quick', 'contacts')),
  permission_note text not null,                -- why we may email them (admin-confirmed, or CRM contact consent)
  invited_by uuid references auth.users (id) on delete set null,
  token text not null unique,
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'cancelled')), -- cancelled: unsubscribed or registered before it went out
  attempts integer not null default 0 check (attempts >= 0),
  permanent_failure boolean not null default false,
  claimed_at timestamptz,
  sent_at timestamptz,
  provider_message_id text,                     -- Resend email id
  idempotency_key text,                         -- pinned before sending; reused after an unclear result so nothing is delivered twice
  last_error text,                              -- provider/network error, no secrets
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists pypl_invitations_once_idx on pypl_invitations (event_id, show_at, email);
create index if not exists pypl_invitations_status_idx on pypl_invitations (status, updated_at);
create index if not exists pypl_invitations_sent_at_idx on pypl_invitations (sent_at) where status = 'sent';
create index if not exists pypl_invitations_contact_idx on pypl_invitations (contact_id);

create table if not exists email_unsubscribes (
  email text primary key,                       -- normalized: trimmed, lower-case
  unsubscribed_at timestamptz not null default now(),
  source text not null default 'link' check (source in ('link', 'one_click', 'admin')),
  invitation_id uuid references pypl_invitations (id) on delete set null
);

-- Server-only, like pypl_email_sends: RLS on, no policies.
alter table pypl_invitations enable row level security;
alter table email_unsubscribes enable row level security;

-- Template editor: allow an "invitation" template and its test emails.
alter table pypl_email_templates drop constraint if exists pypl_email_templates_kind_check;
alter table pypl_email_templates add constraint pypl_email_templates_kind_check
  check (kind in ('confirmation', 'reminder_24h', 'reminder_1h', 'live', 'invitation'));

alter table pypl_email_sends drop constraint if exists pypl_email_sends_test_of_check;
alter table pypl_email_sends add constraint pypl_email_sends_test_of_check
  check (test_of in ('confirmation', 'reminder_24h', 'reminder_1h', 'live', 'invitation'));
