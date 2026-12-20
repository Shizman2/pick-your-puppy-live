/**
 * Minimal server-side client for the Roezan calls this site needs
 * (https://developer.roezan.com/llms-full.txt). Lists and Contacts only; no
 * Events API endpoint is used (Roezan support: not generally available).
 *
 *   GET  /api/integrations/lists                 all lists (id, name)
 *   GET  /api/integrations/contacts?phone=...    one contact by phone (opt-in state)
 *   GET  /api/integrations/contacts/{id}/lists   lists a contact is subscribed to
 *   POST /api/integrations/lists/subscribe       create/subscribe a contact to a list
 *   POST /api/integrations/lists                 create a list by name (returns the existing one if the name is taken)
 *   POST /api/integrations/message/send          send one text (Puppy Finder confirmation), with an Idempotency-Key
 *
 * Auth is the account API key in the `x-api-key` header. The key is passed
 * in by the caller (from ROEZAN_API_KEY on the server) and is never logged,
 * returned or included in an error message.
 *
 * This client never calls PUT /contacts/optin or any other opt-in endpoint.
 */

export const ROEZAN_DEFAULT_BASE_URL = "https://app.roezan.com";

export type RoezanList = { id: number; name: string; subscribed?: number };

/** The documented Contact fields this site reads. */
export type RoezanContact = {
  id: number;
  phone_number?: string | null;
  opted_in?: number;
  opted_out_at?: string | null;
  deleted?: number;
  invalid?: number;
};

/** ListSubscribe body. Only documented fields; `list` is the list id as a string. */
export type ListSubscribeBody = {
  phone: string;
  list: string;
  firstName?: string;
  lastName?: string;
  email?: string;
};

/** Message body for POST /message/send. Only documented fields. */
export type SendMessageBody = {
  phone: string;
  message: string;
  firstName?: string;
  lastName?: string;
  email?: string;
};

export type RoezanOk<T> = { ok: true; status: number; data: T };
export type RoezanErr = {
  ok: false;
  /** HTTP status, or null when no response arrived (network error / timeout). */
  status: number | null;
  /** Roezan's error `code` (e.g. rate_limit_exceeded), when given. */
  code: string | null;
  /** Short, secret-free description for logs and the database. */
  message: string;
  /** Seconds to wait, from Retry-After or the body's retry_after. */
  retryAfterSec: number | null;
};
export type RoezanResult<T> = RoezanOk<T> | RoezanErr;

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type RoezanClientOptions = {
  baseUrl?: string;
  fetch?: FetchLike;
  /** Per-request timeout. */
  timeoutMs?: number;
  /** Optional overall deadline (epoch ms) shared by every request this client makes. */
  deadlineAt?: number;
};

export class RoezanClient {
  constructor(
    private readonly apiKey: string,
    private readonly opts: RoezanClientOptions = {},
  ) {
    if (!apiKey) throw new Error("Roezan API key is required");
  }

  getLists(): Promise<RoezanResult<{ lists?: RoezanList[] }>> {
    return this.request("GET", "/api/integrations/lists");
  }

  /** 404 means no contact has this number. */
  getContactByPhone(phoneE164: string): Promise<RoezanResult<{ success?: boolean; contact?: RoezanContact }>> {
    return this.request("GET", `/api/integrations/contacts?phone=${encodeURIComponent(phoneE164)}`);
  }

  getContactLists(contactId: number): Promise<RoezanResult<{ success?: boolean; lists?: { id: number; name?: string }[] }>> {
    return this.request("GET", `/api/integrations/contacts/${encodeURIComponent(String(contactId))}/lists`);
  }

  /** 200 "Subscribe queued"; 400 phone could not be parsed; 422 phone or list missing. */
  subscribeToList(body: ListSubscribeBody): Promise<RoezanResult<unknown>> {
    return this.request("POST", "/api/integrations/lists/subscribe", body);
  }

  /** 201 created, 200 a list with this name (any case) already existed: { id, name, created }. */
  createList(name: string): Promise<RoezanResult<{ id?: number; name?: string; created?: boolean }>> {
    return this.request("POST", "/api/integrations/lists", { name });
  }

  /**
   * 202 queued. Roezan replays the first answer for a repeat with the same
   * Idempotency-Key (for 24 hours), so a retry never sends a second text.
   * 409: the first request with this key is still in flight.
   */
  sendMessage(body: SendMessageBody, idempotencyKey: string): Promise<RoezanResult<unknown>> {
    return this.request("POST", "/api/integrations/message/send", body, { "Idempotency-Key": idempotencyKey });
  }

  private async request<T>(method: "GET" | "POST", path: string, body?: unknown, extraHeaders?: Record<string, string>): Promise<RoezanResult<T>> {
    const base = (this.opts.baseUrl || ROEZAN_DEFAULT_BASE_URL).replace(/\/+$/, "");
    const doFetch = this.opts.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));
    const headers: Record<string, string> = { "x-api-key": this.apiKey, Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (extraHeaders) Object.assign(headers, extraHeaders);

    let timeoutMs = this.opts.timeoutMs ?? 8000;
    if (this.opts.deadlineAt !== undefined) timeoutMs = Math.min(timeoutMs, this.opts.deadlineAt - Date.now());
    if (timeoutMs <= 0) return { ok: false, status: null, code: "timeout", message: "time budget used up before the request", retryAfterSec: null };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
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
