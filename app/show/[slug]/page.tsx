import ShowPageClient from "./ShowPageClient";
import { createAdminClient } from "../../../lib/supabase/admin";
import { createServerSupabaseClient } from "../../../lib/supabase/server";
import { getEventState, type EventState } from "../../../lib/eventTime";
import { formatShowDate, formatShowTime } from "../../../lib/formatEventDateTime";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";
// force-dynamic alone does not stop Next 14 from caching the Supabase read
// (it was cached for a year, serving stale event data incl. the live link).
export const fetchCache = "force-no-store";

const VALID_PREVIEW_STATES: EventState[] = ["scheduled", "countdown", "live"];

/**
 * Server component: reads the real event row, computes the correct
 * initial state using the server's own clock, and only includes the
 * live-show link if the show has actually started.
 *
 * Preview override: if ?preview=scheduled|countdown|live is present,
 * it's only honored after confirming there's a real logged-in admin
 * session server-side. Anyone else visiting the same URL with that
 * parameter just gets the real, current state instead - the parameter
 * itself grants no access. Even in a forced "live" preview, the real
 * live_show_link is never revealed; the button stays a placeholder.
 */
export default async function ShowPage({
  params,
  searchParams,
}: {
  params: { slug: string };
  searchParams: { preview?: string };
}) {
  const admin = createAdminClient();
  const { data: event, error } = await admin
    .from("events")
    .select("*")
    .eq("slug", params.slug)
    .single();

  if (error || !event) {
    notFound();
  }

  const now = new Date();
  const countdownStartsAt = new Date(event.countdown_starts_at);
  const showAt = new Date(event.show_at);
  let state = getEventState(now, countdownStartsAt, showAt);
  let liveShowLink: string | null = state === "live" ? event.live_show_link : null;
  let previewMode = false;
  const initialRemainingMs = showAt.getTime() - now.getTime();

  const requestedPreview = searchParams.preview;
  if (requestedPreview && VALID_PREVIEW_STATES.includes(requestedPreview as EventState)) {
    const supabase = createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (user) {
      state = requestedPreview as EventState;
      previewMode = true;
      liveShowLink = null;
    }
  }

  if (!previewMode && event.status !== "published") {
    notFound();
  }

  // The full row goes to a client component, so everything in it is sent
  // to the browser. Strip the live-show link from it; the link only
  // reaches the page through initialLiveShowLink / /api/event-status once
  // the show is actually live.
  const publicEvent = { ...event, live_show_link: null };

  return (
    <ShowPageClient
      event={publicEvent}
      initialState={state}
      showAt={event.show_at}
      showDateDisplay={formatShowDate(event.show_at, event.show_timezone)}
      showTimeDisplay={formatShowTime(event.show_at, event.show_timezone)}
      initialLiveShowLink={liveShowLink}
      previewMode={previewMode}
      initialRemainingMs={initialRemainingMs}
    />
  );
}

