// What the codes in our data are called on the screen.
export const QUEUES = [
  ["needs_ops", "Needs the desk"], ["human", "With a person"], ["active", "With the agent"], ["done", "Done"], ["not_contacted", "Not contacted yet"], ["", "All shipments"],
];
export const REASONS = {
  CUSTOMER_NOT_REACHABLE: "Not reachable", ADDRESS_ISSUE: "Address issue", FUTURE_DELIVERY_REQUESTED: "Asked for later",
  CUSTOMER_REFUSED: "Refused", COD_NOT_READY: "Cash not ready",
};
export const OUTCOMES = {
  reattempt: "Re-attempt booked", address_update: "Address fixed, no slot yet", prepaid: "Switched to prepaid, no slot yet", rto: "Return confirmed",
  opt_out: "Opted out", closed_politely: "Ended politely", already_handled: "Already solved in the TMS", replaced: "Replaced by a newer chat",
};
export const WHY_DESK = {
  no_reply: "No reply", customer_asked_for_person: "Asked for a person", says_already_received: "Says it was delivered", says_already_paid: "Says it is already paid",
  wrong_number: "Wrong number", wants_delivery_after_return: "Wants it after confirming the return", second_change_after_booking: "Wants to change the booking again",
  no_valid_pincode: "No valid pincode after three tries", not_understood: "Agent did not understand", brand_does_not_allow_return: "Brand does not allow returns by the agent",
  already_booked_by_someone_else: "Someone else already booked a slot", wrote_after_stop: "Opted out, then wrote again", message_for_courier: "Has a message for the courier",
  courier_did_not_come_again: "Courier did not come again",
};
export const whyDesk = (reason) => WHY_DESK[reason] ?? (reason ?? "").replace("tms_rejected_", "TMS rejected it: ").replace("tms_status_", "TMS status is already ").replaceAll("_", " ");
export const LANGUAGES = { en: "English", hinglish: "Hinglish", hi: "Hindi", ta: "Tamil" };
export const SOURCES = { simulated: "simulated", eval: "test" };

export const EVENTS = {
  DELIVERY_FAILED: "Delivery failed", AGENT_MESSAGE: "Agent wrote", CUSTOMER_MESSAGE: "Customer wrote", DESK_MESSAGE: "Desk wrote", REMINDER_SENT: "Reminder sent",
  HANDED_TO_DESK: "Handed to the desk", TAKEN_OVER: "Taken over", HANDED_BACK: "Handed back", CLOSED: "Closed", NOT_CONTACTED: "Not contacted",
  REATTEMPT_SCHEDULED: "TMS: re-attempt scheduled", ADDRESS_UPDATED: "TMS: address updated", PAYMENT_LINK_SENT: "TMS: switched to prepaid", RTO_CONFIRMED: "TMS: return confirmed",
  OPTED_OUT: "TMS: opted out", WRITE_PENDING: "TMS did not confirm yet", WRITE_REJECTED: "TMS rejected a write", DUPLICATE_SKIPPED: "Duplicate booking avoided",
  ATTEMPT_DISPUTED: "Customer disputes the courier's remark",
  CALL_STARTED: "Phone is ringing", CALL_ANSWERED: "Call answered", CALL_MISSED: "Call not answered", CALL_DECLINED: "Call declined", CALL_ENDED: "Call ended",
};
/** Events worth showing between the messages. The messages themselves are already there. */
export const IN_THREAD = new Set([
  "REMINDER_SENT", "HANDED_TO_DESK", "TAKEN_OVER", "HANDED_BACK", "REATTEMPT_SCHEDULED", "ADDRESS_UPDATED", "PAYMENT_LINK_SENT", "RTO_CONFIRMED", "OPTED_OUT",
  "WRITE_PENDING", "WRITE_REJECTED", "DUPLICATE_SKIPPED", "ATTEMPT_DISPUTED", "CALL_STARTED", "CALL_ANSWERED", "CALL_MISSED", "CALL_DECLINED", "CALL_ENDED",
]);
export function eventNote(e) {
  if (e.kind === "DELIVERY_FAILED") return e.detail.replace(/^[A-Z_]+/, (code) => REASONS[code] ?? code);
  if (e.kind === "HANDED_TO_DESK") return whyDesk(e.detail);
  if (e.kind === "CLOSED") return OUTCOMES[e.detail] ?? e.detail;
  if (e.kind === "TAKEN_OVER" || e.kind === "HANDED_BACK") return e.actor?.replace("desk:", "by ") ?? "";
  if (e.kind === "WRITE_REJECTED") return e.detail.replace(/[A-Z_]+$/, (code) => code.toLowerCase().replaceAll("_", " "));
  return e.detail.replace(/\d{4}-\d\d-\d\d/, sayDate);
}

/** Short names for the ready sentences of the desk. */
export const SENTENCES = { desk_hello: "Say hello", desk_checking: "Checking it", desk_address: "Ask for the address", ask_slot: "Ask for a slot", desk_else: "Anything else?" };

export const INTENTS = {
  confirm_yes: "yes", confirm_no: "no", wants_delivery: "wants the parcel", refuses_order: "does not want it", never_ordered: "never ordered it",
  pay_online: "wants to pay online", pay_cash: "will pay cash", asks_discount_or_refund: "asks for money off", opt_out: "STOP", abusive: "angry", off_topic: "off topic",
  wants_human: "wants a person", already_received: "already has it", wrong_person: "wrong number", address_is_correct: "address is right", no_landmark: "no landmark",
  disputes_attempt: "says nobody came", change_day: "change the day", change_time: "change the time", change_address: "change the address",
  call_before_delivery: "call before coming", someone_else_receives: "someone else takes it", question: "has a question", greeting: "says hello", thanks: "thanks", already_paid: "says it is paid",
};
/** One line for the desk: what the agent read in a customer's message. */
export function understood(u) {
  const parts = u.intents.map((i) => INTENTS[i] ?? i);
  if (u.date) parts.push(sayDate(u.date));
  if (u.slot) parts.push(u.slot === "any" ? "any time" : u.slot);
  if (u.address) parts.push("gives an address");
  return `${parts.join(", ") || "nothing it could use"}${u.by === "llm" ? " (AI)" : ""}`;
}
export const sayDate = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
export const duration = (sec) => sec === null ? "–" : sec < 1 ? "under 1 s" : sec < 60 ? `${Math.round(sec)} s` : sec < 5400 ? `${Math.round(sec / 60)} min` : `${(sec / 3600).toFixed(1)} h`;
export const rupees = (n, digits = 2) => (n === null ? "–" : `₹${n.toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`);
export const percent = (part, whole) => (whole ? `${Math.round((100 * part) / whole)}%` : "–");
