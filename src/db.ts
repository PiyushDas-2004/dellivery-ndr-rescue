/**
 * One SQL dialect (Postgres), two drivers:
 *  - DATABASE_URL set   -> real Postgres through `pg`
 *  - DATABASE_URL empty -> PGlite, Postgres compiled to WASM, stored in ./.data (or in memory for tests)
 */
import { mkdirSync } from "node:fs";
import { config } from "./config.js";

export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  close(): Promise<void>;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS tenants (
  id          text PRIMARY KEY,           -- 'live', or a hash of an eval key
  api_key     text NOT NULL
);
CREATE TABLE IF NOT EXISTS ndrs (
  tenant_id   text NOT NULL,
  ndr_id      text NOT NULL,
  awb         text NOT NULL,
  data        jsonb NOT NULL,             -- the NdrEvent as the TMS sent it
  brand       text NOT NULL,
  reason_code text NOT NULL,
  attempted_at timestamptz NOT NULL,
  tms_status  text NOT NULL DEFAULT 'open',
  seen_at     timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, ndr_id)
);
CREATE INDEX IF NOT EXISTS ndrs_awb ON ndrs (tenant_id, awb);
CREATE INDEX IF NOT EXISTS ndrs_recent ON ndrs (tenant_id, tms_status, attempted_at DESC);
CREATE TABLE IF NOT EXISTS conversations (
  id            text PRIMARY KEY,
  tenant_id     text NOT NULL,
  ndr_id        text NOT NULL,
  awb           text NOT NULL,
  source        text NOT NULL,            -- live | eval | simulated
  brand         text NOT NULL,
  reason_code   text NOT NULL,
  language      text NOT NULL,            -- en | hinglish | hi | ta
  state         text NOT NULL,            -- active | needs_ops | human | resolved | closed
  outcome       text,                     -- reattempt | rto | opt_out | closed_politely | ...
  ops_reason    text,                     -- why the desk has to look at it
  draft         jsonb NOT NULL,           -- what the agent has collected so far
  reminders     int NOT NULL DEFAULT 0,
  timer_at      timestamptz,              -- when the next reminder or hand-off is due
  agent_name    text,                     -- desk person who took over
  contacted_at  timestamptz,
  resolved_at   timestamptz,
  checked_at    timestamptz,              -- last time we read this shipment from the TMS
  created_at    timestamptz NOT NULL,
  updated_at    timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS conv_ndr ON conversations (tenant_id, awb, created_at DESC);
CREATE INDEX IF NOT EXISTS conv_timer ON conversations (timer_at) WHERE timer_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS messages (
  id              bigserial PRIMARY KEY,
  conversation_id text NOT NULL,
  author          text NOT NULL,          -- customer | agent | desk
  kind            text,                   -- template key, for agent messages
  text            text NOT NULL,
  created_at      timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS msg_conv ON messages (conversation_id, id);
CREATE TABLE IF NOT EXISTS events (       -- the per-shipment timeline
  id              bigserial PRIMARY KEY,
  tenant_id       text NOT NULL,
  awb             text NOT NULL,
  conversation_id text,
  actor           text NOT NULL,          -- agent | customer | desk:<name> | tms | system
  kind            text NOT NULL,
  detail          text NOT NULL,
  created_at      timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS ev_awb ON events (tenant_id, awb, id);
CREATE TABLE IF NOT EXISTS writebacks (   -- outbox: saved before the TMS is called
  id              text PRIMARY KEY,       -- also the Idempotency-Key
  seq             bigserial,
  tenant_id       text NOT NULL,
  awb             text NOT NULL,
  conversation_id text NOT NULL,
  action          text NOT NULL,
  payload         jsonb NOT NULL,
  status          text NOT NULL,          -- pending | succeeded | failed
  attempts        int NOT NULL DEFAULT 0,
  error           text,
  next_try_at     timestamptz,
  created_at      timestamptz NOT NULL,
  updated_at      timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS wb_awb ON writebacks (tenant_id, awb, seq);
CREATE TABLE IF NOT EXISTS opt_outs (
  scope       text PRIMARY KEY,           -- hash of the phone number, never the number itself
  created_at  timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS llm_calls (
  id              bigserial PRIMARY KEY,
  conversation_id text NOT NULL,
  model           text NOT NULL,
  prompt          text NOT NULL,          -- the masked prompt, kept as proof for legal
  input_tokens    int NOT NULL,
  output_tokens   int NOT NULL,
  cost_inr        double precision NOT NULL,
  latency_ms      int NOT NULL,
  ok              boolean NOT NULL,
  created_at      timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS llm_conv ON llm_calls (conversation_id);
-- Added later. ALTER, so that a database from an earlier version keeps working.
-- desk_since: waiting for a person since. call_state: ringing | answered | ended | missed | declined.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS desk_since timestamptz;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS call_state text;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS call_at timestamptz;
-- channel: chat | voice. meta: what we understood, or our English version. external_id: the sender's id.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'chat';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS meta jsonb;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS external_id text;
CREATE UNIQUE INDEX IF NOT EXISTS msg_once ON messages (conversation_id, external_id);
`;

export async function openDb(target: string = config.databaseUrl || config.dataDir): Promise<Db> {
  let db: Db;
  if (/^postgres(ql)?:/.test(target)) {
    const { default: pg } = await import("pg");
    const pool = new pg.Pool({ connectionString: target, max: 10 });
    pool.on("error", () => undefined); // a dropped idle connection is replaced by the pool
    db = { query: async (sql, params) => pool.query(sql, params) as never, close: () => pool.end() };
  } else {
    const { PGlite } = await import("@electric-sql/pglite");
    if (target !== "memory://") mkdirSync(target, { recursive: true });
    const lite = new PGlite(target);
    db = { query: async (sql, params) => lite.query(sql, params) as never, close: () => lite.close() };
  }
  for (const statement of SCHEMA.split(";\n").filter((s) => s.trim())) await db.query(statement);
  return db;
}
