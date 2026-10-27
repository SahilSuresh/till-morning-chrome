# Till Morning for Chrome

A pause at checkout, on desktop Chrome and Edge. On a shop's checkout page it reads the basket total
from the page, on this computer only, and offers to park the basket ("Park it till 07:00 tomorrow":
1 hour per £10, and nothing comes back during your night, 23:00 to 07:00 unless you change it on
Home) or a reminder in 1 hour. Parked baskets wait in a waiting room and come back as a notification
when they're ready; your recorded note plays there too, before you decide.

Below the wait, the card shows a few facts from your own log ("From your own log"): how the baskets
you parked at this shop went ("You let go 2 of the 3 baskets you parked here"), your orders here this
month, what's left a day till payday after this basket, and what's still owed on pay-later. The
Spending page adds what's left a day, how this month compares with the same point last month, your
top shops, and the next pay-later payment. All worked out on this computer; never money "saved".

With a budget set (monthly, per order, or both, month starting on payday), a basket that goes over
gets "This basket is £5 over your budget. Are you sure?", with "Park it till …" first and a
60-second "Yes, I'm sure". On the 30 big shops, if one thing in the basket would bring it back under,
the card says which ("Take one out to fit") and rings that line in the shop's own basket; the shopper
takes it out, Till Morning never changes the basket. Orders only count on the shop's thank-you page;
pay-later counts in full, with what's still to pay. The spending report (week or month) is built from
that log: no bank link. A no-buy month pauses the kinds of shop you pick (fashion, takeaway...): their
checkouts get "Fashion is paused until 1 February", with "Save it for February" (the basket waits in
the waiting room until the month is over) and a 60-second "It's essential".

On a checkout at any other shop (once "Check every shop's checkout" is on), the card also checks the shop for
scam signals and, if it finds many, warns before you pay: "Hold on. This shop shows 11 warning signs",
with Leave this shop, Show me how to check, or I trust this shop. The toolbar's "Is this legit?" runs
the same check on whatever page you're on. Results are "High risk", "N warning signs" (worth a closer
look) or "Passed all 6 checks" with a score like 6/6; the 30 big shops say "Official site". It never
says "safe": a check looks for warning signs and can't promise a shop is honest, and the terms page
says so. The engine is the frozen v1 that passed the accuracy test, unchanged.

Installing opens a welcome page and starts a 7-day free week with no card. After it, the pause,
night lock, budget, take one out to fit, counted orders, report and no-buy month need a plan (£3.99 a
month or £24.99 a year, or the £14.99 founding price for the first year while it's offered); the scam
check, "Is this legit?" and the how-to-check page stay free. When the free week or a plan ends, the
paid parts switch off straight away and nothing is deleted. A reminder comes 2 days before the free
week ends, and 7 days before a yearly plan renews.

## Try it

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose this folder (the repository's root, where `manifest.json` is).
3. Go to a checkout on one of the 30 shops in `manifest.json` (ASOS, Amazon, Zara, Next...).

Your night is 23:00 to 07:00: parked baskets never come back during it, and night lock (on by default)
makes checkout wait till morning. Change the hours on Home; turn night lock off, or set your hourly
pay, in the toolbar pop-up.

## What's where

| File | What it does |
| --- | --- |
| `src/shared/rules.js` | The wait rule, same as the iPhone app and Safari (`TmRules`): 1 h per £10, 1 h up to £20, ×2 in sale week, never ready during your night (23:00 to 07:00 unless you change it) |
| `src/shared/reader.js` | Reads the page: checkout or order confirmation, the total, item count, and pay-later (offered at checkout; used, only when the order page says "Paid with" or names it under "Payment method") |
| `src/content/checkout.js` | The checkout card (closed shadow DOM, so shop styles can't touch it). It comes back on a refresh until you decide (park, save, "I planned this", or through the slow door); once closed, a small sign stays in the corner with the shop check's result and opens the card again. After parking, "Close the shop" closes the tab |
| `src/background/sw.js` | Service worker: waiting room, alarms, notifications. All status changes happen here |
| `src/shared/ledger.js` | Budget months (payday to payday), counted orders, pay-later plans, take one out to fit, no-buy month, the report, and the facts for the checkout card (`checkoutFacts`: this shop, parked baskets here, left a day, pay-later owed) |
| `src/content/lines.js` | Reads the basket's lines (name, price, quantity) for "Take one out to fit", and draws the ring round one. Only trusted when the lines add up to the checkout total |
| `src/shared/store.js` | `chrome.storage.local`. Changes wait their turn so none are lost |
| `src/popup/` | Toolbar pop-up: the month so far, the waiting room, night lock and pay |
| `src/pages/waiting.*`, `src/pages/report.*` | The waiting room (a ticket per basket with a live countdown, why it waits, your note to play, "Let it go now" any time and "Open the basket" once it's ready), and the spending report (week or month: left a day, compared with last time, top shops, next pay-later payment) with the budget and no-buy month settings |
| `src/content/snapshot.js` | Gathers what the scam check reads, as the accuracy test's crawler did: home, a product page, the page you're on, up to 5 policy pages |
| `src/engine/scamcheck.js` | The frozen engine v1, generated by `scripts/build-engine.mjs` from `engine/v1/`. Don't edit it |
| `src/engine/context.js`, `src/engine/data/` | The engine's lists (brands, prices, known retailers, templates, top sites), byte-identical to the test |
| `src/engine/rdap.js` | Domain age from the registry (RDAP), cached 30 days. Skipped for the top 100,000 sites |
| `src/pages/check.*` | "Check this shop yourself": what was noticed, five steps, Section 75 |
| `src/shared/plan.js` | The free week and the plan: who has what, and when the reminders go off |
| `src/shared/config.js` | Public settings: RevenueCat's public key and purchase links (off until set) and the support email |
| `src/shared/payments.js` | RevenueCat: the purchase link for a plan, the status request, and reading its answer into the plan record |
| `src/pages/welcome.*` | Home. Opened once on install: the free week, "Check every shop's checkout", pay, budget, night lock, the note |
| `src/pages/note.*` | "A note from calm you", as in the app: pick words that make your resolve strong (or write your own), then record up to 20 seconds of your voice (MediaRecorder, kept in `chrome.storage.local`), shown on the checkout card with a play button. It plays through Web Audio from the bytes, so a shop's media rules can't block it |
| `src/shared/checks.js` | The shop check as six things you can picture (address, site age, prices, pressure, who runs it, payment), each ticked or flagged from the engine's signals, with a shield. Used by the card, the sign and the pop-up |
| `src/pages/plan.*` | Where the free week stands, the two plans, manage or cancel |
| `src/pages/terms.*` | Terms of use: what "Passed all 6 checks", "Official site" and "Warning signs" mean and don't mean, you decide, no guarantee (UK consumer rights kept). Needs a solicitor's read before charging money |
| `src/shared/nav.js` | The navigation on every page, from one place: a bar that stays at the top (a tab bar at the bottom on narrow windows), with a count of waiting baskets on the Waiting tab |
| `src/pages/privacy.*` | What it reads, keeps and sends, each permission, and "Delete everything". Can be hosted as is, with `src/shared/night.css`, `fonts/` and `art/puzzle.webp` beside it |
| `src/shared/night.css` | The look, from the iPhone app (`app/expo/src/ui/theme.ts`): night sky with a violet glow, chunky press-down buttons, purple torn tickets, the blue "volt" card, switches, stickers that float (never in the way of a click), and the navigation bar on every page (Home, Waiting, Spending, Your note, Plan) |
| `src/shared/mascot.js` | The lime mascot as inline SVG, in five moods (calm, sleepy, happy, hmm, alarm). Used on the shop-page cards, where a shop's rules could block pictures |
| `src/shared/art/` | The app's mascot stickers (from `app/expo/assets/mascots/` in the till-morning repo), for the pop-up and pages |
| `src/shared/fonts/` | Fredoka and Figtree, as in the app (SIL Open Font License, `OFL.txt`). Shop-page cards get them from the service worker as data, so shops can't block them or see the extension's files |

Differences from the Safari extension, on purpose:

- `reader.js` reads `£1,234.00` as a thousand pounds, and finds Shopify's "Total / GBP / £148.50" total. Safari's `content.js` (in the till-morning repo) reads the first as £1.23 and misses the second, and should get the same fixes.
- Off a checkout-looking path, only "place order", "pay now", "complete purchase" and "confirm and pay" count as checkout. "Buy now" sits on product pages.

## The scam engine

`engine/v1/` is the engine exactly as frozen for the accuracy test (2026-10-25T03:22:11Z), with
`SHA256SUMS` for it and its lists. `node scripts/build-engine.mjs` checks those hashes, then writes
`src/engine/scamcheck.js`: the same code with `export` removed, wrapped so classic scripts can use it.
To change the engine, make a v2 and re-run the accuracy test; don't edit v1.

`test/engine.test.js` proves the wrap changes nothing: with `TM_SNAPSHOTS=<round-2 snapshots>` every
one of the 300 round-2 shops gets the same level, the same signals and the same no-lookup level.

## Payments

Through RevenueCat, like the iPhone app (entitlement `pro`), with Stripe taking the card on
RevenueCat's own page. **Switched off in this version**: `TM.config.payments` in
`src/shared/config.js` is `null`, so the plan page says "Payments open soon", nothing can be bought,
and RevenueCat is never contacted. To switch it on, fill in `config.payments` (the shape is in the
comment there):

- `apiKey`: RevenueCat's **public** key for web (Web Billing app). It can read a customer's plan,
  not change one, so it's safe in the extension's files. Never put a secret key here.
- `links.monthly`, `links.yearly`: RevenueCat Web Purchase Links. The plan page opens
  `<link>/<random plan ID>`, so the purchase lands on that ID.
- `founding` (optional): its own purchase link, the price (£14.99), the price after the first
  year, and the last day it's offered.

After a purchase, the service worker asks RevenueCat (`GET /v1/subscribers/<random ID>` with the
public key) every minute for half an hour, then once a day, and keeps the answer in the plan record:
which plan, when it renews or ends, and RevenueCat's manage link for "Manage or cancel". If RevenueCat
can't be reached, the last answer stands, and a paid plan stays on for two days past its paid-up date.
The random ID is made on install and isn't linked to a name or email; RevenueCat gets the email on
its own page.

Before the store listing: payments on, and the privacy page hosted at a public address (it can be
hosted as is). The support email is hello@tillmorning.co.uk (`config.js`).

## Live check on real shops (25 Oct 2026)

Version 0.3.0 was run on the 300 round-2 shops in a real Chromium: the level matched round 2 on
260 of 266 unchanged shops (97.7%), no real shop went up to High, and the registry failed on 1.8%
(all rate limits). It found four reading bugs, fixed in 0.4.1: fetched pages read without the shop's
CSS (hidden menus, merged lines), the home page read twice after a redirect, a 6-second fetch limit
too short for slow shops (now 12), and Shopify's one-page checkout total ("Total", "GBP", "£148.50")
not found. With the fixes: 260 of 264 matched, and 0.4.1 also answers "Couldn't read this shop yet"
on a bot-check page instead of scoring it. Write-up and per-shop results are in
the project files (`chrome-extension/live-check/`).

## Reader test on the big shops (26 Oct 2026)

Version 0.5.0 was run on the 30 shops from a US datacenter IP (no UK IP was available): only 7 let it
put two things in a basket (boohoo, PrettyLittleThing, Primark, JD, Selfridges, M&S, Lookfantastic).
It never showed a wrong total or a wrong line. Fixed in 0.5.1: "Total (excluding delivery)" on its
own line or in brackets, baskets whose lines each sit in their own wrapper, the brand read as the
product's name, names that start with a number, and the confirmation addresses of JD, Nike, Shein
and Temu. With the fixes the total is right on 6 of 7 (Lookfantastic shows only a subtotal before
sign-in, so no card) and the lines and "Take one out to fit" on all 6. Also in 0.5.1: a pay-later
service only counts when the order page says it was used (the shops list Klarna and Clearpay among the
ways to pay, which used to mark every order there as pay-later), the counted card has "I paid in full",
and the ring on another page only goes round a line with a Remove button or a quantity, never a
"Recently viewed" tile. 15 shops' confirmation addresses are still unknown. Results are in the
project files (`chrome-extension/reader-test/`); cut-down copies of the six baskets are test
fixtures (`test/fixtures/shops/`).

## Tests

```sh
npm test               # rules, reader, tickets, ledger, plan, payments, service worker, engine (fake Chrome APIs, fixed clock)
npm run test:browser   # loads the extension into Chromium; asos.com, boohoo.com and two test shops point at local pages.
                       # Also the basket reader on four basket layouts (test/fixtures/lines/)
```

The browser tests need Playwright with its Chromium (`channel: 'chromium'`, as headless shell can't
run extensions), and `openssl` to make a throwaway certificate for the stand-in registry. Set
`TM_SHOTS=<folder>` to save screenshots.

## Privacy

Every check runs on this computer. Page text is read in the tab and only the total, item count,
pay-later provider and shop name reach the extension's own storage. For "Take one out to fit" the
basket's lines are read in the tab, used there and then, and not kept. Order numbers are kept only as a
short tag, to stop a reload counting an order twice.

The note from calm you is recorded only on the note page, when you press record (Chrome asks for the
microphone first), and stays in the extension's storage. It's never sent anywhere.

Three kinds of request leave the computer, and nothing else:

- **The shop's own pages.** To read the shop the way the accuracy test did, it fetches up to 7 pages
  from the shop you're on (home, one product, up to 5 policy pages), without your cookies. Each is
  laid out off-screen in a frame that runs no scripts, using the style sheets the page names (usually
  cached already) and loading no pictures, fonts or media, then read with `innerText`. These go only
  to that shop and wherever it keeps its style sheets.
- **The registry, for the domain's age.** Only the domain name is sent, to the registry for its ending (found
  through IANA's list, `data.iana.org/rdap/dns.json`). Not the page, not the basket, not your browsing.
- **RevenueCat, once payments are on.** Only the random plan ID, to ask whether you've paid.

The shop check doesn't run on the 30 big shops in the manifest. On other shops it runs only after you turn on
"Check every shop's checkout", which asks Chrome for access to all sites; "Is this legit?" works without it,
on the tab you click it on.
