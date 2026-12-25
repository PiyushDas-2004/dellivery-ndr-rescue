/** Every SQL statement that more than one module needs. */
import { createHash, randomUUID } from "node:crypto";
import { now } from "./clock.js";
import type { Db } from "./db.js";
import { newDraft, type Draft } from "./agent/state.js";
import type { Language } from "./agent/understanding.js";
import type { Reply } from "./agent/templates.js";
import type { NdrEvent, ReasonCode, Write } from "./tms/types.js";

export type Source = "live" | "eval" | "simulated";
export type ConvState = "active" | "needs_ops" | "human" | "resolved" | "closed";

export interface Conversation {
  id: string; tenant_id: string; ndr_id: string; awb: string; source: Source;
  brand: string; reason_code: ReasonCode; language: Language;
  state: ConvState; outcome: string | null; ops_reason: string | null; draft: Draft;
  reminders: number; timer_at: Date | null; agent_name: string | null;
  contacted_at: Date | null; resolved_at: Date | null; checked_at: Date | null;
  desk_since: Date | null; call_state: CallState | null; call_at: Date | null;
  created_at: Date; updated_at: Date;
}
export type CallState = "ringing" | "answered" | "ended" | "missed" | "declined";
/** Customer messages keep what we understood. Ours keep an English version for the desk. */
export interface MessageMeta {
  understood?: { by: "rules" | "llm"; intents: string[]; date: string | null; slot: string | null; topic: string | null; address: boolean };
  english?: string;
  replies?: Reply[];
}
export interface Message {
  id: string; author: "customer" | "agent" | "desk"; kind: string | null; text: string;
  channel: "chat" | "voice"; meta: MessageMeta | null; created_at: Date;
}
export type Writeback = Write & {
  id: string; tenant_id: string; awb: string; conversation_id: string;
  status: "pending" | "succeeded" | "failed"; attempts: number; error: string | null; created_at: Date;
};

const EDITABLE = [
  "language", "state", "outcome", "ops_reason", "draft", "reminders", "timer_at",
  "agent_name", "contacted_at", "resolved_at", "checked_at", "call_state", "call_at",
] as const;
export type ConversationPatch = Partial<Pick<Conversation, (typeof EDITABLE)[number]>>;

export class Repo {
  constructor(readonly db: Db) {}
  private async one<T>(sql: string, params: unknown[]): Promise<T | null> {
    return (await this.db.query<T>(sql, params)).rows[0] ?? null;
  }

  /** A chat can be older than the code. Fields its draft does not have yet get their starting value. */
  private async oneConversation(sql: string, params: unknown[]): Promise<Conversation | null> {
    const c = await this.one<Conversation>(sql, params);
    if (!c) return null;
    const fresh = newDraft(c.reason_code);
    return { ...c, draft: { ...fresh, ...c.draft, saved: { ...fresh.saved, ...c.draft.saved } } };
  }

  // --- tenants -------------------------------------------------------------
  async saveTenant(apiKey: string, id = createHash("sha256").update(apiKey).digest("hex").slice(0, 16)): Promise<string> {
    await this.db.query("INSERT INTO tenants VALUES ($1,$2) ON CONFLICT (id) DO UPDATE SET api_key = $2", [id, apiKey]);
    return id;
  }
  async tenantKey(id: string): Promise<string> {
    const row = await this.one<{ api_key: string }>("SELECT api_key FROM tenants WHERE id=$1", [id]);
    if (!row) throw new Error(`Unknown tenant ${id}`);
    return row.api_key;
  }

  // --- NDRs ----------------------------------------------------------------
  /** Returns true when this NDR was not known yet. Safe to call twice (poll + webhook). */
  async upsertNdr(tenantId: string, n: NdrEvent): Promise<boolean> {
    const status = n.status ?? "open";
    const row = await this.one<{ inserted: boolean }>(
      `INSERT INTO ndrs VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9)
       ON CONFLICT (tenant_id, ndr_id) DO UPDATE SET data = $4::jsonb, tms_status = $8
       RETURNING (xmax = 0) AS inserted`,
      [tenantId, n.ndr_id, n.awb, JSON.stringify(n), n.brand, n.reason_code, n.attempted_at, status, now()],
    );
    return row!.inserted;
  }
  async ndrByAwb(tenantId: string, awb: string): Promise<NdrEvent | null> {
    const row = await this.one<{ data: NdrEvent }>(
      "SELECT data FROM ndrs WHERE tenant_id=$1 AND awb=$2 ORDER BY attempted_at DESC LIMIT 1", [tenantId, awb]);
    return row?.data ?? null;
  }
  async setNdrStatus(tenantId: string, ndrId: string, status: "open" | "closed"): Promise<void> {
    await this.db.query("UPDATE ndrs SET tms_status=$3 WHERE tenant_id=$1 AND ndr_id=$2", [tenantId, ndrId, status]);
  }

  // --- conversations -------------------------------------------------------
  async createConversation(c: Omit<Conversation, "id" | "created_at" | "updated_at" | "outcome" | "ops_reason" | "reminders"
    | "timer_at" | "agent_name" | "contacted_at" | "resolved_at" | "desk_since" | "call_state" | "call_at">): Promise<Conversation> {
    const t = now();
    return (await this.oneConversation(
      `INSERT INTO conversations (id, tenant_id, ndr_id, awb, source, brand, reason_code, language, state, draft, checked_at, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$12) RETURNING *`,
      [randomUUID(), c.tenant_id, c.ndr_id, c.awb, c.source, c.brand, c.reason_code, c.language, c.state,
        JSON.stringify(c.draft), c.checked_at, t]))!;
  }
  conversation(id: string): Promise<Conversation | null> {
    return this.oneConversation("SELECT * FROM conversations WHERE id=$1", [id]);
  }
  latestForAwb(tenantId: string, awb: string): Promise<Conversation | null> {
    return this.oneConversation("SELECT * FROM conversations WHERE tenant_id=$1 AND awb=$2 ORDER BY created_at DESC LIMIT 1", [tenantId, awb]);
  }
  async patch(id: string, patch: ConversationPatch): Promise<Conversation> {
    const cols = EDITABLE.filter((k) => patch[k] !== undefined);
    const values = cols.map((k) => (k === "draft" ? JSON.stringify(patch[k]) : patch[k]));
    const sets = cols.map((k, i) => `${k}=$${i + 3}${k === "draft" ? "::jsonb" : ""}`);
    if (patch.state) sets.push(patch.state === "needs_ops" ? "desk_since=COALESCE(desk_since, $2)" : "desk_since=NULL");
    return (await this.oneConversation(
      `UPDATE conversations SET ${["updated_at=$2", ...sets].join(", ")} WHERE id=$1 RETURNING *`, [id, now(), ...values]))!;
  }

  // --- messages and timeline -----------------------------------------------
  /** Returns the id, or null when a message with this external id is already there. */
  async addMessage(conversationId: string, m: { author: Message["author"]; text: string; kind?: string; channel?: Message["channel"];
    meta?: MessageMeta; externalId?: string }): Promise<string | null> {
    const row = await this.one<{ id: string }>(
      `INSERT INTO messages (conversation_id, author, kind, text, channel, meta, external_id, created_at) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8)
       ON CONFLICT (conversation_id, external_id) DO NOTHING RETURNING id`,
      [conversationId, m.author, m.kind ?? null, m.text, m.channel ?? "chat", m.meta ? JSON.stringify(m.meta) : null, m.externalId ?? null, now()]);
    return row?.id ?? null;
  }
  async setMessageMeta(id: string, meta: MessageMeta): Promise<void> {
    await this.db.query("UPDATE messages SET meta=$2::jsonb WHERE id=$1", [id, JSON.stringify(meta)]);
  }
  async messages(conversationId: string): Promise<Message[]> {
    return (await this.db.query<Message>(
      "SELECT id, author, kind, text, channel, meta, created_at FROM messages WHERE conversation_id=$1 ORDER BY id", [conversationId])).rows;
  }
  async addEvent(c: { tenant_id: string; awb: string; id?: string }, actor: string, kind: string, detail: string, at: Date | string = now()): Promise<void> {
    await this.db.query(
      "INSERT INTO events (tenant_id, awb, conversation_id, actor, kind, detail, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [c.tenant_id, c.awb, c.id ?? null, actor, kind, detail, at]);
  }
  async events(tenantId: string, awb: string) {
    return (await this.db.query<{ actor: string; kind: string; detail: string; created_at: Date }>(
      "SELECT actor, kind, detail, created_at FROM events WHERE tenant_id=$1 AND awb=$2 ORDER BY id", [tenantId, awb])).rows;
  }

  // --- write-backs (outbox) ------------------------------------------------
  async addWriteback(c: Conversation, w: Write): Promise<Writeback> {
    const t = now();
    return (await this.one<Writeback>(
      `INSERT INTO writebacks (id, tenant_id, awb, conversation_id, action, payload, status, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,'pending',$7,$7) RETURNING *`,
      [randomUUID(), c.tenant_id, c.awb, c.id, w.action, JSON.stringify(w.payload), t]))!;
  }
  /** Everything we wrote, or still have to write, for one shipment. Oldest first. */
  async writebacks(tenantId: string, awb: string): Promise<Writeback[]> {
    return (await this.db.query<Writeback>("SELECT * FROM writebacks WHERE tenant_id=$1 AND awb=$2 ORDER BY seq", [tenantId, awb])).rows;
  }
  /** Moves a write out of 'pending'. Returns false when someone else already did. */
  async finishWriteback(id: string, status: "succeeded" | "failed", error: string | null = null): Promise<boolean> {
    return !!(await this.one(
      "UPDATE writebacks SET status=$2, error=$3, attempts=attempts+1, updated_at=$4 WHERE id=$1 AND status='pending' RETURNING id",
      [id, status, error, now()]));
  }
  async postponeWriteback(id: string, error: string, nextTry: Date): Promise<void> {
    await this.db.query(
      "UPDATE writebacks SET attempts=attempts+1, error=$2, next_try_at=$3, updated_at=$4 WHERE id=$1 AND status='pending'",
      [id, error, nextTry, now()]);
  }
  /**
   * Oldest pending write per shipment, so writes for one shipment always go out in order.
   * Opt-outs have their own lane: a stuck reschedule must not hold up a STOP.
   * next_try_at is NULL when we crashed between saving and sending, so those are due as well.
   */
  async dueWritebacks(): Promise<Writeback[]> {
    return (await this.db.query<Writeback>(
      `SELECT * FROM (SELECT DISTINCT ON (tenant_id, awb, action='opt-out') * FROM writebacks WHERE status='pending'
                      ORDER BY tenant_id, awb, action='opt-out', seq) w
       WHERE COALESCE(next_try_at, updated_at + interval '3 minutes') <= $1 ORDER BY seq LIMIT 50`, [now()])).rows;
  }
  /** Active conversations whose reminder or hand-off is due. */
  async dueTimers(): Promise<Conversation[]> {
    return (await this.db.query<Conversation>(
      "SELECT * FROM conversations WHERE state='active' AND timer_at <= $1 ORDER BY timer_at LIMIT 100", [now()])).rows;
  }

  // --- opt-outs ------------------------------------------------------------
  async addOptOut(scope: string): Promise<void> {
    await this.db.query("INSERT INTO opt_outs VALUES ($1,$2) ON CONFLICT DO NOTHING", [scope, now()]);
  }
  async isOptedOut(scope: string): Promise<boolean> {
    return !!(await this.one("SELECT 1 FROM opt_outs WHERE scope=$1", [scope]));
  }

  // --- LLM usage -----------------------------------------------------------
  async llmCostSince(since: Date): Promise<number> {
    return (await this.one<{ cost: number }>("SELECT COALESCE(sum(cost_inr),0) AS cost FROM llm_calls WHERE created_at >= $1", [since]))!.cost;
  }
  async addLlmCall(c: { conversation_id: string; model: string; prompt: string; input_tokens: number; output_tokens: number;
    cost_inr: number; latency_ms: number; ok: boolean }): Promise<void> {
    await this.db.query(
      `INSERT INTO llm_calls (conversation_id, model, prompt, input_tokens, output_tokens, cost_inr, latency_ms, ok, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [c.conversation_id, c.model, c.prompt, c.input_tokens, c.output_tokens, c.cost_inr, c.latency_ms, c.ok, now()]);
  }
}

/** Made with POST /v1/sandbox/ndr. There is no real person behind it, so it may be contacted at any hour. */
export const isTestShipment = (awb: string): boolean => awb.startsWith("DLVS");

/**
 * Legal: a customer who says STOP is never messaged again, on any shipment. So opt-outs are keyed
 * on the phone number, within one TMS account: every sandbox account is seeded with the same people,
 * and a STOP in one test account must not silence them in another. One exception: NDRs made with
 * POST /v1/sandbox/ndr (AWB "DLVS...") all share one dummy phone, so there the scope is the shipment.
 */
export function optOutScope(tenantId: string, n: Pick<NdrEvent, "awb" | "customer">): string {
  const key = isTestShipment(n.awb) ? n.awb : n.customer.phone.replace(/\D/g, "").slice(-10);
  return createHash("sha256").update(`optout:${tenantId}:${key}`).digest("hex");
}
