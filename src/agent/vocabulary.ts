/**
 * The words behind every intent, in English, Hinglish, Hindi and Tamil. Data, no logic.
 * In each list the first string holds Latin and Devanagari words, the second one Tamil.
 */
import type { Topic } from "./understanding.js";

/** Hindi is typed with and without the dot below (ज़रूरत, जरूरत). Both become the same text. */
export const plain = (s: string): string =>
  s.normalize("NFC").replaceAll("\u093c", "").replace(/[’‘]/g, "'").replace(/[\u200b-\u200d\ufeff]/g, "").replace(/([a-z])\1{2,}/gi, "$1");

/** Whole-word match for Latin and Devanagari; prefix match for Tamil, which glues suffixes on. */
export function words(latinOrHindi: string, tamil = "", flags = "iu"): RegExp {
  latinOrHindi = plain(latinOrHindi);
  const edge = "[\\p{L}\\p{M}\\p{N}]";
  const main = `(?<!${edge})(?:${latinOrHindi})(?!${edge})`;
  return new RegExp(tamil ? `${main}|(?<!${edge})(?:${tamil})` : main, flags);
}

export const STOP_ALONE = /^\W*(?:please\s+|pls\s+)?(?:stop|स्टॉप|ஸ்டாப்|unsubscribe|opt[\s-]?out)(?:\s+(?:it|this|now|please|pls|all|karo|kar do|करो|messages?|msgs?))*\W*$/iu;
// STOP in a sentence: a word for "end it" and a word for our messages, in either order.
// "Mujhe koi message nahi mila" (I got no message) must not match: an opt-out cannot be undone.
const OUR_MESSAGES = "messages?|messaging|msgs?|msging|texts?|texting|sms|whatsapp|communications?|notifications?|updates|alerts|reminders?|spam\\w*|contact(?:ing)?|" +
  "मैसेज\\S*|मेसेज\\S*|संदेश\\S*|सूचना\\S*|नोटिफिकेशन\\S*|मेसेजेस|(?:மெசேஜ|மெஸேஜ|செய்தி|தகவல்|நோட்டிஃபிகேஷன்|நோட்டிபிகேஷன்)\\S*";
const OTHER_WORDS = (max: number) => `(?:\\s+(?!(?:and|but|then|aur|par|parcel|order|और|पार्सल|ऑर्डर|பார்சல்\\S*|ஆர்டர்\\S*|டெலிவரி\\S*)\\s)[^\\s.,!?।]+){0,${max}}?\\s+`;
// "You never send updates" and "you did not send any message" are complaints. "I request you do not send" is an opt-out.
const NOT_A_COMPLAINT = "(?<!(?<!(?:request\\w*|ask\\w*|tell\\w*|want) )(?:you|u|they|he|she|people|guys|company|did|does|why)(?: guys| people| all)? )";
const END_IT_FIRST = `stop|cease|quit|enough|no more|${NOT_A_COMPLAINT}(?:don'?t|do not|never|not) (?:want|need|like|send)|` + "(?:band|bandh|bas|stop) kar\\w*|(?<!(?:call|phone) )mat (?:bhej|kar)\\w*|roko|rok do|" +
  "बंद (?:कर|की)\\S*|बस कर\\S*|मत (?:भेज|कर)\\S*|रोक\\S*|போதும்\\S*|நிறுத்து\\S*";
const END_IT_LAST = "stop|band|bandh|roko|rok do|mat(?: (?:bhej|kar|kij|send|do|message)\\w*|(?=\\s*(?:$|[.,!])))|na (?:bhej|kar|kijiye)\\w*|nahi (?:chahiye|chaiye|bhej(?:o|na|iye\\w*|ein|en)|karo|karna|kijiye)|" +
  "बंद|मत(?: (?:भेज|कर|कीज|दो)\\S*|(?=\\s*(?:$|[.,!।])))|रोक\\S*|(?:न|ना) (?:भेज|कर)\\S*|नहीं (?:चाहिए|चाहिये|भेजो|भेजना|भेजिए|भेजें|करो|करना)|(?:அனுப்பாத|பண்ணாத|வேண்டாம்|வேணாம்|அனுப்ப வேண்டாம்|நிறுத்து|நிறுத்தி|போதும்)\\S*";
const WORD_EDGE = ["(?<![\\p{L}\\p{M}])", "(?![\\p{L}\\p{M}])"] as const;
export const STOP_MESSAGES = [
  new RegExp(`${WORD_EDGE[0]}(?:${END_IT_FIRST})${OTHER_WORDS(6)}(?:${OUR_MESSAGES})${WORD_EDGE[1]}`, "iu"),
  new RegExp(`${WORD_EDGE[0]}(?:${OUR_MESSAGES})${OTHER_WORDS(4)}(?:${END_IT_LAST})${WORD_EDGE[1]}`, "iu"),
  new RegExp(`${NOT_A_COMPLAINT}\\b(?:don'?t|do not|never) (?:ever |again )?(?:message|msg|text|contact|whatsapp|sms)\\b`, "iu"),
  /(?<!\b(?:did|does|do|have|has|had|could|why) (?:(?:you|they|he|she|u|people) )?)\bnot (?:to )?(?:message|msg|text|contact|sms) me\b/iu,
  // "Koi bhi message na aaye." Not "agar message na aaye toh call karna".
  new RegExp(`^(?!.*(?<![\\p{L}\\p{M}])(?:agar|if|jab|अगर|जब)(?![\\p{L}\\p{M}])).*${WORD_EDGE[0]}(?:${OUR_MESSAGES}) (?:na|ना|न) (?:aaye|aaiye|aana chahiye|आए|आये|आना चाहिए)\\s*(?:[.!।]|$)`, "isu"),
  new RegExp(`${WORD_EDGE[0]}(?:zyada|jyada|aur|ab|और|अब|ज्यादा) (?:koi |कोई )?(?:${OUR_MESSAGES}) (?:nahi|nhi|नहीं)\\s*(?:[.,!।]|$)`, "iu"),
  /\bstop\b.{0,15}\bband\b|\bbhejna\s+band\s+kar/iu,
  /(?<!(?:டெலிவரி|ஆர்டர்|பார்சல்)\S*\s)(?:நிறுத்துங்க|நிறுத்தி(?:டு|விடு)ங்க)|^(?!.*(?:வேற|வேறு|புது|புதிய|மாத்த|மாற்ற|[6-9]\d{9})).*(?:நம்பர்|எண்)\S*\s(?:\S+\s){0,2}(?:வேண்டாம்|வேணாம்|அனுப்பாதீ)|தொந்தரவு (?:பண்ணாதீ|செய்யாதீ)/u,
  /\bstop (?:calling|pinging|spamming)\b|\b(?:don'?t|do not|never) (?:ping|spam|disturb|bother)\b/iu,
  // "Bhai please band karo", but not "yeh drama band karo", which is anger.
  /(?:^|[.,!।]\s*)(?:(?:please|pls|plz|bhai|bhaiya|yaar|sir|ab|ye|yeh|sab|ise|bas|प्लीज|कृपया|भाई|भैया|यार|अब|ये|यह|सब|इसे|बस)[\s,]+)*(?:band kar\w*|rok (?:do|dijiye)|बंद (?:कर|की)[\p{L}\p{M}]*|रोक (?:दो|दीजिए))(?:\s+(?:do|dijiye|na|yaar|ye|yeh|sab|abhi|दो|दीजिए|ना|यार|ये|यह|सब|अभी))*\s*(?:[.!,।]|$)/iu,
  /(?:aur|phir|dobara|और|फिर|दोबारा) .{0,12}(?:bhej\w*|भेज\S*) (?:toh?|तो) .{0,12}(?:complain|shikayat|report|police|block|शिकायत|रिपोर्ट)/iu,
  // "Is number pe ab kuch mat bhejo". Not "mere number pe call nahi aaya" (nobody called), and not "use my other number".
  new RegExp("^(?!.*(?:(?<![\\p{L}\\p{M}])(?:dusr|doosr|another|other|naya|naye|new|alternate|दूसर|नए|नया)|[6-9]\\d{9})).*(?:nambar|number|नंबर) (?:se|pe|par|से|पे|पर) (?:[^\\s.,!?।]+ ){0,4}?" +
    "(?:mat|मत|(?:na|न|ना) (?:kar|bhej|kij|कर|भेज|कीज)[\\p{L}\\p{M}]*|(?:nahi|nhi|नहीं)(?: (?:chahiye|chaiye|chahie|bhej(?:o|na|iye)|kar(?:o|na|ein|iye)|aana chahiye|चाहिए|चाहिये|भेजना|भेजो|भेजिए|करना|करो|आना चाहिए)|(?=\\s*(?:[.!।]|$))))(?![\\p{L}\\p{M}])", "isu"),
  /\b(?:unsubscribe|opt me out|remove my number|remove me)\b/iu,
  // "Number delete karo mera". Not "delete the old number, use the new one", and not "mera number block ho gaya tha".
  /^(?!.*(?<![\p{L}\p{M}])(?:new|naya|nayi|another|other|old|purana|alternate|update|change|add|use|dusra|doosra|नया|दूसरा|पुराना|बदल\S*)(?![\p{L}\p{M}]))(?:.*(?<![\p{L}\p{M}])(?<!(?:house|flat|door|plot|room|makan|ghar|order|मकान|घर)\s)(?:number|nambar|contact|नंबर)\s(?:\S+\s){0,3}?(?:(?:delete|remove|block) ?(?:karo|kar do|kar de|kar dijiye|kr do|kijiye|karna|karein)|hataa?o|hata (?:do|de|dena|dijiye|lo)|nikaa?lo|nikaa?l (?:do|de|dena|dijiye)|(?:डिलीट|रिमूव|ब्लॉक) (?:करो|करें|कर दो|कर दीजिए|कीजिए)|हटा(?:ओ|इए|एं| दो| दीजिए| लो)|निकाल(?:ो|िए| दो| दीजिए))|.*\b(?:delete|remove|erase) (?:my |mera |mere )(?:\w+ )?(?:number|nambar|contact|details|data))(?![\p{L}\p{M}])/isu,
  // Tamil typed in Latin letters: "message anuppadheenga", "thollai pannadheenga".
  /\b(?:messages?|msgs?|sms|texts?|whatsapp)\s(?:\w+\s)?(?:anupp?a?(?:dh|th|d)\w*|panna?(?:dh|th)\w*|(?:panna|anupp?a) ?koo?da(?:dh|th)u|vend?a?a?m|nir[ou]th\w*|podhum|pothum)\b|\b(?:tholl?ai|thondh?aravu|disturb) (?:panna?(?:dh|th)|seiya?(?:dh|th))\w*/iu,
];

export const NEG = "nahi|nahin|nhi|nai|nahee|नहीं|नही|ना|मत|mat|not|no|never|don'?t|won'?t|can'?t|cannot|isn'?t";
export const MONEY_TALK = words(
  "discount|discounts|offer|coupon|cash ?back|refund|refunds|compensation|for free|free (?:delivery|shipping|gift|item|product|of cost|me|mein|do|de do|kar do)|make it free|muft|reduce|reduction|cheaper|expensive|costly|overpriced|bargain|negotiate|price\\w* (?:is |are )?(?:too |very |so )?(?:high|much)|mehe?nga|mahanga|\\d+ ?% ?(?:off)?|percent|(?:kam|less|lower) (?:kar\\w*|kijiye|(?:the |your )?(?:price|amount|rate)|paisa)|(?:money|paise|paisa) (?:back|wapas|vapas|return)|my money|sasta|(?:less|lower) (?:charge|price|money|rate|amount)|waive\\w*|waiver|(?:remove|cut|drop|without) (?:the |your )?(?:cod |delivery |shipping |handling |extra )*(?:charges?|fees?)|(?:charges?|fees?) (?:\\w+ )?(?:hata\\w*|maa?f|remove|kam|less)(?: kar\\w*)?|(?:rate|price|paisa|paise|charge|amount|dam|daam) (?:thoda |thode |kuch )?(?:kam|less|cut|km)|(?:kam|km) (?:paise|paisa|rate|price|dam|daam|mein|me)|chh[ou]+t|concession|" +
  "छूट|कंसेशन|(?:चार्ज|शुल्क|फीस) (?:[\\p{L}\\p{M}]+ )?(?:हटा|माफ)[\\p{L}\\p{M}]*|(?:पैसे|पैसा|दाम|रेट|कीमत|चार्ज) (?:थोड़ा |थोड़े |कुछ )?(?:कम|मत)|कम (?:पैसे|दाम|रेट|में)[\\p{L}\\p{M}]*|डिस्काउंट|रिफंड|रिफ़ंड|ऑफर|कैशबैक|मुफ्त|पैसे वापस|कम (?:कर|की)[\\p{L}\\p{M}]*|सस्त[\\p{L}\\p{M}]*|महंग[\\p{L}\\p{M}]*|महँग[\\p{L}\\p{M}]*",
  "தள்ளுபடி|டிஸ்கவுண்ட்|ரீஃபண்ட்|ரீபண்ட்|பணத்தை திருப்பி|பணம் திரும்ப|இலவச|ஆஃபர்|விலை\\S* (?:குறை|அதிகம்|ஜாஸ்தி)|குறைச்ச|குறைத்து|குறைங்க|குறைக்க (?:முடியு|சொல்லு)|கம்மி (?:பண்ணு|பண்ணி|செய்)|(?:காசு|பணம்|விலை|ரேட்)\\S* கம்மி|சலுகை|கன்செஷன்|kammi pannu|vilai \\w*(?:kura|jaasthi|adhigam)");
export const NEVER_ORDERED = new RegExp(
  [
    "\\b(?:never|didn'?t|did not|haven'?t|have not|not)\\b(?![^.,]{0,20}\\b(?:get|got|receiv|cancel|reject|refus|return|come|came))[^.,]{0,20}\\border(?:ed)?\\b",
    "(?:\\b(?:parcel|order|kuch|kuchh)\\b|ऑर्डर|आर्डर|पार्सल|कुछ)[^.,।]{0,20}(?:\\b(?:nahi|nhi|nahin|nai|na)\\b|नहीं|ना|नां|नइखे) (?:bola|boli|mang[aw]\\w*|बोला|मंगवा[\\p{L}\\p{M}]*|मंगा[\\p{L}\\p{M}]*|किया|किये|दिया|दिए|कइनी|करी)",
    "(?:मंगवा|मँगवा|मंगा|मँगा)[\\p{L}\\p{M}]* (?:ही |तो )?(?:नहीं|ना|नां)(?![\\p{L}\\p{M}])|(?:नहीं|नां|ना|नइखे)(?:\\s[\\p{L}\\p{M}]+){0,3}\\s(?:ऑर्डर|आर्डर) (?:कर|कइ)[\\p{L}\\p{M}]*",
    "\\border pann?a(?: kooda)? ?(?:illa|mudiya|maat)\\w*",
    "\\border\\b[^.,]{0,15}\\b(?:nahi|nhi|nahin|nai)\\b[^.,]{0,10}\\b(?:kiya|ki|kari|diya|kia)\\b",
    "\\b(?:never|didn'?t|did not)\\s(?:place|make|buy|bought)\\w*\\b(?! it from)|\\border pann?a(?:ve|vey)? ?illa",
    "ஆர்டர்[^.]{0,15}(?:வே இல்ல|லை(?![\\p{L}\\p{M}]))",
    "\\b(?:nahi|nhi|nahin)\\b[^.,]{0,10}\\b(?:mangwaya|mangaya|manga|order (?:kiya|kari|ki))\\b|(?:mere|मेरे) (?:orders?|ऑर्डर) (?:me|mein|में) (?:nahi|नहीं)|not in my orders",
    "(?:नहीं|ना) (?:मंगा|मँगा|मंगवा|मँगवा)[\\p{L}\\p{M}]*|ஆர்டர் (?:பண்ண|செய்த|போட்ட)\\S* (?:இல்ல|கிடையாது)|கேட்க(?:ல(?!ா)|வில்லை)|(?:இதை|எதுவும்|எதையும்|ஒன்னும்) வாங்க(?:ல(?!ா)|வில்லை)",
    "\\b(?:not|isn'?t) (?:my|mine|ours)\\b(?: order| parcel)?|\\b(?:not|isn'?t) (?:our (?:order|parcel|package|delivery|item))|\\b(?:this|it|that|(?:parcel|order|package|item|product))(?:'?s| is)? (?:not|isn'?t) for (?:us|me)\\b|(?:not|n't) belong to (?:us|me)\\b",
    // "Nobody here ordered this". Not "nobody came with my order".
    "\\b(?:no ?one|nobody|none of us)(?:\\s(?!(?:came|come|deliver\\w*|call\\w*|br\\w+|told|visit\\w*|i|we|he|you|has come)\\b)[\\w']+){0,5}\\s(?:placed|ordered|bought|booked|purchased)\\b",
    "\\b(?:mer[aie]|hamaa?r[aie]|humaa?r[aie]) (?:order |parcel |package |packet |cheez |saamaa?n |samaa?n )?(?:nahi|nhi|nahin) (?:hai|h)\\b",
    "इ(?:से|सको) (?:किसी ने |हमने |मैंने )?नहीं (?:मंगा|मँगा)|(?:मेरा|मेरी|हमारा|हमारी) (?:ऑर्डर |पार्सल |चीज़? |सामान )?नहीं है|என்னுடையது (?:இல்லை|அல்ல)|என் (?:ஆர்டர்|பார்சல்) (?:இல்லை|அல்ல)",
    "ऑर्डर[^।.,]{0,15}नहीं[^।.,]{0,10}(?:किया|दिया|की)|नहीं मंगाया|नहीं मँगवाया|नहीं मंगवाया",
    "ஆர்டர்[^.]{0,15}(?:செய்யவில்லை|செய்யல|பண்ணல|பண்ணவில்லை|போடவில்லை|(?:பண்ண|செய்|போட)\\S*\\s?மாட்ட)|இது (?:நம்ம|எங்க|என்)\\S* ?(?:ஆர்டர்|பார்சல்|பொருள்)? ?(?:இல்ல|கிடையாது|அல்ல)|\\b(?:namma|(?:namma|enga|en|ennoda|engaloda) (?:order|parcel)) ill(?:a|ai|aya|aiya)\\b|\\border\\b.{0,15}\\b(?:pannala|seiyala|podala)\\b",
  ].join("|"), "iu");
export const KEEP = /\b(?:don'?t|do not|mat|not|na)\s+(?:cancel|return|wapas|stop)\b|\b(?:cancel|return|wapas)\s+(?:mat|na|nahi)\b|(?:रद्द|कैंसिल|वापस)\s*(?:मत|नहीं)|(?:ரத்து|கேன்சல்)\s*(?:செய்யாதீ|வேண்டாம்|பண்ணாதீ)/iu;
/** "Send it back to the seller", in any order of words. Not "seller ko bolo, kal bheje" and not "seller ko complaint bhejo". */
const SELLER = "(?:sellers?|senders?|shop ?keepers?|shopkeeper|du[kc]aa?nda+r|merchants?|vendors?|विक्रेता|सेलर|दुकानदार|दुकान|भेजने वाले)";
const NOT_TOLD = "(?!bol|keh|kah|bata|complain|shikaya|message|msg|mail|photo|feedback|paise|paisa|बोल|कह|बता|शिकायत|मैसेज|पैसे)";
export const BACK_TO_SELLER = words(
  `(?:re-?route|send|return|ship|forward|take|give)\\w*(?: (?!(?:complaint|message|mail|photo|feedback)\\b)\\w+){0,3} to (?:the |its |your |my )?(?:\\w+ )?${SELLER}|` +
  `${SELLER} (?:ko|ke paas|ke pass|को|के पास|kitt?a|kitt?e|kitt?ayae) (?:${NOT_TOLD}[\\p{L}\\p{M}]+ ){0,3}?(?:bhej|wapas|vapas|return|lauta|anupp|kudu|भेज|वापस|लौटा|रिटर्न)[\\p{L}\\p{M}]*`,
  "(?:கடைக்கார|விற்பனையாள|செல்லர்|அனுப்பின(?:வ|வங்)|அனுப்புன(?:வ|வங்))\\S* ?(?:கிட்ட|கிட்டயே|க்கு|க்கே)? ?(?:\\S+ )?அனுப்பி?(?:ரு|டு|வி|ங்க|ச்சு)\\S*");
/** A new mind is a refusal only when nothing in the message asks for the parcel. */
export const NEW_MIND = words(
  "(?:changed (?:my|our|the) mind|(?:my|our) mind (?:has |is |got )?changed|change of mind|(?:mood|mind|mann|man|iraa?da) (?:toh? )?(?:change|chenj|badal)\\w*|(?:मन|मूड|इरादा|माइंड) (?:तो )?(?:बदल|चेंज)[\\p{L}\\p{M}]*)",
  "மனச\\S* (?:மாத்தி|மாற்றி|மாறி)\\S*|(?:mind|manasu?) (?:change|maa?th?i|maa?ri)\\w*");
/** "Cash is not needed" is about the payment, not about the parcel. */
export const NO_CASH = words(
  "(?:cash|nakad|paisa|paise|कैश|नकद|पैसे)(?: (?!par|lekin|magar|but|parcel|order)[\\p{L}\\p{M}]+){0,2} (?:nahi|nhi|nahin|kyu\\w*|kyo\\w*|नहीं|क्यों)(?: (?:chahiye|chaiye|dena|dunga|lagega|चाहिए|देना|दूंगा|दूँगा))?|no (?:need|cash)(?: of| for)? cash",
  "(?:காசு|பணம்|கேஷ்|ரொக்கம்)\\S* (?:\\S+ )?(?:வேண்டாம்|வேணாம்|தேவை ?(?:இல்ல|யில்ல))\\S*|(?:cash|kaasu|panam) (?:\\w+ )?(?:venaa?ma?|vendaa?ma?|thevai ?y?ill\\w*)");
export const REFUSES = words(
  "(?:don'?t|do not|dont) (?:want|need|require)(?: (?:it|this|the (?:order|parcel|product)))?|no longer (?:want|need|require|interested)|not (?:needed|required)|no need|not interested|(?:don'?t|didn'?t|do not|did not) like|(?:take|send) back|(?:already )?(?:bought|got) (?:it |one )?(?:from )?(?:somewhere else|elsewhere|another)|cancel(?:led|lation)?|return (?:it|this|the (?:order|parcel)|kar\\w*|maar\\w*)|(?:pls|plz|please|kindly) return(?! (?:my |the )?(?:call|money))|ordered (?:it |this )?by mistake(?! cancel)|by mistake (?:\\w+ ){0,2}(?:order|ordered)(?! (?:\\w+ )?cancel)|galti se (?:\\w+ )?(?:order|mangwa\\w*|manga\\w*)(?! (?:\\w+ )?cancel)|lauta \\w+|no use(?: now)?|(?:take|send) (?:it|this) back|not to accept|(?:won'?t|will not|not) accept|arrange (?:for )?(?:its|the|a) return|stop (?:the |my )?(?:delivery|order|parcel)|refused?|reject(?:ed)?|(?:box|parcel|packet|package|packing|item|product|seal|saman|samaan) (?:\\w+ ){0,4}(?:damaged?|broken|torn|toota|tuta|phata|kharab)|(?:damaged|broken|torn|toota|tuta|phata) (?:hua |hui )?(?:box|parcel|packet|package|item|product|saman|samaan)|" +
  "(?:nahi|nhi|nahin|nai) (?:chahiye|chaiye|chahie|chaahiye|lena|lunga|loonga|lungi|rakhna)|(?:zaroorat|zarurat|jarurat|jaroorat) (?:nahi|nhi|nahin)|w[ao]p[ai]s (?:le|bhej|kar|lo)\\w*(?: jao)?|vap[ai]s (?:le|bhej|kar)\\w*|mat (?:bhejo|lao|lana)|(?:pasand|acch?a) nahi(?: laga| aaya)?|rehne do|" +
  "(?:नहीं|नही) (?:चाहिए|चाहिये|लेना|रखना|लूंगा|लूँगा|लूंगी)|(?:जरूरत|आवश्यकता) (?:नहीं|नही)|वापस (?:ले|भेज|कर)[\\p{L}\\p{M}]*|(?:नहीं|नही|ना) (?:लूं|लेंगे|चाही)|रिटर्न|लौटा (?:दो|दीजिए|देना)|(?:कोई|अब) काम नहीं(?! (?:आता|कर))|ना चाहिए|रद्द|कैंसिल|पसंद नहीं|(?:गलती|ग़लती) से (?:[\\p{L}\\p{M}]+ )?(?:ऑर्डर|मंगा|मंगवा)[\\p{L}\\p{M}]*(?! (?:[\\p{L}\\p{M}]+ )?(?:कैंसिल|रद्द))|मत भेजो|मत भेजिए|रहने दो|(?:पार्सल|डिब्बा|बॉक्स|सामान|पैकेट) (?:[\\p{L}\\p{M}]+ ){0,3}(?:टूटा|फटा|खराब)",
  "வேண்டாம்|வேணாம்|venaa?m|தேவை ?(?:இல்ல|யில்ல|ப்படவில்லை|ப்படல)|தேவையே இல்ல|ரிட்டர்ன்|திருப்ப அனுப்பு|(?<!(?:cash|kaasu|panam|change|address|online|link|call) )thevai ?y?illa(?!ya)|திருப்பி அனுப்பு|திரும்ப (?:அனுப்பு|எடுத்து)|பிடிக்க(?:வில்லை|ல)|ரத்து|கேன்சல்|vendam|venda|thiruppi");
/** "Got it from a shop": the parcel is not wanted. Without this, "le liya" sounds like "I received it". */
export const BOUGHT_ELSEWHERE = words(
  "(?:bought|got|purchased|took|taken|ordered|buy)(?! this)(?: \\w+){0,3} (?:from|at|on|in) (?:a |an |the |my |some |another |any )?(?:\\w+ )?(?:shops?|stores?|market|mall|amazon|flipkart|meesho|myntra)|(?:bought|got|purchased|took)(?: \\w+){0,3} (?:elsewhere|somewhere else|locally|offline)|" +
  "(?:du[kc]aa?n|shop|market|bazaa?r|store|mall|amazon|flipkart|meesho|kahin aur|dusr[ie] (?:jagah|dukaa?n)|doosr[ie] (?:jagah|dukaa?n)|offline) (?:se|pe|me|mein) (?:\\w+ ){0,2}(?:le|kharid|khareed|mil)\\w*|(?:दुकान|बाजार|मार्केट|स्टोर|कहीं और|दूसरी जगह|अमेज़न|फ्लिपकार्ट) (?:से|में|पर) (?:[\\p{L}\\p{M}]+ ){0,2}(?:ले|खरीद|मिल)[\\p{L}\\p{M}]*",
  "(?:கடை|மார்க்கெட்|வேற இடத்த|அமேசான்)\\S* (?:\\S+ ){0,2}(?:வாங்கி|எடுத்து)\\S*|(?:kadai|market|amazon)\\w* (?:\\w+ ){0,2}vaangi\\w*");
export const PAY_ONLINE = words(
  "online|upi|g ?pay|google pay|phone ?pe|paytm|prepaid|pre-paid|net ?banking|(?:credit|debit|by) card|card (?:payment|se|swipe)|swipe|payment link|pay ?link|qr(?: code)?|pay (?:now|online)|scan(?:ner)?|pay (?:it )?(?:by|on|with|from|through|using|via) (?:the |my |a )?(?:phone|mobile|card|app)|(?:phone|mobile) se (?:pay|payment|paise|paisa)\\w*|bank transfer|digital(?:ly)?|link (?:bhej|send|do|de|anuppu|kudu|share)\\w*|send (?:me )?(?:a |the )?link|" +
  "ऑनलाइन|यूपीआई|यू पी आई|पेमेंट लिंक|लिंक|जीपे|गूगल पे|फोनपे|फोन पे|पेटीएम|कार्ड से|(?:फोन|मोबाइल) से (?:पैसे|पेमेंट|भुगतान|पे)|स्कैन|क्यूआर|डिजिटल",
  "ஆன்லைன|யுபிஐ|லிங்க்|கார்டு|ஜிபே|கூகுள் பே|போன் ?பே|(?:போன்|மொபைல்)\\S* (?:பே|பணம்|கட்ட)|ஸ்கேன்|க்யூஆர்");
const ONLINE = "online|upi|g ?pay|google pay|phone ?pe|paytm|cards?|net ?banking";
export const NOT_ONLINE = words(
  `(?:${NEG}) (?:(?:pay|want|use|using|have|got|do|know|like|wish|able|to|by|through|with|via|any|a|an|my|the|how) )*(?:${ONLINE})|(?:${ONLINE}|ऑनलाइन|यूपीआई)(?: (?!cash|nakad|paise|paisa|कैश|नकद|पैसे)[^\\s.,;!?]+){0,2} (?:nahi|nhi|nahin|mat|नहीं)|only cash|cash only|sirf cash|cash hi|सिर्फ नकद|नकद ही`,
  "ஆன்லைன\\S* (?:வேண்டாம்|முடியாது|இல்லை)");
/** "I already paid": the TMS says cash on delivery, so a person has to check. We must not ask for money twice. */
export const PAID = words(
  "(?:online|upi|website|app)(?: (?:hi|mein|me|se|pe|par|toh?))*(?: (?:pay|payment|jama|bhugtaa?n))? (?:kar )?(?:kiya|kia|diya|di|chuka diya)(?! (?:ja|jaa))(?: hai| tha| h)?|(?:bill|payment|paisa|paise|amount)(?: (?!nahi|nhi|kab|kaise|kaha)\\w+){0,3} jama (?:kiya|kar diya|kar di|ho gaya)|payment (?:ka|ki) (?:proof|receipt|screenshot|slip) (?:bhi )?(?:hai|h)|have (?:the |a |my |all )?(?:online )?(?:payment )?(?:proof|receipt|screenshot)|" +
  "(?:already|have|i'?ve|i|we) (?:already )?paid|paid (?:already|online|in advance|before)|payment (?:is |was |has been |already )*(?:done|made|completed|successful)|(?:money|amount|paise|paisa) (?:is |was |already |has been )*(?:deducted|debited|kat (?:gaye|gaya|chuk\\w*))|(?:it'?s|it is|this is|order is|already) (?:a )?prepaid|prepaid (?:order )?(?:hai|tha)|" +
  "(?:payment|paisa|paise|pay)(?: (?!nahi|nhi|nahin|kab|kaise)\\w+){0,2} (?:ho (?:gaya|gayi|gya|chuk\\w*)|kar (?:diya|diye|di|chuk\\w*)|kr diya|de (?:diya|diye|chuk\\w*))|" +
  "ऑनलाइन (?:[\\p{L}\\p{M}]+ )?(?:चुका|भर|जमा) ?(?:कर )?(?:दिया|दी|दिए|किया)|(?:पेमेंट|भुगतान|पैसे|पैसा)(?: (?!नहीं|नही|कब|कैसे|ना|तैयार|इकट्ठ|रख)[\\p{L}\\p{M}]+){0,3} (?:दिए|दिया|किए|किया) (?:गए|गया|है|हैं|था|थे)|" +
  "(?:पेमेंट|भुगतान|पैसे|पैसा)(?: (?!नहीं|नही|कब|कैसे|ना)[\\p{L}\\p{M}]+){0,2} (?:हो (?:गया|गई|चुका|चुकी)|कर (?:दिया|दी|चुका|चुकी)|दे (?:दिए|दिया|चुका|चुकी)|कट (?:गए|गया))",
  "(?:பணம்|பேமெண்ட்|காசு)\\S* (?:\\S+ )?(?:கட்டி(?:ட்டேன்|விட்டேன்|யாச்சு)|செலுத்தி(?:ட்டேன்|விட்டேன்)|கொடுத்து(?:ட்டேன்|விட்டேன்)|பண்ணிட்டேன்|பண்ணியாச்சு)|(?:பே|பேமெண்ட்|பேமென்ட்) (?:பண்ணி(?:ட்ட|யாச்|விட்ட|ருக்க)|செய்து(?:ட்ட|விட்ட))|ஆன்லைன்\\S* (?:\\S+ )?(?:கட்டி|செலுத்தி|கொடுத்து)(?:ட்ட|விட்ட|யாச்)|panam (?:katti|kuduthu)\\w*|" +
  "(?:pay|payment|amount|panam|kaasu)(?: ah| la)? (?:pann?i(?:t+[aeio]\\w*|yaa?ch\\w*| ?iru(?:kk|k)[eo]\\w*| ?vitt?[eo]\\w*)|kattit+[aeo]\\w*|kuduthut+[aeo]\\w*)|already (?:online )?(?:\\w+ )?(?:pay|payment) (?:pann?i(?![a-z])|done|kar (?:diya|di|chuk))");
/** "Send it without the discount" is not a request for one. */
export const WITHOUT_DISCOUNT = /\b(?:without|bina|no need (?:of|for)) (?:a |any |the |kisi )?discount(?: ke)?\b|(?:बिना|बगैर) (?:किसी )?(?:छूट|डिस्काउंट)(?: के)?|discount (?:nahi|nhi) chahiye/giu;
export const PAY_CASH = words(
  "cash (?:ready|de dunga|dunga|de denge|denge|dungi|rakh|on delivery|now)\\S*|(?:have|arrange|keep|give|pay|pay (?:in|by|with)) (?:the |you )?cash|cash (?:se|payment|lunga|rahega|ho ?jayega|mil ?jayega|dena|de du|dedunga)|cod|नकद (?:दूँगा|दूंगा|दूँगी|दूंगी|देंगे|तैयार)|कैश (?:दूँगा|दूंगा|दूंगी|देंगे|तैयार)",
  "ரொக்கம் (?:தருகிறேன்|தயார்|கொடு)|பணம் (?:தருகிறேன்|தயார்|கொடு)");
export const WANTS = words(
  "(?:i |still |yes )?want (?:it|this|the|my)|need (?:it|this)|(?<!(?:can'?t|cannot|didn'?t|did not|never|not|failed to|unable to)(?: even)? )deliver(?: it)?|send (?:it|again)|come (?:again|back|tomorrow|today)|please come|try again|re-?attempt|reschedule|bring it|" +
  "chahiye|chaiye|bhej (?:do|dijiye|dena|dijiyega)|bhejo|bhejiye|aa ?jao|aa ?jaiye|aajana|aana|le aao|le aana|dubara|dobara|चाहिए|भेज (?:दो|दीजिए|देना)|भेजो|भेजिए|आ जाइए|आ जाओ|आइए|आना|दोबारा|दुबारा",
  "வேண்டும்|வாருங்கள்|வாங்க|அனுப்புங்கள்|அனுப்புங்க|கொண்டு வா|மீண்டும்|venum|vendum|vaanga|anuppunga");
export const ABUSE = words(
  "idiots?|stupid|useless|morons?|dumb|fools?|nonsense|rubbish|pathetic|worst|go to hell|shut up|get lost|bullshit|shit|fuck\\w*|bastards?|assholes?|scammers|thieves|thief|liars?|crooks?|cheaters?|cheats|fraudsters?|rascals?|bloody|hate you|screw you|shameless|leave me alone|stop (?:bothering|disturbing|harassing)|wast(?:e|ing) (?:of )?(?:my )?(?:time|money)|junk|horrible|terrible|awful|disgust\\w*|third ?class|incompeten\\w*|(?:complete|total|big|what a) joke|joke ho|(?:very )?bad service|very bad|sharm (?:karo|nahi)|sharam|sharam ?illa\\w*|vet?kk?am ?illa\\w*|tamasha|naatak|" +
  "bekaar|bekar|bakwaa?s|(?:service|seva|delivery|company|kaam) (?:\\S+ ){0,4}khara+b|khara+b (?:service|seva|kaam)|(?:kisi )?kaam ke (?:nahi|nhi|nahin|hain)|kaam nahi aata|zero help|no help at all|not helpful|" +
  "ghatiya|nikamm\\w*|besharam|wahiyat|faltu|ullu|gadh[ae]|badtameez|kachra|pagal|nalayak|chor|kutte|kutta|kamine|kamina|harami|saale|saala|chutiy\\w*|bhosdi\\w*|madarchod|mc|bc|behenchod|bhenchod|gandu|dimaa?g (?:mat )?(?:khao|kha|kharab)\\w*|pareshan (?:mat|kar)\\w*(?: karo| rahe)?|baa?r baa?r (?:message|msg|call|phone)\\w*|bhaad mein|" +
  "(?:सेवा|सर्विस|डिलीवरी|कंपनी|काम) (?:\\S+ ){0,4}खराब|खराब (?:सेवा|सर्विस|काम)|निराशाजनक|अक्षम|(?:किसी )?काम के नहीं|काम नहीं (?:आता|करते)|शर्म (?:करो|नहीं|आनी)|नाटक|तमाशा|बेकार|बकवास|घटिया|वाहियात|निकम्म[\\p{L}\\p{M}]*|बेशर्म|फालतू|उल्लू|कचरा|बदतमीज|पागल|नालायक|चोर|कुत्ते|कमीने|हरामी|साले|बेवकूफ|बेवक़ूफ़|गधे|परेशान मत|दिमाग मत|बार बार (?:मैसेज|कॉल|फोन)|भाड़ में",
  "முட்டாள்|பயனற்ற|தொல்லை|நாயே|நாய்கள்|கேவலம்|மோசம|மோசமா|பயனில்ல|அருவருப்பு|கெட்டது|ஒன்னும் (?:பண்ண|செய்ய) மாட்டீ|பைத்திய|வீணாக்க|திருட|மடைய|லூசு|வேஸ்ட்|குப்பை|மட்டமான|மரியாதை (?:இல்ல|தெரிய)|mosam\\w*|kevalam\\w*|mutt?aal\\w*|loosu\\w*|kupp?ai|நாஸ்ட்|ஏமாத்து|ஏமாற்று|தரக்குறை|தரங்கெட்ட");
export const OFF_TOPIC = words(
  "cricket|match|score|ipl|football|weather|movie|film|song|joke|recommend|suggest|politics|election|homework|recipe|news|bitcoin|stock market|chatgpt|mausam|gaana|chutkula|accha phone|(?:good|best) (?:phone|laptop|restaurant)|" +
  "मैच|क्रिकेट|स्कोर|मौसम|फिल्म|फ़िल्म|गाना|चुटकुला|समाचार",
  "மேட்ச்|கிரிக்கெட்|ஸ்கோர்|வானிலை|படம்|பாட்டு|ஜோக்|செய்திகள்");
export const HUMAN = words(
  "help|madad|(?:talk|speak|connect|transfer)(?: me)? (?:to|with) (?:a |an |your |the |some)?(?:human|person|agent|one|someone|manager|executive|supervisor|representative|customer care)|(?:someone|somebody|person|anyone)(?: i can| to)? (?:talk|speak)|real person|human|customer (?:care|support|service)|(?:kisi|insaan|manager|agent) se baa?t|baat kar(?:ao|wao|ni hai|na hai)|helpline|(?:kahaa?n (?:hai )?)?support(?: team| number)?|(?:koi|ek) (?:banda|aadmi|admi|insaan|person|agent|bhi) (?:se )?(?:call|phone|baat|connect) \\w+|(?:kisi|insaan|aadmi|admi|banda|bande) se|baat kar(?:u|na|ni|lu|lun|wa)\\w*|connect (?:kar\\w*|me)|" +
  "मदद|इंसान|किसी से बात|मैनेजर|कस्टमर केयर|बात कराइए|बात कर(?:नी|ना|वा|ा|ूं|ूँ| लूं| लूँ| लेते)[\\p{L}\\p{M}]*(?: है)?|रियल पर्सन|(?:कोई|किसी) (?:आदमी|इंसान|बंदा|व्यक्ति)|कॉल सेंटर",
  "உதவி(?! (?:பண்ணி|செய்து|செஞ்சு)\\S* இரு)|கஸ்டமர் கேர்|யாரிடமாவது பேச|மனிதர்|மேனேஜர்|பேச(?:ணும்|ிடணும்|னும்)|பேச (?:வேண்டும்|வேணும்|முடியுமா)|(?:ஒருத்தர்|ஒரு ஆள்|யாராவது|ஆள்)\\S* (?:\\S+ )?(?:பேசு|கால்|போன்)|(?:வாய்ஸ் )?கால் பண்ணு|ஆள்(?:கிட்ட|ிடம்)|(?:yaar(?:aa?v|kitt?a)\\w*|aal|manager|manush\\w*|oruthar)(?: ?kitt?a\\w*)? (?:\\w+ )?pes[au]\\w*");
export const CALL_FIRST = words(
  "call (?:me )?(?:before|when|once)|(?:call|phone) kar ?ke (?:aana|aao|aa)\\w*|pehle (?:call|phone)|aane se pehle (?:call|phone)|कॉल करके|फोन करके|फ़ोन करके|पहले (?:कॉल|फोन)|आने से पहले",
  "வருவதற்கு முன்|வரும் முன்|போன் செய்து விட்டு");
/** "Call me" alone asks for a person. Next to a day it is a wish for the courier: "kal aana, phone kar dena". */
export const CALL_ME = words(
  "(?:call|phone|ring) (?:me|kar\\w*|kijiye|kariye|krna|kr do)|(?:koi|someone|somebody) (?:\\w+ )?(?:call|phone)(?: me| kar\\w*)?|(?:कॉल|फोन) (?:कर|की)[\\p{L}\\p{M}]*",
  "(?:கால்|போன்|ஃபோன்) (?:பண்ணு|பண்ணி|செய்)|call pannu\\w*");
const NOT_IT = "nahi|nhi|nahin|kab|kya|agar|boys?|wal[ae]|guy|man|banda|ladka|driver|agent|aadmi|admi|hub|warehouse|office|city|station|lekar|leke|lene|galat|wapas|vapas|messages?|msg|sms|otp|call|link|bill|update|notification|गलत|वापस|मैसेज|ओटीपी|कॉल|लिंक|नहीं|नही|कब|क्या|अगर|बॉय|वाला|लड़का|हब|लेकर|लेने";
const CAME = "(?:(?:aa|mil|pahu?nch|pohu?nch|pahuch|pohoch|deliver ho) ?(?:gaya|gya|gayi|chuk[aie])|(?:आ|मिल|पहुंच|पहुँच) ?(?:गया|गयी|गई|चुका|चुकी))(?!(?: (?:hai|tha|h|है|था))? (?:kya|क्या))";
/** "Yeh do din pehle hi mere paas aa gaya". Not "the delivery boy came two days ago", and not "has it reached the hub?". */
const CAME_BEFORE =
  `(?<!(?:${NOT_IT}) (?:[\\p{L}\\p{M}]+ ){0,3})(?:din|dino|days?|kal|parso|hafte|week|दिन|कल|परसों|हफ्ते|हफ़्ते) (?:pehle|pahle|पहले) (?:(?!(?:${NOT_IT}) )[\\p{L}\\p{M}]+ ){0,5}${CAME}|` +
  `(?<!(?:kya|क्या) (?:[\\p{L}\\p{M}]+ )?)(?:parcel|order|packet|package|saa?maa?n|पार्सल|ऑर्डर|सामान|पैकेट) (?:(?!(?:${NOT_IT}) )[\\p{L}\\p{M}]+ ){0,7}${CAME}|`;
export const RECEIVED = words(
  `${CAME_BEFORE}(?:parcel|order|maal|saman) (?:toh? )?(?:(?!(?:${NOT_IT}) )\\w+ )?aa (?:gaya|gya|chuka)(?!(?: (?:hai|tha))? kya)|(?:पार्सल|ऑर्डर) आ (?:गया|चुका)|(?:माल|सामान|पार्सल|ये|यह) (?:(?!(?:${NOT_IT}) )[\\p{L}\\p{M}]+ ){0,3}आ (?:गया|गे|गइल|गेल|चुका)(?: था| है)?|` +
  "(?:already|was|been|is) (?:received|got|delivered)|(?:already )?arrived(?: already)?(?!,? but| (?:so |too |very |really )*late)|it(?:'?s| is)? (?:already )?(?:here|with me) already|(?:already|delivery) (?:done|completed)|(?:i |we )?got (?:it|this|mine) (?:already|yesterday|last|days|on|before)|(?:done|already|yesterday)[,. ]+(?:i|we) got it|already (?:with|have) (?:me|it|us)|delivery ho (?:chuk[ia]|gayi|gya|gaya)|(?:receive|le|collect) (?:kar )?(?:liya|liye|chuka|chuki)(?: hai| tha)?|got it already|(?<!(?:not|n't) )(?:received|got)(?: (?!another|one)\\w+){0,3} already|(?<!(?:not|n't|never|yet|nor) )(?:received|got) (?:it|my|the) (?:already|yesterday|order|parcel)|(?<!(?:boy|guy|man|he|they|courier|driver|agent|not|n't|never|yet) )(?:already )?(?:took|collected|received|picked up) (?:the |my |our |it |this )*(?:parcel|package|order|delivery|yesterday|already)(?! back| away)|have (?:already )?received|mil (?:gaya|gya|chuka|gayi)(?: hai)?|मिल (?:गया|चुका|गयी|गई|गे|गइल|गेल)(?: है| हई| था)?|(?:पा|ले) (?:लिया|लिए|लेल|चुका|चुके)[\\p{L}\\p{M}]*|प्राप्त (?:हो|कर) (?:गया|गई|चुका|चुकी|लिया)[\\p{L}\\p{M}]*|डिलीवरी हो (?:चुकी|गई|गयी)",
  "ஏற்கனவே (?:வந்து|கிடைத்து|பெற்று)|கிடைத்துவிட்டது|கிடைச்சு\\S*|கிடைச்சி(?:ரு|டு|ட்)\\S*|வந்து(?:டு|ரு|டி|ரி)ச்சு|வந்தி(?:டு|ரு)ச்சு|வந்துவிட்டது|வந்தாச்சு|கிடைச்சாச்சு|வாங்கிட்டேன்|வாங்கியாச்சு|(?<!(?:messages?|msg|sms|call|otp|link|bill) )va(?:ndh?|nth)u(?:du|ru|di|tu)?ch\\w*|(?:reach|deliver(?:ed|y)?) aa?[iy]\\w*ch\\w*|(?<!(?:cash|panam|kaasu|money|amount|card|phone) )(?:en|enga) (?:hand|kai)(?: ?la|yila) (?:\\w+ )?iruk\\w*|va(?:ndh?|nth)a?ach\\w*|kida?i?ch\\w*|vaangitt?en|vaangiyaa?chu|(?<!(?:பணம்|காசு|கேஷ்|ரொக்கம்|போன்|கார்டு)\\S* )(?:என்கிட்ட|எங்ககிட்ட|நம்மகிட்ட|என்னிடம்) (?:(?!பணம்|காசு|கேஷ்|ரொக்கம்|போன்|கார்டு)\\S+ )?இருக்க");
export const WRONG_PERSON = words(
  "wrong (?:number|person)|galat number|रॉन्ग नंबर|गलत नंबर|i am not \\p{L}+|not (?:the )?right person|yeh mera number nahi",
  "தவறான எண்|ராங் நம்பர்");
export const ADDRESS_FINE = words(
  "(?:address|pata) (?:is )?(?:already )?(?:correct|right|fine|ok|same|sahi|theek|thik)(?: hai| hi hai)?|same address|(?:baaki|baki|rest)(?: \\p{L}+)? (?:is )?(?:sahi|same|correct|fine|theek|ok)(?: hai)?|no change in address|पता (?:सही|ठीक|वही)(?: है)?|बाकी (?:सही|सब सही|वही)",
  "முகவரி சரி|அதே முகவரி|மற்றவை சரி");
/** Counts only right after we asked for the address. */
export const THAT_IS_RIGHT = words("(?:that'?s|that is|it'?s|it is|this is|yeh?|wahi|woh?) (?:the )?(?:correct|right|sahi|same)(?: hai)?|(?:sahi|correct) hai|वही है|(?:यह |वह )?सही है", "அதுதான்|அது சரி");
export const NO_LANDMARK = /\bno\s+(?:\w+\s)?landmark\b|landmark[\s:,=-]+(?:toh?\s|is\s|bhi\s)?(?:nahi|nhi|nahin|none|not|nil|n\/?a)|(?:don'?t|do not) have (?:a |any )?landmark|लैंडमार्क (?:तो |भी )?(?:नहीं|नही)|(?:லேண்ட்மார்க்|அடையாளம்)\S* (?:\S+ )?(?:இல்ல|எதுவும்)/iu;
export const GREETING = /^\W*(?:hi+|hello+|hey+|hlo+|namaste|namaskar|vanakkam|good (?:morning|afternoon|evening)|नमस्ते|नमस्कार|हेलो|हैलो|வணக்கம்|ஹலோ|(?:காலை|மாலை) வணக்கம்)(?: (?:ji|sir|madam|mam|bhai|there|जी|சார்))*\W*$/iu;
export const THANKS = words("thanks?|thank you|thx|dhanya?vaad|shukriya|धन्यवाद|शुक्रिया", "நன்றி|nandri");
export const YES = words(
  "yes|yeah|yep|yup|ya|y|ok|okay|okey|k|correct|right|sure|confirm(?:ed)?|perfect|great|go ahead|done|fine|sounds good|works|absolutely|definitely|exactly|agreed|of course|haan?|han|haa|ha|hn|(?:haan?|han|haa) ?ji|ji|pakka|zaroor|jaroor|chalega|chalo|sahi|theek|thik|tik|bilkul|kar do|" +
  "हाँ|हां|हा|जी|सही|ठीक|बिल्कुल|बिलकुल|कर दो|कर दीजिए|कन्फर्म|ओके|पक्का|जरूर|चलेगा",
  "ஆம்|ஆமாம்|ஆமா|சரி|ஓகே|உறுதி|கண்டிப்பா|நிச்சய|aa?maa?(?:m|nga|mnga)?(?![a-z])|s[ae]ri(?![a-z])|saringa|seringa|kandippa") ;
export const YES_EMOJI = /👍|👌|✅|🙏/u;
export const NO = words(
  "no|nope|nah|n|nahi|nahin|nhi|nai|na|not (?:correct|right|ok)|incorrect|wrong|galat|नहीं|नही|ना|गलत|ग़लत",
  "இல்லை|இல்ல(?![\\p{L}\\p{M}])|வேண்டாம்|வேணாம்|தவறு|illai|illa");
export const NO_PROBLEM = /\bno (?:problem|issues?|worries)\b|koi (?:baat|dikkat|problem) nahi|कोई (?:बात|दिक्कत) नहीं/giu;

export const TOPIC_RULES: [Topic, RegExp][] = [
  ["why_failed", words("why (?:was|is|did|wasn'?t|isn'?t|not|didn'?t|hasn'?t|haven'?t|no)|what happened|ky(?:u|o|un|on|oon) (?:nahi|nhi|nahin|wapas)|kya hua|reason kya|what(?:'s| is| was) the (?:reason|problem|issue)|क्यों (?:नहीं|नही|वापस)|क्या हुआ|क्या दिक्कत", "ஏன்|என்ன ஆச்சு|என்னாச்சு|என்ன பிரச்ச")],
  ["is_this_safe", words("scam|fraud|fake|genuine|spam|is this (?:real|safe)|trust|asli|धोखा|फ्रॉड|असली|नकली", "மோசடி|உண்மையா|பாதுகாப்பா")],
  ["address_on_file", words("(?:what|which) (?:is (?:the |my )?)?address(?: (?:do you have|is (?:it|there|given|written)|you have))?|(?:kaun ?sa|konsa|kya) (?:address|pata)|(?:address|pata) (?:kya|kaun ?sa|konsa) (?:hai|likha|diya)|(?:कौन ?सा|क्या) (?:पता|एड्रेस)|(?:पता|एड्रेस) (?:क्या|कौन ?सा)", "(?:என்ன|எந்த) (?:முகவரி|அட்ரஸ்)|(?:முகவரி|அட்ரஸ்) என்ன")],
  ["amount", words("how much|kitna|kitne|kitni|(?:what(?:'s| is) the )?(?:amount|price|total)|rate|कितना|कितने|कीमत|राशि", "எவ்வளவு|விலை|தொகை")],
  ["item", words("what(?:'s| is| was)? (?:in )?(?:the |this |my )?(?:order|parcel|package|item|product|it)|which (?:order|product|item|parcel)|(?:kya|kaunsa|kaun sa|konsa|kis cheez ka) (?:order|parcel|saman|samaan|product|hai isme)|isme kya|(?<!(?:zaroorat|zarurat|jarurat|matlab|proof|tareeka) )kya hai|कौन ?सा|क्या ऑर्डर|क्या सामान|इसमें क्या|किस चीज़", "என்ன ஆர்டர்|எந்த ஆர்டர்|என்ன பொருள்|என்ன பார்சல்")],
  ["who_are_you", words("who (?:are|r) (?:you|u)|who is this|kaun (?:ho|hai|bol)\\w*|aap kaun|are you (?:a )?(?:bot|robot|human)|which company|आप कौन|कौन (?:है|हो|बोल)", "யார் நீங்கள்|நீங்கள் யார்|யார் பேசு")],
  ["where_is_it", words("where(?:'s| is)? (?:my |the )?(?:order|parcel|package|it|delivery)|status|track(?:ing)?|kahan hai|kaha hai|kidhar|कहाँ|कहां", "எங்கே|எங்க இருக்கு")],
  ["other", words("exchange|replace\\w*|different size|size (?:change|galat|wrong|chhota|bada)|warranty|open (?:the )?(?:box|parcel)|(?:khol|check|dekh) ?kar?(?:ke)? (?:lunga|lungi|lenge|loonga)|khol ?(?:kar|ke) (?:\\w+ )?dekh\\w*|check (?:it )?(?:before|first)|(?:try|open) (?:it )?before (?:paying|taking|i)|एक्सचेंज|वारंटी|खोल कर|खोलकर", "எக்ஸ்சேஞ்ச்|மாற்றித் தர|வாரண்டி|திறந்து பார்")],
  ["exact_time", words("(?:what|which|exact) time|when (?:will|are|is|can)|kab (?:tak|aayega|aaoge|milega|ayega)|kitne baje|कब|कितने बजे", "எப்போது|எத்தனை மணி|எப்ப")],
];

// "Nobody came", "you never called": the customer says the courier's remark is false.
export const NO_ATTEMPT = words(
  "no ?(?:one|body)(?: \\w+)? (?:came|come|called|call|visited|showed|rang|turned|knocked|attempted|contacted)|" +
  "(?:never|didn'?t|did not|not even|without|nor|neither) (?:even |ever |once |bother to )?(?:come|came|coming|call|called|calling|ring|rang|visit\\w*|show(?:ed)? up|knock\\w*|attempt\\w*|try|tried|contact\\w*)|" +
  "(?:fake|false|wrong|incorrect) (?:delivery )?(?:attempt|remark|update|status|report|info\\w*|ndr)|(?:is|are|was|were|he|she|they|you|boy|guy|courier|driver) (?:all )?(?:lying|lied|lies)|(?:got|get|received?|there was|had|not a single) (?:no |any )?(?:call|phone call|missed call)s? (?:from|at all)|no (?:missed )?calls?|" +
  "koi (?:bhi )?(?:nahi|nhi|nahin|nai) (?:aaya|aya|aaye|aya)|koi (?:aaya|aya|aaye) (?:hi |bhi )?(?:nahi|nhi|nahin|nai)|(?:delivery ?(?:boy|wala|guy|man)|courier ?(?:wala|boy)?|driver|banda|ladka) (?:\\w+ ){0,3}(?:nahi|nhi|nahin|nai) (?:aaya|aya|aaye)|(?:delivery ?(?:boy|wala|guy|man)|courier ?(?:wala|boy)?|driver|banda|ladka) (?:\\w+ ){0,2}(?:aaya|aya) (?:hi |bhi )?(?:nahi|nhi|nahin|nai)|" +
  "(?:call|phone|fon) (?:hi |bhi |tak |to )?(?:nahi|nhi|nahin|nai) (?:kiya|kia|aaya|aya|ki|mila|aayi)|bina (?:aaye|call)|jh?oo?th?\\w*|jhut\\w*|farzi|" +
  "कोई (?:भी )?(?:नहीं|नही) आया|कोई आया (?:ही |भी )?(?:नहीं|नही)|(?:बॉय|वाला|कूरियर|लड़का|लडका) (?:[\\p{L}\\p{M}]+ ){0,2}(?:नहीं|नही) आया|(?:कॉल|फोन|काल) (?:ही |भी |तक |तो )?(?:नहीं|नही) (?:किया|आया|की|मिला|आई)|बिना (?:आए|कॉल)|झूठ[\\p{L}\\p{M}]*|फर्जी",
  "யாரும் (?:வர|கூப்பிட|கால்|போன்|அழை)\\S*(?:வில்லை|ல|லை)|யாருமே(?! (?:\\S+ ){0,3}(?:ஆர்டர்|வாங்க))|(?:கால்|போன்|ஃபோன்)\\S* (?:கூட |எதுவும் )?(?:வரல(?!ா)|வரவில்லை|பண்ணல|பண்ணவில்லை|செய்யவில்லை|வரவே)|(?:பாய்|பையன்|கொரியர்|ஆள்)\\S* (?:\\S+ )?(?:வரல(?!ா)|வரவில்லை|வரவே)|பொய்|yaarum var\\w*|(?:call|phone) (?:panna(?:la|ve)|varala)|poi sol\\w*");

// Things the courier should know. They go into the note of the re-attempt.
export const SOMEONE_ELSE = words(
  "(?:give|leave|hand|drop|deliver)(?: it| the parcel)?(?: over)? (?:to|with|at) (?:the |my |our )?(?:security|guard|watchman|neighbou?r|reception|brother|sister|mother|father|mom|dad|wife|husband|son|daughter|shop|gate|office|family)|(?:my )?(?:brother|sister|mother|father|mom|dad|wife|husband|son|daughter|neighbou?r|guard|family) (?:will|can) (?:take|receive|collect|pick|be)|" +
  "(?:guard|security|watchman|padosi|bhai|behen|behan|mummy|maa|papa|wife|husband|beta|beti) (?:ko|ke paas) (?:de|chhod|chod|rakh|pakda)\\w*|(?:guard|security|watchman|padosi|bhai|behen|behan|mummy|maa|papa|wife|husband|beta|beti) (?:le lega|le legi|le lenge|le lega)|" +
  "(?:गार्ड|सिक्योरिटी|चौकीदार|पड़ोसी|पडोसी|भाई|बहन|मम्मी|माँ|मां|पापा|पत्नी|पति|बेटे|बेटा|बेटी) (?:को दे|के पास|ले ले)[\\p{L}\\p{M}]*",
  "பக்கத்து வீட்\\S*|(?:செக்யூரிட்டி|வாட்ச்மேன்|அம்மா|அப்பா|தம்பி|அண்ணன்|மனைவி|கணவர்)\\S* (?:குடு|கொடு|வாங்கி)\\S*");
export const PHONE = /(?<!\d)(?:\+?91[\s-]?|0)?([6-9]\d(?:[\s-]?\d){8})(?!\d)/;

// What the customer wants to change. The short forms count only right after "What should I change?".
export const CHANGE = {
  change_address: words(
    "(?:change|update|correct|edit|modify|wrong|incorrect|new|different|another|galat|naya|dusra|doosra) (?:the |my |delivery |is )*(?:address|adress|addres|pata|location)|(?:address|adress|addres|pata|location) (?:is |was |ko |to |toh |hi |given )*(?:change|update|wrong|galat|incorrect|incomplete|not correct|badal\\w*|badl\\w*)|(?:i |we )?(?:have |has )?(?:shifted|moved)(?: to| house| home)?|shift ho ga\\w+|" +
    "(?:पता|एड्रेस|अड्रेस) (?:गलत|बदल|चेंज|अधूरा)[\\p{L}\\p{M}]*|(?:गलत|नया|दूसरा) (?:पता|एड्रेस)",
    "(?:முகவரி|அட்ரஸ்)\\S* (?:தவறு|தப்பு|மாற்ற|மாறி|மாத்த|சரியில்ல)\\S*|address (?:maath|thappu)\\w*"),
  change_time: words(
    "(?:change|update|different|another|other) (?:the |my |delivery )*(?:time|timing|slot)|(?:time|timing|slot) (?:ko )?(?:change|badal\\w*|badl\\w*)|(?:समय|टाइम) (?:बदल|चेंज)[\\p{L}\\p{M}]*",
    "(?:நேரம்|நேரத்த|டைம்)\\S* (?:மாற்ற|மாத்த)\\S*"),
  change_day: words(
    "(?:change|update|different|another|other) (?:the |my |delivery )*(?:day|date)|(?:day|date|din|tarikh|taarikh) (?:ko )?(?:change|badal\\w*|badl\\w*)|re-?schedul\\w*|postpone\\w*|(?:दिन|तारीख|डेट) (?:बदल|चेंज)[\\p{L}\\p{M}]*",
    "(?:நாள்|நாளை|தேதி)\\S* (?:மாற்ற|மாத்த)\\S*"),
};
export const CHANGE_SHORT = {
  change_address: words("address|adress|pata|location|पता|एड्रेस", "முகவரி|அட்ரஸ்"),
  change_time: words("time|timing|slot|samay|समय|टाइम", "நேர|டைம்"),
  change_day: words("day|date|din|tarikh|दिन|तारीख|डेट", "நாள்|தேதி"),
};

/** "Hindi me baat karo", "in English please". */
export const LANGUAGE_REQUEST = {
  en: words("(?:in|speak|talk|reply|write|use|only) english|english (?:please|pls|only|me|mein|la)|angrezi (?:me|mein)|(?:इंग्लिश|अंग्रेजी) में", "(?:ஆங்கிலத்தி|இங்கிலீஷ்)\\S*"),
  hi: words("(?:in|speak|talk|reply|write|use|only) hindi|hindi (?:please|pls|only|me|mein)|हिंदी में|हिन्दी में", "ஹிந்தி\\S*|இந்தியில்"),
  ta: words("(?:in|speak|talk|reply|write|use|only) tamil|tamil (?:please|pls|only|la|me|mein)|thamizh\\w*|तमिल में", "தமிழ்ல|தமிழில்"),
};
