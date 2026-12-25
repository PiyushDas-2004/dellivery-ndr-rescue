/** Dates, addresses and the rule-based reader. */
import "./env.js";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { mergeLine1, parseAddress } from "../src/agent/address.js";
import { bookableDates, resolveDay } from "../src/agent/dates.js";
import { isStop, readWithRules } from "../src/agent/rules.js";
import { fixTypos } from "../src/agent/typos.js";
import { parseWhen } from "../src/agent/when.js";
import { freezeClock } from "../src/clock.js";

beforeEach(() => freezeClock("2026-12-22T09:00:00+05:30")); // Tuesday
afterEach(() => freezeClock(null));

describe("dates", () => {
  test("Sundays are never offered", () => {
    freezeClock("2026-12-25T09:00:00+05:30"); // Friday
    assert.deepEqual(bookableDates(), ["2026-12-25", "2026-12-26", "2026-12-28"]);
    assert.deepEqual(resolveDay({ offset: 2 }, "morning"), { date: "2026-12-28", problem: "sunday" });
  });
  test("a slot that has passed today is not offered, although the TMS would take it", () => {
    freezeClock("2026-12-22T15:30:00+05:30");
    assert.deepEqual(resolveDay({ offset: 0 }, "afternoon"), { date: "2026-12-23", problem: "slot_passed" });
    assert.deepEqual(resolveDay({ offset: 0 }, "evening"), { date: "2026-12-22", problem: null });
  });
  test("more than 3 days ahead becomes the last possible day", () => {
    assert.deepEqual(resolveDay("later", "morning"), { date: "2026-12-25", problem: "too_late" });
    assert.deepEqual(resolveDay({ dayOfMonth: 30 }, "morning"), { date: "2026-12-25", problem: "too_late" });
  });
  test("the day is the day in India, not in UTC", () => {
    freezeClock("2026-12-22T19:30:00Z"); // already 1 am on Wednesday in India
    assert.equal(resolveDay({ offset: 0 }, "morning").date, "2026-12-23");
  });
});

describe("day and time words", () => {
  const cases: [string, unknown, unknown][] = [
    ["tomorrow evening please", { offset: 1 }, "evening"], ["kal subah aa jao", { offset: 1 }, "morning"],
    ["kal nahi, parso shaam ko", { offset: 2 }, "evening"], ["कल दोपहर में", { offset: 1 }, "afternoon"],
    ["நாளை மாலை வாங்க", { offset: 1 }, "evening"], ["naalai kaalai", { offset: 1 }, "morning"],
    ["thursday after 5pm", { weekday: 4 }, "evening"],
    ["make it evening instead of morning", null, "evening"], ["I will be out tomorrow", null, null],
    ["I'm busy tomorrow, come friday morning", { weekday: 5 }, "morning"], ["salary kal aayegi, parso subah aana", { offset: 2 }, "morning"],
    ["paanch baje aana", null, "evening"], ["as early as possible", "any", null],
    // "kal" is yesterday when the verb says so
    ["main kal ghar pe nahi tha, parso aana", { offset: 2 }, null], ["kal raat ko aaya tha, ab parso subah bhejo", { offset: 2 }, "morning"],
    ["मैं कल घर पर नहीं था, परसों सुबह आना", { offset: 2 }, "morning"], ["I was home at 5pm, no one came", null, null],
    ["monday ko main office me tha, ab wednesday ko bhejo", { weekday: 3 }, null], ["நேத்து வீட்ல இல்ல, நாளை மாலை வாங்க", { offset: 1 }, "evening"],
    // the day after a day that was refused
    ["Not tomorrow. The next day, morning", { offset: 2 }, "morning"], ["நாளைக்கு முடியாது. அடுத்த நாள் காலை வாங்க", { offset: 2 }, "morning"],
    ["parso subah, jaldi bhejo", { offset: 2 }, "morning"], ["tomorrow a.m. please", { offset: 1 }, "morning"],
  ];
  // "noon" is not "no", "matlab" is not "mat", and hours next to a day are not a date.
  cases.push(
    ["tomorrow noon", { offset: 1 }, "afternoon"], ["kal matlab subah", { offset: 1 }, "morning"], ["tomorrow no", null, null],
    ["back on Thursday night, so Friday morning please", { weekday: 5 }, "morning"], ["9 baje office jata hu, to kal 7 ke baad bhejna", { offset: 1 }, "evening"], ["7 din ke baad", { offset: 7 }, null],
    ["not today. tomorrow 10-12", { offset: 1 }, "morning"], ["4-6 friday", { weekday: 5 }, "evening"], ["25-12 morning", { dayOfMonth: 25, month: 12 }, "morning"],
    ["office closes at 5 so anytime after that tomorrow", { offset: 1 }, "evening"], ["out of station till tomorrow night, day after works, first half", { offset: 2 }, "morning"],
  );
  cases.push(
    ["Tomorrow is tough. Next day, in the morning", { offset: 2 }, "morning"], ["Kal toh main free nahi hoon, parso subah try karna", { offset: 2 }, "morning"],
    ["நாளை கொஞ்சம் கஷ்டம். மறுநாள் காலையில", { offset: 2 }, "morning"], ["Naalaiku mudiyadhu, naalaikku appuram morning la vandhunga", { offset: 2 }, "morning"],
    ["Naalaikku 5 mani ku appuram vaanga", { offset: 1 }, "evening"], ["Kal bhej do aaj nahi", { offset: 1 }, null], ["It was hard to find you today, come tomorrow", { offset: 1 }, null],
  );
  for (const [text, day, slot] of cases) test(text, () => assert.deepEqual(parseWhen(text), { day, slot }));
});

describe("no landmark", () => {
  for (const text of ["Koi landmark nahi", "landmark nahi hai", "no landmark", "कोई लैंडमार्क नहीं", "லேண்ட்மார்க் இல்லை", "landmark: none"]) {
    test(text, () => {
      const r = readWithRules(text, { expectingAddress: true });
      assert.equal(r.address.landmark, undefined);
      assert.ok(r.intents.has("no_landmark"));
    });
  }
});

describe("misspelt key words", () => {
  for (const [typed, meant] of [["tommorow evning", "tomorrow evening"], ["cancle", "cancel"], ["saterday mornning", "saturday morning"], ["money monkey deliver", "money monkey deliver"]] as const) {
    test(typed, () => assert.equal(fixTypos(typed), meant));
  }
});

describe("addresses", () => {
  test("house, landmark and pincode are separated from the rest of the message", () => {
    const { parts, rest } = parseAddress("Flat 12B, Rose Villa, MG Road, near SBI ATM, 560034. Come tomorrow", true);
    assert.equal(parts.pincode, "560034");
    assert.match(parts.line1!, /12B/);
    assert.match(parts.landmark!, /SBI ATM/);
    assert.match(rest, /tomorrow/);
    assert.doesNotMatch(rest, /12B|Rose|MG Road|560034/);
  });
  test("the corrected pincode wins", () => assert.equal(parseAddress("it is 400021 not 400013", true).parts.pincode, "400021"));
  test("Devanagari digits work", () => assert.equal(parseAddress("पिनकोड ५६००३४", true).parts.pincode, "560034"));
  test("a plain yes is not an address", () => assert.deepEqual(parseAddress("Haan sahi hai", true).parts, {}));
});

describe("a correction of a part of the address", () => {
  const rose = "Flat 12, Rose Villa, MG Road";
  const cases: [string, string | null][] = [
    ["flat 21", "Flat 21, Rose Villa, MG Road"], ["21", "Flat 21, Rose Villa, MG Road"], ["3rd floor", "Flat 12, Rose Villa, MG Road, 3rd floor"],
    ["Flat 7, Lotus Heights", "Flat 7, Lotus Heights"], ["Rose Garden", null], ["12th main road", null],
  ];
  for (const [piece, line] of cases) test(piece, () => assert.equal(mergeLine1(rose, piece, true), line));
  test("while we still collect the parts, they add up", () => {
    assert.equal(mergeLine1("flat 5, MG Road", "Shanti Nagar", false), "flat 5, MG Road, Shanti Nagar");
    assert.equal(mergeLine1("Rose Villa", "flat 5", false), "flat 5, Rose Villa");
  });
  test("the wrong number is dropped", () => assert.equal(parseAddress("it is flat 21 not 12", true).parts.line1, "flat 21"));
  test("a guard is a person, not a landmark", () => assert.deepEqual(parseAddress("security ke paas chhod do").parts, {}));
});

describe("STOP", () => {
  for (const yes of ["STOP", "stop.", "Stop!!", "please stop messaging me", "unsubscribe", "band karo message", "मैसेज बंद करो", "செய்தி அனுப்ப வேண்டாம்"]) {
    test(`opts out: ${yes}`, () => assert.ok(isStop(yes)));
  }
  for (const no of ["stop wasting my time", "near the bus stop", "Do not stop the delivery", "yes"]) {
    test(`does not opt out: ${no}`, () => assert.ok(!isStop(no)));
  }
});

describe("intents that are easy to mix up", () => {
  test("received, not received, and bought somewhere else", () => {
    for (const text of ["my neighbour already took the parcel", "parcel nethe vandhuduchu", "got my order yesterday"]) assert.ok(intents(text).has("already_received"), text);
    for (const text of ["I have not received the parcel", "have not yet received my order", "the driver took the parcel back"]) assert.ok(!intents(text).has("already_received"), text);
    for (const text of ["dukaan se le liya maine", "கடையிலயே வாங்கிட்டேன்", "bought one from a shop"]) assert.deepEqual([...intents(text)].filter((i) => i !== "confirm_yes"), ["refuses_order"], text);
  });
  const intents = (text: string) => readWithRules(text).intents;
  test("a parcel that did not arrive is not 'I never ordered'", () => assert.ok(!intents("I did not get my order").has("never_ordered")));
  test("'not evening, come in the morning' is not a refusal", () => assert.ok(!intents("மாலை வேண்டாம், காலை வாங்க").has("refuses_order")));
  test("being free is not asking for something free", () => assert.ok(!intents("I am free tomorrow").has("asks_discount_or_refund")));
  test("'not tomorrow' is not a refusal", () => assert.ok(!intents("not tomorrow, day after").has("refuses_order")));
  test("no cash, pay online", () => {
    const i = intents("I did not have cash. Can I pay online?");
    assert.ok(i.has("pay_online") && !i.has("pay_cash"));
  });
  test("call me first is not a wish for a person", () => {
    const i = intents("Call me before you come");
    assert.ok(i.has("call_before_delivery") && !i.has("wants_human"));
  });
});
