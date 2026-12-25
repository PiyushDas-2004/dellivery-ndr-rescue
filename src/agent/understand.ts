/** Combines the rules and the LLM into one reading of a customer message. */
import { maskPII } from "../safety/pii.js";
import { isHouseNumber } from "./address.js";
import type { Draft } from "./state.js";
import type { Llm, LlmUsage } from "./llm.js";
import { readWithRules } from "./rules.js";
import type { Understanding } from "./understanding.js";

/** What we tell the LLM we asked. Fixed sentences: the real chat text could contain an address. */
const LAST_QUESTION: Record<Draft["asked"], string> = {
  opener: "Our first message. We asked whether they still want the parcel and when to deliver it.",
  slot: "Which day, and morning, afternoon or evening?",
  keep: "Do you still want this order? If yes, which day and time?",
  address: "Please send the correct address, landmark and pincode.",
  change: "What should we change: day, time or address?",
  confirm: "We read back the details and asked: is this correct?",
  none: "Nothing is open. The delivery is already arranged.",
};
const OPENERS: Record<string, string> = {
  ADDRESS_ISSUE: "Our first message. We asked for the full correct address.",
  COD_NOT_READY: "Our first message. We asked whether they want to pay online, or when the cash will be ready.",
};

export async function understand(
  message: string,
  ctx: { draft: Draft; reason: string; brand: string; customerName: string; readyAnswers?: string[] },
  llm: Llm | null,
): Promise<{ reading: Understanding; usage: LlmUsage | null }> {
  const { draft } = ctx;
  const expectingAddress = draft.asked === "address" || (draft.asked === "opener" && draft.addressOpen)
    || (draft.asked === "confirm" && draft.addressOpen && !draft.saved.address && isHouseNumber(message));
  const rules = readWithRules(message, { expectingAddress, choosingChange: draft.asked === "change", brand: ctx.brand });
  // A tapped button or a phone key: our own words, so the rules are enough.
  const tapped = ctx.readyAnswers?.includes(message.trim());
  if (!llm || rules.certain || tapped || !/[\p{L}\p{N}]/u.test(rules.rest)) return { reading: rules, usage: null };

  // Only the text without the address goes out, and it is masked again on top of that.
  const masked = maskPII(rules.rest, { name: ctx.customerName, fragments: rules.fragments });
  const { reading, usage } = await llm.read({
    masked,
    lastQuestion: draft.asked === "opener" ? OPENERS[ctx.reason] ?? LAST_QUESTION.opener : LAST_QUESTION[draft.asked],
    addressGiven: rules.fragments.length > 0,
  });
  if (!reading) return { reading: rules, usage };

  const intents = new Set(reading.intents);
  // STOP is a legal duty: either reader is enough.
  if (rules.intents.has("opt_out")) intents.add("opt_out");
  // A write needs a clear yes. If the rules saw a plain "no", ask again instead of trusting one reader.
  if (intents.has("confirm_yes") && rules.intents.has("confirm_no") && !rules.day && !rules.slot) intents.delete("confirm_yes");
  // "Friday ki subah bhejna", and the LLM returned only the day: take the missing half from the rules.
  const planning = !!reading.day || !!reading.slot || intents.has("wants_delivery");
  const day = reading.day ?? (planning ? rules.day : null);
  const slot = reading.slot ?? (planning ? rules.slot : null);
  // The script leaves no doubt: who writes in Devanagari or Tamil letters gets an answer in them.
  const ownScript = /[\u0900-\u097f\u0b80-\u0bff]/.test(rules.rest) ? rules.language : null;
  return {
    reading: { ...reading, day, slot, intents, language: ownScript ?? reading.language ?? rules.language, address: rules.address, phone: rules.phone, by: "llm" },
    usage,
  };
}
