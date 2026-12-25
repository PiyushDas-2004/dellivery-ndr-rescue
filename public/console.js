// The ops console: queues, the conversation, the shipment. Insights are in insights.js.
import { drawInsights } from "/insights.js";
import { EVENTS, IN_THREAD, LANGUAGES, OUTCOMES, QUEUES, REASONS, SENTENCES, SOURCES, duration, eventNote, percent, rupees, sayDate, understood, whyDesk } from "/labels.js";
import { api, clock, dayClock, dayOf, fillThread, h, icon, since } from "/ui.js";

const $ = (id) => document.getElementById(id);
const FILTERS = ["source", "reason", "brand", "language", "q"];
let view = "inbox";
let queue = "";
let page = 1;
let open = null; // { tenant, awb } of the shipment on the screen
let detail = null;
let tab = "shipment"; // right pane: shipment, timeline, phone
let showEnglish = localStorage.getItem("english") !== "off";
const drawn = {}; // what each part shows now, so that a refresh never wipes what somebody is typing
const changed = (part, ...values) => {
  const key = JSON.stringify(values);
  if (drawn[part] === key) return false;
  drawn[part] = key;
  return true;
};

const me = $("me");
me.value = localStorage.getItem("desk-name") || "Fatima";
me.addEventListener("change", () => localStorage.setItem("desk-name", me.value));

let toastTimer;
function toast(text) {
  $("toast").textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").textContent = ""), 6000);
}
/** Runs an action, shows its error, and refreshes the screen. */
async function act(job, done) {
  try {
    const result = await job();
    if (done) toast(typeof done === "function" ? done(result) : done);
    return result;
  } catch (err) {
    toast(err.message);
  } finally {
    await refresh();
  }
}
const options = (names) => Object.entries(names).map(([value, label]) => h("option", { value }, label));

// --- queues and numbers ------------------------------------------------------------
function drawQueues(counts) {
  if (!changed("queues", counts, queue, view)) return;
  const all = Object.values(counts).reduce((a, b) => a + b, 0);
  $("queues").replaceChildren(...QUEUES.map(([id, label]) => h("button", {
    "aria-current": String(view === "inbox" && queue === id), class: id,
    onclick: () => {
      if (innerWidth <= 820) open = null; // on a phone the list and the conversation do not fit side by side
      queue = id;
      page = 1;
      show("inbox");
    },
  }, h("span", {}, label), h("span", { class: "n" }, (id ? counts[id] ?? 0 : all).toLocaleString("en-IN")))));
  document.title = counts.needs_ops ? `(${counts.needs_ops}) NDR desk` : "NDR desk";
}

function drawSummary({ metrics: m, feed, llm, simulator, brands }) {
  const number = (label, value, note) => h("div", {}, h("dt", {}, label), h("dd", {}, value, h("small", {}, note)));
  $("numbers").replaceChildren(
    number("Contacted", m.contacted.toLocaleString("en-IN"), `${m.replied} replied`),
    number("Resolved", m.resolved.toLocaleString("en-IN"), `${percent(m.resolved, m.contacted)} of contacted`),
    number("Rescued", percent(m.rescued, m.contacted), `${m.rescued} re-attempts booked`),
    number("Time to resolve", duration(m.median_resolve_sec), "median"),
    number("Cost per rescue", rupees(m.cost_per_rescue_inr), "limit ₹10"),
  );
  const status = [];
  if (!feed.configured) status.push("No TMS key: the live feed is off.");
  else if (feed.lastPollError) status.push(`TMS feed problem: ${feed.lastPollError}`);
  else status.push(feed.lastPollAt ? `TMS read at ${clock(feed.lastPollAt)}.` : "First TMS sync is running.");
  if (m.writes_pending) status.push(`${m.writes_pending} writes wait for the TMS.`);
  status.push(`${feed.contacted_today} of ${feed.daily_cap} contacted automatically today.`, llm.enabled ? `AI: ${llm.model}.` : "AI is off, rules only.");
  if (simulator.error) status.push(`Simulation stopped: ${simulator.error}`);
  $("feed").textContent = status.join(" ");
  $("simulate").disabled = simulator.running;
  $("simulate").textContent = simulator.running ? `Simulating ${simulator.done} of ${simulator.total}` : "Simulate 10 customers";
  if ($("brand").options.length === 1) $("brand").append(...brands.map((b) => h("option", {}, b)));
}

// --- list -----------------------------------------------------------------------------
function rowStatus(r) {
  if (r.state === "needs_ops") return ["critical", `${whyDesk(r.ops_reason)}${r.call_state && r.ops_reason === "no_reply" ? ", not even to the call" : ""}`];
  if (r.state === "human") return ["person", `With ${r.agent_name ?? "a person"}`];
  if (r.call_state === "ringing") return ["waiting", "Phone is ringing"];
  if (r.state === "active") return ["waiting", r.outcome ? OUTCOMES[r.outcome] : "Waiting for a reply"];
  if (r.state) return [r.outcome === "reattempt" ? "good" : "quiet", OUTCOMES[r.outcome] ?? "Closed"];
  return ["quiet", r.tms_status === "open" ? "Not contacted yet" : "Closed in the TMS"];
}
function drawList({ rows, total, page: p, pages }) {
  if (!changed("list", rows, p, pages, open, Math.floor(Date.now() / 60_000))) return;
  $("list").replaceChildren(...(rows.length ? rows.map((r) => {
    const [tone, text] = rowStatus(r);
    const waits = r.state === "needs_ops" && r.desk_since;
    return h("button", {
      class: "item", "aria-current": String(open?.awb === r.awb && open?.tenant === r.tenant_id),
      onclick: () => { open = { tenant: r.tenant_id, awb: r.awb }; tab = "shipment"; refresh(); },
    },
      h("span", { class: "name" }, r.customer), h("time", { class: waits ? "waits" : "" }, waits ? since(r.desk_since).replace(/^\d/, "waits $&") : since(r.updated_at ?? r.attempted_at)),
      h("span", { class: `status ${tone}` }, text),
      h("span", { class: "muted" }, [r.brand, REASONS[r.reason_code], LANGUAGES[r.language], SOURCES[r.source]].filter(Boolean).join(", ")));
  }) : [h("p", { class: "empty" }, "No shipments here.")]));
  $("count").textContent = `${total.toLocaleString("en-IN")}, page ${p} of ${pages}`;
  $("prev").disabled = p <= 1;
  $("next").disabled = p >= pages;
}

// --- the conversation ----------------------------------------------------------------------
function drawDetail() {
  $("inbox").classList.toggle("reading", !!detail);
  if (!detail) {
    if (changed("frame", null)) $("middle").replaceChildren(h("div", { class: "empty" },
      h("h2", {}, "Choose a shipment"),
      h("p", {}, "You can read the conversation, take it over, and see what was written to the TMS."),
      h("p", {}, "New here? Create a test NDR and answer the agent yourself, in English, Hinglish, Hindi or Tamil."),
      h("button", { class: "primary", onclick: () => $("new-dialog").showModal() }, "New test NDR")));
    if (changed("side", null)) $("side").replaceChildren();
    return;
  }
  const { conversation: c, ndr, messages, timeline } = detail;
  if (changed("frame", c?.id ?? ndr.awb, c?.state, c?.outcome, c?.call_state, c?.reminders, c?.timer_at, c?.language, showEnglish)) drawFrame(c, ndr);
  if (c && changed("thread", c.id, messages.length, timeline.length, showEnglish, drawn.frame)) {
    fillThread($("thread"), threadItems(c, messages, timeline));
  }
  drawSide(c, ndr, timeline);
}

function close() {
  open = detail = null;
  drawDetail();
  refresh();
}
const backButton = () => h("button", { class: "back", "aria-label": "Back to the list", onclick: close }, icon("back"));

/** Everything around the messages: who it is, the actions, and the box to write in. */
function drawFrame(c, ndr) {
  if (!c) {
    const canStart = open.tenant === "live" && ndr.status !== "closed";
    $("middle").replaceChildren(h("div", { class: "frame" }, h("header", {}, backButton(), h("h2", {}, ndr.customer.name)),
      h("div", { class: "empty" }, h("p", {}, "The agent has not written to this customer yet."),
        canStart && h("button", { class: "primary", onclick: () => act(() => api(`/api/console/shipments/${ndr.awb}/start`, "POST", {})) }, "Contact this customer"))));
    return;
  }
  const url = `/api/console/conversations/${c.id}`;
  const post = (path, body = {}) => api(`${url}/${path}`, "POST", { name: me.value, ...body });
  const human = c.state === "human";
  const canCall = !["ringing", "answered"].includes(c.call_state) && (c.state === "active" || (c.state === "needs_ops" && c.ops_reason === "no_reply"));
  $("middle").replaceChildren(h("div", { class: "frame" },
    h("header", {}, backButton(),
      h("div", { class: "grow" }, h("h2", {}, ndr.customer.name), h("p", { class: "muted" }, [LANGUAGES[c.language], c.outcome ? OUTCOMES[c.outcome] : c.state !== "needs_ops" && "No outcome yet", c.state === "needs_ops" && whyDesk(c.ops_reason)].filter(Boolean).join(". "))),
      c.language !== "en" && h("label", { class: "check" }, h("input", { type: "checkbox", checked: showEnglish, onchange: (e) => {
        showEnglish = e.target.checked;
        localStorage.setItem("english", showEnglish ? "on" : "off");
        drawDetail();
      } }), "English"),
      canCall && h("button", { onclick: () => { tab = "phone"; act(() => post("call"), "The customer's phone is ringing."); } }, "Call customer"),
      human ? h("button", { onclick: () => act(() => post("handback"), "The agent has it again.") }, "Hand back to agent")
        : h("button", { class: "primary", onclick: () => act(() => post("takeover"), "You have it. The agent stays silent.") }, "Take over")),
    h("div", { class: "bubbles", id: "thread" }),
    human ? composer(post) : h("footer", { class: "note" }, h("p", { class: "grow" }, whatNext(c)),
      c.state === "active" && c.call_state !== "answered" && h("button", { onclick: () => act(() => post("skip-wait")) }, c.call_state === "ringing" ? "Do not wait" : c.reminders ? "Next step now" : "Send reminder now"))));
}
function whatNext(c) {
  if (c.state === "needs_ops") return "This one is yours. Take over to reply or to write to the TMS.";
  if (c.state !== "active") return "The agent has finished. It answers again if the customer writes.";
  if (c.call_state === "ringing") return "The phone is ringing. If nobody answers, it comes to the desk.";
  if (c.call_state === "answered") return "The customer is on the phone with the agent.";
  const at = c.timer_at ? clock(c.timer_at) : "–";
  return c.reminders ? `Reminder sent. If there is no reply by ${at}, the agent calls once, then it comes to the desk.` : `If there is no reply by ${at}, the agent sends one reminder.`;
}
/** A ready sentence fills the box in the customer's language, with the English below, so nobody sends what they cannot read. */
function composer(post) {
  const reply = h("textarea", { placeholder: "Write as the delivery desk", "aria-label": "Your message", maxLength: 2000, rows: 3 });
  const meaning = h("p", { class: "muted", hidden: true });
  let picked = null;
  const pick = (s) => {
    picked = s;
    reply.value = s?.text ?? "";
    meaning.textContent = s?.english ?? "";
    meaning.hidden = !s || s.english === s.text;
  };
  const send = async (e) => {
    e?.preventDefault();
    const text = reply.value.trim();
    if (text && await act(() => post("messages", picked?.text === text ? { sentence: picked.key } : { text }))) pick(null);
  };
  reply.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) send(e); });
  return h("form", { class: "composer", onsubmit: send },
    h("div", { class: "sentences" }, detail.sentences.map((s) => h("button", { type: "button", onclick: () => { pick(s); reply.focus(); } }, SENTENCES[s.key]))),
    h("div", { class: "row nowrap" }, reply, h("button", { class: "primary" }, "Send")), meaning);
}

/** Messages and events in one stream, so that cause and effect stand next to each other. */
function threadItems(c, messages, timeline) {
  const started = new Date(c.created_at) - 60_000;
  const all = [
    ...messages.map((m) => ({ at: m.created_at, el: () => bubble(m) })),
    ...timeline.filter((e) => IN_THREAD.has(e.kind) && new Date(e.created_at) >= started).map((e) => ({ at: e.created_at, el: () => {
      const note = eventNote(e);
      return h("p", { class: `event ${e.kind}` }, h("strong", {}, EVENTS[e.kind]), note && ` ${note}`);
    } })),
  ].sort((a, b) => new Date(a.at) - new Date(b.at));
  let day = "";
  return all.flatMap((x) => {
    const today = dayOf(x.at);
    const line = today === day ? [] : [h("p", { class: "day" }, today)];
    day = today;
    return [...line, x.el()];
  });
}
function bubble(m) {
  const who = { customer: "", agent: "Agent", desk: "Desk" }[m.author];
  return h("div", { class: `bubble ${m.author}` },
    h("div", { class: "text" }, m.text),
    showEnglish && m.meta?.english && h("div", { class: "english", lang: "en" }, m.meta.english),
    h("div", { class: "meta" }, m.channel === "voice" && icon("phone"), [who, m.channel === "voice" && "on the phone", clock(m.created_at)].filter(Boolean).join(", ")),
    m.meta?.understood && h("div", { class: "read" }, `Read as: ${understood(m.meta.understood)}`));
}

// --- shipment, timeline, the customer's phone --------------------------------------------------
function drawSide(c, ndr, timeline) {
  const tabs = { shipment: "Shipment", timeline: "Timeline", ...(c ? { phone: "Customer's phone" } : {}) };
  if (!tabs[tab]) tab = "shipment";
  const parts = { shipment: [c?.state, c?.outcome], timeline: [timeline.length, detail.prompts.length], phone: [] };
  if (!changed("side", tab, c?.id ?? ndr.awb, ...parts[tab])) return;
  $("side").replaceChildren(
    h("div", { class: "tabs", role: "tablist" }, Object.entries(tabs).map(([id, label]) =>
      h("button", { role: "tab", "aria-selected": String(tab === id), onclick: () => { tab = id; drawDetail(); } }, label))),
    tab === "phone" ? h("iframe", { src: `/chat.html?c=${c.id}`, title: "What the customer sees" })
      : h("div", { class: "scroll" }, tab === "timeline" ? timelinePart(timeline) : shipmentPart(c, ndr)));
}
function shipmentPart(c, ndr) {
  const facts = [
    ["AWB", ndr.awb], ["Order", `${ndr.items.map((i) => i.name).join(", ")} from ${ndr.brand}`], ["To pay", ndr.payment_mode === "COD" ? `₹${ndr.cod_amount} in cash` : `₹${ndr.cod_amount} (${ndr.payment_mode})`],
    ["Failed", `${dayClock(ndr.attempted_at)}, attempt ${ndr.attempt_no}`], ["Courier says", ndr.courier_remark],
    ["Address", [ndr.address.line1, ndr.address.city, ndr.address.pincode].join(", ")], ["Phone", `••••••${ndr.customer.phone.slice(-4)}`],
  ];
  return h("div", {}, h("dl", { class: "facts" }, facts.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])),
    c?.state === "human" ? deskActions(c) : c && h("p", { class: "muted hint" }, "Take over the conversation to book a slot, change the address, switch to prepaid or confirm a return."),
    c && h("p", { class: "hint" }, h("a", { href: `/chat.html?c=${c.id}`, target: "_blank", rel: "noopener" }, "Open the customer's chat in a new tab")));
}
function timelinePart(timeline) {
  let day = "";
  return h("div", {}, h("ol", { class: "timeline" }, timeline.flatMap((e) => {
    const note = eventNote(e);
    const heading = dayOf(e.created_at) === day ? [] : [h("li", { class: "muted" }, (day = dayOf(e.created_at)))];
    return [...heading, h("li", { class: EVENTS[e.kind]?.startsWith("TMS") ? "tms" : "" }, h("time", {}, clock(e.created_at)), h("div", {}, EVENTS[e.kind] ?? e.kind, note && h("p", { class: "muted" }, note)))];
  })),
  detail.prompts.length > 0 && h("details", {}, h("summary", {}, `What the AI saw (${detail.prompts.length})`), detail.prompts.map((p) =>
    h("pre", {}, `${p.prompt}\n\n${p.ok ? `${p.input_tokens} in, ${p.output_tokens} out, ₹${p.cost_inr.toFixed(3)}, ${p.latency_ms} ms` : "Failed. The rules were used instead."}`))));
}
function deskActions(c) {
  const write = (body, done) => act(() => api(`/api/console/conversations/${c.id}/write`, "POST", { name: me.value, ...body }), (r) => (r.status === "pending" ? "The TMS is slow. We keep trying in the background." : done));
  const field = (label, props) => h("label", {}, label, h("input", props));
  const form = (title, button, fields, onsubmit) => h("form", { class: "write", onsubmit: (e) => { e.preventDefault(); onsubmit(Object.fromEntries(new FormData(e.target))); } }, h("h3", {}, title), fields, h("button", {}, button));
  return h("div", {},
    form("Book a re-attempt", "Book", [
      h("select", { name: "slot", "aria-label": "Day and slot" }, detail.slots.map((s) => h("option", { value: `${s.date} ${s.slot}` }, `${sayDate(s.date)}, ${s.slot}`)))],
    ({ slot }) => write({ action: "reattempt", date: slot.split(" ")[0], slot: slot.split(" ")[1] }, "Booked in the TMS. The customer got a confirmation.")),
    form("Change the address", "Save address", [
      field("House number and street", { name: "line1", required: true, minLength: 3, maxLength: 200 }), field("Landmark", { name: "landmark", maxLength: 100 }),
      field("Pincode", { name: "pincode", inputMode: "numeric", pattern: "[1-9][0-9]{5}", maxLength: 6, required: true })],
    (f) => write({ action: "address", ...f }, "Address updated in the TMS. The customer got a confirmation.")),
    h("div", { class: "row write" },
      h("button", { onclick: () => write({ action: "payment-mode" }, "Switched to prepaid. The customer got the payment link.") }, "Switch to prepaid"),
      h("button", { class: "danger", onclick: () => confirm("Confirm the return of this parcel? The courier will send it back.") && write({ action: "rto", reason: "Confirmed by the NDR desk" }, "Return confirmed in the TMS. The customer got a message.") }, "Confirm return")));
}

// --- dialogs -------------------------------------------------------------------------------------
$("open-new").addEventListener("click", () => $("new-dialog").showModal());
$("new-form").addEventListener("submit", async (e) => {
  if (e.submitter?.value !== "ok") return;
  toast("Creating the NDR in the TMS…");
  const r = await act(() => api("/api/console/sandbox/ndr", "POST", Object.fromEntries(new FormData(e.target))), "The agent has written. Answer on the customer's phone.");
  if (r) { open = { tenant: "live", awb: r.awb }; tab = "phone"; queue = "active"; page = 1; show("inbox"); }
});
$("simulate").addEventListener("click", () => act(() => api("/api/console/simulate", "POST", {}), "Ten scripted customers are chatting with the agent. This takes a few minutes, because the TMS allows 30 calls a minute."));
$("open-brands").addEventListener("click", async () => {
  const brands = await api("/api/console/brands");
  const pick = h("select", { "aria-label": "Brand" }, Object.keys(brands).map((b) => h("option", {}, b)));
  const fields = h("div", { class: "fields" });
  const box = (props, label) => h("label", { class: "check" }, h("input", { type: "checkbox", ...props }), label);
  const boxes = (name, all, on) => h("div", { class: "row" }, Object.entries(all).map(([value, label]) => box({ name, value, checked: on.includes(value) }, label)));
  const draw = () => {
    const c = brands[pick.value];
    fields.replaceChildren(
      box({ name: "pilot", checked: c.pilot }, "In the pilot: the agent contacts customers on its own"),
      box({ name: "voice", checked: c.voice }, "Call once when the customer does not answer the messages"),
      h("label", {}, "Tone", h("select", { name: "tone" }, h("option", { value: "friendly", selected: c.tone === "friendly" }, "Friendly"), h("option", { value: "formal", selected: c.tone === "formal" }, "Formal"))),
      h("fieldset", {}, h("legend", {}, "Languages"), boxes("languages", LANGUAGES, c.languages)),
      h("fieldset", {}, h("legend", {}, "The agent may"), boxes("actions", { reattempt: "Book a re-attempt", address: "Change the address", prepaid: "Switch to prepaid", rto: "Confirm a return" }, c.actions)));
  };
  pick.addEventListener("change", draw);
  draw();
  $("brands-form").replaceChildren(pick, fields, h("div", { class: "row" }, h("button", { class: "primary", value: "ok" }, "Save"), h("button", { value: "cancel" }, "Close")));
  $("brands-form").onsubmit = (e) => {
    if (e.submitter?.value !== "ok") return;
    const f = new FormData(e.target);
    act(() => api(`/api/console/brands/${encodeURIComponent(pick.value)}`, "PUT",
      { pilot: f.has("pilot"), voice: f.has("voice"), tone: f.get("tone"), languages: f.getAll("languages"), actions: f.getAll("actions") }), `Saved settings for ${pick.value}.`);
  };
  $("brands-dialog").showModal();
});

// --- refresh loop ------------------------------------------------------------------------------------
function show(name) {
  view = name;
  $("inbox").hidden = name !== "inbox";
  $("insights").hidden = name !== "insights";
  $("open-insights").setAttribute("aria-current", String(name === "insights"));
  refresh();
}
$("open-insights").addEventListener("click", () => show("insights"));

let latest = 0;
async function refresh() {
  const mine = ++latest; // a slow old answer must not overwrite a newer one
  const f = Object.fromEntries(FILTERS.map((id) => [id, $(id).value.trim()]));
  try {
    const [summary, list, one, insights] = await Promise.all([
      api(`/api/console/summary?source=${f.source}`),
      api(`/api/console/shipments?${new URLSearchParams({ ...f, state: queue, page })}`),
      open && api(`/api/console/shipments/${open.tenant}/${open.awb}`),
      view === "insights" && api(`/api/console/insights?source=${f.source}`),
    ]);
    if (mine !== latest) return;
    detail = one || null;
    drawSummary(summary);
    drawQueues(list.counts);
    drawList(list);
    drawDetail();
    if (insights && changed("insights", insights, summary.metrics)) drawInsights($("insights"), insights, summary.metrics);
  } catch (err) {
    $("feed").textContent = `Cannot reach the server: ${err.message}`;
  }
}
$("reason").append(...options(REASONS));
$("language").append(...options(LANGUAGES));
$("new-form").elements.reason_code.append(...options(REASONS));
$("new-form").elements.language.append(...["hinglish", "en", "hi", "ta"].map((l) => h("option", { value: l }, LANGUAGES[l])));
for (const id of FILTERS) $(id).addEventListener("input", () => { page = 1; refresh(); });
$("prev").addEventListener("click", () => { page--; refresh(); });
$("next").addEventListener("click", () => { page++; refresh(); });
refresh();
setInterval(() => document.visibilityState === "visible" && refresh(), 3000);
