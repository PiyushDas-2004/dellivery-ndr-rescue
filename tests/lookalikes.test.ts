/**
 * Pairs that look alike and mean different things: "is number pe message mat bhejo" (stop) and
 * "is number pe koi message nahi aaya" (nobody wrote to me). Every new word pattern gets both sides here.
 */
import "./env.js";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { readWithRules } from "../src/agent/rules.js";
import type { Intent } from "../src/agent/understanding.js";

const GROUPS: { intent: Intent; about: string; yes: string[]; no: string[] }[] = [
  {
    intent: "opt_out", about: "STOP: an opt-out cannot be undone, and a missed one breaks the law",
    yes: [
      "Is number pe message mat karo", "Is number par kuch mat bhejna", "is number pe koi message nahi chahiye", "Mere number par ab call mat karna",
      "इस नंबर पर मैसेज मत भेजो", "Do not message me", "Never message me again", "I request you do not send any more messages", "Please don't send me messages",
      "Mujhe message nahi chahiye", "Message bhejna nahi, please. Message mat bhejna", "No more messages please", "Stop all communication", "Aur message nahi bhejna",
      "மெசேஜ் அனுப்பாதீங்க", "message anuppa koodathu", "इस नंबर पर मुझे मैसेज न भेजें", "I told you not to message me", "Can you not message me",
      "I asked you to not contact me", "Kindly do not contact me again",
    ],
    no: [
      "Mere number pe koi call nahi aaya", "Aapne koi message nahi bheja tha", "Mujhe koi message nahi bheja gaya", "You did not send me any message before coming",
      "You never send updates on time", "They never contact me before delivery", "आपने कोई मैसेज नहीं भेजा", "मेरे नंबर पर कॉल नहीं आया",
      "Is number pe call nahi lagta, kal subah aana", "Mera number pe OTP nahi aaya", "This number is not reachable sometimes, message me on whatsapp",
      "என் நம்பருக்கு கால் வரல", "இந்த நம்பர் வேண்டாம், வேற நம்பருக்கு கூப்பிடுங்க", "Why did you not send any message?",
      "Don't send the parcel tomorrow, message me first", "Is number par mat bulana, 9812345670 par call karo", "Number pe call nahi kiya kisi ne",
      "No communication from your side at all", "Message dekha nahi tha, kal bhej do", "Why do you not message me before coming?", "Courier did not message me",
      "The delivery boy did not contact me", "You could not contact me because my phone was off", "Phone band tha, message nahi dekh paya",
      "Message nahi padha maine, kal aana", "Kal message karke aana, call mat karna", "कल मैसेज करके आना, कॉल मत करना", "Is number pe koi message nahi aaya",
      "Is number pe call nahi lagega, 9812345670 pe karo", "Agar message na aaye toh call kar lena", "message panna koodadha?", "டெலிவரியை நிறுத்திடுங்க",
    ],
  },
  {
    intent: "already_received", about: "the parcel has arrived",
    yes: [
      "Mera parcel kal aa gaya", "Order mil gaya hai mujhe", "Mera saman pahunch gaya hai, thanks", "Packet neighbour ke paas aa gaya hai", "सामान मिल गया",
      "Parcel vandhuchu",
    ],
    no: [
      "Parcel do din pehle aana tha, abhi tak nahi aaya", "Parcel mil jayega kya kal", "Order cancel ho gaya kya",
      "Do din pehle courier wala aa gaya tha, main nahi tha", "Parcel galat jagah pahunch gaya", "Order ka message aa gaya tha", "पार्सल का मैसेज आ गया था, कल भेज दो",
      "Parcel wapas aa gaya hai kya aapke paas", "Parcel ka OTP aa gaya", "Order abhi tak nahi mila", "Parcel mujhe chahiye, do din pehle order kiya tha",
      "पार्सल अभी तक नहीं पहुंचा", "parcel innum varala", "Mujhe parcel lene office aa gaya hoon", "Delivery boy aa gaya tha par main ghar pe nahi tha",
      "Parcel pahunch gaya kya?", "Kya mera parcel pahunch gaya", "Parcel hub mein aa gaya hai kya", "பணம் என்கிட்ட இருக்கு, நாளைக்கு வாங்க",
      "Message vandhuchu, enna venum?",
    ],
  },
  {
    intent: "already_paid", about: "the order is already paid",
    yes: [
      "Online kar diya payment", "Maine UPI se pay kar diya hai", "Bhai online kiya hai payment", "Paise de diye the delivery boy ko",
    ],
    no: [
      "Online payment nahi hua", "Online pay kar dunga", "Paise ready rakh diye hain", "Online order kiya tha maine", "Maine website se order kiya tha, kal bhej do",
      "App pe address galat diya hai", "Ye app se order kiya hai", "पैसे तैयार किए हैं, कल भेजो", "ஆன்லைன்ல பே பண்ணட்டுமா?", "Maine order cancel kar diya tha app se",
      "Online cancel kiya tha maine", "Online check kiya, status galat hai", "Website pe complaint kiya hai", "Online complaint kar diya hai maine",
      "App me address change kar diya hai", "Payment nahi kiya hai abhi tak", "Online payment kiya ja sakta hai?", "Online pay panna mudiyuma",
    ],
  },
  {
    intent: "refuses_order", about: "the parcel is not wanted",
    yes: [
      "Seller ko return kar do", "Return it to the seller please", "Maine order cancel kar diya tha app se", "Online cancel kiya tha maine", "Parcel nahi chahiye",
      "Cash nahi hai aur parcel bhi nahi chahiye", "Paise nahi hai, parcel nahi chahiye", "Mera man nahi hai ab, cancel karo", "Man change ho gaya",
      "Mind change panniten, venam", "parcel thevai illa",
    ],
    no: [
      "Seller ke paas se address le lo", "Mood change nahi hua, kal bhej do", "Cash nahi hai, kal aana", "Cash nahi chahiye kya, online karun?",
      "Send it to the shop next door", "Please send to my shop tomorrow", "Dukaan pe bhej do kal", "दुकान पर भेज दो", "दुकान के पास भेज दो", "Need to change my address",
      "Paise nahi chahiye wapas, parcel bhejo", "Discount nahi chahiye, bas bhej do", "thevai illaya? cash?", "Seller ko bolo kal bhejne ko", "Wapas kal bhej do",
      "I changed my mind, I want it", "Cash thevai illa, online pay panren",
    ],
  },
  {
    intent: "never_ordered", about: "nobody ordered it",
    yes: [
      "None of us ordered this", "Humara order nahi hai yeh", "This parcel is not for me", "That is not for us",
    ],
    no: [
      "Nobody was home when they came", "Not for me, it is for my brother, send it tomorrow", "Morning is not for me, evening please", "Tomorrow is not for me.",
      "Mera flat nahi hai woh", "This is not our address", "இது எங்க வீடு இல்ல", "Mera order nahi aaya", "Nobody from your company called about the order I placed",
      "Nobody has delivered the order I placed", "No one came, I ordered last week", "Nobody told me the order was placed", "Nobody came with my order",
      "Nobody delivered what I ordered", "Yeh humara ghar nahi hai", "யாருமே வரல",
    ],
  },
];

const wrong = (texts: string[], intent: Intent, wanted: boolean) => texts.filter((t) => readWithRules(t).intents.has(intent) !== wanted);

for (const { intent, about, yes, no } of GROUPS) {
  describe(about, () => {
    test(`${yes.length} messages say so`, () => assert.deepEqual(wrong(yes, intent, true), []));
    test(`${no.length} only sound like it`, () => assert.deepEqual(wrong(no, intent, false), []));
  });
}
