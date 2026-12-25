// The page for the ops head: are we on target, where do rescues fail, what do couriers get wrong.
import { LANGUAGES, REASONS, duration, percent, rupees, whyDesk } from "/labels.js";
import { h } from "/ui.js";

// Fixed order and fixed colours: a colour always means the same outcome, in every chart.
const PARTS = [["rescued", "Re-attempt booked"], ["desk", "With the desk"], ["returned", "Return confirmed"], ["closed", "Opted out or ended"], ["open", "Agent still working"]];
let asTable = false;

export function drawInsights(root, data, m) {
  const again = () => drawInsights(root, data, m);
  if (!m.contacted) return root.replaceChildren(h("p", { class: "empty" }, "Nothing to show yet. Simulate 10 customers, or create a test NDR."));
  const saved = m.rescued * data.rto_cost_inr;
  const spent = m.llm_cost_inr + m.channel_cost_inr;
  const { calls, attempts } = data;
  root.replaceChildren(
    h("section", { class: "lead" },
      h("div", {}, h("p", { class: "hero" }, percent(m.rescued, m.contacted)),
        h("p", {}, `of the customers we contacted have a confirmed re-attempt: ${m.rescued} of ${m.contacted}.`),
        h("p", { class: "muted" }, `If every one is delivered, that avoids ${rupees(saved, 0)} in return costs (₹${data.rto_cost_inr} each). Messages and AI cost ${rupees(spent)}.`)),
      goals(m)),
    h("section", { class: "wide" },
      h("div", { class: "title" }, h("h2", {}, "Where contacted shipments stand"),
        h("label", { class: "check" }, h("input", { type: "checkbox", checked: asTable, onchange: (e) => { asTable = e.target.checked; again(); } }), "Show all numbers")),
      h("ul", { class: "legend" }, PARTS.map(([key, label]) => h("li", { class: key }, label))),
      h("div", { class: "groups" },
        outcomes("Failure reason", data.reasons, (n) => REASONS[n] ?? n),
        outcomes("Delivery attempt", attempts, (n) => (n === "1" ? "First failure" : "Second or later")),
        outcomes("Language", data.languages, (n) => LANGUAGES[n] ?? n),
        outcomes("Brand", data.brands, (n) => n))),
    ranked("Why cases came to the desk", data.desk.map((d) => [whyDesk(d.reason), d.n]), "No case came to the desk."),
    ranked("Courier remarks the customer says are false", data.disputes.map((d) => [d.remark, d.disputed]), "No customer disputed a remark."),
    h("section", {}, h("h2", {}, "Phone calls"), h("p", {}, calls.placed
      ? `${calls.placed} customers who did not answer the messages were called. ${calls.answered} picked up, and ${calls.rescued} of those booked a re-attempt.`
      : "No calls yet. The agent calls once when the message and the reminder stay unanswered.")));
}

/** What the ops head asked for in the kick-off call, next to where we are. */
function goals(m) {
  const row = (label, now, goal, met) => h("tr", {}, h("th", { scope: "row" }, label), h("td", { class: "num" }, now), h("td", {}, goal),
    h("td", {}, met === null ? "" : h("span", { class: `status ${met ? "good" : "critical"}` }, met ? "On target" : "Off target")));
  return h("table", { class: "goals" },
    h("thead", {}, h("tr", {}, h("th", {}, "Goal"), h("th", { class: "num" }, "Now"), h("th", {}, "Target"), h("th", {}, ""))),
    h("tbody", {},
      row("Customers who answered", percent(m.replied, m.contacted), "above 35%, the desk by phone", m.replied / m.contacted > 0.35),
      row("New NDRs contacted within 30 minutes", percent(m.contacted_in_time, m.new_ndrs), "all of them", m.new_ndrs ? m.contacted_in_time === m.new_ndrs : null),
      row("Median time to resolve", duration(m.median_resolve_sec), "under 2 hours", m.median_resolve_sec === null ? null : m.median_resolve_sec < 7200),
      row("Cost per rescue", rupees(m.cost_per_rescue_inr), "under ₹10", m.cost_per_rescue_inr === null ? null : m.cost_per_rescue_inr < 10),
      row("Returns (RTO)", "–", "31% down to 24%, known only after delivery", null)));
}

/** One bar per group, split by outcome. All bars have the same length, so the shares compare directly. */
function outcomes(title, rows, nameOf) {
  const full = rows.map((r) => ({ ...r, open: r.contacted - r.rescued - r.desk - r.returned - r.closed }));
  return h("table", { class: "outcomes" },
    h("thead", {}, h("tr", {}, h("th", {}, title), !asTable && h("th", { class: "bar-col" }, ""),
      asTable && PARTS.map(([, label]) => h("th", { class: "num" }, label)), h("th", { class: "num" }, "Contacted"), h("th", { class: "num" }, "Rescued"))),
    h("tbody", {}, full.map((r) => h("tr", {}, h("th", { scope: "row" }, nameOf(r.name)),
      !asTable && h("td", { class: "bar-col" }, bar(nameOf(r.name), r)),
      asTable && PARTS.map(([key]) => h("td", { class: "num" }, r[key])),
      h("td", { class: "num" }, r.contacted), h("td", { class: "num" }, percent(r.rescued, r.contacted))))));
}
function bar(name, r) {
  const parts = PARTS.filter(([key]) => r[key] > 0);
  const words = parts.map(([key, label]) => `${label} ${r[key]}`).join(", ");
  const el = h("div", { class: "bar", tabIndex: 0, role: "img", "aria-label": `${name}: ${words}` }, parts.map(([key]) => {
    const part = h("span", { class: key });
    part.style.flexGrow = r[key];
    return part;
  }));
  const tip = () => h("div", { class: "tip" }, h("strong", {}, name), h("dl", {}, parts.flatMap(([key, label]) => [h("dd", { class: key }, `${r[key]}`), h("dt", {}, label)])));
  for (const [on, off] of [["pointerenter", "pointerleave"], ["focus", "blur"]]) {
    el.addEventListener(on, () => el.querySelector(".tip") ?? el.append(tip()));
    el.addEventListener(off, () => el.querySelector(".tip")?.remove());
  }
  return el;
}

/** Longest bar first, one colour: the length is the message. */
function ranked(title, rows, empty) {
  const max = Math.max(1, ...rows.map(([, n]) => n));
  return h("section", {}, h("h2", {}, title), rows.length ? h("table", { class: "ranked" }, h("tbody", {}, rows.map(([label, n]) => {
    const fill = h("span", { class: "fill" });
    fill.style.width = `${(100 * n) / max}%`;
    return h("tr", {}, h("th", { scope: "row" }, label), h("td", { class: "bar-col" }, fill), h("td", { class: "num" }, n));
  }))) : h("p", { class: "muted" }, empty));
}
