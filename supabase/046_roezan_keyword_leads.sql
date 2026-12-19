-- Roezan inbound keyword leads (e.g. someone texts PUPPY).
--
-- Roezan's message.receive webhook (app/api/webhooks/roezan) calls
-- record_roezan_keyword_lead() once per matching inbound text. In ONE
-- transaction it:
--   1. records the delivery in roezan_keyword_events under a fingerprint of
--      the signed payload (unique), so a redelivered webhook is a no-op;
--   2. finds the CRM contact by phone_normalized (the same key website
--      inquiries match on first), or creates one;
--   3. adds a timeline entry and bumps last_activity_at.
-- Any error rolls all of it back, so Roezan's retry starts clean.
--
-- An existing contact's name, email, status, source and consent are never
-- changed (an archived one is un-archived, as a website inquiry does).
-- A new contact gets source 'Roezan – PUPPY Keyword', status 'new' and
-- consent_to_contact = false: texting a keyword is a one-time request, not
-- consent to recurring marketing.
--
-- complete_keyword_lead() is called after a later website inquiry matched
-- such a contact: it fills the placeholder name, a missing email and the
-- contact consent from what the person submitted on the form, and nothing
-- else. Only contacts created by the keyword integration are touched.
--
-- No message text is stored, only the keyword. Purely additive; the new
-- table and functions are server-only (see the grants at the end).
-- Apply before deploying the code that uses it.

create table if not exists roezan_keyword_events (
  id uuid primary key default gen_random_uuid(),
  fingerprint text not null unique,          -- sha256 of the delivery's identity: a redelivery has the same one
  keyword text not null,
  phone_normalized text not null,            -- last 10 digits, as contacts.phone_normalized
  phone_e164 text,
  roezan_contact_id bigint,
  received_at timestamptz,
  contact_id uuid references contacts (id) on delete set null,
  contact_created boolean,
  created_at timestamptz not null default now()
);

create index if not exists roezan_keyword_events_contact_idx on roezan_keyword_events (contact_id);
create index if not exists roezan_keyword_events_phone_idx on roezan_keyword_events (phone_normalized);

-- Server-only: RLS on, no policies.
alter table roezan_keyword_events enable row level security;

create or replace function public.record_roezan_keyword_lead(
  p_fingerprint text,
  p_keyword text,
  p_phone text,
  p_phone_normalized text,
  p_first_name text,
  p_last_name text,
  p_email text,
  p_email_normalized text,
  p_roezan_contact_id bigint,
  p_received_at timestamptz,
  p_source text,
  p_placeholder_name text
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_event_id uuid;
  v_contact contacts%rowtype;
  v_created boolean := false;
  v_unarchived boolean := false;
  v_email_elsewhere boolean := false;
  v_now timestamptz := now();
  v_first text := coalesce(nullif(trim(p_first_name), ''), p_placeholder_name);
  v_last text := nullif(trim(p_last_name), '');
begin
  if p_phone_normalized is null or p_phone_normalized !~ '^[0-9]{10}$' then
    raise exception 'record_roezan_keyword_lead: invalid phone_normalized';
  end if;

  -- 1. Delivery guard: a redelivery of the same message changes nothing.
  insert into roezan_keyword_events (fingerprint, keyword, phone_normalized, phone_e164, roezan_contact_id, received_at)
  values (p_fingerprint, p_keyword, p_phone_normalized, nullif(p_phone, ''), p_roezan_contact_id, p_received_at)
  on conflict (fingerprint) do nothing
  returning id into v_event_id;
  if v_event_id is null then
    return jsonb_build_object('duplicate', true);
  end if;

  -- One writer per phone number at a time, so two texts arriving together
  -- can't both create a contact.
  perform pg_advisory_xact_lock(hashtext('contact-phone:' || p_phone_normalized));

  -- 2. Match by phone (oldest first), or create.
  select * into v_contact from contacts where phone_normalized = p_phone_normalized order by created_at asc limit 1;

  if v_contact.id is null then
    -- An email Roezan has on file is used only if no other contact has it;
    -- otherwise the new contact is flagged for duplicate review instead.
    if p_email_normalized is not null then
      select exists (select 1 from contacts where email_normalized = p_email_normalized) into v_email_elsewhere;
    end if;
    insert into contacts (
      first_name, last_name, display_name,
      phone, phone_normalized, email, email_normalized,
      consent_to_contact, source, status, needs_duplicate_review, last_activity_at
    ) values (
      v_first,
      v_last,
      trim(v_first || ' ' || coalesce(v_last, '')),
      nullif(p_phone, ''),
      p_phone_normalized,
      case when v_email_elsewhere then null else nullif(trim(p_email), '') end,
      case when v_email_elsewhere then null else p_email_normalized end,
      false,
      p_source,
      'new',
      v_email_elsewhere,
      v_now
    )
    returning * into v_contact;
    v_created := true;
  else
    if v_contact.is_archived then
      v_unarchived := true;
    end if;
    update contacts
      set is_archived = false, last_activity_at = v_now, updated_at = v_now
      where id = v_contact.id
      returning * into v_contact;
  end if;

  update roezan_keyword_events set contact_id = v_contact.id, contact_created = v_created where id = v_event_id;

  -- 3. Timeline.
  insert into timeline_events (contact_id, event_type, description, metadata)
  values (
    v_contact.id,
    'sms_keyword',
    'Texted ' || p_keyword || ' to the Roezan number' || case when v_created then ' (new lead)' else '' end,
    jsonb_build_object(
      'keyword', p_keyword,
      'source', 'roezan',
      'roezan_contact_id', p_roezan_contact_id,
      'received_at', p_received_at,
      'contact_created', v_created,
      'unarchived', v_unarchived,
      'marketing_consent', false
    )
  );

  return jsonb_build_object('duplicate', false, 'contact_id', v_contact.id, 'created', v_created, 'unarchived', v_unarchived, 'flagged_duplicate', v_email_elsewhere);
end;
$$;

create or replace function public.complete_keyword_lead(
  p_contact_id uuid,
  p_source text,
  p_placeholder_name text,
  p_first_name text,
  p_last_name text,
  p_email text,
  p_email_normalized text,
  p_consent_to_contact boolean
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_contact contacts%rowtype;
  v_first text := nullif(trim(p_first_name), '');
  v_last text := nullif(trim(p_last_name), '');
  v_name boolean := false;
  v_email boolean := false;
  v_consent boolean := false;
begin
  select * into v_contact from contacts where id = p_contact_id for update;
  if v_contact.id is null or v_contact.source is distinct from p_source then
    return jsonb_build_object('updated', false);
  end if;

  -- Placeholder name -> the name they typed (a name already edited or
  -- supplied is kept).
  if v_first is not null and v_contact.first_name = p_placeholder_name then
    update contacts set first_name = v_first, last_name = v_last, display_name = trim(v_first || ' ' || coalesce(v_last, ''))
      where id = p_contact_id;
    v_name := true;
  end if;

  -- Missing email -> theirs, unless another contact already has it.
  if v_contact.email_normalized is null and p_email_normalized is not null
     and not exists (select 1 from contacts where email_normalized = p_email_normalized and id <> p_contact_id) then
    update contacts set email = nullif(trim(p_email), ''), email_normalized = p_email_normalized where id = p_contact_id;
    v_email := true;
  end if;

  -- The contact-consent box they just ticked on the form.
  if p_consent_to_contact and not v_contact.consent_to_contact then
    update contacts set consent_to_contact = true where id = p_contact_id;
    v_consent := true;
  end if;

  if v_name or v_email or v_consent then
    update contacts set updated_at = now() where id = p_contact_id;
  end if;
  return jsonb_build_object('updated', v_name or v_email or v_consent, 'name', v_name, 'email', v_email, 'consent', v_consent);
end;
$$;

-- Server-only: the webhook calls these with the secret (service role) key.
-- Neither the functions nor the table are reachable by site visitors through
-- the public API (anon) or by signed-in non-service users (authenticated):
-- Postgres lets PUBLIC execute new functions and Supabase grants new objects
-- to anon/authenticated by default, so both are revoked explicitly (RLS on
-- the table stays on as a second layer).
revoke all on table public.roezan_keyword_events from public, anon, authenticated;
grant all on table public.roezan_keyword_events to service_role;

revoke all on function public.record_roezan_keyword_lead(
  text, text, text, text, text, text, text, text, bigint, timestamptz, text, text
) from public, anon, authenticated;
grant execute on function public.record_roezan_keyword_lead(
  text, text, text, text, text, text, text, text, bigint, timestamptz, text, text
) to service_role;

revoke all on function public.complete_keyword_lead(
  uuid, text, text, text, text, text, text, boolean
) from public, anon, authenticated;
grant execute on function public.complete_keyword_lead(
  uuid, text, text, text, text, text, text, boolean
) to service_role;

-- Make the new functions visible to the API immediately.
notify pgrst, 'reload schema';
