/** Finds the delivery day and time in a message: "kal nahi, parso shaam ko" -> day after tomorrow, evening. */
import type { Slot } from "../tms/types.js";
import type { DayRef } from "./dates.js";
import { plain, words } from "./vocabulary.js";

const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec";
const NUM: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, che: 6, saat: 7, aath: 8, nau: 9, das: 10, dus: 10, gyarah: 11, barah: 12,
  एक: 1, दो: 2, तीन: 3, चार: 4, पांच: 5, पाँच: 5, छह: 6, छः: 6, सात: 7, आठ: 8, नौ: 9, दस: 10, ग्यारह: 11, बारह: 12,
  ஒரு: 1, இரண்டு: 2, ரெண்டு: 2, மூன்று: 3, மூணு: 3, நான்கு: 4, நாலு: 4, ஐந்து: 5, அஞ்சு: 5, ஆறு: 6, ஏழு: 7, எட்டு: 8, ஒன்பது: 9, பத்து: 10, பதினொரு: 11, பன்னிரண்டு: 12,
};
const toNum = (s: string): number => NUM[s.toLowerCase()] ?? Number(s);
const N = `\\d{1,2}|${Object.keys(NUM).join("|")}`;

/** "The next day" is tomorrow, except right after "tomorrow is not possible". Then it is the day after. */
const NEXT_DAY = {
  latin: "next day|agle din|agla din|अगले दिन|अगला दिन",
  tamil: "(?<!நாளை[\\p{L}\\p{M}]*\\s?)(?:அதுக்கு |அதற்கு )?(?:அடுத்த|மறு) ?(?:நாள்|தினம்)\\S*|(?:அதுக்கு|அதற்கு) ?(?:அப்புறம்|பிறகு)|adutha naal|maru ?naal|(?:adu|adhu|athu|indha naalu?|andha naalu?)kk?u (?:appuram|apram|aprom|pirag\\w*)|appuram naal\\w*",
};
const TOMORROW_REFUSED = new RegExp(
  "(?<![\\p{L}\\p{M}])(?:tom+or+ow|tmrw|tmr|tom|kal|कल|நாளை\\S*|(?:அடுத்த|மறு) ?நாள்\\S*|naa?lai(?:kk?u)?)(?:\\s+[\\p{L}\\p{M}]+){0,2}?\\s+(?:no|not|won'?t|can'?t|cannot|impossible|nahi|nahin|nhi|busy|tough|difficult|hard|mushkil|नहीं|नही|व्यस्त|मुश्किल|இல்ல|முடியாது|வேண்டாம்|பிஸி|கஷ்டம்|வர முடியாது|mudiya\\w*|venaa?m|vendaa?m|kashtam|illa)(?![\\p{L}\\p{M}])" +
  "|(?:வேண்டாம்|வேணாம்|not|no) (?:நாளை\\S*|tomorrow)\\s*[.,!?]", "iu");

type DayRule = [RegExp, (m: RegExpMatchArray) => DayRef];
const g = (latin: string, tamil = "") => words(latin, tamil, "giu");
// Order matters: "day after tomorrow" must be taken before "tomorrow".
const DAY_RULES: DayRule[] = [
  [g("(?:next )?day (?:after|of) (?:tom+or+ow|tmrw|tmr|tom)|tom+or+ow'?s next day|kal ke agle din|कल के अगले दिन|overmorrow|the day after|day after|kal ke baa?d(?: (?:wale|waale) din)?|parson?|parsoo?n?|कल के बाद|परसों|परसो", "நாளை[\\p{L}\\p{M}]*\\s?(?:மறு|அடுத்த) ?(?:நாள்|தினம்|நாளே)\\S*|நாளன்னைக்கு|நாளைக்கு (?:அப்புறம்|பிறகு)|naalai marunaal|nalai marunal|naalanniku|naa?laikk?u (?:appuram|apram|aprom|adutha naal|marunaal)"), () => ({ offset: 2 })],
  [g("narso|narson|नरसों"), () => ({ offset: 3 })],
  [new RegExp(`(?<![\\p{L}\\p{N}])(?:in |after )(${N})\\s*days?|(?<![\\p{L}\\p{M}\\p{N}])(${N})\\s*(?:din|दिन)\\s*(?:(?:ke|के)\\s+)?(?:baa?d|mein|me|बाद|में)|(${N})\\s*(?:days? (?:later|from (?:now|today))|நாட்கள்|நாள்)\\S*`, "giu"),
    (m) => ({ offset: toNum(m[1] ?? m[2] ?? m[3]!) })],
  [g("next week|next month|after a week|ek hafte|agle hafte|agle mahine|अगले (?:हफ्ते|हफ़्ते|सप्ताह|महीने)|एक हफ्ते", "அடுத்த (?:வாரம்|மாதம்)"), () => "later"],
  [g("tom+or+ow|tomm?orr?o|tomo|tom|tmrw|tmrrw|tmoro|tmw|tmr|2moro|2mrw|kal|kl|कल|टुमारो", "நாளை|டுமாரோ|டுமாரோவ்|naalai|nalai|nalaikku|naalaikku|naalaa?(?![\\p{L}])"), () => ({ offset: 1 })],
  [g(NEXT_DAY.latin, NEXT_DAY.tamil), () => ({ offset: 1 })],
  [g("today|tdy|2day|tonight|tonite|this (?:morning|afternoon|evening)|aaj|aj|abhi|right now|आज|अभी|टुडे", "இன்று|இன்னைக்க|இன்னிக்க|இன்றைக்க|இன்றே|டுடே|innaikku|inniku|indru"), () => ({ offset: 0 })],
  [g("sunday|sun|itwar|itvaar|ravi[wv]aa?r|रविवार|इतवार|संडे", "ஞாயிறு|ஞாயிற்று|சண்டே"), () => ({ weekday: 0 })],
  [g("monday|mon|som[wv]aa?r|सोमवार|मंडे", "திங்கள்|திங்கட்|மண்டே|thingal"), () => ({ weekday: 1 })],
  [g("tuesday|tues?|mangal[wv]aa?r|मंगलवार|मंगल|ट्यूजडे", "செவ்வாய்|டியூஸ்டே|sevvaai|sevvai"), () => ({ weekday: 2 })],
  [g("wednesday|wed|budh[wv]aa?r|बुधवार|वेडनेसडे", "புதன்|வெட்னஸ்டே|budhan|pudhan"), () => ({ weekday: 3 })],
  [g("thursday|thurs?|(?:guru|gur|brihaspati)[wv]aa?r|गुरु ?वार|बृहस्पतिवार|बीफे|थर्सडे", "வியாழ|தர்ஸ்டே|viyaa?zhan|viyaa?lan"), () => ({ weekday: 4 })],
  [g("friday|fri|shukr?a?[wv]aa?r|jumm?a|शुक्र ?वार|जुम्मा|फ्र[ाी]इ?डे", "வெள்ளி|ஃப்ரைடே|பிரைடே|velli"), () => ({ weekday: 5 })],
  [g("saturday|sat|weekend|shani[wv]aa?r|शनि ?वार|सैटरडे", "சனி|சாட்டர்டே|sani ?kizhamai"), () => ({ weekday: 6 })],
  [new RegExp(`(?<![\\d/])(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:of\\s+)?(${MONTHS})[a-z]*`, "giu"),
    (m) => ({ dayOfMonth: Number(m[1]), month: MONTHS.split("|").indexOf(m[2]!.toLowerCase()) + 1 })],
  [new RegExp(`(?<![\\p{L}])(${MONTHS})[a-z]*\\s+(\\d{1,2})(?!\\d)`, "giu"),
    (m) => ({ dayOfMonth: Number(m[2]), month: MONTHS.split("|").indexOf(m[1]!.toLowerCase()) + 1 })],
  [/(\d{1,2})\s*(दिसंबर|जनवरी|டிசம்பர்|ஜனவரி)/gu, (m) => ({ dayOfMonth: Number(m[1]), month: /दिस|டிச/.test(m[2]!) ? 12 : 1 })],
  [/(?<![\d/-])(\d{1,2})[/-](\d{1,2})(?:[/-]\d{2,4})?(?![\d/-])/g, (m) => ({ dayOfMonth: Number(m[1]), month: Number(m[2]) })],
  [/(?<!\d)(\d{1,2})(?:(?:st|nd|rd|th)(?![\p{L}])|\s*(?:tarikh|taarikh|tareekh|तारीख|தேதி|ஆம் தேதி|ko(?![\p{L}])|को))/giu, (m) => ({ dayOfMonth: Number(m[1]) })],
  [g("any ?day|kabhi bhi|koi bhi din|asap|as (?:soon|early) as possible|jaldi|jitna jaldi|earliest|whenever|कभी भी|जल्दी|किसी भी दिन", "எந்த நாளும்|எப்போது வேண்டுமானாலும்|சீக்கிரம்"), () => "any"],
];

type SlotRule = [RegExp, (m: RegExpMatchArray) => Slot | "any"];
const hourToSlot = (hour: number): Slot => (hour < 12 ? "morning" : hour < 16 ? "afternoon" : "evening");
const clockRule = (m: RegExpMatchArray): Slot => {
  let hour = toNum(m[1]!);
  const unit = (m[2] ?? "").toLowerCase();
  if (/p/.test(unit) && hour < 12) hour += 12;
  else if (/a/.test(unit) && hour === 12) hour = 0;
  else if (!/[ap]\.?m/.test(unit) && hour >= 1 && hour <= 7) hour += 12; // "5 baje" is 5 pm
  return hourToSlot(hour);
};
const SLOT_RULES: SlotRule[] = [
  [g("(?:before|b4|by|till|until|upto|up to) (?:noon|lunch|12)|(?:d[ou]p[ae]?h[ae]?r|lunch) (?:se|ke) (?:pehle|pahle)|दोपहर (?:से|के) पहले|forenoon|मॉर्निंग|मार्निंग|भोर|bhor|(?:first|1st|pehla|pehle) half|pre.?lunch|mornings?|mrng|subah|subha|subeh|savere|सुबह|सवेरे|सुबेरे", "மதியத்துக்கு முன்|காலை|மார்னிங்|kaalai\\p{L}*|kalai\\p{L}*"), () => "morning"],
  [g("after ?noons?|noon|mid ?day|(?:second|2nd|doosra|dusra) half|post.?lunch|din (?:me|mein)|दिन में|after lunch|lunch(?: ke)?(?: time)?|d[ou]-?p[ae]?h[ae]?r|दोपहर|दुपहर|दोपहेरे?|दुपर|दोपहरी|आफ्टरनून", "மதியம்|ஆப்டர்நூன்|ஆஃப்டர்நூன்|மத்தியான|பிற்பகல்|நண்பகல்|mathiya\\p{L}*|madhiya\\p{L}*"), () => "afternoon"],
  [g("evenings?|evng|eve|night|tonight|shaam|sham|shyam|saam|raat|rat|after (?:office|work)|office ke baa?d|शाम|सायं|संध्या[\\p{L}\\p{M}]*|सांझ|ईवनिंग|नाइट|sandhya|saa?njh|रात|(?:ऑफिस|दफ्तर) के बाद", "மாலை|ஈவினிங்|ஈவ்னிங்|நைட்|சாயங்கால|சாயந்திர|சாயந்தர|இரவு|ராத்திரி|maalai\\p{L}*|malai\\p{L}*|saaya\\p{L}*|saya\\p{L}*|raathiri|iravu"), () => "evening"],
  [/(?<=(?:tomorrow|tmrw|today|day)\s)a\.?m\.?(?![\p{L}])/giu, () => "morning"],
  [new RegExp(`(?<![\\p{L}\\p{M}\\d])(${N})(?:[:.]?\\d{2})?[\\s-]*(?:(?:-|–|to|se|and|से)\\s*\\d{1,2}(?:[:.]\\d{2})?\\s*)?(a\\.?m|p\\.?m|o'? ?clock|baje|bje|बजे|மணி|mani(?![a-jl-z]))`, "giu"), clockRule],
  [/(?:after|before|by|around|at|from|post|between)\s+(\d{1,2})(?::\d{2})?(?!\d|\s*(?:days?|rs|st|nd|rd|th|jan|dec))()/giu, clockRule],
  [/(?<![\d:])(\d|1[0-2])\s*(?:(?:ke|k|के)\s+(?:baa?d|pehle|pahle|बाद|पहले)|(?:க்கு\s*)?(?:மேல|அப்புறம்|பிறகு))()/giu, clockRule],
  [/(?<!\d)([01]?\d|2[0-3]):[0-5]\d()/g, clockRule],
  [g("any ?time(?! (?:after|before|between|from|post|till|until))|kabhi bhi|kisi bhi time|whole day|all day|कभी भी|किसी भी समय|पूरे दिन", "எப்போது வேண்டுமானாலும்|எந்த நேரமும்"), () => "any"],
];

const NEG_AFTER = /^(?:\s+(?:toh?|main|mai|mein|hum|तो|मैं|हम)(?![\p{L}\p{M}])){0,2}(?:[\s]+(?!(?:nahi|nahin|nhi|not)\b)[\p{L}\p{M}']+){0,2}?\s+(?:nahi|nahin|nhi|nai|mat|not|no(?! problem| issue)|nah|impossible|tough|difficult|hard|mushkil|मुश्किल|கஷ்டம்|kashtam|नइखे|chhod\w*|छोड़\S*|won'?t|can'?t|isn'?t|doesn'?t|busy|(?:i'?m|am|be|is|are|was|were|going) (?:out|away)|travell?ing|bahar|baahar|व्यस्त|बिजी|बाहर|பிஸி|வெளிய\S*|नहीं|मत|வேண்டாம்|முடியாது|இல்லை|இல்ல(?![\p{L}\p{M}])|vendaa?m|venaa?m|illa|mudiya\w*)(?![a-z\u0900-\u097f])(?!\s*(?:tha|thi|the|था|थी|थे|to|toh|तो)(?![\p{L}\p{M}]))/iu;
const NEG_BEFORE = /(?<!\b(?:was|were|did|had)\s)(?:\bnot|\bno|\bdon'?t|\bcan'?t|\bcannot|\bwon'?t|\bexcept|\binstead of|\bbusy|\b(?:i'?m|am|be|is|are|was|were) (?:out|away)|\btravell?ing)(?:\s+(?:home|at|around|here|there|till|until|come|deliver|send|on|for|in|the|available|possible|be|do|it|free))*\s*$/iu;

/** Finds every mention in order, drops the refused ones ("kal nahi, parso"), returns one value. */
function pick<T>(text: string, rules: [RegExp, (m: RegExpMatchArray) => T][], otherWords?: RegExp): T | null {
  let left = text;
  const hits: { at: number; value: T; refused: boolean }[] = [];
  for (const [pattern, value] of rules) {
    for (const m of [...left.matchAll(pattern)]) {
      const end = m.index + m[0].length;
      const after = text.slice(end).split(/[,.;!?।]/)[0]!.match(NEG_AFTER)?.[0];
      const before = text.slice(0, m.index).split(/[,.;!?।]/).at(-1)!;
      // In "kal subah nahi" it is the morning that is refused, not tomorrow.
      const alone = /^\s*(?:na|ना)?\s*$/iu.test(text.slice(end).split(/[,.;!?।]/)[0]!) && /^\s*(?:no|not|nahi|नहीं|வேண்டாம்|வேணாம்)\s*$/iu.test(before);
      const refused = (after !== undefined && !otherWords?.test(after)) || NEG_BEFORE.test(before) || alone || /^\s+(?:na|ना)\s*(?:[,.!।]|$)/iu.test(text.slice(end));
      hits.push({ at: m.index, value: value(m), refused });
      left = left.slice(0, m.index) + "\u0002".repeat(m[0].length) + left.slice(end);
    }
  }
  const wanted = hits.filter((h) => !h.refused).sort((a, b) => a.at - b.at);
  return (CORRECTION.test(text) ? wanted.at(-1) : wanted[0])?.value ?? null;
}
const ANY_SLOT_WORD = words("morning|afternoon|evening|subah|d[ou]p[ae]?h[ae]?r|shaam|सुबह|दोपहर|शाम", "காலை|மதியம்|மாலை");

/**
 * "Kal" means yesterday as well as tomorrow. "Main kal ghar pe nahi tha, parso aana" is not a wish for
 * tomorrow. So days and times in a part of the message about the past are dropped.
 * Hindi and Tamil end such a part with the verb. English does not, so there the next request ends it.
 */
const PAST_VERB_LAST = words(
  "(?:tha|thi|aaya|aya|aaye|aayi|gaya|gaye|gayi|kiya|kia|hua|था|थी|थे|आया|आए|आयी|आई|गया|गए|गई|किया|हुआ)(?: (?:tha|thi|hai|था|थी|थे|है))?",
  "(?:இருந்தே|இருந்தோ|இருந்தா(?!ல்)|வரவில்லை|வரல(?!ா)|வந்தா(?!ல்|\\s*(?:நல்ல|போதும்|சரி|ஓகே|பரவா))|வந்தீ|எடுக்கவில்லை|எடுக்கல|போனே|போயிருந்)\\S*", "giu");
const PAST_ENGLISH = /\b(?:was|were|wasn'?t|weren'?t|had|didn'?t|did not|came|called|yesterday|missed|went|couldn'?t|could not|last (?:night|time|week))\b/iu;
const NEXT_REQUEST = /(?<!\b(?:didn'?t|did not|never|not|to|nobody|no one|don'?t|do not|even|from|right|until|till|by)\s)\b(?=(?:so|but|now|(?:please|pls|plz)(?!\s*(?:$|[.,!?]))|kindly|send|deliver|come|bring|try|can (?:you|u)|could you|i want|i need|lekin|magar|ab)\b)|(?=लेकिन|मगर|अब |ஆனா)/giu;
const CLEARLY_FUTURE = /\b(?:day after|tom+or+ow|tmrw|tmr|2moro)\b/iu;
const SENTENCE_END = /[,;!?।\n]|\.(?!\d)/u;

function parts(text: string): string[] {
  const split = text.replace(NEXT_REQUEST, ", ").split(SENTENCE_END);
  return split.flatMap((part) => {
    const verbs = [...part.matchAll(PAST_VERB_LAST)];
    if (verbs.length) return [part.slice(verbs.at(-1)!.index + verbs.at(-1)![0].length)]; // only what follows the past verb
    if (!PAST_ENGLISH.test(part)) return [part];
    const future = part.search(CLEARLY_FUTURE);
    return future >= 0 ? [part.slice(future)] : [];
  });
}

/** Words that turn a day into a wish: "I work in the morning, evening is better". */
const ASKS = words(
  "please|pls|send|deliver|come|bring|ok|okay|fine|better|best|good|works?|suits?|free|available|prefer\\w*|possible|want|(?:at|will be) home|" +
  "bhej\\w*|aana|aao|aaiye|aaiyega|aa ?ja\\w*|le ?aa\\w*|de ?d\\w*|dena|theek|thik|sahi|chalega|rahega|rahunga|rahungi|milunga|milungi|" +
  "पहुँचा[\\p{L}\\p{M}]*|पहुंचा[\\p{L}\\p{M}]*|भेज[\\p{L}\\p{M}]*|भिजवा[\\p{L}\\p{M}]*|आइए|आना|आ जा[\\p{L}\\p{M}]*|दे द[\\p{L}\\p{M}]*|ठीक|सही|चलेगा|रहूंगा|रहूँगा|रहूंगी|मिलूंगा|रहेगा",
  "அனுப்ப|வாங்க|வாருங்கள்|வரவும்|வரலாம்|வர சொல்|சரி|ஓகே|இருப்பே|கொண்டு|முடியும்|பரவாயில்ல|குடுங்க|கொடு");
/** "I'm out of town till tomorrow night": days on which nobody is there, so not a wish. */
const AWAY_UNTIL = /\b(?:out of \w+|away|busy|travell?ing|on leave|not (?:at )?(?:home|here|there|around|available|in \w+))(?: \w+){0,2}? (?:till|until|upto|up to)\s[^,.;!?\n]*?(?=[,.;!?\n]|$|\b(?:so|but|and|then|please|pls)\b)/giu;
/** "Tomorrow 10-12" is a time. Alone, "10-12" is a date. */
const HOUR_RANGE = /(?<![\d/-])(\d|1\d|2[01])\s*(?:-|–|to|se)\s*\d{1,2}(?![\d/-]|\s*(?:days?|din|दिन))/iu;
const CORRECTION = /(?:^|[.,!]\s*)(?:no,? )?wait\b(?! for)|\bi mean\b|\b(?:instead|make it|change|actually|balki|ki jagah)\b|की जगह|बजाय|பதிலாக/iu;

export function parseWhen(text: string): { day: DayRef | null; slot: Slot | "any" | null } {
  let t = plain(text).replace(/(?<![\p{L}])([ap])\.\s?m(?![\p{L}])\.?/giu, "$1m")
    .replace(/\bchristmas eve\b/gi, "24 dec").replace(/\b(?:christmas|x-?mas)\b/gi, "25 dec").replace(/\bnew year(?:'?s)?(?: day)?\b/gi, "1 jan")
    .replace(/\bgood\s+(?:morning|afternoon|evening|night)\b|शुभ\s*(?:रात्रि|संध्या)|(?:காலை|மாலை)\s*வணக்கம்/giu, " ").replace(AWAY_UNTIL, " ");
  const besideHours = HOUR_RANGE.test(t) ? pick(t.replace(HOUR_RANGE, " "), DAY_RULES) : null;
  if (besideHours && typeof besideHours === "object" && !("dayOfMonth" in besideHours)) t = t.replace(HOUR_RANGE, " $1 baje ");
  // "Not tomorrow. The next day" is the day after tomorrow.
  const nextDay = new RegExp(`${NEXT_DAY.latin}|${NEXT_DAY.tamil}`, "giu");
  const present = parts(TOMORROW_REFUSED.test(t) ? t.replace(nextDay, " parso ") : t);
  if (CORRECTION.test(t)) {
    const all = present.join(", ");
    return { day: pick(all, DAY_RULES, ANY_SLOT_WORD), slot: pick(all, SLOT_RULES) };
  }
  const found = present.map((p) => ({ day: pick(p, DAY_RULES, ANY_SLOT_WORD), slot: pick(p, SLOT_RULES), asks: ASKS.test(p) }));
  // The part that asks for something comes first, and there a day together with a time beats a lone day.
  const rank = (f: (typeof found)[number]) => (f.asks ? 2 : 0) + (f.day && f.slot ? 1 : 0);
  const ordered = found.filter((f) => f.day || f.slot).sort((a, b) => rank(b) - rank(a));
  // "Parso subah tak, jaldi bhejo": a named day beats "soon".
  const day = ordered.find((f) => f.day && f.day !== "any") ?? ordered.find((f) => f.day);
  return { day: day?.day ?? null, slot: ordered.find((f) => f.slot)?.slot ?? null };
}
