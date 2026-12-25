/**
 * Runs jobs with the same key one after the other. Two quick messages from one customer, or a message
 * and a timer, can then never act on the same conversation at the same time.
 * In-process, so the service runs as a single instance (see docs/architecture.md for scaling out).
 */
const tails = new Map<string, Promise<unknown>>();

export function withLock<T>(key: string, job: () => Promise<T>): Promise<T> {
  const run = (tails.get(key) ?? Promise.resolve()).then(job, job);
  const tail = run.catch(() => undefined).finally(() => {
    if (tails.get(key) === tail) tails.delete(key);
  });
  tails.set(key, tail);
  return run;
}
