/** Test hooks for the automated graders. Only registered when EVAL_HOOKS_ENABLED=true. */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Agent } from "../agent/agent.js";
import { NotFound } from "../agent/agent.js";

const Start = z.object({ awb: z.string().trim().min(1).max(64), tms_api_key: z.string().trim().min(1).max(200) });
const Message = z.object({ text: z.string().trim().min(1).max(4000) });
const asMessages = (texts: string[]) => ({ messages: texts.map((text) => ({ text })) });

export function evalRoutes(app: FastifyInstance, agent: Agent): void {
  app.post("/api/eval/conversations", async (req) => {
    const { awb, tms_api_key } = Start.parse(req.body);
    const tenant = await agent.repo.saveTenant(tms_api_key);
    const { conversation, sent } = await agent.start(tenant, awb, "eval");
    return { conversation_id: conversation.id, ...asMessages(sent) };
  });

  app.post<{ Params: { id: string } }>("/api/eval/conversations/:id/messages", async (req) => {
    const { text } = Message.parse(req.body);
    const conversation = await agent.repo.conversation(req.params.id);
    if (conversation?.source !== "eval") throw new NotFound(`No conversation ${req.params.id}`);
    return asMessages(await agent.handle(conversation.id, text));
  });
}
