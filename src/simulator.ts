/**
 * Plays scripted customers against the live agent and the TMS sandbox, so the console has something
 * to show: the sandbox's own 2,000 customers never answer. Always labelled "simulated".
 */
import { readFileSync } from "node:fs";
import type { Agent } from "./agent/agent.js";
import { log } from "./log.js";

interface Script { reason_code: string; language: string; customer_turns: string[] }
const NAMES = ["Asha", "Vikram", "Meena", "Imran", "Priya", "Karthik", "Lakshmi", "Rahul", "Fatima", "Suresh"];
const BATCH = 10;

export class Simulator {
  readonly status = { running: false, done: 0, total: 0, error: null as string | null };
  private cursor = 0;
  constructor(private readonly agent: Agent) {}

  start(): boolean {
    if (this.status.running) return false;
    Object.assign(this.status, { running: true, done: 0, total: BATCH, error: null });
    this.run()
      .catch((err) => {
        this.status.error = err instanceof Error ? err.message : "failed";
        log.error("simulator.failed", { error: String(err) });
      })
      .finally(() => (this.status.running = false));
    return true;
  }

  private async run(): Promise<void> {
    const scripts = readFileSync(new URL("../data/sample_conversations.jsonl", import.meta.url), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Script);
    const tms = await this.agent.tms("live");
    for (let i = 0; i < BATCH; i++) {
      const script = scripts[this.cursor++ % scripts.length]!;
      const ndr = await tms.createSandboxNdr(
        { reason_code: script.reason_code, language: script.language, customer_name: NAMES[i % NAMES.length]! }, { lane: "background", deadlineMs: 180_000 });
      const { conversation } = await this.agent.start("live", ndr.awb, "simulated");
      for (const turn of script.customer_turns) await this.agent.handle(conversation.id, turn);
      // The pilot scripts stop after the address. A real customer would answer the next question too.
      const after = await this.agent.repo.conversation(conversation.id);
      if (after?.state === "active" && after.outcome) {
        await this.agent.handle(conversation.id, { en: "Any day, morning", hinglish: "Kabhi bhi, subah", hi: "कभी भी, सुबह", ta: "எந்த நாளும், காலை" }[after.language]);
        await this.agent.handle(conversation.id, { en: "Yes", hinglish: "Haan", hi: "हाँ", ta: "ஆம்" }[after.language]);
      }
      this.status.done++;
    }
  }
}
