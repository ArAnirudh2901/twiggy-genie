# Evals, speed and stress

The eval results are in the [README](../README.md#evals). This page has the rest.

## Notes on the evals

The table in the README is the run of the 59 conversations before broken English was added, with prompt version `ed937aed`, the one that is live. After that change they were run again and passed again, 59 of 59, but that longer run was stopped before it wrote its file. How busy Gemini is decides the time.

Results move with Gemini. Full runs on 24 December, on older code, passed 19, 19, 18 and 17 of 19. The 17 came during a short Gemini outage: Genie fell back to its own search, and the scripted replies no longer matched what it asked. No run placed a wrong order. A run on 26 December, before the last release, passed 39 of 40 and 18 of 19 and found two real faults: "make it two" after a list of dishes was answered with "Two of what?", and "jain food, gluten free" got an explanation of the profile where dishes were wanted. Both are fixed in code and have tests in [`deadends`](../tests/deadends.test.ts). Median turn times in those runs were between 1.1 s and 3.4 s. Three more full runs on 26 December passed 59, 59 and 58 of 59, with medians of 2.1 s, 0.9 s and 1.0 s. The 58 came while Gemini failed 15 calls.

Model calls include the second model, which Genie asks when the first is silent for 1.2 s. It used to wait 2.5 s. Turns that needed two calls went from about 3.6 s to about 2.2 s, for a third more calls.

Some samples cannot be met as written. No open kitchen in Pune sells paneer biryani, for example. There, the right answer is to say so and offer something real.

## Failures we found, and what changed

- **"250 ke andar" became an egg search.** Typo correction read the Hindi word *andar* (within) as *anda* (egg), so a vegetarian was told that the dish did not fit their diet. Common Hindi words are now left out of dish matching, with a test.
- **"The first one" was not the first one.** Genie named a dish at ₹341, and the card below it was the same dish from another kitchen at ₹409. The run still passed, because the grader did not compare text with cards. The grader now does. Since 25 December the model does not write sentences at all. It picks dishes, and code writes the sentence and the cards from the same menu rows.
- **"Yes" got "Nothing on Twiggy fits".** In one run every Gemini model was overloaded. Genie listed dishes from its own search, the user said yes, and Genie searched for the word "yes". It now asks again about the same dishes, and "the first one" works with no model at all. A test runs that conversation with every model down.
- **"All restaurants are closed."** Search counted closed kitchens before checking whether they sold the dish, so the model blamed opening hours. It now reports the true reason.
- **"Raise the limit to ₹515?" "OK, up to 600."** Genie understood only yes or no there. It read the 600 as a price for each dish, kept the old limit and answered with help text. Found by chatting on the live site. An amount, a time, "no limit" and "only one" now answer that question in code, in English and Hinglish, and words that nobody understands repeat the question.
- **Apps waited 60 seconds for nothing.** The live error log showed 35 `/mcp` calls in a day that ran into Vercel's time limit. The server announced that its tool list may change, so newer MCP clients opened a stream to wait for that. The list never changes. The server now says so and refuses such a stream at once, with a test that uses the official client. Before the change such a stream on the live site ended after 60.2 seconds.
- **"No exact match", with both dishes in the list.** For "I want a paneer biryani or ek masala dosa" the word "or" was dropped, so search looked for one dish that is a paneer biryani and a masala dosa. Each food is now matched by itself, and Genie offers the best of each without an AI call. When two foods are wanted and no single kitchen sells both, MCP search says so.
- **The AI emptied one dish and left the rest.** The site calls the cart a tiffin, but only "empty my cart" was understood by code. "Empty my tiffin" went to the AI, which removed one dish of three, and in the next message it removed another without being asked. Every name for the cart now works in English, Hinglish and Hindi, and code stops the AI from removing or reducing a dish when the person did not ask for a change.
- **The food rules changed their layout.** Only after coming from the landing page: its stylesheet stays loaded, and it used the same class name as the buttons in the app. The names are now separate, and a test compares every landing style with the names used in the app.

- **Broken English was read by the AI only.** "I am alergic to penuts" got the answer that no kitchen has peanut, and "biryani egg no" showed egg biryani. We wrote 70 messages the way people really type: wrong spelling, SMS words, joined words, wrong word order. 48 passed with the AI on, and about 30 with code alone. A small speller now repairs the words that code reads, the rules know more ways to state a limit or an allergy, and the chat keeps what the person typed. A repaired word can start a search but never counts as a yes: "yse" and "confrim" show the bill again.
- **"Veg biryani" showed chicken first.** For someone who eats everything the word "veg" was dropped from the search. It now limits the search to vegetarian dishes.

### Is the score on broken English honest?

The first 72 messages were used to write the rules, so passing them proves little. After the rules were finished we wrote 40 new ones. On the first try 37 of 40 passed with the AI and 24 of 40 with code alone, and no answer broke a diet, an allergy or a limit with the AI on. Code alone did miss two food rules there, "with out eggs" and "we no eat meat", so those rules were added and code alone now passes 37. No score means that every sentence is understood. When Genie does not understand, it asks, and the bill always comes before an order.

## Browsers

On 26 December the whole path was run by script in Firefox 161 and in WebKit, the engine of Safari, on a local copy: landing page, menu, search, Add, food rules, address, bill, sign-up, order, orders page, Back and Forward, and a reload. The same scripts check the landing, menu, orders and Genie pages at 1280, 820, 690, 375 and 320 pixels, in light and dark, for sideways scrolling, inner scrollbars and page errors. Chrome was checked by hand.

They found three faults: city pickers with a different arrow in each browser, a title that broke in the wrong place in Firefox, and a food picked on a phone whose dishes stayed below the screen. Reading the code found a fourth: Back left an open panel over the wrong page. All four are fixed, and the scripts now check the last one too.

The Safari app itself (27.3.1 on macOS, dark) was opened on a local copy with Apple's own test driver. The landing, menu, empty shelf, orders and Genie pages were checked at three window widths (1280, 795 and 669 pixels): 15 of 15 without sideways scrolling, inner scrollbars, cut-off or off-screen controls or broken pictures, and no page errors. The landing link to the menu, search, sorting and the first Add were also used there. The rest of the order path was not clicked through in the app, only in its engine.

The app showed a fault that the engine alone did not. Safari locks the whole page while it asks for the location, and Twiggy asked on every load of the menu and of the first Genie page. Now it asks on the first visit. After a "no" it does not ask again in that tab, and once the city is known it does not ask at all. The button in the address panel still asks each time. Five tests hold this, and it was checked again in the app.

Not covered: the order path from food rules to a placed order in the Safari app, a real iPhone, and voice, Google login and passkeys in this round.

## Speed

Measured on a laptop with the database on the same machine, so the network time between Vercel and Neon is not included.

| Measure | Target | Result |
| --- | --- | --- |
| Dish search, 95th percentile | 5 ms | 0.3 ms |
| MCP tool, one at a time, 95th percentile | 50 ms | 4.6 ms or less |
| MCP over HTTP, 200 calls from 20 users at once, 95th percentile | 50 ms | 126, 54, 47 and 44 ms in four runs with the built-in database, so the first two miss. 28, 27, 27 and 28 ms with Postgres 18 |
| First visible response from Genie, median, without network time | 300 ms | 3 ms (what it is checking, not the answer) |
| Model calls in one turn | 3 at most | 3 or fewer in 115 of 118 turns, 4 in the other three, when Gemini was slow and a second model was asked as well |
| Typing in the menu search, 116 dishes, one key press, 95th percentile | 50 ms | 29 ms (was 65 ms) |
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

[DETAILS.md](DETAILS.md#staying-up) lists every limit, every failure and what to change as the app grows.
