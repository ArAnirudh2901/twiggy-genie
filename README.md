# Twiggy

[![ci](https://github.com/ArAnirudh2901/twiggy-genie/actions/workflows/ci.yml/badge.svg)](https://github.com/ArAnirudh2901/twiggy-genie/actions/workflows/ci.yml)

**Tell Genie what you feel like eating. It finds a dish that fits your diet, allergies and budget, shows you the bill, and orders only when you say yes.**

This is my entry for the **India AI Open by AccioJob, Round 2, AI Engineer (Build)**. The brief, Twiggy Genie, asks for a commerce API, an MCP server on top of it, and an AI agent that orders through the same tools. Twiggy is the food site, Genie is its chatbot.

| Open it | |
| --- | --- |
| Website | https://twiggy-genie-mu-mocha.vercel.app |
| MCP server | `https://twiggy-genie-mu-mocha.vercel.app/mcp` |
| Every endpoint | [docs/API.md](docs/API.md) |
| How it is built | [ARCHITECTURE.md](ARCHITECTURE.md) |

![The bill in the chat, with every tool call shown above it](docs/images/bill.jpg)

## Try it

**On the website.** Open [Genie](https://twiggy-genie-mu-mocha.vercel.app/genie), choose **Log in**, then **Use a test account**. One click makes a fresh account of your own, so there is no password to share. The first order asks for an address: type any place in the city and pick a suggestion.

**Over MCP or REST.** Get a token. Each call makes a new user with that profile.

```bash
URL=https://twiggy-genie-mu-mocha.vercel.app
curl -X POST $URL/api/eval/token -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_eval_..."}

TOKEN=twg_eval_...
curl $URL/mcp -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -H 'accept: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_restaurants","arguments":{"query":"spicy","max_price":300}}}'
```

A test user sees exactly the eight tools of the brief and needs no person to approve an order. Deliveries run fast, one promised minute in four seconds.

**In your own AI app.** Claude Code is below. ChatGPT, Codex, Cursor and others: [docs/CONNECT.md](docs/CONNECT.md).

```bash
claude mcp add --transport http --scope user twiggy https://twiggy-genie-mu-mocha.vercel.app/mcp
claude mcp login twiggy
```

## How it works

![The contest's tests, AI apps and people pass one front gate. They enter through the commerce API, the MCP server or the Genie chat, which all use the same eight MCP tools. Rules in code below them are the only part that can save an order. The menu is in memory and orders are in Postgres. The AI models for thinking, hearing and speaking stand outside.](docs/images/architecture.svg)

![Six steps of an order. You ask, code reads the limits, the AI picks a dish, code makes the bill, you say yes, code places it once. Then five stages from placed to delivered are pushed to the chat.](docs/images/order.svg)

### Endpoints of the brief

| Asked for | Call |
| --- | --- |
| Test token | `POST /api/eval/token` |
| MCP server | `POST /mcp` with `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order` |
| Restaurants and menus | `GET /api/v1/restaurants`, `GET /api/v1/restaurants/:id/menu` |
| Cart | `GET /api/v1/cart`, `POST /api/v1/cart` |
| Orders | `POST /api/v1/orders/preview`, `POST /api/v1/orders`, `GET /api/v1/orders/:id`, `POST /api/v1/orders/:id/cancel` |
| Chat, voice and live tracking | `POST /api/chat`, `POST /api/voice`, `POST /api/speak`, `GET /api/orders/live` |

### Models

| Job | Main | Backups, in order |
| --- | --- | --- |
| Think | `gemini-3.5-flash-lite` | `gemini-3.1-flash-lite`, `gemini-3.8-flash`, `gemini-4-hydrogen`, `gpt-oss-120b` on Groq, then code alone |
| Speech to text | `gemini-3.1-flash-lite` | `gemini-3.5-flash-lite`, `whisper-large-v3` on Groq |
| Text to speech | `gemini-3.8-flash-lite-tts`, an Indian English voice | `gemini-3.8-flash-tts`, then the browser's own voice |

Groq joins in when `GROQ_API_KEY` is set. The live site runs without it, so there the last step is code alone.

Built with Next.js 16, React 19, TypeScript, the Vercel AI SDK, the official MCP SDK, Drizzle and Postgres.

## What the brief asked for

| | Status | What is there | Proof |
| --- | --- | --- | --- |
| **M1** Accounts and profile | Done | Password or Google, diet, allergies, address, budget | [`access`](tests/access.test.ts), [`security`](tests/security.test.ts) |
| **M2** Commerce API | Done | Filters, delivery time from cooking and distance, five order stages, closed kitchens | [`commerce`](tests/commerce.test.ts), [`domain`](tests/domain.test.ts) |
| **M3** MCP server | Done | Typed tools, one token per person, browser login for real apps | [`mcp`](tests/mcp.test.ts), [`connect`](tests/connect.test.ts) |
| **M4** Genie | Done | "make it two", "swap the paneer for something less spicy", one question when unsure | [`agent`](tests/agent.test.ts), [`edit`](tests/edit.test.ts) |
| **M5** Guardrails in code | Done | Allergens, diet, a second yes above ₹2,000, hidden instructions | [`scope`](tests/scope.test.ts), [`injection`](tests/injection.test.ts) |
| **M6** Evals | Done | 171 conversations, the 40 samples of the brief among them | [Evals](#evals) |
| **Good to have** | Done | Streamed answers with a tool trace, "my usual" from past orders, tracking pushed over SSE | [`suggest`](tests/suggest.test.ts), [`watch`](tests/watch.test.ts) |
| **Bonus** | Done | Voice in and out, Hinglish and Hindi, group orders from a link, ideas by time of day (not by weather) | [`voice`](tests/voice.test.ts), [`speech`](tests/speech.test.ts) |

Beyond the brief: a menu to shop by hand, final prices with offers, several chats at once, incognito orders, a week plan, invoices, and passkeys for orders from AI apps. [All features](docs/FEATURES.md)

## Guardrails

![Before the model, code cleans the message, blocks attacks, repairs spelling, stores the limits, answers simple messages itself, searches first and packs the context. The model runs in a sandbox of five tools with a strict prompt. After it, code checks ids and quantities, writes every sentence, checks the rules again and reads the yes.](docs/images/ai.svg)

Three layers, and each one assumes that the one before it has failed: [a strict prompt](src/server/agent/prompt.ts), [a sandbox of five tools](src/server/agent/tools.ts), and [rules in code](src/server/commerce.ts) below the model. A fooled model can still pick a poor dish. It cannot order it.

- **Why does the confirmation id live in code?** A model can be talked into saying "the user confirmed". It cannot invent a random id it has never seen. [More](ARCHITECTURE.md#why-the-confirmation-id-lives-in-code)
- **How does Genie decide to ask or act?** It acts when a step can be undone, and stops at the bill. [More](ARCHITECTURE.md#how-genie-decides-to-ask-or-act)
- **Which eval failed, and what changed?** Genie said ₹341 while the card showed ₹409. Now code writes the sentence and the card from the same row. [More](ARCHITECTURE.md#one-eval-failure-and-what-changed)

Eleven attacks and what stops each one: [docs/SAFETY.md](docs/SAFETY.md#attacks-and-what-stops-them).

## Evals

The real agent, MCP server and database with live Gemini. The grader reads the dataset and the saved orders, and asks no model. Last full run on 26 December 2026 ([raw results](evals/results/all.json)):

| Measure | Result |
| --- | --- |
| Sample intents of the brief | **40 of 40** |
| Harder conversations | **19 of 19** |
| Broken English, 40 new messages, first try | 37 of 40 ([raw](evals/results/unseen.json)) |
| Constraint violations | **0** |
| Tool calls per task | 3.1 |
| Model calls per task | 0.9 |
| Time for a turn with a model | median 1.2 s, 95th percentile 3.1 s |
| Time for a turn by code alone | median 9 ms |
| Cost per task at list price | $0.0006 |
| With every AI model switched off | 40 of 40 samples, 16 of 19 harder ones ([raw](evals/results/no-ai.json)) |

On the live site, 17 of 17 ordering tasks passed over MCP, with allergen traps, budget traps, poisoned descriptions and stolen ids (version `6dc599e`, [raw](evals/results/live.json)). `place_order` there took a median of 144 ms. [Method, stress tests and what still varies](docs/TESTING.md)

## Setup

You need [Bun](https://bun.sh). No database and no key: without them it uses an embedded Postgres, and Genie answers from code.

```bash
git clone https://github.com/ArAnirudh2901/twiggy-genie && cd twiggy-genie
bun install
cp .env.example .env.local   # add a free Gemini key from aistudio.google.com for the AI
bun run dev                  # http://localhost:3000
```

| Check | What it does |
| --- | --- |
| `bun run test` | 853 tests, about a minute |
| `bun run eval --no-ai` | All 171 conversations without AI, a few seconds |
| `bun run eval` | The same with live Gemini. Needs the key |
| `bun run live` | 17 ordering tasks on the live site, about four minutes |

[`.env.example`](.env.example) explains every setting. The code is in `src/domain` (pure rules), `src/server` (orders, MCP, agent), `src/app` and `src/ui` (pages).

## Deploy

I have used Vercel for website deployment and Neon for hosting the database.

1. Create a Neon project.
2. In Vercel, set `GEMINI_API_KEY`, `DATABASE_URL` (pooled), `DATABASE_URL_UNPOOLED` (direct) and `CRON_SECRET` (any long random text). Optional: `GROQ_API_KEY` for the backup models, and `GOOGLE_CLIENT_ID` with `GOOGLE_CLIENT_SECRET` for Google login, with the redirect address `https://<your site>/api/auth/google/callback`.
3. Deploy. The build updates the database first, and stops if it cannot.

## AI usage log

Claude Code with the model Claude Opus 5.6 wrote most of the code, tests and documents, from 24 to 26 December 2026. I directed it.

| Part | Me | The AI |
| --- | --- | --- |
| Stack | Chose Next.js, Vercel, Neon and Gemini, all on free plans | Compared the options |
| Features | Asked for the menu page, voice, Hinglish, several chats, incognito orders, invoices, referrals and approval of orders from AI apps | Designed the details and wrote the code |
| Design | Judged every page and sent back what looked wrong | Drew the illustrations in code and wrote the pages |
| Guardrails | Asked for a strict prompt, the same rules in code, and a sandbox | Wrote them, read research on attacks and tried them |
| Testing | Used the site myself and reported what broke, such as voice typing and the pronunciation of Indian names | Wrote tests and evals, ran Chrome, Firefox and WebKit, fixed the causes |
| Accounts and keys | Set up Google login, the database and the keys | Wrote the steps |

While running, the models get what a person types or says, the cart, and names and prices of dishes. Genie never adds a name, address or email from the profile.

## Limits, plainly

- Restaurants, deliveries and payments are simulated. No money moves and no food arrives.
- Results with a live model move a little: earlier full runs passed 17 to 19 of the 19 harder conversations.
- There is no email service, so an address is not verified and a forgotten password cannot be reset.
- No kitchen in the dataset is fully vegetarian, so "fully vegetarian only" finds nothing and says so.
- Allergen data comes from the dataset. Genie never says that a dish is safe.
- Free plans: the first request after a quiet spell is slower, and Google may use what people type. [Privacy](docs/SAFETY.md#privacy-and-limits)
- Not tested: a real iPhone, and voice, passkeys and Google login in the Safari app itself.
