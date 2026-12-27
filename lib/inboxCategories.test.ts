/**
 * Message Center inbox filters: category rules, counts, and the loader's
 * use of existing records (fake database).
 *   node --experimental-test-module-mocks --import ./scripts/ts-test-loader.mjs --test lib/inboxCategories.test.ts
 */
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { inboxCategoriesFor, inboxFilterCounts, matchesInboxFilter, INBOX_FILTERS, isInboxFilterKey } from "./inboxCategories";

const here = (p: string) => new URL(p, import.meta.url).href;

describe("inbox categories", () => {
  it("maps existing records to categories", () => {
    assert.deepEqual(inboxCategoriesFor({ inquiryTypes: ["pypl"], keywordTextCount: 0 }), ["registered"]);
    assert.deepEqual(inboxCategoriesFor({ inquiryTypes: ["puppy_finder"], keywordTextCount: 0 }), ["puppy_finder"]);
    assert.deepEqual(inboxCategoriesFor({ inquiryTypes: ["puppy_interest"], keywordTextCount: 0 }), ["puppy_inquiries"]);
    assert.deepEqual(inboxCategoriesFor({ inquiryTypes: ["puppy_reservation"], keywordTextCount: 0 }), ["puppy_inquiries"]);
    assert.deepEqual(inboxCategoriesFor({ inquiryTypes: [], keywordTextCount: 2 }), ["text_leads"]);
    assert.deepEqual(inboxCategoriesFor({ inquiryTypes: ["general"], keywordTextCount: 0 }), [], "general questions are in All only");
  });

  it("a contact can be in several categories, each listed once, in filter order", () => {
    assert.deepEqual(
      inboxCategoriesFor({ inquiryTypes: ["puppy_interest", "pypl", "puppy_finder", "pypl", "puppy_reservation"], keywordTextCount: 1 }),
      ["registered", "puppy_finder", "puppy_inquiries", "text_leads"]
    );
  });

  it("filters and counts: All = everyone, Unread uses unread messages, multi-category contacts count in each", () => {
    const items = [
      { categories: ["registered", "puppy_finder"] as const, unreadCount: 1 },
      { categories: ["registered"] as const, unreadCount: 0 },
      { categories: ["text_leads"] as const, unreadCount: 0 },
      { categories: [] as const, unreadCount: 3 },
    ].map((i) => ({ ...i, categories: [...i.categories] }));
    assert.deepEqual(inboxFilterCounts(items), { all: 4, unread: 2, registered: 2, puppy_finder: 1, puppy_inquiries: 0, text_leads: 1 });
    assert.ok(matchesInboxFilter(items[0], "puppy_finder"));
    assert.ok(!matchesInboxFilter(items[1], "unread"));
  });

  it("filter order and keys", () => {
    assert.deepEqual(INBOX_FILTERS.map((f) => f.label), ["All", "Unread", "Registered", "Puppy Finder", "Puppy Inquiries", "Text Leads"]);
    assert.ok(isInboxFilterKey("text_leads"));
    assert.ok(!isInboxFilterKey("bogus"));
    assert.ok(!isInboxFilterKey(null));
  });
});

// ---- Loader against a fake database ----

type Row = Record<string, any>;
const T = (h: number) => new Date(Date.UTC(2026, 11, 20, h)).toISOString();

const DB: Record<string, Row[]> = {
  contacts: [
    // Registered + Puppy Finder, one unread message.
    { id: "c1", first_name: "Ana", last_name: null, display_name: null, is_archived: false, messages_cleared_at: null, created_at: T(1), last_activity_at: T(9), lead_score: 5, status: "new" },
    // Texted PUPPY only - no form, no message.
    { id: "c2", first_name: "Ben", last_name: null, display_name: null, is_archived: false, messages_cleared_at: null, created_at: T(2), last_activity_at: T(8), lead_score: 0, status: "new" },
    // Puppy inquiry, conversation deleted after it (cleared) - stays hidden.
    { id: "c3", first_name: "Cy", last_name: null, display_name: null, is_archived: false, messages_cleared_at: T(6), created_at: T(3), last_activity_at: T(7), lead_score: 0, status: "new" },
    // Text lead whose conversation was cleared, then texted again - shows.
    { id: "c4", first_name: "Di", last_name: null, display_name: null, is_archived: false, messages_cleared_at: T(4), created_at: T(3), last_activity_at: T(6), lead_score: 0, status: "new" },
    // Text lead whose conversation was deleted after their last text - stays hidden.
    { id: "c6", first_name: "Fay", last_name: null, display_name: null, is_archived: false, messages_cleared_at: T(4), created_at: T(1), last_activity_at: T(4), lead_score: 0, status: "new" },
    // Manually added, no records - not in the inbox.
    { id: "c5", first_name: "Ed", last_name: null, display_name: null, is_archived: false, messages_cleared_at: null, created_at: T(3), last_activity_at: T(5), lead_score: 0, status: "new" },
  ],
  inquiries: [
    { id: "i1", contact_id: "c1", inquiry_type: "pypl", created_at: T(1) },
    { id: "i2", contact_id: "c1", inquiry_type: "puppy_finder", created_at: T(2) },
    { id: "i3", contact_id: "c3", inquiry_type: "puppy_interest", created_at: T(3) },
  ],
  interests: [],
  timeline_events: [],
  notes: [],
  messages: [{ id: "m1", conversation_id: "v1", contact_id: "c1", direction: "inbound", is_read: false, created_at: T(1) }],
  roezan_keyword_events: [
    { contact_id: "c2", received_at: T(2), created_at: T(2) },
    { contact_id: "c2", received_at: T(3), created_at: T(3) },
    { contact_id: "c4", received_at: T(5), created_at: T(5) },
    { contact_id: "c6", received_at: T(2), created_at: T(2) },
    { contact_id: null, received_at: T(5), created_at: T(5) },
  ],
};

function fakeQuery(table: string) {
  let rows = [...(DB[table] ?? [])];
  const q: any = {
    select: () => q,
    order: () => q,
    eq: (col: string, v: unknown) => ((rows = rows.filter((r) => r[col] === v)), q),
    in: (col: string, vs: unknown[]) => ((rows = rows.filter((r) => vs.includes(r[col]))), q),
    not: (col: string, _op: string, _v: unknown) => ((rows = rows.filter((r) => r[col] !== null)), q),
    range: (from: number, to: number) => ((rows = rows.slice(from, to + 1)), q),
    then: (resolve: (v: unknown) => void) => resolve({ data: rows, error: null }),
  };
  return q;
}

mock.module(here("./supabase/admin.ts"), { namedExports: { createAdminClient: () => ({ from: fakeQuery }) } });

describe("Message Center loader: categories from existing records", async () => {
  const { getMessageCenterData } = await import("./messageCenter");
  const { list, detailsByContactId } = await getMessageCenterData();
  const byId = Object.fromEntries(list.map((i) => [i.contactId, i]));

  it("includes existing leads, including text-only leads; respects deleted conversations", () => {
    assert.deepEqual(list.map((i) => i.contactId).sort(), ["c1", "c2", "c4"]);
    assert.ok(detailsByContactId.c3 && detailsByContactId.c5 && detailsByContactId.c6, "detail bundles still exist for direct links");
  });

  it("each contact is one row with all its categories", () => {
    assert.deepEqual(byId.c1.categories, ["registered", "puppy_finder"]);
    assert.deepEqual(byId.c2.categories, ["text_leads"]);
    assert.equal(list.filter((i) => i.contactId === "c1").length, 1);
  });

  it("text leads show their source and first text time; unread is unchanged", () => {
    assert.deepEqual(byId.c2.sources, ["PUPPY Text"]);
    assert.equal(byId.c2.receivedAt, T(2));
    assert.equal(byId.c1.unreadCount, 1);
    assert.equal(byId.c2.unreadCount, 0);
  });

  it("counts match the rows", () => {
    assert.deepEqual(inboxFilterCounts(list), { all: 3, unread: 1, registered: 1, puppy_finder: 1, puppy_inquiries: 0, text_leads: 2 });
  });
});
