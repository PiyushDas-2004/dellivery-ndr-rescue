/**
 * The agent's decisions, as one pure function: (what we know, what the customer said) -> what to do.
 * No I/O here, so every business rule can be read and tested in this file.
 */
import type { BrandConfig } from "../brands.js";
import type { ReasonCode, Shipment, Slot, Write } from "../tms/types.js";
import type { ConvState } from "../repo.js";
import { cityForPincode, hasAnyAddress, mergeLine1 } from "./address.js";
import { istDate } from "../clock.js";
import { bookableDates, resolveDay, slotOpen } from "./dates.js";
import type { Draft } from "./state.js";
import type { Reply, Vars } from "./templates.js";
import type { Intent, Topic, Understanding } from "./understanding.js";

export interface PolicyContext {
  draft: Draft;
  reason: ReasonCode;
  brand: BrandConfig;
  onFile: Shipment["address"];
  /** Result of the pincode check for this message. "unknown" = the TMS could not tell us. */
  pin: "ok" | "bad_format" | "unserviceable" | "unknown" | null;
}
export interface Decision {
  draft: Draft;
  replies: Reply[];
  state: ConvState;
  outcome?: string;
  /** Why a person has to look at this. */
  opsReason?: string;
  /** The customer said yes: save these, in this order. */
  commit?: Write[];
}

const MAX_UNCLEAR = 3;
const MAX_BAD_PINS = 3;
const MAX_REBOOKINGS = 1;
const ANSWERS: Record<Topic, Reply["key"]> = {
  amount: "a_amount", item: "a_item", who_are_you: "a_who", where_is_it: "a_where",
  is_this_safe: "a_safe", exact_time: "a_time", why_failed: "a_why", address_on_file: "a_address", other: "a_other",
};

export function decide(ctx: PolicyContext, u: Understanding): Decision {
  const d: Draft = structuredClone(ctx.draft);
  const has = (i: Intent) => u.intents.has(i);
  const reply = (replies: Reply[], state: ConvState = "active", extra: Partial<Decision> = {}): Decision =>
    // Who says "I already paid" stays on the desk's list, whatever else we agree on.
    d.notes.paid && (state === "active" || state === "resolved")
      ? { draft: d, replies: [...first, ...replies], state: "needs_ops", opsReason: "says_already_paid", ...extra }
      : { draft: d, replies: [...first, ...replies], state, ...extra };
  const toDesk = (key: Reply["key"], opsReason: string): Decision => reply([{ key }], "needs_ops", { opsReason });

  const wantsToChange = has("change_day") || has("change_time") || has("change_address");
  const forCourier = has("call_before_delivery") || has("someone_else_receives") || !!u.phone;
  const givesDetails = !!u.day || !!u.slot || hasAnyAddress(u.address) || wantsToChange || forCourier
    || (["pay_online", "pay_cash", "refuses_order", "never_ordered", "wants_delivery", "address_is_correct", "no_landmark", "disputes_attempt"] as const).some(has);

  // "Nobody came": say sorry once, and tell the courier and the desk. An angry tone is fair here.
  const first: Reply[] = [];
  if (has("disputes_attempt") && !d.notes.disputed) {
    d.notes.disputed = true;
    first.push({ key: "sorry_attempt" });
  }
  // "I already paid": never ask for money twice. The desk checks it, and we go on with the delivery.
  if (has("already_paid") && !d.saved.prepaid && !d.notes.paid) {
    d.notes.paid = true;
    d.prepaid = false;
    first.push({ key: "paid" });
  }
  const mayAskOnline = ctx.brand.actions.includes("prepaid") && !d.saved.prepaid && !d.notes.paid;

  // --- 1. Reasons to stop talking ------------------------------------------------------------
  if (has("abusive") && !givesDetails && !(d.asked === "confirm" && has("confirm_yes"))) {
    return reply([{ key: "polite_close" }], "closed", { outcome: "closed_politely" });
  }
  if (has("wants_human")) return toDesk("to_desk", "customer_asked_for_person");
  if (has("already_received")) return toDesk("received", "says_already_received");
  if (has("wrong_person") && !givesDetails) return toDesk("wrong_person", "wrong_number");

  // --- 2. After everything is done -------------------------------------------------------------
  const refuses = (has("refuses_order") || has("never_ordered")) && !u.day && !hasAnyAddress(u.address) && !has("pay_online");
  if (d.saved.rto) {
    if (givesDetails && !refuses) return toDesk("after_rto", "wants_delivery_after_return");
    return reply([u.topic ? { key: ANSWERS[u.topic] } : { key: "welcome" }], "resolved");
  }
  if (d.saved.slot && d.asked === "none") {
    const booked = d.saved.slot;
    const newDate = u.day ? resolveDay(u.day, u.slot === "any" ? null : u.slot ?? booked.slot).date : booked.date;
    const newSlot = u.slot && u.slot !== "any" ? u.slot : booked.slot;
    if (has("disputes_attempt") && booked.date <= istDate()) return toDesk("to_desk", "courier_did_not_come_again");
    // The TMS takes a note only together with a booking, and a second booking is what we must avoid.
    if (forCourier && !refuses) return toDesk("to_desk", "message_for_courier");
    const wantsChange = newDate !== booked.date || newSlot !== booked.slot || hasAnyAddress(u.address) || refuses || wantsToChange
      || (has("pay_online") && !d.saved.prepaid);
    if (!wantsChange) {
      const money: Reply[] = has("asks_discount_or_refund") ? [{ key: "no_promise" }] : [];
      const answer: Reply = u.topic ? { key: ANSWERS[u.topic] } : has("thanks") ? { key: "welcome" } : { key: "already_booked", vars: booked };
      return reply(money.length ? money : [answer], "resolved");
    }
    if (!refuses && d.rebooked >= MAX_REBOOKINGS) return toDesk("to_desk", "second_change_after_booking");
    d.rebooked++;
    d.date = booked.date;
    d.slot = booked.slot;
  }

  // --- 3. Take in the new details -----------------------------------------------------------------
  const details = () => JSON.stringify([d.rto, d.prepaid, d.address, d.addressOpen, d.addressAsks, d.date, d.slot, d.notes.call, d.notes.receiver, d.notes.phone]);
  const before = details();
  const notes: Reply[] = [];

  if (has("asks_discount_or_refund")) notes.push({ key: "no_promise" });

  if (refuses) d.rto ??= has("never_ordered") ? "Customer says they did not place this order" : "Customer does not want the order";
  else if (d.rto && givesDetails) d.rto = null; // changed their mind before confirming

  if (has("pay_online") && !d.saved.prepaid && !d.notes.paid) {
    if (mayAskOnline) d.prepaid = true;
    else notes.push({ key: "prepaid_off" });
  }
  if (has("pay_cash")) d.prepaid = false;
  if (has("call_before_delivery")) d.notes.call = true;
  if (has("someone_else_receives")) d.notes.receiver = true;
  if (u.phone) d.notes.phone = u.phone;
  if (has("change_day") && !u.day) d.date = null;
  if (has("change_time") && !u.slot) d.slot = null;
  if (has("change_address") && !hasAnyAddress(u.address) && (!d.addressOpen || d.address.line1 || d.address.pincode)) {
    d.addressOpen = true;
    d.address = {};
    d.addressAsks = 0;
    d.saved.address = false;
  }

  if (hasAnyAddress(u.address)) {
    if (d.saved.address) {
      d.saved.address = false; // a second correction starts from what we saved
      d.addressAsks = 1;
    }
    d.addressOpen = true;
    if (u.address.line1) {
      const line1 = mergeLine1(d.address.line1, u.address.line1, d.asked !== "address");
      if (line1) d.address.line1 = line1;
      else {
        delete d.address.line1; // we cannot tell which part is new, so we ask for the line once more
        d.addressAsks = 0;
      }
    }
    if (u.address.landmark) d.address.landmark = u.address.landmark;
    if (u.address.pincode) {
      if (ctx.pin === "bad_format" || ctx.pin === "unserviceable") {
        d.badPins++;
        delete d.address.pincode;
        if (d.badPins >= MAX_BAD_PINS) return toDesk("to_desk", "no_valid_pincode");
        notes.push({ key: ctx.pin === "bad_format" ? "bad_pincode" : "unserviceable", vars: { pincode: u.address.pincode } });
      } else {
        d.address.pincode = u.address.pincode;
        d.address.city = cityForPincode(u.address.pincode) ?? u.address.city ?? ctx.onFile.city;
      }
    }
  }
  if (has("no_landmark")) d.address.landmark = null;
  if (has("address_is_correct")) {
    if (d.address.line1 || d.address.landmark || d.address.pincode) d.addressAsks = Math.max(d.addressAsks, 1); // the rest comes from the file
    else d.addressOpen = false;
  }

  if (u.slot) d.slot = u.slot === "any" ? d.slot ?? "morning" : u.slot;
  if (u.day) {
    const { date, problem } = resolveDay(u.day, d.slot);
    d.date = date;
    if (problem) notes.push({ key: problem, vars: { date } });
  }
  // The slot may have passed since we last looked: a changed slot, or a "yes" on the next morning.
  if (d.date && d.slot && !(bookableDates(d.slot).includes(d.date) && slotOpen(d.date, d.slot))) {
    d.date = resolveDay({ offset: 0 }, d.slot).date;
    notes.push({ key: "slot_passed", vars: { date: d.date } });
  }
  const changed = before !== details();

  // --- 4. "Yes" and "no" mean what our last question makes them mean ----------------------------------
  if (!changed && d.asked === "confirm") {
    if (has("confirm_yes") && notes.length === 0) return { draft: d, replies: [], state: "active", commit: plannedWrites(d, ctx) };
    if (has("confirm_no") && notes.length === 0) {
      if (d.rto) {
        d.rto = null;
        return reply(nextQuestion(d, ctx));
      }
      d.asked = "change";
      return reply([{ key: "what_to_change" }]);
    }
  }
  if (!changed && d.asked === "opener") {
    if (has("confirm_yes") && ctx.reason === "COD_NOT_READY" && mayAskOnline) d.prepaid = true;
    if (has("confirm_no") && ctx.reason !== "COD_NOT_READY" && ctx.reason !== "ADDRESS_ISSUE") d.rto = "Customer does not want the order";
  }

  if (!changed && d.asked === "slot" && has("confirm_no") && !u.topic && notes.length === 0) {
    d.date = null; // none of the days suits them, so do not keep offering one
    d.asked = "keep";
    return reply([{ key: "ask_keep" }]);
  }
  if (!changed && d.asked === "keep" && has("confirm_no")) d.rto = "Customer does not want the order";

  // --- 5. Nothing useful in the message -------------------------------------------------------------
  const understood = changed || notes.length > 0 || d.rto || givesDetails || has("confirm_yes") || has("confirm_no") || has("thanks") || has("greeting") || has("already_paid");
  if (u.topic && !changed) notes.push({ key: ANSWERS[u.topic] });
  else if (!understood) {
    if (++d.unclear >= MAX_UNCLEAR) return toDesk("to_desk", "not_understood");
    notes.push({ key: has("off_topic") ? "redirect" : "unclear" });
  } else d.unclear = 0;

  if (d.rto && !ctx.brand.actions.includes("rto")) return toDesk("to_desk", "brand_does_not_allow_return");
  // A discount request on its own: no_promise already names both options, so do not add a question.
  if (!changed && has("asks_discount_or_refund") && d.asked !== "confirm") return reply(notes);
  return reply([...notes, ...nextQuestion(d, ctx)]);
}

/** Works out what is still missing and asks for it, or reads everything back. */
export function nextQuestion(d: Draft, ctx: Pick<PolicyContext, "reason" | "onFile" | "brand">): Reply[] {
  if (d.rto) {
    d.asked = "confirm";
    return [{ key: "confirm_rto" }];
  }

  let addressReady = false;
  if (d.addressOpen && !d.saved.address && ctx.brand.actions.includes("address")) {
    const missing: NonNullable<Vars["missing"]> = [];
    if (!d.address.line1) missing.push("line1");
    if (d.address.landmark === undefined) missing.push("landmark");
    if (!d.address.pincode) missing.push("pincode");
    const gaveNothing = missing.length === 3;
    // "My house is near the temple" only adds to an address that nobody called wrong.
    const onlyLandmark = !!d.address.landmark && missing.length === 2 && ctx.reason !== "ADDRESS_ISSUE";
    const pinRejected = d.badPins > 0 && !d.address.pincode;
    if (missing.length && !onlyLandmark && (pinRejected || d.addressAsks < (gaveNothing ? 2 : 1))) {
      d.asked = "address";
      d.addressAsks++;
      return [{ key: "ask_address", vars: { missing: pinRejected && d.address.line1 ? ["pincode"] : missing } }];
    }
    if (gaveNothing) d.addressOpen = false; // asked twice: they stand by the address we have
    else {
      // Take what we still miss from the file. The read-back shows it, so the customer can object.
      d.address.line1 ??= ctx.onFile.line1;
      d.address.pincode ??= ctx.onFile.pincode;
      d.address.city ??= cityForPincode(d.address.pincode) ?? ctx.onFile.city;
      if (d.address.landmark === undefined) d.address.landmark = ctx.onFile.landmark ?? null;
      addressReady = true;
    }
  }

  const slotReady = !!d.date && !!d.slot && !(d.saved.slot?.date === d.date && d.saved.slot.slot === d.slot);
  if (addressReady || slotReady || (d.prepaid && !d.saved.prepaid)) {
    d.asked = "confirm";
    return [{
      key: "confirm",
      vars: {
        ...(addressReady ? { hasAddress: true, ...d.address } : { hasAddress: false }),
        prepaid: d.prepaid && !d.saved.prepaid,
        ...(slotReady ? { date: d.date!, slot: d.slot!, notes: d.notes } : { date: undefined, slot: undefined }),
      },
    }];
  }

  const firstTime = d.asked === "opener" || d.asked === "none";
  d.asked = "slot";
  if (d.date) return [{ key: "ask_time", vars: { date: d.date } }];
  if (d.slot) return [{ key: "ask_day", vars: { slot: d.slot, dates: bookableDates(d.slot) } }];
  if (firstTime && ctx.reason === "COD_NOT_READY" && !d.saved.prepaid && !d.notes.paid && ctx.brand.actions.includes("prepaid")) {
    d.asked = "opener"; // a "yes" here still means "yes, online"
    return [{ key: "ask_cod" }];
  }
  return [{ key: "ask_slot" }];
}

/** The confirmed draft as TMS writes. Address first: the courier must not get a slot for a wrong address. */
export function plannedWrites(d: Draft, ctx: Pick<PolicyContext, "onFile">): Write[] {
  if (d.rto) return [{ action: "rto", payload: { reason: d.rto } }];
  const writes: Write[] = [];
  if (d.addressOpen && !d.saved.address && d.address.line1 && d.address.pincode) {
    writes.push({
      action: "address",
      payload: { line1: d.address.line1, landmark: d.address.landmark ?? null, city: d.address.city ?? ctx.onFile.city, pincode: d.address.pincode },
    });
  }
  if (d.prepaid && !d.saved.prepaid) writes.push({ action: "payment-mode", payload: { mode: "prepaid" } });
  if (d.date && d.slot && !(d.saved.slot?.date === d.date && d.saved.slot.slot === d.slot)) {
    const note = courierNote(d.notes);
    writes.push({ action: "reattempt", payload: { date: d.date, slot: d.slot as Slot, ...(note ? { note } : {}) } });
  }
  return writes;
}

/** What the courier reads in the app on the next run. */
export const courierNote = (n: Draft["notes"]): string => [
  n.disputed && "Customer says nobody came or called last time.",
  (n.call || n.disputed) && "Please call before delivery.",
  n.phone && `Other phone number: ${n.phone}.`,
  n.paid && "Customer says the order is already paid.",
  n.receiver && "If the customer is out, a neighbour, guard or family member will take it.",
].filter(Boolean).join(" ");
