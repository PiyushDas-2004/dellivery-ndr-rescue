/**
 * Turns "parso", "Monday" or "28 Dec" into a date the TMS accepts.
 * Business rules: today to 3 days ahead (IST), never a Sunday, never a slot that has passed.
 * The TMS does not check the last one, so we do.
 */
import { istDate, istHour, weekdayOf, daysBetween } from "../clock.js";
import type { Slot } from "../tms/types.js";

export type DayRef =
  | { offset: number }
  | { weekday: number } // 0 = Sunday
  | { dayOfMonth: number; month?: number } // month 1-12
  | "any"
  | "later"; // "next week": certainly outside the window

export const MAX_DAYS_AHEAD = 3;
/** Last hour (IST) at which a slot can still be booked for the same day. */
const SLOT_CLOSES: Record<Slot, number> = { morning: 11, afternoon: 15, evening: 19 };
const SLOTS: Slot[] = ["morning", "afternoon", "evening"];

export type DateProblem = "sunday" | "too_late" | "past" | "slot_passed";
export interface ResolvedDay {
  /** Always a date we can book. When `problem` is set it is our counter-offer. */
  date: string;
  problem: DateProblem | null;
}

export const slotOpen = (date: string, slot: Slot): boolean => date !== istDate() || istHour() < SLOT_CLOSES[slot];
export const openSlots = (date: string): Slot[] => SLOTS.filter((slot) => slotOpen(date, slot));
const dayOpen = (date: string): boolean => {
  const ahead = daysBetween(istDate(), date);
  return ahead >= 0 && ahead <= MAX_DAYS_AHEAD && weekdayOf(date) !== 0 && openSlots(date).length > 0;
};

/** Dates we can offer right now. */
export const bookableDates = (slot: Slot | null = null): string[] =>
  Array.from({ length: MAX_DAYS_AHEAD + 1 }, (_, i) => istDate(i)).filter((d) => dayOpen(d) && (!slot || slotOpen(d, slot)));

export function resolveDay(ref: DayRef, slot: Slot | null): ResolvedDay {
  const open = bookableDates(slot);
  const today = istDate();
  const wanted = toDate(ref);
  // "Any day": the next full day, so the courier has time to plan.
  if (wanted === "any") return { date: open.find((d) => d > today) ?? open[0]!, problem: null };

  const latest = open.at(-1)!;
  if (wanted === "later" || daysBetween(today, wanted) > MAX_DAYS_AHEAD) return { date: latest, problem: "too_late" };
  if (wanted < today) return { date: open[0]!, problem: "past" };
  const nextOpen = open.find((d) => d > wanted) ?? latest;
  if (weekdayOf(wanted) === 0) return { date: nextOpen, problem: "sunday" };
  if (!open.includes(wanted)) return { date: nextOpen, problem: "slot_passed" };
  return { date: wanted, problem: null };
}

function toDate(ref: DayRef): string | "any" | "later" {
  if (ref === "any" || ref === "later") return ref;
  if ("offset" in ref) return istDate(ref.offset);
  const today = istDate();
  if ("weekday" in ref) return istDate((ref.weekday - weekdayOf(today) + 7) % 7);

  // "28" or "2 Jan": the next time that date comes around.
  const [year, month] = today.split("-").map(Number) as [number, number];
  const iso = (y: number, m: number) => {
    const date = new Date(Date.UTC(y, m - 1, ref.dayOfMonth));
    return date.getUTCDate() === ref.dayOfMonth ? date.toISOString().slice(0, 10) : null;
  };
  const candidates = ref.month
    ? [iso(year, ref.month), iso(year + 1, ref.month)]
    : [iso(year, month), iso(year, month + 1)];
  // A date just behind us is a mistake to point out, not a date eleven months away.
  if (ref.month && candidates[0] && daysBetween(candidates[0], today) > 0 && daysBetween(candidates[0], today) < 60) return candidates[0];
  return candidates.find((d) => d !== null && d >= today) ?? "later";
}

