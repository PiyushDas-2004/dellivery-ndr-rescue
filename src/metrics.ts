/** The numbers Ritu asked for, and what lies behind them. Definitions are in docs/discovery.md. */
import { config } from "./config.js";
import type { Db } from "./db.js";

export async function metrics(db: Db, source: string | null) {
  const params = source ? [source] : [];
  const where = source ? "AND source = $1" : "";
  const { rows: [c] } = await db.query<Record<string, number | null>>(
    `SELECT count(*)::int AS contacted,
            count(*) FILTER (WHERE seen_at <= in_time)::int AS new_ndrs, -- the backlog of the first import can never be on time
            count(*) FILTER (WHERE seen_at <= in_time AND contacted_at <= in_time)::int AS contacted_in_time,
            count(*) FILTER (WHERE resolved_at IS NOT NULL)::int AS resolved,
            count(*) FILTER (WHERE outcome = 'reattempt')::int AS rescued,
            count(*) FILTER (WHERE outcome IN ('address_update','prepaid'))::int AS fixed_no_slot,
            count(*) FILTER (WHERE outcome = 'rto')::int AS returned,
            count(*) FILTER (WHERE outcome = 'opt_out')::int AS opted_out,
            count(*) FILTER (WHERE state = 'needs_ops')::int AS needs_desk,
            count(*) FILTER (WHERE state = 'human')::int AS with_desk,
            count(*) FILTER (WHERE state = 'active')::int AS active,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = conversations.id AND m.author='customer'))::int AS replied,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM resolved_at - contacted_at)) FILTER (WHERE resolved_at IS NOT NULL) AS median_resolve_sec
     FROM conversations JOIN (SELECT tenant_id AS tenant, ndr_id AS ndr, seen_at, attempted_at + interval '30 minutes' AS in_time FROM ndrs) n
       ON n.tenant = conversations.tenant_id AND n.ndr = conversations.ndr_id
     WHERE contacted_at IS NOT NULL ${where}`, params);
  const { rows: [l] } = await db.query<{ calls: number; failed: number; cost: number }>(
    `SELECT count(*)::int AS calls, count(*) FILTER (WHERE NOT ok)::int AS failed, COALESCE(sum(cost_inr),0) AS cost
     FROM llm_calls l JOIN conversations ON conversations.id = l.conversation_id WHERE true ${where}`, params);
  const { rows: [w] } = await db.query<{ pending: number; failed: number }>(
    `SELECT count(*) FILTER (WHERE w.status='pending')::int AS pending, count(*) FILTER (WHERE w.status='failed')::int AS failed
     FROM writebacks w JOIN conversations ON conversations.id = w.conversation_id WHERE true ${where}`, params);
  const contacted = c!.contacted ?? 0;
  const rescued = c!.rescued ?? 0;
  const channelCost = contacted * config.templateCostInr;
  return {
    ...c, contacted, rescued,
    rescued_pct: contacted ? (100 * rescued) / contacted : null,
    llm_calls: l!.calls, llm_failed: l!.failed, llm_cost_inr: l!.cost, channel_cost_inr: channelCost,
    cost_per_rescue_inr: rescued ? (l!.cost + channelCost) / rescued : null,
    writes_pending: w!.pending, writes_failed: w!.failed,
  };
}

/** Where conversations end, per group. Every contacted shipment is in exactly one column. */
const OUTCOMES = `count(*)::int AS contacted,
  count(*) FILTER (WHERE outcome = 'reattempt')::int AS rescued,
  count(*) FILTER (WHERE outcome = 'rto')::int AS returned,
  count(*) FILTER (WHERE outcome IN ('opt_out','closed_politely'))::int AS closed,
  count(*) FILTER (WHERE COALESCE(outcome,'') NOT IN ('reattempt','rto','opt_out','closed_politely') AND state IN ('needs_ops','human'))::int AS desk`;

export async function insights(db: Db, source: string | null) {
  const params = source ? [source] : [];
  const where = `c.contacted_at IS NOT NULL ${source ? "AND c.source = $1" : ""}`;
  const all = async <T>(sql: string) => (await db.query<T>(sql, params)).rows;
  const by = (column: string) => all(`SELECT ${column} AS name, ${OUTCOMES} FROM conversations c WHERE ${where} GROUP BY 1 ORDER BY 2 DESC, 1`);
  const [reasons, languages, brands, attempts, disputes, desk, [calls]] = await Promise.all([
    by("reason_code"), by("language"), by("brand"),
    by("(SELECT CASE WHEN (n.data->>'attempt_no')::int = 1 THEN '1' ELSE '2' END FROM ndrs n WHERE n.tenant_id=c.tenant_id AND n.ndr_id=c.ndr_id)"),
    // "Nobody came": the courier's remark against the customer's word. This is what Ritu takes to the couriers.
    all(`SELECT n.data->>'courier_remark' AS remark, count(DISTINCT c.id)::int AS disputed
         FROM conversations c JOIN ndrs n ON n.tenant_id=c.tenant_id AND n.ndr_id=c.ndr_id
         JOIN events e ON e.conversation_id=c.id AND e.kind='ATTEMPT_DISPUTED' WHERE ${where} GROUP BY 1 ORDER BY 2 DESC, 1`),
    all(`SELECT e.detail AS reason, count(DISTINCT c.id)::int AS n FROM conversations c JOIN events e ON e.conversation_id=c.id AND e.kind='HANDED_TO_DESK'
         WHERE ${where} GROUP BY 1 ORDER BY 2 DESC, 1`),
    all<{ placed: number; answered: number; rescued: number }>(
      `SELECT count(*) FILTER (WHERE call_at IS NOT NULL)::int AS placed, count(*) FILTER (WHERE call_state IN ('answered','ended'))::int AS answered,
              count(*) FILTER (WHERE call_state IN ('answered','ended') AND outcome='reattempt')::int AS rescued FROM conversations c WHERE ${where}`),
  ]);
  return { reasons, languages, brands, disputes, desk, calls, attempts, rto_cost_inr: config.rtoCostInr };
}
