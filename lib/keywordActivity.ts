/**
 * PUPPY keyword activity per CRM contact, from roezan_keyword_events
 * (supabase/046): one row per keyword text Roezan delivered, already
 * de-duplicated there. Here they are rolled up per contact, so lists count
 * people, not messages. Pure (no server imports): used by the Contacts
 * list loader and its tests.
 */

export type KeywordActivity = {
  /** Keyword texts from this contact. */
  count: number;
  /** When they first texted the keyword. */
  firstAt: string;
  /** Their most recent keyword text. */
  lastAt: string;
};

export type KeywordEventRow = { contact_id: string | null; received_at: string | null; created_at: string };

/** contact id -> activity. Events not linked to a contact (e.g. a deleted contact) are left out. */
export function summarizeKeywordActivity(rows: KeywordEventRow[]): Map<string, KeywordActivity> {
  const out = new Map<string, KeywordActivity>();
  for (const r of rows) {
    if (!r.contact_id) continue;
    // When Roezan received the text; when it reached us as a fallback.
    const at = r.received_at && Number.isFinite(Date.parse(r.received_at)) ? r.received_at : r.created_at;
    const t = Date.parse(at);
    if (!Number.isFinite(t)) continue;
    const cur = out.get(r.contact_id);
    if (!cur) {
      out.set(r.contact_id, { count: 1, firstAt: at, lastAt: at });
      continue;
    }
    cur.count++;
    if (t < Date.parse(cur.firstAt)) cur.firstAt = at;
    if (t > Date.parse(cur.lastAt)) cur.lastAt = at;
  }
  return out;
}

/** Most recent keyword text first; contacts without any go last. */
export function compareByLatestKeyword(a: KeywordActivity | null | undefined, b: KeywordActivity | null | undefined): number {
  const at = a ? Date.parse(a.lastAt) : -Infinity;
  const bt = b ? Date.parse(b.lastAt) : -Infinity;
  if (at === bt) return 0;
  return bt > at ? 1 : -1;
}
