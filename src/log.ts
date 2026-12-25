/**
 * Structured logs with PII removed. Two layers:
 *  1. fields that hold personal data are dropped by name,
 *  2. every remaining string goes through maskPII.
 */
import { maskPII } from "./safety/pii.js";

const DROP = new Set([
  "phone", "name", "customer_name", "customer", "address", "line1", "landmark", "pincode",
  "text", "api_key", "tms_api_key", "authorization", "payload",
]);

export function redact(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return maskPII(value);
  if (value === null || typeof value !== "object" || depth > 4) return value;
  if (value instanceof Error) return { error: maskPII(value.message) };
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, DROP.has(k.toLowerCase()) ? "[REDACTED]" : redact(v, depth + 1)]),
  );
}

type Fields = Record<string, unknown>;
const write = (level: "info" | "warn" | "error", event: string, fields: Fields): void => {
  if (process.env.LOG_LEVEL === "silent") return;
  // awb is an operational id, not personal data, so it stays readable.
  const { awb, ...rest } = fields;
  console[level === "info" ? "log" : level](
    JSON.stringify({ at: new Date().toISOString(), level, event, ...(awb ? { awb } : {}), ...(redact(rest) as Fields) }),
  );
};
export const log = {
  info: (event: string, fields: Fields = {}) => write("info", event, fields),
  warn: (event: string, fields: Fields = {}) => write("warn", event, fields),
  error: (event: string, fields: Fields = {}) => write("error", event, fields),
};
