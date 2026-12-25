/**
 * Sliding-window rate limiter with two lanes.
 * "live" calls (a customer is waiting) may use the whole budget. "background" calls (polling,
 * outreach) must leave `reserved` slots free, so a big poll can never slow down a customer.
 */
export type Lane = "live" | "background";
const WINDOW_MS = 60_000;

export class RateLimiter {
  private sent: number[] = [];
  private pausedUntil = 0;

  constructor(private readonly perMinute: number, private readonly reserved: number) {}

  /** Called on a 429: nobody sends anything until the TMS said we may. */
  pause(ms: number): void {
    this.pausedUntil = Math.max(this.pausedUntil, Date.now() + ms);
  }

  /** Resolves when a call may be sent. Throws if that would be after `deadline`. */
  async acquire(lane: Lane, deadline: number): Promise<void> {
    const limit = lane === "live" ? this.perMinute : Math.max(1, this.perMinute - this.reserved);
    for (;;) {
      const t = Date.now();
      this.sent = this.sent.filter((at) => t - at < WINDOW_MS);
      let wait = this.pausedUntil - t;
      if (wait <= 0) {
        if (this.sent.length < limit) {
          this.sent.push(t);
          return;
        }
        // Wait for enough old calls to leave the window.
        wait = this.sent[this.sent.length - limit]! + WINDOW_MS - t + 5;
      }
      if (t + wait > deadline) throw new Error("rate limit: no slot before the deadline");
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}
