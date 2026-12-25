/**
 * The phone call to a customer who did not answer the chat. The agent speaks, the customer presses keys.
 *
 * It is a second way into the same agent, not a second agent: a key press sends the words of that
 * choice through agent.handle(), so the read-back, the write-back and STOP work exactly as in the chat.
 *
 * Why keys and not speech: speech recognition would send the customer's voice to a third party, with
 * whatever address or phone number they say. Legal does not allow that yet. An address is therefore
 * never taken on the call. The agent asks for it in the chat.
 */
import { NotAllowed, type Agent } from "./agent.js";
import { word } from "./choices.js";
import { config } from "../config.js";
import { now } from "../clock.js";
import { withLock } from "../lock.js";
import type { Conversation } from "../repo.js";
import type { Reply } from "./templates.js";
import type { Language } from "./understanding.js";

export interface CallTurn {
  /** What the agent says now, to show on the screen. */
  lines: string[];
  /** The same, ready for text-to-speech, with the menu read out. */
  speech: { lang: string; text: string };
  keys: { key: number; label: string }[];
  ended: boolean;
}

const KEY_PERSON = 0;
const KEY_STOP = 9;
const SPEECH: Record<Language, { lang: string; words: Language; rupees: string }> = {
  en: { lang: "en-IN", words: "en", rupees: "rupees" },
  // A Hindi voice reads Devanagari well and "kal shaam" badly. The spoken words are the same.
  hinglish: { lang: "hi-IN", words: "hi", rupees: "रुपये" },
  hi: { lang: "hi-IN", words: "hi", rupees: "रुपये" },
  ta: { lang: "ta-IN", words: "ta", rupees: "ரூபாய்" },
};

export class Calls {
  constructor(private readonly agent: Agent) {}

  isRinging(conv: Conversation): boolean {
    return conv.call_state === "ringing" && now().getTime() - new Date(conv.call_at!).getTime() < config.ringSeconds * 1000;
  }

  /** The customer picks up. The agent says who it is and asks what is still open. */
  answer(id: string): Promise<CallTurn> {
    return withLock(id, async () => {
      let conv = await this.agent.load(id);
      if (!this.isRinging(conv)) throw new NotAllowed("This call is over.");
      const ndr = await this.agent.ndr(conv);
      const draft = conv.draft;
      const question: Reply[] = needsAddress(conv) ? [{ key: "call_address" }] : this.agent.openQuestion(conv, ndr, draft);
      conv = await this.agent.repo.patch(id, { call_state: "answered", draft, ...this.agent.waiting(conv) });
      await this.agent.repo.addEvent(conv, "customer", "CALL_ANSWERED", "");
      const said: Reply[] = [{ key: "call_hello" }, ...question];
      await this.agent.sayAll(conv, ndr, said, true);
      return this.turn(conv, said);
    });
  }

  /** 1 to 8 pick a choice, 0 is a person, 9 is STOP. A wrong key repeats the choices. */
  async press(id: string, key: number): Promise<CallTurn> {
    const conv = await this.agent.load(id);
    if (conv.call_state !== "answered") throw new NotAllowed("This call is over.");
    const text = key === KEY_STOP ? "STOP" : key === KEY_PERSON ? word("person", conv.language) : this.options(conv)[key - 1];
    if (!text) return this.turn(conv, []);
    const before = (await this.agent.repo.messages(id)).length;
    await this.agent.handle(id, text);
    const answers = (await this.agent.repo.messages(id)).slice(before).filter((m) => m.author === "agent");
    return this.turn(await this.agent.load(id), answers.flatMap((m) => m.meta?.replies ?? []));
  }

  decline(id: string): Promise<void> {
    return withLock(id, async () => {
      let conv = await this.agent.load(id);
      if (conv.call_state !== "ringing") return;
      conv = await this.agent.repo.patch(id, { call_state: "declined" });
      await this.agent.repo.addEvent(conv, "customer", "CALL_DECLINED", "");
      await this.agent.giveToDesk(conv, "no_reply");
    });
  }

  hangUp(id: string): Promise<void> {
    return withLock(id, async () => {
      const conv = await this.agent.load(id);
      if (conv.call_state !== "answered") return;
      await this.agent.repo.patch(id, { call_state: "ended" });
      await this.agent.repo.addEvent(conv, "customer", "CALL_ENDED", "");
    });
  }

  private options(conv: Conversation, language = conv.language): string[] {
    return needsAddress(conv) ? [] : this.agent.choices(conv, language).slice(0, 8);
  }

  private async turn(conv: Conversation, said: Reply[]): Promise<CallTurn> {
    const ndr = await this.agent.ndr(conv);
    const labels = this.options(conv);
    const ended = labels.length === 0;
    if (ended) {
      // On a call "please send your address" means: in the chat. The question is already there.
      if (needsAddress(conv) && !said.some((r) => r.key === "call_address")) said = [{ key: "call_address" }];
      said = [...said, { key: "call_bye" }];
      if (conv.call_state === "answered") {
        await this.agent.repo.patch(conv.id, { call_state: "ended" });
        await this.agent.repo.addEvent(conv, "agent", "CALL_ENDED", "");
      }
    }
    const voice = SPEECH[conv.language];
    const menu: Reply[] = ended ? [] : [
      ...this.options(conv, voice.words).map((label, i): Reply => ({ key: "call_press", vars: { key: i + 1, label } })), { key: "call_always" }];
    const text = this.agent.text(conv, ndr, [...said, ...menu], voice.words);
    return {
      lines: said.map((r) => this.agent.text(conv, ndr, [r])),
      speech: { lang: voice.lang, text: text.replace(/₹\s?(\d+)/g, `$1 ${voice.rupees}`).replace(/[•\n]+/g, " ").replace(/\s{2,}/g, " ").trim() },
      keys: labels.map((label, i) => ({ key: i + 1, label })),
      ended,
    };
  }
}

const needsAddress = (conv: Conversation): boolean =>
  conv.state === "active" && conv.draft.addressOpen && !conv.draft.saved.address && (conv.draft.asked === "opener" || conv.draft.asked === "address");
