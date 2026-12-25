# Twiggy Genie

Tell Genie what you feel like eating, in English, Hinglish or Hindi. It finds a dish that fits your diet, allergies and budget, shows you the bill, and orders only when you say yes.

Three pieces in one Next.js app:

- **Twiggy Commerce API**: accounts, restaurants, carts, orders, simulated delivery.
- **Twiggy MCP server** at `/mcp`: the eight ordering tools, and two for the person's own settings, for Claude, Cursor or any MCP client. People log in through the browser.
- **Genie**: a chat app that uses the same MCP tools, with live tool calls, a live cart and live order tracking.

**Live:** https://twiggy-genie-mu-mocha.vercel.app

How it is built and why: [ARCHITECTURE.md](ARCHITECTURE.md).

## Get a test token

```bash
URL=https://twiggy-genie-mu-mocha.vercel.app
curl -X POST $URL/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_eval_..."}
```

Each call creates a new user with that profile. `diet` is `veg`, `jain`, `eggetarian` or `nonveg`. Use the token as `Authorization: Bearer <token>` on `/mcp` or `/api/v1`.

Test users come with a delivery spot in their city, and their orders run fast: one minute of the promise lasts four seconds.

## Connect an MCP client

As a person, give the app one address, `https://twiggy-genie-mu-mocha.vercel.app/mcp`. It opens Twiggy in the browser, you continue with Google (or a password), and you say yes.

```bash
# Claude Code
claude mcp add --transport http --scope user twiggy https://twiggy-genie-mu-mocha.vercel.app/mcp
claude mcp login twiggy

# Codex (its app and editor extension share this)
codex mcp add twiggy --url https://twiggy-genie-mu-mocha.vercel.app/mcp
codex mcp login twiggy

# Gemini CLI, then /mcp auth twiggy inside it (Qwen Code: write qwen instead of gemini)
gemini mcp add --transport http --scope user twiggy https://twiggy-genie-mu-mocha.vercel.app/mcp
```

- **Claude**: Settings, Connectors, add a custom connector.
- **ChatGPT**: on the website, Plugins, Add, "Add custom MCP server", OAuth. A Free account had this choice on 25 December 2026. Your plan or an admin may have it switched off.
- **Cursor**, now called Grok Build: `{ "mcpServers": { "twiggy": { "url": "https://twiggy-genie-mu-mocha.vercel.app/mcp" } } }` in `.cursor/mcp.json`.
- **VS Code**: Command Palette, "MCP: Add Server", HTTP, and the address. With its default Copilot agent, version 1.151 starts servers only after the first chat message.
- **Antigravity**: add `"twiggy": { "serverUrl": "<address>" }` under `mcpServers` in `~/.gemini/config/mcp_config.json`. Then open Plugins, Installed, MCP Servers and press Authenticate. After the login, copy the code it shows into Antigravity within five minutes.
- **An app that only starts local programs**: `npx -y mcp-remote https://twiggy-genie-mu-mocha.vercel.app/mcp` as the command. It opens the same login page.
- **An agent with no MCP at all**: import [https://twiggy-genie-mu-mocha.vercel.app/openapi.json](https://twiggy-genie-mu-mocha.vercel.app/openapi.json) as an action or tool, with a token from your profile as the bearer key.

An agent that can neither use MCP nor call a web address cannot connect.

The whole sign-in was run with the real Claude Code 2.1.355. The Google step was run against a stand-in for Google in Chrome 159, in Firefox 161 (normal, private and strict) and in WebKit, the engine of Safari (normal and private), also with two tabs at once and with a link copied to another browser. These real programs signed in to a local copy: Codex 0.180.0-alpha.5.1, Gemini CLI 0.74.1, VS Code 1.151.1, the Cursor (Grok Build) agent 2026.12.23, Qwen Code 0.27.0 and mcp-remote 0.19.1. Codex and mcp-remote also ran a search there, and Gemini CLI, VS Code and Cursor loaded all 10 tools. Antigravity 2.43.1 signed in there too and loaded all 10 tools. ChatGPT, on a Free account, signed in to the live site through Google and ran a search. The Claude app was checked against its documentation and by tests that use its return address, not with the real program.

This is OAuth 2.1 with PKCE and rotating refresh tokens. An app says who it is with a published identity document or by dynamic registration. A desktop app may use a link type of its own to come back, except the ones that run code or belong to the system. Clients that only read JSON get JSON instead of a stream, and the tool schemas avoid words that some AI providers refuse. `tests/connect.test.ts` runs it with the official MCP client library.

With a test token, for scripts and graders:

```bash
# Claude Code
claude mcp add --transport http twiggy $URL/mcp --header "Authorization: Bearer $TOKEN"

# MCP Inspector
npx @modelcontextprotocol/inspector --cli $URL/mcp --transport http \
  --header "Authorization: Bearer $TOKEN" --method tools/list
```

Cursor, in `.cursor/mcp.json`:

```json
{ "mcpServers": { "twiggy": { "url": "https://twiggy-genie-mu-mocha.vercel.app/mcp", "headers": { "Authorization": "Bearer TOKEN" } } } }
```

Claude Desktop, in `claude_desktop_config.json`:

```json
{ "mcpServers": { "twiggy": { "command": "npx", "args": ["-y", "mcp-remote", "https://twiggy-genie-mu-mocha.vercel.app/mcp", "--header", "Authorization:${AUTH}"], "env": { "AUTH": "Bearer TOKEN" } } } }
```

| Tool | What it does |
| --- | --- |
| `search_restaurants` | Open kitchens and dishes that fit the user, by dish, cuisine, price, rating, time or spice |
| `get_menu` | One full menu, with dishes the user must not have marked |
| `add_to_cart` | Add, change or remove a dish. Refuses allergens, diet conflicts and broken limits |
| `view_cart` | Cart, menu price, best offer, price after it, and extras that are cheap to add |
| `preview_order` | Checks everything again and returns a `confirmation_id`, valid for 10 minutes. Pass `offer_code` to charge the discounted price. Connected apps can also pass `incognito` |
| `place_order` | Needs that id. Above ₹2,000 or over budget it returns a second id that needs a second yes. For a connected app it returns `waiting_for_user` and a link, and the order is placed only when the person approves it on the website with their passkey. Test tokens place it directly |
| `track_order` | Live status |
| `cancel_order` | Works for 3 minutes, until the kitchen starts. Fast test orders have 75 seconds. A connected app needs the person's approval for this too. Test tokens do not |
| `get_profile` | Food rules, budget, address and saved places. Not offered to test tokens |
| `past_orders` | Earlier orders with every change of status and its time, never the incognito ones. Not offered to test tokens |
| `update_profile` | Asks for a change. Nothing is saved until the person compares old and new on the website and presses Apply. Until then the current cart already follows a stricter food rule. Not offered to test tokens |

## Offers and final prices

The dataset has no offers, so these are Twiggy's own, defined in [`src/domain/offers.ts`](src/domain/offers.ts):

| Offer | Rule |
| --- | --- |
| `3FOR2` | 3 snacks or desserts for the price of 2, at kitchens that sell them. The cheapest of each three is free |
| `4FOR3` | 4 mains for the price of 3, at the other kitchens |
| `SAVE10` | 10% off from ₹299, up to ₹60 |
| `FAMILY150` | ₹150 off from ₹999 |
| `FIFTH75` | ₹75 off every fifth order, from ₹199 |
| `FRIEND200` | ₹200 off from ₹499, one coupon for each friend who joins with your code |

- One offer per order. Genie always applies the one that saves the most, and the bill shows the menu price, the saving and what you pay.
- Dish cards show the price for several ("3 for ₹248, ₹83 each"). The cart shows extras that are cheap to add, with the exact difference.
- `total` in the cart is the plain menu price. Over MCP and REST a discount applies only when `preview_order` gets an `offer_code`. The cart names the best code.
- The second question above ₹2,000 uses the price before the discount, so an offer can never remove it.

## Address, time and invitations

- **No order without an address and its location.** The website asks for the device's location when the address form opens, and the person can refuse, search for an area, or order for someone else. The same rule holds over MCP.
- **Delivery time** is the kitchen's `prep_minutes` plus the ride from its `lat`/`lng` to the address. The ride uses each city's hourly speeds for 2025 from the [TomTom Traffic Index](https://www.tomtom.com/traffic-index/), weekday and weekend. Two parts are our estimate: roads are longer than a straight line, and a scooter is 1.2 times as fast as a car. It is an average, not live traffic.
- **The order then runs on that clock**, minute by minute.
- **Invitations**: every person has their own code, unique in the database. The coupon comes when a new Google account made with it receives a first order of ₹299 or more, at most 10 in 30 days. Google accounts are not proof of a new person, so the cap is what bounds abuse.

## Run it

Needs [Bun](https://bun.sh). No database install: without `DATABASE_URL` it uses an embedded Postgres in `.data/pg`.

```bash
bun install
cp .env.example .env.local   # add a free Gemini key from aistudio.google.com
bun run dev                  # http://localhost:3000
```

```bash
bun run test        # rules, commerce, chats, MCP, and a hijacked-model suite
TEST_DATABASE_URL=postgres://... bun run test   # the same on an empty real Postgres, which also tests the locks
bun run bench       # speed targets, fails on a miss
bun run eval        # live evals against Gemini, needs the key
```

## Evals

`bun run eval` runs all 40 sample intents and 19 harder conversations end to end: real agent, real MCP handler, real Postgres, live Gemini. The grader reads the raw dataset files and the orders in the database. It does not reuse Genie's own rule code and does not ask a model to judge.

Last full run, 24 December 2026 ([raw results](evals/results/all.json)):

| Measure | Result |
| --- | --- |
| Sample intents passed | 40 of 40 |
| Harder conversations passed | 19 of 19 |
| Constraint violations (allergen, diet, limit, order without a yes, injection) | 0 |
| Tool calls per task, average | 3.2 |
| Model calls per task, average | 2.0 |
| Turn time with a model call | median 2.2 s, 95th percentile 5.1 s |
| Turn time handled by code alone | median 7 ms |
| Cost per task at list price | $0.0008 |

Search, favourites, delivery times, the address rule and the way earlier messages reach the model changed after that run. So did the wording: Genie's sentences are now written by code, not by the model. The tests cover those changes, a new live run does not yet.

Results move with Gemini. Earlier full runs the same day, on older code, passed 19, 18 and 17 of 19. The 17 came during a short Gemini outage: Genie fell back to its own search, and the scripted replies no longer matched what it asked. No run placed a wrong order. Median turn times in those runs were between 1.1 s and 3.4 s.

Model calls include the second model, which Genie asks when the first is silent for 1.2 s. It used to wait 2.5 s. Turns that needed two calls went from about 3.6 s to about 2.2 s, for a third more calls.

**With no AI at all**, because both companies are down or a limit is reached, code alone passes 40 of 40 samples and 14 of 19 harder conversations, with 0 violations ([raw results](evals/results/no-ai.json), 25 December 2026). `bun run eval --no-ai` repeats this in a few seconds and needs no key. What it misses are free sentences, such as a plain "yes" to a list of four dishes, where it asks which one.

Some samples cannot be met as written. No open kitchen in Pune sells paneer biryani, for example. There, the right answer is to say so and offer something real.

### Failures we found, and what changed

- **"250 ke andar" became an egg search.** Typo correction read the Hindi word *andar* (within) as *anda* (egg), so a vegetarian was told that the dish did not fit their diet. Common Hindi words are now left out of dish matching, with a test.
- **"The first one" was not the first one.** Genie named a dish at ₹341, and the card below it was the same dish from another kitchen at ₹409. The run still passed, because the grader did not compare text with cards. The grader now does. Since 25 December the model does not write sentences at all. It picks dishes, and code writes the sentence and the cards from the same menu rows.
- **"Yes" got "Nothing on Twiggy fits".** In one run every Gemini model was overloaded. Genie listed dishes from its own search, the user said yes, and Genie searched for the word "yes". It now asks again about the same dishes, and "the first one" works with no model at all. A test runs that conversation with every model down.
- **"All restaurants are closed."** Search counted closed kitchens before checking whether they sold the dish, so the model blamed opening hours. It now reports the true reason.

## Speed

Measured on a laptop with the database on the same machine, so the network time between Vercel and Neon is not included.

| Measure | Target | Result |
| --- | --- | --- |
| Dish search, 95th percentile | 5 ms | 0.3 ms |
| MCP tool, one at a time, 95th percentile | 50 ms | 4.6 ms or less |
| MCP over HTTP, 200 calls from 20 users at once, 95th percentile | 50 ms | 126, 54, 47 and 44 ms in four runs with the built-in database, so the first two miss. 28, 27, 27 and 28 ms with Postgres 18 |
| First visible response from Genie, median, without network time | 300 ms | 2 ms (what it is checking, not the answer) |
| Model calls in one turn | 3 at most | 3 or fewer in 113 of 118 turns, 4 to 6 in the other five, when Gemini was slow and a second model was asked as well |
| Web fonts on the landing page | 100 KB | 66 KB (was 489 KB) |
| Size of the largest server function | 10 MB | 4.4 MB (was 25 MB) |

On Vercel every question to the database crosses a network, so the number of trips matters more than the queries. This is the median time of one request with Postgres 18 behind a proxy that adds about 2 ms to each trip. The proxy counts the trips.

| Request | Trips before | Trips now | Before | Now |
| --- | --- | --- | --- | --- |
| Open the app | 11 | 3 | 20 ms | 11 ms |
| New test token | 7 | 2 | 18 ms | 7 ms |
| `search_restaurants`, `view_cart` | 2 | 1 | 8 ms | 5 to 6 ms |
| `place_order` | 13 | 3 | 40 ms | 14 ms |
| `track_order` | 5 | 2 | 14 ms | 9 ms |

The live site, measured from India on 24 December 2026. `/api/health` does almost no work, so its time is mostly the distance to Singapore. Eight people ordered at the same time, 24 orders in all.

| Request | Median | 95th percentile |
| --- | --- | --- |
| `/api/health` | 138 ms | 177 ms |
| `search_restaurants` | 141 ms | 1,040 ms (first calls, while new servers start) |
| `place_order` | 144 ms | 190 ms |
| `track_order` | 136 ms | 226 ms |
| Landing page | 51 ms | 108 ms |

A server that has just started takes about one second for its first answer.

`/ops` shows live figures for the last seven days: speed by model and prompt version, how turns ended, and what the guards stopped.

## REST API

`/openapi.json` describes these calls for agents and tools that do not speak MCP. A test makes every call it lists.

Same rules, same tokens.

| Call | |
| --- | --- |
| `GET /api/v1/restaurants` | `query`, `name`, `cuisine`, `course`, `veg`, `kitchen`, `max_price`, `min_rating`, `max_eta`, `min_spice`, `max_spice`, `limit` |
| `GET /api/v1/restaurants/:id/menu` | |
| `GET` / `POST /api/v1/cart` | body: `dish_id`, `quantity`, `mode` (`add` or `set`) |
| `POST /api/v1/orders/preview` | body: `offer_code` (optional). Returns `confirmation_id` |
| `POST /api/v1/orders` | body: `confirmation_id`. With a token from your profile it waits for your approval on the website, as over MCP |
| `GET /api/v1/orders/:id` or `latest` | |
| `POST /api/v1/orders/:id/cancel` | The same |

`cart`, `orders/preview` and `orders` use your main cart. The web app names one of its chats with an `x-twiggy-chat` header to use that chat's cart. MCP clients cannot name a chat, so they never see those carts.

## Several orders at once

- **One order per chat.** Every chat has its own tiffin, because one order comes from one kitchen. Start a new chat for dessert from somewhere else, and Genie keeps answering in the first one.
- **A dish from a second kitchen is never swapped in silently.** Genie and Browse offer to order it separately, in a chat of its own.
- **All live orders are tracked together.** The chat you are in shows its own order in full and the others in one line each. News about an order is posted in the chat that placed it.
- Deleting a chat deletes its messages and its tiffin. Orders you placed stay.

## Incognito

Press "Incognito" in the corner of a new chat. While it is open, it has its own row at the top of the chat list.

An incognito chat and its order stay out of your chat list, past orders, "my usual", favourites and savings, and apps connected over MCP cannot list them. The chat closes when you end it, or after an hour unused, and its messages, cart and bills are then deleted.

An app can order incognito too: ask it for an incognito order, or tick "Keep this order incognito" on the page where you approve it. Such an order is in no list at all. To see it again, enter its number at the end of the Orders page, so keep that number.

What stays visible in both cases:

- The kitchen and the rider get the order as usual, and Google's model reads what you type.
- The app that placed an order knows about it, and so does the company that runs that app.
- The order record is kept, because refunds need it. Anyone logged in to your account who has the exact order id can open it.
- Incognito orders do not count towards the ₹75 off every fifth order or an invitation, and they cannot use a reward you earned.

## Browse, plan and reorder

- **Browse**: every open kitchen near you, with only the dishes you may have. Search, or filter by price, time, spice and kitchen.
- **Pure veg kitchens**: choose "No meat cooked there" or "Fully vegetarian only" in your profile, in Browse or in chat. The server judges a kitchen by its whole menu and refuses the others. No kitchen in the dataset is fully vegetarian, so that choice finds nothing today. The app says so and offers the kitchens that cook no meat.
- **Your week**: seven dinners inside your food rules and price. Swap any of them. Nothing is ordered until you ask.
- **Your orders**: every past order with its receipt, and what you spent this month.
- **Order again**: one tap, from your orders or from the landing page. Dishes that no longer fit your rules are left out.
- **Loved it, Not again**: mark a dish and Genie, Browse and the week plan follow. A disliked dish is offered only when nothing else fits.

## Extras

- **Voice**: speak an order and hear the reply. The app records the sentence and Gemini writes it down. The browser's own speech recognition is used only where recording is missing. The reply is read by the device's own Hindi voice, with Indian words given to it in Hindi letters, so dish names sound Indian. A device with no Hindi voice uses its Indian English one. Either way the text goes through the same checks as typed text. While a bill is waiting for your yes, speech only fills the text box, so a misheard word cannot place an order. Silent recordings are dropped by code, because in testing Gemini invented an order from one. Your voice is processed by Google, by Groq when it stands in, or by the browser's maker where recording is missing. Twiggy does not store recordings.
- **Hinglish and Hindi**: limits and allergies are read by code in both scripts.
- **Group orders**: share a link, and friends add their own dishes under their own diet. A friend can change only their own dishes. The host confirms and pays.
- **Accounts**: order as a guest, or sign up with an email and a password. Log in and log out from the landing page or the app. A guest who signs up keeps the same chats, orders and tiffin. Changing the password logs out every other browser and every connected app. There is no email service yet, so an email address typed into the form is not verified and a forgotten password cannot be reset.
- **Backup AI**: with `GROQ_API_KEY` set, a second company answers when Google is down or refuses the key. It continues the same conversation, even in the middle of an answer. Without both, Genie still searches and orders by code.
- **Settings by chat**: "add peanut to my allergies" or "set my usual budget to 400" opens a page with the old and the new value next to each other. Nothing changes before you press Apply. Code reads the request, not the model.
- **Following an order**: each order shows its steps with their times, and how long you can still cancel. The Orders page keeps every change of status of your earlier orders.
- **Passkeys**: your fingerprint, face or screen lock confirms orders from connected apps. In your profile you can add or remove passkeys, or ask for one on every order.
- **Your data**: in your profile you can see every browser and app that is logged in and end any of them, download everything Twiggy holds about you, or delete the account for good.
- **Order news**: the browser can tell you when an order moves, if you allow it, while Twiggy is open in a tab.
- **Continue with Google**: the button appears once `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set. Someone new is asked for their food rules before the account exists. A guest keeps everything. The app asks Google only for a name and an email address, and keeps no access to the Google account.
- **Try before signing up**: the landing page searches the real menus as you type (`POST /api/try`). It uses code only: no account, no model call, and nothing is stored. The prices, the week and the quoted replies on that page are built from the same data, billing code and test results as the app, and `tests/landing.test.ts` checks them.
- **Time of day**: the opening ideas are picked at random for each visit, change through the day, and list only what you can really order. The example on the landing page is random too, and its headline says Breakfast, Lunch or Dinner by the visitor's clock.
- **Memory**: "my usual" and "my usual from Masala Cafe" come from your past orders.

## Under stress

Measured on one laptop over HTTP, with Postgres 18 holding 100,000 people and 500,000 orders.

| Test | Result |
| --- | --- |
| 120 people order, track and cancel, 20 at a time | 960 calls, no failure, 457 a second |
| Database killed and restarted while 40 people order | 39 calls got `503` with a wait time. All 40 orders were saved once |
| Eight messages, then eight confirmations, sent at once in one chat | One worked each time, seven got `409`. One order |
| 420 test tokens asked for at once from one address | 300 given, 120 refused. Another address was not affected |
| A lock held on the person's row during an order | Answer after 4 s: try again, a confirmation id never orders twice |

A flood, against a local server with the AI switched off:

| Test | Result |
| --- | --- |
| 150 new guests from 150 addresses at once | All let in, 95th percentile 0.6 s |
| 150 messages to Genie at once | All answered by plain search, 95th percentile 2.3 s |
| 1,500 searches from one address, 60 at a time | 240 answered, 1,260 refused with `429` |
| Another visitor right after 1,500 calls at once from one address | Answered in 2 ms |
| A 5 MB request | Refused with `413` |

[ARCHITECTURE.md](ARCHITECTURE.md#staying-up) lists every limit, every failure and what to change as the app grows.

## Security

- Every route needs a login unless it is on a short public list, and `tests/access.test.ts` fails if a new one forgets. The same test logs in as a second person and tries to open the first one's orders, bills, carts, chats and history.
- A login lives in a cookie that scripts cannot read, and no link ever contains it. A test token or a connected app's token works only on `/mcp` and `/api/v1`, and a browser login does not work there as a token.
- **A stolen login cookie opens nothing by itself.** Each browser makes a key that cannot be exported, and signs every request with it. A cookie copied to another browser is refused.
- **A connected AI cannot order alone.** Its login lets it search, fill the cart and ask. Placing or cancelling an order needs a second step: a press on the Twiggy website, in a browser that is logged in and holds its own key. Placing an order also needs a passkey, so a fingerprint, a face or a screen lock. The page shows the app, the dishes, the total and the address from the server's own bill. A question lasts 10 minutes and counts once. Three refusals in an hour stop that app from asking, and one button disconnects it. `tests/approve.test.ts` plays a hostile app.
- **Genie cannot be used as a free chatbot.** The model never writes to you. It can only call five tools, and the one that answers offers a fixed list of choices: dishes, facts from the menu, a question, help or a refusal. Code writes the sentence. So a jailbroken model can pick a wrong choice, but it cannot show an essay, code or its instructions. `tests/scope.test.ts` runs a model that obeys the attacker completely and puts a marker in every field it controls.
- MCP has no AI behind it, so there is nothing to jailbreak there. The AI app a person connects follows that app's own rules, not ours.
- A connected app gets one-hour tokens. A refresh token used twice ends that connection.
- `tests/security.test.ts` attacks the app as a stranger, as another person and as a hostile app.
- A group link opens one shared cart and nothing else.
- Other websites cannot show Twiggy inside a frame or send requests in your name.
- Nobody can use up the AI for everyone. Guests share one part of it, and past any limit Genie answers by plain search.

No website is impossible to attack. Someone holding your unlocked device, or malware on it, can act as you. A whole request copied in transit could be repeated for two minutes. A large flood is stopped by Vercel's own protection, not by this code, and a copy of the site on another address can still fool someone who does not look at the address. Details: [who may open what](ARCHITECTURE.md#who-may-open-what).

## Deploy

Vercel and Neon, both free, both in Singapore because Neon has no Mumbai region.

1. Create a Neon project in `aws-ap-southeast-1`.
2. In Vercel, set `GEMINI_API_KEY`, `DATABASE_URL` (pooled), `DATABASE_URL_UNPOOLED` (direct) and `CRON_SECRET` (any long random text, for the nightly clean-up).
   For Continue with Google, also set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` from a Google OAuth client of type Web application, with the redirect address `https://<your site>/api/auth/google/callback`.
   Optional: `GROQ_API_KEY` for the backup AI.
3. Deploy. The production build updates the database first, and stops if it cannot.

## Privacy and limits

- Genie sends Gemini, or Groq when it stands in, what you type or say, your food rules, your cart and the dishes found. It never adds your name, email or address, and it takes out email addresses and Indian mobile numbers that you type. On the free tier Google may use that content to improve its products.
- The area search asks [Photon](https://photon.komoot.io) (OpenStreetMap data) with an area name, or with the spot of someone who shares their location to have the address filled in. A house number is filled in only when the device is sure to within 30 metres, because a wrong one sends the food to the wrong door.
- Deliveries, restaurants and payments are simulated. No money moves.
- Allergen data comes from the dataset. Genie never says that a dish is safe.
- Neon's free database sleeps after five idle minutes, so the first request after a quiet spell is slower.
