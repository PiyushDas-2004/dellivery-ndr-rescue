# Dellivery NDR Rescue

An agent that writes to customers after a failed cash-on-delivery attempt, finds out what went wrong in **English, Hinglish, Hindi or Tamil**, and saves the fix in the TMS: a new slot, a corrected address, a switch to prepaid, or a confirmed return. Customers who do not answer get one reminder and one phone call. The NDR desk watches every chat and can take over at any time.

| | |
|---|---|
| **Live console** | <https://dellivery-ndr-rescue-production-24013f82.up.railway.app> |
| [Discovery note](docs/discovery.md) | Users, metrics, scope, risks |
| [Architecture](docs/architecture.md) | How it works, why, what the TMS really does, known limits |
| [Evaluation](docs/evaluation.md) | Accuracy on 1,573 conversations, cost per rescue |

## Run it

Node 20 or newer. No database to install: without `DATABASE_URL` it uses an embedded Postgres in `./.data`.

```
npm install
cp .env.example .env
npx tsx scripts/new-tenant.ts      # prints a TMS sandbox key, put it in .env
npm run dev                        # http://localhost:3000
```

## Try it in three minutes

1. **New test NDR** creates a failed delivery and contacts the customer. You are the customer, on the phone next to the conversation. Write in any of the four languages, or tap an answer.
2. **Call customer** makes that phone ring. Pick up and use the keys.
3. **Take over**, send a ready sentence, book a slot. The Timeline tab shows every step and what the TMS answered.
4. **Simulate 10 customers** fills the console with scripted chats, always labelled "simulated". **Insights** then shows where rescues fail.

## Checks

```
npm test                                      # 215 tests, no network
npm run eval                                  # the 300 pilot samples
npm run eval -- data/*.jsonl                  # all 1,573 labelled conversations
npm run eval:live -- https://your-app         # plays the graders against a running server and the real sandbox
```

GitHub runs the tests and all evaluation sets, and builds and starts the Docker image on every push ([checks.yml](.github/workflows/checks.yml)).

## Test hooks

Active only with `EVAL_HOOKS_ENABLED=true`.

| Call | Body | Answer |
|---|---|---|
| `POST /api/eval/conversations` | `{"awb", "tms_api_key"}` | `{"conversation_id", "messages": [{"text"}]}` |
| `POST /api/eval/conversations/{id}/messages` | `{"text"}` | `{"messages": [{"text"}]}`, after any TMS write has finished |

An empty `messages` list is a real answer: the customer opted out, or a person has the chat. If the TMS does not confirm a write within 75 seconds, the hook answers "we are saving this" and the outbox finishes it.

## Settings

All of them are in [.env.example](.env.example). The ones that matter:

| Variable | Why |
|---|---|
| `TMS_API_KEY` | The live feed. Without it only the test hooks work |
| `DATABASE_URL` | Postgres. Without it, chats are lost when a container is replaced |
| `LLM_API_KEY`, `LLM_MODEL` | Claude reads the messages. Without a key the built-in rules read alone. They got 84% of wording right that they had never seen |
| `LLM_DAILY_BUDGET_INR` | The chat is public. At this amount (₹300) the rules read alone until midnight |
| `CONSOLE_PASSWORD` | Puts a login (user `desk`) on the console |
| `PUBLIC_URL` | Registers the `ndr.created` webhook |
| `OUTREACH_DAILY_CAP` | The sandbox's 2,000 customers never answer, so automatic contact stops at 40 a day |

Brand tone, languages, allowed actions, calls and the pilot switch start from [config/brands.json](config/brands.json) and can be changed in the console.

## Deploy

It needs **one instance that never sleeps** (it polls, sends reminders and retries writes) and a Postgres database. Serverless hosts do not fit. The [Dockerfile](Dockerfile) runs on any container host. On Railway: add a Postgres database and this repo to one project, set `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `TMS_API_KEY` and `EVAL_HOOKS_ENABLED=true`, and give the service a domain. [railway.json](railway.json) holds the rest.

## Where things are

```
src/agent/      the conversation: understand -> policy -> templates, and agent.ts that ties them together
src/tms/        TMS client: retries, rate limit, pagination, idempotency
src/writeback.ts  outbox: every write is stored before it is sent
src/safety/     PII masking, promise filter
src/jobs.ts     polling, outreach, timers
src/routes/     HTTP: eval hooks, customer chat and call, console, webhook
public/         the console and the customer's phone (plain HTML and JavaScript)
eval/, data/    evaluation and its conversations
tests/          tests and a fake TMS that loses answers on demand
```

## Not built

- The real WhatsApp Business API and a real phone line. The chat page stands in for both: it shows the chat, rings, and speaks.
- RTO rate and re-attempt success. The sandbox never says whether a parcel was delivered, so the console shows rescued %, which is an early sign.
