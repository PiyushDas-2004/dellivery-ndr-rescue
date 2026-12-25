/** The phone call, and the ready answers it shares with the chat buttons. */
import "./env.js";
import assert from "node:assert/strict";
import { after, beforeEach, describe, test } from "node:test";
import { choices } from "../src/agent/choices.js";
import { newDraft, type Draft } from "../src/agent/state.js";
import { LANGUAGES } from "../src/agent/understanding.js";
import { understand } from "../src/agent/understand.js";
import { Calls } from "../src/agent/voice.js";
import { resolveDay } from "../src/agent/dates.js";
import { freezeClock, now } from "../src/clock.js";
import { config } from "../src/config.js";
import type { ReasonCode } from "../src/tms/types.js";
import { world } from "./setup.js";

const w = await world();
const { tms, agent, repo, tenant } = w;
const calls = new Calls(agent);
const brand = w.brands.get("Plum");
beforeEach(() => freezeClock("2026-12-22T09:00:00+05:30")); // Tuesday
after(() => w.close());

/** A customer who did not answer the message or the reminder. The phone rings now. */
async function ringing(language: string, reason_code: ReasonCode = "CUSTOMER_NOT_REACHABLE") {
  const { awb } = tms.add({ reason_code, customer: { preferred_language: language } });
  const { id } = await w.play(awb, []);
  await agent.onTimer(id, true);
  await agent.onTimer(id, true);
  return { awb, id };
}

describe("every ready answer means what it says, in every language", () => {
  for (const lang of LANGUAGES) {
    const read = async (d: Partial<Draft>, reason: ReasonCode, pick: number) => {
      const draft = { ...newDraft(reason), ...d };
      const list = choices(draft, { reason, brand }, lang);
      const text = list.at(pick)!;
      return (await understand(text, { draft, reason, brand: "Plum", customerName: "Ravi" }, null)).reading;
    };
    test(lang, async () => {
      for (const [i, date] of ["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"].entries()) {
        assert.equal(resolveDay((await read({}, "CUSTOMER_NOT_REACHABLE", i)).day!, null).date, date);
      }
      assert.ok((await read({}, "CUSTOMER_NOT_REACHABLE", -1)).intents.has("refuses_order"));
      assert.ok((await read({}, "COD_NOT_READY", 0)).intents.has("pay_online"));
      for (const [i, slot] of ["morning", "afternoon", "evening"].entries()) {
        assert.equal((await read({ asked: "slot", date: "2026-12-23" }, "CUSTOMER_NOT_REACHABLE", i)).slot, slot);
      }
      assert.deepEqual([...(await read({ asked: "confirm" }, "CUSTOMER_NOT_REACHABLE", 0)).intents], ["confirm_yes"]);
      assert.ok((await read({ asked: "confirm" }, "CUSTOMER_NOT_REACHABLE", 1)).intents.has("confirm_no"));
      const keep = (await read({ asked: "confirm", rto: "x" }, "CUSTOMER_REFUSED", 1)).intents;
      assert.ok(keep.has("confirm_no") || keep.has("wants_delivery"));
      assert.ok(!keep.has("refuses_order"));
      for (const [i, change] of (["change_day", "change_time", "change_address"] as const).entries()) {
        assert.ok((await read({ asked: "change" }, "CUSTOMER_NOT_REACHABLE", i)).intents.has(change), change);
      }
      assert.ok((await read({}, "ADDRESS_ISSUE", 0)).intents.has("address_is_correct"));
      assert.ok((await read({ asked: "address", addressOpen: true, address: { line1: "12 MG Road" } }, "ADDRESS_ISSUE", 0)).intents.has("no_landmark"));
    });
  }
});

describe("the call", () => {
  for (const [language, speech, words] of [["en", "en-IN", /press 1/], ["hinglish", "hi-IN", /1 दबाइए/], ["hi", "hi-IN", /1 दबाइए/], ["ta", "ta-IN", /1 அழுத்துங்கள்/]] as const) {
    test(`${language}: three keys book a slot`, async () => {
      const { awb, id } = await ringing(language);
      let turn = await calls.answer(id);
      assert.equal(turn.speech.lang, speech);
      assert.match(turn.speech.text, words);
      turn = await calls.press(id, 2); // tomorrow
      turn = await calls.press(id, 3); // evening
      assert.deepEqual(tms.written(awb), [], "read back first");
      turn = await calls.press(id, 1); // yes
      assert.ok(turn.ended);
      assert.deepEqual(tms.shipment(awb).next_attempt, { date: "2026-12-23", slot: "evening" });
      const events = (await repo.events(tenant, awb)).map((e) => e.kind);
      for (const kind of ["CALL_STARTED", "CALL_ANSWERED", "CALL_ENDED"]) assert.ok(events.includes(kind), kind);
    });
  }
  test("9 is STOP: no more messages, no more calls", async () => {
    const { awb, id } = await ringing("en");
    await calls.answer(id);
    assert.ok((await calls.press(id, 9)).ended);
    assert.deepEqual(tms.written(awb), ["OPTED_OUT"]);
    await assert.rejects(agent.callCustomer(id, "Fatima"));
  });
  test("0 is a person", async () => {
    const { id } = await ringing("ta");
    await calls.answer(id);
    await calls.press(id, 0);
    assert.equal((await repo.conversation(id))!.ops_reason, "customer_asked_for_person");
  });
  test("an address is never taken on the phone: the agent asks for it in the chat", async () => {
    const { awb, id } = await ringing("hi", "ADDRESS_ISSUE");
    const turn = await calls.answer(id);
    assert.ok(turn.ended);
    assert.match(turn.lines.join(" "), /चैट/);
    await agent.handle(id, "मकान नंबर 14, गांधी नगर, शिव मंदिर के पास, 400058");
    await agent.handle(id, "हाँ");
    assert.deepEqual(tms.written(awb), ["ADDRESS_UPDATED"]);
  });
  test("a wrong key repeats the choices and changes nothing", async () => {
    const { id } = await ringing("en");
    const first = await calls.answer(id);
    assert.deepEqual((await calls.press(id, 8)).keys, first.keys);
  });
  test("not answered or declined: the desk takes over, and nobody calls again", async () => {
    const missed = await ringing("en"), declined = await ringing("en");
    await calls.decline(declined.id);
    freezeClock(new Date(now().getTime() + (config.ringSeconds + 1) * 1000));
    await agent.runTimers();
    for (const { id } of [missed, declined]) assert.equal((await repo.conversation(id))!.ops_reason, "no_reply");
    await assert.rejects(calls.answer(missed.id));
  });
  test("an answer in the chat stops the ringing", async () => {
    const { id } = await ringing("en");
    await agent.handle(id, "tomorrow evening");
    assert.equal(calls.isRinging((await repo.conversation(id))!), false);
  });
  test("no calls at night, and none for brands that do not want them", async () => {
    const { awb } = tms.add({ brand: "Snitch" });
    const { id } = (await agent.start(tenant, awb, "live")).conversation;
    freezeClock("2026-12-22T22:30:00+05:30");
    await assert.rejects(agent.callCustomer(id, "Fatima"), /9:00/);
    freezeClock("2026-12-22T12:00:00+05:30");
    await w.brands.set("Snitch", { ...w.brands.get("Snitch"), voice: false });
    await agent.onTimer(id, true);
    await agent.onTimer(id, true);
    const conv = (await repo.conversation(id))!;
    assert.deepEqual([conv.state, conv.call_state], ["needs_ops", null]);
  });
  test("a chat started through the test hooks can be called at night", async () => {
    const { id } = await w.play(tms.add().awb, []);
    freezeClock("2026-12-22T22:30:00+05:30");
    await agent.callCustomer(id, "Fatima");
    assert.ok(calls.isRinging((await repo.conversation(id))!));
  });
});
