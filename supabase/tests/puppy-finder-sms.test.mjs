/**
 * Migration 047 (puppy_finder_sms) on a real Postgres (PGlite): the consent
 * record rules and server-only access. Run: npm run test:db
 */
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { freshDb, asRole } from "./harness.mjs";

let db;
before(async () => {
  db = await freshDb();
});

const T = "2026-12-20T15:00:00Z";
const insert = (cols) => {
  const row = {
    updates_consent: true,
    updates_consent_text: "Please send me Puppy Finder request update text messages. ...",
    updates_consent_version: "puppy_finder_sms_v1",
    updates_consented_at: T,
    offers_consent: false,
    consent_source: "puppy_finder_form",
    phone_e164: "+16094406809",
    status: "pending",
    ...cols,
  };
  const keys = Object.keys(row);
  return db.query(`insert into puppy_finder_sms (${keys.join(", ")}) values (${keys.map((_, i) => `$${i + 1}`).join(", ")}) returning id`, Object.values(row));
};

describe("puppy_finder_sms consent records", () => {
  it("stores both consents independently, each with wording, version and time", async () => {
    const r = await insert({
      offers_consent: true,
      offers_consent_text: "Please send me Offers & Puppy Updates marketing text messages. ...",
      offers_consent_version: "puppy_finder_sms_v1",
      offers_consented_at: T,
    });
    assert.equal(r.rows.length, 1);
  });

  it("rejects a consent marked given without its wording or time", async () => {
    await assert.rejects(insert({ updates_consent_text: null }), /puppy_finder_sms_updates_record/);
    await assert.rejects(insert({ offers_consent: true }), /puppy_finder_sms_offers_record/);
  });

  it("rejects wording stored for a consent that wasn't given", async () => {
    await assert.rejects(insert({ offers_consent_text: "x" }), /puppy_finder_sms_offers_record/);
  });

  it("nothing can be queued for Roezan without Puppy Finder Updates consent and a number", async () => {
    const none = { updates_consent: false, updates_consent_text: null, updates_consent_version: null, updates_consented_at: null };
    await assert.rejects(insert({ ...none, status: "pending" }), /puppy_finder_sms_send_requires_consent/);
    await assert.rejects(insert({ phone_e164: null, status: "pending" }), /puppy_finder_sms_send_requires_consent/);
    assert.equal((await insert({ ...none, status: "skipped", skip_reason: "not_consented" })).rows.length, 1);
  });

  it("removing the inquiry keeps the consent record", async () => {
    const c = await db.query(`insert into contacts (first_name, phone) values ('Jo', '6094406809') returning id`);
    const i = await db.query(`insert into inquiries (contact_id, inquiry_type) values ($1, 'puppy_finder') returning id`, [c.rows[0].id]);
    const r = await insert({ inquiry_id: i.rows[0].id, contact_id: c.rows[0].id, phone_e164: "+16095550111" });
    // In-memory test database only.
    await db.query(`delete from inquiries where id = $1`, [i.rows[0].id]);
    const kept = await db.query(`select inquiry_id, updates_consent_text from puppy_finder_sms where id = $1`, [r.rows[0].id]);
    assert.equal(kept.rows[0].inquiry_id, null);
    assert.ok(kept.rows[0].updates_consent_text);
  });
});

describe("access: server only", () => {
  for (const role of ["anon", "authenticated"]) {
    it(`${role} can't read or write puppy_finder_sms`, async () => {
      await asRole(db, role, async () => {
        await assert.rejects(db.query("select * from puppy_finder_sms"), /permission denied/);
        await assert.rejects(
          db.query(`insert into puppy_finder_sms (updates_consent, offers_consent, consent_source, status) values (false, false, 'x', 'skipped')`),
          /permission denied/,
        );
      });
    });
  }

  it("RLS is on", async () => {
    const r = await db.query(`select relrowsecurity from pg_class where relname = 'puppy_finder_sms'`);
    assert.equal(r.rows[0].relrowsecurity, true);
  });

  it("the server's service role can read and write", async () => {
    await asRole(db, "service_role", async () => {
      const r = await db.query(
        `insert into puppy_finder_sms (updates_consent, offers_consent, consent_source, status, skip_reason) values (false, false, 'puppy_finder_form', 'skipped', 'not_consented') returning id`,
      );
      assert.equal(r.rows.length, 1);
      assert.ok((await db.query("select count(*)::int as n from puppy_finder_sms")).rows[0].n >= 1);
    });
  });
});
