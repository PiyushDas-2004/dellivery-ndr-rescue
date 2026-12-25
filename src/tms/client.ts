/**
 * Client for the Dellivery TMS.
 *
 * What the thin docs do not say, found by probing the sandbox:
 *  - per_page is silently capped at 50, and new NDRs are appended to the LAST page.
 *  - Reusing an Idempotency-Key with a different body returns 200 with the OLD result.
 *    So every write is checked against what we asked for (see `confirms`).
 *  - It accepts a slot that has already passed today, and a re-attempt after an RTO.
 *    Those rules live on our side (agent/dates.ts, agent/agent.ts).
 */
import { setTimeout as sleep } from "node:timers/promises";
import { config } from "../config.js";
import { log } from "../log.js";
import { RateLimiter, type Lane } from "./limiter.js";
import type { NdrEvent, NdrPage, Shipment, Write } from "./types.js";

export class TmsError extends Error {
  constructor(
    message: string,
    /** 0 means we never got an answer. */
    readonly status: number,
    readonly code: string,
    /** True when the write may or may not have happened: only a retry with the same key is safe. */
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

interface CallOptions { lane?: Lane; deadlineMs?: number; idempotencyKey?: string }
const MAX_ATTEMPTS = 6;

export class TmsClient {
  private readonly limiter = new RateLimiter(config.tmsRequestsPerMinute, config.tmsReservedForLive);
  constructor(private readonly apiKey: string, private readonly baseUrl = config.tmsBaseUrl) {}

  // --- reads ---------------------------------------------------------------
  listNdrs(page: number, status: "open" | "closed" = "open", opts: CallOptions = {}): Promise<NdrPage> {
    return this.call("GET", `/v1/ndr?status=${status}&page=${page}&per_page=50`, undefined, opts);
  }

  /** Walks next_page until the TMS says there is no more. */
  async *allNdrs(status: "open" | "closed" = "open", opts: CallOptions = {}): AsyncGenerator<NdrPage> {
    for (let page: number | null = 1; page !== null; ) {
      const result: NdrPage = await this.listNdrs(page, status, opts);
      yield result;
      page = result.next_page;
    }
  }

  async getNdr(awb: string, opts: CallOptions = {}): Promise<NdrEvent | null> {
    try {
      const page = await this.call<NdrPage>("GET", `/v1/ndr?awb=${encodeURIComponent(awb)}`, undefined, opts);
      return page.data[0] ?? null;
    } catch (err) {
      if (err instanceof TmsError && err.status === 404) return null;
      throw err;
    }
  }

  getShipment(awb: string, opts: CallOptions = {}): Promise<Shipment> {
    return this.call("GET", `/v1/shipments/${encodeURIComponent(awb)}`, undefined, opts);
  }

  getPincode(pincode: string, opts: CallOptions = {}): Promise<{ pincode: string; valid: boolean; serviceable: boolean }> {
    return this.call("GET", `/v1/pincodes/${encodeURIComponent(pincode)}`, undefined, opts);
  }

  // --- writes --------------------------------------------------------------
  /**
   * Sends one write. `idempotencyKey` is required and must be saved before the first try:
   * if the answer is lost, the retry carries the same key and the TMS does not apply it twice.
   */
  async write(awb: string, write: Write, idempotencyKey: string, opts: CallOptions = {}): Promise<Shipment> {
    const path = `/v1/shipments/${encodeURIComponent(awb)}/${write.action}`;
    const result = await this.call<Shipment>("POST", path, write.payload, { ...opts, idempotencyKey });
    if (!confirms(write, result)) {
      throw new TmsError(`TMS answered 200 but did not apply ${write.action}`, 200, "NOT_APPLIED", false);
    }
    return result;
  }

  createSandboxNdr(input: { reason_code: string; language: string; customer_name: string }, opts: CallOptions = {}): Promise<NdrEvent> {
    return this.call("POST", "/v1/sandbox/ndr", input, { ...opts, idempotencyKey: crypto.randomUUID() });
  }
  registerWebhook(url: string): Promise<unknown> {
    return this.call("POST", "/v1/webhooks", { url }, { lane: "background", idempotencyKey: crypto.randomUUID() });
  }

  // --- transport -----------------------------------------------------------
  private async call<T>(method: string, path: string, body: unknown, opts: CallOptions): Promise<T> {
    const deadline = Date.now() + (opts.deadlineMs ?? config.tmsLiveDeadlineMs);
    let lastError = new TmsError("TMS call was never sent", 0, "NOT_SENT", true);

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        await this.limiter.acquire(opts.lane ?? "live", deadline);
      } catch {
        throw attempt === 1 ? new TmsError("Rate limited past the deadline", 429, "RATE_LIMITED", true) : lastError;
      }
      const started = Date.now();
      let retryAfterMs = 0;
      try {
        const res = await fetch(this.baseUrl + path, {
          method,
          headers: {
            authorization: `Bearer ${this.apiKey}`,
            ...(body === undefined ? {} : { "content-type": "application/json" }),
            ...(opts.idempotencyKey ? { "idempotency-key": opts.idempotencyKey } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(config.tmsAttemptTimeoutMs),
        });
        // Reading the body can fail too (connection dropped half way): same handling.
        const text = await res.text();
        if (res.ok) return JSON.parse(text) as T;

        const { code, message } = parseError(text, res.status);
        const retryable = res.status === 429 || res.status >= 500;
        lastError = new TmsError(message, res.status, code, retryable);
        if (!retryable) throw lastError;
        if (res.status === 429) {
          retryAfterMs = (Number(res.headers.get("retry-after")) || 5) * 1000 + 250;
          this.limiter.pause(retryAfterMs);
        }
      } catch (err) {
        if (err instanceof TmsError && !err.retryable) throw err;
        if (!(err instanceof TmsError)) lastError = new TmsError(`No answer from TMS: ${(err as Error).name}`, 0, "NO_RESPONSE", true);
      }
      log.warn("tms.retry", { method, path: path.split("?")[0], attempt, status: lastError.status, ms: Date.now() - started });
      // Exponential backoff with full jitter. After a 429 the limiter does the waiting.
      const backoff = retryAfterMs ? 0 : Math.random() * Math.min(4_000, 250 * 2 ** attempt);
      if (Date.now() + backoff > deadline) break;
      await sleep(backoff);
    }
    throw lastError;
  }
}

function parseError(text: string, status: number): { code: string; message: string } {
  try {
    const { error } = JSON.parse(text) as { error: { code: string; message: string } };
    return { code: error.code, message: error.message };
  } catch {
    return { code: `HTTP_${status}`, message: `TMS answered ${status}` };
  }
}

/** Does the shipment the TMS sent back show what we asked for? */
export function confirms(write: Write, s: Shipment): boolean {
  switch (write.action) {
    case "reattempt": return s.next_attempt?.date === write.payload.date && s.next_attempt.slot === write.payload.slot;
    case "address": return s.address?.pincode === write.payload.pincode && s.address.line1 === write.payload.line1;
    case "payment-mode": return /PREPAID/i.test(s.payment_mode);
    case "rto": return /RTO/i.test(s.status);
    case "opt-out": return s.opted_out === true;
  }
}

/** One client (and so one rate limiter) per API key. */
const clients = new Map<string, TmsClient>();
export function tmsFor(apiKey: string): TmsClient {
  let client = clients.get(apiKey);
  if (!client) clients.set(apiKey, (client = new TmsClient(apiKey)));
  return client;
}
