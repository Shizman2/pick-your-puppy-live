/**
 * Roezan PUPPY keyword leads (migration 046), run as real SQL in an in-memory
 * Postgres together with the existing website-inquiry function (035).
 * Run: npm run test:db
 */
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { freshDb, asRole } from "./harness.mjs";

const SOURCE = "Roezan – PUPPY Keyword";
const PLACEHOLDER = "PUPPY Text Lead";
let db;
beforeEach(async () => { db = await freshDb(); });

const lead = (o = {}) => ({ fp: "fp1", phone: "+16094406809", norm: "6094406809", first: null, last: null, email: null, emailNorm: null, rid: 28581, at: "2026-12-20T15:00:00Z", ...o });
async function record(l = lead()) {
  const r = await db.query(
    "select record_roezan_keyword_lead($1,'PUPPY',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) as r",
    [l.fp, l.phone, l.norm, l.first, l.last, l.email, l.emailNorm, l.rid, l.at, SOURCE, PLACEHOLDER],
  );
  return r.rows[0].r;
}
const contacts = async () => (await db.query("select * from contacts order by created_at")).rows;
const timeline = async () => (await db.query("select * from timeline_events order by created_at")).rows;
async function websiteInquiry({ first = "Jordan", last = "Lee", phone = "609-440-6809", norm = "6094406809", email = "jordan@gmail.com", consent = true } = {}) {
  const r = await db.query(
    `select submit_website_inquiry($1,$2,$3,$4,$5,$6,null,null,null,$7,'website_inquire_form',$8::jsonb,'general','General','hi') as r`,
    [first, last, phone, norm, email, email.toLowerCase(), consent, JSON.stringify({ inquiry_type: "general", form_data: {} })],
  );
  return r.rows[0].r;
}
async function complete(contactId, { first = "Jordan", last = "Lee", email = "jordan@gmail.com", consent = true } = {}) {
  const r = await db.query("select complete_keyword_lead($1,$2,$3,$4,$5,$6,$7,$8) as r", [contactId, SOURCE, PLACEHOLDER, first, last, email, email?.toLowerCase() ?? null, consent]);
  return r.rows[0].r;
}

describe("record_roezan_keyword_lead", () => {
  it("creates a phone-only contact: placeholder name, keyword source, status new, NO contact/marketing consent", async () => {
    const r = await record();
    assert.equal(r.duplicate, false);
    assert.equal(r.created, true);
    const [c] = await contacts();
    assert.equal(c.first_name, PLACEHOLDER);
    assert.equal(c.phone, "+16094406809");
    assert.equal(c.phone_normalized, "6094406809");
    assert.equal(c.email, null);
    assert.equal(c.source, SOURCE);
    assert.equal(c.status, "new");
    assert.equal(c.consent_to_contact, false);
    const [t] = await timeline();
    assert.equal(t.event_type, "sms_keyword");
    assert.equal(t.metadata.marketing_consent, false);
    assert.equal((await db.query("select count(*)::int n from inquiries")).rows[0].n, 0, "no inquiry -> no SMS consent record");
  });

  it("uses the name and email Roezan has, when it has them", async () => {
    await record(lead({ first: "Jane", last: "Doe", email: "Jane@Example.org", emailNorm: "jane@example.org" }));
    const [c] = await contacts();
    assert.equal(c.first_name, "Jane");
    assert.equal(c.display_name, "Jane Doe");
    assert.equal(c.email_normalized, "jane@example.org");
  });

  it("a redelivered webhook changes nothing", async () => {
    await record();
    const again = await record();
    assert.deepEqual(again, { duplicate: true });
    assert.equal((await contacts()).length, 1);
    assert.equal((await timeline()).length, 1);
  });

  it("a second PUPPY text later adds activity to the same contact", async () => {
    await record();
    const r = await record(lead({ fp: "fp2", at: "2026-12-21T15:00:00Z" }));
    assert.equal(r.created, false);
    assert.equal((await contacts()).length, 1);
    assert.equal((await timeline()).length, 2);
  });

  it("matches an existing customer by phone and never overwrites their details", async () => {
    await db.query(`insert into contacts (first_name,last_name,display_name,phone,phone_normalized,email,email_normalized,status,source,consent_to_contact,lead_score)
      values ('Maria','Lopez','Maria Lopez','(609) 440-6809','6094406809','maria@gmail.com','maria@gmail.com','customer','website_inquire_form',true,40)`);
    const r = await record(lead({ first: "Someone", last: "Else", email: "other@x.org", emailNorm: "other@x.org" }));
    assert.equal(r.created, false);
    const all = await contacts();
    assert.equal(all.length, 1);
    const c = all[0];
    assert.deepEqual([c.first_name, c.last_name, c.email, c.status, c.source, c.consent_to_contact, c.lead_score, c.phone], ["Maria", "Lopez", "maria@gmail.com", "customer", "website_inquire_form", true, 40, "(609) 440-6809"]);
    assert.ok(c.last_activity_at);
  });

  it("brings an archived contact back, as a website inquiry would", async () => {
    await db.query(`insert into contacts (first_name,phone_normalized,is_archived) values ('Old','6094406809',true)`);
    const r = await record();
    assert.equal(r.unarchived, true);
    assert.equal((await contacts())[0].is_archived, false);
  });

  it("doesn't copy an email another contact already has; flags for duplicate review instead", async () => {
    await db.query(`insert into contacts (first_name,phone_normalized,email,email_normalized) values ('Jane','2125550000','jane@example.org','jane@example.org')`);
    const r = await record(lead({ first: "Jane", email: "jane@example.org", emailNorm: "jane@example.org" }));
    assert.equal(r.flagged_duplicate, true);
    const c = (await contacts()).find((x) => x.phone_normalized === "6094406809");
    assert.equal(c.email, null);
    assert.equal(c.needs_duplicate_review, true);
  });

  it("refuses an invalid phone and leaves nothing behind (the whole transaction rolls back)", async () => {
    await assert.rejects(record(lead({ norm: "123" })));
    assert.equal((await db.query("select count(*)::int n from roezan_keyword_events")).rows[0].n, 0);
  });
});

describe("later website inquiries", () => {
  it("attach to the same contact (website matching is by phone first)", async () => {
    const k = await record();
    const w = await websiteInquiry();
    assert.equal(w.contact_id ?? w.contact?.id, k.contact_id);
    assert.equal((await contacts()).length, 1);
  });

  it("complete the keyword lead: real name, email and contact consent from the form", async () => {
    const k = await record();
    await websiteInquiry();
    const r = await complete(k.contact_id);
    assert.deepEqual([r.name, r.email, r.consent], [true, true, true]);
    const [c] = await contacts();
    assert.deepEqual([c.first_name, c.last_name, c.display_name, c.email_normalized, c.consent_to_contact], ["Jordan", "Lee", "Jordan Lee", "jordan@gmail.com", true]);
    assert.equal(c.source, SOURCE, "lead source is kept");
  });

  it("never touch a name already edited or supplied, or a contact not created by the keyword", async () => {
    const k = await record();
    await db.query("update contacts set first_name = 'Jo', display_name = 'Jo' where id = $1", [k.contact_id]);
    await complete(k.contact_id);
    assert.equal((await contacts())[0].first_name, "Jo");

    await db.query(`insert into contacts (first_name,phone_normalized,source,consent_to_contact) values ('${PLACEHOLDER}','2125550001','website_inquire_form',false)`);
    const other = (await contacts()).find((c) => c.phone_normalized === "2125550001");
    const r = await complete(other.id);
    assert.equal(r.updated, false);
  });

  it("don't give a keyword lead an email that belongs to another contact", async () => {
    await db.query(`insert into contacts (first_name,phone_normalized,email,email_normalized) values ('Jordan','2125550002','jordan@gmail.com','jordan@gmail.com')`);
    const k = await record();
    const r = await complete(k.contact_id);
    assert.equal(r.email, false);
  });

  it("without the consent box ticked, consent stays false", async () => {
    const k = await record();
    const r = await complete(k.contact_id, { consent: false });
    assert.equal(r.consent, false);
    assert.equal((await contacts())[0].consent_to_contact, false);
  });
});

describe("access: server only (anon / authenticated can't reach any of it)", () => {
  const VISITORS = ["anon", "authenticated"];
  const callRecord = () => db.query("select record_roezan_keyword_lead('fpx','PUPPY','+16094406809','6094406809',null,null,null,null,1,now(),$1,$2)", [SOURCE, PLACEHOLDER]);

  it("control: like Supabase, the test database grants new functions to visitors unless a migration revokes them", async () => {
    await db.exec("create function public.unprotected_probe() returns int language sql as 'select 1'");
    for (const role of VISITORS) {
      const r = await asRole(db, role, () => db.query("select public.unprotected_probe() as v"));
      assert.equal(r.rows[0].v, 1, role);
    }
  });

  for (const role of ["anon", "authenticated"]) {
    it(`${role} cannot call record_roezan_keyword_lead`, async () => {
      await assert.rejects(asRole(db, role, callRecord), /permission denied for function record_roezan_keyword_lead/);
      assert.equal((await contacts()).length, 0);
    });

    it(`${role} cannot call complete_keyword_lead`, async () => {
      const k = await record();
      await assert.rejects(
        asRole(db, role, () => db.query("select complete_keyword_lead($1,$2,$3,'X','Y','x@y.com','x@y.com',true)", [k.contact_id, SOURCE, PLACEHOLDER])),
        /permission denied for function complete_keyword_lead/,
      );
      assert.equal((await contacts())[0].first_name, PLACEHOLDER, "nothing changed");
    });

    it(`${role} cannot read or write roezan_keyword_events`, async () => {
      await record();
      for (const q of [
        "select * from roezan_keyword_events",
        "insert into roezan_keyword_events (fingerprint, keyword, phone_normalized) values ('x','PUPPY','1234567890')",
        "update roezan_keyword_events set keyword = 'X'",
        "delete from roezan_keyword_events",
      ]) {
        await assert.rejects(asRole(db, role, () => db.query(q)), /permission denied for table roezan_keyword_events/, `${role}: ${q}`);
      }
      assert.equal((await db.query("select count(*)::int n from roezan_keyword_events")).rows[0].n, 1);
    });

    it(`${role} sees no keyword-lead contacts or timeline entries (RLS on the existing tables)`, async () => {
      await record();
      const c = await asRole(db, role, () => db.query("select * from contacts"));
      const t = await asRole(db, role, () => db.query("select * from timeline_events"));
      assert.equal(c.rows.length, 0);
      assert.equal(t.rows.length, 0);
    });
  }

  it("the server's service role can use both functions end to end", async () => {
    const r = await asRole(db, "service_role", callRecord);
    const out = r.rows[0].record_roezan_keyword_lead;
    assert.equal(out.created, true);
    const c = await asRole(db, "service_role", () =>
      db.query("select complete_keyword_lead($1,$2,$3,'Jordan','Lee','jordan@gmail.com','jordan@gmail.com',true) as r", [out.contact_id, SOURCE, PLACEHOLDER]),
    );
    assert.equal(c.rows[0].r.updated, true);
    const dup = await asRole(db, "service_role", callRecord);
    assert.deepEqual(dup.rows[0].record_roezan_keyword_lead, { duplicate: true });
  });
});
