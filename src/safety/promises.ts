/**
 * Nobody may promise refunds, discounts or free delivery: not the agent, not the desk.
 * (Last year someone on the desk offered 10% off to save an RTO and the brand billed Dellivery.)
 * A sentence that mentions money off passes only when it clearly says no.
 */
const MONEY = /\b(?:discounts?|refund(?:s|ed)?|cash ?back|coupons?|vouchers?|free (?:delivery|shipping)|money back|compensation|paise wapas|muft)\b|\d+\s*(?:%|percent)\s*(?:off|discount)?|(?:₹|rs\.?)\s*\d+\s*off|छूट|डिस्काउंट|रिफंड|मुफ़्त|मुफ्त|पैसे वापस|தள்ளுபடி|ரீஃபண்ட்|இலவச|பணத்தை திருப்பி/iu;
const REFUSAL = /\b(?:cannot|can'?t|can not|do not|don'?t|not able|unable|no|never|nahi|nahin|nhi)\b|नहीं|முடியாது|இல்லை|மாட்டோம்/iu;

export const promisesMoney = (text: string): boolean =>
  text.split(/[.!?\n।]+/).some((sentence) => MONEY.test(sentence) && !REFUSAL.test(sentence));
