import "./env.js";
import pg from "pg";
import { Agent } from "../src/agent/agent.js";
import type { Llm } from "../src/agent/llm.js";
import { Brands } from "../src/brands.js";
import { config } from "../src/config.js";
import { openDb, type Db } from "../src/db.js";
import { Repo } from "../src/repo.js";
import { FakeTms } from "./fake-tms.js";

/**
 * An empty database per test: embedded by default. With TEST_DATABASE_URL a real Postgres server,
 * which is what production uses. GitHub runs the tests both ways.
 */
async function emptyDb(): Promise<Db> {
  const server = process.env.TEST_DATABASE_URL;
  if (!server) return openDb("memory://");
  const name = `test_${crypto.randomUUID().replaceAll("-", "")}`;
  const admin = new pg.Client({ connectionString: server });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const url = new URL(server);
  url.pathname = `/${name}`;
  return openDb(url.href);
}

/** A complete agent on an empty database and the fake TMS. */
export async function world(llm: Llm | null = null) {
  const tms = await new FakeTms().listen();
  config.tmsBaseUrl = tms.url;
  const db = await emptyDb();
  const repo = new Repo(db);
  const brands = await new Brands(db).load();
  const agent = new Agent(repo, brands, llm);
  const tenant = await repo.saveTenant(`key-${crypto.randomUUID()}`);
  return {
    tms, db, repo, brands, agent, tenant,
    /** Starts a conversation and plays the customer's lines. Returns all agent texts per turn. */
    async play(awb: string, turns: string[]) {
      const { conversation, sent } = await agent.start(tenant, awb, "eval");
      const replies: string[][] = [sent];
      for (const turn of turns) replies.push(await agent.handle(conversation.id, turn));
      return { id: conversation.id, replies, conv: (await repo.conversation(conversation.id))! };
    },
    async close() {
      tms.close();
      await db.close();
    },
  };
}
