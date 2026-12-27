# Architecture

```mermaid
flowchart LR
  TMS[(Dellivery TMS)] -- "webhook (hint only)" --> J
  J[jobs.ts<br/>poll, outreach, timers] -- list NDRs --> TMS
  J -- start --> A
  C[Customer chat<br/>chat.js] <--> A[agent.ts<br/>one lock per conversation]
  V[Phone call<br/>call.js] <-- "keys" --> VT[voice.ts] <--> A
  G[Eval hooks] <--> A
  D[Ops console<br/>index.html] <--> A
  A --> U[understand.ts<br/>rules + LLM]
  U -. "masked text only" .-> L[Claude]
  A --> P[policy.ts<br/>pure function: what to do]
  A --> T[templates.ts<br/>every sentence, 4 languages]
  A --> W[writeback.ts<br/>outbox]
  W -- "write + Idempotency-Key" --> TMS
  A <--> DB[(Postgres)]
  W <--> DB
```

One Node process, one Postgres database, no build step for the pages.

## What happens to one customer message

1. `agent.handle` takes the conversation's lock, stores the message, and checks for STOP. That check has no AI in it and works in every state.
2. If an earlier write is still unconfirmed, it is finished first.
3. `address.ts` cuts the address, pincode and phone number out of the text. `rules.ts` reads the rest. With an LLM key, `llm.ts` then sends the masked rest to Claude and gets back a fixed form: intents, day, slot, topic, language. A few kinds of message skip the LLM, because the rules are sure of them: STOP, a plain yes or no, only an address, and a tapped answer.
4. `policy.ts` turns (what we know, what they said) into (what we know now, which templates to send, what to save). It does no I/O, so every business rule is in one file and can be tested directly.
5. Nothing is saved until the customer says yes to a read-back with exact dates. Then the writes go through the outbox, address before slot, and the customer gets the confirmation.

No answer: one reminder after 30 minutes, one phone call an hour later, then the desk. All of it between 9:00 and 21:00 only, except for test shipments.

## The phone call

The call is a second way into the same agent, not a second agent. A key press sends the words of that choice through `agent.handle`, so the read-back, the write-back and STOP work exactly as in the chat, and `choices.ts` serves both the buttons and the keys. The customer's own device speaks the text.

There is no speech recognition, on purpose: it would send the customer's voice, with any address in it, to a third party. For the same reason an address is never taken on the call; the agent asks for it in the chat. To move this to a real phone line, a provider's webhook calls the same `answer` and `press`.

## Data model

Eight Postgres tables, created in [src/db.ts](src/db.ts).

```mermaid
erDiagram
  tenants ||--o{ ndrs : "has"
  ndrs ||--o{ conversations : "is discussed in"
  conversations ||--o{ messages : "contains"
  conversations ||--o{ events : "timeline"
  conversations ||--o{ writebacks : "outbox"
  conversations ||--o{ llm_calls : "cost and proof"
```

| Table | One row is |
|---|---|
| `tenants` | A TMS account: the live one, or one per key used in the test hooks |
| `ndrs` | A failed delivery, as the TMS sent it |
| `conversations` | One chat: state, outcome, language, timer, and a JSON draft of what the agent knows so far |
| `messages` | One line from the customer, the agent or the desk |
| `events` | One step in the shipment's timeline |
| `writebacks` | One TMS write, stored before it is sent. Its id is the Idempotency-Key |
| `opt_outs` | A hash of a phone number that said STOP, never the number itself |
| `llm_calls` | One AI call: the masked prompt, tokens and cost |

## Trade-offs: decisions and what they cost us

**The AI reads, code decides, templates speak.** The model cannot promise a discount, invent a phone number or call the TMS, because it only fills in a form. If it is down, slow or over its daily budget, the rules take over. *Cost:* answers sound less free, and a new kind of question needs a new template.

**Outbox instead of direct calls.** Each write is stored first; its row id is the Idempotency-Key. A lost answer, a timeout or a crash all end the same way: send again with the same key. *Cost:* the customer sometimes hears "saving" before "done".

**Check the answer, not just the status code.** The TMS answers 200 with an *old* result when a key is reused with a different body. `confirms()` compares what came back with what we asked for.

**Two lanes in the rate limiter.** 30 calls a minute is tight: reading all 2,000 NDRs takes 40. Polling and outreach may use 17 a minute, and 12 stay free for customers who are waiting.

**A chat can be older than the code.** What the agent knows about a chat is one JSON object. Fields that an older version did not save get their starting value on load, so a deploy never breaks a chat that is under way.

**The webhook is a hint.** It is unsigned and drops events, so we take only the AWB from it and read the NDR from the TMS ourselves. Polling runs anyway.

**Two readers.** The AI decides, but a day or time that it left out comes from the rules, and a STOP counts when either of them reads one. *Cost:* now and then we lose a customer who meant something else; the desk sees it in the closed chats.

**"I already paid" goes to the desk, and the delivery still goes on.** The TMS says cash on delivery, so nobody may be asked to pay twice. The agent stops talking about money, tells the courier, books the slot, and the case stays on the desk's list. *Cost:* the desk sees a few cases that are already solved.

**The desk uses the agent's own writes.** Same outbox, same date rules, same promise filter, and the customer gets the same confirmation. *Cost:* the desk cannot book anything the rules forbid.

**Plain HTML and JavaScript for the pages.** Two pages, no framework, no build. *Cost:* the console asks every 3 seconds instead of getting pushes.

**Address before slot.** After an address or payment fix the parcel still has no delivery date, so the agent asks for one. The fix is saved at the first yes, so it is not lost if the customer stops answering.

## What the TMS really does

Found by testing the sandbox. The docs do not mention these.

| Behaviour | What we do |
|---|---|
| `per_page` is capped at 50 whatever we ask | Follow `next_page` |
| New NDRs appear on the **last** page | A normal poll reads from the end backwards until it meets known NDRs |
| Accepts a slot that has already passed today, and a re-attempt after a return | Our own rules in `dates.ts` and `policy.ts`. A booking that an outage held back until its slot was over is not sent; the customer is asked again |
| Without a key, the same write is applied twice | A key on every write |
| An address or payment change leaves the NDR open | Only a slot or a return closes our case |
| Every key gets the same 2,000 people and phone numbers | Opt-outs are kept per TMS account |
| `POST /v1/sandbox/ndr` always uses the same phone number | For those test shipments, STOP applies to the shipment |
| Many central pincodes (560001, 600001, 110001) are not serviceable | Check before writing, ask for another pincode |

We made 130 test writes and never saw a lost answer, so that case is tested against our own copy of the TMS (`tests/fake-tms.ts`), which can drop, delay and fail answers on demand.

## Personal data

- **LLM prompts:** the address, phone, pincode, name, email, UPI id and links are removed. The console shows each prompt exactly as it was sent.
- **Logs:** fields such as name, phone, address and text are dropped by name, and every other string is masked.
- **Our database** holds names, phones, addresses and chats, because the desk needs them. The console shows only the last four digits of the phone.
- Opt-outs are stored as a hash of the phone number.
- **Pages** load nothing from other sites: a content security policy blocks it. The chat link is never sent as a referrer.

## Known limits

- **One instance only.** Locks and the rate limiter live in memory. For two or more: `pg_advisory_lock` per conversation, and a shared token bucket. The outbox already copes, because the TMS removes duplicates by key.
- **TMS keys from the eval hook are stored in plain text**, because later messages need them. Fine for sandbox keys. For real ones, encrypt them with a key from a secret manager.
- **A chat link is its own password** (a random UUID). Real WhatsApp replaces this.
- **The console has one shared password** (`CONSOLE_PASSWORD`) and trusts the name a person types. A real rollout needs single sign-on, because the timeline records who did what.
- **Retention is not built.** Legal should say how long chats may be kept.
