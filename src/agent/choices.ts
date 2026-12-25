/**
 * Ready answers to our last question. One list for both channels: buttons under the chat, keys on the
 * phone. A tap or a key press sends the words as if the customer had typed them, so there is only one
 * way into the agent. tests/voice.test.ts checks that every choice is understood in every language.
 */
import type { BrandConfig } from "../brands.js";
import type { ReasonCode } from "../tms/types.js";
import { bookableDates, openSlots } from "./dates.js";
import type { Draft } from "./state.js";
import { sayDate, saySlot } from "./templates.js";
import type { Language } from "./understanding.js";

const WORDS = {
  yes: { en: "Yes", hinglish: "Haan", hi: "हाँ", ta: "ஆம்" },
  no: { en: "No, change it", hinglish: "Nahi, badalna hai", hi: "नहीं, बदलना है", ta: "இல்லை, மாற்ற வேண்டும்" },
  keep: { en: "No, I want it", hinglish: "Nahi, mujhe chahiye", hi: "नहीं, मुझे चाहिए", ta: "இல்லை, எனக்கு வேண்டும்" },
  cancel: { en: "I don't want it", hinglish: "Order nahi chahiye", hi: "ऑर्डर नहीं चाहिए", ta: "ஆர்டர் வேண்டாம்" },
  online: { en: "Pay online", hinglish: "Online payment", hi: "ऑनलाइन पेमेंट", ta: "ஆன்லைன் பேமெண்ட்" },
  address_ok: { en: "My address is correct", hinglish: "Address sahi hai", hi: "पता सही है", ta: "முகவரி சரி" },
  no_landmark: { en: "No landmark", hinglish: "Koi landmark nahi", hi: "कोई लैंडमार्क नहीं", ta: "லேண்ட்மார்க் இல்லை" },
  day: { en: "The day", hinglish: "Din", hi: "दिन", ta: "நாள்" },
  time: { en: "The time", hinglish: "Time", hi: "समय", ta: "நேரம்" },
  address: { en: "The address", hinglish: "Address", hi: "पता", ta: "முகவரி" },
  person: { en: "Talk to a person", hinglish: "Kisi vyakti se baat karni hai", hi: "किसी व्यक्ति से बात करनी है", ta: "ஒருவரிடம் பேச வேண்டும்" },
} satisfies Record<string, Record<Language, string>>;
export const word = (key: keyof typeof WORDS, lang: Language): string => WORDS[key][lang];

export function choices(d: Draft, ctx: { reason: ReasonCode; brand: BrandConfig }, lang: Language): string[] {
  const w = (key: keyof typeof WORDS) => word(key, lang);
  const can = (action: BrandConfig["actions"][number]) => ctx.brand.actions.includes(action);
  switch (d.asked) {
    case "confirm": return [w("yes"), w(d.rto ? "keep" : "no")];
    case "change": return [w("day"), w("time"), ...(can("address") ? [w("address")] : [])];
    case "address": return d.address.line1 && d.address.landmark === undefined ? [w("no_landmark")] : d.address.line1 || d.address.pincode ? [] : [w("address_ok")];
    case "opener":
      if (d.addressOpen) return [w("address_ok")];
      break;
    case "none": return [];
  }
  if (d.date) return openSlots(d.date).map((s) => saySlot(lang, s));
  const payOnline = d.asked === "opener" && ctx.reason === "COD_NOT_READY" && !d.saved.prepaid && can("prepaid");
  return [...(payOnline ? [w("online")] : []), ...bookableDates(d.slot).map((date) => sayDate(lang, date)), ...(can("rto") ? [w("cancel")] : [])];
}
