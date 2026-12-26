# What the app does

![The landing page searches the real menus before you sign up](images/landing.jpg)

## Offers and final prices

The dataset has no offers, so these are Twiggy's own, defined in [`src/domain/offers.ts`](../src/domain/offers.ts):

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

![A placed order, followed step by step](images/tracking.jpg)

## Several orders at once

- **One order per chat.** Every chat has its own tiffin, because one order comes from one kitchen. Start a new chat for dessert from somewhere else, and Genie keeps answering in the first one.
- **Order a whole list at once.** "Ek masala dosa, do idli aur teen vada" is read by code, without an AI call. The kitchen that has the most of it fills this tiffin. The rest is offered as separate orders, one for each kitchen, and a dish that nobody sells is named.
- **A dish from a second kitchen is never swapped in silently.** Genie offers to order it separately, in a chat of its own. The menu page asks whether to empty the tiffin or keep it.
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

## Menu, plan and reorder

![The menu page, where you pick dishes yourself](images/menu.jpg)

- **Menu**: `/menu` is a shopping page of its own, with no chat. It lists every open kitchen near you, with only the dishes you may have. Pick a kind of food, search, sort, or filter by price, time, spice and kitchen, and set the quantity on the dish itself. The bill, the second question above ₹2,000 and the live order open on the same page. They are the same calls and the same rules as in the chat.
- **Menu without an account**: a visitor sees the whole menu of any of the six cities at once. The first dish they add asks what they eat, and only placing the order needs an account.
- **Pure veg kitchens**: choose "No meat cooked there" or "Fully vegetarian only" in your profile, on the menu page or in chat. The server judges a kitchen by its whole menu and refuses the others. No kitchen in the dataset is fully vegetarian, so that choice finds nothing today. The app says so and offers the kitchens that cook no meat.
- **Your week**: seven dinners inside your food rules and price. Swap any of them. Nothing is ordered until you ask.
- **Your orders**: every past order with its receipt, and what you spent this month.
- **Invoices**: open any past order and press "Open invoice" to print it or save it as PDF. Or ask Genie: "show my last invoice", "purane bills dikhao", "invoice from" a kitchen or for an order number. A connected app can read them with `get_invoices`. Only the person who ordered can open an invoice.
- **Order again**: one tap, from your orders or from the landing page. Dishes that no longer fit your rules are left out.
- **Loved it, Not again**: mark a dish and Genie, the menu page and the week plan follow. A disliked dish is offered only when nothing else fits.

## Extras

- **Voice**: speak an order and hear the reply. The app listens for up to a minute, waits 2.5 seconds of quiet before it sends, and listens again if the sentence ends in "and" or "aur". Silence is cut out first, then Gemini writes down every word. The browser's own speech recognition is used only where recording is missing. The reply is spoken by one Indian voice that reads English and Hinglish (`en-in-csagent-1` on Gemini's speech models). The 50 fixed sentences are recorded in advance and play at once. Bills and other changing replies are spoken live, and the sound is streamed. Gemini's free plan allows 10 live requests a day for each of the two speech models, 20 in all for the whole site. After that, or when the model is slow, the device's own Indian English voice reads the reply. A reply that holds your name, email or address is never sent out to be spoken. What you say goes through the same checks as typed text. While a bill is waiting for your yes, speech only fills the text box, so a misheard word cannot place an order. Silent recordings are dropped by code, because in testing Gemini invented an order from one. Your voice is processed by Google, by Groq when it stands in, or by the browser's maker where recording is missing. Twiggy does not store recordings.
- **No dead ends**: when nothing fits a price or a time, Genie shows the dishes that come closest and says which limit they miss. When no kitchen in your city sells a dish, it says so, names the cities that have it and offers dishes like it, all under your food rules. Code does this in a few milliseconds.
- **Old chats open as you left them**: the dishes and invoices of each answer are still there. Dishes that no longer fit your food rules or your city are left out.
- **Hinglish and Hindi**: limits and allergies are read by code in both scripts.
- **Broken English**: "giv me chiken biryni undr 300, alergic to penuts" works like the correct sentence. Code repairs the words it reads, and the chat keeps what you typed. [`spelling.ts`](../src/domain/spelling.ts)
- **Group orders**: share a link, and friends add their own dishes under their own diet. A friend can change only their own dishes. The host confirms and pays.
- **Accounts**: without an account you can browse, ask Genie and see the full bill. Placing an order, saved chats, past orders, invoices and the week plan need one. Sign up with an email and a password, and log in or out from the landing page or the app. The open chat and its tiffin come along when you sign up or log in. A visit without an account ends with the browser, or after 12 hours. Changing the password logs out every other browser and every connected app. There is no email service yet, so an email address typed into the form is not verified and a forgotten password cannot be reset.
- **Backup AI**: with `GROQ_API_KEY` set, a second company answers when Google is down or refuses the key. It continues the same conversation, even in the middle of an answer. Without both, Genie still searches and orders by code.
- **Settings by chat**: "add peanut to my allergies" or "set my usual budget to 400" opens a page with the old and the new value next to each other. Nothing changes before you press Apply. Code reads the request, not the model.
- **Following an order**: each order shows its steps. A step shows its time once it has happened, never before. You also see how long you can still cancel. The Orders page keeps every change of status of your earlier orders.
- **Passkeys**: your fingerprint, face or screen lock confirms orders from connected apps. In your profile you can add or remove passkeys, or ask for one on every order.
- **Your data**: in your profile you can see every browser and app that is logged in and end any of them, download everything Twiggy holds about you, or delete the account for good.
- **Order news**: the browser can tell you when an order moves, if you allow it, while Twiggy is open in a tab.
- **Continue with Google**: the button appears once `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set. Someone new is asked for their food rules before the account exists. The open chat and its tiffin come along. The app asks Google only for a name and an email address, and keeps no access to the Google account.
- **Try before signing up**: the landing page searches the real menus as you type (`POST /api/try`). It uses code only: no account, no model call, and nothing is stored. The prices, the week and the quoted replies on that page are built from the same data, billing code and test results as the app, and `tests/landing.test.ts` checks them.
- **Time of day**: the opening ideas are picked at random for each visit, change through the day, and list only what you can really order. The example on the landing page is random too, and its headline says Breakfast, Lunch or Dinner by the visitor's clock.
- **Memory**: "my usual" and "my usual from Masala Cafe" come from your past orders.
