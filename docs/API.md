# Every endpoint

The address is `https://twiggy-genie-mu-mocha.vercel.app`. Send the token as `Authorization: Bearer <token>`.

## Test token

`POST /api/eval/token` makes a new user and returns `{"token": "twg_eval_..."}`. It works on `/mcp` and `/api/v1`.

```json
{ "diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500 }
```

`diet` is `veg`, `jain`, `eggetarian` or `nonveg`. A test user has a delivery address, sees exactly the eight tools of the brief, and places and cancels orders with no person involved. One promised minute lasts four seconds.

## MCP tools

`POST /mcp`, Streamable HTTP, JSON-RPC (`tools/list`, `tools/call`). Every tool has a typed input and output.

| Tool | What it does |
| --- | --- |
| `search_restaurants` | Open kitchens and dishes that fit the user, by dish, cuisine, price, rating, time or spice |
| `get_menu` | One full menu, with dishes the user must not have marked |
| `add_to_cart` | Adds, changes or removes a dish. Refuses allergens, diet conflicts and broken limits |
| `view_cart` | Cart, menu price, best offer, price after it, and extras that are cheap to add |
| `preview_order` | Checks everything again and returns a `confirmation_id`, valid for 10 minutes. Pass `offer_code` to charge the discounted price |
| `place_order` | Needs that id. Above ₹2,000 or over budget it returns a second id, which needs a second yes |
| `track_order` | Live status |
| `cancel_order` | Works for 3 minutes, until the kitchen starts. Fast test orders have 75 seconds |

Real accounts get four more. Test tokens do not see them.

| Tool | What it does |
| --- | --- |
| `get_profile` | Food rules, budget, address and saved places |
| `past_orders` | Earlier orders with the time of every stage, never the incognito ones |
| `get_invoices` | Every dish with its price, the discount, the total, and a print link that only the user can open |
| `update_profile` | Asks for a change. Nothing is saved until the person compares old and new on the website and presses Apply |

For a connected app, `place_order` and `cancel_order` return `waiting_for_user` and a link. The person approves on the website. Placing an order also needs their passkey. Connected apps can pass `incognito` to `preview_order`.

## Commerce API

Same rules, same tokens, same tools underneath. `GET /openapi.json` describes these calls, and a test makes every one of them.

| Call | What you can send |
| --- | --- |
| `GET /api/v1/restaurants` | `query`, `name`, `cuisine`, `course`, `veg`, `kitchen`, `max_price`, `min_rating`, `max_eta`, `min_spice`, `max_spice`, `limit` |
| `GET /api/v1/restaurants/:id/menu` | |
| `GET /api/v1/cart` | |
| `POST /api/v1/cart` | `dish_id`, `quantity`, `mode` (`add` or `set`) |
| `POST /api/v1/orders/preview` | `offer_code`, optional. Returns `confirmation_id` |
| `POST /api/v1/orders` | `confirmation_id` |
| `GET /api/v1/orders/:id` | Or `latest` |
| `POST /api/v1/orders/:id/cancel` | |

These calls use your main cart. The website names one of its chats in an `x-twiggy-chat` header to use the cart of that chat.

## Login for AI apps

| Call | Job |
| --- | --- |
| `GET /.well-known/oauth-protected-resource` and `/mcp` below it | Tells an app where to log in |
| `GET /.well-known/oauth-authorization-server` | Lists the login endpoints |
| `POST /oauth/register` | Registers the app |
| `GET /oauth/authorize` | Opens the page where the person says yes, with PKCE |
| `POST /oauth/token` | Swaps the one-time code or a refresh token for access |
| `POST /oauth/revoke` | Ends the connection |

## The website's own calls

They need the login cookie and a signature from the key of that browser. A bearer token does not open them.

| Call | Job |
| --- | --- |
| `POST /api/chat` | One turn with Genie. Streams the tool calls and the answer over SSE |
| `POST /api/voice` | Speech to text, from a WAV recording |
| `POST /api/speak` | Text to speech, only for Genie's last answer |
| `GET /api/orders/live` | Live tracking, pushed over SSE |
| `POST /api/chats`, `DELETE /api/chats/:id` | Open one more chat, or an incognito one, and close it |
| `GET /api/orders`, `GET /api/invoice/:id`, `POST /api/reorder` | Past orders, one invoice, order it again |
| `GET /api/hello`, `GET /api/browse` | The first screen, and your own menu |
| `GET`, `PUT`, `DELETE /api/me`, `GET /api/me/export` | Profile, delete the account, download your data |
| `GET`, `DELETE /api/me/ways`, `DELETE /api/auth/others` | See and end other logins |
| `PUT /api/taste`, `PUT`, `DELETE /api/place` | Tastes and saved addresses |
| `POST /api/change`, `POST /api/approve` | Your yes or no to what a connected app asked for |
| `GET`, `POST /api/passkeys` | Passkeys |
| `GET`, `POST /api/connect` | Say yes to an AI app that wants to connect |
| `POST /api/mcp-token` | A token of your own for `/mcp` |
| `POST`, `DELETE /api/plan` | The week plan |
| `POST`, `DELETE /api/group`, `GET`, `POST /api/group/:token` | The shared cart of a group order. Friends need only the link |
| `GET`, `POST /api/referral` | Invitations |

Open to everyone:

| Call | Job |
| --- | --- |
| `POST /api/auth/guest`, `signup`, `login`, `logout`, `password` | Accounts with a password, and visitors |
| `POST /api/auth/google/start`, `GET .../callback`, `POST .../finish`, `POST /api/auth/google` | Continue with Google |
| `GET /api/menu/:city`, `POST /api/try` | The public menu, and the search on the first page |
| `POST /api/area` | Finds an area for the address |
| `GET /api/health` | Is the app up. With `?ai` it also asks whether the AI keys work |
| `GET /api/cron/sweep` | The nightly clean-up. Only the timer has its secret |
