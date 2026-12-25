/** Background work: polling the TMS, contacting new NDRs, timers, and the outbox. */
import type { Agent } from "./agent/agent.js";
import { isWithinHours, now, startOfToday } from "./clock.js";
import { config } from "./config.js";
import { log } from "./log.js";
import type { NdrPage } from "./tms/types.js";

const FULL_SYNC_EVERY_MS = 6 * 3600_000;
const LIVE = "live";

export class Jobs {
  private stopped = false;
  private readonly timers: NodeJS.Timeout[] = [];
  private lastFullSync = 0;
  /** Shown in the console, so the desk can see whether the feed works. */
  readonly status = { lastPollAt: null as Date | null, lastPollError: null as string | null, openInTms: 0 };

  constructor(private readonly agent: Agent) {}

  start(): void {
    this.every(5_000, "outbox", () => this.agent.drainWritebacks());
    this.every(10_000, "timers", () => this.agent.runTimers());
    if (!config.tmsApiKey) return void log.warn("jobs.no_tms_key", { hint: "Set TMS_API_KEY to poll live NDRs" });
    this.every(config.pollIntervalSec * 1000, "poll", () => this.poll());
    this.every(20_000, "outreach", () => this.outreach());
  }
  stop(): void {
    this.stopped = true;
    this.timers.forEach(clearTimeout);
  }

  /** Runs `job` again `ms` after the last run ended, so slow runs never overlap. */
  private every(ms: number, name: string, job: () => Promise<unknown>): void {
    const run = async () => {
      if (this.stopped) return;
      try {
        await job();
      } catch (err) {
        log.error("job.failed", { job: name, error: String(err) });
      }
      if (!this.stopped) this.timers.push(setTimeout(run, ms));
    };
    this.timers.push(setTimeout(run, 500));
  }

  /**
   * New NDRs are appended to the end of the list, so a normal poll reads the last page and walks
   * back until it meets one we know. A full sync every few hours catches everything else.
   */
  async poll(): Promise<number> {
    const tms = await this.agent.tms(LIVE);
    const opts = { lane: "background" as const, deadlineMs: 180_000 };
    let added = 0;
    try {
      if (Date.now() - this.lastFullSync > FULL_SYNC_EVERY_MS) {
        for await (const page of tms.allNdrs("open", opts)) added += await this.save(page);
        this.lastFullSync = Date.now();
      } else {
        const first = await tms.listNdrs(Math.max(1, Math.ceil(this.status.openInTms / 50)), "open", opts);
        const last = Math.max(1, Math.ceil(first.total / 50));
        for (let p = last; p >= 1; p--) {
          const page = p === first.page ? first : await tms.listNdrs(p, "open", opts);
          const fresh = await this.save(page);
          added += fresh;
          if (fresh < page.data.length) break;
        }
      }
      this.status.lastPollAt = now();
      this.status.lastPollError = null;
    } catch (err) {
      this.status.lastPollError = err instanceof Error ? err.message : "unknown";
      throw err;
    }
    if (added) log.info("poll.new_ndrs", { added });
    return added;
  }

  private async save(page: NdrPage): Promise<number> {
    this.status.openInTms = page.total;
    let fresh = 0;
    for (const ndr of page.data) {
      if (await this.agent.repo.upsertNdr(LIVE, ndr)) {
        fresh++;
        await this.agent.recordFailure(LIVE, ndr);
      }
    }
    return fresh;
  }

  /** The webhook only tells us where to look. What we store always comes from the TMS itself. */
  async onWebhook(awb: string): Promise<void> {
    if (await this.agent.repo.ndrByAwb(LIVE, awb)) return; // polling was faster, or a repeat
    const ndr = await (await this.agent.tms(LIVE)).getNdr(awb, { lane: "background" });
    if (ndr && (await this.agent.repo.upsertNdr(LIVE, ndr))) await this.agent.recordFailure(LIVE, ndr);
  }

  /**
   * Contacts pilot brands' customers, in the daytime. Fresh failures first: the target is 30 minutes.
   * Then parcels that failed twice, because far more of those end up as returns (docs/discovery.md).
   */
  async outreach(): Promise<number> {
    if (!isWithinHours(now(), config.contactFromHour, config.contactToHour)) return 0;
    const left = config.outreachDailyCap - (await this.contactedToday());
    if (left <= 0) return 0;
    const pilots = Object.entries(this.agent.brands.all()).filter(([, c]) => c.pilot).map(([name]) => name);
    if (pilots.length === 0) return 0;
    const { rows } = await this.agent.repo.db.query<{ awb: string }>(
      `SELECT n.awb FROM ndrs n WHERE n.tenant_id=$1 AND n.tms_status='open' AND n.brand IN (${pilots.map((_, i) => `$${i + 4}`).join(",")})
         AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.tenant_id=n.tenant_id AND c.ndr_id=n.ndr_id)
       ORDER BY n.attempted_at > $3 DESC, (n.data->>'attempt_no')::int DESC, n.attempted_at DESC LIMIT $2`,
      [LIVE, Math.min(left, 3), new Date(now().getTime() - 30 * 60_000), ...pilots]);
    for (const { awb } of rows) await this.agent.start(LIVE, awb, "live", "background");
    return rows.length;
  }
  async contactedToday(): Promise<number> {
    const { rows } = await this.agent.repo.db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM conversations WHERE source='live' AND awb NOT LIKE 'DLVS%' AND contacted_at >= $1", [startOfToday()]);
    return rows[0]!.n;
  }
}
