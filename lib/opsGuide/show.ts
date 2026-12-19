import "server-only";
import { createAdminClient } from "../supabase/admin";
import type { GuideShow } from "./guides";

/**
 * The current show, read-only, for filling in the guide (dates, attendee
 * link, list name). Only non-secret event fields are selected. Never throws:
 * the guide still works without a show.
 */
export async function getGuideShow(): Promise<GuideShow> {
  const empty: GuideShow = { showAt: null, timezone: null, slug: null, status: null, roezanListId: null };
  try {
    const { data, error } = await createAdminClient()
      .from("events")
      .select("show_at, show_timezone, slug, status, roezan_list_id")
      .limit(1)
      .maybeSingle();
    if (error || !data) return empty;
    return {
      showAt: data.show_at ?? null,
      timezone: data.show_timezone ?? null,
      slug: data.slug ?? null,
      status: data.status ?? null,
      roezanListId: data.roezan_list_id ?? null,
    };
  } catch (err) {
    console.error(`[ops-guide] show load failed: ${err instanceof Error ? err.message : err}`);
    return empty;
  }
}
