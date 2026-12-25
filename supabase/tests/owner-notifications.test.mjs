/**
 * Owner notifications (migration 049) as real SQL in an in-memory Postgres,
 * on top of the existing push tables (005, the 008 column, 034).
 * Run: npm run test:db
 */
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { freshDb, asRole } from "./harness.mjs";

const sql = (f) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", f), "utf8");
const ADMIN = "11111111-1111-4111-8111-111111111111";
let db;

async function withPushTables() {
  const d = await freshDb();
  await d.exec(sql("005_push_notifications.sql"));
  await d.exec("alter table admin_notification_preferences add column if not exists notify_puppy_finder_selections boolean not null default true;"); // from 008
  await d.exec(sql("034_funnel_visitor_push_notifications.sql"));
  await d.exec(`insert into auth.users (id) values ('${ADMIN}')`);
  // An admin who already has a preferences row with some choices made.
  await d.exec(`insert into admin_notification_preferences (admin_user_id, notify_puppy_inquiries) values ('${ADMIN}', false)`);
  return d;
}

beforeEach(async () => {
  db = await withPushTables();
  await db.exec(sql("049_owner_notifications.sql"));
});

const insertNote = (over = {}) => {
  const n = { event_type: "puppy_finder_request", event_key: "inquiry:1", title: "t", body: "b", url: "/admin/contacts/x", ...over };
  return db.query("insert into owner_notifications (event_type, event_key, title, body, url, push_status) values ($1,$2,$3,$4,$5,coalesce($6,'pending')) returning *", [
    n.event_type, n.event_key, n.title, n.body, n.url, n.push_status ?? null,
  ]);
};

describe("migration 049", () => {
  it("is additive and safe to run again", async () => {
    await db.exec(sql("049_owner_notifications.sql"));
    const r = await db.query("select count(*)::int as n from owner_notification_state");
    assert.equal(r.rows[0].n, 1);
  });

  it("keeps existing preferences and adds the new switches: three on, backup email off", async () => {
    const r = await db.query(`select * from admin_notification_preferences where admin_user_id = '${ADMIN}'`);
    const p = r.rows[0];
    assert.equal(p.notify_puppy_inquiries, false, "existing choice preserved");
    assert.equal(p.notify_funnel_visitors, true);
    assert.equal(p.notify_webinar_registrations, true);
    assert.equal(p.notify_keyword_leads, true);
    assert.equal(p.notify_sms_replies, true);
    assert.equal(p.email_backup_enabled, false);
  });

  it("one history row per event key", async () => {
    await insertNote();
    await assert.rejects(insertNote(), (e) => e.code === "23505");
    await insertNote({ event_key: "inquiry:2" });
    const r = await db.query("select count(*)::int as n from owner_notifications");
    assert.equal(r.rows[0].n, 2);
  });

  it("defaults: pending, unread, nothing sent; rejects unknown statuses", async () => {
    const r = await insertNote();
    const row = r.rows[0];
    assert.equal(row.push_status, "pending");
    assert.equal(row.read_at, null);
    assert.equal(row.push_sent, 0);
    assert.equal(row.email_status, null);
    await assert.rejects(insertNote({ event_key: "k2", push_status: "bogus" }));
    await assert.rejects(db.query("update owner_notifications set email_status = 'maybe'"));
    for (const s of ["sent", "failed", "no_devices", "not_configured", "disabled", "cooldown", "skipped"]) {
      await db.query("update owner_notifications set push_status = $1", [s]);
    }
  });

  it("deleting a contact keeps the history row (contact_id cleared)", async () => {
    const c = await db.query("insert into contacts (first_name, phone, phone_normalized) values ('Jane','+15125550142','5125550142') returning id");
    await db.query("insert into owner_notifications (event_type, event_key, title, body, url, contact_id) values ('sms_reply','sms:1','t','b','/u',$1)", [c.rows[0].id]);
    await db.query("delete from contacts where id = $1", [c.rows[0].id]);
    const r = await db.query("select contact_id from owner_notifications");
    assert.equal(r.rows[0].contact_id, null);
  });

  it("visitors' browsers can't read or write either table", async () => {
    await insertNote();
    for (const role of ["anon", "authenticated"]) {
      await asRole(db, role, async () => {
        await assert.rejects(db.query("select * from owner_notifications"), /permission denied/);
        await assert.rejects(db.query("insert into owner_notifications (event_type, event_key, title, body, url) values ('x','y','t','b','/')"), /permission denied/);
        await assert.rejects(db.query("select * from owner_notification_state"), /permission denied/);
        await assert.rejects(db.query("update owner_notification_state set last_sent_at = now()"), /permission denied/);
      });
    }
    await asRole(db, "service_role", async () => {
      const r = await db.query("select count(*)::int as n from owner_notifications");
      assert.equal(r.rows[0].n, 1);
    });
  });

  it("visitor cooldown claim is compare-and-set: of two claims on the same slot, only one wins", async () => {
    const before = (await db.query("select last_sent_at from owner_notification_state where key = 'funnel_visitor'")).rows[0].last_sent_at;
    assert.equal(new Date(before).getTime(), 0, "starts at epoch, so the first visitor alerts");
    const claim = (at) =>
      db.query("update owner_notification_state set last_sent_at = $1 where key = 'funnel_visitor' and last_sent_at = $2 returning key", [at, before]);
    const first = await claim("2026-12-26T15:00:00Z");
    const second = await claim("2026-12-26T15:00:00.5Z");
    assert.equal(first.rows.length, 1);
    assert.equal(second.rows.length, 0);
  });
});
