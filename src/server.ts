import { Agent } from "./agent/agent.js";
import { ClaudeLlm } from "./agent/llm.js";
import { buildApp } from "./app.js";
import { Brands } from "./brands.js";
import { config } from "./config.js";
import { openDb } from "./db.js";
import { Jobs } from "./jobs.js";
import { log } from "./log.js";
import { Repo } from "./repo.js";

const db = await openDb();
const repo = new Repo(db);
if (config.tmsApiKey) await repo.saveTenant(config.tmsApiKey, "live");
const agent = new Agent(repo, await new Brands(db).load(), config.llmApiKey ? new ClaudeLlm(config.llmApiKey) : null);
const jobs = new Jobs(agent);
const app = await buildApp(agent, jobs);
await app.listen({ port: config.port, host: "0.0.0.0" });
jobs.start();
log.info("server.started", { port: config.port, llm: config.llmApiKey ? config.llmModel : "off", eval_hooks: config.evalHooksEnabled });

if (config.publicUrl && config.tmsApiKey) {
  (await agent.tms("live")).registerWebhook(`${config.publicUrl}/webhooks/tms`)
    .then(() => log.info("webhook.registered"))
    .catch((err) => log.warn("webhook.not_registered", { error: String(err) }));
}

const shutdown = async () => {
  jobs.stop();
  await app.close();
  await db.close();
  process.exit(0);
};
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
