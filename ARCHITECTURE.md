# Architecture

**The language model is an untrusted client.** It may search and suggest. Everything that matters is code below it, so the same rules hold for Genie, for Claude and for a plain HTTP call.

![The contest's tests, AI apps and people pass one front gate. They enter through the commerce API, the MCP server or the Genie chat, which all use the same eight MCP tools. Rules in code below them are the only part that can save an order. The menu is in memory and orders are in Postgres. The AI models for thinking, hearing and speaking stand outside.](docs/images/architecture.svg)

Read it from the lid down. Nobody can skip a tier, and no line leads from an AI model to the database.

| Tier | Code |
| --- | --- |
| Front gate | [`pipeline.ts`](src/server/pipeline.ts), [`http.ts`](src/server/http.ts), [`limits.ts`](src/server/limits.ts), [`device.ts`](src/server/device.ts), [`oauth.ts`](src/server/oauth.ts) |
| Commerce API | [`api/v1`](src/app/api/v1/[...path]/route.ts) |
| MCP server and tools | [`src/server/mcp`](src/server/mcp) |
| Genie | [`src/server/agent`](src/server/agent), tracking in [`watch.ts`](src/server/watch.ts) |
| Account pages | [`profile.ts`](src/server/profile.ts), [`account.ts`](src/server/account.ts), [`invoice.ts`](src/server/invoice.ts), [`approvals.ts`](src/server/approvals.ts) |
| The rules | [`commerce.ts`](src/server/commerce.ts), [`src/domain`](src/domain) |
| Menu and database | [`catalog.ts`](src/domain/catalog.ts), [`schema.ts`](src/server/db/schema.ts) |
| Outside help | [`models.ts`](src/server/agent/models.ts), [`google.ts`](src/server/google.ts), [`area.ts`](src/server/area.ts), [`sweep.ts`](src/server/sweep.ts) |

Every endpoint with its inputs: [docs/API.md](docs/API.md).

## Around the AI model

![Before the model, code cleans the message, blocks attacks, repairs spelling, stores the limits, answers simple messages itself, searches first and packs the context. The model runs in a sandbox of five tools with a strict prompt. After it, code checks ids and quantities, writes every sentence, checks the rules again and reads the yes.](docs/images/ai.svg)

| Technique | How it works here | Code |
| --- | --- | --- |
| Strict prompt | 19 rules and one job. Its version is stored with every turn | [`prompt.ts`](src/server/agent/prompt.ts) |
| Sandbox | Five tools. No code, network, files, database or keys. It is a limit on what the model can call, not a container | [`tools.ts`](src/server/agent/tools.ts) |
| Structured output | The model must call a tool and picks from fixed lists. Text it writes is dropped | [`reply.ts`](src/server/agent/reply.ts), [`say.ts`](src/server/agent/say.ts) |
| Grounding | It gets real menu rows and may use only dish ids it was given | [`turn.ts`](src/server/agent/turn.ts) |
| Input guard | Hidden characters go, known attacks stop, emails and Indian mobile numbers are masked | [`guard.ts`](src/server/agent/guard.ts), [`context.ts`](src/server/agent/context.ts) |
| Injection defence | Instructions are cut out of restaurant text, and Genie's model never gets descriptions | [`sanitize.ts`](src/domain/sanitize.ts) |
| Context engineering | A token budget for each part: rules, last 6 turns, cart, dishes shown, search results | [`context.ts`](src/server/agent/context.ts) |
| Skipping the model | "yes", "make it two" and full dish names take a median of 9 ms and no tokens | [`quick.ts`](src/server/agent/quick.ts), [`edit.ts`](src/server/agent/edit.ts) |
| Search before asking | The first model call already holds the results, which saves a round trip | [`turn.ts`](src/server/agent/turn.ts) |
| Hedged calls | No sign of life after 1.2 s, and the next model is asked too. The first answer wins | [`turn.ts`](src/server/agent/turn.ts) |
| Fallback chain | Four Gemini models, then Groq, then plain search. All read the same conversation | [`models.ts`](src/server/agent/models.ts) |
| Budgets | 6 steps, 45 seconds and 400 output tokens (1,200 for Groq), plus limits per person and network | [`limits.ts`](src/server/limits.ts) |
| Traces | Prompt version, model, tokens, time and guards of every turn. Never the message | [`schema.ts`](src/server/db/schema.ts) |
| Evals | 171 conversations, graded from the database and not by a model | [`evals`](evals) |

### Which model does what

| Job | Main | If it is slow or down | Last resort |
| --- | --- | --- | --- |
| Think | `gemini-3.5-flash-lite` | `gemini-3.1-flash-lite`, `gemini-3.8-flash`, `gemini-4-hydrogen`, then `openai/gpt-oss-120b` on Groq | Code alone |
| Speech to text | `gemini-3.1-flash-lite` | `gemini-3.5-flash-lite`, then `whisper-large-v3` on Groq | Typing |
| Text to speech | `gemini-3.8-flash-lite-tts`, voice `en-in-csagent-1` | `gemini-3.8-flash-tts` | The browser's own voice |

Groq joins in when `GROQ_API_KEY` is set, and the live site runs without it. Fixed sentences are recorded once with the same voice, because the free plan allows only 20 live replies a day.

## Why the confirmation id lives in code

A model can be talked into saying "the user confirmed". It cannot be talked into producing a random id it has never seen.

1. `preview_order` checks the cart and stores a random id with the exact bill. It belongs to one person, one cart and one version of that cart, for 10 minutes.
2. `place_order` locks the cart and the id in one transaction, checks everything again, and uses the id up while it writes the order. Twenty calls at once with one id make one order.
3. Above ₹2,000 or over budget, the first yes only returns a second id.

Genie's model is not offered `preview_order`, `place_order` or `cancel_order`. Code reads the "yes", and only while that bill is the last thing on screen. A connected app does hold the id, so its order also waits until the person approves it on our website with a passkey.

## How Genie decides to ask or act

It acts when the step can be undone, and stops where it cannot. Filling a cart is reversible, so a clear request goes straight to a bill. The bill is where the person decides.

| Message | What happens |
| --- | --- |
| "yes", "make it two", "the first one", "track it" | Code acts at once |
| "spicy dinner under 300" | Code searches, the model picks a dish, the bill appears |
| "something nice" | One question, with ideas for this time of day |
| A change that fits two dishes in the cart | One question: which one? |
| A dish that nobody sells right now | It says so and shows the closest real ones |

## One eval failure, and what changed

Genie named a dish at ₹341. The first card below it was the same dish from another kitchen, at ₹409. The run had passed, because the grader never compared the sentence with the cards.

First the grader learned to compare them. Then the cause went away: the model stopped writing sentences. It picks dishes, and code builds the sentence and the cards from the same menu rows. [More failures](docs/TESTING.md#failures-we-found-and-what-changed)

## Data model

```mermaid
erDiagram
  users ||--o{ tokens : "logs in with"
  users ||--o{ carts : fills
  users ||--o{ orders : places
  users ||--o{ conversations : "chats in"
  users ||--o{ coupons : earns
  users ||--o{ passkeys : "approves with"
  users ||--o{ plans : "plans a week with"
  carts ||--o| conversations : "belongs to"
  carts ||--o{ confirmations : "is billed as"
  confirmations |o--o| orders : becomes
  confirmations ||--o{ approvals : "waits for"
  orders ||--|{ order_items : contains
  orders ||--|{ order_events : "moves through"
  users {
    uuid id PK
    text email UK "empty for a guest"
    text diet
    text[] allergens
    text city
    int budget
    bool is_eval "made by a test token"
  }
  tokens {
    text hash PK "SHA-256, never the token"
    uuid user_id FK
    text kind "session, mcp, eval, group, oauth"
    text device_key "ties a login to one browser"
    timestamp expires_at
  }
  carts {
    uuid id PK
    uuid user_id FK
    text restaurant_id "one kitchen per cart"
    jsonb items
    int version "rises at every change"
    int max_total "limit typed in the chat"
  }
  confirmations {
    text id PK "the confirmation_id"
    uuid cart_id FK
    int cart_version "must still match"
    jsonb snapshot "the exact bill"
    int step "2 for a second yes"
    timestamp expires_at
    timestamp used_at
  }
  orders {
    text id PK
    uuid user_id FK
    text restaurant_id
    int total
    int discount
    text address
    timestamp placed_at
  }
  order_items {
    text order_id PK
    int line PK
    text dish_id
    int qty
    int unit_price "price on that day"
  }
  order_events {
    text order_id PK
    text status PK
    timestamp at "planned when the order is placed"
  }
  approvals {
    uuid id PK
    text action "place or cancel"
    timestamp decided_at
    bool approved
  }
```

These are the tables behind an order. Nine others hold app connections, profile changes, invitations, traces and limits: [`schema.ts`](src/server/db/schema.ts).

- **No worker drives the delivery.** Every stage gets its time when the order is placed, and the clock does the rest. So nothing can crash halfway, and every server gives the same answer.
- **Changes are pushed.** The chat keeps one SSE stream open and hears of a new stage when it happens.

## Trade-offs

| Choice | Gain | Price |
| --- | --- | --- |
| Code writes every sentence | Genie cannot make up a price or chat about something else | It sounds plainer |
| One app, one database | Few places to fail, one transaction for an order | They grow together |
| Menu in memory | Search needs no database | A new menu needs a new deployment |
| Delivery time from distance and usual traffic | Free and repeatable | It does not know about today's jam |
| Free plans only | Costs nothing | The first request after a quiet spell is slow, and live speech is limited |

Limits, failures, access rules and what to change as it grows: [docs/DETAILS.md](docs/DETAILS.md).
