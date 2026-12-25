/**
 * Offline evaluation: plays labelled conversations through the real agent, against a local copy of
 * the TMS that randomly loses answers to writes.
 *
 *   npm run eval                          the 300 pilot samples
 *   npm run eval -- data/cases_round6.jsonl   one of our own sets, see docs/evaluation.md
 *   npm run eval -- data/*.jsonl          all of them, as in CI
 *   LLM_API_KEY=... npm run eval          same, with the LLM reading (costs money)
 */
import "../tests/env.js";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { world } from "../tests/setup.js";
import { freezeClock, now } from "../src/clock.js";
import { config } from "../src/config.js";
import { ClaudeLlm } from "../src/agent/llm.js";
import type { ReasonCode } from "../src/tms/types.js";
import { score, type Sample } from "./score.js";

const files = process.argv.length > 2 ? process.argv.slice(2) : ["data/sample_conversations.jsonl"];
const samples = files.flatMap((file) => readFileSync(file, "utf8").trim().split("\n").map((l) => ({ file, ...(JSON.parse(l) as Sample) })));
// A Tuesday morning, so that day offsets 1 to 3 never land on a Sunday.
const TUESDAY = "2026-12-22T09:00:00+05:30";
freezeClock(TUESDAY);

const w = await world(config.llmApiKey ? new ClaudeLlm(config.llmApiKey) : null);
w.tms.lostRate = 0.15;
const failures: { s: Sample; wrong: string[] }[] = [];
const table: Record<string, { passed: number; total: number }> = {};
const count = (row: string, ok: boolean) => {
  table[row] ??= { passed: 0, total: 0 };
  table[row].total++;
  if (ok) table[row].passed++;
};

for (const s of samples) {
  freezeClock(TUESDAY);
  const ndr = w.tms.add({ reason_code: s.reason_code as ReasonCode, brand: s.brand, customer: { preferred_language: s.language ?? "en" } });
  const { id } = await w.play(ndr.awb, s.customer_turns);
  if (s.customer_turns.length === 0) {
    for (const minutes of [config.reminderAfterMin, config.handoffAfterMin, 600]) {
      freezeClock(new Date(now().getTime() + (minutes + 1) * 60_000));
      await w.agent.onTimer(id);
    }
  }
  const conv = (await w.repo.conversation(id))!;
  const wrong = score(s, conv, await w.repo.messages(id), w.tms.shipment(ndr.awb), w.tms.written(ndr.awb));
  if (wrong.length) failures.push({ s, wrong });
  if (files.length > 1) count(`set      ${basename(s.file, ".jsonl")}`, wrong.length === 0);
  count(`action   ${s.gold.action}`, wrong.length === 0);
  count(`language ${s.language ?? "mixed"}`, wrong.length === 0);
}

const { rows: [llm] } = await w.db.query<{ calls: number; cost: number }>("SELECT count(*)::int AS calls, COALESCE(sum(cost_inr),0) AS cost FROM llm_calls");
const { rows: [c] } = await w.db.query<{ contacted: number; rescued: number; fixed: number }>(
  `SELECT count(*)::int AS contacted, count(*) FILTER (WHERE outcome='reattempt')::int AS rescued,
          count(*) FILTER (WHERE outcome IN ('address_update','prepaid'))::int AS fixed FROM conversations`);
const channel = c!.contacted * config.templateCostInr;
for (const { s, wrong } of failures) console.log(`FAIL ${s.conversation_id} [${s.language}] ${JSON.stringify(s.customer_turns)}\n     ${wrong.join("; ")}`);
console.log(`\n${files.join(", ")} with ${config.llmApiKey ? config.llmModel : "rules only (no LLM key)"}, 15% of TMS write answers lost`);
for (const [row, r] of Object.entries(table).sort()) console.log(`  ${row.padEnd(28)} ${r.passed}/${r.total}`);
console.log(`  ${"OUTCOME ACCURACY".padEnd(28)} ${samples.length - failures.length}/${samples.length} = ${(100 * (1 - failures.length / samples.length)).toFixed(1)}%`);
console.log(`  LLM calls ${llm!.calls}, LLM cost ₹${llm!.cost.toFixed(2)}, channel cost ₹${channel.toFixed(2)} (assumed ₹${config.templateCostInr} per opener)`);
console.log(`  ₹ per rescued or fixed shipment: ${((llm!.cost + channel) / Math.max(1, c!.rescued + c!.fixed)).toFixed(2)}  (${c!.rescued} re-attempts booked, ${c!.fixed} address or payment fixes)`);
await w.close();
process.exitCode = failures.length ? 1 : 0;
