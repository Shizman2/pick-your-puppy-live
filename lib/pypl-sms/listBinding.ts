/**
 * Which Roezan list belongs to which show. Pure, client-safe helpers shared
 * by the admin save action and the sync engine.
 *
 * Every showcase has its own Roezan list (connected to that show's Roezan
 * custom event). Three guards keep registrants off a previous show's list:
 *
 *  1. Binding: when a list ID is entered, the show time it was entered for is
 *     stored with it (events.roezan_list_show_at). Changing the show date
 *     clears the list ID, and the sync refuses a list whose binding doesn't
 *     match the current show time.
 *  2. No reuse: a list that already received registrants of another show
 *     can't be entered again, and the sync refuses it too.
 *  3. Name check: the sync only sends to a list whose name in Roezan contains
 *     the show's date (e.g. "Pick Your Puppy Live – December 26, 2026").
 */

export const SAME_SHOW_TOLERANCE_MS = 6 * 24 * 60 * 60 * 1000;
const BINDING_TOLERANCE_MS = 1000;

export type ListUse = { eventId: string | null; showAt: string };

/** A recorded use of a list that belongs to a different show. */
export function isOtherShow(use: ListUse, eventId: string, showAt: string, toleranceMs = SAME_SHOW_TOLERANCE_MS): boolean {
  if (use.eventId !== eventId) return true;
  const diff = Math.abs(Date.parse(use.showAt) - Date.parse(showAt));
  return !Number.isFinite(diff) || diff > toleranceMs;
}

export function sameInstant(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const diff = Math.abs(Date.parse(a) - Date.parse(b));
  return Number.isFinite(diff) && diff <= BINDING_TOLERANCE_MS;
}

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\b(\d{1,2})(st|nd|rd|th)\b/g, "$1")
    .replace(/[,.]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The show's calendar date in its own time zone, in the spellings a list name may use. */
export function showDateLabels(showAt: string, timeZone: string): string[] {
  const d = new Date(showAt);
  if (!Number.isFinite(d.getTime())) return [];
  const part = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone, ...opts }).format(d);
  const month = part({ month: "long" });
  const mon = part({ month: "short" });
  const day = part({ day: "numeric" });
  const year = part({ year: "numeric" });
  const mm = part({ month: "2-digit" });
  const dd = part({ day: "2-digit" });
  return [`${month} ${day}, ${year}`, `${mon} ${day}, ${year}`, `${Number(mm)}/${Number(dd)}/${year}`, `${mm}/${dd}/${year}`, `${year}-${mm}-${dd}`];
}

export function listNameMatchesShow(name: string, showAt: string, timeZone: string): boolean {
  const n = ` ${normalize(name)} `;
  return showDateLabels(showAt, timeZone).some((label) => {
    const l = normalize(label);
    // Whole-token match, so "December 2, 2026" never matches "December 26, 2026".
    return new RegExp(`(^|[^0-9a-z])${l.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}($|[^0-9a-z])`).test(n);
  });
}

export type BindingInput = {
  eventId: string;
  current: { showAt: string; listId: number | null; listShowAt: string | null };
  /** The list ID being saved; undefined when the save doesn't include it. */
  requestedListId: number | null | undefined;
  /** The show time being saved (or the current one). */
  newShowAt: string;
  /** Recorded uses of the requested list (rows already sent to it). */
  priorUses: ListUse[];
};

export type BindingResult =
  | { ok: true; listId: number | null; listShowAt: string | null; notice?: string }
  | { ok: false; error: string };

export function decideListBinding(input: BindingInput): BindingResult {
  const { current, newShowAt } = input;
  const listId = input.requestedListId === undefined ? current.listId : input.requestedListId;
  if (listId === null) return { ok: true, listId: null, listShowAt: null };

  const listChanged = listId !== current.listId;
  const showMoved = !sameInstant(current.showAt, newShowAt);

  if (!listChanged) {
    if (showMoved) {
      return {
        ok: true,
        listId: null,
        listShowAt: null,
        notice: "The show date or time changed, so the Roezan list ID was cleared. Enter the list for this show's date to turn text reminders back on.",
      };
    }
    return { ok: true, listId, listShowAt: current.listShowAt };
  }

  const other = input.priorUses.find((u) => isOtherShow(u, input.eventId, newShowAt));
  if (other) {
    return {
      ok: false,
      error: `Roezan list ${listId} was already used for an earlier show (${other.showAt.slice(0, 10)}). Create a new list for this show and enter its ID.`,
    };
  }
  return { ok: true, listId, listShowAt: newShowAt };
}
