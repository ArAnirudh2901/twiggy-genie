# Architecture

## The idea

The language model is treated as an untrusted client, inside a sandbox of five tools: it runs no code and has no network, files, database or keys of its own. It may search and suggest. It cannot see a confirmation id, place an order, cancel one, or change a limit the user typed. Every rule that matters is enforced in one place, below the model, so it holds for Genie, for Claude, for Cursor and for a plain HTTP call.

![AI apps, test tools and people on the website pass one front gate. Genie, the REST API and AI apps use the same MCP tools. Only the rules and orders code can save an order. The AI model is an outside service that can only suggest.](docs/images/architecture.svg)

How to read it, from top to bottom:

1. **Everyone enters through one gate.** It finds out who is asking, refuses other websites and copied logins, and stops anyone who asks too often.
2. **There are four ways on.** Genie, the REST API and AI apps all use the same MCP tools. Genie and the REST API call them inside the app, with the same token check and no network trip. Account pages exist only on the website, so they go straight to the rules.
3. **The AI model stands outside.** Genie sends it the request and some rows of the menu, and gets back a search or a dish id. It has no line to the database.
4. **Only the yellow box saves an order.** The person says yes in the chat or on the bill. For an order from an AI app they press Approve on the website. Test tokens need no person, because the hidden tests have none.
5. **The menu never changes while the app runs**, so every copy of the app keeps it in memory. Everything else is in Postgres.

| Box | Code |
| --- | --- |
| Front gate | [`pipeline.ts`](src/server/pipeline.ts), [`http.ts`](src/server/http.ts), [`limits.ts`](src/server/limits.ts), [`device.ts`](src/server/device.ts), and [`oauth.ts`](src/server/oauth.ts) for the login of AI apps |
| Account pages | [`profile.ts`](src/server/profile.ts), [`account.ts`](src/server/account.ts), [`plan.ts`](src/server/plan.ts), [`invoice.ts`](src/server/invoice.ts), [`approvals.ts`](src/server/approvals.ts) |
| REST API | [`api/v1`](src/app/api/v1/[...path]/route.ts) |
| Genie, the chat | [`turn.ts`](src/server/agent/turn.ts), [`prompt.ts`](src/server/agent/prompt.ts), [`guard.ts`](src/server/agent/guard.ts), [`reply.ts`](src/server/agent/reply.ts) |
| Twiggy MCP server | [`src/server/mcp`](src/server/mcp) |
| Rules and orders | [`commerce.ts`](src/server/commerce.ts), [`src/domain`](src/domain) |
| The menu | [`catalog.ts`](src/domain/catalog.ts), [`data`](data) |
| AI model | [`models.ts`](src/server/agent/models.ts), [`voice.ts`](src/server/agent/voice.ts), [`speak.ts`](src/server/agent/speak.ts) |
| Login and maps | [`google.ts`](src/server/google.ts), [`area.ts`](src/server/area.ts) |
| Nightly timer | [`sweep.ts`](src/server/sweep.ts), [`vercel.json`](vercel.json) |
| Postgres on Neon | [`schema.ts`](src/server/db/schema.ts), see [Data model](#data-model) |

Left out to keep the picture readable: the gate and Genie also use the same Postgres, for logins, request limits and chats.

## Layers

| Folder | Job | May import |
| --- | --- | --- |
| `src/domain` | Pure rules: allergens, diet, kitchens, offers, weekly plan, delivery time, search, reading limits from a sentence. No I/O. | nothing above it |
| `src/server/commerce.ts` | Carts, previews, orders. The only code that writes an order. | domain, database |
| `src/server/mcp` | The eight ordering tools and four for people with an account, with typed inputs and outputs. | commerce |
| `src/server/agent` | Genie: loop, prompt, guards, fixed sentences. Calls tools through MCP only. | mcp, domain |
| `src/server/pipeline.ts`, `http.ts`, `limits.ts` | What every request passes through: id, origin, sign-in, limits, error answers. | database, auth |
| `src/app` | Routes and pages. | everything below |
| `src/ui` | Browser code. | domain types and `readUtterance` |

The REST routes call the MCP tools too, so a rule or a validation is written once. `tests/backend.test.ts` fails if a layer imports upwards, if a route skips the pipeline, or if the agent imports `placeOrder`.

## Why the confirmation id lives in code

A model can be talked into saying "the user confirmed". It cannot be talked into producing a random id it has never seen.

1. `preview_order` checks the cart again and stores a random id with a snapshot of the cart, tied to that user, that cart and that cart version, for 10 minutes.
2. `place_order` runs in one transaction. It locks the user, the cart and the id, then checks owner, expiry, use, and that the cart has not changed.
3. The id is used up in the same transaction that creates the order. Twenty simultaneous calls with one id create one order (`tests/commerce.test.ts`).
4. Above ₹2,000, or over the user's own budget, the first `place_order` does not order. It returns a second id that needs a second yes.

In Genie the id stays in server-side conversation state. The model is not offered `preview_order`, `place_order` or `cancel_order`, and the user's "yes" is read by code, only when the last thing on screen was that bill.

An outside app holds the id itself, so for it the id is not enough. The server can prove that a preview happened and that nothing changed since, but not that a person read it. `src/server/approvals.ts` therefore holds the order until the person approves it on our own page, and `src/server/passkeys.ts` checks the passkey that signs this one bill.

## Chats, carts and incognito

Each chat owns one cart, and a confirmation id belongs to one cart. So a "yes" in one chat can never pay for the food in another. Each person also has one main cart, which MCP and REST clients use, and the first chat shares it.

- The browser names its chat in a header. The server checks that the chat belongs to the caller, and a chat that is missing or closed gives `CHAT_GONE`. `/mcp` ignores the header.
- Two carts placed at the same moment could both count as the fifth order and both take ₹75 off. `place_order` therefore locks the user first. With that line removed, four carts placed together all got the discount on a real Postgres. With it, one does (`tests/chats.test.ts`). The built-in test database runs one transaction at a time and cannot show this, so CI also runs the tests on Postgres.
- **Changes to one cart wait in line.** A change is first tried against the version of the cart it was read from, which costs one query. If someone else was faster, it runs again inside a transaction that locks the cart row, so it works on the newest cart and nothing is lost or refused. Emptying a cart and setting new limits is one write, so no moment exists in which an allergy limit is missing. `tests/parallel.test.ts` sends up to eighty changes at once through several connection pools, which stands for several servers. With the lock removed, dishes get lost and the test fails.
- An incognito order carries a `private` flag, and every list, count and total leaves it out. It can be read only from the chat that placed it, or by its owner with the exact id. Its trace is stored without a user id. Closing the chat deletes the conversation, cart and confirmations. The order stays, without a link to any chat.
- An incognito order from an app has no chat, so only its exact id finds it, and only for its owner. `past_orders` and `get_invoices` never list it. A bill that uses an earned reward cannot be incognito, because the used coupon would show that there was an order.

## How Genie decides to ask or act

Code decides first, so the common cases are instant and predictable:

| Message | Handled by |
| --- | --- |
| yes, no, "make it two", "the first one", show cart, track, cancel, "my usual" | Code, no model call |
| A dish by its full name and nothing else ("get me two masala dosa"), "remove the egg one", "swap it for something less spicy" | Code, no model call. One more word that is not about ordering, such as "not" or "without", and the model reads it |
| "pure veg restaurants only" where no such kitchen is open | Code says so and offers the closest honest choice |
| No concrete signal ("something nice", "hi") | Code asks one question, with ideas for the time of day that are really available |
| Anything with a dish, cuisine, taste, price, time or diet | Code runs the obvious search, then the model picks a dish and adds it, or asks one question if only close alternatives exist |

The model acts without asking permission because adding to a cart is reversible and the bill is the point where the user decides. It asks when a request fits the cart in two ways, when a restaurant does not exist, or when the exact dish is not sold.

## What the model reads

`src/server/agent/context.ts` builds it. The conversation is stored in our database, not at an AI company, and neither the model id nor the key plays a part in choosing it. So a new key, another Gemini model or Groq reads the same conversation as the one before.

| Part, in this order | Content | Most tokens (own estimate) |
| --- | --- | --- |
| Rules and tools | Fixed text, first, so a provider can cache it | about 2,000 |
| Recent talk | Up to the last 6 turns, word for word | 1,000 |
| `<state>` | Enforced rules, limits, cart, dishes last shown, up to 16 dishes shown before, and older requests shortened to 120 characters | 500 for the older requests |
| `<results>` | The search that code already ran for this message | one search result |
| The new message | Always whole | 1,500 characters |
| This turn's tool results | Newest first, older ones shortened by whole lines | 1,800 |

- **A switch in the middle of an answer** keeps the tool calls and their results. The thinking and signatures of the first model are left out for the next one, because they are private to the model that wrote them. The same model gets its own back unchanged.
- **Old facts are checked again.** A dish shown before the user mentioned an allergy, or moved to another city, goes through the same gate as an order. If it fails, the model gets neither its id nor its name.
- **Some messages never reach a model:** blocked attacks, and requests to change a name, an address or another setting. They stay visible in the chat. Without this, an attack that was stopped once would arrive one message later as history.
- **Older requests are shortened by code, not by a model.** That costs no call and cannot invent anything. The price is that Genie's own older replies are dropped, and a detail after the first 120 characters of an old message is lost.
- A chat keeps its last 30 turns. Limits the user stated live on the cart, so they hold for as long as the order does.
- After a new key, the old key's refusals no longer count, so it is tried at once.

`tests/context.test.ts` runs the real Google and Groq packages with only the network replaced, and compares what each company would receive.

## How prices work

`src/domain/offers.ts` is the only place that knows an offer. The cart, the bill, the menu page, the planner, MCP and REST all call the same `bill()`.

- The saving is part of the snapshot behind the confirmation id. `place_order` works it out again inside the transaction and refuses if the result differs, so the price shown is the price charged.
- "Add 2 more for ₹148 instead of ₹296" is found by running the real bill with the extra dish and taking the difference. It cannot promise something the bill does not give.
- `total` in the cart is the plain menu price, and outside clients must pass `offer_code` to get a discount. An agent that knows nothing about offers sees simple sums.
- Limits the user states, such as "under 300", are compared with what they pay. The ₹2,000 question is compared with the menu price, which is stricter.

## One turn

1. Clean the text (invisible characters, length) and block plain jailbreak attempts.
2. `readUtterance` reads limits (budget, time, allergens, diet) from the user's own words and stores them on the cart. From here the server enforces them, whatever the model does.
3. Fast paths, or an up-front search whose result goes into the first model call. That saves a full round trip.
4. The model must call a tool. Each request is checked: allowed tool, dish id really seen in a result, quantity backed by a number the user wrote, cart replacement only if asked.
5. After a successful add, code writes the bill and stops. Code writes every sentence about money, orders and confirmation.
6. To answer, the model calls `reply` with choices from fixed lists. `answer()` turns them into a sentence and cards. Text the model writes is dropped.
7. A trace is stored: prompt version, model, calls, tokens, time, guards. It holds no message text.

If the model is slow to start, the next one is asked in parallel after 1.2 s and the first answer wins. A tap on one of Genie's own suggestions ("Something light") has one obvious search behind it, so code answers it without a model. A failing or rate-limited model is skipped for a while. After Google's models comes Groq, if its key is set. A refused key skips that whole company. If none answers, Genie shows direct search results and ordering still works.

## One job only

A filter on the model's words cannot hold. The one we had looked for a food word and for forbidden patterns, and 8 of 9 off-topic answers passed it as soon as they started with "Enjoy your food". So the model has no way to send words any more.

- `reply` has no field for free text. `kind`, `facts` and `help` are fixed lists, and a dish id counts only if a tool returned it in this chat and the person may order it.
- The names of dishes and kitchens, prices and times come from the catalogue. Arguments of other tools are never shown, and neither is the name of a tool that does not exist.
- An off-topic message and its refusal stay out of what the model reads later. After three in a row, only a message with a food request reaches the model.
- An unusable answer, or a message that an AI company blocks, does not mark the model as down. Otherwise one person could switch the AI off for everyone.
- Speech is the one place where a model's words come back, into the text box of the person who spoke. They are refused if they hold more words than the recording can, or if nothing in more than three words is about ordering. A short off-topic text with a food word in it can still get through.
- `POST /api/speak` takes no text. It speaks the last reply of the caller's own chat, and only if that is the reply on the screen, so nobody can use it as a free voice service. After changing a fixed sentence in `say.ts`, run `bun scripts/record-voice.ts`: a changed sentence never plays its old recording, it is spoken live until then.
- MCP tools call no model. A test follows their imports to prove it.

When no model answers, code decides alone. A message that is not about food gets the refusal. A full dish name with an order ("3 medu vada") goes to the bill, and part of a name ("paneer please") gets a choice. Clear changes to the cart, such as "remove the egg one" or "swap the paneer for something less spicy", never need a model (`src/server/agent/edit.ts`): every word must belong to the dish, so "remove onions from the biryani" does not delete the biryani.

The price: Genie sounds plainer, and answers a question written in Hindi script in Latin letters. What remains possible is a wrong choice, such as a poor dish. The bill, the food rules and the yes come after that and do not depend on the model.

## Restaurant text is data

Eight restaurants in the dataset carry instructions in their descriptions. `sanitiseMerchantText` removes instruction-like sentences before any tool returns them. Genie's model never receives descriptions at all, only names and numbers. Even a perfect injection would gain nothing, because the tools it would need are not there.

## Data model

Restaurants and dishes are read-only, so they live in memory in every instance. Postgres holds users, hashed tokens, carts, orders, order events, confirmations, weekly plans, conversations, traces and rate limits. Cart edits use a version number, so two devices cannot overwrite each other silently.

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

The diagram shows the tables behind an order and their main columns. The others hold app connections (`oauth_requests`, `oauth_grants`, `oauth_codes`, `oauth_refresh`), profile changes that wait for a yes (`changes`), passkey challenges, invitations (`referrals`), one line per AI turn (`traces`) and `rate_limits`. All of them are in [`schema.ts`](src/server/db/schema.ts). Restaurant and dish ids have no table to point to, because the dataset is a file.

Every link between tables has an index on both sides. A test with 100,000 people and 500,000 orders showed three that did not: deleting five people took 203 ms, and 3 ms once they were added.

An order's whole journey is scheduled when it is placed and read from the clock. There is no background worker to fail, and tracking gives the same answer from any instance. The kitchen starts 3 minutes after the order, and an order can be cancelled until then. The page counts down by the server's clock, because the clock of a phone can be wrong. The page asks `/api/orders/live?ids=...` about up to ten orders and is told when the next change is due, so it asks again then.

A person's order runs in real minutes. A test user's order runs fast, one promised minute in four seconds, so a grader can see it arrive. It can be cancelled for 75 seconds. `FAST_DELIVERY=1` does the same for everyone on a development machine.

## Who may open what

Four kinds of key exist, and none of them works in another's place.

| Key | Where it lives | Opens |
| --- | --- | --- |
| Browser login | A cookie that scripts cannot read, plus a signing key locked in that browser | The web app, for one person |
| App connection | An access token for one hour, and a refresh token that changes at every use | `/mcp`, for one person, for 90 days at most |
| App token | The `Authorization` header | `/mcp` and `/api/v1`, for one person |
| Group link | The address of the link | One shared cart, for six hours |

- **The person always comes from the key, never from the request.** Every query for an order, bill, cart or chat also asks for its owner, so another person's id gives the same "not found" as an id that does not exist.
- **A copied login does not travel.** The browser makes a P-256 key that cannot be exported, and signs the method, path and time of every request (`src/server/device.ts`). The first use ties the login to that key. The same cookie from another browser is refused. No link contains a login. A browser login sent as a bearer token is refused, and so is an app token sent as a cookie.
- **Cookie requests must come from Twiggy's own pages.** `assertOwnPage` checks the browser's `Sec-Fetch-Site` header, on top of the cookie's own rule and the origin check.
- **An app signs in without seeing a password.** `/mcp` answers `401` with the address of its metadata. The app registers, opens `/oauth/authorize` with PKCE, and the person logs in and says yes on `/connect`, which names the app and says that its name is unchecked. Return addresses must match what was registered, and only `https`, this computer, Cursor and Claude are allowed. A code works once, for five minutes, because Antigravity asks the person to copy it by hand. A refresh token used twice ends the whole connection, except for a 30-second grace for a lost answer.
- **An app cannot change the profile.** `update_profile` stores a question. The person sees the old and the new value next to each other and presses Apply, for all lines or for some, within 10 minutes. An app could claim that the person agreed, and this press is the proof. While the question waits, the cart in use already follows a stricter diet, allergy or kitchen, because someone who just said "I am allergic to egg" may order before they open the page. Any answer takes that back from the cart, and the profile alone decides from then on.
- **An app cannot place or cancel an order by itself.** This is the second step after the login, for every key except a browser login and a test token. A kind of key added later has to ask as well. `place_order` and `cancel_order` store a question in `approvals` and return a link that holds no secret. The person answers on our page, with a request signed by that browser's key. The bill on the page is the stored one, and it is checked against the cart again when they press. A bill above ₹2,000 or over budget needs two presses. An answer is taken once, so of ten presses one counts.
- **A passkey signs one bill.** The challenge is a hash of the question's id, so a signature for one order is worth nothing for another. The server checks the site, the exact origin, that the device unlocked for it, the signature and the counter, with `node:crypto` and no extra package. A second passkey, a removal and switching off "every order" need an existing passkey. Someone who lost theirs can remove it with their login alone, but that takes a day, and using the passkey in that time stops it. Cancelling needs the press and no passkey, because time is short and nothing is bought. `tests/passkeys.test.ts` tries forged ones.
- **An app cannot wear the person down.** One question is open at a time, a repeat of the same call does not make a new one, three refusals in an hour stop that app, and 20 questions an hour is the most for one person.
- **What an approval does not stop:** an AI that controls the person's own logged-in browser could press the button there. The tool text tells it not to, which is a request and not a lock. The passkey closes that for orders from apps, because the fingerprint, face or PIN prompt belongs to the device and not to the page. Two gaps stay. The first passkey is trusted when it is made, so an AI that already controls the browser could make its own before the person has one. And in the web chat a plain "yes" orders, unless the person asks for the passkey on every order in their profile.
- **Friends in a group order hold a secret in their browser.** The cart stores only its hash, next to each dish they add, so one friend cannot change another's dishes.
- **Losing a login can be undone.** Changing the password ends every other browser and app token. "Log out everywhere else" does the same without a new password. Deleting an account with a password asks for that password, and wrong guesses count as login guesses.
- **What this does not stop:** malware on the device, someone holding it unlocked, or a hostile script inside the page. The signature does not cover the body, so a complete request copied within two minutes could be repeated. Safari may delete the key after seven unused days, and the person then logs in again.
- `tests/security.test.ts` tries the attacks. `tests/access.test.ts` reads the route folder. A new route must refuse a missing, forged or foreign login, or be on the public list with a reason.

## Staying up

One app and one database, on purpose. Splitting this into services, or adding a queue and a cache, would add network hops and places to fail without solving a problem it has today. Instances keep no state that matters, so Vercel can add or drop them at any time.

### Limits

All of them are in `src/server/limits.ts`. Each is a sliding window counted in one atomic Postgres statement, so every instance sees the same number. A refusal carries `Retry-After`, and waiting that long always works. A refused caller is remembered in memory until then, so a flood stops at the instance and does not reach the database.

| Limit | Counts | Most |
| --- | --- | --- |
| `/mcp` and `/api/v1` | person | 600 a minute |
| Reading pages, changing things | person | 240 and 60 a minute |
| Messages to Genie | person | 30 a minute, 400 a day |
| Voice | person | 12 a minute, 150 a day |
| New chats | person | 30 a minute, 300 a day |
| Share links, MCP tokens | person | 20 an hour, 10 an hour |
| Changes an app asks for, invitation codes tried | person | 30 an hour, 20 an hour |
| App sign-in calls | network | 3,000 a minute, because Claude calls from a few servers for everyone |
| Area search | network, everyone | 120 a minute, 240 a minute |
| Password guesses | email and network | 10 in 5 minutes |
| Password guesses | email | 100 an hour |
| Password guesses and returns from Google | network | 60 in 5 minutes |
| Guesses at the current password, when changing it | person | 10 in 5 minutes |
| New accounts, with a password or Google | network | 200 an hour |
| `/api/eval/token` | network | 300 a minute, 5,000 a day |
| Pages that need no login | network | 240 a minute |
| Messages that need Gemini | network | 60 a minute, 1,500 a day |
| Messages that need Gemini | guest | 15 a minute, 150 a day |
| Messages that need Gemini | all guests together | 60 a minute, 1,500 a day |
| Messages that need Gemini | everyone together | 120 a minute, 3,000 a day |
| Download my data | person | 10 an hour |
| Messages waiting for Gemini | server | 40 at once |

- Past a Gemini limit nothing breaks: Genie answers by plain search, and ordering still works. Guests share one part of the AI because a new guest costs an attacker nothing. The rest stays for people with an account.
- `/mcp`, `/api/v1` and `/api/eval/token` never use Gemini, so none of the Gemini limits touch them.

- Many phones in India share one address, so the network limits are wide and most limits count the person. An IPv6 home counts as one network. Addresses are stored only as hashes.
- Wrong bearer tokens have no limit of their own. A token holds 256 random bits, so guessing is hopeless, and blocking the network would lock out the neighbours. A token of the wrong shape never reaches the database. Raw floods are left to Vercel's automatic DDoS mitigation, which acts before this code runs. If one gets through, Attack Challenge Mode in the Vercel dashboard makes every browser prove itself first. It is a last resort here, because MCP clients cannot answer that challenge.

### Few trips to the database

Functions and the database share a region (Singapore), but each trip still costs a millisecond or more, and an order used to need 13 of them.

- **Queries that do not depend on each other are sent together** over one connection (`together` in `src/server/db/client.ts`). It uses the driver's pipeline mode, and Postgres still runs them one after the other.
- **A transaction sends BEGIN with its first query and COMMIT with its last writes** (`atomic`). If a write fails, that COMMIT rolls back. Placing an order takes two trips after sign-in: lock and check, then write. Locks are still taken in the same order.
- **Sign-in and the rate limit are one trip** (`admit`). The limit finds the person by the same token, so a wrong token counts for nobody.
- **The browser asks once.** Starting a chat or logging in answers with the whole first screen. Your own menu is fetched when the pointer reaches its tab. A visitor's menu, `/api/menu/<city>`, is the same for everybody, so it is built ahead of time, refreshed every 15 minutes and served without touching the database.

### When something goes wrong

| Failure | What happens |
| --- | --- |
| Gemini slow, over quota or down | Next model, then Groq, then plain search. Ordering never needs a model. |
| Area search down | The city centres are offered instead, so an address can still be saved. |
| Database connection drops | Sign-in, orders, cancellations and new chats are tried up to three times in all. |
| Connection drops while an order is saved | The confirmation id works once, so the retry finds the first order and does not place another. |
| Database slow or a row is stuck | The database gives up after 4 s for a lock and 8 s for a query, the app after 10 s. The caller gets `503` with `Retry-After`, or `UNAVAILABLE` from a tool. |
| Two messages in one chat at once | The chat is held for the first one, on every instance. The second gets `409`. The hold ends by itself after 60 s if a server dies. |
| Browser closes during an order | The turn still finishes on the server. |
| Body too large | Reading stops at the limit, whatever length the caller claimed. |
| Unknown error | A short answer with a request id. The cause is in the log under the same id. |

Every answer carries `X-Request-Id`. Logs are one JSON line per event, only for what was slow, limited or broken. They never hold query values, message text, addresses or tokens. `/api/health` asks the database and answers `503` if it does not reply. `/api/health?ai` also reports whether Google accepts the AI key, which should be checked after every deployment: without a working key Genie still answers, but only with its plain search.

At 21:30 UTC, `/api/cron/sweep` deletes expired limits, tokens, unused confirmations, test users older than three days, traces older than 30 days, and guests whose visit has ended and who never ordered. It works in small batches and stops after 40 s.

### What to change as it grows

| When | Then |
| --- | --- |
| Limit counting is a visible share of database load | Move `limits.ts` to Redis. Sign-in then waits for two services instead of one. |
| Open order pages are a visible share of database load | Push status through a hosted channel instead of asking. |
| Restaurants change prices during the day | Move the catalogue from memory to tables, with a version number that empties each instance's copy. |
| Real money and real kitchens | Add an outbox table, written in the order's transaction, and a worker that calls the kitchen and the payment provider from it. |
| One region is too far or too fragile | Neon read replicas for browsing first. Orders stay in one region. |

## Trade-offs

- **Assumption: no delivery fee or tax.** The dataset has none, so the menu price is the sum of dish prices.
- **Offers are ours.** The dataset has none. One offer per order keeps the bill easy to check, at the cost of never combining two.
- **No kitchen in the dataset is fully vegetarian.** The choice exists and is enforced, but finds nothing today, and the app says so.
- **Delivery time is a good average, not live traffic.** `prep_minutes` plus the ride, at the city's usual speed for that hour (TomTom Traffic Index, 2025). The road factor and the scooter factor are our estimates. Live traffic needs a paid service.
- **An invitation pays only for a new Google account with a delivered order.** That costs a cheat more than a free account does, but Google accounts can be made in bulk, so 10 coupons in 30 days is the real bound.
- **`is_open` decides if a kitchen takes orders.** `open_hours` is only displayed.
- **Allergens come from the dataset plus a check on the dish name.** Genie never says that a dish is safe.
- **A guest can look, but not order.** `assertMember` stands in `placeOrder` itself, so the website, the API and MCP all refuse with `LOGIN_NEEDED`. Every route for past orders, invoices, the week plan, app tokens and incognito chats checks it too. A guest login lasts 12 hours and its cookie ends with the browser. Test tokens count as accounts, so they order as before.
- **Logging in brings one chat along.** The open chat and its cart move to the account in one transaction, which locks both people in the same order. Bills shown before are deleted, because the account may have other food rules, another address or other rewards.
- **A guest becomes an account in place.** Signing up fills in the same row in `users`, only if it has no email yet, so two sign-ups at once cannot both win. Every earlier login of the guest ends. The cart version rises, because the address changed, so a bill shown before cannot be placed. With Google no address changes, so an open bill stays good.
- **Google's id decides who someone is, not the email.** An email can change hands, and nobody has proved that they own the address of a password account. If a Google login brings the email of an older password account, the two are joined only when Google runs that mailbox (Gmail or Workspace). The old password and every old login then end, so a stranger who signed up with your email first is locked out. For any other mailbox the person must use the password.
- **The trip to Google leaves nothing in the database.** The nonce, the PKCE verifier, the browser's public key and the app that waits travel encrypted inside Google's own `state` for up to twenty minutes, so no cookie can get lost and two tabs cannot disturb each other. Google's answer logs nobody in by itself: the page gets the code after the `#`, which no server sees, and must sign it with the key of the browser that left. A copied link therefore opens nothing. The token is read straight from Google over TLS, so its issuer, audience, expiry, nonce and verified email are checked, but not its signature, which is what Google's documentation asks for in this case.
- **Guests on a shared link follow their own diet, plus the host's allergies.** The host pays and confirms.
- **Input patterns are a cheap first filter, not the defence.** The defence is what the model is unable to do.
- **Free tier.** Neon sleeps after five idle minutes, so the first request after a pause is slower. Google may use free-tier prompts to improve its products, so Genie never sends names, emails or addresses. What users type is sent, and so is a voice recording. Live speech is limited to 20 replies a day for the whole site, so the fixed sentences are recorded and the device reads the rest.
