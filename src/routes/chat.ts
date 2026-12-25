/** The WhatsApp-style customer chat and the phone call. The link holds a random conversation id, the only key. */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { NotFound, type Agent } from "../agent/agent.js";
import { Calls } from "../agent/voice.js";

const Message = z.object({ text: z.string().trim().min(1).max(2000), id: z.string().max(64).optional() });
const CallAction = z.discriminatedUnion("do", [
  z.object({ do: z.enum(["answer", "decline", "hang_up"]) }),
  z.object({ do: z.literal("press"), key: z.number().int().min(0).max(9) }),
]);

export function chatRoutes(app: FastifyInstance, agent: Agent): void {
  const calls = new Calls(agent);
  type Id = { Params: { id: string } };
  const load = async (id: string) => {
    const conv = await agent.repo.conversation(id);
    if (!conv) throw new NotFound("This chat does not exist.");
    return conv;
  };
  app.get<Id>("/api/chat/:id", async (req) => {
    const conv = await load(req.params.id);
    const messages = await agent.repo.messages(conv.id);
    return {
      brand: conv.brand, language: conv.language, opted_out: conv.outcome === "opt_out", with_person: conv.state === "human", ringing: calls.isRinging(conv),
      choices: agent.choices(conv),
      messages: messages.map((m) => ({ id: m.id, author: m.author, text: m.text, channel: m.channel, at: m.created_at })),
    };
  });
  app.post<Id>("/api/chat/:id/messages", async (req) => {
    const { text, id } = Message.parse(req.body);
    const conv = await load(req.params.id);
    if (conv.call_state === "answered") await calls.hangUp(conv.id); // back to typing
    await agent.handle(conv.id, text, id);
    return { ok: true };
  });
  app.post<Id>("/api/chat/:id/call", async (req) => {
    const action = CallAction.parse(req.body);
    const { id } = await load(req.params.id);
    if (action.do === "answer") return calls.answer(id);
    if (action.do === "press") return calls.press(id, action.key);
    await (action.do === "decline" ? calls.decline(id) : calls.hangUp(id));
    return { ok: true };
  });
}
