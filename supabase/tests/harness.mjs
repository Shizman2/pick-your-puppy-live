/**
 * In-memory Postgres (PGlite) for database tests: runs the repo's real
 * migration SQL, no network, no Supabase project. Used by *.test.mjs here.
 * Run: npm run test:db
 *
 * Mimics the parts of Supabase these migrations rely on:
 *  - the anon, authenticated and service_role roles (service_role bypasses
 *    RLS), with Supabase's default privileges: every new table and function
 *    in public is granted to all three. Migrations must revoke what visitors
 *    may not use; the access tests check that they do.
 *  - auth.users.
 * Many CRM tables/columns were created before the repo kept migrations, so
 * only the ones these tests need are built here: 001 and 003, plus the
 * live columns 035 expects, then 026, 035, 046, 047 and 048 exactly as in the repo.
 */
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), "..");
const migration = (file) => readFileSync(join(MIGRATIONS, file), "utf8");

export async function freshDb() {
  const db = new PGlite();
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    create schema auth;
    create table auth.users (id uuid primary key);
  `);
  await db.exec(migration("001_create_events_table.sql"));
  await db.exec(migration("003_puppy_os_core_schema.sql"));
  // Live CRM columns added before the repo kept migrations (used by 035).
  await db.exec(`
    alter table contacts add column if not exists is_archived boolean not null default false;
    alter table contacts add column if not exists messages_cleared_at timestamptz;
    alter table inquiries add column if not exists analytics_visitor_id text;
    alter table inquiries add column if not exists analytics_session_id text;
    alter table inquiries add column if not exists source_url text;
    alter table inquiries add column if not exists puppy_slug text;
    alter table inquiries add column if not exists ready_for_deposit boolean;
    alter table inquiries add column if not exists event_id uuid;
    alter table inquiries add column if not exists event_title_snapshot text;
    alter table inquiries add column if not exists event_show_at_snapshot timestamptz;
    alter table inquiries add column if not exists subject text;
    alter table inquiries add column if not exists puppy_id uuid;
    alter table inquiries add column if not exists pickup_or_delivery text;
    alter table conversations add column if not exists needs_reply boolean not null default false;
  `);
  for (const f of ["026_sms_consent.sql", "035_submit_website_inquiry_rpc.sql", "046_roezan_keyword_leads.sql", "047_puppy_finder_sms.sql", "048_marketing_sms.sql"]) await db.exec(migration(f));
  return db;
}

/** Runs fn as a database role (anon, authenticated, service_role), then switches back. */
export async function asRole(db, role, fn) {
  await db.exec(`set role ${role}`);
  try {
    return await fn();
  } finally {
    await db.exec("reset role");
  }
}
