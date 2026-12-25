-- Owner notifications, Step B: notification history, per-type switches for
-- webinar registrations / PUPPY keyword leads / text replies, backup email
-- (off by default), and the strict 15-minute visitor-alert cooldown.
--
-- Additive only: two new tables and four new columns on the existing
-- admin_notification_preferences (supabase/005_push_notifications.sql).
-- Nothing existing is changed or removed. The app keeps working without
-- this migration (alerts behave as in Step A); applying it turns the new
-- features on. Safe to run more than once.
--
-- Server-only, like every admin table here: RLS on, no policies, and no
-- access for the anon/authenticated roles. The service-role client is used
-- from server code that has already checked requireAdminUser() (or from
-- signed webhooks / the public form routes, which only insert).

-- 1. History: one row per owner alert event.
create table if not exists owner_notifications (
  id uuid primary key default gen_random_uuid(),
  event_type text not null,
  -- One row per real event (e.g. 'inquiry:<id>', 'sms:<message fingerprint>'):
  -- a retried request or redelivered webhook can never alert twice.
  event_key text not null unique,
  title text not null,
  body text not null,                       -- what the push said: first name + context only
  url text not null,                        -- admin page the notification opens
  contact_id uuid references contacts (id) on delete set null,
  -- In-app details never sent in a push (e.g. last 4 digits / Roezan link /
  -- text of a reply from an unknown number).
  detail jsonb,
  -- Text replies: one push per contact (or unknown number) per cooldown.
  cooldown_key text,
  push_status text not null default 'pending'
    check (push_status in ('pending', 'sent', 'failed', 'no_devices', 'not_configured', 'disabled', 'cooldown', 'skipped')),
  push_sent integer not null default 0,
  push_failed integer not null default 0,
  email_status text
    check (email_status in ('sent', 'failed', 'not_configured', 'limit_reached')),
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists owner_notifications_created_idx on owner_notifications (created_at desc);
create index if not exists owner_notifications_unread_idx on owner_notifications (created_at desc) where read_at is null;
create index if not exists owner_notifications_cooldown_idx on owner_notifications (cooldown_key, created_at) where cooldown_key is not null;
create index if not exists owner_notifications_email_sent_idx on owner_notifications (created_at) where email_status = 'sent';

alter table owner_notifications enable row level security;
revoke all on table public.owner_notifications from public, anon, authenticated;
grant all on table public.owner_notifications to service_role;

-- 2. Strict visitor-alert cooldown: the time of the last visitor alert. The
-- route claims the next alert with one conditional update (compare-and-set
-- on last_sent_at), so two server instances can never both send one.
create table if not exists owner_notification_state (
  key text primary key,
  last_sent_at timestamptz not null default 'epoch',
  updated_at timestamptz not null default now()
);

insert into owner_notification_state (key, last_sent_at) values ('funnel_visitor', 'epoch')
on conflict (key) do nothing;

alter table owner_notification_state enable row level security;
revoke all on table public.owner_notification_state from public, anon, authenticated;
grant all on table public.owner_notification_state to service_role;

-- 3. New switches. The three alert types default on (they already alert
-- today); backup email defaults OFF and only ever sends when no device
-- received the push.
alter table admin_notification_preferences
  add column if not exists notify_webinar_registrations boolean not null default true,
  add column if not exists notify_keyword_leads boolean not null default true,
  add column if not exists notify_sms_replies boolean not null default true,
  add column if not exists email_backup_enabled boolean not null default false;
