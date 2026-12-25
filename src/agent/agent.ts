/**
 * The orchestrator. For each customer message:
 *   STOP check -> understand (rules + LLM) -> pincode check -> policy.decide -> TMS writes -> reply
 */
import { choices } from "./choices.js";
import { isWithinHours, now, startOfToday, withinHours } from "../clock.js";
import { config } from "../config.js";
import { log } from "../log.js";
import { withLock } from "../lock.js";
import { type Brands, speakable } from "../brands.js";
import { isTestShipment, optOutScope, type Conversation, type ConversationPatch, type Repo, type MessageMeta, type Source } from "../repo.js";
import { promisesMoney } from "../safety/promises.js";
import { TmsClient, tmsFor } from "../tms/client.js";
import type { Lane } from "../tms/limiter.js";
import type { NdrEvent, Shipment, Write } from "../tms/types.js";
import { WritebackService, type WriteResult } from "../writeback.js";
import { hasAnyAddress } from "./address.js";
import { bookableDates, resolveDay } from "./dates.js";
import type { Llm } from "./llm.js";
import { decide, nextQuestion, type PolicyContext } from "./policy.js";
import { isStop, readWithRules } from "./rules.js";
import { newDraft, type Draft } from "./state.js";
import { render, type Key, type Reply, type Vars } from "./templates.js";
import { understand } from "./understand.js";
import type { Intent, Language, Understanding } from "./understanding.js";

export class NotFound extends Error {}
export class NotAllowed extends Error {}

const OPENER: Record<NdrEvent["reason_code"], Key> = {
  CUSTOMER_NOT_REACHABLE: "opener_not_reachable", ADDRESS_ISSUE: "opener_address",
  FUTURE_DELIVERY_REQUESTED: "opener_future", CUSTOMER_REFUSED: "opener_refused", COD_NOT_READY: "opener_cod",
};
const minutes = (n: number): Date => new Date(now().getTime() + n * 60_000);
const RECHECK_AFTER_MS = 10 * 60_000;
/** With one of these the customer wants something done. "ok" or "thanks" alone does not reopen a chat. */
const WANTS_SOMETHING: Intent[] = ["wants_delivery", "refuses_order", "never_ordered", "pay_online"];

/** First message: the stored preference, else what the desk sees per region (kick-off call, Fatima). */
export function firstLanguage(ndr: NdrEvent): Language {
  const wanted = ndr.customer.preferred_language;
  if (wanted === "en" || wanted === "hi" || wanted === "ta" || wanted === "hinglish") return wanted;
  if (/chennai|coimbatore/i.test(ndr.address.city)) return "ta";
  if (/lucknow|patna/i.test(ndr.address.city)) return "hi";
  if (/delhi|jaipur/i.test(ndr.address.city)) return "hinglish";
  return "en";
}

export class Agent {
  readonly writebacks: WritebackService;
  constructor(readonly repo: Repo, readonly brands: Brands, private readonly llm: Llm | null) {
    this.writebacks = new WritebackService(repo, (tenantId) => this.tms(tenantId));
  }
  async tms(tenantId: string): Promise<TmsClient> {
    return tmsFor(await this.repo.tenantKey(tenantId));
  }

  // ================================ start ================================
  /** Opens the conversation for a shipment. Calling it twice does not message the customer twice. */
  start(tenantId: string, awb: string, source: Source, lane: Lane = "live"): Promise<{ conversation: Conversation; sent: string[] }> {
    return withLock(`start:${tenantId}:${awb}`, async () => {
      const tms = await this.tms(tenantId);
      const known = source === "live" ? await this.repo.ndrByAwb(tenantId, awb) : null;
      const [ndr, shipment] = await Promise.all([known ?? tms.getNdr(awb, { lane }), tms.getShipment(awb, { lane }).catch((err) => {
        if (err.status === 404) return null;
        throw err;
      })]);
      if (!ndr || !shipment) throw new NotFound(`No NDR for ${awb}`);
      if (await this.repo.upsertNdr(tenantId, ndr)) await this.recordFailure(tenantId, ndr);

      const existing = await this.repo.latestForAwb(tenantId, awb);
      if (existing) {
        const history = await this.repo.messages(existing.id);
        const untouched = !history.some((m) => m.author === "customer");
        if (existing.ndr_id === ndr.ndr_id && (source === "live" || (untouched && existing.state === "active"))) {
          return { conversation: existing, sent: history.filter((m) => m.author === "agent").map((m) => m.text) };
        }
        // Only one conversation per shipment may be active, or both could book.
        if (["active", "needs_ops", "human"].includes(existing.state)) {
          await this.repo.patch(existing.id, { state: "closed", outcome: existing.outcome ?? "replaced", timer_at: null });
        }
      }

      const brand = this.brands.get(ndr.brand);
      const draft = newDraft(ndr.reason_code);
      const create = (state: Conversation["state"]) => this.repo.createConversation({
        tenant_id: tenantId, ndr_id: ndr.ndr_id, awb, source, brand: ndr.brand, reason_code: ndr.reason_code,
        language: speakable(brand, firstLanguage(ndr)), state, draft, checked_at: now(),
      });

      if (shipment.opted_out || (await this.optedOut(tenantId, ndr))) {
        let conversation = await create("closed");
        conversation = await this.repo.patch(conversation.id, { outcome: "opt_out" });
        await this.repo.addEvent(conversation, "system", "NOT_CONTACTED", "Customer has opted out of messages");
        return { conversation, sent: [] };
      }
      if (shipment.status !== "NDR") {
        // Someone already solved it. Do not message, but remember it in case the customer writes.
        draft.asked = "none";
        draft.saved.slot = /REATTEMPT/.test(shipment.status) ? shipment.next_attempt : null;
        draft.saved.rto = /RTO/.test(shipment.status);
        draft.saved.prepaid = /PREPAID/.test(shipment.payment_mode);
        let conversation = await create("resolved");
        conversation = await this.repo.patch(conversation.id, { outcome: "already_handled" });
        await this.repo.addEvent(conversation, "system", "NOT_CONTACTED", `TMS status is already ${shipment.status}`);
        return { conversation, sent: [] };
      }

      let conversation = await create("active");
      const sent = await this.sayAll(conversation, ndr, [{ key: OPENER[ndr.reason_code] }, { key: "footer" }]);
      conversation = await this.repo.patch(conversation.id, { contacted_at: now(), ...this.waiting(conversation) });
      return { conversation, sent };
    });
  }
  recordFailure(tenantId: string, ndr: NdrEvent): Promise<void> {
    // The TMS clock can be a little ahead of ours. The failure must still come first in the timeline.
    const at = new Date(Math.min(Date.parse(ndr.attempted_at), now().getTime()));
    return this.repo.addEvent({ tenant_id: tenantId, awb: ndr.awb }, "tms", "DELIVERY_FAILED",
      `${ndr.reason_code}: ${ndr.courier_remark} (attempt ${ndr.attempt_no})`, at);
  }

  // ================================ customer message ================================
  /** `externalId` is the sender's id of the message. WhatsApp may deliver one twice; we act on it once. */
  handle(conversationId: string, message: string, externalId?: string): Promise<string[]> {
    return withLock(conversationId, async () => {
      let conv = await this.load(conversationId);
      const onCall = conv.call_state === "answered";
      const messageId = await this.repo.addMessage(conv.id, { author: "customer", text: message, channel: onCall ? "voice" : "chat", externalId });
      if (!messageId) return [];
      await this.repo.addEvent(conv, "customer", "CUSTOMER_MESSAGE", message.slice(0, 200));
      if (conv.call_state === "ringing") conv = await this.repo.patch(conv.id, { call_state: "ended" }); // they answered in the chat

      const ndr = await this.ndr(conv);
      if (conv.outcome === "opt_out" || (await this.optedOut(conv.tenant_id, ndr))) return this.afterStop(conv, message);
      if (isStop(message)) return this.optOut(conv, ndr);
      if (conv.state === "human") {
        await this.repo.patch(conv.id, {}); // moves it up in the desk's list
        return [];
      }

      // Something confirmed earlier may still be on its way to the TMS. Finish that first.
      const settled = await this.settle(conv, ndr, "live");
      conv = settled.conv;
      if (settled.stillPending) return [...settled.sent, ...(await this.sayAll(conv, ndr, [{ key: "saving" }]))];

      const { reading, usage } = await understand(message, {
        draft: conv.draft, reason: conv.reason_code, brand: conv.brand, customerName: ndr.customer.name,
        readyAnswers: this.choices(conv),
      }, await this.affordableLlm());
      await this.repo.setMessageMeta(messageId, { understood: summary(reading) });
      if (usage) await this.repo.addLlmCall({ conversation_id: conv.id, ...usage });
      if (reading.intents.has("opt_out")) return [...settled.sent, ...(await this.optOut(conv, ndr))];

      const brand = this.brands.get(conv.brand);
      if (reading.language && speakable(brand, reading.language) !== conv.language) {
        conv = await this.repo.patch(conv.id, { language: speakable(brand, reading.language) });
      }
      if (reading.intents.has("disputes_attempt") && !conv.draft.notes.disputed) {
        await this.repo.addEvent(conv, "customer", "ATTEMPT_DISPUTED", `The courier wrote "${ndr.courier_remark}". The customer says that is not true.`);
      }

      // We said goodbye, or the desk has it. Only a message with real content brings the agent back.
      const waitingForDesk = conv.state === "needs_ops" && !["no_reply", "says_already_paid"].includes(conv.ops_reason ?? "");
      if (conv.state === "closed" || waitingForDesk) {
        const content = wantsSomething(reading)
          || (conv.state === "closed" && reading.intents.has("wants_human"))
          || (conv.draft.asked === "confirm" && reading.intents.has("confirm_yes"));
        if (!content || (reading.intents.has("abusive") && conv.state === "closed")) return settled.sent;
      }

      const ctx: PolicyContext = {
        draft: conv.draft, reason: conv.reason_code, brand, onFile: ndr.address,
        pin: reading.address.pincode ? await this.checkPincode(conv, reading.address.pincode) : null,
      };
      const decision = decide(ctx, reading);
      if (decision.commit) return [...settled.sent, ...(await this.commit(conv, ndr, decision.draft, decision.commit))];

      if (decision.state === "needs_ops" && conv.ops_reason === decision.opsReason) conv = await this.repo.patch(conv.id, { draft: decision.draft }); // they know
      else if (decision.state === "needs_ops") conv = await this.giveToDesk(conv, decision.opsReason ?? "unknown", { draft: decision.draft });
      else {
        const patch: ConversationPatch = { draft: decision.draft, state: decision.state, timer_at: null };
        if (decision.outcome) patch.outcome = decision.outcome;
        if (decision.state === "active") Object.assign(patch, this.waiting(conv));
        if (decision.state === "closed") patch.resolved_at = conv.resolved_at ?? now();
        conv = await this.repo.patch(conv.id, patch);
        if (decision.state === "closed") await this.repo.addEvent(conv, "agent", "CLOSED", decision.outcome ?? "");
      }
      return [...settled.sent, ...(await this.sayAll(conv, ndr, decision.replies))];
    });
  }

  /** They said STOP before, here or on another shipment. We never write again, but a person can still act. */
  private async afterStop(conv: Conversation, message: string): Promise<string[]> {
    const reading = readWithRules(message, { brand: conv.brand });
    if (!isStop(message) && conv.state !== "human" && (wantsSomething(reading) || reading.intents.has("wants_human"))) {
      await this.giveToDesk(conv, "wrote_after_stop");
    }
    return [];
  }

  /** Ready answers to the open question, for the buttons in the chat and the keys on the phone. */
  choices(conv: Conversation, language = conv.language): string[] {
    return conv.state === "active" || (conv.state === "needs_ops" && conv.draft.notes.paid) ? choices(conv.draft, { reason: conv.reason_code, brand: this.brands.get(conv.brand) }, language) : [];
  }

  private async checkPincode(conv: Conversation, pincode: string): Promise<PolicyContext["pin"]> {
    if (!/^[1-9]\d{5}$/.test(pincode)) return "bad_format"; // no need to spend a TMS call
    try {
      const r = await (await this.tms(conv.tenant_id)).getPincode(pincode, { deadlineMs: 30_000 });
      return !r.valid ? "bad_format" : r.serviceable ? "ok" : "unserviceable";
    } catch {
      return "unknown"; // the TMS checks again when we write the address
    }
  }

  // ================================ saving to the TMS ================================
  private async commit(conv: Conversation, ndr: NdrEvent, draft: Draft, writes: Write[]): Promise<string[]> {
    const conflict = await this.conflict(conv, writes);
    if (conflict) {
      conv = await this.giveToDesk(conv, conflict);
      return this.sayAll(conv, ndr, [{ key: "to_desk" }]);
    }
    const done: Reply[] = [];
    let pending = false;
    for (const write of writes) {
      const result = await this.writebacks.submit(conv, write, "agent");
      if (result.status === "failed") return this.rejected(conv, ndr, draft, write, result.code, done);
      if (result.status === "pending") pending = true;
      else done.push(markSaved(draft, write, result.shipment));
    }
    if (pending) {
      draft.asked = "none";
      conv = await this.repo.patch(conv.id, { draft, timer_at: null });
      return this.sayAll(conv, ndr, [...done, { key: "saving" }]);
    }
    return this.finish(conv, ndr, draft, done);
  }

  /** All writes are in. Close the case, or ask for the delivery slot that is still missing. */
  private async finish(conv: Conversation, ndr: NdrEvent, draft: Draft, done: Reply[]): Promise<string[]> {
    const outcome = draft.saved.rto ? "rto" : draft.saved.slot ? "reattempt" : draft.saved.address ? "address_update" : "prepaid";
    const solved = draft.saved.rto || !!draft.saved.slot;
    const replies = [...done];
    if (solved) draft.asked = "none";
    else {
      draft.asked = "none";
      replies.push(...nextQuestion(draft, { reason: conv.reason_code, onFile: ndr.address, brand: this.brands.get(conv.brand) }));
    }
    // Somebody who says they paid already stays on the desk's list, also with a booking.
    const next: ConversationPatch = draft.notes.paid ? { state: "needs_ops", ops_reason: "says_already_paid" } : { state: solved ? "resolved" : "active", ops_reason: null };
    conv = await this.repo.patch(conv.id, {
      draft, outcome, ...next,
      ...(solved ? { resolved_at: now(), timer_at: null } : draft.notes.paid ? {} : this.waiting(conv)),
    });
    return this.sayAll(conv, ndr, replies);
  }

  /** The TMS said no (4xx). Ask again when the customer can fix it, otherwise get a person. */
  private async rejected(conv: Conversation, ndr: NdrEvent, draft: Draft, write: Write, code: string, done: Reply[]): Promise<string[]> {
    let replies: Reply[];
    if (write.action === "reattempt" && ["BAD_DATE", "SUNDAY", "BAD_SLOT", "SLOT_OVER"].includes(code)) {
      draft.date = null;
      draft.slot = null;
      draft.asked = "slot";
      replies = [...(code === "SLOT_OVER" ? [{ key: "slot_passed" as const, vars: { date: bookableDates()[0]! } }] : []), { key: "ask_slot" }];
    } else if (write.action === "address" && ["NOT_SERVICEABLE", "BAD_PINCODE"].includes(code)) {
      delete draft.address.pincode;
      draft.badPins++;
      draft.asked = "address";
      replies = [{ key: code === "BAD_PINCODE" ? "bad_pincode" : "unserviceable", vars: { pincode: write.payload.pincode } },
        { key: "ask_address", vars: { missing: ["pincode"] } }];
    } else {
      conv = await this.giveToDesk(conv, `tms_rejected_${code.toLowerCase()}`, { draft });
      return this.sayAll(conv, ndr, [...done, { key: "to_desk" }]);
    }
    conv = await this.repo.patch(conv.id, { draft, state: "active", ...this.waiting(conv) });
    return this.sayAll(conv, ndr, [...done, ...replies]);
  }

  /** A conversation can last hours. Check that nobody else changed the shipment meanwhile. */
  private async conflict(conv: Conversation, writes: Write[]): Promise<string | null> {
    if (conv.checked_at && now().getTime() - new Date(conv.checked_at).getTime() < RECHECK_AFTER_MS) return null;
    if (!writes.some((w) => w.action === "reattempt" || w.action === "rto")) return null;
    try {
      const s = await (await this.tms(conv.tenant_id)).getShipment(conv.awb, { deadlineMs: 20_000 });
      await this.repo.patch(conv.id, { checked_at: now() });
      if (s.status === "NDR") return null;
      if (/REATTEMPT/.test(s.status)) {
        const ours = conv.draft.saved.slot;
        const wanted = writes.find((w) => w.action === "reattempt");
        const same = wanted?.action === "reattempt" && s.next_attempt?.date === wanted.payload.date && s.next_attempt.slot === wanted.payload.slot;
        return ours || same || writes[0]!.action === "rto" ? null : "already_booked_by_someone_else";
      }
      return /RTO/.test(s.status) && writes[0]!.action === "rto" ? null : `tms_status_${s.status.toLowerCase()}`;
    } catch {
      return null; // the write itself has retries and the outbox behind it
    }
  }

  /** Sends what is still pending for this conversation and tells the customer once it is in. */
  private async settle(conv: Conversation, ndr: NdrEvent, lane: Lane): Promise<{ conv: Conversation; sent: string[]; stillPending: boolean }> {
    const pending = (await this.repo.writebacks(conv.tenant_id, conv.awb)).filter((w) => w.conversation_id === conv.id && w.status === "pending" && w.action !== "opt-out");
    if (pending.length === 0) return { conv, sent: [], stillPending: false };
    const draft = conv.draft;
    const done: Reply[] = [];
    for (const row of pending) {
      const result: WriteResult = await this.writebacks.send(row, conv, "agent", lane);
      if (result.status === "pending") {
        conv = await this.repo.patch(conv.id, { draft });
        return { conv, sent: await this.sayAll(conv, ndr, done), stillPending: true };
      }
      if (result.status === "failed") {
        if (conv.state === "human") return { conv, sent: [], stillPending: false }; // the timeline tells the person
        const sent = await this.rejected(conv, ndr, draft, row, result.code, done);
        return { conv: await this.load(conv.id), sent, stillPending: false };
      }
      done.push(markSaved(draft, row, result.shipment));
    }
    const sent = await (conv.state === "human" ? this.savedForDesk(conv, ndr, done) : this.finish(conv, ndr, draft, done));
    return { conv: await this.load(conv.id), sent, stillPending: false };
  }

  private async optOut(conv: Conversation, ndr: NdrEvent): Promise<string[]> {
    await this.repo.addOptOut(optOutScope(conv.tenant_id, ndr)); // ours first: it works even when the TMS is down
    const sent = await this.sayAll(conv, ndr, [{ key: "opted_out" }]);
    conv = await this.repo.patch(conv.id, { state: "closed", outcome: "opt_out", timer_at: null, resolved_at: now(), ops_reason: null });
    await this.writebacks.submit(conv, { action: "opt-out", payload: {} }, "agent");
    return sent;
  }

  // ================================ background jobs ================================
  /** One reminder, then one phone call if the brand wants it, then the desk. Never a second reminder. */
  async runTimers(): Promise<void> {
    for (const due of await this.repo.dueTimers()) {
      await this.onTimer(due.id).catch((err) => log.error("timer.failed", { awb: due.awb, error: String(err) }));
    }
  }
  /** `force` runs the next step now instead of waiting for it. Used by the console and the tests. */
  onTimer(id: string, force = false): Promise<void> {
    return withLock(id, async () => {
      let conv = await this.load(id);
      if (conv.state !== "active" || (!force && (!conv.timer_at || new Date(conv.timer_at) > now()))) return;
      if (conv.call_state === "ringing") {
        conv = await this.repo.patch(conv.id, { call_state: "missed" });
        await this.repo.addEvent(conv, "customer", "CALL_MISSED", `Not answered in ${config.ringSeconds} seconds`);
        await this.giveToDesk(conv, "no_reply");
        return;
      }
      const ndr = await this.ndr(conv);
      if (!(await this.stillOpen(conv, ndr))) return;
      if (conv.reminders === 0) {
        const draft = conv.draft;
        const question = this.openQuestion(conv, ndr, draft);
        conv = await this.repo.patch(conv.id, { draft, reminders: 1, timer_at: minutes(config.handoffAfterMin) });
        await this.repo.addEvent(conv, "agent", "REMINDER_SENT", "Customer did not reply");
        await this.sayAll(conv, ndr, [{ key: "reminder" }, ...question], true);
      } else if (this.brands.get(conv.brand).voice && !conv.call_state && this.goodHour(conv)) {
        await this.ring(conv, "agent");
      } else {
        // Still "answered" after an hour of silence: they closed the page without hanging up.
        await this.giveToDesk(conv, "no_reply", conv.call_state === "answered" ? { call_state: "ended" } : {});
      }
    });
  }
  /** Before we contact somebody first: is there still something to ask? When the TMS cannot tell, we wait. */
  private async stillOpen(conv: Conversation, ndr: NdrEvent): Promise<boolean> {
    let shipment: Shipment;
    try {
      shipment = await (await this.tms(conv.tenant_id)).getShipment(conv.awb, { lane: "background", deadlineMs: 20_000 });
    } catch {
      await this.repo.patch(conv.id, { timer_at: minutes(5) });
      return false;
    }
    if (shipment.opted_out || (await this.optedOut(conv.tenant_id, ndr))) {
      await this.repo.patch(conv.id, { state: "closed", outcome: "opt_out", timer_at: null });
      return false;
    }
    if (shipment.status === "NDR") return true;
    await this.repo.patch(conv.id, { state: "resolved", outcome: conv.outcome ?? "already_handled", timer_at: null, resolved_at: now() });
    await this.repo.addEvent(conv, "system", "CLOSED", `TMS status is already ${shipment.status}`);
    return false;
  }
  /** The question that is still open, asked again. */
  openQuestion(conv: Conversation, ndr: NdrEvent, draft: Draft): Reply[] {
    if (draft.asked === "opener" && !draft.addressOpen && conv.reason_code === "CUSTOMER_REFUSED") return [{ key: "ask_keep" }];
    return nextQuestion(draft, { reason: conv.reason_code, onFile: ndr.address, brand: this.brands.get(conv.brand) });
  }

  /** Lets the customer's phone ring. What happens after they pick up is in voice.ts. */
  private async ring(conv: Conversation, actor: string): Promise<void> {
    await this.repo.patch(conv.id, {
      state: "active", ops_reason: null, reminders: 1, call_state: "ringing", call_at: now(),
      timer_at: new Date(now().getTime() + config.ringSeconds * 1000),
    });
    await this.repo.addEvent(conv, actor, "CALL_STARTED", "Phone call to the customer");
  }
  /** Real customers are not called at night. Nobody is woken by a test, so the test hooks and test NDRs may ring at any hour. */
  private goodHour(conv: Conversation): boolean {
    return conv.source === "eval" || isTestShipment(conv.awb) || isWithinHours(now(), config.contactFromHour, config.contactToHour);
  }

  /** Retries writes the TMS has not confirmed, and tells the customer when they are in. */
  async drainWritebacks(): Promise<void> {
    for (const row of await this.repo.dueWritebacks()) {
      await withLock(row.conversation_id, async () => {
        const conv = await this.load(row.conversation_id);
        if (row.action === "opt-out") await this.writebacks.send(row, conv, "agent", "background");
        else await this.settle(conv, await this.ndr(conv), "background");
      }).catch((err) => log.error("outbox.failed", { awb: row.awb, error: String(err) }));
    }
  }

  // ================================ the desk ================================
  callCustomer(id: string, name: string): Promise<void> {
    return withLock(id, async () => {
      const conv = await this.load(id);
      if (await this.optedOut(conv.tenant_id, await this.ndr(conv))) throw new NotAllowed("This customer opted out. No messages and no calls.");
      if (conv.state !== "active" && !(conv.state === "needs_ops" && conv.ops_reason === "no_reply")) {
        throw new NotAllowed("The automatic call is for customers who do not answer. Here a person should talk to them.");
      }
      if (conv.call_state === "ringing") throw new NotAllowed("The phone is already ringing.");
      if (conv.call_state === "answered") throw new NotAllowed("The customer is on the phone right now.");
      if (!this.goodHour(conv)) throw new NotAllowed(`We call between ${config.contactFromHour}:00 and ${config.contactToHour}:00 only.`);
      await this.ring(conv, `desk:${name}`);
    });
  }
  takeOver(id: string, name: string): Promise<Conversation> {
    return withLock(id, async () => {
      const before = await this.load(id);
      const conv = await this.repo.patch(id, {
        state: "human", agent_name: name, timer_at: null, ...(before.call_state === "ringing" ? { call_state: "ended" as const } : {}),
      });
      await this.repo.addEvent(conv, `desk:${name}`, "TAKEN_OVER", `${name} took over from the agent`);
      return conv;
    });
  }
  handBack(id: string, name: string): Promise<Conversation> {
    return withLock(id, async () => {
      let conv = await this.load(id);
      const solved = conv.draft.saved.rto || !!conv.draft.saved.slot;
      if (conv.outcome === "opt_out") conv = await this.repo.patch(id, { state: "closed", ops_reason: null });
      else conv = await this.repo.patch(id, solved
        ? { state: "resolved", timer_at: null, ops_reason: null, resolved_at: conv.resolved_at ?? now() }
        : { state: "active", ops_reason: null, ...this.waiting(conv) });
      await this.repo.addEvent(conv, `desk:${name}`, "HANDED_BACK", `${name} gave it back to the agent`);
      return conv;
    });
  }
  /** A message from a person: their own words, or a ready sentence in the customer's language. Same rules as for the agent. */
  deskSay(id: string, name: string, say: string | Reply): Promise<void> {
    return withLock(id, async () => {
      const conv = await this.load(id);
      const ndr = await this.ndr(conv);
      if (conv.state !== "human") throw new NotAllowed("Take over the conversation first.");
      if (await this.optedOut(conv.tenant_id, ndr)) throw new NotAllowed("This customer opted out. Legal does not allow any more messages.");
      const text = typeof say === "string" ? say : this.text(conv, ndr, [say]);
      if (promisesMoney(text)) throw new NotAllowed("This reads like a promise of a refund, discount or free delivery. Nobody may promise that.");
      const english = typeof say === "string" || conv.language === "en" ? undefined : this.text(conv, ndr, [say], "en");
      await this.repo.addMessage(id, { author: "desk", text, ...(english ? { meta: { english } } : {}) });
      await this.repo.addEvent(conv, `desk:${name}`, "DESK_MESSAGE", text.slice(0, 200));
      await this.repo.patch(id, {});
    });
  }
  /** A write-back made by a person. It uses the same outbox, so it is just as safe to retry. */
  deskWrite(id: string, name: string, write: Write): Promise<WriteResult> {
    return withLock(id, async () => {
      const conv = await this.load(id);
      if (conv.state !== "human") throw new NotAllowed("Take over the conversation first.");
      if (write.action === "reattempt" && !bookableDates(write.payload.slot).includes(write.payload.date)) {
        throw new NotAllowed("That slot is not possible: today to 3 days ahead, no Sundays, and not in the past.");
      }
      const result = await this.writebacks.submit(conv, write, `desk:${name}`);
      if (result.status === "failed") throw new NotAllowed(`The TMS rejected it: ${result.code}`);
      if (result.status === "succeeded") {
        const done = markSaved(conv.draft, write, result.shipment);
        await this.savedForDesk(conv, await this.ndr(conv), result.shipment ? [done] : []); // no shipment: it was booked before, the customer knows
      }
      return result;
    });
  }
  /** A person has this case. Note what is saved and confirm it to the customer, but leave the case with the person. */
  private async savedForDesk(conv: Conversation, ndr: NdrEvent, done: Reply[]): Promise<string[]> {
    const { saved } = conv.draft;
    conv.draft.asked = "none";
    conv = await this.repo.patch(conv.id, {
      draft: conv.draft, outcome: saved.rto ? "rto" : saved.slot ? "reattempt" : conv.outcome,
      ...(saved.rto || saved.slot ? { resolved_at: now() } : {}),
    });
    return this.sayAll(conv, ndr, done);
  }

  // ================================ talking ================================
  /** When to act if the customer stays silent. A reminder is never sent at night. */
  waiting(conv: Conversation): Pick<ConversationPatch, "timer_at"> {
    if (conv.reminders > 0) return { timer_at: minutes(config.handoffAfterMin) };
    const at = minutes(config.reminderAfterMin);
    return { timer_at: isTestShipment(conv.awb) ? at : withinHours(at, config.contactFromHour, config.contactToHour) };
  }
  text(conv: Conversation, ndr: NdrEvent, replies: Reply[], language = conv.language): string {
    const base: Vars = {
      name: ndr.customer.name.split(" ")[0]!, brand: ndr.brand, item: ndr.items.map((i) => i.name).join(", "), amount: ndr.cod_amount,
      formal: this.brands.get(ndr.brand).tone === "formal", dates: bookableDates(), prepaid: conv.draft.saved.prepaid || !!conv.draft.notes.paid, reason: conv.reason_code,
      line1: ndr.address.line1, landmark: ndr.address.landmark ?? null, city: ndr.address.city, pincode: ndr.address.pincode,
      voice: conv.call_state === "answered", agent: conv.agent_name ?? "",
    };
    return replies.map((reply) => render(language, reply, base)).join("\n\n");
  }
  async sayAll(conv: Conversation, ndr: NdrEvent, replies: Reply[], together = false): Promise<string[]> {
    if (replies.length === 0) return [];
    // Short lead-ins ("Sorry, I did not understand that.") read better in one bubble with the question.
    const bubbles = together || replies.every((r) => !r.key.startsWith("done_")) ? [replies] : replies.map((r) => [r]);
    const sent: string[] = [];
    for (const bubble of bubbles) sent.push(...(await this.say(conv, ndr, bubble)));
    return sent;
  }
  /** The only place where the agent talks. Two last checks: nobody who said STOP, and no promise of money. */
  private async say(conv: Conversation, ndr: NdrEvent, replies: Reply[]): Promise<string[]> {
    const kind = replies.map((r) => r.key).join("+");
    if (kind !== "opted_out" && (await this.optedOut(conv.tenant_id, ndr))) return [];
    const text = this.text(conv, ndr, replies);
    if (promisesMoney(text)) throw new Error(`Blocked a message that promises money (${kind})`);
    const meta: MessageMeta = { replies, ...(conv.language === "en" ? {} : { english: this.text(conv, ndr, replies, "en") }) };
    await this.repo.addMessage(conv.id, { author: "agent", text, kind, channel: conv.call_state === "answered" ? "voice" : "chat", meta });
    await this.repo.addEvent(conv, "agent", "AGENT_MESSAGE", (meta.english ?? text).slice(0, 200)); // English, for whoever reads the timeline
    return [text];
  }

  // ================================ helpers ================================
  async giveToDesk(conv: Conversation, reason: string, patch: ConversationPatch = {}): Promise<Conversation> {
    conv = await this.repo.patch(conv.id, { ...patch, state: "needs_ops", ops_reason: reason, timer_at: null });
    await this.repo.addEvent(conv, "agent", "HANDED_TO_DESK", reason);
    return conv;
  }
  private optedOut(tenantId: string, ndr: NdrEvent): Promise<boolean> {
    return this.repo.isOptedOut(optOutScope(tenantId, ndr));
  }
  /** Null when today's budget is used up. Then the rules read alone. */
  private async affordableLlm(): Promise<Llm | null> {
    return this.llm && (await this.repo.llmCostSince(startOfToday())) < config.llmDailyBudgetInr ? this.llm : null;
  }
  async load(id: string): Promise<Conversation> {
    const conv = await this.repo.conversation(id);
    if (!conv) throw new NotFound(`No conversation ${id}`);
    return conv;
  }
  async ndr(conv: Conversation): Promise<NdrEvent> {
    const ndr = await this.repo.ndrByAwb(conv.tenant_id, conv.awb);
    if (!ndr) throw new NotFound(`No NDR for ${conv.awb}`);
    return ndr;
  }
}

const wantsSomething = (r: Understanding): boolean =>
  !!r.day || !!r.slot || hasAnyAddress(r.address) || WANTS_SOMETHING.some((i) => r.intents.has(i));

/** What the console shows under a customer message, so that a wrong booking can be explained later. */
const summary = (r: Understanding): NonNullable<MessageMeta["understood"]> => ({
  by: r.by, intents: [...r.intents], slot: r.slot, topic: r.topic, address: hasAnyAddress(r.address),
  date: r.day ? resolveDay(r.day, r.slot === "any" ? null : r.slot).date : null,
});

/** Copies a finished write into the draft and returns the sentence for the customer. */
function markSaved(d: Draft, write: Write, shipment: Shipment | null): Reply {
  switch (write.action) {
    case "address":
      d.saved.address = true;
      return { key: "done_address" };
    case "payment-mode":
      d.saved.prepaid = true;
      return { key: "done_prepaid", vars: { link: shipment?.payment_link ?? "" } };
    case "rto":
      d.saved.rto = true;
      return { key: "done_rto" };
    case "reattempt":
      d.saved.slot = { date: write.payload.date, slot: write.payload.slot };
      return { key: "done_slot", vars: { ...d.saved.slot, prepaid: d.saved.prepaid || !!d.notes.paid } };
    case "opt-out":
      return { key: "opted_out" };
  }
}
