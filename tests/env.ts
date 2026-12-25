/** Imported first by every test: settings that must exist before config.ts is read. */
process.env.LOG_LEVEL ??= "silent";
process.env.TMS_REQUESTS_PER_MINUTE ??= "100000";
process.env.TMS_ATTEMPT_TIMEOUT_MS ??= "400";
process.env.TMS_LIVE_DEADLINE_MS ??= "6000";
process.env.EVAL_HOOKS_ENABLED ??= "true";
