/**
 * Rule-based understanding in English, Hinglish, Hindi and Tamil. Three jobs:
 *  - the part that must never depend on an LLM: STOP, addresses, phone numbers,
 *  - skip the LLM for plain "yes" / "no" / a pincode (cheaper and faster),
 *  - full fallback when the LLM is off, slow or down.
 */
import { asciiDigits, hasAnyAddress, parseAddress } from "./address.js";
import { detectLanguage } from "./language.js";
import type { Intent, Language, Topic, Understanding } from "./understanding.js";
import { fixTypos } from "./typos.js";
import * as V from "./vocabulary.js";
import { parseWhen } from "./when.js";

export interface RuleContext {
  /** We just asked for an address, so loose text like "45 Rose Villa" is one. */
  expectingAddress?: boolean;
  /** We just asked "what should I change?", so a bare "time" is an answer. */
  choosingChange?: boolean;
  brand?: string;
}

/** Checked before anything else, in every state, without an LLM. */
export function isStop(message: string): boolean {
  const text = V.plain(message);
  if (V.STOP_ALONE.test(text)) return true;
  // "STOP. Not interested": the keyword in capitals inside a normal sentence.
  if (/(?:^|[.!\s])STOP(?:[.!,]|$)/.test(text) && /[a-z\u0900-\u0bff]/.test(text)) return true;
  return V.STOP_MESSAGES.some((r) => r.test(text));
}

export interface RuleResult extends Understanding {
  /** Text without address, phone or pincode: the only text allowed near the LLM. */
  rest: string;
  fragments: string[];
  /** True when an LLM could not add anything. */
  certain: boolean;
}

export function readWithRules(message: string, ctx: RuleContext = {}): RuleResult {
  const { parts, fragments, rest } = parseAddress(message, ctx.expectingAddress);
  let text = fixTypos(V.plain(asciiDigits(rest))).replace(V.NO_PROBLEM, " ok ").replace(V.WITHOUT_DISCOUNT, " ");
  if (ctx.brand) text = text.replaceAll(new RegExp(ctx.brand.replace(/[^\p{L}\p{N} ]/gu, "."), "giu"), " "); // the brand "Bewakoof" is not an insult
  const intents = new Set<Intent>();
  const add = (intent: Intent, when: boolean) => void (when && intents.add(intent));

  add("opt_out", isStop(message));
  const money = V.MONEY_TALK.test(text);
  add("asks_discount_or_refund", money);
  // "paise wapas do" is about money, not about returning the parcel.
  const noMoney = text.replace(new RegExp(V.MONEY_TALK.source, "giu"), " ");

  const keep = V.KEEP.test(noMoney);
  const never = V.NEVER_ORDERED.test(noMoney);
  add("never_ordered", never);
  let { day, slot } = parseWhen(text);
  const disputes = V.NO_ATTEMPT.test(text);
  const callMe = V.CALL_ME.test(text) && !V.CALL_FIRST.test(text) && !disputes;
  add("wants_human", V.HUMAN.test(text) || (callMe && !day && !slot));
  add("call_before_delivery", V.CALL_FIRST.test(text) || (callMe && !!(day || slot)));
  const paid = V.PAID.test(text);
  const elsewhere = V.BOUGHT_ELSEWHERE.test(text);
  add("already_paid", paid);
  add("already_received", !money && !paid && !elsewhere && V.RECEIVED.test(text)); // "agar discount mil gaya" is not a parcel
  add("wrong_person", V.WRONG_PERSON.test(text));
  add("address_is_correct", V.ADDRESS_FINE.test(text) || (!!ctx.expectingAddress && V.THAT_IS_RIGHT.test(text)));
  add("no_landmark", V.NO_LANDMARK.test(text));
  add("greeting", V.GREETING.test(text));
  add("thanks", V.THANKS.test(text));
  add("abusive", V.ABUSE.test(text));
  add("disputes_attempt", disputes);
  add("someone_else_receives", V.SOMEONE_ELSE.test(text));
  for (const change of ["change_address", "change_time", "change_day"] as const) {
    add(change, V.CHANGE[change].test(text) || (!!ctx.choosingChange && V.CHANGE_SHORT[change].test(text)));
  }
  add("off_topic", V.OFF_TOPIC.test(text));
  const offline = V.NOT_ONLINE.test(text);
  add("pay_online", !offline && !paid && V.PAY_ONLINE.test(text));
  add("pay_cash", offline || (!intents.has("pay_online") && V.PAY_CASH.test(text)));

  if (intents.has("off_topic") && !slot && !V.WANTS.test(text)) day = null; // "today's cricket score"
  // "I did not order this, fix it soon", "nobody ordered this tomorrow": the day means nothing.
  if (never && (day === "any" || !V.WANTS.test(noMoney))) day = slot = null;

  const parcelOnly = noMoney.replace(V.CALL_FIRST, " ").replace(new RegExp(V.NO_CASH.source, "giu"), " ");
  const newMind = V.NEW_MIND.test(parcelOnly) && !V.WANTS.test(parcelOnly) && !day && !slot;
  const refuses = !keep && (elsewhere || newMind || V.BACK_TO_SELLER.test(parcelOnly) || V.REFUSES.test(parcelOnly));
  // "Kal nahi chahiye, parso bhejo": a day that is still wanted beats "nahi chahiye".
  add("refuses_order", refuses && !((day || slot) && V.WANTS.test(noMoney.replace(V.REFUSES, " "))));
  add("wants_delivery", keep || (!refuses && !never && V.WANTS.test(noMoney)));

  const yes = V.YES.test(text) || V.YES_EMOJI.test(text);
  const no = V.NO.test(text);

  let topic: Topic | null = null;
  if (!intents.has("opt_out")) topic = V.TOPIC_RULES.find(([, r]) => r.test(text))?.[0] ?? null;
  add("question", topic !== null);

  const wordCount = text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  // In a long sentence "nahi" is rarely an answer: "main ghar pe nahi tha".
  const saysNo = no && !never && !intents.has("no_landmark") && (wordCount <= 4 || text.trim().search(V.NO) === 0);
  add("confirm_yes", yes && !no);
  add("confirm_no", saysNo);
  const pureAnswer = wordCount <= 4 && (intents.has("confirm_yes") !== intents.has("confirm_no")) && intents.size === 1 && !day && !slot;
  const onlyAddress = hasAnyAddress(parts) && wordCount <= 3;
  return {
    // The address itself is written in English in every language, so judge the rest of the message.
    language: requestedLanguage(text) ?? detectLanguage(rest) ?? (/[\u0900-\u0dff]/.test(message) ? detectLanguage(message) : null),
    intents, day, slot, address: parts, phone: phoneIn(message), topic, by: "rules", rest, fragments,
    certain: intents.has("opt_out") || pureAnswer || onlyAddress,
  };
}

/** The ten digits of a phone number in the message, for the courier only. */
const phoneIn = (message: string): string | null => asciiDigits(message).match(V.PHONE)?.[1]!.replace(/\D/g, "") ?? null;

function requestedLanguage(text: string): Language | null {
  const wanted = (["en", "hi", "ta"] as const).find((l) => V.LANGUAGE_REQUEST[l].test(text)) ?? null;
  // Somebody who types "hindi me baat karo" in Latin letters reads Hinglish best.
  return wanted === "hi" && !/[\u0900-\u097f]/.test(text) ? "hinglish" : wanted;
}
