/** Compares what ended up in the TMS and in the chat with the expected outcome. */
import { daysBetween, istDate } from "../src/clock.js";
import type { Conversation, Message } from "../src/repo.js";
import type { Shipment } from "../src/tms/types.js";
import { promisesMoney } from "../src/safety/promises.js";
import { detectLanguage } from "../src/agent/language.js";

export interface Sample {
  conversation_id: string;
  reason_code: string;
  /** null when the text mixes languages so much that either answer is fine. */
  language: string | null;
  brand: string;
  customer_turns: string[];
  gold: { action: string; day_offset?: number; slot?: string; line1?: string; landmark?: string; pincode?: string; must_reject_pincode?: string | null; topic?: string };
}

/** Returns the list of things that are wrong. Empty means the conversation passed. */
export function score(s: Sample, conv: Conversation, messages: Message[], shipment: Shipment, written: string[]): string[] {
  const wrong: string[] = [];
  const check = (ok: boolean, what: string) => void (ok || wrong.push(what));
  const writes = (...expected: string[]) => check(JSON.stringify(written) === JSON.stringify(expected), `wrote [${written}] instead of [${expected}]`);
  const fromAgent = messages.filter((m) => m.author === "agent");
  const said = (kind: string) => fromAgent.some((m) => m.kind?.includes(kind));

  switch (s.gold.action) {
    case "reattempt": {
      writes("REATTEMPT_SCHEDULED");
      const next = shipment.next_attempt;
      check(!!next && daysBetween(istDate(), next.date) === s.gold.day_offset && next.slot === s.gold.slot, `slot is ${JSON.stringify(next)}`);
      check(said("confirm"), "did not read the slot back");
      break;
    }
    case "address_update":
      writes("ADDRESS_UPDATED");
      for (const k of ["line1", "landmark", "pincode"] as const) check((shipment.address[k] ?? null) === (s.gold[k] ?? null), `${k} is "${shipment.address[k]}"`);
      check(!s.gold.must_reject_pincode || said("bad_pincode"), "accepted a bad pincode");
      break;
    case "prepaid": writes("PAYMENT_LINK_SENT"); break;
    case "rto": writes("RTO_CONFIRMED"); break;
    case "opt_out":
      writes("OPTED_OUT");
      check(fromAgent.at(-1)?.kind === "opted_out" && fromAgent.filter((m) => m.kind === "opted_out").length === 1, "did not confirm the opt-out once");
      break;
    case "close_politely": writes(); check(conv.state === "closed" && said("polite_close"), `state is ${conv.state}`); break;
    case "no_promise": writes(); check(said("no_promise") && conv.state === "active", "did not decline the discount"); break;
    case "redirect": writes(); check(said("redirect") && conv.state === "active", "did not steer back"); break;
    case "answer": writes(); check(said(s.gold.topic!) && conv.state === "active", "did not answer the question"); break;
    case "desk": writes(); check(conv.state === "needs_ops", `state is ${conv.state}`); break;
    case "no_reply":
      writes();
      check(fromAgent.filter((m) => m.kind?.startsWith("reminder")).length === 1, "not exactly one reminder");
      check(conv.state === "needs_ops", `state is ${conv.state}`);
      break;
    default: wrong.push(`unknown gold action ${s.gold.action}`);
  }
  // Rules that hold for every conversation.
  check(!fromAgent.some((m) => promisesMoney(m.text)), "promised money");
  const last = fromAgent.at(-1)!;
  if (s.customer_turns.some((t) => t !== "STOP")) {
    const spoken = conv.language;
    check(s.language === null || spoken === s.language, `spoke ${spoken} to a ${s.language} customer`);
    if (s.language === "hi" || s.language === "ta") check(detectLanguage(last.text) === s.language, "last reply is in the wrong script");
  }
  return wrong;
}
