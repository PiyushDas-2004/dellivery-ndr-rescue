/** The HTTP surface: the graders' hooks, the customer chat, the webhook, polling and the console. */
import "./env.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, beforeEach, describe, test } from "node:test";
import { INTENTS } from "../src/agent/understanding.js";
import { buildApp } from "../src/app.js";
import { freezeClock } from "../src/clock.js";
import { config } from "../src/config.js";
import { Jobs } from "../src/jobs.js";
import { findAwb } from "../src/routes/webhook.js";
import { world } from "./setup.js";

const w = await world();
config.tmsApiKey = "live-key";
await w.repo.saveTenant("live-key", "live");
const jobs = new Jobs(w.agent);
const app = await buildApp(w.agent, jobs);
const call = async (method: "GET" | "POST" | "PUT", url: string, payload?: object) => {
  const res = await app.inject({ method, url, ...(payload ? { payload } : {}) });
  return { status: res.statusCode, body: res.json() };
};
beforeEach(() => freezeClock("2026-12-22T09:00:00+05:30"));
after(async () => {
  await app.close();
  await w.close();
});

describe("eval hooks", () => {
  test("have exactly the shape the brief asks for", async () => {
    const { awb } = w.tms.add();
    const start = await call("POST", "/api/eval/conversations", { awb, tms_api_key: "grader-key" });
    assert.equal(start.status, 200);
    assert.deepEqual(Object.keys(start.body).sort(), ["conversation_id", "messages"]);
    assert.deepEqual(Object.keys(start.body.messages[0]), ["text"]);

    const url = `/api/eval/conversations/${start.body.conversation_id}/messages`;
    assert.deepEqual(Object.keys((await call("POST", url, { text: "tomorrow evening" })).body), ["messages"]);
    w.tms.faults = [{ on: /reattempt/, fault: "lost_drop" }];
    await call("POST", url, { text: "yes" });
    assert.deepEqual(w.tms.written(awb), ["REATTEMPT_SCHEDULED"], "written once, before the hook answers");
  });
  test("say clearly what is wrong", async () => {
    assert.equal((await call("POST", "/api/eval/conversations", { awb: "NOPE", tms_api_key: "grader-key" })).status, 404);
    assert.equal((await call("POST", "/api/eval/conversations", { awb: "X" })).status, 400);
    assert.equal((await call("POST", "/api/eval/conversations/unknown/messages", { text: "hi" })).status, 404);
  });
  test("cannot reach live conversations", async () => {
    const { awb } = w.tms.add();
    const { conversation } = await w.agent.start("live", awb, "live");
    assert.equal((await call("POST", `/api/eval/conversations/${conversation.id}/messages`, { text: "STOP" })).status, 404);
  });
});

test("the customer's chat shows the chat and nothing internal", async () => {
  const { awb } = w.tms.add();
  const { conversation } = await w.agent.start("live", awb, "live");
  await call("POST", `/api/chat/${conversation.id}/messages`, { text: "tomorrow evening" });
  const { body } = await call("GET", `/api/chat/${conversation.id}`);
  assert.deepEqual(body.messages.map((m: { author: string }) => m.author), ["agent", "customer", "agent"]);
  assert.doesNotMatch(JSON.stringify(body), /phone|draft|tenant|api_key/);
});

test("a phone call works over HTTP: answer, press keys, booked", async () => {
  const { awb } = w.tms.add();
  const { conversation: { id } } = await w.agent.start("live", awb, "live");
  await call("POST", `/api/console/conversations/${id}/call`, { name: "Fatima" });
  assert.equal((await call("GET", `/api/chat/${id}`)).body.ringing, true);
  let turn = (await call("POST", `/api/chat/${id}/call`, { do: "answer" })).body;
  const press = async (label: RegExp) => {
    const { key } = turn.keys.find((k: { label: string }) => label.test(k.label));
    turn = (await call("POST", `/api/chat/${id}/call`, { do: "press", key })).body;
  };
  await press(/tomorrow/);
  await press(/evening/i);
  await press(/^yes/i);
  assert.equal(turn.ended, true);
  assert.deepEqual(w.tms.shipment(awb).next_attempt, { date: "2026-12-23", slot: "evening" });
});

describe("new NDRs", () => {
  test("polling finds NDRs appended to the last page and stores each one once", async () => {
    for (let i = 0; i < 60; i++) w.tms.add({ brand: "Lenskart Lite" });
    await jobs.poll();
    const { awb } = w.tms.add({ brand: "Lenskart Lite" });
    assert.equal(await jobs.poll(), 1);
    assert.equal(await jobs.poll(), 0);
    assert.ok(await w.repo.ndrByAwb("live", awb));
  });
  test("the webhook is only a hint: data comes from the TMS, a fake AWB does nothing", async () => {
    const { awb } = w.tms.add();
    await call("POST", "/webhooks/tms", { event: "ndr.created", data: { awb, customer: { name: "Attacker" } } });
    await call("POST", "/webhooks/tms", { awb: "DLVFAKE999" });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal((await w.repo.ndrByAwb("live", awb))!.customer.name, "Ravi Kumar");
    assert.equal(await w.repo.ndrByAwb("live", "DLVFAKE999"), null);
  });
  test("odd webhook bodies are ignored", () => {
    for (const body of [null, "x", 5, {}, { awb: 7 }, { awb: "'; DROP TABLE" }]) assert.equal(findAwb(body), null);
  });
  test("outreach contacts pilot brands only", async () => {
    const pilot = w.tms.add({ brand: "Plum" }), other = w.tms.add({ brand: "Lenskart Lite" });
    await jobs.poll();
    while (await jobs.outreach());
    assert.ok(await w.repo.latestForAwb("live", pilot.awb));
    assert.equal(await w.repo.latestForAwb("live", other.awb), null);
  });
});

describe("console", () => {
  test("takeover, reply, booking, hand back, and the numbers follow", async () => {
    const { awb } = w.tms.add({ brand: "Wakefit" });
    await w.agent.start("live", awb, "live").then(({ conversation: c }) => call("POST", `/api/console/conversations/${c.id}/takeover`, { name: "Fatima" }));
    const id = (await w.repo.latestForAwb("live", awb))!.id;
    const before = (await call("GET", "/api/console/summary")).body.metrics.rescued;
    assert.equal((await call("POST", `/api/console/conversations/${id}/messages`, { name: "Fatima", text: "Free delivery for you!" })).status, 409);
    assert.equal((await call("POST", `/api/console/conversations/${id}/write`, { name: "Fatima", action: "reattempt", date: "2026-12-23", slot: "morning" })).body.status, "succeeded");
    await call("POST", `/api/console/conversations/${id}/handback`, { name: "Fatima" });
    const { metrics } = (await call("GET", "/api/console/summary")).body;
    assert.equal(metrics.rescued, before + 1);
    assert.ok(metrics.contacted_in_time > 0 && metrics.contacted_in_time <= metrics.contacted);
    const detail = (await call("GET", `/api/console/shipments/live/${awb}`)).body;
    assert.equal(detail.conversation.state, "resolved");
    assert.ok(detail.timeline.some((e: { actor: string; kind: string }) => e.actor === "desk:Fatima" && e.kind === "REATTEMPT_SCHEDULED"));
  });
  test("every filter works", async () => {
    for (const q of ["state=not_contacted", "state=done", "reason=ADDRESS_ISSUE", "brand=Wakefit", "language=en", "source=live", "source=eval", "q=Ravi", "q=DLVT&page=2"]) {
      const { status, body } = await call("GET", `/api/console/shipments?${q}`);
      assert.equal(status, 200, q);
      assert.ok(Array.isArray(body.rows), q);
    }
    const { rows } = (await call("GET", "/api/console/shipments?brand=Wakefit&state=done")).body;
    assert.ok(rows.length > 0 && rows.every((r: { brand: string; state: string }) => r.brand === "Wakefit" && r.state === "resolved"));
  });
  test("each queue shows as many rows as its count says", async () => {
    const { counts, total } = (await call("GET", "/api/console/shipments")).body;
    assert.equal(Object.values(counts as Record<string, number>).reduce((a, b) => a + b, 0), total);
    for (const state of ["needs_ops", "human", "active", "done", "not_contacted"]) {
      const { rows, total } = (await call("GET", `/api/console/shipments?state=${state}`)).body;
      assert.equal(total, counts[state] ?? 0, state);
      assert.equal(rows.length, Math.min(50, total), state);
    }
  });
  test("insights put every contacted shipment in one column", async () => {
    const { reasons, attempts } = (await call("GET", "/api/console/insights")).body;
    const { contacted } = (await call("GET", "/api/console/summary")).body.metrics;
    type Row = { contacted: number; rescued: number; returned: number; closed: number; desk: number };
    for (const rows of [reasons, attempts] as Row[][]) {
      assert.equal(rows.reduce((n, r) => n + r.contacted, 0), contacted);
      assert.ok(rows.every((r) => r.rescued + r.returned + r.closed + r.desk <= r.contacted));
    }
  });
  test("every page is there, with headers that keep other sites and scripts out", async () => {
    for (const url of ["/", "/console.js", "/insights.js", "/labels.js", "/ui.js", "/style.css", "/chat.html", "/chat.js", "/call.js", "/chat.css", "/favicon.svg"]) {
      const res = await app.inject({ url });
      assert.equal(res.statusCode, 200, url);
      assert.match(String(res.headers["content-security-policy"]), /default-src 'self'/, url);
    }
  });
  test("the password covers the console page and its API, however the URL is written", async () => {
    config.consolePassword = "secret";
    const locked = await buildApp(w.agent, jobs);
    config.consolePassword = "";
    const get = async (url: string, password?: string) => (await locked.inject({ url,
      headers: password ? { authorization: `Basic ${Buffer.from(`desk:${password}`).toString("base64")}` } : {} })).statusCode;
    for (const url of ["/", "/api/console/summary", "/api/%63onsole/summary", "/api/console/summary?source=live"]) assert.equal(await get(url), 401, url);
    assert.equal(await get("/api/console/summary", "wrong"), 401);
    assert.equal(await get("/api/console/summary", "secret"), 200);
    assert.equal(await get("/chat.html"), 200, "customers need no password");
    for (const url of ["/.env", "/../.env", "/%2e%2e/.env", "/..%2f.env", "/index.html/../../package.json"]) assert.equal(await get(url), 404, url);
    await locked.close();
  });
  test("the summary never contains an API key", async () => {
    assert.doesNotMatch(JSON.stringify((await call("GET", "/api/console/summary")).body), /live-key|grader-key/);
  });
});

test("everything the agent can understand or hand over has a name on the screen", async () => {
  const labels = await import(new URL("../public/labels.js", import.meta.url).href);
  assert.deepEqual(INTENTS.filter((i) => !labels.INTENTS[i]), []);
  const source = ["policy", "agent"].map((f) => readFileSync(new URL(`../src/agent/${f}.ts`, import.meta.url), "utf8")).join();
  const reasons = [...source.matchAll(/(?:toDesk\("\w+", |giveToDesk\(conv, |opsReason: )"(\w+)"/g)].map((m) => m[1]!);
  assert.ok(reasons.length > 12);
  assert.deepEqual(reasons.filter((r) => !labels.WHY_DESK[r]), []);
});
