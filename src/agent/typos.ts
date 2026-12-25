/**
 * Repairs misspelt key words ("tommorow evenng"), so the vocabulary does not have to list every typo.
 * Only words we act on, only close matches: one wrong letter, or two in words of eight letters or more.
 */
const KNOWN = [
  "tomorrow", "yesterday", "morning", "afternoon", "evening", "tonight", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
  "cancel", "discount", "refund", "address", "landmark", "pincode", "online", "payment", "already", "dopahar", "chahiye",
];
const KNOWN_SET = new Set(KNOWN);

export const fixTypos = (text: string): string =>
  text.replace(/(?<![\p{L}\p{N}@/])[a-z]{5,12}(?![\p{L}\p{N}@/])/giu, (word) => {
    const w = word.toLowerCase();
    if (KNOWN_SET.has(w)) return word;
    // The first letter is almost never wrong, and checking it keeps "mourning" and "money" cheap to rule out.
    return KNOWN.find((k) => k[0] === w[0] && distance(k, w) <= (k.length >= 8 ? 2 : 1)) ?? word;
  });

/** Edit distance in which two swapped neighbours count as one mistake. */
function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
  }
  return d[a.length]![b.length]!;
}
