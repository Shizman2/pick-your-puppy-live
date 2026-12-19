/**
 * Minimal server-side client for the two Roezan Events API calls this site
 * needs (https://developer.roezan.com/llms-full.txt):
 *
 *   GET  /api/integrations/events/{eventId}              (events:read)
 *   POST /api/integrations/events/{eventId}/registrants  (events:write, contacts:write)
 *
 * Auth is the account API key in the `x-api-key` header. The key is passed
 * in by the caller (from ROEZAN_API_KEY on the server) and is never logged,
 * returned or included in an error message.
 */

export const ROEZAN_DEFAULT_BASE_URL = "https://app.roezan.com";

export type RoezanEvent = {
  id: number;
  integration?: string;
  title?: string;
  status?: string | null;
  start_time: string | null;
  timezone?: string | null;
  reminders_active?: boolean;
  reminders_effective_active?: boolean;
  capabilities?: { register?: { allowed?: boolean; reason?: string; message?: string } };
};

/** Body for registering a person by phone. Only documented fields. */
export type RegisterByPhoneBody = {
  phone: string;
  first_name?: string;
  last_name?: string;
  email?: string;
  /** Applies only to a contact this call creates; Roezan never changes an existing contact's opt-in. */
  sms_opted_in: true;
  sms_consent_text: string;
  external_id: string;
};

export type RegisterResult = {
  registrant?: { id?: number; contact_id?: number; external_id?: string | null; status?: string };
  already_registered?: boolean;
  contact_created?: boolean;
  reactivated?: boolean;
  registration_texts_queued?: boolean;
};

export type RoezanOk<T> = { ok: true; status: number; data: T };
export type RoezanErr = {
  ok: false;
  /** HTTP status, or null when no response arrived (network error / timeout). */
  status: number | null;
  /** Roezan's error `code` (e.g. busy, external_id_conflict), when given. */
  code: string | null;
  /** Short, secret-free description for logs and the database. */
  message: string;
  /** Seconds to wait, from Retry-After or the body's retry_after. */
  retryAfterSec: number | null;
};
export type RoezanResult<T> = RoezanOk<T> | RoezanErr;

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export class RoezanClient {
  constructor(
    private readonly apiKey: string,
    private readonly opts: { baseUrl?: string; fetch?: FetchLike; timeoutMs?: number } = {},
  ) {
    if (!apiKey) throw new Error("Roezan API key is required");
  }

  getEvent(eventId: number): Promise<RoezanResult<{ event: RoezanEvent }>> {
    return this.request("GET", `/api/integrations/events/${encodeURIComponent(String(eventId))}`);
  }

  registerByPhone(eventId: number, body: RegisterByPhoneBody, idempotencyKey: string): Promise<RoezanResult<RegisterResult>> {
    return this.request("POST", `/api/integrations/events/${encodeURIComponent(String(eventId))}/registrants`, body, idempotencyKey);
  }

  private async request<T>(method: "GET" | "POST", path: string, body?: unknown, idempotencyKey?: string): Promise<RoezanResult<T>> {
    const base = (this.opts.baseUrl || ROEZAN_DEFAULT_BASE_URL).replace(/\/+$/, "");
    const doFetch = this.opts.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));
    const headers: Record<string, string> = { "x-api-key": this.apiKey, Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.opts.timeoutMs ?? 8000);
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
        cache: "no-store",
      });
    } catch (err) {
      const aborted = err instanceof Error && err.name === "AbortError";
      return { ok: false, status: null, code: aborted ? "timeout" : "network_error", message: aborted ? "request timed out" : "network error", retryAfterSec: null };
    } finally {
      clearTimeout(timer);
    }

    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }

    if (res.ok) return { ok: true, status: res.status, data: (json ?? {}) as T };

    const errBody = (json && typeof json === "object" ? json : {}) as { code?: unknown; message?: unknown; error?: unknown; retry_after?: unknown };
    const headerRetry = Number(res.headers.get("retry-after"));
    const bodyRetry = Number(errBody.retry_after);
    const retryAfterSec = Number.isFinite(headerRetry) && headerRetry > 0 ? headerRetry : Number.isFinite(bodyRetry) && bodyRetry > 0 ? bodyRetry : null;
    const text = (v: unknown) => (typeof v === "string" ? v : "");
    return {
      ok: false,
      status: res.status,
      code: text(errBody.code) || null,
      message: (text(errBody.message) || text(errBody.error) || res.statusText || "request failed").slice(0, 200),
      retryAfterSec,
    };
  }
}
