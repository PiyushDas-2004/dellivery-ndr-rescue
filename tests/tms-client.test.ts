import "./env.js";
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { freezeClock, istDate } from "../src/clock.js";
import { TmsClient, TmsError } from "../src/tms/client.js";
import { RateLimiter } from "../src/tms/limiter.js";
import type { Write } from "../src/tms/types.js";
import { FakeTms, type Fault } from "./fake-tms.js";

freezeClock("2026-12-22T09:00:00+05:30"); // Tuesday
const tms = await new FakeTms().listen();
let client: TmsClient;
const book: Write = { action: "reattempt", payload: { date: "2026-12-23", slot: "evening" } };

beforeEach(() => {
  client = new TmsClient("key", tms.url);
  tms.faults = [];
  tms.requests.length = 0;
});
after(() => tms.close());

for (const fault of ["lost_500", "lost_drop", "lost_hang"] as Fault[]) {
  test(`a write whose answer is lost (${fault}) is retried with the same key and applied once`, async () => {
    const { awb } = tms.add();
    tms.faults = [{ on: /reattempt/, fault }, { on: /reattempt/, fault }];
    const shipment = await client.write(awb, book, "key-1-" + awb);
    assert.equal(shipment.status, "REATTEMPT_SCHEDULED");
    assert.deepEqual(tms.written(awb), ["REATTEMPT_SCHEDULED"]);
    assert.equal(tms.requests.length, 3);
    assert.equal(new Set(tms.requests.map((r) => r.key)).size, 1);
  });
}

test("reads are retried after a 500 and after a 429, which waits for Retry-After", async () => {
  const { awb } = tms.add();
  tms.faults = [{ on: /GET/, fault: "500" }, { on: /GET/, fault: "429" }];
  const started = Date.now();
  assert.equal((await client.getShipment(awb)).status, "NDR");
  assert.ok(Date.now() - started >= 1000, "waited at least the Retry-After second");
});

test("a 4xx is final: no retry, and the caller sees the code", async () => {
  const { awb } = tms.add();
  const sunday: Write = { action: "reattempt", payload: { date: "2026-12-27", slot: "morning" } };
  await assert.rejects(client.write(awb, sunday, "k"), (e: TmsError) => e.status === 422 && !e.retryable);
  assert.equal(tms.requests.length, 1);
});

test("it gives up when the TMS stays down, and says the write may have happened", async () => {
  const { awb } = tms.add();
  tms.faults = Array.from({ length: 6 }, () => ({ on: /reattempt/, fault: "500" as Fault }));
  await assert.rejects(client.write(awb, book, "k2"), (e: TmsError) => e.retryable);
});

test("a reused key with another body returns the old result, and we notice", async () => {
  const { awb } = tms.add();
  await client.write(awb, book, "same");
  await assert.rejects(client.write(awb, { action: "reattempt", payload: { date: istDate(2), slot: "morning" } }, "same"),
    (e: TmsError) => e.code === "NOT_APPLIED");
});

test("pagination follows next_page to the end", async () => {
  for (let i = 0; i < 120; i++) tms.add({ brand: "Paging" });
  const seen = new Set<string>();
  for await (const page of client.allNdrs()) page.data.forEach((n) => seen.add(n.awb));
  assert.equal(seen.size, [...tms.records.values()].filter((r) => r.ndr.status === "open").length);
  assert.ok(seen.size >= 120);
});

test("the background lane leaves room for customers who are waiting", async () => {
  const limiter = new RateLimiter(5, 2);
  const soon = () => Date.now() + 50;
  for (let i = 0; i < 3; i++) await limiter.acquire("background", soon());
  await assert.rejects(limiter.acquire("background", soon()));
  await limiter.acquire("live", soon());
  await limiter.acquire("live", soon());
  await assert.rejects(limiter.acquire("live", soon()));
});
