/**
 * Write-backs with a transactional outbox:
 *   1. save the write (its id is the Idempotency-Key), 2. call the TMS, 3. mark it done.
 * If the TMS applies a write but its answer gets lost, or if we crash after step 2, the retry sends
 * the same key and the TMS replays its first answer. So a customer is never booked twice.
 */
import { config } from "./config.js";
import { now } from "./clock.js";
import { log } from "./log.js";
import type { Conversation, Repo, Writeback } from "./repo.js";
import { bookableDates } from "./agent/dates.js";
import { confirms, TmsClient, TmsError } from "./tms/client.js";
import type { Lane } from "./tms/limiter.js";
import type { Shipment, Write } from "./tms/types.js";

export type WriteResult =
  | { status: "succeeded"; shipment: Shipment | null }
  | { status: "pending" }
  | { status: "failed"; code: string };

export const EVENT_FOR: Record<Write["action"], string> = {
  reattempt: "REATTEMPT_SCHEDULED", address: "ADDRESS_UPDATED", "payment-mode": "PAYMENT_LINK_SENT",
  rto: "RTO_CONFIRMED", "opt-out": "OPTED_OUT",
};

export class WritebackService {
  constructor(private readonly repo: Repo, private readonly tmsForTenant: (tenantId: string) => Promise<TmsClient>) {}

  /** Saves and sends one write. The same slot is never sent twice for a shipment. */
  async submit(conv: Conversation, write: Write, actor: string): Promise<WriteResult> {
    const history = await this.repo.writebacks(conv.tenant_id, conv.awb);
    const last = history.filter((w) => w.status !== "failed" && (w.action === "reattempt" || w.action === "rto")).at(-1);
    if (write.action === "reattempt" && last?.action === "reattempt" && sameSlot(last, write)) {
      if (last.status === "succeeded") {
        await this.repo.addEvent(conv, "system", "DUPLICATE_SKIPPED", `Already booked: ${describe(write)}`);
        return { status: "succeeded", shipment: null };
      }
      return this.send(last, conv, actor, "live"); // same row, same key
    }
    const row = await this.repo.addWriteback(conv, write);
    // Writes for one shipment go out in order. If an older one is stuck, this one waits behind it.
    if (write.action !== "opt-out" && history.some((w) => w.status === "pending" && w.action !== "opt-out")) {
      await this.repo.postponeWriteback(row.id, "waiting for an earlier write", retryAt(1));
      return { status: "pending" };
    }
    return this.send(row, conv, actor, "live");
  }

  async send(row: Writeback, conv: Pick<Conversation, "tenant_id" | "awb" | "id" | "ndr_id">, actor: string, lane: Lane): Promise<WriteResult> {
    const tms = await this.tmsForTenant(row.tenant_id);
    const opts = { lane, deadlineMs: lane === "live" ? config.tmsLiveDeadlineMs : 30_000 };
    try {
      const shipment = row.attempts > 0 && slotIsOver(row) ? await this.bookedEarlier(tms, row, opts) : await tms.write(row.awb, row, row.id, opts);
      // The database decides who finished first, so the timeline gets exactly one event.
      if (await this.repo.finishWriteback(row.id, "succeeded")) {
        await this.repo.addEvent(conv, actor, EVENT_FOR[row.action], describe(row));
        if (row.action === "reattempt" || row.action === "rto") await this.repo.setNdrStatus(row.tenant_id, conv.ndr_id, "closed");
      }
      return { status: "succeeded", shipment };
    } catch (err) {
      const e = err instanceof TmsError ? err : new TmsError(String(err), 0, "INTERNAL", true);
      if (e.retryable) {
        await this.repo.postponeWriteback(row.id, `${e.code}: ${e.message}`, retryAt(row.attempts + 1));
        await this.repo.addEvent(conv, "tms", "WRITE_PENDING", `${row.action} not confirmed yet (${e.code}). We keep trying with the same key.`);
        return { status: "pending" };
      }
      if (await this.repo.finishWriteback(row.id, "failed", `${e.code}: ${e.message}`)) {
        await this.repo.addEvent(conv, "tms", "WRITE_REJECTED", `${row.action} rejected: ${e.code}`);
        log.error("writeback.rejected", { awb: row.awb, action: row.action, code: e.code });
      }
      return { status: "failed", code: e.code };
    }
  }

  /** The TMS was down until the slot was over, and it would still accept it. So we only look whether one of our tries got through. */
  private async bookedEarlier(tms: TmsClient, row: Writeback, opts: { lane: Lane; deadlineMs: number }): Promise<Shipment> {
    const shipment = await tms.getShipment(row.awb, opts);
    if (!confirms(row, shipment)) throw new TmsError("The slot was over before the TMS answered", 0, "SLOT_OVER", false);
    return shipment;
  }
}

const retryAt = (attempt: number): Date => new Date(now().getTime() + Math.min(300_000, 10_000 * 2 ** attempt));
const slotIsOver = (w: Write): boolean => w.action === "reattempt" && !bookableDates(w.payload.slot).includes(w.payload.date);
const sameSlot = (a: Write, b: Write): boolean =>
  a.action === "reattempt" && b.action === "reattempt" && a.payload.date === b.payload.date && a.payload.slot === b.payload.slot;

export function describe(w: Write): string {
  switch (w.action) {
    case "reattempt": return `${w.payload.date} ${w.payload.slot}${w.payload.note ? ` (${w.payload.note})` : ""}`;
    case "address": return [w.payload.line1, w.payload.landmark && `near ${w.payload.landmark}`, w.payload.city, w.payload.pincode].filter(Boolean).join(", ");
    case "payment-mode": return "Switched to prepaid, payment link created";
    case "rto": return w.payload.reason;
    case "opt-out": return "Customer asked for no more messages";
  }
}
