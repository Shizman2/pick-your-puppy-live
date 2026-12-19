import type { TemplateContent } from "./templates";

/**
 * Pick Your Puppy Live email automation - shared types.
 *
 * Kept free of server-only imports so the scheduling rules, templates and
 * engine can be exercised with an in-memory store and a mock transport.
 */

export type EmailKind = "confirmation" | "reminder_24h" | "reminder_1h" | "live";

export const EMAIL_KINDS: EmailKind[] = ["confirmation", "reminder_24h", "reminder_1h", "live"];

/**
 * Every template the admin editor manages: the four automatic emails plus
 * the "invitation" (sent only from Invite to Showcase, never by the
 * scheduler, which works only on EMAIL_KINDS).
 */
export type TemplateKind = EmailKind | "invitation";
export const TEMPLATE_KINDS: TemplateKind[] = [...EMAIL_KINDS, "invitation"];

/** The show the emails are about: the single events row, when published. */
export type Show = {
  eventId: string;
  slug: string;
  /** ISO timestamp of the show start (events.show_at). */
  showAt: string;
};

/**
 * One pypl registration (inquiry). Recipient details come ONLY from what was
 * submitted on this registration (inquiries.form_data) - never from the CRM
 * contact it was matched to, which can belong to someone else (e.g. a shared
 * phone number matched an existing contact with a different email).
 */
export type Registration = {
  inquiryId: string;
  /** CRM contact the registration was matched to (kept for the send log only). */
  contactId: string | null;
  /** When the registration was submitted. */
  createdAt: string;
  /** events.show_at as recorded on the inquiry at registration time. */
  showAtSnapshot: string | null;
  /** First name typed on the registration (null if missing). */
  firstName: string | null;
  /** Email typed on the registration (null if missing). */
  email: string | null;
  /** Consent checkbox on the registration; null if the registration didn't record it. */
  consentToContact: boolean | null;
  /** The matched contact was archived by an admin. */
  isArchived: boolean;
};

/** An eligible person for this show (registrations de-duplicated by email). */
export type Recipient = {
  email: string; // normalized (trimmed, lower-case)
  firstName: string | null;
  inquiryId: string;
  contactId: string | null;
  /** Their earliest registration for this show. */
  registeredAt: string;
};

export type SendStatus = "sending" | "sent" | "failed";

/** A row of pypl_email_sends. */
export type SendRecord = {
  id: string;
  eventId: string;
  showAt: string;
  recipientEmail: string;
  kind: EmailKind;
  status: SendStatus;
  attempts: number;
  claimedAt: string;
  sentAt: string | null;
  providerMessageId: string | null;
  /** Pinned idempotency key of the latest attempt (batch or single); a retry after an unclear result reuses it. */
  batchKey: string | null;
  lastError: string | null;
};

export type ClaimInput = {
  show: Show;
  recipient: Recipient;
  kind: EmailKind;
  now: Date;
};

export interface EmailStore {
  getShow(): Promise<Show | null>;
  /** Admin-edited template overrides (missing kinds use the defaults). */
  getTemplates(): Promise<Partial<Record<EmailKind, TemplateContent>>>;
  getRegistrations(show: Show): Promise<Registration[]>;
  getSends(show: Show): Promise<SendRecord[]>;
  /** Successful sends since the given time (for the sending-limit check). */
  countSentSince(since: Date): Promise<number>;
  /**
   * Atomically take ownership of one (show, email, kind) send. Returns the
   * claimed row, or null if it is already sent, in flight, or out of
   * attempts. Must be safe under concurrent callers.
   */
  claim(input: ClaimInput, opts: { maxAttempts: number; staleAfterMs: number }): Promise<SendRecord | null>;
  markSent(id: string, providerMessageId: string | null, now: Date, note?: string): Promise<void>;
  /** Pin rows to a batch (its idempotency key), or clear it (null) after a batch that was definitely not sent. */
  setBatchKey(ids: string[], batchKey: string | null): Promise<void>;
  /** permanent: never retry this row (sets attempts to the maximum). */
  markFailed(id: string, error: string, now: Date, opts?: { permanent?: boolean; maxAttempts?: number }): Promise<void>;
}

export type OutgoingEmail = {
  from: string;
  to: string;
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
  /** Stable per send row, so a retry can never deliver twice. */
  idempotencyKey: string;
  tags: { name: string; value: string }[];
  /** Extra headers (e.g. List-Unsubscribe on invitations). */
  headers?: Record<string, string>;
};

type TransportFailure = {
  ok: false;
  error: string;
  /** Stop this cycle (rate limit / quota / config) and retry on the next one. */
  stopCycle?: boolean;
  /** Don't retry this send (e.g. invalid recipient address). */
  permanent?: boolean;
  /** Network error / 5xx: the provider may have accepted it. Retry only with the same idempotency key. */
  ambiguous?: boolean;
  /** 409 invalid_idempotent_request: the key was used before with different content. Delivery of that earlier attempt is NOT confirmed. */
  alreadyProcessed?: boolean;
};

export type TransportResult = { ok: true; messageId: string } | TransportFailure;

export type BatchResult = { ok: true; messageIds: string[] } | TransportFailure;

export interface EmailTransport {
  readonly name: string;
  send(email: OutgoingEmail): Promise<TransportResult>;
  /** Up to 100 emails in one API request, under one idempotency key. */
  sendBatch(emails: Omit<OutgoingEmail, "idempotencyKey">[], idempotencyKey: string): Promise<BatchResult>;
}
