# Evaluation

`npm run eval` plays labelled conversations through the real agent, against a local copy of the TMS that loses 15% of the answers to writes. A conversation passes only when the **final TMS state** is right, nothing was written twice, the right language was used, and nothing was promised.

## How good is it on wording it has never seen?

**About 84%, with the built-in rules alone**: 583 of 696 first tries over the last three rounds, from 74% in round 8 to 88% in round 7. That is the number to believe. The current code passes all 1,573 conversations, but we improved it on those same conversations, so 100% only shows that nothing broke.

| Set | Conversations | First run, before any fix | Now |
|---|---|---|---|
| Pilot samples from Dellivery | 300 | 297 (99.0%) | 300 |
| Round 1, our wording | 78 | 75 (96.2%) | 78 |
| Round 2, our wording | 66 | 54 (81.8%) | 66 |
| Round 3, our wording | 55 | 45 (81.8%) | 55 |
| Round 4, our wording | 45 | 41 (91.1%) | 45 |
| Round 5, written by an AI model | 333 | 254 (76.3%) | 333 |
| **Round 6, written by an AI model** | **331** | **289 (87.3%)** | 331 |
| **Round 7, our wording: slang, part corrections, long messages** | **180** | **158 (87.8%)** | 180 |
| **Round 8, written by an AI model: only eight wishes that are easy to get wrong** | **185** | **136 (73.5%)** | 185 |

Rounds 5, 6 and 8 exist because we do not trust sentences we wrote ourselves. A local AI model wrote customer messages in all four languages, we labelled them one by one, and scored them once before changing anything. On round 6 the version from before round 5 reached 84.0%, so about 3 points of the gain carry over to new wording.

What was missed in round 6:

| Right outcome | First run |
|---|---|
| Pay online | 23 of 23 |
| New slot | 133 of 144 |
| Asks for a discount | 22 of 24 |
| Needs a person | 41 of 45 |
| Return the order | 40 of 48 |
| STOP | 16 of 24 |
| Angry, close politely | 14 of 23 |

STOP was the serious one: customers say it in many ways that contain no STOP. That is why a second reader matters, and why either reader is enough to opt somebody out.

We also played about 80 longer chats and read every reply. They found what a score cannot: a customer who said "I already paid" was offered a payment link, "hello" counted as not understood, and "no, not before that" got the same day offered again. All three are fixed and tested.

Round 7 looked for trouble on purpose. Its worst finds, all fixed:

- "Tomorrow **no**on" was read as "tomorrow, no".
- "No, it is flat 21" replaced the whole address with "flat 21". Now only the number changes. When we cannot tell which part is meant, we ask for the line again.
- "I don't use UPI, I will pay cash" still got a payment link.
- "Number delete karo mera" was not taken as an opt-out. The first fix went too far and also opted out "my number got blocked, send it tomorrow". An opt-out cannot be undone, so the tests now hold look-alikes for both sides.

Round 8 asked only for the wishes that are easy to get wrong: STOP 18 of 23, "I already paid" and "I already have it" 27 of 47, return 31 of 46, "not tomorrow, the day after" and evening slots 40 of 47, anger 20 of 22. While fixing them we checked each new pattern against sentences that only sound alike, and that found something worse than any miss: **"Mere number pe call nahi aaya" (nobody called me) opted the customer out for good.** It is what people say after a failed delivery. `tests/lookalikes.test.ts` now holds 149 such messages, for both sides of every pattern.

## With an AI reader

We had no Claude key while building, so **Claude itself is not measured yet**. To see what a second reader changes, we ran a small open model (Gemma 4 E4B) on our own laptop through the same code:

| Conversations | Right |
|---|---|
| 42 that the rules had missed on their first run | 38 (90.5%) |
| 40 picked at random from round 6 | 34 (85.0%) |

So a small model helps where the rules fail, but overall it is no better than they are on the same round: 85% against 87%. An AI reader is not an improvement by itself. Its misses led to three guards in the code:

- It left out a day or a time: the rules fill the gap.
- It answered Hindi script in Latin letters: the customer's own script now decides. This was four of the ten misses, and we have not re-run the two sets since.
- It got a day or time wrong: the read-back before every booking is there for this.

With a key, `LLM_API_KEY=... npm run eval -- data/cases_round6.jsonl` gives the number for Claude. Do this before switching it on for customers.

## Against the real sandbox

`npm run eval:live -- <url>` calls the two test hooks of a running server like the graders do, then reads the real TMS. Last run on 26 December 2026, on the production build on our own machine: **12 of 12**. Most calls took under a second; the slowest took 10.3 s because the sandbox answered with a 429 and the agent waited it out.

## Cost per rescued shipment

| | ₹ per rescue |
|---|---|
| Message fee (one first message per customer at ₹0.15, over all 1,573 conversations) | 0.28 |
| AI, rules only | 0 |
| AI with Claude Opus 5.6, **estimate** | about 5 |
| AI with Claude Haiku 5.5, **estimate** | about 0.12 |

The estimates assume 1,700 tokens in and 300 out per message, two messages per customer that need the AI, half of the customers rescued, and ₹90 per dollar. ₹0.15 is what [providers in India charge for a utility message](https://www.productgrowth.in/tools/engagement/whatsapp-business-platform/). A phone call and the desk's time are not included.

Everything stays below Ritu's ₹10 line, and one avoided return saves ₹150 to 200. The console shows the real figure as chats come in.
