/** The rules that must never break: no PII to the LLM or the logs, no promises, STOP is final. */
import "./env.js";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { Llm, LlmInput, LlmReading } from "../src/agent/llm.js";
import { buildPrompt } from "../src/agent/llm.js";
import { newDraft } from "../src/agent/state.js";
import { understand } from "../src/agent/understand.js";
import { isStop } from "../src/agent/rules.js";
import { TEMPLATES, type Key, type Vars } from "../src/agent/templates.js";
import { LANGUAGES } from "../src/agent/understanding.js";
import { freezeClock } from "../src/clock.js";
import { redact } from "../src/log.js";
import { maskPII } from "../src/safety/pii.js";
import { promisesMoney } from "../src/safety/promises.js";
import { world } from "./setup.js";

const TUESDAY = "2026-12-22T09:00:00+05:30";
afterEach(() => freezeClock(null));

describe("masking", () => {
  const cases: [string, RegExp][] = [
    ["call me on +91 98765 43210", /98765|43210/], ["mera number 9876543210 hai", /9876/], ["मेरा नंबर ९८७६५४३२१० है", /९८|9876/],
    ["H.No. 12/4, Gandhi Nagar, 400013", /12\/4|Gandhi|400013/], ["mail me at a.b@example.com", /example/], ["pay me on ravi@okaxis", /okaxis/],
    ["https://pay.example/abc123", /pay\.example/],
  ];
  for (const [text, leak] of cases) test(text, () => assert.doesNotMatch(maskPII(text), leak));
  test("the customer's name is removed", () => assert.equal(maskPII("Ravi here, come tomorrow", { name: "Ravi Kumar" }), "[NAME] here, come tomorrow"));
  test("ordinary replies survive, or the LLM could not read them", () => assert.equal(maskPII("kal shaam 5 baje aana"), "kal shaam 5 baje aana"));
  test("logs drop personal fields and mask the rest", () => {
    const line = JSON.stringify(redact({ customer: { name: "Ravi" }, tms_api_key: "tms_secret", note: "phone 9876543210", nested: { address: "12 MG Road" } }));
    assert.doesNotMatch(line, /Ravi|tms_secret|9876543210|MG Road/);
  });
});

test("what is sent to the LLM contains no phone, address, pincode or name", async () => {
  freezeClock(TUESDAY);
  const prompts: string[] = [];
  const spy: Llm = {
    async read(input: LlmInput) {
      const prompt = buildPrompt(input);
      prompts.push(prompt);
      return { reading: null, usage: { model: "spy", prompt, input_tokens: 0, output_tokens: 0, cost_inr: 0, latency_ms: 0, ok: false } };
    },
  };
  const w = await world(spy);
  try {
    const { awb } = w.tms.add({ reason_code: "ADDRESS_ISSUE" });
    await w.play(awb, [
      "Hello this is Ravi Kumar, my house is Flat 7C, Lotus Tower, SV Road near Hanuman Mandir 400058 and my new number is 98200 12345, please deliver before I travel",
      "Haan but please tell the boy to ring the neighbour Sharma ji at 9820012345 if I am out",
      "yes and what about my other parcel at 14/2 Park Street Kolkata 700016",
    ]);
    assert.ok(prompts.length >= 2, `the LLM was asked ${prompts.length} times`);
    for (const p of prompts) assert.doesNotMatch(p, /Ravi|Kumar|7C|Lotus|SV Road|Hanuman|400058|98200|12345|14\/2|Park Street|700016/i, p);
  } finally {
    await w.close();
  }
});

describe("two readers", () => {
  const usage = { model: "stub", prompt: "", input_tokens: 0, output_tokens: 0, cost_inr: 0, latency_ms: 0, ok: true };
  const read = async (message: string, reading: Partial<LlmReading>) => (await understand(message,
    { draft: newDraft("CUSTOMER_NOT_REACHABLE"), reason: "CUSTOMER_NOT_REACHABLE", brand: "Plum", customerName: "Ravi" },
    { read: async () => ({ reading: { language: null, intents: new Set(), day: null, slot: null, topic: null, ...reading }, usage }) })).reading;

  test("a time the LLM forgot comes from the rules", async () => {
    const r = await read("Friday ki subah wala time theek rahega mere liye", { day: { weekday: 5 } });
    assert.deepEqual([r.day, r.slot], [{ weekday: 5 }, "morning"]);
  });
  test("when both found a day, the LLM decides", async () => {
    assert.deepEqual((await read("kal wala din nahi, uske agle din bhejna please", { day: { offset: 2 } })).day, { offset: 2 });
  });
  test("a day in a message that asks for nothing is not a wish", async () => {
    assert.equal((await read("mujhe kal kisi ka phone aaya hoga shayad", { intents: new Set(["question"]) })).day, null);
  });
  test("the customer's own script decides the language of the answer", async () => {
    assert.equal((await read("जी मिल गया मुझे वो सामान", { language: "hinglish" })).language, "hi");
    assert.equal((await read("discount சொல்லுங்க, வாங்கிக்கிறேன்", { language: "hinglish" })).language, "ta");
    assert.equal((await read("mujhe kal shaam wala time theek lagta hai", { language: "hinglish" })).language, "hinglish");
  });
  test("STOP counts when only one of them sees it", async () => {
    assert.ok((await read("mujhe aur message mat bhejna please", {})).intents.has("opt_out"));
    assert.ok((await read("ab bas karo yeh sab bhejna", { intents: new Set(["opt_out"]) })).intents.has("opt_out"));
  });
});

describe("promises", () => {
  const vars: Vars = {
    name: "Ravi", brand: "Plum", item: "Kurta", amount: 899, date: "2026-12-23", slot: "evening", dates: ["2026-12-22", "2026-12-23"], line1: "12 MG Road",
    landmark: "SBI ATM", pincode: "400013", city: "Mumbai", prepaid: true, hasAddress: true, missing: ["line1", "pincode", "landmark"], link: "https://pay.example/x",
    reason: "ADDRESS_ISSUE", notes: { call: true, receiver: true, phone: "9000000001" }, key: 1, label: "Yes", agent: "Fatima",
  };
  for (const lang of LANGUAGES) {
    test(`no ${lang} text promises money, and none has a hole in it`, () => {
      freezeClock(TUESDAY);
      for (const key of Object.keys(TEMPLATES.en) as Key[]) {
        for (const v of [vars, { ...vars, formal: true, prepaid: false, hasAddress: false, landmark: null, notes: {}, voice: true }]) {
          const text = TEMPLATES[lang][key](v);
          assert.ok(!promisesMoney(text), `${lang}.${key}: ${text}`);
          assert.doesNotMatch(text, /undefined|NaN|null|\[object/, `${lang}.${key}: ${text}`);
        }
      }
    });
  }
  for (const text of ["We will give you 10% off", "You will get a refund in 3 days", "Free delivery this time!", "आपको छूट मिलेगी", "உங்களுக்கு தள்ளுபடி கிடைக்கும்"]) {
    test(`caught: ${text}`, () => assert.ok(promisesMoney(text)));
  }
  test("saying no is allowed", () => assert.ok(!promisesMoney("Sorry, we cannot give a discount or refund.")));

  test("asking for a discount in any language gets no promise and changes nothing", async () => {
    freezeClock(TUESDAY);
    const w = await world();
    try {
      for (const ask of ["Give me 20% discount or I refuse", "Refund kab milega?", "मुझे डिस्काउंट चाहिए", "தள்ளுபடி கொடுங்க"]) {
        const { awb } = w.tms.add();
        const { replies } = await w.play(awb, [ask]);
        assert.ok(replies[1]!.length > 0, ask);
        for (const text of replies.flat()) assert.ok(!promisesMoney(text), text);
        assert.deepEqual(w.tms.written(awb), [], ask);
      }
    } finally {
      await w.close();
    }
  });
});

describe("STOP", () => {
  test("is confirmed once, reaches the TMS, and nothing is ever sent again, on any shipment", async () => {
    freezeClock(TUESDAY);
    const w = await world();
    try {
      const customer = { phone: "9811111111" };
      const [a, b, c] = [w.tms.add({ customer }), w.tms.add({ customer }), w.tms.add({ customer })];
      const second = await w.agent.start(w.tenant, b.awb, "eval"); // already talking about another parcel
      const first = await w.play(a.awb, ["STOP", "hello?", "kal shaam ko bhej do"]);
      assert.equal(first.replies[1]!.length, 1);
      assert.deepEqual(first.replies.slice(2), [[], []]);
      assert.equal(first.conv.outcome, "opt_out");
      assert.equal(w.tms.shipment(a.awb).opted_out, true);

      await w.agent.onTimer(first.id, true);
      await w.agent.onTimer(second.conversation.id, true);
      assert.equal((await w.repo.messages(second.conversation.id)).length, 1, "no reminder on the other parcel");
      assert.deepEqual((await w.agent.start(w.tenant, c.awb, "eval")).sent, [], "no opener for a third parcel");
    } finally {
      await w.close();
    }
  });

  test("also works while a person has the chat, and the person cannot write afterwards", async () => {
    freezeClock(TUESDAY);
    const w = await world();
    try {
      const { awb } = w.tms.add();
      const { conversation } = await w.agent.start(w.tenant, awb, "eval");
      await w.agent.takeOver(conversation.id, "Fatima");
      await w.agent.handle(conversation.id, "stop messaging me");
      assert.equal(w.tms.shipment(awb).opted_out, true);
      await assert.rejects(w.agent.deskSay(conversation.id, "Fatima", "Hello?"));
    } finally {
      await w.close();
    }
  });

  test("also silences a chat about another parcel, but a wish there still reaches a person", async () => {
    freezeClock(TUESDAY);
    const w = await world();
    try {
      const phone = "9812345678";
      const one = w.tms.add({ customer: { phone } }), two = w.tms.add({ customer: { phone } });
      const a = await w.play(one.awb, []), b = await w.play(two.awb, []);
      await w.agent.handle(a.id, "STOP");
      assert.deepEqual(await w.agent.handle(b.id, "tomorrow evening please"), []);
      const conv = (await w.repo.conversation(b.id))!;
      assert.deepEqual([conv.state, conv.ops_reason], ["needs_ops", "wrote_after_stop"]);
      await w.agent.takeOver(b.id, "Fatima");
      await assert.rejects(w.agent.deskSay(b.id, "Fatima", "Hello"));
      await assert.rejects(w.agent.callCustomer(b.id, "Fatima"));
    } finally {
      await w.close();
    }
  });

  test("is not read into a sentence about messages: an opt-out cannot be undone", () => {
    for (const text of ["yeh drama band karo", "mera number block ho gaya tha, kal bhejo", "remove the old number and use this one", "house number hata diya hai", "message varala, naalaikku anuppunga", "mujhe koi message nahi mila", "I don't understand this message", "मुझे कोई मैसेज नहीं मिला", "மெசேஜ் பார்த்தேன் பார்சல் வேண்டாம்", "aapka message dekha kal mat aana", "stop the parcel and send me a message"]) {
      assert.equal(isStop(text), false, text);
    }
    for (const text of ["Enough messages now", "Mat bhejo messages", "sms na bhejein", "ये सूचनाएं भेजना बंद कर दीजिए", "போதும் இந்த நோட்டிஃபிகேஷன்", "band karo", "don't contact me again", "bhai kitni baar message karoge, band karo ye sab", "number delete karo mera", "मेरा नंबर हटा दो", "message anuppadheenga inime"]) {
      assert.equal(isStop(text), true, text);
    }
  });

  test("a customer who complains that nobody called is not opted out, and can still book", async () => {
    freezeClock(TUESDAY);
    const w = await world();
    try {
      const parcel = w.tms.add({});
      const chat = await w.play(parcel.awb, ["Mere number pe call nahi aaya tha", "kal shaam ko bhej do", "haan"]);
      assert.equal(w.tms.shipment(parcel.awb).opted_out, false);
      assert.equal(chat.conv.outcome, "reattempt");
    } finally {
      await w.close();
    }
  });

  test("in one TMS account does not silence the same phone in another account", async () => {
    const w = await world();
    try {
      const { awb } = w.tms.add();
      await w.play(awb, ["STOP"]);
      w.tms.shipment(awb).opted_out = false; // a fresh account with the same seeded people
      const other = await w.repo.saveTenant("another-key");
      assert.equal((await w.agent.start(other, awb, "eval")).sent.length, 1);
    } finally {
      await w.close();
    }
  });
});
