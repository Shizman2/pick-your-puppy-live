/**
 * PUPPY Text Leads (Contacts filter): roll-up of roezan_keyword_events per contact.
 * Run: npm run test:keyword
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { compareByLatestKeyword, summarizeKeywordActivity, type KeywordEventRow } from "../keywordActivity";

const ev = (contact_id: string | null, received_at: string | null, created_at = received_at || "2026-12-19T00:00:00Z"): KeywordEventRow => ({ contact_id, received_at, created_at });

describe("PUPPY keyword activity per contact", () => {
  // The real pattern seen in production: two people, three texts each.
  const rows = [
    ev("A", "2026-12-19T20:50:53+00:00"),
    ev("B", "2026-12-19T20:52:18+00:00"),
    ev("A", "2026-12-19T20:51:15+00:00"),
    ev("B", "2026-12-19T20:56:18+00:00"),
    ev("B", "2026-12-19T21:03:37+00:00"),
    ev("A", "2026-12-19T21:04:37+00:00"),
  ];

  it("counts people, not messages", () => {
    const m = summarizeKeywordActivity(rows);
    assert.equal(m.size, 2);
    assert.equal(m.get("A")!.count, 3);
    assert.equal(m.get("B")!.count, 3);
  });

  it("knows when each person first and last texted, whatever order the rows come in", () => {
    const m = summarizeKeywordActivity([...rows].reverse());
    assert.equal(m.get("A")!.firstAt, "2026-12-19T20:50:53+00:00");
    assert.equal(m.get("A")!.lastAt, "2026-12-19T21:04:37+00:00");
    assert.equal(m.get("B")!.firstAt, "2026-12-19T20:52:18+00:00");
    assert.equal(m.get("B")!.lastAt, "2026-12-19T21:03:37+00:00");
  });

  it("leaves out events with no contact (e.g. a deleted contact) and uses arrival time when Roezan sent none", () => {
    const m = summarizeKeywordActivity([ev(null, "2026-12-19T20:00:00Z"), ev("C", null, "2026-12-19T22:00:00Z")]);
    assert.deepEqual([...m.keys()], ["C"]);
    assert.equal(m.get("C")!.lastAt, "2026-12-19T22:00:00Z");
  });

  it("sorts by the most recent keyword text, people who never texted last", () => {
    const m = summarizeKeywordActivity(rows);
    const list = [
      { id: "none", k: null },
      { id: "B", k: m.get("B")! },
      { id: "A", k: m.get("A")! },
    ];
    assert.deepEqual(list.sort((x, y) => compareByLatestKeyword(x.k, y.k)).map((x) => x.id), ["A", "B", "none"]);
  });
});
