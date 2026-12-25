/** All environment variables are read here and nowhere else. */
const num = (name: string, fallback: number): number => {
  const raw = process.env[name];
  const value = raw === undefined || raw === "" ? fallback : Number(raw);
  if (!Number.isFinite(value)) throw new Error(`${name} must be a number, got "${raw}"`);
  return value;
};
const str = (name: string, fallback = ""): string => process.env[name] || fallback;

export const config = {
  port: num("PORT", 3000),
  publicUrl: str("PUBLIC_URL").replace(/\/$/, ""),
  consolePassword: str("CONSOLE_PASSWORD"),

  databaseUrl: str("DATABASE_URL"),
  dataDir: str("DATA_DIR", ".data/pg"),

  tmsBaseUrl: str("TMS_BASE_URL", "https://d2fx6o52qv8n2b.cloudfront.net").replace(/\/$/, ""),
  tmsApiKey: str("TMS_API_KEY"),
  /** The TMS allows 30 a minute. We stay just under it. */
  tmsRequestsPerMinute: num("TMS_REQUESTS_PER_MINUTE", 29),
  /** Polling and outreach may never use these: they are kept for customers who are waiting. */
  tmsReservedForLive: num("TMS_RESERVED_FOR_LIVE", 12),
  tmsAttemptTimeoutMs: num("TMS_ATTEMPT_TIMEOUT_MS", 8_000),
  /** How long one customer message may spend on TMS calls before we answer "still saving". */
  tmsLiveDeadlineMs: num("TMS_LIVE_DEADLINE_MS", 75_000),

  llmApiKey: str("LLM_API_KEY"),
  llmModel: str("LLM_MODEL", "claude-opus-5-6"),
  llmTimeoutMs: num("LLM_TIMEOUT_MS", 12_000),
  usdToInr: num("USD_TO_INR", 90),
  /** The chat link is public. When a day's LLM bill reaches this, the rules read alone until midnight. */
  llmDailyBudgetInr: num("LLM_DAILY_BUDGET_INR", 300),
  /** Assumed WhatsApp fee for one business-initiated utility template in India. */
  templateCostInr: num("TEMPLATE_COST_INR", 0.15),
  /** What one return costs Dellivery. The kick-off call said 150 to 200. */
  rtoCostInr: num("RTO_COST_INR", 175),

  evalHooksEnabled: str("EVAL_HOOKS_ENABLED") === "true",

  reminderAfterMin: num("REMINDER_AFTER_MIN", 30),
  handoffAfterMin: num("HANDOFF_AFTER_MIN", 60),
  pollIntervalSec: num("POLL_INTERVAL_SEC", 60),
  outreachDailyCap: num("OUTREACH_DAILY_CAP", 40),
  /** We never write or call first outside these hours (IST). Answers to customers go out at any time. */
  contactFromHour: num("CONTACT_FROM_HOUR", 9),
  contactToHour: num("CONTACT_TO_HOUR", 21),
  ringSeconds: num("RING_SECONDS", 45),
};
