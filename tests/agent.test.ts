/** Whole conversations against the fake TMS: the customer's words go in, the TMS state comes out. */
import "./env.js";
import assert from "node:assert/strict";
import { after, beforeEach, describe, test } from "node:test";
import { config } from "../src/config.js";
import { freezeClock, now } from "../src/clock.js";
import type { Fault } from "./fake-tms.js";
import { world } from "./setup.js";

const w = await world();
const { tms, agent, repo, tenant } = w;
const TUESDAY = "2026-12-22T09:00:00+05:30";
const WED = "2026-12-23";
const later = (minutes: number) => freezeClock(new Date(now().getTime() + minutes * 60_000));

beforeEach(() => {
  freezeClock(TUESDAY);
  tms.faults = [];
  tms.lostRate = 0;
});
after(() => w.close());

describe("each failure reason, each language", () => {
  test("not reachable, Hinglish: a new slot, read back before it is booked", async () => {
    const { awb } = tms.add({ customer: { preferred_language: "hinglish" } });
    const { replies, conv } = await w.play(awb, ["Kal shaam ko aa jao"]);
    assert.deepEqual(tms.written(awb), [], "nothing is written before the yes");
    assert.match(replies[1]![0]!, /23 Dec \(kal\), shaam/);
    await agent.handle(conv.id, "Haan");
    assert.deepEqual(tms.shipment(awb).next_attempt, { date: WED, slot: "evening" });
  });
  test("address issue, Hindi: address, pincode check, then a slot", async () => {
    const { awb } = tms.add({ reason_code: "ADDRESS_ISSUE", customer: { preferred_language: "hi" } });
    const { conv } = await w.play(awb, ["मकान नंबर 14, गांधी नगर, शिव मंदिर के पास, 400058", "हाँ सही है", "कल सुबह", "हाँ"]);
    const s = tms.shipment(awb);
    assert.equal(s.address.pincode, "400058");
    assert.match(s.address.line1, /14/);
    assert.deepEqual(s.next_attempt, { date: WED, slot: "morning" });
    assert.equal(conv.state, "resolved");
  });
  test("cash not ready, Tamil: prepaid link, then a slot", async () => {
    const { awb } = tms.add({ reason_code: "COD_NOT_READY", customer: { preferred_language: "ta" } });
    const { replies } = await w.play(awb, ["ஆன்லைனில் செலுத்துகிறேன்", "ஆம்", "நாளை மாலை", "ஆம்"]);
    assert.equal(tms.shipment(awb).payment_mode, "PREPAID_PENDING");
    assert.match(replies[2]!.join(" "), new RegExp(tms.shipment(awb).payment_link!));
    assert.deepEqual(tms.shipment(awb).next_attempt, { date: WED, slot: "evening" });
  });
  test("refused, English: a return only after a clear yes", async () => {
    const { awb } = tms.add({ reason_code: "CUSTOMER_REFUSED" });
    const { conv } = await w.play(awb, ["I don't want it any more"]);
    assert.deepEqual(tms.written(awb), []);
    await agent.handle(conv.id, "Yes, take it back");
    assert.deepEqual(tms.written(awb), ["RTO_CONFIRMED"]);
  });
  test("refused, then changes their mind: the parcel is saved", async () => {
    const { awb } = tms.add({ reason_code: "CUSTOMER_REFUSED" });
    await w.play(awb, ["cancel it", "no wait, bring it tomorrow morning", "yes"]);
    assert.deepEqual(tms.written(awb), ["REATTEMPT_SCHEDULED"]);
  });
});

test("the agent switches to the language the customer writes in", async () => {
  const { awb } = tms.add({ customer: { preferred_language: "en" } });
  const { conv, replies } = await w.play(awb, ["நாளை காலை வாங்க"]);
  assert.equal(conv.language, "ta");
  assert.match(replies[1]![0]!, /[\u0b80-\u0bff]/);
});

describe("never double-book", () => {
  test("a customer who repeats 'yes' gets one booking", async () => {
    const { awb } = tms.add();
    await w.play(awb, ["tomorrow evening", "yes", "yes", "ok tomorrow evening"]);
    assert.deepEqual(tms.written(awb), ["REATTEMPT_SCHEDULED"]);
  });
  test("two messages at the same moment give one booking", async () => {
    const { awb } = tms.add();
    const { id } = await w.play(awb, ["tomorrow evening"]);
    await Promise.all([agent.handle(id, "yes"), agent.handle(id, "yes")]);
    assert.deepEqual(tms.written(awb), ["REATTEMPT_SCHEDULED"]);
  });
  test("every write answer lost: still one booking, and the customer is told", async () => {
    const { awb } = tms.add();
    const { id } = await w.play(awb, ["tomorrow evening"]);
    tms.faults = [{ on: /reattempt/, fault: "lost_drop" }, { on: /reattempt/, fault: "lost_500" }];
    const [reply] = await agent.handle(id, "yes");
    assert.match(reply!, /23 Dec/);
    assert.deepEqual(tms.written(awb), ["REATTEMPT_SCHEDULED"]);
  });
  test("TMS down: the customer hears 'saving', the outbox finishes it with the same key", async () => {
    const { awb } = tms.add();
    const { id } = await w.play(awb, ["tomorrow evening"]);
    tms.requests.length = 0;
    tms.faults = Array.from({ length: 6 }, () => ({ on: /reattempt/, fault: "lost_500" as Fault }));
    await agent.handle(id, "yes");
    assert.equal((await repo.writebacks(tenant, awb))[0]!.status, "pending");
    later(10);
    await agent.drainWritebacks();
    const keys = new Set(tms.requests.filter((r) => r.path.endsWith("reattempt")).map((r) => r.key));
    assert.equal(keys.size, 1);
    assert.deepEqual(tms.written(awb), ["REATTEMPT_SCHEDULED"]);
    assert.match((await repo.messages(id)).at(-1)!.text, /23 Dec/);
  });
  test("'I don't use UPI' gets no payment link", async () => {
    const { awb } = tms.add({ reason_code: "COD_NOT_READY" });
    await w.play(awb, ["can I pay online?", "actually I don't use upi, I will pay cash tomorrow evening", "yes"]);
    assert.deepEqual(tms.written(awb), ["REATTEMPT_SCHEDULED"]);
  });
  test("'No, it is flat 21' changes the number and keeps the rest of the address", async () => {
    const { awb } = tms.add({ reason_code: "ADDRESS_ISSUE" });
    await w.play(awb, ["Flat 12, Rose Villa, MG Road, near SBI ATM, 400013", "no it is flat 21", "yes"]);
    assert.equal(tms.shipment(awb).address.line1, "Flat 21, Rose Villa, MG Road");
  });
  test("TMS down until the slot is over: nothing is booked in the past, the customer is asked again", async () => {
    const { awb } = tms.add();
    const { id } = await w.play(awb, ["tomorrow morning"]);
    tms.faults = Array.from({ length: 6 }, () => ({ on: /reattempt/, fault: "500" as Fault }));
    await agent.handle(id, "yes");
    freezeClock("2026-12-23T18:00:00+05:30");
    await agent.drainWritebacks();
    assert.deepEqual(tms.written(awb), []);
    assert.match((await repo.messages(id)).at(-1)!.text, /already passed.*Which day/s);
    await agent.handle(id, "tomorrow morning");
    await agent.handle(id, "yes");
    assert.deepEqual(tms.shipment(awb).next_attempt, { date: "2026-12-24", slot: "morning" });
  });
  test("TMS down until the slot is over, but the first try had got through: it stays booked", async () => {
    const { awb } = tms.add();
    const { id } = await w.play(awb, ["tomorrow morning"]);
    tms.faults = Array.from({ length: 6 }, () => ({ on: /reattempt/, fault: "lost_500" as Fault }));
    await agent.handle(id, "yes");
    freezeClock("2026-12-23T18:00:00+05:30");
    await agent.drainWritebacks();
    assert.deepEqual(tms.written(awb), ["REATTEMPT_SCHEDULED"]);
    assert.equal((await repo.conversation(id))!.outcome, "reattempt");
  });
  test("somebody else booked meanwhile: the agent does not overwrite it", async () => {
    const { awb } = tms.add();
    const { id } = await w.play(awb, ["tomorrow evening"]);
    Object.assign(tms.shipment(awb), { status: "REATTEMPT_SCHEDULED", next_attempt: { date: "2026-12-24", slot: "morning" } });
    later(20);
    await agent.handle(id, "yes");
    assert.deepEqual(tms.shipment(awb).next_attempt, { date: "2026-12-24", slot: "morning" });
    assert.equal((await repo.conversation(id))!.state, "needs_ops");
  });
  test("one change after booking is fine, a second one goes to the desk", async () => {
    const { awb } = tms.add();
    const { id } = await w.play(awb, ["tomorrow evening", "yes", "sorry, day after tomorrow morning", "yes"]);
    assert.deepEqual(tms.shipment(awb).next_attempt, { date: "2026-12-24", slot: "morning" });
    await agent.handle(id, "make it afternoon");
    assert.equal((await repo.conversation(id))!.state, "needs_ops");
  });
  test("starting twice does not message the customer twice", async () => {
    const { awb } = tms.add();
    const [a, b] = await Promise.all([agent.start(tenant, awb, "live"), agent.start(tenant, awb, "live")]);
    assert.equal(a.conversation.id, b.conversation.id);
    assert.equal((await repo.messages(a.conversation.id)).length, 1);
  });
  test("a shipment that is already solved is not contacted", async () => {
    const { awb } = tms.add();
    tms.shipment(awb).status = "RTO_CONFIRMED";
    assert.deepEqual((await agent.start(tenant, awb, "eval")).sent, []);
  });
});

describe("addresses and dates that cannot work", () => {
  test("an unserviceable pincode is caught before the write", async () => {
    const { awb } = tms.add({ reason_code: "ADDRESS_ISSUE" });
    const { replies } = await w.play(awb, ["Flat 3, Rose Villa, Hill Road, near the church, 999999"]);
    assert.match(replies[1]!.join(" "), /999999/);
    assert.deepEqual(tms.written(awb), []);
  });
  test("three bad pincodes and a person takes over", async () => {
    const { awb } = tms.add({ reason_code: "ADDRESS_ISSUE" });
    const { conv } = await w.play(awb, ["Flat 3, Rose Villa, 999999", "999999", "999999"]);
    assert.equal(conv.ops_reason, "no_valid_pincode");
  });
  test("next week becomes a counter-offer that needs its own yes", async () => {
    const { awb } = tms.add();
    const { replies, conv } = await w.play(awb, ["next week morning"]);
    assert.match(replies[1]!.join(" "), /3 days/);
    assert.deepEqual(tms.written(awb), []);
    await agent.handle(conv.id, "ok yes");
    assert.deepEqual(tms.shipment(awb).next_attempt, { date: "2026-12-25", slot: "morning" });
  });
});

describe("silence, anger, people", () => {
  test("one reminder, one unanswered call, then the desk, and never a second reminder", async () => {
    const { awb } = tms.add();
    const { conversation } = await agent.start(tenant, awb, "eval");
    const texts = async () => (await repo.messages(conversation.id)).length;
    later(config.reminderAfterMin - 1);
    await agent.runTimers();
    assert.equal(await texts(), 1);
    later(2);
    await agent.runTimers();
    assert.equal(await texts(), 2);
    later(config.handoffAfterMin + 1);
    await agent.runTimers();
    assert.equal((await repo.conversation(conversation.id))!.call_state, "ringing");
    later(1);
    await agent.runTimers();
    later(600);
    await agent.runTimers();
    assert.equal(await texts(), 2);
    const conv = (await repo.conversation(conversation.id))!;
    assert.deepEqual([conv.state, conv.ops_reason], ["needs_ops", "no_reply"]);
  });
  test("a late answer brings the agent back", async () => {
    const { awb } = tms.add();
    const { conversation } = await agent.start(tenant, awb, "eval");
    for (let i = 0; i < 3; i++) await agent.onTimer(conversation.id, true); // reminder, call, desk
    assert.equal((await repo.conversation(conversation.id))!.state, "needs_ops");
    await agent.handle(conversation.id, "sorry, tomorrow morning");
    await agent.handle(conversation.id, "yes");
    assert.deepEqual(tms.written(awb), ["REATTEMPT_SCHEDULED"]);
  });
  test("abuse gets one polite goodbye and no return is booked", async () => {
    const { awb } = tms.add();
    const { conv, replies } = await w.play(awb, ["you idiots, get lost", "bloody useless"]);
    assert.equal(conv.state, "closed");
    assert.equal(replies[1]!.length, 1);
    assert.deepEqual(replies[2], []);
    assert.deepEqual(tms.written(awb), []);
  });
  test("while a person has the chat the agent is silent, and takes it back on request", async () => {
    const { awb } = tms.add();
    const { conversation: c } = await agent.start(tenant, awb, "eval");
    await agent.takeOver(c.id, "Fatima");
    assert.deepEqual(await agent.handle(c.id, "tomorrow evening"), []);
    await agent.deskWrite(c.id, "Fatima", { action: "reattempt", payload: { date: WED, slot: "evening" } });
    await agent.deskWrite(c.id, "Fatima", { action: "reattempt", payload: { date: WED, slot: "evening" } });
    assert.deepEqual(tms.written(awb), ["REATTEMPT_SCHEDULED"]);
    assert.equal((await agent.handBack(c.id, "Fatima")).state, "resolved");
  });
  test("a booking by the desk is confirmed to the customer once, in their language", async () => {
    const { awb } = tms.add({ customer: { preferred_language: "hi" } });
    const { conversation: c } = await agent.start(tenant, awb, "eval");
    await agent.takeOver(c.id, "Fatima");
    for (let i = 0; i < 2; i++) await agent.deskWrite(c.id, "Fatima", { action: "reattempt", payload: { date: WED, slot: "evening" } });
    const sent = (await agent.repo.messages(c.id)).slice(1);
    assert.equal(sent.length, 1);
    assert.match(sent[0]!.text, /शाम/);
  });
  test("a late answer from the TMS does not take the case away from the person who has it", async () => {
    const { awb } = tms.add();
    const { conversation: c } = await agent.start(tenant, awb, "eval");
    await agent.takeOver(c.id, "Fatima");
    tms.faults = Array.from({ length: 12 }, () => ({ on: /address/, fault: "lost_500" as Fault }));
    const write = { action: "address", payload: { line1: "14 MG Road", landmark: null, pincode: "400013", city: "Mumbai" } } as const;
    assert.equal((await agent.deskWrite(c.id, "Fatima", write)).status, "pending");
    tms.faults = [];
    later(10);
    await agent.drainWritebacks();
    assert.deepEqual(tms.written(awb), ["ADDRESS_UPDATED"]);
    const after = await agent.load(c.id);
    assert.equal(after.state, "human");
    assert.equal((await agent.repo.messages(c.id)).length, 2);
  });
  test("the desk is held to the same promises and dates", async () => {
    const { awb } = tms.add();
    const { conversation: c } = await agent.start(tenant, awb, "eval");
    await agent.takeOver(c.id, "Fatima");
    await assert.rejects(agent.deskSay(c.id, "Fatima", "We will give you 10% off"));
    await assert.rejects(agent.deskWrite(c.id, "Fatima", { action: "reattempt", payload: { date: "2026-12-27", slot: "morning" } }));
    assert.deepEqual(tms.written(awb), []);
  });
});

describe("what goes wrong around the conversation", () => {
  test("no reminder at night: it waits for the morning", async () => {
    freezeClock("2026-12-22T20:45:00+05:30");
    const { awb } = tms.add();
    const { conversation } = await agent.start(tenant, awb, "eval");
    assert.equal(new Date(conversation.timer_at!).toISOString(), new Date("2026-12-23T09:00:00+05:30").toISOString());
  });
  test("solved by somebody else meanwhile: no reminder, the case closes", async () => {
    const { awb } = tms.add();
    const { conversation: c } = await agent.start(tenant, awb, "eval");
    tms.shipment(awb).status = "REATTEMPT_SCHEDULED";
    later(config.reminderAfterMin + 1);
    await agent.runTimers();
    assert.equal((await repo.messages(c.id)).length, 1);
    assert.equal((await repo.conversation(c.id))!.outcome, "already_handled");
  });
  test("the same message delivered twice is answered once", async () => {
    const { awb } = tms.add();
    const { id } = await w.play(awb, []);
    const first = await agent.handle(id, "tomorrow evening", "wamid.1");
    assert.equal(first.length, 1);
    assert.deepEqual(await agent.handle(id, "tomorrow evening", "wamid.1"), []);
    assert.equal((await repo.messages(id)).length, 3);
  });
  test("'nobody came': an apology, a mark on the timeline, and a note for the courier", async () => {
    const { awb } = tms.add();
    const { replies } = await w.play(awb, ["Nobody came! Fake remark. Come tomorrow evening", "yes"]);
    assert.match(replies[1]![0]!, /sorry/i);
    assert.ok((await repo.events(tenant, awb)).some((e) => e.kind === "ATTEMPT_DISPUTED" && /Phone switched off/.test(e.detail)));
    assert.match(JSON.stringify((await repo.writebacks(tenant, awb))[0]!.payload), /nobody came.*call before/i);
  });
  test("another phone number and a neighbour reach the courier, not the LLM", async () => {
    const { awb } = tms.add();
    const { replies } = await w.play(awb, ["tomorrow evening, call my wife on 98765 43210, or give it to the neighbour", "yes"]);
    assert.match(replies[1]![0]!, /9876543210.*someone else/);
    assert.match(JSON.stringify((await repo.writebacks(tenant, awb))[0]!.payload), /9876543210.*neighbour/);
  });
  test("'change the time' at the read-back keeps the day and asks only for the time", async () => {
    const { awb } = tms.add();
    const { replies } = await w.play(awb, ["tomorrow evening", "change the time", "morning", "yes"]);
    assert.match(replies[2]![0]!, /23 Dec.*Morning, afternoon or evening/);
    assert.deepEqual(tms.shipment(awb).next_attempt, { date: WED, slot: "morning" });
  });
  test("'I already paid': no second bill, the desk checks it, and the delivery is still booked", async () => {
    const { awb } = tms.add({ reason_code: "COD_NOT_READY" });
    const { id, replies } = await w.play(awb, ["I already paid online, why cash?"]);
    assert.match(replies[1]![0]!, /do not pay again/);
    assert.deepEqual([(await repo.conversation(id))!.state, (await repo.conversation(id))!.ops_reason], ["needs_ops", "says_already_paid"]);
    await agent.handle(id, "tomorrow morning");
    const [done] = await agent.handle(id, "yes");
    assert.doesNotMatch(done!, /₹/, "we do not ask them to keep the cash ready");
    assert.deepEqual(tms.written(awb), ["REATTEMPT_SCHEDULED"], "and no payment link");
    assert.equal((await repo.conversation(id))!.ops_reason, "says_already_paid", "the booking does not take it off the desk's list");
    assert.match(JSON.stringify((await repo.writebacks(tenant, awb))[0]!.payload), /already paid/);
  });
  test("'I paid' after our own link is not a complaint", async () => {
    const { awb } = tms.add({ reason_code: "COD_NOT_READY", customer: { preferred_language: "hinglish" } });
    const { conv } = await w.play(awb, ["online karunga", "haan", "payment ho gaya", "kal subah", "haan"]);
    assert.deepEqual([conv.state, conv.outcome], ["resolved", "reattempt"]);
  });
  test("no day suits them: we ask whether they want it at all, and 'no' still needs a yes", async () => {
    const { awb } = tms.add({ reason_code: "FUTURE_DELIVERY_REQUESTED" });
    const { id, replies } = await w.play(awb, ["after new year", "no, I can't take it before that", "no"]);
    assert.match(replies[2]![0]!, /still want this order/);
    assert.match(replies[3]![0]!, /send it back.*correct/);
    assert.deepEqual(tms.written(awb), []);
    await agent.handle(id, "yes");
    assert.deepEqual(tms.written(awb), ["RTO_CONFIRMED"]);
  });
  test("'which address do you have?' gets the address, and 'that is correct' settles it", async () => {
    const { awb } = tms.add({ reason_code: "ADDRESS_ISSUE" });
    const { replies } = await w.play(awb, ["what address do you have?", "yes that is correct"]);
    assert.ok(replies[1]![0]!.includes(tms.shipment(awb).address.line1));
    assert.match(replies[2]![0]!, /Which day/);
  });
  test("saying hello is not a failure to understand", async () => {
    const { awb } = tms.add();
    const { conv } = await w.play(awb, ["hello", "hi", "good morning", "नमस्ते"]);
    assert.deepEqual([conv.state, conv.draft.slot], ["active", null]);
  });
  test("what we understood is stored with the message, so a wrong booking can be explained", async () => {
    const { awb } = tms.add();
    const { id } = await w.play(awb, ["kal ghar pe nahi tha, parso shaam ko aana"]);
    const [, customer, reply] = await repo.messages(id);
    assert.deepEqual([customer!.meta!.understood!.date, customer!.meta!.understood!.slot], ["2026-12-24", "evening"]);
    assert.match(reply!.meta!.english!, /Thu 24 Dec/);
  });
});

test("a chat saved by an older version of the code goes on after an update", async () => {
  const { awb } = tms.add();
  const { id } = await w.play(awb, ["tomorrow evening"]);
  await w.db.query("UPDATE conversations SET draft = draft - 'notes' - 'unclear' WHERE id=$1", [id]);
  await agent.handle(id, "yes");
  assert.deepEqual(tms.written(awb), ["REATTEMPT_SCHEDULED"]);
});

test("the timeline shows the whole story in order", async () => {
  const { awb } = tms.add();
  await w.play(awb, ["tomorrow evening", "yes"]);
  assert.deepEqual((await repo.events(tenant, awb)).map((e) => e.kind),
    ["DELIVERY_FAILED", "AGENT_MESSAGE", "CUSTOMER_MESSAGE", "AGENT_MESSAGE", "CUSTOMER_MESSAGE", "REATTEMPT_SCHEDULED", "AGENT_MESSAGE"]);
});

test("brand settings limit what the agent may do", async () => {
  await w.brands.set("Plum", { ...w.brands.get("Plum"), actions: ["reattempt"] });
  const { awb } = tms.add({ reason_code: "CUSTOMER_REFUSED" });
  const { conv } = await w.play(awb, ["cancel it"]);
  assert.equal(conv.ops_reason, "brand_does_not_allow_return");
  assert.deepEqual(tms.written(awb), []);
});
