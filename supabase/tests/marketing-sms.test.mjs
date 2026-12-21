/**
 * Migration 048 (marketing state on puppy_finder_sms) on a real Postgres
 * (PGlite): no backfill, the marketing consent rule, and that it can be re-run.
 * Run: npm run test:db
 */
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { freshDb, asRole } from "./harness.mjs";

let db;
before(async () => {
  db = await freshDb();
});

const T = "2026-12-20T15:00:00Z";
const OFFERS = {
  offers_consent: true,
  offers_consent_text: "Please send me Offers & Puppy Updates marketing text messages. ...",
  offers_consent_version: "pypl_marketing_sms_v1",
  offers_consented_at: T,
};
const insert = (cols) => {
  const row = {
    updates_consent: false,
    offers_consent: false,
    consent_source: "pypl_registration_form",
    phone_e164: "+16094406809",
    status: "skipped",
    skip_reason: "marketing_only_form",
    ...cols,
  };
  const keys = Object.keys(row);
  return db.query(
    `insert into puppy_finder_sms (${keys.join(", ")}) values (${keys.map((_, i) => `$${i + 1}`).join(", ")}) returning id, marketing_status, marketing_attempts`,
    Object.values(row),
  );
};

describe("048 marketing state", () => {
  it("a row recorded without marketing state has none (nothing is backfilled)", async () => {
    const r = await insert({ ...OFFERS });
    assert.equal(r.rows[0].marketing_status, null);
    assert.equal(r.rows[0].marketing_attempts, 0);
  });

  it("existing rows keep no marketing state when 048 is applied", async () => {
    const pg = new PGlite();
    await pg.exec(`create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
      create table inquiries (id uuid primary key default gen_random_uuid()); create table contacts (id uuid primary key default gen_random_uuid());`);
    const dir = new URL("../", import.meta.url);
    await pg.exec(readFileSync(new URL("047_puppy_finder_sms.sql", dir), "utf8"));
    await pg.query(
      `insert into puppy_finder_sms (updates_consent, offers_consent, offers_consent_text, offers_consent_version, offers_consented_at, consent_source, phone_e164, status, skip_reason)
       values (false, true, 'x', 'puppy_finder_sms_v1', now(), 'puppy_finder_form', '+16094406809', 'skipped', 'not_consented')`,
    );
    await pg.exec(readFileSync(new URL("048_marketing_sms.sql", dir), "utf8"));
    const r = await pg.query(`select marketing_status, marketing_next_attempt_at from puppy_finder_sms`);
    assert.deepEqual(r.rows, [{ marketing_status: null, marketing_next_attempt_at: null }]);
  });

  it("a marketing-only PYPL row can be queued for marketing while its transactional status stays skipped", async () => {
    const r = await insert({ ...OFFERS, marketing_status: "pending", marketing_next_attempt_at: T, marketing_confirmation_text: "The Puppy Plugs: ..." });
    assert.equal(r.rows[0].marketing_status, "pending");
  });

  it("nothing is queued for the marketing list without Offers & Puppy Updates consent and a number", async () => {
    await assert.rejects(insert({ marketing_status: "pending" }), /puppy_finder_sms_marketing_requires_consent/);
    await assert.rejects(insert({ ...OFFERS, phone_e164: null, marketing_status: "in_progress" }), /puppy_finder_sms_marketing_requires_consent/);
    await assert.rejects(insert({ ...OFFERS, marketing_status: "sent", phone_e164: null }), /puppy_finder_sms_marketing_requires_consent/);
    assert.equal((await insert({ marketing_status: "skipped", marketing_skip_reason: "no_phone", phone_e164: null })).rows.length, 1);
  });

  it("rejects unknown marketing states and negative attempts", async () => {
    await assert.rejects(insert({ ...OFFERS, marketing_status: "queued" }), /puppy_finder_sms_marketing_status_check/);
    await assert.rejects(insert({ ...OFFERS, marketing_list_status: "maybe" }), /puppy_finder_sms_marketing_list_status_check/);
    await assert.rejects(insert({ ...OFFERS, marketing_attempts: -1 }), /puppy_finder_sms_marketing_attempts_check/);
  });

  it("the transactional rule is unchanged: a marketing-only row can't be queued for a transactional list", async () => {
    await assert.rejects(insert({ ...OFFERS, status: "pending" }), /puppy_finder_sms_send_requires_consent/);
  });

  it("can be re-run safely", async () => {
    await db.exec(readFileSync(new URL("../048_marketing_sms.sql", import.meta.url), "utf8"));
    assert.equal((await insert({ ...OFFERS, marketing_status: "pending", marketing_next_attempt_at: T })).rows.length, 1);
  });

  it("still server-only: visitors can't read the marketing state", async () => {
    for (const role of ["anon", "authenticated"]) {
      await asRole(db, role, async () => {
        await assert.rejects(db.query(`select marketing_status from puppy_finder_sms`), /permission denied/);
      });
    }
  });
});
