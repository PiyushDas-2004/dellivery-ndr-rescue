/** API behind the ops console. */
import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { NotAllowed, NotFound, type Agent } from "../agent/agent.js";
import { BrandConfig } from "../brands.js";
import { bookableDates, openSlots } from "../agent/dates.js";
import { cityForPincode } from "../agent/address.js";
import { config } from "../config.js";
import type { Jobs } from "../jobs.js";
import { insights, metrics } from "../metrics.js";
import type { Key } from "../agent/templates.js";
import type { Write } from "../tms/types.js";
import type { Simulator } from "../simulator.js";

const LIVE = "live";
const PAGE = 50;
const Name = z.string().trim().min(1).max(40);
const Slot = z.enum(["morning", "afternoon", "evening"]);
/** Ready sentences for the desk. They go out in the customer's language, whoever is at the desk. */
const DESK_SENTENCES = ["desk_hello", "desk_checking", "desk_address", "ask_slot", "desk_else"] as const satisfies readonly Key[];
const DeskWrite = z.discriminatedUnion("action", [
  z.object({ action: z.literal("reattempt"), date: z.string().regex(/^\d{4}-\d\d-\d\d$/), slot: Slot }),
  z.object({ action: z.literal("address"), line1: z.string().trim().min(3).max(200), landmark: z.string().trim().max(100).optional(), pincode: z.string().regex(/^[1-9]\d{5}$/) }),
  z.object({ action: z.literal("payment-mode") }),
  z.object({ action: z.literal("rto"), reason: z.string().trim().min(3).max(200) }),
]);
const Filters = z.object({
  state: z.enum(["needs_ops", "human", "active", "done", "not_contacted"]).optional(),
  reason: z.string().max(40).optional(), brand: z.string().max(60).optional(), language: z.string().max(10).optional(),
  source: z.enum(["live", "eval", "simulated"]).optional(), q: z.string().trim().max(60).optional(), page: z.coerce.number().int().min(1).default(1),
});
const SandboxNdr = z.object({
  reason_code: z.enum(["CUSTOMER_NOT_REACHABLE", "ADDRESS_ISSUE", "FUTURE_DELIVERY_REQUESTED", "CUSTOMER_REFUSED", "COD_NOT_READY"]),
  language: z.enum(["en", "hinglish", "hi", "ta"]), customer_name: Name,
});

export function consoleRoutes(app: FastifyInstance, agent: Agent, jobs: Jobs, simulator: Simulator): void {
  const { repo } = agent;
  type Id = { Params: { id: string } };

  if (config.consolePassword) {
    const wanted = Buffer.from(`desk:${config.consolePassword}`);
    app.addHook("onRequest", async (req, reply) => {
      // The matched route, not the raw URL: "/api/%63onsole" reaches the same route.
      const route = req.routeOptions.url ?? "";
      if (route !== "/" && !route.startsWith("/api/console")) return;
      const given = Buffer.from((req.headers.authorization ?? "").replace(/^Basic /, ""), "base64");
      if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
        return reply.code(401).header("www-authenticate", 'Basic realm="NDR desk"').send({ error: "Log in first" });
      }
    });
  }

  app.get<{ Querystring: { source?: string } }>("/api/console/summary", async (req) => {
    const source = Filters.shape.source.parse(req.query.source || undefined) ?? null;
    return {
      metrics: await metrics(repo.db, source),
      feed: { ...jobs.status, configured: !!config.tmsApiKey, contacted_today: await jobs.contactedToday(), daily_cap: config.outreachDailyCap },
      llm: { enabled: !!config.llmApiKey, model: config.llmModel },
      simulator: simulator.status,
      brands: Object.keys(agent.brands.all()),
    };
  });

  app.get<{ Querystring: { source?: string } }>("/api/console/insights", (req) =>
    insights(repo.db, Filters.shape.source.parse(req.query.source || undefined) ?? null));

  /** Every NDR with its latest conversation. First the ones that wait for a person: those who wrote to us, then the silent ones, longest wait on top. */
  app.get("/api/console/shipments", async (req) => {
    const f = Filters.parse(Object.fromEntries(Object.entries(req.query as Record<string, string>).filter(([, v]) => v !== "")));
    const params: unknown[] = [];
    const where: string[] = [];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replaceAll("?", `$${params.length}`));
    };
    if (f.reason) add("n.reason_code = ?", f.reason);
    if (f.brand) add("n.brand = ?", f.brand);
    if (f.language) add("c.language = ?", f.language);
    if (f.source === "live") add("COALESCE(c.source, 'live') = ?", "live");
    else if (f.source) add("c.source = ?", f.source);
    if (f.q) add("(n.awb ILIKE ? OR n.data->'customer'->>'name' ILIKE ?)", `%${f.q}%`);
    const from = `FROM ndrs n LEFT JOIN LATERAL (
        SELECT * FROM conversations WHERE tenant_id=n.tenant_id AND ndr_id=n.ndr_id ORDER BY created_at DESC LIMIT 1) c ON true
      WHERE ${where.join(" AND ") || "true"}`;
    // One queue per state, each with its count under the same filters.
    const queue = "CASE WHEN c.state IN ('resolved','closed') THEN 'done' WHEN c.state IS NOT NULL THEN c.state WHEN n.tms_status='open' THEN 'not_contacted' ELSE 'other' END";
    const { rows: queues } = await repo.db.query<{ name: string; n: number }>(`SELECT ${queue} AS name, count(*)::int AS n ${from} GROUP BY 1`, params);
    const counts = Object.fromEntries(queues.map((q) => [q.name, q.n]));
    const total = f.state ? counts[f.state] ?? 0 : queues.reduce((sum, q) => sum + q.n, 0);
    const { rows } = await repo.db.query(
      `SELECT n.tenant_id, n.awb, n.brand, n.reason_code, n.attempted_at, n.tms_status, n.data->'customer'->>'name' AS customer,
              c.id, c.state, c.outcome, c.ops_reason, c.language, c.source, c.agent_name, c.updated_at, c.desk_since, c.call_state
       ${from} ${f.state ? `AND ${queue} = '${f.state}'` : ""}
       ORDER BY (c.state='needs_ops') DESC NULLS LAST, (c.state='needs_ops' AND c.ops_reason='no_reply'), c.desk_since ASC NULLS LAST, (c.state='human') DESC NULLS LAST, c.updated_at DESC NULLS LAST, n.attempted_at DESC
       LIMIT ${PAGE} OFFSET ${(f.page - 1) * PAGE}`, params);
    return { rows, counts, total, page: f.page, pages: Math.max(1, Math.ceil(total / PAGE)) };
  });

  app.get<{ Params: { tenant: string; awb: string } }>("/api/console/shipments/:tenant/:awb", async (req) => {
    const { tenant, awb } = req.params;
    const ndr = await repo.ndrByAwb(tenant, awb);
    if (!ndr) throw new NotFound(`No shipment ${awb}`);
    const conversation = await repo.latestForAwb(tenant, awb);
    const { rows: prompts } = conversation
      ? await repo.db.query("SELECT prompt, model, input_tokens, output_tokens, cost_inr, latency_ms, ok, created_at FROM llm_calls WHERE conversation_id=$1 ORDER BY id", [conversation.id])
      : { rows: [] };
    return {
      ndr, conversation, slots: bookableDates().flatMap((date) => openSlots(date).map((slot) => ({ date, slot }))),
      sentences: conversation ? DESK_SENTENCES.map((key) => ({ key, english: agent.text(conversation, ndr, [{ key }], "en"), text: agent.text(conversation, ndr, [{ key }]) })) : [],
      messages: conversation ? await repo.messages(conversation.id) : [],
      timeline: await repo.events(tenant, awb),
      writebacks: await repo.writebacks(tenant, awb),
      prompts,
    };
  });

  app.post<{ Params: { awb: string } }>("/api/console/shipments/:awb/start", async (req) => {
    const { conversation } = await agent.start(LIVE, req.params.awb, "live");
    return { id: conversation.id };
  });

  app.post<Id>("/api/console/conversations/:id/takeover", async (req) => {
    await agent.takeOver(req.params.id, Name.parse((req.body as { name: string })?.name));
    return { ok: true };
  });
  app.post<Id>("/api/console/conversations/:id/handback", async (req) => {
    await agent.handBack(req.params.id, Name.parse((req.body as { name: string })?.name));
    return { ok: true };
  });
  app.post<Id>("/api/console/conversations/:id/messages", async (req) => {
    const { name, text, sentence } = z.object({ name: Name, text: z.string().trim().min(1).max(2000).optional(), sentence: z.enum(DESK_SENTENCES).optional() })
      .refine((b) => !!b.text !== !!b.sentence, "Send either text or sentence").parse(req.body);
    await agent.deskSay(req.params.id, name, sentence ? { key: sentence } : text!);
    return { ok: true };
  });
  app.post<Id>("/api/console/conversations/:id/write", async (req) => {
    const name = Name.parse((req.body as { name: string })?.name);
    const w = DeskWrite.parse(req.body);
    const conv = await repo.conversation(req.params.id);
    if (!conv) throw new NotFound("No such conversation");
    let write: Write;
    if (w.action === "reattempt") write = { action: w.action, payload: { date: w.date, slot: w.slot } };
    else if (w.action === "rto") write = { action: w.action, payload: { reason: w.reason } };
    else if (w.action === "payment-mode") write = { action: w.action, payload: { mode: "prepaid" } };
    else {
      const ndr = (await repo.ndrByAwb(conv.tenant_id, conv.awb))!;
      write = { action: "address", payload: { line1: w.line1, landmark: w.landmark || null, pincode: w.pincode, city: cityForPincode(w.pincode) ?? ndr.address.city } };
    }
    return agent.deskWrite(conv.id, name, write);
  });
  app.post<Id>("/api/console/conversations/:id/call", async (req) => {
    await agent.callCustomer(req.params.id, Name.parse((req.body as { name: string })?.name));
    return { ok: true };
  });
  /** Runs the next timer now: the reminder, then the call, then the hand-off. For demos. */
  app.post<Id>("/api/console/conversations/:id/skip-wait", async (req) => {
    await agent.onTimer(req.params.id, true);
    return { ok: true };
  });

  app.get("/api/console/brands", async () => agent.brands.all());
  app.put<{ Params: { brand: string } }>("/api/console/brands/:brand", async (req) => {
    if (!agent.brands.all()[req.params.brand]) throw new NotFound("Unknown brand");
    await agent.brands.set(req.params.brand, BrandConfig.parse(req.body));
    return { ok: true };
  });

  app.post("/api/console/sandbox/ndr", async (req) => {
    if (!config.tmsApiKey) throw new NotAllowed("TMS_API_KEY is not set on this server.");
    const ndr = await (await agent.tms(LIVE)).createSandboxNdr(SandboxNdr.parse(req.body));
    const { conversation } = await agent.start(LIVE, ndr.awb, "live");
    return { awb: ndr.awb, id: conversation.id };
  });
  app.post("/api/console/simulate", async () => {
    if (!config.tmsApiKey) throw new NotAllowed("TMS_API_KEY is not set on this server.");
    return { started: simulator.start() };
  });
}
