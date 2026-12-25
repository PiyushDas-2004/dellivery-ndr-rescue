// The phone call. The device reads the agent's words aloud, the customer answers with the keypad.
// No microphone: speech recognition would send the customer's voice to a third party.
import { api, h, icon } from "/ui.js";

const WORDS = {
  en: { calls: "is calling", answer: "Answer", decline: "Decline", hangUp: "Hang up", person: "Talk to a person", stop: "Stop all messages", ended: "Call ended", back: "Back to the chat", noVoice: "This device has no voice for this language. Please read." },
  hinglish: { calls: "ka call aa raha hai", answer: "Uthaiye", decline: "Kaatiye", hangUp: "Call kaatiye", person: "Kisi se baat karein", stop: "Sab message band karein", ended: "Call khatam", back: "Chat par wapas", noVoice: "Is device mein is bhasha ki awaaz nahi hai. Please padhiye." },
  hi: { calls: "का कॉल आ रहा है", answer: "उठाइए", decline: "काटिए", hangUp: "कॉल काटिए", person: "किसी से बात करें", stop: "सब मैसेज बंद करें", ended: "कॉल ख़त्म", back: "चैट पर वापस", noVoice: "इस डिवाइस में हिंदी आवाज़ नहीं है। कृपया पढ़िए।" },
  ta: { calls: "அழைக்கிறது", answer: "எடுங்கள்", decline: "நிராகரி", hangUp: "அழைப்பை முடி", person: "ஒருவரிடம் பேச", stop: "எல்லா செய்திகளையும் நிறுத்து", ended: "அழைப்பு முடிந்தது", back: "சாட்டுக்கு திரும்பு", noVoice: "இந்த சாதனத்தில் தமிழ் குரல் இல்லை. தயவுசெய்து படியுங்கள்." },
};

export function phoneCall(root, url, changed) {
  let state = "idle"; // idle, ringing, talking, ended
  let chat = null;
  let busy = false;
  let stopRing = () => {};
  const w = () => WORDS[chat.language];
  const post = (body) => api(`${url}/call`, "POST", body);
  const caller = (line) => [h("p", { class: "avatar" }, chat.brand[0]), h("h2", {}, `Dellivery for ${chat.brand}`), h("p", { class: "line", role: "status" }, line)];
  const round = (label, kind, onclick) => h("button", { class: `round ${kind}`, onclick }, icon("phone"), h("span", {}, label));

  function show(next, ...content) {
    state = next;
    root.hidden = next === "idle";
    root.className = `call ${next}`;
    root.replaceChildren(...content.flat());
  }
  function close() {
    stopRing();
    speechSynthesis.cancel();
    show("idle");
    changed();
  }
  /** Runs one step of the call. The keypad is off until the answer is there, so no key counts twice. */
  async function step(body) {
    if (busy) return;
    busy = true;
    speechSynthesis.cancel();
    root.classList.add("busy");
    try {
      talk(await post(body));
    } catch (err) {
      show("ended", caller(err.message), h("button", { onclick: close }, w().back));
    }
    busy = false;
    changed();
  }
  function ring() {
    stopRing = ringtone();
    show("ringing", caller(w().calls), h("div", { class: "answer" },
      round(w().decline, "no", async () => { stopRing(); await post({ do: "decline" }).catch(() => {}); close(); }),
      round(w().answer, "yes", () => { stopRing(); speak({ lang: "en-IN", text: "" }); step({ do: "answer" }); })));
  }
  function talk(turn) {
    const heard = speak(turn.speech);
    const captions = h("div", { class: "captions" }, turn.lines.map((line) => h("p", {}, line)), !heard && h("p", { class: "line" }, w().noVoice));
    if (turn.ended) return show("ended", caller(w().ended), captions, h("button", { onclick: close }, w().back));
    const key = (n, label) => h("button", { class: "key", onclick: () => step({ do: "press", key: n }) }, h("b", {}, n), h("span", {}, label));
    show("talking", captions, h("div", { class: "keys" }, turn.keys.map((k) => key(k.key, k.label)), key(0, w().person), key(9, w().stop)),
      round(w().hangUp, "no", async () => { await post({ do: "hang_up" }).catch(() => {}); close(); }));
  }
  document.addEventListener("keydown", (e) => {
    if (state === "talking" && /^\d$/.test(e.key)) step({ do: "press", key: Number(e.key) });
  });

  return {
    update(latest) {
      chat = latest;
      if (latest.ringing && state === "idle") ring();
      if (!latest.ringing && state === "ringing" && !busy) close(); // missed, or answered in the chat
    },
  };
}

/**
 * Prefers a voice on the device. Nothing we say contains an address or a phone number, so an online voice is allowed too.
 * Returns false when the device has no voice for the language. Then the captions have to do.
 */
function speak({ lang, text }) {
  const say = new SpeechSynthesisUtterance(text);
  const voices = speechSynthesis.getVoices();
  const fits = voices.filter((v) => v.lang.replace("_", "-").startsWith(lang.slice(0, 2)));
  if (voices.length > 0 && fits.length === 0) return false;
  say.lang = lang;
  say.voice = fits.find((v) => v.localService && v.lang.endsWith("IN")) ?? fits.find((v) => v.localService) ?? fits[0] ?? null;
  speechSynthesis.speak(say);
  return true;
}

function ringtone() {
  if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.([800, 400, 800, 1600, 800, 400, 800]);
  const audio = new AudioContext();
  const beep = () => [0, 0.45].forEach((delay) => {
    const tone = audio.createOscillator(), volume = audio.createGain();
    tone.frequency.value = 440;
    volume.gain.value = 0.08;
    tone.connect(volume).connect(audio.destination);
    tone.start(audio.currentTime + delay);
    tone.stop(audio.currentTime + delay + 0.35);
  });
  beep();
  const timer = setInterval(beep, 2500);
  return () => { clearInterval(timer); navigator.vibrate?.(0); audio.close().catch(() => {}); };
}
