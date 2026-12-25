/**
 * Roezan PUPPY keyword webhook tests. No network, no database.
 * Run: npm run test:keyword
 */
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fingerprintOf, handleDelivery, matchKeyword, parseDelivery, verifySignature, MAX_BODY_BYTES, type KeywordLead, type RecordResult } from "./webhook";

const SECRET = "whsec_test_only_0123456789";
const sign = (body: string, secret = SECRET) => `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;

// Roezan's documented example payload, with the text changed to the keyword.
const payload = (over: Record<string, unknown> = {}) => ({
  event: "message.receive",
  contactId: 28581,
  contact: {
    id: 28581,
    email: "jane@example.com",
    first_name: "Jane",
    last_name: "Doe",
    phone_number: "15125550142",
    opted_in: 1,
    created_at: "2026-12-17T19:13:24.995Z",
    country_code: "US",
    tags: [{ id: 1073, name: "PUPPY Keyword Lead" }],
    lists: [],
  },
  content: "PUPPY",
  converseUrl: "https://app.roezan.com/admin/conversations?contact=28581",
  received: "2026-12-20T15:00:00+0000",
  type: "sms",
  from: "+15125550142",
  to: "+18885550100",
  recipient: { id: 77, channel: "sms", type: "phone_number", number: "18885550100", numberE164: "+18885550100", label: "Main Line" },
  ...over,
});

let recorded: KeywordLead[];
let seen: Set<string>;
let fail: boolean;
const record = async (lead: KeywordLead): Promise<RecordResult> => {
  if (fail) throw new Error("db down");
  recorded.push(lead);
  if (seen.has(lead.fingerprint)) return { duplicate: true };
  seen.add(lead.fingerprint);
  return { duplicate: false, contactId: "c1", created: true };
};
const deliver = (body: string, signature: string | null = sign(body), secrets = [SECRET]) => handleDelivery(body, signature, { secrets, record });

beforeEach(() => {
  recorded = [];
  seen = new Set();
  fail = false;
});

describe("signature", () => {
  const body = JSON.stringify(payload());

  it("accepts Roezan's sha256=<hex HMAC of the raw body>", () => {
    assert.equal(verifySignature(body, sign(body), [SECRET]), true);
    assert.equal(verifySignature(body, sign(body).toUpperCase().replace("SHA256=", "sha256="), [SECRET]), true);
  });

  it("rejects a missing, malformed, wrong-secret or tampered signature", () => {
    assert.equal(verifySignature(body, null, [SECRET]), false);
    assert.equal(verifySignature(body, "", [SECRET]), false);
    assert.equal(verifySignature(body, sign(body).slice(7), [SECRET]), false, "no sha256= prefix");
    assert.equal(verifySignature(body, "sha256=abc", [SECRET]), false);
    assert.equal(verifySignature(body, sign(body, "another-secret"), [SECRET]), false);
    assert.equal(verifySignature(body.replace("PUPPY", "puppy"), sign(body), [SECRET]), false, "body changed after signing");
    assert.equal(verifySignature(JSON.stringify(JSON.parse(body), null, 2), sign(body), [SECRET]), false, "same JSON, different bytes");
  });

  it("accepts the previous secret while rotating", () => {
    assert.equal(verifySignature(body, sign(body, "old-secret"), [SECRET, "old-secret"]), true);
  });

  it("never accepts anything when no secret is configured", () => {
    assert.equal(verifySignature(body, sign(body, ""), []), false);
    assert.equal(verifySignature(body, sign(body, ""), [""]), false);
  });
});

describe("keyword", () => {
  it("matches PUPPY regardless of capitalization, spaces or surrounding punctuation", () => {
    for (const t of ["PUPPY", "puppy", "Puppy", " pUpPy ", "Puppy!", "puppy.", "\"PUPPY\"", "puppy\n", "ＰＵＰＰＹ"]) assert.equal(matchKeyword(t), "PUPPY", JSON.stringify(t));
  });

  it("ignores everything else", () => {
    for (const t of ["PUPPIES", "PUP", "puppy please", "I want a puppy", "STOP", "", "   ", null, 42, "P U P P Y"]) assert.equal(matchKeyword(t), null, JSON.stringify(t));
  });
});

describe("parsing a delivery", () => {
  it("builds the lead from the sender's number and Roezan's contact snapshot", () => {
    const p = parseDelivery(payload());
    assert.equal(p.kind, "lead");
    if (p.kind !== "lead") return;
    assert.equal(p.lead.phone, "+15125550142");
    assert.equal(p.lead.phoneNormalized, "5125550142"); // last 10 digits, as website inquiries store it
    assert.equal(p.lead.firstName, "Jane");
    assert.equal(p.lead.emailNormalized, "jane@example.com");
    assert.equal(p.lead.roezanContactId, 28581);
    assert.equal(p.lead.receivedAt, "2026-12-20T15:00:00.000Z");
  });

  it("works with no name or email at all", () => {
    const p = parseDelivery(payload({ contact: { id: 1, phone_number: "15125550142" } }));
    assert.ok(p.kind === "lead" && p.lead.firstName === null && p.lead.email === null);
  });

  it("falls back to the contact's number, and ignores a text with no usable number", () => {
    const p = parseDelivery(payload({ from: null }));
    assert.ok(p.kind === "lead" && p.lead.phone === "+15125550142");
    assert.deepEqual(parseDelivery(payload({ from: null, contact: {} })), { kind: "ignore", reason: "no_phone" });
  });

  it("drops an email Roezan has that isn't valid", () => {
    const p = parseDelivery(payload({ contact: { phone_number: "15125550142", email: "not an email" } }));
    assert.ok(p.kind === "lead" && p.lead.email === null);
  });

  it("ignores other events and other texts", () => {
    assert.deepEqual(parseDelivery(payload({ event: "message.status" })), { kind: "ignore", reason: "not_message_receive" });
    assert.deepEqual(parseDelivery(payload({ content: "Is the poodle still available?" })), { kind: "ignore", reason: "not_keyword" });
  });

  it("the same message always has the same fingerprint; another message doesn't", () => {
    assert.equal(fingerprintOf(payload()), fingerprintOf(JSON.parse(JSON.stringify(payload()))));
    assert.notEqual(fingerprintOf(payload()), fingerprintOf(payload({ received: "2026-12-20T15:05:00+0000" })));
    assert.notEqual(fingerprintOf(payload()), fingerprintOf(payload({ from: "+15125550143" })));
  });
});

describe("webhook endpoint behavior", () => {
  it("records a signed PUPPY text", async () => {
    const r = await deliver(JSON.stringify(payload()));
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true, created: true });
    assert.equal(recorded.length, 1);
  });

  it("refuses unsigned or wrongly signed requests without touching the CRM", async () => {
    const body = JSON.stringify(payload());
    for (const sig of [null, "sha256=" + "0".repeat(64), sign(body, "guess")]) {
      const r = await deliver(body, sig);
      assert.equal(r.status, 401);
    }
    assert.equal(recorded.length, 0);
  });

  it("refuses everything when the secret isn't configured", async () => {
    const body = JSON.stringify(payload());
    const r = await deliver(body, sign(body), []);
    assert.equal(r.status, 503);
    assert.equal(recorded.length, 0);
  });

  it("a redelivery is acknowledged but recorded once", async () => {
    const body = JSON.stringify(payload());
    await deliver(body);
    const r = await deliver(body);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true, duplicate: true });
    assert.equal(seen.size, 1);
  });

  it("acknowledges other texts and events without recording them", async () => {
    for (const p of [payload({ content: "hello" }), payload({ event: "contact.updated" })]) {
      const body = JSON.stringify(p);
      const r = await deliver(body);
      assert.equal(r.status, 200);
      assert.ok(r.body.ignored);
    }
    assert.equal(recorded.length, 0);
  });

  it("answers 500 when the CRM write fails, so Roezan can redeliver", async () => {
    fail = true;
    const r = await deliver(JSON.stringify(payload()));
    assert.equal(r.status, 500);
  });

  it("rejects oversized bodies and unreadable JSON", async () => {
    const big = "x".repeat(MAX_BODY_BYTES + 1);
    assert.equal((await deliver(big)).status, 413);
    assert.equal((await deliver("{not json")).status, 400);
  });

  it("never echoes the message or personal details back", async () => {
    const r = await deliver(JSON.stringify(payload()));
    const out = JSON.stringify(r.body);
    for (const s of ["PUPPY", "5125550142", "jane", "Jane"]) assert.ok(!out.includes(s), s);
  });
});

describe("guarantees", () => {
  it("the keyword integration never sends a message or reads SMS consent", () => {
    for (const f of ["webhook.ts", "index.ts"]) {
      const src = readFileSync(join(process.cwd(), "lib", "roezan-keyword", f), "utf8");
      assert.doesNotMatch(src, /message\/send|\/broadcasts|fetch\(|sms_marketing_consent|sms_inquiry_consent|pypl-sms|Resend|transport/i, f);
    }
  });

  it("new keyword contacts never get contact or marketing consent (migration 046)", () => {
    const sql = readFileSync(join(process.cwd(), "supabase", "046_roezan_keyword_leads.sql"), "utf8");
    const insert = sql.slice(sql.indexOf("insert into contacts"), sql.indexOf("returning * into v_contact;"));
    assert.match(insert, /consent_to_contact, source, status/);
    assert.match(insert, /\n\s*false,\n\s*p_source,\n\s*'new',/);
    assert.doesNotMatch(sql, /sms_marketing_consent|insert into inquiries/);
  });
});

describe("admin alert (notify)", () => {
  type Call = { lead: KeywordLead; recorded: { contactId: string; created: boolean } };
  const withNotify = (calls: Call[], impl?: () => Promise<void>) => (body: string) =>
    handleDelivery(body, sign(body), {
      secrets: [SECRET],
      record,
      notify: async (lead, rec) => {
        calls.push({ lead, recorded: rec });
        if (impl) await impl();
      },
    });

  it("alerts once for a newly recorded lead, with the contact it was recorded on", async () => {
    const calls: Call[] = [];
    const r = await withNotify(calls)(JSON.stringify(payload()));
    assert.equal(r.status, 200);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].recorded, { contactId: "c1", created: true });
    assert.equal(calls[0].lead.keyword, "PUPPY");
  });

  it("never alerts for a redelivery of the same text", async () => {
    const calls: Call[] = [];
    const send = withNotify(calls);
    const body = JSON.stringify(payload());
    await send(body);
    const again = await send(body);
    assert.deepEqual(again.body, { ok: true, duplicate: true });
    assert.equal(calls.length, 1);
  });

  it("never alerts for a non-keyword text, a bad signature or a failed record", async () => {
    const calls: Call[] = [];
    await withNotify(calls)(JSON.stringify(payload({ content: "hello" })));
    const body = JSON.stringify(payload());
    await handleDelivery(body, sign(body, "wrong"), { secrets: [SECRET], record, notify: async () => void calls.push({} as Call) });
    fail = true;
    const r = await withNotify(calls)(JSON.stringify(payload({ received: "2026-12-21T15:00:00+0000" })));
    assert.equal(r.status, 500);
    assert.equal(calls.length, 0);
  });

  it("a failing alert never changes the response", async () => {
    const calls: Call[] = [];
    const r = await withNotify(calls, async () => {
      throw new Error("push down");
    })(JSON.stringify(payload()));
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true, created: true });
    assert.equal(recorded.length, 1);
  });
});

describe("text replies (non-keyword texts)", () => {
  const withReply = (calls: unknown[], impl?: () => Promise<void>) => (body: string) =>
    handleDelivery(body, sign(body), {
      secrets: [SECRET],
      record,
      reply: async (r) => {
        calls.push(r);
        if (impl) await impl();
      },
    });

  it("hands every signed non-keyword text to the reply handler; the response is unchanged", async () => {
    const calls: any[] = [];
    const r = await withReply(calls)(JSON.stringify(payload({ content: "Is Biscuit still available?" })));
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true, ignored: "not_keyword" });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].text, "Is Biscuit still available?");
    assert.equal(calls[0].phoneNormalized, "5125550142");
    assert.equal(calls[0].firstName, "Jane");
    assert.equal(calls[0].roezanUrl, "https://app.roezan.com/admin/conversations?contact=28581");
    assert.match(calls[0].fingerprint, /^[0-9a-f]{64}$/);
    assert.equal(recorded.length, 0, "not a keyword lead");
  });

  it("keyword texts, bad signatures, other events and texts with no sender never reach it", async () => {
    const calls: unknown[] = [];
    const send = withReply(calls);
    await send(JSON.stringify(payload()));
    await send(JSON.stringify(payload({ event: "message.sent", content: "hi" })));
    await send(JSON.stringify(payload({ content: "hi", from: null, contact: {} })));
    const body = JSON.stringify(payload({ content: "hi" }));
    await handleDelivery(body, "sha256=" + "0".repeat(64), { secrets: [SECRET], record, reply: async (r) => void calls.push(r) });
    assert.equal(calls.length, 0);
  });

  it("a failure to record it returns 500 so Roezan redelivers", async () => {
    const r = await withReply([], async () => {
      throw new Error("db down");
    })(JSON.stringify(payload({ content: "hi" })));
    assert.equal(r.status, 500);
  });

  it("without a reply handler, behaviour is exactly as before", async () => {
    const r = await deliver(JSON.stringify(payload({ content: "hi" })));
    assert.deepEqual(r.body, { ok: true, ignored: "not_keyword" });
  });

  it("keeps only app.roezan.com conversation links, caps the text, allows an empty text", async () => {
    const calls: any[] = [];
    const send = withReply(calls);
    await send(JSON.stringify(payload({ content: "x".repeat(1500), converseUrl: "https://evil.example/x" })));
    await send(JSON.stringify(payload({ content: "", received: "2026-12-21T15:00:00+0000" })));
    assert.equal(calls[0].roezanUrl, null);
    assert.equal(calls[0].text.length, 1000);
    assert.equal(calls[1].text, "");
  });
});
