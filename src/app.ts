/** Builds the HTTP app. Separate from server.ts so tests can use it without a port. */
import { readFileSync } from "node:fs";
import Fastify, { type FastifyInstance } from "fastify";
import { ZodError } from "zod";
import { NotAllowed, NotFound, type Agent } from "./agent/agent.js";
import { config } from "./config.js";
import type { Jobs } from "./jobs.js";
import { log } from "./log.js";
import { chatRoutes } from "./routes/chat.js";
import { consoleRoutes } from "./routes/console.js";
import { evalRoutes } from "./routes/eval.js";
import { webhookRoutes } from "./routes/webhook.js";
import { Simulator } from "./simulator.js";
import { TmsError } from "./tms/client.js";

const PAGES = [
  ["/", "index.html", "text/html"], ["/chat.html", "chat.html", "text/html"], ["/favicon.svg", "favicon.svg", "image/svg+xml"],
  ["/style.css", "style.css", "text/css"], ["/chat.css", "chat.css", "text/css"],
  ...["ui.js", "labels.js", "console.js", "insights.js", "chat.js", "call.js"].map((file) => [`/${file}`, file, "text/javascript"] as const),
] as const;

/** Only our own files may run or load. The chat link is a secret, so it is never passed on as a referrer. */
const SECURITY_HEADERS = {
  "content-security-policy": "default-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'",
  "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
};

export async function buildApp(agent: Agent, jobs: Jobs): Promise<FastifyInstance> {
  // Fastify's own logger would print URLs and bodies. We use our masked one instead.
  const app = Fastify({ logger: false, bodyLimit: 64 * 1024 });
  app.addHook("onSend", async (_req, reply) => void reply.headers(SECURITY_HEADERS));

  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    const answer = (status: number, message: string) => reply.code(status).send({ error: message });
    if (err instanceof ZodError) return answer(400, err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
    if (err instanceof NotFound) return answer(404, err.message);
    if (err instanceof NotAllowed) return answer(409, err.message);
    if (err instanceof TmsError) {
      log.warn("request.tms_error", { route: req.routeOptions.url, status: err.status, code: err.code });
      if (err.status === 401 || err.status === 403) return answer(401, "The TMS did not accept this API key.");
      return answer(err.status === 404 ? 404 : 502, `The TMS did not answer (${err.code}). Please try again.`);
    }
    if (err.statusCode && err.statusCode < 500) return answer(err.statusCode, err.message);
    log.error("request.failed", { route: req.routeOptions.url, error: err });
    return answer(500, "Something went wrong on our side.");
  });

  app.get("/healthz", async () => {
    await agent.repo.db.query("SELECT 1");
    return { ok: true, eval_hooks: config.evalHooksEnabled, llm: !!config.llmApiKey };
  });
  consoleRoutes(app, agent, jobs, new Simulator(agent));
  chatRoutes(app, agent);
  webhookRoutes(app, jobs);
  if (config.evalHooksEnabled) evalRoutes(app, agent);
  // The pages. A fixed list, so no URL can ever reach another file.
  for (const [url, file, type] of PAGES) {
    const body = readFileSync(new URL(`../public/${file}`, import.meta.url));
    app.get(url, (_req, reply) => reply.type(`${type}; charset=utf-8`).header("cache-control", "no-cache").send(body));
  }
  return app;
}
