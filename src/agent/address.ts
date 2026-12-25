/**
 * Address parsing, done locally on purpose: customer addresses may not go to a third-party LLM.
 *
 * Works in three cuts: take out the pincode, take out the landmark, and what is left between the
 * first and the last address-looking piece is line 1. `rest` is the message without the address,
 * which is what the date rules and the LLM get to see.
 */
export interface AddressParts {
  line1?: string;
  landmark?: string;
  /** Digits as typed. May have the wrong length: policy.ts rejects it and asks again. */
  pincode?: string;
  city?: string;
}
export interface ParsedAddress { parts: AddressParts; fragments: string[]; rest: string }

const CITY_BY_PIN: Record<string, string> = {
  "110": "Delhi", "226": "Lucknow", "302": "Jaipur", "400": "Mumbai", "411": "Pune",
  "500": "Hyderabad", "560": "Bengaluru", "600": "Chennai", "641": "Coimbatore", "800": "Patna",
};
export const cityForPincode = (pin: string): string | undefined => CITY_BY_PIN[pin.slice(0, 3)];
const CITIES = /^(delhi|new delhi|lucknow|jaipur|mumbai|pune|hyderabad|bengaluru|bangalore|chennai|coimbatore|patna)$/i;

/** ०-९ and ௦-௯ to 0-9. */
export const asciiDigits = (s: string): string =>
  s.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966)).replace(/[௦-௯]/g, (d) => String(d.charCodeAt(0) - 0x0be6));

// Words that only make sense in an address. "main" is missing on purpose: in Hinglish it means "I".
const STRONG = new RegExp(
  "(?<![\\p{L}])(?:apartments?|apts?|nagar|colony|enclave|extension|extn|residency|society|vihar|layout|heights|towers?|street|road|marg|mohalla|chowk|puram|bagh|bhavan|bhawan|villa|cross|gali|galli|lane|sector|" +
  "नगर|कॉलोनी|कालोनी|गली|मोहल्ला|सेक्टर|अपार्टमेंट|रोड|मार्ग|வீதி|தெரு|நகர்|சாலை|காலனி|அபார்ட்மெண்ட்)(?![\\p{L}])", "iu");
const WEAK = new RegExp(
  "(?<![\\p{L}])(?:flat|house|plot|door|h\\.?\\s?no|d\\.?\\s?no|no|number|block|wing|floor|phase|stage|building|bldg|ward|room|shop|main|makan|मकान|फ्लैट|प्लॉट|नंबर|ब्लॉक|मंज़िल|வீட்டு எண்|வீடு|எண்|பிளாட்|கதவு எண்)" +
  "[\\s.:#-]*(?:no\\.?|number|नंबर|எண்)?(?:\\s+(?:is|hai|है))?[\\s.:#-]*[a-z]?-?\\d", "iu");
const UNIT_CODE = /^\W*(?:[a-z]{1,2}[-/ ]?\d{1,4}[a-z]?|\d{1,4}[a-z]?[-/]\d{1,4}[a-z]?|\d{1,4}[a-z]?)\W*$/i; // B-17, 12/4, 45A
const ORDINAL_PLACE = /\d+(?:st|nd|rd|th)\s+(?:cross|main|floor|stage|phase|block|street|lane)/i;

export const hasAddressEvidence = (chunk: string): boolean =>
  STRONG.test(chunk) || WEAK.test(chunk) || ORDINAL_PLACE.test(chunk);

// Things that belong to the conversation, not to the address.
const CHATTER = new RegExp(
  "(?<![\\p{L}\\p{M}])(?:tomorrow|today|day after|morning|afternoon|evening|deliver(?:y|ed)?|come|send it|please|thanks?|thank you|kal|parso|aaj|subah|dopahar|shaam|sham|bhej|bhejo|aana|aao|aa jao|" +
  "monday|tuesday|wednesday|thursday|friday|saturday|sunday|wrong|missing|galat|incomplete|" +
  "कल|परसों|आज|सुबह|दोपहर|शाम|भेज|आना|आइए|गलत|நாளை|இன்று|காலை|மதியம்|மாலை|அனுப்பு|வாருங்கள்|தவறு)", "iu");

/** "Koi landmark nahi" means there is none, not a landmark called "nahi". */
const NOTHING = /^(?:no|not|none|nil|n\/?a|nothing|nahi|nahin|nhi|nai|kuch nahi|pata nahi|i don'?t|don'?t|नहीं|नही|कुछ नहीं|पता नहीं|இல்லை|இல்ல|எதுவும்|தெரிய)(?![\p{L}])/iu;

/** "Security ke paas chhod do": somebody who can take the parcel, not a place. */
const PERSON = /^(?:(?:the|my|our|mere|meri|hamare|parcel|packet|order|मेरे|मेरी|हमारे|पार्सल)\s+)*(?:security(?: guard)?|guard|watchman|padosi|neighbou?rs?|bhai|behe?n|mummy|maa|papa|wife|husband|beta|beti|mother|father|brother|sister|reception|seller|sender|shop ?keeper|du[kc]aa?nda+r|aap|tum|un|us|kis|विक्रेता|सेलर|दुकानदार|गार्ड|सिक्योरिटी|चौकीदार|पड़ोसी|भाई|बहन|मम्मी|माँ|मां|पापा|पत्नी|पति|बेटा|बेटी|आप|उन|उस|किस)$/iu;

const LEAD = new RegExp(
  "^(?!(?:ghar|घर)\\s*(?:no|number|नं|नंबर)\\.?\\s*\\d)" + // "ghar no 8" is the house number itself
  "(?:sorry|hi|hello|yes|not?|ok|also|haan|the|my|our|mera|meri|hamara|new|correct(?:ed)?|right|full|complete|actual|sahi|naya|pura|poora|address|adress|pata|ghar|number|is|it'?s|it|should be|hai|ka|ki|ke|yeh|ye|here|deliver|send|please|to|at|on|and|but|house number is|" +
  "मेरा|मेरी|हमारा|सही|पूरा|नया|पता|है|यह|ये|घर|का|नंबर|और|என்|எங்கள்|சரியான|முகவரி|புதிய|முழு|இது)(?![\\p{L}\\p{M}\\d])[\\s:,.=-]*", "iu");
const TRAIL = /[\s,.:-]*(?:(?<![\p{L}\p{M}])(?:hai|he|please|pls|par|pe|mein|me|and|aur|है|पर|में|और|என்பது|ஆகும்))?[\s,.:-]*$/iu;

function trimLine(s: string): string {
  let out = s.trim().replace(/^.*\b(?:live|living|stay|staying|located|reside)\s+(?:in|at)\s+/i, "");
  for (let prev = ""; prev !== out; ) {
    prev = out;
    out = out.replace(LEAD, "");
  }
  // "Flat 21 not 12", "12 nahi 21": only the right number stays.
  return out.replace(/[\s,]+not\s+\S*\d\S*$/i, "").replace(/\S*\d\S*\s+(?:nahi|nahin|nhi|नहीं)[\s,]+(?=\S*\d)/iu, "").replace(TRAIL, "").trim();
}

const PIN_LABEL = "(?:pin\\s?-?code|postal code|zip|pin|पिन\\s?कोड|पिन|பின்\\s?கோடு|பின்கோட்|பின்)";
const CUT = "\u0001"; // marks where something was taken out, so landmarks stop there

export function parseAddress(message: string, expecting = false): ParsedAddress {
  const parts: AddressParts = {};
  const fragments: string[] = [];
  let text = asciiDigits(message).replace(/[’‘]/g, "'");

  // Phone numbers are never part of an address, and their digits must not look like a pincode.
  text = text.replace(/(?:\+?91[\s-]?|0)?[6-9]\d(?:[\s-]?\d){8}(?!\d)/g, CUT);

  // 1. Pincode: six digits, or a labelled / expected number with the wrong length.
  const looksLikeAddress = expecting || hasAddressEvidence(text);
  const pin =
    text.match(new RegExp(`(?:${PIN_LABEL}\\s*(?:no\\.?|number|is|hai|है|:|-|=)?\\s*)?(?<![\\d/-])(\\d{6}|\\d{3}\\s\\d{3})(?!\\d)`, "iu")) ??
    text.match(new RegExp(`${PIN_LABEL}\\s*(?:no\\.?|number|is|hai|है|:|-|=)*\\s*(\\d[\\d ]{1,9}\\d)(?!\\d)`, "iu")) ??
    (looksLikeAddress ? text.match(/(?<![\p{L}\d#/-])(?<!(?:flat|house|plot|door|no|number|sector|shop|room)[.\s#-]*)(\d{4,5}|\d{7,9})(?!\d|\s*(?:rs|rupees|rupaye))/iu) : null);
  if (pin) {
    parts.pincode = pin[1]!.replace(/\s/g, "");
    fragments.push(pin[1]!);
    text = text.replace(pin[0], CUT).replace(/(?<!\d)\d{6}(?!\d)/g, CUT); // "400021, not 400013"
  }

  // 2. Landmark: "near X", "landmark X", "X ke paas", "X के पास", "X அருகில்".
  const stop = `[^,.;\\n।${CUT}]`;
  const before = text.match(new RegExp(`(?<![\\p{L}])(?:near\\s?(?:by|to)?|landmark(?:\\s+(?:is|hai))?|opposite(?: to)?|opp\\.?|behind|beside|next to|close to|in front of|लैंडमार्क|லேண்ட்மார்க்)[\\s:=-]+(${stop}{2,60})`, "iu"));
  const after = text.match(new RegExp(`(${stop}{2,80}?)\\s*(?:(?<![\\p{L}])(?:ke|k)\\s+(?:paas|pass|pas|saamne|samne|peeche|piche|bagal|baju|nazdeek)(?:\\s+(?:mein|me|hai))?|के\\s+(?:पास|सामने|पीछे|बगल|नज़दीक|नजदीक)(?:\\s+(?:में|है))?|அருகில்?|அருகே|பக்கத்(?:தில்?|துல)|எதிர(?:ில்?|ே|ுல)|எதிர்ல|பின்புறம்|பின்னா(?:டி|ல்?))`, "iu"));
  const found = after ?? before;
  if (found) {
    let landmark = found[1]!.trim();
    let whole = found[0];
    // "flat 302 shanti apartments sbi atm ke paas": no comma, so cut after the last address word.
    if (found === after && hasAddressEvidence(landmark)) {
      const tail = landmark.match(/^.*(?:\d+[a-z]?|apartments?|nagar|colony|road|street|extension|नगर|कॉलोनी|रोड|தெரு|நகர்)[\s,]+(.{3,})$/iu);
      if (tail) {
        whole = whole.slice(whole.lastIndexOf(tail[1]!));
        landmark = tail[1]!;
      }
    }
    landmark = trimLine(landmark);
    if (landmark.length >= 3 && !CHATTER.test(landmark) && !NOTHING.test(landmark) && !PERSON.test(landmark)) {
      parts.landmark = landmark;
      fragments.push(landmark);
      text = text.replace(whole, CUT);
    }
  }

  // 3. Line 1: from the first to the last chunk that looks like an address.
  // "Flat no. 12" is one piece. "Tomorrow no. Day after is fine" is two.
  const protectedDots = text.replace(/\b(no)\.(?=\s*[a-z]{0,2}[\s/-]?\d)|\b(st|rd|opp|apt|bldg|dr)\./gi, "$1$2 ");
  const sentences = protectedDots.split(/(?<=[\p{L}\p{M}\p{N}\u0001])[.।:!?]\s+|[\n।]/u);
  const lines: string[] = [];
  const leftovers: string[] = [];
  for (const sentence of sentences) {
    const chunks = sentence.split(new RegExp(`[,;${CUT}]`));
    const isAddress = (c: string) =>
      !CHATTER.test(c) && (hasAddressEvidence(c) || UNIT_CODE.test(trimLine(c)) || (expecting && /\d/.test(c) && /\p{L}{3}/u.test(c)));
    const first = chunks.findIndex((c) => isAddress(c) && trimLine(c).length > 0);
    // A lone "45" or "B-17" counts only while we are asking for an address or next to more address text.
    const usable = first >= 0 && (expecting || chunks.some((c) => hasAddressEvidence(c)));
    chunks.forEach((chunk, i) => {
      const value = trimLine(chunk);
      if (!value) return void leftovers.push(chunk); // "Yes", "Haan sahi hai": an answer, not an address
      if (CITIES.test(value)) {
        parts.city = value;
        fragments.push(value);
      } else if (usable && i >= first && !CHATTER.test(chunk)) {
        lines.push(value);
        fragments.push(value);
      } else leftovers.push(chunk);
    });
  }
  if (lines.length) parts.line1 = lines.join(", ").replace(/\s+/g, " ");
  return { parts, fragments, rest: leftovers.map((c) => c.trim()).filter(Boolean).join(", ").replaceAll(CUT, " ").replace(/\s+/g, " ").trim() };
}

const HOUSE_WORD = "flat|house|plot|door|shop|room|makan|ghar|dukaa?n|h\\.?\\s?no|d\\.?\\s?no|फ्लैट|मकान|घर|प्लॉट|दुकान|பிளாட்|வீட்டு|வீடு|கதவு|கடை";
const UNIT = "[a-z]{0,2}[-/ ]?\\d{1,4}(?:[-/]\\d{1,4})*[a-z]?(?![\\p{L}\\d])";
/** "flat 21", "shop number is 6", "B-12": a house number and nothing else. */
const ONLY_HOUSE_NUMBER = new RegExp(`^(?:(?:${HOUSE_WORD})[\\s.:#-]*)?(?:(?:no\\.?|number|नंबर|எண்)[\\s.:#-]*)?(?:(?:is|hai|है)\\s+)?(${UNIT})$`, "iu");
const MORE_DETAIL = /^(?:\d{1,2}(?:st|nd|rd|th)?|ground|first|second|third|fourth|fifth|top)\s+floor$|^(?:floor|wing|block|tower|phase|building|gate)[\s.:#-]*(?:no\.?|number)?\s*[a-z]?-?\d*$|^[a-z]\s+(?:wing|block|tower)$/iu;
const STARTS_WITH_HOUSE = new RegExp(`^(?:(?:${HOUSE_WORD}|no|number|नंबर|எண்)(?![\\p{L}\\p{M}])|${UNIT})`, "iu");

/**
 * Joins a new piece of line 1 with the line we already have. "No, it is flat 21" must not throw away
 * "Rose Villa, MG Road". Returns null when only the customer can say what the full line is.
 */
export function mergeLine1(old: string | undefined, piece: string, correcting: boolean): string | null {
  if (!old) return piece;
  const unit = piece.match(ONLY_HOUSE_NUMBER)?.[1];
  if (unit) {
    const number = new RegExp(`(?<![\\p{L}\\d])${UNIT}`, "iu");
    return number.test(old) ? old.replace(number, (was) => (/^\s/.test(was) ? " " : "") + unit.trim()) : `${piece}, ${old}`;
  }
  if (STARTS_WITH_HOUSE.test(piece)) return piece; // the whole line again
  if (!correcting || MORE_DETAIL.test(piece)) return `${old}, ${piece}`; // "flat 5, MG Road", then "Shanti Nagar" or "3rd floor"
  return /\d/.test(old) ? null : piece;
}
/** While we read an address back, "its 14B" is a correction. */
export const isHouseNumber = (message: string): boolean => ONLY_HOUSE_NUMBER.test(trimLine(message.replace(/^\W*(?:no|nahi|nahin|नहीं|இல்ல|இல்லை)[\s,.]+/iu, "")));

export const hasAnyAddress = (a: AddressParts): boolean => !!(a.line1 || a.landmark || a.pincode);
