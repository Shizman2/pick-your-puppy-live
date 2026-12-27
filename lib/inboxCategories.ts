/**
 * Message Center inbox filters: which lead categories a conversation
 * belongs to, worked out from records that already exist - no new data is
 * stored. A contact can be in several categories at once (e.g. registered
 * for the live showcase AND submitted Puppy Finder); it's still one contact
 * and one conversation, just counted under each filter it matches.
 *
 *   Registered       a Pick Your Puppy Live registration (inquiry type pypl)
 *   Puppy Finder     a Puppy Finder submission (puppy_finder)
 *   Puppy Inquiries  asked about a specific puppy: the puppy page inquiry
 *                    form (puppy_interest) or a reservation request
 *                    (puppy_reservation)
 *   Text Leads       texted the PUPPY keyword (roezan_keyword_events)
 *
 * Inquiry types are the contact's active ones - the same rule the Contacts
 * list and its badges use (lib/contactBadges.ts activeInquiryIdsFor), so
 * both screens agree. "Unread" uses the one shared unread rule
 * (lib/unread.ts). Pure: safe in client components and tests.
 */
import type { InquiryType } from "./contactTypes";

export type InboxCategory = "registered" | "puppy_finder" | "puppy_inquiries" | "text_leads";

export type InboxFilterKey = "all" | "unread" | InboxCategory;

export const INBOX_FILTERS: { key: InboxFilterKey; label: string }[] = [
  { key: "all", label: "All" },
  { key: "unread", label: "Unread" },
  { key: "registered", label: "Registered" },
  { key: "puppy_finder", label: "Puppy Finder" },
  { key: "puppy_inquiries", label: "Puppy Inquiries" },
  { key: "text_leads", label: "Text Leads" },
];

const CATEGORY_BY_INQUIRY_TYPE: Partial<Record<InquiryType, InboxCategory>> = {
  pypl: "registered",
  puppy_finder: "puppy_finder",
  puppy_interest: "puppy_inquiries",
  puppy_reservation: "puppy_inquiries",
};

/** The categories for one contact, in filter order, each at most once. */
export function inboxCategoriesFor(input: { inquiryTypes: InquiryType[]; keywordTextCount: number }): InboxCategory[] {
  const found = new Set<InboxCategory>();
  for (const t of input.inquiryTypes) {
    const c = CATEGORY_BY_INQUIRY_TYPE[t];
    if (c) found.add(c);
  }
  if (input.keywordTextCount > 0) found.add("text_leads");
  return INBOX_FILTERS.map((f) => f.key).filter((k): k is InboxCategory => found.has(k as InboxCategory));
}

export interface InboxFilterable {
  categories: InboxCategory[];
  unreadCount: number;
}

export function matchesInboxFilter(item: InboxFilterable, filter: InboxFilterKey): boolean {
  if (filter === "all") return true;
  if (filter === "unread") return item.unreadCount > 0;
  return item.categories.includes(filter);
}

/** How many conversations each filter shows (a contact in two categories counts in both). */
export function inboxFilterCounts(items: InboxFilterable[]): Record<InboxFilterKey, number> {
  const counts = Object.fromEntries(INBOX_FILTERS.map((f) => [f.key, 0])) as Record<InboxFilterKey, number>;
  for (const item of items) {
    for (const f of INBOX_FILTERS) if (matchesInboxFilter(item, f.key)) counts[f.key]++;
  }
  return counts;
}

export function isInboxFilterKey(value: unknown): value is InboxFilterKey {
  return typeof value === "string" && INBOX_FILTERS.some((f) => f.key === value);
}
