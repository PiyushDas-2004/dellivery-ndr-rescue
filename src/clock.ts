/**
 * One clock for the whole app, so tests and the eval harness can freeze time.
 * India has a single fixed offset (UTC+5:30, no daylight saving).
 */
let frozen: number | null = null;
export const now = (): Date => new Date(frozen ?? Date.now());
export const freezeClock = (at: Date | string | null): void => {
  frozen = at === null ? null : new Date(at).getTime();
};

const IST_OFFSET_MS = 5.5 * 3600_000;

/** Calendar date in India, as YYYY-MM-DD, `days` from today. */
export function istDate(days = 0, from = now()): string {
  return new Date(from.getTime() + IST_OFFSET_MS + days * 86_400_000).toISOString().slice(0, 10);
}
/** Midnight in India, when the current day began. */
export const startOfToday = (): Date => new Date(`${istDate()}T00:00:00+05:30`);
export const istHour = (from = now()): number => new Date(from.getTime() + IST_OFFSET_MS).getUTCHours();
/** `at`, or the next morning at `fromHour` when `at` falls outside [fromHour, toHour) in India. */
export function withinHours(at: Date, fromHour: number, toHour: number): Date {
  const hour = istHour(at);
  if (hour >= fromHour && hour < toHour) return at;
  const day = istDate(hour >= toHour ? 1 : 0, at);
  return new Date(`${day}T${String(fromHour).padStart(2, "0")}:00:00+05:30`);
}
export const isWithinHours = (at: Date, fromHour: number, toHour: number): boolean => withinHours(at, fromHour, toHour) === at;
/** 0 = Sunday. */
export const weekdayOf = (isoDate: string): number => new Date(`${isoDate}T00:00:00Z`).getUTCDay();
export const daysBetween = (fromIso: string, toIso: string): number =>
  Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 86_400_000);
