-- Pick Your Puppy Live: send consenting registrants to a Roezan list instead
-- of registering them on a Roezan event (the Events API is not generally
-- available). Each show's list is connected to that show's Roezan custom
-- event, which sends the confirmation and reminder texts.
--
-- 1. events.roezan_list_id: the Roezan list for the current show, entered in
--    the admin dashboard.
--    events.roezan_list_show_at: the show time the list ID was entered for,
--    set by the server when the list ID is saved. Changing the show date
--    clears the list ID, and nothing is sent while this doesn't match
--    show_at, so registrants never go to a previous show's list.
--
-- 2. pypl_sms_registrations.roezan_list_id: the list each registrant was put
--    on. Also used to refuse a list that already received another show's
--    registrants.
--
-- Purely additive: three nullable columns and one index. No existing column,
-- row, constraint or policy is changed or removed. events.roezan_event_id
-- and the roezan_event_id / roezan_registrant_id / registration_texts_queued
-- columns of pypl_sms_registrations (043) are kept as they are, unused.
--
-- Apply before deploying the code that uses it.

alter table events add column if not exists roezan_list_id integer
  check (roezan_list_id is null or roezan_list_id > 0);

alter table events add column if not exists roezan_list_show_at timestamptz;

alter table pypl_sms_registrations add column if not exists roezan_list_id integer;

create index if not exists pypl_sms_registrations_list_idx
  on pypl_sms_registrations (roezan_list_id)
  where roezan_list_id is not null;
