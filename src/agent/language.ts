/** Which language a customer writes in. */
import type { Language } from "./understanding.js";
import { words } from "./vocabulary.js";

const HINGLISH = words(
  "haan?|nahi|nhi|nahin|kal|parso|aaj|subah|shaam|dopahar|chahiye|bhej|bhejo|karo|kar|kya|hai|hoon|hu|tha|thi|mera|meri|mujhe|aap|tum|ghar|pe|par|ko|ka|ki|ke|mein|main|maine|toh|bhai|bhaiya|ji|wapas|theek|thik|sahi|galat|paas|abhi|baad|pehle|kyun|kaun|kitna|lunga|dunga|raha|rahe|koi|aur|lekin|matlab|yaar|batao|thoda|de do|de dijiye|kar do|accha|acha|jao|aana|aao|mat|dena|karna|bekaar|pagal", "", "giu");
const ENGLISH = words(
  "the|is|are|was|i|i'm|you|my|me|it|not|don't|please|want|will|can|could|would|deliver|delivery|come|tomorrow|today|morning|evening|afternoon|after|before|yes|correct|address|wrong|have|did|do|send|this|that|what|who|when|where|how|sorry|cancel|return|order|and|to|at|in|for|of|never|give|online", "", "giu");
const TANGLISH = words("naalai|nalai|naalaikku|venum|vendum|vendam|vaanga|anuppunga|aamaam?|seri|illai|kaalai|maalai|enna|epdi|irukku|pannunga|panna|mudiyathu|veetu|en|nandri", "", "giu");

export function detectLanguage(text: string): Language | null {
  const count = (r: RegExp) => (text.match(r) ?? []).length;
  if (count(/[\u0b80-\u0bff]/g) >= 2) return "ta";
  if (count(/[\u0900-\u097f]/g) >= 2) return "hi";
  const scores = { hinglish: count(HINGLISH), en: count(ENGLISH), ta: count(TANGLISH) };
  if (scores.ta >= 2 && scores.ta > scores.hinglish) return "ta";
  // Hinglish borrows English nouns all the time, so a couple of Hindi words decide it.
  if (scores.hinglish >= 1 && scores.hinglish * 2 >= scores.en) return "hinglish";
  return scores.en >= 2 ? "en" : null; // everybody says "yes" and "ok", so one word is no sign
}
