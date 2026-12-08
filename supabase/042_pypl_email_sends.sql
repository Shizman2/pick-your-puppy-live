-- Pick Your Puppy Live email automation.
--
-- 1. pypl_email_sends: one row per email per person per show (plus admin
--    test emails). The unique index (event, show time, recipient, kind) is the
--    duplicate guard: a send is "claimed" by inserting its row, so two
--    overlapping runs can never both send the same email. Rows also serve as
--    the delivery/failure log and feed the daily sending-limit check.
--    Keyed by show_at as well as event_id because the single events row is
--    reused for every show: the next show gets fresh rows automatically.
--
-- 2. pypl_email_templates: the admin-edited wording of the four emails. A row
--    exists only for a customized or disabled template; no row = the built-in
--    default. "Restore default" deletes the row.

create table if not exists pypl_email_sends (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events (id) on delete cascade,
  show_at timestamptz not null,
  recipient_email text not null,               -- normalized: trimmed, lower-case
  kind text not null check (kind in ('confirmation', 'reminder_24h', 'reminder_1h', 'live', 'test')),
  test_of text check (test_of in ('confirmation', 'reminder_24h', 'reminder_1h', 'live')), -- admin test emails: which template
  inquiry_id uuid references inquiries (id) on delete set null,
  -- set null (not cascade): deleting a contact, e.g. a test contact, must
  -- keep its rows, or emails already sent would drop out of the rolling
  -- 24h count and the daily sending limit could be exceeded.
  contact_id uuid references contacts (id) on delete set null,
  status text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
  attempts integer not null default 1 check (attempts >= 1),
  claimed_at timestamptz not null default now(),
  sent_at timestamptz,
  provider_message_id text,                    -- Resend email id
  batch_key text,                              -- idempotency key pinned before sending (batch or single); reused after an unclear result so nothing is delivered twice
  last_error text,                             -- provider/network error, no secrets
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Duplicate guard for real emails (admin test emails may repeat).
create unique index if not exists pypl_email_sends_once_idx
  on pypl_email_sends (event_id, show_at, recipient_email, kind)
  where kind <> 'test';
create index if not exists pypl_email_sends_sent_at_idx on pypl_email_sends (sent_at) where status = 'sent';
create index if not exists pypl_email_sends_show_idx on pypl_email_sends (event_id, show_at);
create index if not exists pypl_email_sends_contact_idx on pypl_email_sends (contact_id);
create index if not exists pypl_email_sends_batch_idx on pypl_email_sends (batch_key) where batch_key is not null;

create table if not exists pypl_email_templates (
  kind text primary key check (kind in ('confirmation', 'reminder_24h', 'reminder_1h', 'live')),
  enabled boolean not null default true,
  subject text not null check (char_length(subject) between 1 and 150),
  headline text not null check (char_length(headline) between 1 and 100),
  body text not null check (char_length(body) between 1 and 2000),
  button_text text not null check (char_length(button_text) between 1 and 40),
  note text not null default '' check (char_length(note) <= 300),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);

-- Server-only tables: RLS on with no policies, so only the service role
-- (the app's server code) can read or write them - same as the events table.
alter table pypl_email_sends enable row level security;
alter table pypl_email_templates enable row level security;
