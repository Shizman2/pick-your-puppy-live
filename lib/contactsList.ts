import "server-only";
import { createAdminClient } from "./supabase/admin";
import type { ContactListItem, ContactRow } from "./contactTypes";
import { activeInquiryIdsFor, badgesForContact, type InquiryForBadges } from "./contactBadges";
import { getUnreadContactIds } from "./unreadCount";
import { summarizeKeywordActivity, type KeywordActivity, type KeywordEventRow } from "./keywordActivity";

/**
 * PUPPY keyword texts per contact (roezan_keyword_events, supabase/046).
 * Read in pages so it keeps working past the API's 1,000-row default. If
 * the table can't be read, the Contacts list still loads, just without
 * keyword activity. Also used by the Message Center's Text Leads filter
 * (lib/messageCenter.ts).
 */
export async function getKeywordActivity(admin: ReturnType<typeof createAdminClient>): Promise<Map<string, KeywordActivity>> {
  const rows: KeywordEventRow[] = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin
      .from("roezan_keyword_events")
      .select("contact_id, received_at, created_at")
      .not("contact_id", "is", null)
      .order("created_at", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) {
      console.error(`[contacts] keyword activity unavailable: ${error.message}`);
      return new Map();
    }
    rows.push(...((data || []) as KeywordEventRow[]));
    if (!data || data.length < PAGE) break;
  }
  return summarizeKeywordActivity(rows);
}

/**
 * Fetches every contact - active AND archived, so the list page can
 * offer an Archived view to restore from - plus enough of their
 * inquiries/interests to build list-page badges and breed search terms,
 * and the shared unread flag (lib/unread.ts; always false for archived
 * contacts). Deliberately does this in a small handful of plain queries
 * rather than a single complex join or a Postgres view/RPC - Phase 1A
 * scale is a single small business's contact list, not a dataset that
 * needs that kind of optimization yet.
 */
export async function getContactsListData(): Promise<ContactListItem[]> {
  const admin = createAdminClient();

  const { data: contactsData, error: contactsError } = await admin
    .from("contacts")
    .select("*")
    .order("created_at", { ascending: false });

  if (contactsError) throw new Error(contactsError.message);

  const contacts = (contactsData || []) as ContactRow[];
  const contactIds = contacts.map((c) => c.id);

  if (contactIds.length === 0) {
    return [];
  }

  const [{ data: inquiriesData, error: inquiriesError }, { data: interestsData, error: interestsError }, unreadContactIds, keywordActivity] =
    await Promise.all([
      admin
        .from("inquiries")
        .select("id, contact_id, inquiry_type, puppy_name, breed, subject, created_at")
        .in("contact_id", contactIds),
      admin.from("interests").select("inquiry_id, is_active").in("contact_id", contactIds),
      getUnreadContactIds(),
      getKeywordActivity(admin),
    ]);

  if (inquiriesError) throw new Error(inquiriesError.message);
  if (interestsError) throw new Error(interestsError.message);

  const inquiries = (inquiriesData || []) as InquiryForBadges[];
  const interestRows = (interestsData || []) as { inquiry_id: string | null; is_active: boolean }[];

  const inquiriesByContact = new Map<string, InquiryForBadges[]>();
  for (const inquiry of inquiries) {
    const list = inquiriesByContact.get(inquiry.contact_id) || [];
    list.push(inquiry);
    inquiriesByContact.set(inquiry.contact_id, list);
  }

  return contacts.map((contact) => {
    const contactInquiries = inquiriesByContact.get(contact.id) || [];
    const activeInquiryIds = activeInquiryIdsFor(contactInquiries, interestRows);

    const inquiryTypes = Array.from(
      new Set(
        contactInquiries.filter((i) => activeInquiryIds.has(i.id)).map((i) => i.inquiry_type)
      )
    );

    const breeds = Array.from(
      new Set(
        contactInquiries
          .filter((i) => i.inquiry_type === "puppy_finder" && i.breed)
          .map((i) => i.breed as string)
      )
    );

    return {
      ...contact,
      badges: badgesForContact(contactInquiries, activeInquiryIds),
      breeds,
      inquiryTypes,
      hasUnread: unreadContactIds.has(contact.id),
      keywordActivity: keywordActivity.get(contact.id) ?? null,
    };
  });
}
