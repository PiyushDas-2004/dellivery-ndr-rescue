/**
 * PII masking for everything that leaves the process: LLM prompts and logs.
 * Rule from Dellivery legal: no phone numbers or addresses in third-party AI logs.
 *
 * Addresses are parsed locally (agent/address.ts). The parser tells us which parts of the
 * message are address text, we cut those out, and then the patterns below catch the rest.
 */
import { asciiDigits, hasAddressEvidence } from "../agent/address.js";

export interface KnownPii {
  name?: string | null;
  /** Exact fragments to remove: parsed address parts, the address on file. */
  fragments?: (string | null | undefined)[];
}

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const PATTERNS: [RegExp, string][] = [
  [/https?:\/\/\S+/gi, "[LINK]"],
  [/[\w.+-]+@[\w-]+\.[\w.]+/g, "[EMAIL]"],
  [/\b[\w.-]{2,}@[a-z]{2,}\b/gi, "[UPI_ID]"],
  // +91 98765 43210, 98765-43210, 09876543210
  [/(?:\+?91[\s-]?|0)?[6-9]\d(?:[\s-]?\d){8}\b/g, "[PHONE]"],
  [/\b\d{3}\s?\d{3}\b/g, "[PINCODE]"],
  [/\d{4,}/g, "[NUMBER]"],
];

export function maskPII(text: string, known: KnownPii = {}): string {
  let out = asciiDigits(text);
  const fragments = (known.fragments ?? []).filter((f): f is string => !!f && f.trim().length >= 3);
  for (const fragment of fragments.sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(escapeRegex(fragment.trim()), "gi"), "[ADDRESS]");
  }
  for (const part of (known.name ?? "").split(/\s+/)) {
    if (part.length >= 3) out = out.replace(new RegExp(`(?<![\\p{L}])${escapeRegex(part)}(?![\\p{L}])`, "giu"), "[NAME]");
  }
  for (const [pattern, label] of PATTERNS) out = out.replace(pattern, label);
  // Safety net: any comma or sentence chunk that still looks like an address goes too.
  return out
    .replace(/\b(h|d)\.?\s?no\.\s*/gi, "House no ")
    .split(/([,;\n।]|\.\s)/)
    .map((chunk) => (hasAddressEvidence(chunk) ? " [ADDRESS]" : chunk))
    .join("")
    .replace(/(\s*\[ADDRESS\][\s,]*){2,}/g, " [ADDRESS] ")
    .trim();
}
