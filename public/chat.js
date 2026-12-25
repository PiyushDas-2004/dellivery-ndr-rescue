// The customer's side: a chat that looks and behaves like WhatsApp, and the phone when we call.
import { phoneCall } from "/call.js";
import { api, clock, dayOf, fillThread, h, icon } from "/ui.js";

const id = new URLSearchParams(location.search).get("c");
const url = `/api/chat/${encodeURIComponent(id)}`;
const $ = (s) => document.getElementById(s);
let sending = null; // the message on its way, shown before the server has it
let problem = "";
let shown = "";
let chat = null;
const call = phoneCall($("call"), url, () => refresh());

/** A link becomes a button, as in WhatsApp's own payment messages. Only https, and only as text. */
function content(text) {
  const link = text.match(/https:\/\/\S+/)?.[0];
  if (!link) return [h("div", { class: "text" }, text)];
  return [h("div", { class: "text" }, text.replace(link, "").trim()), h("a", { class: "link", href: link, target: "_blank", rel: "noopener noreferrer" }, new URL(link).hostname)];
}
function bubble(m) {
  const mine = m.author === "customer";
  return h("div", { class: `bubble ${mine ? "mine" : ""}` }, content(m.text),
    h("span", { class: "meta" }, m.author === "desk" && "Delivery desk, ", m.at ? clock(m.at) : "", mine && icon(m.at ? "delivered" : "sent")));
}
/** What was said on the phone is one entry in the chat, as in WhatsApp. It opens to the words. */
function callEntry(lines) {
  return h("details", { class: "call-entry" }, h("summary", {}, icon("phone"), `Phone call, ${clock(lines[0].at)}`),
    lines.map((m) => h("p", { class: m.author === "customer" ? "mine" : "" }, m.text)));
}
function items() {
  const out = [];
  let day = "";
  for (let i = 0; i < chat.messages.length; i++) {
    const m = chat.messages[i];
    if (dayOf(m.at) !== day) out.push(h("p", { class: "day" }, (day = dayOf(m.at))));
    if (m.channel !== "voice") { out.push(bubble(m)); continue; }
    const lines = [m];
    while (chat.messages[i + 1]?.channel === "voice") lines.push(chat.messages[++i]);
    out.push(callEntry(lines));
  }
  if (sending) out.push(bubble({ author: "customer", text: sending }), h("div", { class: "bubble typing", "aria-label": "typing" }, h("i"), h("i"), h("i")));
  else if (chat.choices.length) out.push(h("div", { class: "choices" }, chat.choices.map((c) => h("button", { type: "button", onclick: () => send(c) }, c))));
  return out;
}
function draw() {
  $("title").textContent = `Dellivery for ${chat.brand}`;
  $("avatar").textContent = chat.brand[0];
  $("subtitle").textContent = problem || (sending ? "typing…" : chat.opted_out ? "You stopped these messages" : chat.with_person ? "Delivery desk" : "Delivery assistant");
  const key = JSON.stringify([chat.messages.length, sending, chat.choices]);
  if (key === shown) return;
  const more = shown !== "" && chat.messages.length !== JSON.parse(shown)[0];
  shown = key;
  fillThread($("thread"), items(), sending !== null || more);
}

async function refresh() {
  try {
    chat = await api(url);
    if (!sending) problem = "";
    draw();
    call.update(chat);
  } catch (err) {
    $("subtitle").textContent = err.message;
  }
}
async function send(text) {
  text = text.trim();
  if (!text || sending || !chat) return;
  sending = text;
  problem = "";
  $("text").value = "";
  grow();
  draw();
  try {
    // The id makes a repeated delivery of the same message harmless.
    await api(`${url}/messages`, "POST", { text, id: crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}` });
  } catch (err) {
    problem = `Not sent. ${err.message}`;
    $("text").value = text;
  }
  const failed = problem;
  sending = null;
  await refresh();
  if (failed) $("subtitle").textContent = problem = failed;
}

const grow = () => {
  $("text").style.height = "auto";
  $("text").style.height = `${Math.min($("text").scrollHeight, 120)}px`;
};
$("send").append(icon("send"));
$("text").addEventListener("input", grow);
$("form").addEventListener("submit", (e) => { e.preventDefault(); send($("text").value); });
$("text").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send($("text").value); }
});
if (id) {
  refresh();
  setInterval(() => !sending && refresh(), 2500);
} else {
  $("subtitle").textContent = "This link has no chat in it. Open a chat from the NDR desk.";
  $("form").hidden = true;
}
