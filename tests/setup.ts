import "./env.js";
import { Agent } from "../src/agent/agent.js";
import type { Llm } from "../src/agent/llm.js";
import { Brands } from "../src/brands.js";
import { config } from "../src/config.js";
import { openDb } from "../src/db.js";
import { Repo } from "../src/repo.js";
import { FakeTms } from "./fake-tms.js";

/** A complete agent on an in-memory database and the fake TMS. */
export async function world(llm: Llm | null = null) {
  const tms = await new FakeTms().listen();
  config.tmsBaseUrl = tms.url;
  const db = await openDb("memory://");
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
