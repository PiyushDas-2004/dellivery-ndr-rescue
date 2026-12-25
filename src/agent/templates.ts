/**
 * Every sentence the agent can say, in four languages. The LLM never writes to the customer, so the
 * agent cannot promise a refund, invent a phone number or repeat an insult. TypeScript makes sure
 * no language misses a key; tests/safety.test.ts makes sure no text contains a promise.
 */
import { istDate, weekdayOf } from "../clock.js";
import type { ReasonCode, Slot } from "../tms/types.js";
import type { Draft } from "./state.js";
import type { Language } from "./understanding.js";

export interface Vars {
  name?: string; brand?: string; item?: string; amount?: number; formal?: boolean;
  date?: string; slot?: Slot; dates?: string[];
  line1?: string; landmark?: string | null; pincode?: string; city?: string;
  prepaid?: boolean; hasAddress?: boolean; missing?: ("line1" | "pincode" | "landmark")[]; link?: string;
  reason?: ReasonCode; notes?: Draft["notes"];
  /** Spoken on a call: no "reply YES", no links. */
  voice?: boolean; key?: number; label?: string;
  /** Name of the person at the desk. */
  agent?: string;
}
type T = (v: Vars) => string;

const WEEKDAYS: Record<Language, string[]> = {
  en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  hinglish: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  hi: ["रविवार", "सोमवार", "मंगलवार", "बुधवार", "गुरुवार", "शुक्रवार", "शनिवार"],
  ta: ["ஞாயிறு", "திங்கள்", "செவ்வாய்", "புதன்", "வியாழன்", "வெள்ளி", "சனி"],
};
const LATIN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS: Record<Language, string[]> = {
  en: LATIN_MONTHS, hinglish: LATIN_MONTHS,
  hi: ["जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर"],
  ta: ["ஜனவரி", "பிப்ரவரி", "மார்ச்", "ஏப்ரல்", "மே", "ஜூன்", "ஜூலை", "ஆகஸ்ட்", "செப்டம்பர்", "அக்டோபர்", "நவம்பர்", "டிசம்பர்"],
};
const NEAR_DAYS: Record<Language, string[]> = {
  en: ["today", "tomorrow", "day after tomorrow"], hinglish: ["aaj", "kal", "parso"],
  hi: ["आज", "कल", "परसों"], ta: ["இன்று", "நாளை", "நாளை மறுநாள்"],
};
const SLOT_NAMES: Record<Language, Record<Slot, string>> = {
  en: { morning: "morning", afternoon: "afternoon", evening: "evening" },
  hinglish: { morning: "subah", afternoon: "dopahar", evening: "shaam" },
  hi: { morning: "सुबह", afternoon: "दोपहर", evening: "शाम" },
  ta: { morning: "காலை", afternoon: "மதியம்", evening: "மாலை" },
};

/** "Sat 26 Dec (tomorrow)": the exact date next to the word, so "kal" can never be misread. */
export function sayDate(lang: Language, iso: string): string {
  const near = NEAR_DAYS[lang][[0, 1, 2].findIndex((d) => istDate(d) === iso)];
  const text = `${WEEKDAYS[lang][weekdayOf(iso)]} ${Number(iso.slice(8))} ${MONTHS[lang][Number(iso.slice(5, 7)) - 1]}`;
  return near ? `${text} (${near})` : text;
}
export const saySlot = (lang: Language, slot: Slot): string => SLOT_NAMES[lang][slot];
const options = (lang: Language, v: Vars): string => (v.dates ?? []).map((d) => sayDate(lang, d)).join(", ");
const when = (lang: Language, v: Vars): string => `${sayDate(lang, v.date!)}, ${saySlot(lang, v.slot!)}`;
const place = (near: (l: string) => string, v: Vars): string =>
  [v.line1, v.landmark ? near(v.landmark) : null, [v.city, v.pincode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
/** The read-back: one bullet for every change we are about to save. */
const bullets = (v: Vars, line: { address: T; prepaid: T; slot: T; courier: (n: Draft["notes"]) => (string | false | undefined)[] }): string => {
  const [title, ...forCourier] = line.courier(v.notes ?? {}).filter(Boolean);
  return [v.hasAddress && line.address(v), v.prepaid && line.prepaid(v), v.date && v.slot && line.slot(v), forCourier.length > 0 && `${title}: ${forCourier.join(", ")}`]
    .filter(Boolean).map((l) => `• ${l}`).join("\n");
};

const en = {
  opener_not_reachable: (v: Vars) => `${v.formal ? `Dear ${v.name}, this is` : `Hi ${v.name}! This is`} Dellivery with your ${v.brand} order (${v.item}). Our courier came but could not reach you.\n\nDo you still want it? If yes, which day and time suits you: ${options("en", v)}? Morning, afternoon or evening?`,
  opener_address: (v: Vars) => `${v.formal ? `Dear ${v.name}, this is` : `Hi ${v.name}! This is`} Dellivery with your ${v.brand} order (${v.item}). Our courier could not find your address.\n\nPlease send the full address: house number and street, a landmark, and the 6-digit pincode.`,
  opener_future: (v: Vars) => `${v.formal ? `Dear ${v.name}, this is` : `Hi ${v.name}! This is`} Dellivery with your ${v.brand} order (${v.item}). You asked our courier to come another day.\n\nWhich day and time suits you: ${options("en", v)}? Morning, afternoon or evening?`,
  opener_refused: (v: Vars) => `${v.formal ? `Dear ${v.name}, this is` : `Hi ${v.name}! This is`} Dellivery with your ${v.brand} order (${v.item}). Our courier noted that it was not accepted at the door.\n\nDo you still want it? If yes, tell us a day and time. If not, we will send it back.`,
  opener_cod: (v: Vars) => `${v.formal ? `Dear ${v.name}, this is` : `Hi ${v.name}! This is`} Dellivery with your ${v.brand} order (${v.item}, ₹${v.amount} cash on delivery). The cash was not ready when our courier came.\n\nWould you like to pay online with a link instead? Or tell us a day and time when the cash will be ready.`,
  footer: () => "Reply STOP to get no more messages.",
  ask_slot: (v: Vars) => `Which day should we deliver: ${options("en", v)}? And morning, afternoon or evening?`,
  ask_time: (v: Vars) => `${sayDate("en", v.date!)} is fine. Morning, afternoon or evening?`,
  ask_day: (v: Vars) => `${cap(saySlot("en", v.slot!))} is fine. Which day: ${options("en", v)}?`,
  ask_address: (v: Vars) => `Please send ${list(v.missing!, { line1: "the house number and street", landmark: "a landmark nearby", pincode: "the 6-digit pincode" }, "and")}.`,
  ask_cod: (v: Vars) => `Would you like a link to pay online, or will you pay cash? For cash, tell us the day (${options("en", v)}) and morning, afternoon or evening.`,
  ask_keep: (v: Vars) => `Do you still want this order?${v.voice ? "" : " If yes, tell us a day and time. If not, reply CANCEL and we will send it back."}`,
  bad_pincode: (v: Vars) => `${v.pincode} is not a valid pincode. A pincode has 6 digits. Please send it again.`,
  unserviceable: (v: Vars) => `Sorry, we do not deliver to pincode ${v.pincode}. Please check it, or send an address with another pincode.`,
  sunday: (v: Vars) => `We do not deliver on Sundays. The nearest day is ${sayDate("en", v.date!)}.`,
  too_late: (v: Vars) => `That is too far ahead: we can keep the parcel for 3 days at most. The last possible day is ${sayDate("en", v.date!)}.`,
  past: (v: Vars) => `That day has passed. The next one is ${sayDate("en", v.date!)}.`,
  slot_passed: (v: Vars) => `That time has already passed. The next one is on ${sayDate("en", v.date!)}.`,
  confirm: (v: Vars) => `Please check:\n${bullets(v, { address: (x) => `Address: ${place((l) => `near ${l}`, x)}`, prepaid: () => "Pay online, we will send a payment link", slot: (x) => `Delivery: ${when("en", x)}`, courier: (n) => ["For the courier", n.call && "call before coming", n.phone && `other number ${n.phone}`, n.receiver && "someone else may take it"] })}\n\nIs this correct?${v.voice ? "" : " Reply YES to confirm."}`,
  confirm_rto: (v: Vars) => `So you do not want this ${v.brand} order, and we should send it back. Is that correct?${v.voice ? "" : " Reply YES to confirm."}`,
  what_to_change: () => "No problem. What should I change: the day, the time or the address?",
  done_slot: (v: Vars) => `Done! Your ${v.brand} order will come on ${when("en", v)}.${v.prepaid ? "" : ` Please keep ₹${v.amount} ready.`}`,
  done_address: () => "Done! Your address is updated.",
  done_prepaid: (v: Vars) => (v.voice ? "Done! We have sent the payment link to your chat." : `Done! You can pay ₹${v.amount} here: ${v.link}`),
  done_rto: (v: Vars) => `Done. We are sending the ${v.brand} order back. You do not need to do anything. Thank you for telling us.`,
  already_booked: (v: Vars) => `Your delivery is booked for ${when("en", v)}. Nothing more to do.`,
  welcome: () => "You are welcome! Have a good day.",
  no_promise: () => "I understand, but I cannot offer any discount or refund. What I can do: deliver your order on a day that suits you, or send it back if you do not want it.",
  prepaid_off: () => "Online payment is not available for this order. You can pay cash when it comes.",
  redirect: (v: Vars) => `I can only help with the delivery of your ${v.brand} order.`,
  unclear: () => "Sorry, I did not understand that.",
  polite_close: () => "We are sorry for the trouble. I will not disturb you further about this. If you need help later, reply HELP and our delivery desk will answer you.",
  opted_out: () => "You will not get any more messages from us. Thank you.",
  to_desk: () => "I have passed this to our delivery desk. A person will reply to you in this chat.",
  wrong_person: () => "Sorry for the mistake. I have told our delivery desk, and they will correct the number.",
  paid: () => "Thank you for telling us. Our records say cash on delivery, so our delivery desk will check your payment. Please do not pay again until they reply here.",
  received: () => "Thank you for telling us. Our records say it was not delivered, so our delivery desk will check this now.",
  after_rto: () => "This order is already on its way back. I have asked our delivery desk if it can be stopped. A person will reply to you in this chat.",
  saving: () => "Got it. Our system is slow right now, so I am still saving this. I will confirm in this chat as soon as it is done.",
  reminder: (v: Vars) => `A short reminder about your ${v.brand} order.`,
  a_amount: (v: Vars) => `The amount to pay is ₹${v.amount}.`,
  a_item: (v: Vars) => `It is your ${v.brand} order: ${v.item}, ₹${v.amount}.`,
  a_who: (v: Vars) => `I am the delivery assistant of Dellivery, the courier for your ${v.brand} order.`,
  a_where: () => "The parcel is with our local delivery team, waiting for the next attempt.",
  a_safe: (v: Vars) => `This is about your ${v.brand} order: ${v.item}, ₹${v.amount}. We never ask for an OTP, PIN or card number in this chat.`,
  a_time: () => "I cannot give an exact time. You can choose a day, and morning, afternoon or evening.",
  // The phone call to customers who do not answer. Keys instead of speech: see docs/architecture.md.
  call_hello: (v: Vars) => `Hello, this is an automatic call from Dellivery, the courier for your ${v.brand} order: ${v.item}. We could not deliver it.`,
  call_press: (v: Vars) => `For ${v.label}, press ${v.key}.`,
  call_always: () => "To talk to a person, press 0. To stop all messages and calls, press 9.",
  call_address: () => "We need your full address. Please write it in this chat: house number and street, a landmark, and the 6-digit pincode.",
  call_bye: () => "Thank you. Goodbye.",
  // One-click sentences for the desk, so a person who does not read Tamil can still answer in Tamil.
  desk_hello: (v: Vars) => `Hello ${v.name}, this is ${v.agent} from the Dellivery delivery desk. How can I help you with your ${v.brand} order?`,
  desk_checking: () => "I am checking this with our delivery team. I will reply here as soon as I know more.",
  desk_address: () => "Please send your full address here: house number and street, a landmark, and the 6-digit pincode.",
  desk_else: () => "Is there anything else I can help you with?",
  sorry_attempt: () => "I am sorry about that. I have noted your complaint, and our delivery desk will check it.",
  a_why: (v: Vars) => `Our courier noted: ${{ CUSTOMER_NOT_REACHABLE: "we could not reach you", ADDRESS_ISSUE: "the address was not clear", FUTURE_DELIVERY_REQUESTED: "you asked for another day", CUSTOMER_REFUSED: "the order was not accepted at the door", COD_NOT_READY: "the cash was not ready" }[v.reason!]}.`,
  a_address: (v: Vars) => `The address on your parcel is: ${place((l) => `near ${l}`, v)}. If something is wrong, please send the correct address.`,
  a_other: () => "I do not know the answer to that. If you want to talk to a person, reply HELP.",
} satisfies Record<string, T>;

export type Key = keyof typeof en;

const hinglish: Record<Key, T> = {
  opener_not_reachable: (v) => `${v.formal ? `Namaste ${v.name} ji,` : `Hi ${v.name}!`} Dellivery se, aapke ${v.brand} order (${v.item}) ke baare mein. Hamara courier aaya tha, par aapse baat nahi ho paayi.\n\nKya aapko order chahiye? Agar haan, to kis din aayein: ${options("hinglish", v)}? Subah, dopahar ya shaam?`,
  opener_address: (v) => `${v.formal ? `Namaste ${v.name} ji,` : `Hi ${v.name}!`} Dellivery se, aapke ${v.brand} order (${v.item}) ke baare mein. Hamare courier ko aapka address nahi mila.\n\nPlease poora address bhejiye: ghar ka number aur gali, paas ka landmark, aur 6 digit ka pincode.`,
  opener_future: (v) => `${v.formal ? `Namaste ${v.name} ji,` : `Hi ${v.name}!`} Dellivery se, aapke ${v.brand} order (${v.item}) ke baare mein. Aapne courier ko baad mein aane ko kaha tha.\n\nKis din aayein: ${options("hinglish", v)}? Subah, dopahar ya shaam?`,
  opener_refused: (v) => `${v.formal ? `Namaste ${v.name} ji,` : `Hi ${v.name}!`} Dellivery se, aapke ${v.brand} order (${v.item}) ke baare mein. Courier ne likha hai ki order nahi liya gaya.\n\nKya aapko order chahiye? Agar haan, to din aur time batayiye. Agar nahi, to hum wapas bhej denge.`,
  opener_cod: (v) => `${v.formal ? `Namaste ${v.name} ji,` : `Hi ${v.name}!`} Dellivery se, aapke ${v.brand} order (${v.item}, ₹${v.amount} cash on delivery) ke baare mein. Courier aaya tab cash ready nahi tha.\n\nKya aap link se online pay karna chahenge? Ya batayiye kis din aur time cash ready rahega.`,
  footer: () => "Message band karne ke liye STOP likhiye.",
  ask_slot: (v) => `Kis din deliver karein: ${options("hinglish", v)}? Aur subah, dopahar ya shaam?`,
  ask_time: (v) => `${sayDate("hinglish", v.date!)} theek hai. Subah, dopahar ya shaam?`,
  ask_day: (v) => `${cap(saySlot("hinglish", v.slot!))} theek hai. Kis din: ${options("hinglish", v)}?`,
  ask_address: (v) => `Please ${list(v.missing!, { line1: "ghar ka number aur gali", landmark: "paas ka landmark", pincode: "6 digit ka pincode" }, "aur")} bhejiye.`,
  ask_cod: (v) => `Online pay karne ke liye link chahiye, ya cash denge? Cash ke liye din (${options("hinglish", v)}) aur subah, dopahar ya shaam batayiye.`,
  ask_keep: (v) => `Kya aapko yeh order chahiye?${v.voice ? "" : " Agar haan, to din aur time batayiye. Agar nahi, to CANCEL likhiye, hum wapas bhej denge."}`,
  bad_pincode: (v) => `${v.pincode} sahi pincode nahi hai. Pincode 6 digit ka hota hai. Please dobara bhejiye.`,
  unserviceable: (v) => `Sorry, pincode ${v.pincode} par hum deliver nahi karte. Please check kijiye, ya doosre pincode ka address bhejiye.`,
  sunday: (v: Vars) => `Sunday ko delivery nahi hoti. Sabse paas ka din ${sayDate("hinglish", v.date!)} hai.`,
  too_late: (v: Vars) => `Itne din baad nahi ho paayega, hum parcel zyada se zyada 3 din rakh sakte hain. Aakhri din ${sayDate("hinglish", v.date!)} hai.`,
  past: (v: Vars) => `Woh din nikal chuka hai. Agla din ${sayDate("hinglish", v.date!)} hai.`,
  slot_passed: (v: Vars) => `Woh time nikal chuka hai. Agla time ${sayDate("hinglish", v.date!)} ko hai.`,
  confirm: (v) => `Please check kijiye:\n${bullets(v, { address: (x) => `Address: ${place((l) => `${l} ke paas`, x)}`, prepaid: () => "Online payment, hum payment link bhejenge", slot: (x) => `Delivery: ${when("hinglish", x)}`, courier: (n) => ["Courier ke liye", n.call && "aane se pehle call karein", n.phone && `doosra number ${n.phone}`, n.receiver && "koi aur bhi le sakta hai"] })}\n\nKya yeh sahi hai?${v.voice ? "" : " Confirm karne ke liye HAAN likhiye."}`,
  confirm_rto: (v) => `Aapko yeh ${v.brand} order nahi chahiye, aur hum ise wapas bhej dein. Kya yeh sahi hai?${v.voice ? "" : " Confirm karne ke liye HAAN likhiye."}`,
  what_to_change: () => "Koi baat nahi. Kya badalna hai: din, time ya address?",
  done_slot: (v) => `Ho gaya! Aapka ${v.brand} order ${when("hinglish", v)} ko aayega.${v.prepaid ? "" : ` Please ₹${v.amount} ready rakhiye.`}`,
  done_address: () => "Ho gaya! Aapka address update ho gaya hai.",
  done_prepaid: (v) => (v.voice ? "Ho gaya! Payment link aapki chat mein bhej diya hai." : `Ho gaya! Aap ₹${v.amount} yahan pay kar sakte hain: ${v.link}`),
  done_rto: (v) => `Ho gaya. Hum ${v.brand} order wapas bhej rahe hain. Aapko kuch nahi karna hai. Batane ke liye dhanyavaad.`,
  already_booked: (v) => `Aapki delivery ${when("hinglish", v)} ke liye book hai. Aapko aur kuch nahi karna hai.`,
  welcome: () => "Dhanyavaad! Aapka din accha ho.",
  no_promise: () => "Aapki baat samajh aati hai, par hum koi discount ya refund nahi de sakte. Hum yeh kar sakte hain: aapke bataye din par delivery, ya order nahi chahiye to use wapas bhejna.",
  prepaid_off: () => "Is order par online payment nahi ho sakta. Delivery ke time cash de sakte hain.",
  redirect: (v) => `Hum yahan sirf aapke ${v.brand} order ki delivery mein madad kar sakte hain.`,
  unclear: () => "Sorry, yeh samajh nahi aaya.",
  polite_close: () => "Pareshani ke liye maaf kijiye. Ab hum is baare mein aapko message nahi karenge. Baad mein madad chahiye ho to HELP likhiye, hamari delivery desk jawab degi.",
  opted_out: () => "Ab aapko hamari taraf se koi message nahi aayega. Dhanyavaad.",
  to_desk: () => "Yeh baat hamari delivery desk ko bata di hai. Ek vyakti aapko isi chat mein jawab denge.",
  wrong_person: () => "Galti ke liye maaf kijiye. Hamari delivery desk ko bata diya hai, woh number theek kar denge.",
  paid: () => "Batane ke liye dhanyavaad. Hamare record mein cash on delivery hai, isliye hamari delivery desk aapka payment check karegi. Jab tak woh yahan reply na karein, dobara pay mat kijiye.",
  received: () => "Batane ke liye dhanyavaad. Hamare record mein yeh deliver nahi hua hai, isliye hamari delivery desk abhi check karegi.",
  after_rto: () => "Yeh order wapas ja raha hai. Hamari delivery desk se poocha hai ki ise roka ja sakta hai ya nahi. Ek vyakti aapko isi chat mein jawab denge.",
  saving: () => "Samajh gaye. Hamara system abhi slow hai, isliye save ho raha hai. Hote hi isi chat mein confirm karenge.",
  reminder: (v) => `Aapke ${v.brand} order ke liye ek chhota sa reminder.`,
  a_amount: (v) => `Aapko ₹${v.amount} dene hain.`,
  a_item: (v) => `Yeh aapka ${v.brand} order hai: ${v.item}, ₹${v.amount}.`,
  a_who: (v) => `Yeh Dellivery ka delivery assistant hai. Aapka ${v.brand} order hum laa rahe hain.`,
  a_where: () => "Parcel hamari local delivery team ke paas hai, agle attempt ke liye.",
  a_safe: (v) => `Yeh aapke ${v.brand} order ke baare mein hai: ${v.item}, ₹${v.amount}. Hum is chat mein kabhi OTP, PIN ya card number nahi maangte.`,
  a_time: () => "Exact time nahi bata sakte. Aap din aur subah, dopahar ya shaam chun sakte hain.",
  call_hello: (v) => `Namaste, yeh Dellivery ki taraf se automatic call hai, aapke ${v.brand} order ke baare mein: ${v.item}. Hum ise deliver nahi kar paaye.`,
  call_press: (v) => `${v.label} ke liye ${v.key} dabaiye.`,
  call_always: () => "Kisi vyakti se baat karne ke liye 0 dabaiye. Sabhi message aur call band karne ke liye 9 dabaiye.",
  call_address: () => "Humein aapka poora address chahiye. Please isi chat mein likhiye: ghar ka number aur gali, paas ka landmark, aur 6 digit ka pincode.",
  call_bye: () => "Dhanyavaad. Namaste.",
  desk_hello: (v) => `Namaste ${v.name}, main Dellivery ki delivery desk se ${v.agent}. Aapke ${v.brand} order mein kya madad chahiye?`,
  desk_checking: () => "Hum apni delivery team se pata kar rahe hain. Pata chalte hi yahin batayenge.",
  desk_address: () => "Please apna poora address yahan bhejiye: ghar ka number aur gali, paas ka landmark, aur 6 digit ka pincode.",
  desk_else: () => "Kya aur kisi cheez mein madad chahiye?",
  sorry_attempt: () => "Iske liye maaf kijiye. Aapki shikayat note kar li hai, hamari delivery desk ise check karegi.",
  a_why: (v) => `Courier ne likha hai: ${{ CUSTOMER_NOT_REACHABLE: "aapse baat nahi ho paayi", ADDRESS_ISSUE: "address clear nahi tha", FUTURE_DELIVERY_REQUESTED: "aapne kisi aur din aane ko kaha tha", CUSTOMER_REFUSED: "order nahi liya gaya", COD_NOT_READY: "cash ready nahi tha" }[v.reason!]}.`,
  a_address: (v) => `Aapke parcel par yeh address hai: ${place((l) => `${l} ke paas`, v)}. Agar kuch galat hai, to sahi address bhejiye.`,
  a_other: () => "Iska jawab hamare paas nahi hai. Kisi vyakti se baat karni ho to HELP likhiye.",
};

const hi: Record<Key, T> = {
  opener_not_reachable: (v) => `नमस्ते ${v.name}${v.formal ? " जी" : ""}, Dellivery की ओर से, आपके ${v.brand} ऑर्डर (${v.item}) के बारे में। हमारा कूरियर आया था, पर आपसे संपर्क नहीं हो पाया।\n\nक्या आपको ऑर्डर चाहिए? अगर हाँ, तो किस दिन आएँ: ${options("hi", v)}? सुबह, दोपहर या शाम?`,
  opener_address: (v) => `नमस्ते ${v.name}${v.formal ? " जी" : ""}, Dellivery की ओर से, आपके ${v.brand} ऑर्डर (${v.item}) के बारे में। हमारे कूरियर को आपका पता नहीं मिला।\n\nकृपया पूरा पता भेजिए: मकान नंबर और गली, पास का लैंडमार्क, और 6 अंकों का पिनकोड।`,
  opener_future: (v) => `नमस्ते ${v.name}${v.formal ? " जी" : ""}, Dellivery की ओर से, आपके ${v.brand} ऑर्डर (${v.item}) के बारे में। आपने कूरियर को बाद में आने को कहा था।\n\nकिस दिन आएँ: ${options("hi", v)}? सुबह, दोपहर या शाम?`,
  opener_refused: (v) => `नमस्ते ${v.name}${v.formal ? " जी" : ""}, Dellivery की ओर से, आपके ${v.brand} ऑर्डर (${v.item}) के बारे में। कूरियर ने लिखा है कि ऑर्डर नहीं लिया गया।\n\nक्या आपको ऑर्डर चाहिए? अगर हाँ, तो दिन और समय बताइए। अगर नहीं, तो हम इसे वापस भेज देंगे।`,
  opener_cod: (v) => `नमस्ते ${v.name}${v.formal ? " जी" : ""}, Dellivery की ओर से, आपके ${v.brand} ऑर्डर (${v.item}, ₹${v.amount} कैश ऑन डिलीवरी) के बारे में। कूरियर के आने पर नकद तैयार नहीं था।\n\nक्या आप लिंक से ऑनलाइन भुगतान करना चाहेंगे? या बताइए कि किस दिन और समय नकद तैयार रहेगा।`,
  footer: () => "मैसेज बंद करने के लिए STOP लिखिए।",
  ask_slot: (v) => `किस दिन डिलीवर करें: ${options("hi", v)}? और सुबह, दोपहर या शाम?`,
  ask_time: (v) => `${sayDate("hi", v.date!)} ठीक है। सुबह, दोपहर या शाम?`,
  ask_day: (v) => `${saySlot("hi", v.slot!)} ठीक है। किस दिन: ${options("hi", v)}?`,
  ask_address: (v) => `कृपया ${list(v.missing!, { line1: "मकान नंबर और गली", landmark: "पास का लैंडमार्क", pincode: "6 अंकों का पिनकोड" }, "और")} भेजिए।`,
  ask_cod: (v) => `ऑनलाइन भुगतान के लिए लिंक चाहिए, या नकद देंगे? नकद के लिए दिन (${options("hi", v)}) और सुबह, दोपहर या शाम बताइए।`,
  ask_keep: (v) => `क्या आपको यह ऑर्डर चाहिए?${v.voice ? "" : " अगर हाँ, तो दिन और समय बताइए। अगर नहीं, तो CANCEL लिखिए, हम इसे वापस भेज देंगे।"}`,
  bad_pincode: (v) => `${v.pincode} सही पिनकोड नहीं है। पिनकोड 6 अंकों का होता है। कृपया दोबारा भेजिए।`,
  unserviceable: (v) => `माफ़ कीजिए, पिनकोड ${v.pincode} पर हम डिलीवरी नहीं करते। कृपया जाँच लीजिए, या दूसरे पिनकोड का पता भेजिए।`,
  sunday: (v: Vars) => `रविवार को डिलीवरी नहीं होती। सबसे पास का दिन ${sayDate("hi", v.date!)} है।`,
  too_late: (v: Vars) => `इतने दिन बाद नहीं हो पाएगा, हम पार्सल ज़्यादा से ज़्यादा 3 दिन रख सकते हैं। आख़िरी दिन ${sayDate("hi", v.date!)} है।`,
  past: (v: Vars) => `वह दिन निकल चुका है। अगला दिन ${sayDate("hi", v.date!)} है।`,
  slot_passed: (v: Vars) => `वह समय निकल चुका है। अगला समय ${sayDate("hi", v.date!)} को है।`,
  confirm: (v) => `कृपया जाँच लीजिए:\n${bullets(v, { address: (x) => `पता: ${place((l) => `${l} के पास`, x)}`, prepaid: () => "ऑनलाइन भुगतान, हम पेमेंट लिंक भेजेंगे", slot: (x) => `डिलीवरी: ${when("hi", x)}`, courier: (n) => ["कूरियर के लिए", n.call && "आने से पहले कॉल करें", n.phone && `दूसरा नंबर ${n.phone}`, n.receiver && "कोई और भी ले सकता है"] })}\n\nक्या यह सही है?${v.voice ? "" : " पक्का करने के लिए हाँ लिखिए।"}`,
  confirm_rto: (v) => `आपको यह ${v.brand} ऑर्डर नहीं चाहिए, और हम इसे वापस भेज दें। क्या यह सही है?${v.voice ? "" : " पक्का करने के लिए हाँ लिखिए।"}`,
  what_to_change: () => "कोई बात नहीं। क्या बदलना है: दिन, समय या पता?",
  done_slot: (v) => `हो गया! आपका ${v.brand} ऑर्डर ${when("hi", v)} को आएगा।${v.prepaid ? "" : ` कृपया ₹${v.amount} तैयार रखिए।`}`,
  done_address: () => "हो गया! आपका पता अपडेट हो गया है।",
  done_prepaid: (v) => (v.voice ? "हो गया! पेमेंट लिंक आपकी चैट में भेज दिया है।" : `हो गया! आप ₹${v.amount} का भुगतान यहाँ कर सकते हैं: ${v.link}`),
  done_rto: (v) => `हो गया। हम ${v.brand} ऑर्डर वापस भेज रहे हैं। आपको कुछ नहीं करना है। बताने के लिए धन्यवाद।`,
  already_booked: (v) => `आपकी डिलीवरी ${when("hi", v)} के लिए बुक है। आपको और कुछ नहीं करना है।`,
  welcome: () => "धन्यवाद! आपका दिन शुभ हो।",
  no_promise: () => "आपकी बात समझ आती है, पर हम कोई छूट या रिफंड नहीं दे सकते। हम यह कर सकते हैं: आपके बताए दिन पर डिलीवरी, या ऑर्डर नहीं चाहिए तो उसे वापस भेजना।",
  prepaid_off: () => "इस ऑर्डर पर ऑनलाइन भुगतान नहीं हो सकता। डिलीवरी के समय नकद दे सकते हैं।",
  redirect: (v) => `हम यहाँ सिर्फ़ आपके ${v.brand} ऑर्डर की डिलीवरी में मदद कर सकते हैं।`,
  unclear: () => "माफ़ कीजिए, यह समझ नहीं आया।",
  polite_close: () => "परेशानी के लिए माफ़ कीजिए। अब हम इस बारे में आपको मैसेज नहीं करेंगे। बाद में मदद चाहिए हो तो HELP लिखिए, हमारी डिलीवरी डेस्क जवाब देगी।",
  opted_out: () => "अब आपको हमारी ओर से कोई मैसेज नहीं आएगा। धन्यवाद।",
  to_desk: () => "यह बात हमारी डिलीवरी डेस्क को बता दी है। एक व्यक्ति आपको इसी चैट में जवाब देंगे।",
  wrong_person: () => "गलती के लिए माफ़ कीजिए। हमारी डिलीवरी डेस्क को बता दिया है, वे नंबर ठीक कर देंगे।",
  paid: () => "बताने के लिए धन्यवाद। हमारे रिकॉर्ड में कैश ऑन डिलीवरी है, इसलिए हमारी डिलीवरी डेस्क आपका पेमेंट जाँच करेगी। जब तक वे यहाँ जवाब न दें, दोबारा पेमेंट न करें।",
  received: () => "बताने के लिए धन्यवाद। हमारे रिकॉर्ड में यह डिलीवर नहीं हुआ है, इसलिए हमारी डिलीवरी डेस्क अभी जाँच करेगी।",
  after_rto: () => "यह ऑर्डर वापस जा रहा है। हमने डिलीवरी डेस्क से पूछा है कि इसे रोका जा सकता है या नहीं। एक व्यक्ति आपको इसी चैट में जवाब देंगे।",
  saving: () => "समझ गए। हमारा सिस्टम अभी धीमा है, इसलिए सेव हो रहा है। होते ही इसी चैट में बताएँगे।",
  reminder: (v) => `आपके ${v.brand} ऑर्डर के लिए एक छोटा सा रिमाइंडर।`,
  a_amount: (v) => `आपको ₹${v.amount} देने हैं।`,
  a_item: (v) => `यह आपका ${v.brand} ऑर्डर है: ${v.item}, ₹${v.amount}।`,
  a_who: (v) => `यह Dellivery का डिलीवरी असिस्टेंट है। आपका ${v.brand} ऑर्डर हम ला रहे हैं।`,
  a_where: () => "पार्सल हमारी लोकल डिलीवरी टीम के पास है, अगली कोशिश के लिए।",
  a_safe: (v) => `यह आपके ${v.brand} ऑर्डर के बारे में है: ${v.item}, ₹${v.amount}। हम इस चैट में कभी OTP, PIN या कार्ड नंबर नहीं माँगते।`,
  a_time: () => "सटीक समय नहीं बता सकते। आप दिन और सुबह, दोपहर या शाम चुन सकते हैं।",
  call_hello: (v) => `नमस्ते, यह Dellivery की ओर से ऑटोमैटिक कॉल है, आपके ${v.brand} ऑर्डर के बारे में: ${v.item}। हम इसे डिलीवर नहीं कर पाए।`,
  call_press: (v) => `${v.label} के लिए ${v.key} दबाइए।`,
  call_always: () => "किसी व्यक्ति से बात करने के लिए 0 दबाइए। सभी मैसेज और कॉल बंद करने के लिए 9 दबाइए।",
  call_address: () => "हमें आपका पूरा पता चाहिए। कृपया इसी चैट में लिखिए: मकान नंबर और गली, पास का लैंडमार्क, और 6 अंकों का पिनकोड।",
  call_bye: () => "धन्यवाद। नमस्ते।",
  desk_hello: (v) => `नमस्ते ${v.name}, मैं Dellivery की डिलीवरी डेस्क से ${v.agent}। आपके ${v.brand} ऑर्डर में क्या मदद चाहिए?`,
  desk_checking: () => "हम अपनी डिलीवरी टीम से पता कर रहे हैं। पता चलते ही यहीं बताएँगे।",
  desk_address: () => "कृपया अपना पूरा पता यहाँ भेजिए: मकान नंबर और गली, पास का लैंडमार्क, और 6 अंकों का पिनकोड।",
  desk_else: () => "क्या किसी और चीज़ में मदद चाहिए?",
  sorry_attempt: () => "इसके लिए माफ़ कीजिए। आपकी शिकायत नोट कर ली है, हमारी डिलीवरी डेस्क इसे जाँचेगी।",
  a_why: (v) => `कूरियर ने लिखा है: ${{ CUSTOMER_NOT_REACHABLE: "आपसे संपर्क नहीं हो पाया", ADDRESS_ISSUE: "पता साफ़ नहीं था", FUTURE_DELIVERY_REQUESTED: "आपने किसी और दिन आने को कहा था", CUSTOMER_REFUSED: "ऑर्डर नहीं लिया गया", COD_NOT_READY: "कैश तैयार नहीं था" }[v.reason!]}।`,
  a_address: (v) => `आपके पार्सल पर यह पता है: ${place((l) => `${l} के पास`, v)}. अगर कुछ गलत है, तो सही पता भेजिए।`,
  a_other: () => "इसका जवाब हमारे पास नहीं है। किसी व्यक्ति से बात करनी हो तो HELP लिखिए।",
};

const ta: Record<Key, T> = {
  opener_not_reachable: (v) => `வணக்கம் ${v.name}${v.formal ? " அவர்களே" : ""}, உங்கள் ${v.brand} ஆர்டர் (${v.item}) பற்றி Dellivery-யிலிருந்து. எங்கள் கூரியர் வந்தார், ஆனால் உங்களைத் தொடர்புகொள்ள முடியவில்லை.\n\nஆர்டர் உங்களுக்கு வேண்டுமா? வேண்டும் என்றால், எந்த நாள் வரலாம்: ${options("ta", v)}? காலை, மதியம் அல்லது மாலை?`,
  opener_address: (v) => `வணக்கம் ${v.name}${v.formal ? " அவர்களே" : ""}, உங்கள் ${v.brand} ஆர்டர் (${v.item}) பற்றி Dellivery-யிலிருந்து. எங்கள் கூரியரால் உங்கள் முகவரியைக் கண்டுபிடிக்க முடியவில்லை.\n\nமுழு முகவரியை அனுப்புங்கள்: வீட்டு எண் மற்றும் தெரு, அருகில் உள்ள அடையாளம், 6 இலக்க பின்கோடு.`,
  opener_future: (v) => `வணக்கம் ${v.name}${v.formal ? " அவர்களே" : ""}, உங்கள் ${v.brand} ஆர்டர் (${v.item}) பற்றி Dellivery-யிலிருந்து. வேறொரு நாள் வரும்படி கூரியரிடம் கேட்டிருந்தீர்கள்.\n\nஎந்த நாள் வரலாம்: ${options("ta", v)}? காலை, மதியம் அல்லது மாலை?`,
  opener_refused: (v) => `வணக்கம் ${v.name}${v.formal ? " அவர்களே" : ""}, உங்கள் ${v.brand} ஆர்டர் (${v.item}) பற்றி Dellivery-யிலிருந்து. ஆர்டர் பெற்றுக்கொள்ளப்படவில்லை என்று கூரியர் குறித்துள்ளார்.\n\nஆர்டர் உங்களுக்கு வேண்டுமா? வேண்டும் என்றால், நாளும் நேரமும் சொல்லுங்கள். வேண்டாம் என்றால், திருப்பி அனுப்புகிறோம்.`,
  opener_cod: (v) => `வணக்கம் ${v.name}${v.formal ? " அவர்களே" : ""}, உங்கள் ${v.brand} ஆர்டர் (${v.item}, ₹${v.amount} கேஷ் ஆன் டெலிவரி) பற்றி Dellivery-யிலிருந்து. கூரியர் வந்தபோது பணம் தயாராக இல்லை.\n\nலிங்க் மூலம் ஆன்லைனில் பணம் செலுத்த விரும்புகிறீர்களா? அல்லது எந்த நாள், எந்த நேரம் பணம் தயாராக இருக்கும் என்று சொல்லுங்கள்.`,
  footer: () => "செய்திகளை நிறுத்த STOP என்று அனுப்புங்கள்.",
  ask_slot: (v) => `எந்த நாள் டெலிவரி செய்யலாம்: ${options("ta", v)}? காலை, மதியம் அல்லது மாலை?`,
  ask_time: (v) => `${sayDate("ta", v.date!)} சரி. காலை, மதியம் அல்லது மாலை?`,
  ask_day: (v) => `${saySlot("ta", v.slot!)} சரி. எந்த நாள்: ${options("ta", v)}?`,
  ask_address: (v) => `${list(v.missing!, { line1: "வீட்டு எண் மற்றும் தெரு", landmark: "அருகில் உள்ள அடையாளம்", pincode: "6 இலக்க பின்கோடு" }, ",")} அனுப்புங்கள்.`,
  ask_cod: (v) => `ஆன்லைனில் செலுத்த லிங்க் வேண்டுமா, அல்லது பணமாகத் தருவீர்களா? பணம் என்றால், நாள் (${options("ta", v)}) மற்றும் காலை, மதியம் அல்லது மாலை என்று சொல்லுங்கள்.`,
  ask_keep: (v) => `இந்த ஆர்டர் உங்களுக்கு வேண்டுமா?${v.voice ? "" : " வேண்டும் என்றால், நாளும் நேரமும் சொல்லுங்கள். வேண்டாம் என்றால், CANCEL என்று அனுப்புங்கள், திருப்பி அனுப்புகிறோம்."}`,
  bad_pincode: (v) => `${v.pincode} சரியான பின்கோடு இல்லை. பின்கோடு 6 இலக்கங்கள் கொண்டது. மீண்டும் அனுப்புங்கள்.`,
  unserviceable: (v) => `மன்னிக்கவும், ${v.pincode} பின்கோடில் நாங்கள் டெலிவரி செய்வதில்லை. சரிபார்த்து அனுப்புங்கள், அல்லது வேறு பின்கோடு உள்ள முகவரியை அனுப்புங்கள்.`,
  sunday: (v: Vars) => `ஞாயிற்றுக்கிழமை டெலிவரி இல்லை. அருகில் உள்ள நாள்: ${sayDate("ta", v.date!)}.`,
  too_late: (v: Vars) => `அவ்வளவு நாள் கழித்து முடியாது, பார்சலை அதிகபட்சம் 3 நாட்கள் வைத்திருக்கலாம். கடைசி நாள்: ${sayDate("ta", v.date!)}.`,
  past: (v: Vars) => `அந்த நாள் முடிந்துவிட்டது. அடுத்த நாள்: ${sayDate("ta", v.date!)}.`,
  slot_passed: (v: Vars) => `அந்த நேரம் முடிந்துவிட்டது. அடுத்த நேரம்: ${sayDate("ta", v.date!)}.`,
  confirm: (v) => `சரிபார்க்கவும்:\n${bullets(v, { address: (x) => `முகவரி: ${place((l) => `${l} அருகில்`, x)}`, prepaid: () => "ஆன்லைன் பணம், பேமெண்ட் லிங்க் அனுப்புகிறோம்", slot: (x) => `டெலிவரி: ${when("ta", x)}`, courier: (n) => ["கூரியருக்கு", n.call && "வருவதற்கு முன் அழைக்கவும்", n.phone && `மற்ற எண் ${n.phone}`, n.receiver && "வேறு ஒருவரும் வாங்கிக்கொள்ளலாம்"] })}\n\nஇது சரியா?${v.voice ? "" : " உறுதி செய்ய ஆம் என்று அனுப்புங்கள்."}`,
  confirm_rto: (v) => `இந்த ${v.brand} ஆர்டர் உங்களுக்கு வேண்டாம், நாங்கள் திருப்பி அனுப்ப வேண்டும். இது சரியா?${v.voice ? "" : " உறுதி செய்ய ஆம் என்று அனுப்புங்கள்."}`,
  what_to_change: () => "பரவாயில்லை. எதை மாற்ற வேண்டும்: நாள், நேரம் அல்லது முகவரி?",
  done_slot: (v) => `முடிந்தது! உங்கள் ${v.brand} ஆர்டர் ${when("ta", v)} வரும்.${v.prepaid ? "" : ` ₹${v.amount} தயாராக வைத்திருங்கள்.`}`,
  done_address: () => "முடிந்தது! உங்கள் முகவரி புதுப்பிக்கப்பட்டது.",
  done_prepaid: (v) => (v.voice ? "முடிந்தது! பேமெண்ட் லிங்கை உங்கள் சாட்டில் அனுப்பியுள்ளோம்." : `முடிந்தது! ₹${v.amount} இங்கே செலுத்தலாம்: ${v.link}`),
  done_rto: (v) => `முடிந்தது. ${v.brand} ஆர்டரைத் திருப்பி அனுப்புகிறோம். நீங்கள் எதுவும் செய்ய வேண்டியதில்லை. தெரிவித்ததற்கு நன்றி.`,
  already_booked: (v) => `உங்கள் டெலிவரி ${when("ta", v)} என்று பதிவாகியுள்ளது. வேறு எதுவும் செய்ய வேண்டியதில்லை.`,
  welcome: () => "நன்றி! இனிய நாளாக அமையட்டும்.",
  no_promise: () => "உங்கள் கருத்து புரிகிறது, ஆனால் எங்களால் தள்ளுபடியோ ரீஃபண்டோ தர முடியாது. எங்களால் முடிந்தது: உங்களுக்கு வசதியான நாளில் டெலிவரி, அல்லது ஆர்டர் வேண்டாம் என்றால் திருப்பி அனுப்புவது.",
  prepaid_off: () => "இந்த ஆர்டருக்கு ஆன்லைன் பணம் செலுத்த முடியாது. டெலிவரியின் போது பணமாகத் தரலாம்.",
  redirect: (v) => `உங்கள் ${v.brand} ஆர்டரின் டெலிவரிக்கு மட்டுமே இங்கு உதவ முடியும்.`,
  unclear: () => "மன்னிக்கவும், அது புரியவில்லை.",
  polite_close: () => "தொந்தரவுக்கு மன்னிக்கவும். இது பற்றி இனி செய்தி அனுப்ப மாட்டோம். பிறகு உதவி வேண்டும் என்றால் HELP என்று அனுப்புங்கள், எங்கள் டெலிவரி குழு பதில் தரும்.",
  opted_out: () => "இனி எங்களிடமிருந்து உங்களுக்கு எந்தச் செய்தியும் வராது. நன்றி.",
  to_desk: () => "இதை எங்கள் டெலிவரி குழுவிடம் தெரிவித்துவிட்டோம். ஒருவர் உங்களுக்கு இந்த சாட்டிலேயே பதில் தருவார்.",
  wrong_person: () => "தவறுக்கு மன்னிக்கவும். எங்கள் டெலிவரி குழுவிடம் தெரிவித்துவிட்டோம், அவர்கள் எண்ணைச் சரிசெய்வார்கள்.",
  paid: () => "தெரிவித்ததற்கு நன்றி. எங்கள் பதிவில் கேஷ் ஆன் டெலிவரி என்று உள்ளது. எங்கள் டெலிவரி குழு உங்கள் கட்டணத்தைச் சரிபார்க்கும். அவர்கள் இங்கே பதிலளிக்கும் வரை மீண்டும் பணம் செலுத்த வேண்டாம்.",
  received: () => "தெரிவித்ததற்கு நன்றி. எங்கள் பதிவில் இது டெலிவரி ஆகவில்லை என்று உள்ளது. எங்கள் டெலிவரி குழு இப்போது சரிபார்க்கும்.",
  after_rto: () => "இந்த ஆர்டர் திரும்பிச் செல்கிறது. அதை நிறுத்த முடியுமா என்று எங்கள் டெலிவரி குழுவிடம் கேட்டுள்ளோம். ஒருவர் உங்களுக்கு இந்த சாட்டிலேயே பதில் தருவார்.",
  saving: () => "புரிந்தது. எங்கள் சிஸ்டம் இப்போது மெதுவாக உள்ளது, இன்னும் சேமித்துக்கொண்டிருக்கிறோம். முடிந்ததும் இந்த சாட்டில் உறுதி செய்கிறோம்.",
  reminder: (v) => `உங்கள் ${v.brand} ஆர்டர் பற்றிய ஒரு சிறிய நினைவூட்டல்.`,
  a_amount: (v) => `செலுத்த வேண்டிய தொகை ₹${v.amount}.`,
  a_item: (v) => `இது உங்கள் ${v.brand} ஆர்டர்: ${v.item}, ₹${v.amount}.`,
  a_who: (v) => `இது Dellivery-யின் டெலிவரி உதவியாளர். உங்கள் ${v.brand} ஆர்டரை நாங்கள் கொண்டு வருகிறோம்.`,
  a_where: () => "பார்சல் எங்கள் உள்ளூர் டெலிவரி குழுவிடம், அடுத்த முயற்சிக்காக உள்ளது.",
  a_safe: (v) => `இது உங்கள் ${v.brand} ஆர்டர் பற்றியது: ${v.item}, ₹${v.amount}. இந்த உரையாடலில் OTP, PIN அல்லது கார்டு எண்ணை நாங்கள் ஒருபோதும் கேட்பதில்லை.`,
  a_time: () => "சரியான நேரத்தைச் சொல்ல முடியாது. நாளையும், காலை, மதியம் அல்லது மாலை என்பதையும் தேர்வு செய்யலாம்.",
  call_hello: (v) => `வணக்கம், இது Dellivery-யிலிருந்து வரும் தானியங்கி அழைப்பு, உங்கள் ${v.brand} ஆர்டர் பற்றியது: ${v.item}. இதை எங்களால் டெலிவரி செய்ய முடியவில்லை.`,
  call_press: (v) => `${v.label} என்றால், ${v.key} அழுத்துங்கள்.`,
  call_always: () => "ஒருவரிடம் பேச 0 அழுத்துங்கள். எல்லா செய்திகளையும் அழைப்புகளையும் நிறுத்த 9 அழுத்துங்கள்.",
  call_address: () => "உங்கள் முழு முகவரி எங்களுக்குத் தேவை. இந்த சாட்டில் எழுதுங்கள்: வீட்டு எண், தெரு, அருகிலுள்ள இடம், 6 இலக்க பின்கோடு.",
  call_bye: () => "நன்றி. வணக்கம்.",
  desk_hello: (v) => `வணக்கம் ${v.name}, நான் Dellivery டெலிவரி குழுவிலிருந்து ${v.agent}. உங்கள் ${v.brand} ஆர்டரில் என்ன உதவி வேண்டும்?`,
  desk_checking: () => "எங்கள் டெலிவரி குழுவிடம் விசாரித்துக்கொண்டிருக்கிறோம். தெரிந்தவுடன் இங்கேயே சொல்கிறோம்.",
  desk_address: () => "உங்கள் முழு முகவரியை இங்கே அனுப்புங்கள்: வீட்டு எண், தெரு, அருகிலுள்ள இடம், 6 இலக்க பின்கோடு.",
  desk_else: () => "வேறு ஏதாவது உதவி வேண்டுமா?",
  sorry_attempt: () => "அதற்கு மன்னிக்கவும். உங்கள் புகாரைக் குறித்துக்கொண்டோம், எங்கள் டெலிவரி குழு இதைச் சரிபார்க்கும்.",
  a_why: (v) => `கூரியர் குறிப்பு: ${{ CUSTOMER_NOT_REACHABLE: "உங்களைத் தொடர்புகொள்ள முடியவில்லை", ADDRESS_ISSUE: "முகவரி தெளிவாக இல்லை", FUTURE_DELIVERY_REQUESTED: "வேறு நாளில் வரச் சொன்னீர்கள்", CUSTOMER_REFUSED: "ஆர்டர் பெறப்படவில்லை", COD_NOT_READY: "பணம் தயாராக இல்லை" }[v.reason!]}.`,
  a_address: (v) => `உங்கள் பார்சலில் உள்ள முகவரி: ${place((l) => `${l} அருகில்`, v)}. ஏதாவது தவறு இருந்தால், சரியான முகவரியை அனுப்புங்கள்.`,
  a_other: () => "அதற்கான பதில் எங்களிடம் இல்லை. ஒருவரிடம் பேச வேண்டும் என்றால் HELP என்று அனுப்புங்கள்.",
};

export const TEMPLATES: Record<Language, Record<Key, T>> = { en, hinglish, hi, ta };
export interface Reply { key: Key; vars?: Vars }
export const render = (lang: Language, reply: Reply, base: Vars): string => TEMPLATES[lang][reply.key]({ ...base, ...reply.vars });

function cap(s: string): string {
  return s[0]!.toUpperCase() + s.slice(1);
}
function list(keys: ("line1" | "pincode" | "landmark")[], names: Record<string, string>, and: string): string {
  const parts = keys.map((k) => names[k]!);
  if (parts.length < 2) return parts.join("");
  const joiner = and === "," ? ", " : ` ${and} `;
  return `${parts.slice(0, -1).join(", ")}${joiner}${parts.at(-1)}`;
}
