/** What one customer message means. Produced by rules.ts and llm.ts, consumed by policy.ts. */
import type { Slot } from "../tms/types.js";
import type { AddressParts } from "./address.js";
import type { DayRef } from "./dates.js";

export type Language = "en" | "hinglish" | "hi" | "ta";
export const LANGUAGES: Language[] = ["en", "hinglish", "hi", "ta"];

export const INTENTS = [
  "confirm_yes", "confirm_no", "wants_delivery", "refuses_order", "never_ordered",
  "pay_online", "pay_cash", "asks_discount_or_refund", "opt_out", "abusive", "off_topic",
  "wants_human", "already_received", "already_paid", "wrong_person", "address_is_correct", "no_landmark",
  "disputes_attempt", "change_day", "change_time", "change_address",
  "call_before_delivery", "someone_else_receives", "question", "greeting", "thanks",
] as const;
export type Intent = (typeof INTENTS)[number];

export const TOPICS = ["amount", "item", "who_are_you", "where_is_it", "is_this_safe", "exact_time", "why_failed", "address_on_file", "other"] as const;
export type Topic = (typeof TOPICS)[number];

export interface Understanding {
  /** null when the message gives no clue ("400021", "ok"): keep the current language. */
  language: Language | null;
  intents: Set<Intent>;
  day: DayRef | null;
  slot: Slot | "any" | null;
  address: AddressParts;
  /** Another phone number for the courier. Read locally, never sent to the LLM. */
  phone: string | null;
  topic: Topic | null;
  by: "rules" | "llm";
}
