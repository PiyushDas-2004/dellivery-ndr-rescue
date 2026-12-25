# Discovery note: NDR rescue pilot

Sources: Ritu's brief, the kick-off call (Ritu, Karan, Fatima), the 2,000 NDRs and 300 sample conversations in the pack, our own probing of the TMS sandbox, and public figures where linked. No customer has been interviewed yet.

## The problem

About 18% of COD shipments fail on the first attempt. A 40-person desk calls those customers from a spreadsheet, reaches about 35%, and often only after the courier has marked the parcel for return. Each return costs ₹150 to 200, and brands are leaving over it.

Most failures need one short answer: when, where, or how to pay. In the pack only 13% are refusals. **Speed matters most:** in [ClickPost's figures](https://www.clickpost.ai/blog/ndr-failed-delivery-statistics-india), about 20% of parcels come back after one failed attempt, 45% after two and 88% after three. So the agent writes within minutes, and in the backlog parcels that failed twice go first.

## Users

| Who | What they need | What they get |
|---|---|---|
| Customer | A short chat in their own language that ends in a clear plan | Chat in English, Hinglish, Hindi and Tamil, with answers to tap. 31% of NDRs have no language set, so the agent follows what the customer writes |
| Fatima and the desk | See everything, step in, not be blamed for a bot | A queue by waiting time, one-click takeover, every message also in English, the same safe TMS writes |
| Ritu, ops head | How many rescued, how fast, at what cost | Goals against targets; results by reason, language and brand; courier remarks that customers call false |
| Karan, TMS | Nobody floods the TMS or books twice | Rate limiter; retries with one idempotency key per write |
| Brand | No promises in its name, its own tone | Fixed, reviewed texts; tone, languages and allowed actions per brand |

**Today:** failure → spreadsheet → a call, often too late → fix typed into the TMS. **Pilot:** failure → message within minutes → fix read back and confirmed by the customer → TMS. No reply: one reminder, one automatic phone call, then the desk.

## Success metrics

| Metric | Definition | Now | 4-week target |
|---|---|---|---|
| **RTO rate** | NDR shipments of pilot brands that end in a return ÷ all their NDR shipments | 31% | below 24% |
| **Re-attempt success** | Our re-attempts that were delivered ÷ our re-attempts | not known | above 70% |
| Time to resolve | Median, first message to confirmed outcome | not known | under 2 hours |
| Contact speed | New NDRs contacted within 30 minutes of the failure | not known | all |
| Rescued | Contacted customers with a booked re-attempt. A daily early sign, not proof of delivery | – | baseline in week 1 |
| Cost per rescue | (AI + message fees) ÷ rescued | – | under ₹10 |

**To confirm with Ritu:** what the 31% is a share of. It is larger than the 18% that fail, so it cannot be all shipments; we assume NDR shipments. Then 7 points fewer returns saves ₹1,050 to 1,400 per 100 NDRs. RTO rate and re-attempt success need *delivered* and *returned* events, which the sandbox does not send.

**To know it was us:** keep 10 to 20% of pilot NDRs on the old process as a control group.

## Scope

**In:** all five failure reasons; new slot, corrected address with pincode check, switch to prepaid, confirmed return, opt-out; reminder and one call; desk takeover; timeline; metrics; brand settings. **Pilot brands:** Bewakoof, boAt, Mamaearth, Plum, Snitch (954 of 2,000 NDRs). Our choice; it needs Ritu's yes.

**Out, and why**
- *The real WhatsApp Business API:* template approval takes longer than the placement. A web chat stands in for it.
- *A real phone line:* the call rings in the customer's chat page, speaks, and takes key presses. A real one needs a provider and a [1601 number for service calls](https://newsonair.gov.in/1601-series-to-be-used-for-transactional-and-service-calls-other-than-banks-fin-and-govt-entities-trai/). Fatima asked for one reminder and no spam, so she must agree to the call. It can be switched off per brand.
- *Refunds, order changes, answers written freely by the AI:* not ours to promise.

## Risks

| Risk | What we do | What is left |
|---|---|---|
| **Double booking:** the TMS loses an answer and we retry | Each write is stored first and retried with the same key; an identical second booking is skipped | Ask Karan how long the TMS remembers keys |
| **Wrong reschedule:** "kal" misread | Nothing is written before a yes to the exact date and slot | People say yes without reading. Track changes after booking |
| **A promise in the brand's name** | The AI only reads. The desk's own messages are checked too | That check is a word list; clever wording can pass |
| **Personal data in an AI log** | Address, phone, pincode and name are cut out before the prompt; each prompt is visible in the console | Unusual addresses. Sample 50 prompts a week |
| **STOP ignored** | Checked first, without AI, in every state, on all shipments of that phone number | Unusual wordings. The desk reviews closed chats |
| **The message looks like a scam** | Brand and item named first, no link in the first message, no OTP asked | Needs the verified name on real WhatsApp |

## First week

1. Agree on the 31% and the control group. 2. One brand for a day, with the desk watching every chat. 3. Read every chat that reached the desk and every change after a booking: they show what the agent gets wrong. 4. Then switch on the other four brands.
