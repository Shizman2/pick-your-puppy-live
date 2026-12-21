-- 048: Offers & Puppy Updates (marketing) -> the shared Roezan list
-- "Puppy Plugs Marketing".
--
-- Marketing consent is already recorded on puppy_finder_sms (047:
-- offers_consent with its own wording, version and time). This adds the state
-- of the marketing subscription to the same row, kept apart from the
-- transactional columns (status, attempts, ...) so the two never mix:
-- each has its own status, retries, Roezan list and confirmation text.
--
-- marketing_status:
--   null         no marketing consent on this row, or recorded before 048
--                (no backfill: earlier rows are never sent)
--   pending      to subscribe and confirm; in_progress while claimed
--   sent         on the list and the marketing confirmation was accepted
--   skipped      not sent (marketing_skip_reason: opted out, already on the
--                list, confirmed recently, no/invalid phone, ...)
--   failed / expired
--
-- Also allows marketing-only rows from the Pick Your Puppy Live registration
-- form (consent_source 'pypl_registration_form'): their transactional status
-- is always 'skipped' (event texts live in pypl_sms_registrations).
--
-- Safe to re-run. Apply in the Supabase SQL editor.

alter table puppy_finder_sms add column if not exists marketing_status text;
alter table puppy_finder_sms add column if not exists marketing_skip_reason text;
alter table puppy_finder_sms add column if not exists marketing_list_id integer;
alter table puppy_finder_sms add column if not exists marketing_list_status text;
alter table puppy_finder_sms add column if not exists marketing_confirmation_text text;
alter table puppy_finder_sms add column if not exists marketing_confirmation_sent_at timestamptz;
alter table puppy_finder_sms add column if not exists marketing_attempts integer not null default 0;
alter table puppy_finder_sms add column if not exists marketing_next_attempt_at timestamptz;
alter table puppy_finder_sms add column if not exists marketing_claimed_at timestamptz;
alter table puppy_finder_sms add column if not exists marketing_last_error text;
alter table puppy_finder_sms add column if not exists marketing_last_http_status integer;

alter table puppy_finder_sms drop constraint if exists puppy_finder_sms_marketing_status_check;
alter table puppy_finder_sms add constraint puppy_finder_sms_marketing_status_check check (
  marketing_status is null or marketing_status in ('skipped', 'pending', 'in_progress', 'sent', 'failed', 'expired')
);
alter table puppy_finder_sms drop constraint if exists puppy_finder_sms_marketing_list_status_check;
alter table puppy_finder_sms add constraint puppy_finder_sms_marketing_list_status_check check (
  marketing_list_status is null or marketing_list_status in ('subscribed', 'already_subscribed')
);
alter table puppy_finder_sms drop constraint if exists puppy_finder_sms_marketing_attempts_check;
alter table puppy_finder_sms add constraint puppy_finder_sms_marketing_attempts_check check (marketing_attempts >= 0);
-- Nothing goes to the marketing list without Offers & Puppy Updates consent and a number.
alter table puppy_finder_sms drop constraint if exists puppy_finder_sms_marketing_requires_consent;
alter table puppy_finder_sms add constraint puppy_finder_sms_marketing_requires_consent check (
  marketing_status is null or marketing_status in ('skipped', 'expired') or (offers_consent and phone_e164 is not null)
);

create index if not exists puppy_finder_sms_marketing_due_idx on puppy_finder_sms (marketing_status, marketing_next_attempt_at)
  where marketing_status in ('pending', 'in_progress');

notify pgrst, 'reload schema';
