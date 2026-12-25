/**
 * A local copy of the TMS sandbox, with the behaviour we measured on the real one, plus faults on
 * demand. The important one is "lost": the write is applied but the answer never arrives.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { istDate, daysBetween, now, weekdayOf } from "../src/clock.js";
import type { NdrEvent, ReasonCode, Shipment } from "../src/tms/types.js";

export type Fault = "500" | "lost_500" | "lost_drop" | "lost_hang" | "429";
interface Record_ { ndr: NdrEvent; shipment: Shipment & { timeline: { at: string; event: string; detail: string }[] } }

export class FakeTms {
  readonly records = new Map<string, Record_>();
  readonly requests: { method: string; path: string; key?: string }[] = [];
  /** Faults for the next requests that match. */
  faults: { on: RegExp; fault: Fault }[] = [];
  /** Chance that any write loses its answer. For the soak test. */
  lostRate = 0;
  unserviceable = new Set(["999999"]);
  private replies = new Map<string, { status: number; body: unknown }>();
  private server: Server;
  private counter = 0;
  url = "";

  constructor() {
    this.server = createServer((req, res) => void this.route(req, res));
  }
  async listen(): Promise<this> {
    await new Promise<void>((r) => this.server.listen(0, "127.0.0.1", r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }
  close(): void {
    this.server.closeAllConnections();
    this.server.close();
  }

  add(over: Omit<Partial<NdrEvent>, "customer" | "address"> & { customer?: Partial<NdrEvent["customer"]>; address?: Partial<NdrEvent["address"]> } = {}): NdrEvent {
    const n = ++this.counter;
    const ndr: NdrEvent = {
      ndr_id: `NDRT${n}`, awb: `DLVT${100000 + n}`, brand: "Plum", reason_code: "CUSTOMER_NOT_REACHABLE", courier_remark: "Phone switched off",
      attempt_no: 1, attempted_at: now().toISOString(), payment_mode: "COD", cod_amount: 899,
      items: [{ sku: "SKU1", name: "Kurta", qty: 1 }], status: "open", ...over,
      customer: { name: "Ravi Kumar", phone: String(9_000_000_000 + n), preferred_language: "en", ...over.customer },
      address: { line1: "108, Civil Lines", city: "Mumbai", pincode: "400013", ...over.address },
    };
    this.records.set(ndr.awb, {
      ndr,
      shipment: {
        awb: ndr.awb, status: "NDR", payment_mode: "COD", address: { ...ndr.address }, next_attempt: null, opted_out: false,
        timeline: [{ at: ndr.attempted_at, event: "DELIVERY_FAILED", detail: ndr.reason_code }],
      },
    });
    return ndr;
  }
  shipment(awb: string) {
    return this.records.get(awb)!.shipment;
  }
  /** Events after the failed delivery, e.g. ["REATTEMPT_SCHEDULED"]. */
  written(awb: string): string[] {
    return this.shipment(awb).timeline.slice(1).map((e) => e.event);
  }

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url!, "http://x");
    const key = req.headers["idempotency-key"] as string | undefined;
    this.requests.push({ method: req.method!, path: url.pathname, key });
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const send = (status: number, body: unknown, headers = {}) => {
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(body));
    };
    const index = this.faults.findIndex((f) => f.on.test(`${req.method} ${url.pathname}`));
    let fault = index >= 0 ? this.faults.splice(index, 1)[0]!.fault : null;
    if (!fault && req.method === "POST" && Math.random() < this.lostRate) fault = Math.random() < 0.5 ? "lost_500" : "lost_drop";

    if (fault === "500") return send(500, { error: { code: "INTERNAL", message: "Upstream timeout" } });
    if (fault === "429") return send(429, { error: { code: "RATE_LIMITED", message: "Too many requests" } }, { "retry-after": "1" });
    const { status, body } = this.answer(req.method!, url, raw ? JSON.parse(raw) : {}, key);
    if (fault === "lost_500") return send(500, { error: { code: "INTERNAL", message: "Upstream timeout" } });
    if (fault === "lost_drop") return void req.socket.destroy();
    if (fault === "lost_hang") return; // never answers: the client has to time out
    send(status, body);
  }

  private answer(method: string, url: URL, body: Record<string, any>, key?: string): { status: number; body: unknown } {
    const error = (status: number, code: string, message = code) => ({ status, body: { error: { code, message } } });
    const path = url.pathname;
    if (method === "GET" && path === "/v1/ndr") {
      const awb = url.searchParams.get("awb");
      const wanted = url.searchParams.get("status") ?? "open";
      const all = [...this.records.values()].map((r) => r.ndr).filter((n) => (awb ? n.awb === awb : n.status === wanted));
      const page = Number(url.searchParams.get("page") ?? 1);
      const per = Math.min(50, Number(url.searchParams.get("per_page") ?? 50));
      const next = page * per < all.length ? page + 1 : null;
      return { status: 200, body: { data: all.slice((page - 1) * per, page * per), page, per_page: per, total: all.length, next_page: next } };
    }
    const pin = path.match(/^\/v1\/pincodes\/(.+)$/)?.[1];
    if (pin) {
      const valid = /^\d{6}$/.test(pin);
      return { status: 200, body: { pincode: pin, valid, serviceable: valid && !this.unserviceable.has(pin) } };
    }
    if (path === "/v1/webhooks") return { status: 201, body: { ok: true } };
    if (path === "/v1/sandbox/ndr") {
      return { status: 201, body: this.add({ reason_code: body.reason_code as ReasonCode, customer: { name: body.customer_name, preferred_language: body.language } }) };
    }
    const [, awb, action] = path.match(/^\/v1\/shipments\/([^/]+)(?:\/(.+))?$/) ?? [];
    const record = awb ? this.records.get(awb) : undefined;
    if (!record) return error(404, "NOT_FOUND", "No such shipment");
    if (method === "GET") return { status: 200, body: record.shipment };

    // Same key: replay the first answer, whatever the new body says.
    if (key && this.replies.has(key)) return this.replies.get(key)!;
    const result = this.apply(record, action!, body, error);
    if (key) this.replies.set(key, result);
    return result;
  }

  private apply({ ndr, shipment: s }: Record_, action: string, b: Record<string, any>, error: (s: number, c: string) => { status: number; body: unknown }) {
    const event = (name: string, detail: string) => s.timeline.push({ at: now().toISOString(), event: name, detail });
    if (action === "reattempt") {
      const ahead = daysBetween(istDate(), b.date);
      if (!(ahead >= 0 && ahead <= 3)) return error(422, "BAD_DATE");
      if (weekdayOf(b.date) === 0) return error(422, "SUNDAY");
      if (!["morning", "afternoon", "evening"].includes(b.slot)) return error(422, "BAD_SLOT");
      s.status = "REATTEMPT_SCHEDULED";
      s.next_attempt = { date: b.date, slot: b.slot };
      ndr.status = "closed";
      event("REATTEMPT_SCHEDULED", `${b.date} ${b.slot}${b.note ? `: ${b.note}` : ""}`);
    } else if (action === "address") {
      if (!/^\d{6}$/.test(b.pincode)) return error(422, "BAD_PINCODE");
      if (this.unserviceable.has(b.pincode)) return error(422, "NOT_SERVICEABLE");
      s.address = { line1: b.line1, landmark: b.landmark ?? null, city: b.city, pincode: b.pincode };
      event("ADDRESS_UPDATED", `${b.line1}, ${b.pincode}`);
    } else if (action === "payment-mode") {
      s.payment_mode = "PREPAID_PENDING";
      s.payment_link = `https://pay.dellivery.example/${s.awb}`;
      event("PAYMENT_LINK_SENT", s.payment_link);
    } else if (action === "rto") {
      s.status = "RTO_CONFIRMED";
      ndr.status = "closed";
      event("RTO_CONFIRMED", b.reason);
    } else if (action === "opt-out") {
      s.opted_out = true;
      event("OPTED_OUT", "");
    } else return error(404, "NOT_FOUND");
    return { status: 200, body: structuredClone({ ...s, timeline: undefined }) };
  }
}
