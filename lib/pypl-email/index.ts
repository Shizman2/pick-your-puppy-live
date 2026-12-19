import "server-only";
import { randomUUID } from "node:crypto";
import { createAdminClient } from "../supabase/admin";
import { DEFAULT_CONFIG, runCycle, SENDER, type CycleOptions, type CycleSummary, type EngineConfig } from "./engine";
import { logTestSend, SupabaseEmailStore } from "./supabaseStore";
import { renderEmail, validateTemplate, type TemplateContent } from "./templates";
import { DisabledTransport, MockTransport, ResendTransport } from "./transport";
import { registrationLinkFor, unsubscribeLinkFor } from "../pypl-invite/rules";
import { getMailingAddress } from "../pypl-invite/supabaseStore";
import type { EmailTransport, TemplateKind } from "./types";

/**
 * Environment (all optional except RESEND_API_KEY in production):
 *   RESEND_API_KEY            Resend key (secret; never logged)
 *   PYPL_EMAIL_TRANSPORT      "mock" = write to .pypl-email-outbox/ instead of sending (local testing)
 *   PYPL_EMAIL_DAILY_LIMIT    Resend plan's daily cap, default 100
 *   PYPL_EMAIL_ONLY_TO        comma-separated allowlist for controlled live tests
 *   PYPL_EMAIL_REPLY_TO       reply-to address, default the public contact address
 */
const DEFAULT_REPLY_TO = "thepuppyplugsonline@gmail.com"; // public contact address shown on /contact

/** The email transport for this environment (Resend, local mock outbox, or disabled). Shared with Invite to Showcase. */
export function transport(): EmailTransport {
  if (process.env.PYPL_EMAIL_TRANSPORT === "mock") {
    return new MockTransport(`${process.cwd()}/.pypl-email-outbox`);
  }
  const key = process.env.RESEND_API_KEY;
  return key ? new ResendTransport(key) : new DisabledTransport();
}

export function config(): EngineConfig {
  const limit = Number(process.env.PYPL_EMAIL_DAILY_LIMIT);
  const onlyTo = (process.env.PYPL_EMAIL_ONLY_TO || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    ...DEFAULT_CONFIG,
    dailyLimit: Number.isFinite(limit) && limit > 0 ? limit : DEFAULT_CONFIG.dailyLimit,
    replyTo: process.env.PYPL_EMAIL_REPLY_TO || DEFAULT_REPLY_TO,
    onlyTo: onlyTo.length ? onlyTo : undefined,
  };
}

const log = (level: "info" | "warn" | "error", msg: string) => {
  const line = `[pypl-email] ${msg}`;
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
};

/** One scheduler pass: sends every email that is due right now. */
export function runPyplEmailCycle(opts: Partial<CycleOptions> = {}): Promise<CycleSummary> {
  return runCycle(new SupabaseEmailStore(), transport(), { now: new Date(), ...opts }, config(), log);
}

/**
 * Immediate confirmation right after a pypl registration is saved. Bounded
 * so it can never hold up the registration response; anything not sent
 * here is picked up by the next scheduler pass.
 */
export async function sendPyplConfirmation(inquiryId: string, timeoutMs = 5000): Promise<void> {
  const work = runCycle(
    new SupabaseEmailStore(),
    transport(),
    { now: new Date(), inquiryId, kinds: ["confirmation"] },
    { ...config(), timeBudgetMs: timeoutMs, minIntervalMs: 0 },
    log,
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), timeoutMs);
  });
  const result = await Promise.race([work, timeout]);
  if (timer) clearTimeout(timer);
  if (result === "timeout") log("warn", `confirmation for inquiry ${inquiryId} still pending after ${timeoutMs}ms; the scheduler will finish it`);
}

/** Sample name used in admin previews and test emails. */
export const SAMPLE_FIRST_NAME = "Jordan";

/**
 * Admin "Send test email": renders the given (possibly unsaved) template
 * with the current event's date and waiting-room link and sends it to one
 * address, subject prefixed with [TEST]. Logged in pypl_email_sends so it
 * counts toward the daily sending limit; never affects real sends.
 */
export async function sendTemplateTest(kind: TemplateKind, content: TemplateContent, to: string): Promise<{ ok: boolean; message: string }> {
  const errors = validateTemplate(content, kind);
  if (errors.length) return { ok: false, message: errors.join(" ") };

  const { data: event, error } = await createAdminClient().from("events").select("id, slug, show_at, registration_link").limit(1).maybeSingle();
  if (error || !event?.show_at) return { ok: false, message: "No event with a show date to preview." };

  const cfg = config();
  const sentLast24h = await new SupabaseEmailStore().countSentSince(new Date(Date.now() - 24 * 60 * 60 * 1000));
  if (sentLast24h >= cfg.dailyLimit) {
    return { ok: false, message: `Daily sending limit reached (${sentLast24h} of ${cfg.dailyLimit} in the last 24 hours). Try again later.` };
  }

  const r = renderEmail({
    kind,
    content,
    firstName: SAMPLE_FIRST_NAME,
    showAt: event.show_at,
    waitingRoomUrl: `https://thepuppyplugs.com/show/${encodeURIComponent(event.slug)}`,
    ...(kind === "invitation"
      ? {
          registrationUrl: registrationLinkFor(event.registration_link, "test"),
          // Sample links: the unsubscribe page recognizes the "test" token and changes nothing.
          invitation: {
            unsubscribeUrl: unsubscribeLinkFor("test"),
            mailingAddress: (await getMailingAddress().catch(() => null)) || "[Your business mailing address - add it in Invite to Showcase]",
          },
        }
      : {}),
  });
  const result = await transport().send({
    from: SENDER,
    to,
    replyTo: cfg.replyTo,
    subject: `[TEST] ${r.subject}`,
    html: r.html,
    text: r.text,
    idempotencyKey: `pypl-test-${randomUUID()}`,
    tags: [
      { name: "app", value: "pypl" },
      { name: "kind", value: "test" },
    ],
  });
  try {
    await logTestSend({
      eventId: event.id,
      showAt: event.show_at,
      to: to.trim().toLowerCase(),
      testOf: kind,
      ok: result.ok,
      providerMessageId: result.ok ? result.messageId : null,
      error: result.ok ? null : result.error,
    });
  } catch (err) {
    log("error", `test email log failed: ${err instanceof Error ? err.message : "unknown"}`);
  }
  if (!result.ok) {
    log("error", `test email (${kind}) failed: ${result.error}`);
    return { ok: false, message: "The test email could not be sent. Please try again in a minute." };
  }
  log("info", `test email (${kind}) sent`);
  return { ok: true, message: `Test email sent to ${to}.` };
}
