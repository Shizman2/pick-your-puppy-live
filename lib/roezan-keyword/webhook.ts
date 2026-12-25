/**
 * Roezan inbound keyword leads: someone texts PUPPY to our Roezan number.
 * Roezan itself replies (the keyword's actions send the puppy links and
 * tag the contact); this side only records the lead in the CRM. Nothing
 * here sends a message.
 *
 * Roezan POSTs a message.receive webhook for every inbound text
 * (https://developer.roezan.com/llms-full.txt, MessageReceiveWebhook):
 * {event, contactId, contact{first_name,last_name,email,phone_number,...},
 *  content, received, type, from, to, recipient}. With a signing secret set
 * on the subscription, each delivery carries
 *   X-Roezan-Signature: sha256=<hex HMAC-SHA256 of the exact raw body>.
 * Deliveries carry no delivery id, so a redelivery is recognised by a
 * fingerprint of the message itself (who, when, what).
 *
 * Pure apart from node:crypto, so it can be tested without a server.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { normalizeEmail, normalizePhone } from "../normalize";

export const KEYWORDS = ["PUPPY"] as const;
export const KEYWORD_SOURCE = "Roezan – PUPPY Keyword";
/** Name given to a keyword lead Roezan has no name for; replaced by the name from their first website form. */
export const PLACEHOLDER_NAME = "PUPPY Text Lead";
export const MAX_BODY_BYTES = 64 * 1024;

/** True when the header is a valid signature of the raw body under any of the secrets (current, or previous during rotation). */
export function verifySignature(rawBody: string, header: string | null, secrets: string[]): boolean {
  const m = /^sha256=([0-9a-f]{64})$/i.exec((header || "").trim());
  if (!m) return false;
  const given = Buffer.from(m[1].toLowerCase(), "hex");
  return secrets
    .filter(Boolean)
    .some((secret) => {
      const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest();
      return expected.length === given.length && timingSafeEqual(expected, given);
    });
}

/** The keyword this text is, ignoring capitalization, spaces and surrounding punctuation ("puppy", " Puppy! "), or null. */
export function matchKeyword(content: unknown): (typeof KEYWORDS)[number] | null {
  if (typeof content !== "string" || content.length > 200) return null;
  const word = content
    .normalize("NFKC")
    .trim()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")
    .toUpperCase();
  return (KEYWORDS as readonly string[]).includes(word) ? (word as (typeof KEYWORDS)[number]) : null;
}

type Payload = {
  event?: unknown;
  contactId?: unknown;
  contact?: { first_name?: unknown; last_name?: unknown; email?: unknown; phone_number?: unknown } | null;
  content?: unknown;
  received?: unknown;
  from?: unknown;
  converseUrl?: unknown;
};

export type KeywordLead = {
  fingerprint: string;
  keyword: string;
  phone: string;
  phoneNormalized: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  emailNormalized: string | null;
  roezanContactId: number | null;
  receivedAt: string | null;
};

const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type Parsed =
  | { kind: "lead"; lead: KeywordLead }
  | { kind: "ignore"; reason: "not_message_receive" | "not_keyword" | "no_phone" };

/** A signed payload -> the lead to record, or why it is ignored. */
export function parseDelivery(payload: Payload): Parsed {
  if (payload?.event !== "message.receive") return { kind: "ignore", reason: "not_message_receive" };
  const keyword = matchKeyword(payload.content);
  if (!keyword) return { kind: "ignore", reason: "not_keyword" };

  const rawPhone = str(payload.from, 30) || str(payload.contact?.phone_number, 30);
  const phoneNormalized = normalizePhone(rawPhone);
  if (!rawPhone || !phoneNormalized) return { kind: "ignore", reason: "no_phone" };
  const phone = rawPhone.startsWith("+") ? rawPhone : `+${rawPhone.replace(/\D/g, "")}`;

  const email = str(payload.contact?.email, 254);
  const validEmail = email && EMAIL_SHAPE.test(email) ? email : null;
  const roezanContactId = typeof payload.contactId === "number" && Number.isSafeInteger(payload.contactId) ? payload.contactId : null;
  const receivedMs = typeof payload.received === "string" ? Date.parse(payload.received) : NaN;

  return {
    kind: "lead",
    lead: {
      fingerprint: fingerprintOf(payload),
      keyword,
      phone,
      phoneNormalized,
      firstName: str(payload.contact?.first_name, 100),
      lastName: str(payload.contact?.last_name, 100),
      email: validEmail,
      emailNormalized: normalizeEmail(validEmail),
      roezanContactId,
      receivedAt: Number.isFinite(receivedMs) ? new Date(receivedMs).toISOString() : null,
    },
  };
}

/** Any other inbound text (not a keyword): recorded and, if wanted, pushed to the owner. */
export type TextReply = {
  fingerprint: string;
  phoneNormalized: string;
  /** Up to 1,000 characters; may be empty (e.g. a picture with no text). */
  text: string;
  firstName: string | null;
  /** Link to the conversation in Roezan, only when it really points at app.roezan.com. */
  roezanUrl: string | null;
};

const ROEZAN_APP = "https://app.roezan.com/";

/** A signed message.receive payload that isn't a keyword -> the reply to record, or null (no usable sender). */
export function parseReply(payload: Payload): TextReply | null {
  if (payload?.event !== "message.receive") return null;
  const rawPhone = str(payload.from, 30) || str(payload.contact?.phone_number, 30);
  const phoneNormalized = normalizePhone(rawPhone);
  if (!rawPhone || !phoneNormalized) return null;
  const url = typeof payload.converseUrl === "string" ? payload.converseUrl.trim() : "";
  return {
    fingerprint: fingerprintOf(payload),
    phoneNormalized,
    text: typeof payload.content === "string" ? payload.content.trim().slice(0, 1000) : "",
    firstName: str(payload.contact?.first_name, 100),
    roezanUrl: url.startsWith(ROEZAN_APP) && url.length <= 500 ? url : null,
  };
}

/** Same message -> same fingerprint (sender, Roezan contact, receive time, exact text). */
export function fingerprintOf(payload: Payload): string {
  const parts = [payload.event, payload.contactId ?? null, payload.from ?? null, payload.received ?? null, payload.content ?? null];
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export type RecordResult = { duplicate: true } | { duplicate: false; contactId: string; created: boolean };

export type WebhookDeps = {
  /** Signing secrets accepted (current first). Empty = not configured: every request is refused. */
  secrets: string[];
  record: (lead: KeywordLead) => Promise<RecordResult>;
  /**
   * Admin alert for a newly recorded lead (never for a duplicate delivery).
   * Best-effort: a failure is logged and never changes the response.
   */
  notify?: (lead: KeywordLead, recorded: { contactId: string; created: boolean }) => Promise<void>;
  /**
   * Any other inbound text: record it (history + contact timeline) and alert
   * the owner. Throws only when the text couldn't be recorded, so Roezan
   * redelivers it (a redelivery is recognised and never recorded twice).
   */
  reply?: (reply: TextReply) => Promise<void>;
  log?: (level: "info" | "warn" | "error", msg: string) => void;
};

export type WebhookResponse = { status: number; body: Record<string, unknown> };

/**
 * One webhook delivery. Status codes: 401 bad/missing signature, 413 too
 * large, 400 unreadable JSON, 503 not configured, 500 couldn't record (so
 * Roezan can redeliver), 200 otherwise (recorded, duplicate, or not a
 * keyword text). Never echoes the message or any personal data.
 */
export async function handleDelivery(rawBody: string, signature: string | null, deps: WebhookDeps): Promise<WebhookResponse> {
  const log = deps.log ?? (() => {});
  if (!deps.secrets.filter(Boolean).length) {
    log("error", "ROEZAN_WEBHOOK_SECRET is not set; refusing webhook deliveries");
    return { status: 503, body: { error: "not configured" } };
  }
  if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) return { status: 413, body: { error: "too large" } };
  if (!verifySignature(rawBody, signature, deps.secrets)) {
    log("warn", "rejected a webhook request with a missing or invalid signature");
    return { status: 401, body: { error: "invalid signature" } };
  }

  let payload: Payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return { status: 400, body: { error: "invalid JSON" } };
  }
  const parsed = parseDelivery(payload);
  if (parsed.kind === "ignore") {
    if (parsed.reason === "not_keyword" && deps.reply) {
      const reply = parseReply(payload);
      if (reply) {
        try {
          await deps.reply(reply);
        } catch (err) {
          log("error", `recording text reply failed: ${err instanceof Error ? err.message : "unknown"}`);
          return { status: 500, body: { error: "not recorded" } };
        }
      }
    }
    return { status: 200, body: { ok: true, ignored: parsed.reason } };
  }

  try {
    const r = await deps.record(parsed.lead);
    if (r.duplicate) {
      log("info", "duplicate keyword delivery ignored");
      return { status: 200, body: { ok: true, duplicate: true } };
    }
    log("info", `${parsed.lead.keyword} keyword lead recorded on contact ${r.contactId}${r.created ? " (new)" : ""}`);
    if (deps.notify) {
      try {
        await deps.notify(parsed.lead, { contactId: r.contactId, created: r.created });
      } catch (err) {
        log("error", `keyword lead admin alert failed: ${err instanceof Error ? err.message : "unknown"}`);
      }
    }
    return { status: 200, body: { ok: true, created: r.created } };
  } catch (err) {
    log("error", `recording keyword lead failed: ${err instanceof Error ? err.message : "unknown"}`);
    return { status: 500, body: { error: "not recorded" } };
  }
}
