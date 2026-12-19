import type { BatchResult, EmailTransport, OutgoingEmail, TransportResult } from "./types";

type Failure = Extract<TransportResult, { ok: false }>;

/**
 * Resend error -> how the engine should react. Never includes the API key.
 *   429                         rate limit / quota: not processed, stop this cycle
 *   401 / 403                   key or domain problem: not processed, stop this cycle
 *   409 invalid_idempotent_request  key used before with different content: outcome unknown, never retried
 *   409 concurrent_idempotent_requests  earlier attempt still in flight: maybe processed
 *   other 4xx                   rejected, not processed
 *   5xx / network               maybe processed: retry only with the same idempotency key
 */
function classify(status: number, body: { name?: string; message?: string }): Failure {
  const error = `resend ${status}${body.name ? ` ${body.name}` : ""}${body.message ? `: ${body.message}` : ""}`.slice(0, 300);
  if (status === 429) return { ok: false, error, stopCycle: true };
  if (status === 401 || status === 403) return { ok: false, error, stopCycle: true };
  if (status === 409 && body.name === "invalid_idempotent_request") return { ok: false, error, alreadyProcessed: true };
  if (status === 409) return { ok: false, error, ambiguous: true, stopCycle: true };
  if (status >= 500) return { ok: false, error, ambiguous: true };
  if (status === 422 && /\bto\b|recipient|email address/i.test(body.message || "")) return { ok: false, error, permanent: true };
  return { ok: false, error };
}

const payload = (e: Omit<OutgoingEmail, "idempotencyKey">) => ({
  from: e.from,
  to: [e.to],
  reply_to: e.replyTo,
  subject: e.subject,
  html: e.html,
  text: e.text,
  tags: e.tags,
  ...(e.headers ? { headers: e.headers } : {}),
});

/** Resend over its HTTP API (no SDK dependency). */
export class ResendTransport implements EmailTransport {
  readonly name = "resend";
  constructor(private readonly apiKey: string) {}

  private async post(path: string, body: unknown, idempotencyKey: string) {
    try {
      const res = await fetch(`https://api.resend.com${path}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify(body),
        cache: "no-store",
      });
      let json: { id?: string; data?: { id: string }[]; name?: string; message?: string } = {};
      try {
        json = await res.json();
      } catch {
        // non-JSON body
      }
      return { res, json };
    } catch (err) {
      return { networkError: `network error: ${err instanceof Error ? err.message : "unknown"}`.slice(0, 300) };
    }
  }

  async send(email: OutgoingEmail): Promise<TransportResult> {
    const r = await this.post("/emails", payload(email), email.idempotencyKey);
    if ("networkError" in r) return { ok: false, error: r.networkError!, ambiguous: true };
    if (r.res.ok && r.json.id) return { ok: true, messageId: r.json.id };
    return classify(r.res.status, r.json);
  }

  async sendBatch(emails: Omit<OutgoingEmail, "idempotencyKey">[], idempotencyKey: string): Promise<BatchResult> {
    const r = await this.post("/emails/batch", emails.map(payload), idempotencyKey);
    if ("networkError" in r) return { ok: false, error: r.networkError!, ambiguous: true };
    const ids = r.json.data?.map((d) => d.id) || [];
    if (r.res.ok && ids.length === emails.length) return { ok: true, messageIds: ids };
    if (r.res.ok) return { ok: false, error: `resend batch returned ${ids.length} ids for ${emails.length} emails`, ambiguous: true };
    return classify(r.res.status, r.json);
  }
}

/** Configuration problem (no API key in this environment): never sends. */
export class DisabledTransport implements EmailTransport {
  readonly name = "disabled";
  private readonly failure: Failure = { ok: false, error: "RESEND_API_KEY is not configured in this environment", stopCycle: true };
  async send(): Promise<TransportResult> {
    return this.failure;
  }
  async sendBatch(): Promise<BatchResult> {
    return this.failure;
  }
}

/**
 * Local testing only (PYPL_EMAIL_TRANSPORT=mock): nothing is sent; each
 * email is written to .pypl-email-outbox/ (git-ignored) for inspection.
 */
export class MockTransport implements EmailTransport {
  readonly name = "mock";
  readonly sent: OutgoingEmail[] = [];
  readonly batches: string[] = [];
  constructor(private readonly outboxDir?: string) {}

  async send(email: OutgoingEmail): Promise<TransportResult> {
    this.sent.push(email);
    await this.write(email, `mock-${email.idempotencyKey}`);
    return { ok: true, messageId: `mock-${email.idempotencyKey}` };
  }

  async sendBatch(emails: Omit<OutgoingEmail, "idempotencyKey">[], idempotencyKey: string): Promise<BatchResult> {
    this.batches.push(idempotencyKey);
    const messageIds: string[] = [];
    for (const [i, e] of emails.entries()) {
      const id = `mock-${idempotencyKey}-${i}`;
      this.sent.push({ ...e, idempotencyKey });
      await this.write({ ...e, idempotencyKey }, id);
      messageIds.push(id);
    }
    return { ok: true, messageIds };
  }

  private async write(email: OutgoingEmail, messageId: string) {
    if (!this.outboxDir) return;
    const { mkdir, writeFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    await mkdir(this.outboxDir, { recursive: true });
    const base = join(this.outboxDir, `${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${email.tags.find((t) => t.name === "kind")?.value || "email"}`);
    await writeFile(`${base}.html`, email.html);
    await writeFile(`${base}.json`, JSON.stringify({ ...email, html: undefined, messageId }, null, 2));
  }
}
