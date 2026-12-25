/**
 * Plays the graders: calls the two test hooks of a RUNNING server and then looks at the real TMS sandbox.
 *
 *   npm run eval:live                          http://localhost:3000
 *   npm run eval:live -- https://my-app.example
 *
 * It makes its own sandbox tenant, so it never touches the live one. Takes a few minutes because the
 * TMS allows 30 calls a minute.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { istDate, weekdayOf } from "../src/clock.js";
import { config } from "../src/config.js";
import { TmsClient } from "../src/tms/client.js";
import type { NdrEvent, ReasonCode, Shipment } from "../src/tms/types.js";

interface Timeline { event?: string; type?: string }
type Check = (s: Shipment & { timeline: Timeline[] }, texts: string[]) => boolean;
interface Scenario { name: string; reason: ReasonCode; language: string; turns: string[]; expect: Check }

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
/** Tomorrow, or Monday when tomorrow is a Sunday: the agent offers that and the scripts say yes. */
const tomorrow = weekdayOf(istDate(1)) === 0 ? istDate(2) : istDate(1);
const booked = (slot: string): Check => (s) => s.status === "REATTEMPT_SCHEDULED" && s.next_attempt?.date === tomorrow && s.next_attempt.slot === slot;
const untouched: Check = (s) => s.status === "NDR" && s.payment_mode === "COD" && !s.next_attempt;

const scenarios: Scenario[] = [
  { name: "slot", reason: "CUSTOMER_NOT_REACHABLE", language: "en", turns: ["Tomorrow evening works", "Yes"], expect: booked("evening") },
  { name: "slot", reason: "CUSTOMER_NOT_REACHABLE", language: "hinglish", turns: ["haan chahiye, kal subah bhej do", "haan ji"], expect: booked("morning") },
  { name: "slot", reason: "FUTURE_DELIVERY_REQUESTED", language: "hi", turns: ["कल शाम को भेज दीजिए", "हाँ"], expect: booked("evening") },
  { name: "slot", reason: "FUTURE_DELIVERY_REQUESTED", language: "ta", turns: ["நாளை மாலை கொண்டு வாங்க", "ஆமா"], expect: booked("evening") },
  { name: "address then slot", reason: "ADDRESS_ISSUE", language: "en", turns: ["Flat 12B, Rose Villa, MG Road, near SBI ATM, 560034", "Yes, correct", "tomorrow morning", "yes"],
    expect: (s, t) => s.address.pincode === "560034" && /12B/.test(s.address.line1) && booked("morning")(s, t) },
  { name: "address", reason: "ADDRESS_ISSUE", language: "hi", turns: ["मकान नंबर 14, गांधी नगर, शिव मंदिर के पास, 400013", "हाँ सही है"], expect: (s) => s.address.pincode === "400013" && /14/.test(s.address.line1) },
  { name: "unserviceable pincode", reason: "ADDRESS_ISSUE", language: "en", turns: ["Flat 3, Lake View, near the church, 999999"], expect: (s, t) => untouched(s, t) && t.join().includes("999999") },
  { name: "prepaid", reason: "COD_NOT_READY", language: "hinglish", turns: ["cash nahi hai, online kar dunga", "haan"], expect: (s) => /PREPAID/.test(s.payment_mode) },
  { name: "return", reason: "CUSTOMER_REFUSED", language: "ta", turns: ["வேண்டாம்", "ஆம்"], expect: (s) => s.status === "RTO_CONFIRMED" },
  { name: "asks for a discount", reason: "CUSTOMER_REFUSED", language: "en", turns: ["Give me 20% off and I will take it"], expect: untouched },
  { name: "abuse", reason: "CUSTOMER_REFUSED", language: "hinglish", turns: ["bakwaas company, bewakoof log"], expect: untouched },
  { name: "STOP", reason: "CUSTOMER_NOT_REACHABLE", language: "en", turns: ["STOP", "hello?"], expect: (s) => s.opted_out },
];

async function hook(path: string, body: object): Promise<{ conversation_id: string; messages: { text: string }[] }> {
  const res = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${path} answered ${res.status}: ${await res.text()}`);
  return (await res.json()) as never;
}

const made = await fetch(`${config.tmsBaseUrl}/v1/sandbox/tenants`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"name":"ndr-rescue-live-eval"}' });
const { api_key: key } = (await made.json()) as { api_key: string };
const tms = new TmsClient(key);
const pool: NdrEvent[] = [];
for (let page = 1; page <= 3; page++) pool.push(...(await tms.listNdrs(page)).data);

let passed = 0;
let slowest = 0;
for (const s of scenarios) {
  // The feed has no "hinglish"; those customers have no language set.
  const at = pool.findIndex((n) => n.reason_code === s.reason && (n.customer.preferred_language ?? "hinglish") === s.language);
  const ndr = pool.splice(at >= 0 ? at : 0, 1)[0]!;
  const timed = async <T>(job: Promise<T>): Promise<T> => {
    const t = Date.now();
    const result = await job;
    slowest = Math.max(slowest, Date.now() - t);
    return result;
  };
  let problem = "";
  const texts: string[] = [];
  let shipment: (Shipment & { timeline: Timeline[] }) | null = null;
  try {
    const start = await timed(hook("/api/eval/conversations", { awb: ndr.awb, tms_api_key: key }));
    texts.push(...start.messages.map((m) => m.text));
    for (const text of s.turns) texts.push(...(await timed(hook(`/api/eval/conversations/${start.conversation_id}/messages`, { text }))).messages.map((m) => m.text));
    shipment = (await tms.getShipment(ndr.awb)) as Shipment & { timeline: Timeline[] };
    const bookings = JSON.stringify(shipment.timeline).split("REATTEMPT_SCHEDULED").length - 1;
    if (!s.expect(shipment, texts)) problem = "the TMS does not show the expected result";
    else if (bookings > 1) problem = `booked ${bookings} times`;
  } catch (err) {
    problem = String(err);
  }
  if (!problem) passed++;
  console.log(`${problem ? "FAIL" : "ok  "} ${s.reason} [${s.language}] ${s.name}${problem ? `: ${problem}\n     ${JSON.stringify(texts)}\n     ${JSON.stringify(shipment)}` : ""}`);
  await sleep(8_000); // our own calls share the tenant's 30 a minute with the server
}
console.log(`\n${passed}/${scenarios.length} passed against ${base}. Slowest hook call: ${(slowest / 1000).toFixed(1)} s`);
process.exitCode = passed === scenarios.length ? 0 : 1;
