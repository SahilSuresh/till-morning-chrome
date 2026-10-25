# Till Morning for Chrome

A pause at checkout, on desktop Chrome and Edge. On a shop's checkout page it reads the basket total
from the page, on this computer only, and offers to park the basket till morning. Parked baskets
wait in a waiting room and come back as a notification when they're ready.

Coming next, in this order: the monthly limit and over-budget check, the order tally and spending
report, then the scam check at checkout (engine v1 from the accuracy test).

## Try it

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose this folder (`app/chrome-extension`).
3. Go to a checkout on one of the 30 shops in `manifest.json` (ASOS, Amazon, Zara, Next...).

Night lock is on from 23:00 to 07:00. Turn it off, or set your hourly pay, in the toolbar pop-up.

## What's where

| File | What it does |
| --- | --- |
| `src/shared/rules.js` | The wait rule, same as the iPhone app and Safari (`TmRules`): 1 h per £10, 1 h up to £20, ×2 in sale week, never ready 22:00 to 08:00 |
| `src/shared/reader.js` | Reads the page: checkout or order confirmation, the total, item count, pay-in-3 |
| `src/content/checkout.js` | The checkout card (closed shadow DOM, so shop styles can't touch it) |
| `src/background/sw.js` | Service worker: waiting room, alarms, notifications. All status changes happen here |
| `src/shared/store.js` | `chrome.storage.local`. Changes wait their turn so none are lost |
| `src/popup/`, `src/pages/` | Toolbar pop-up and the full waiting room |

Differences from the Safari extension, on purpose:

- `reader.js` reads `£1,234.00` as a thousand pounds. Safari's `content.js` reads it as £1.23, and should get the same fix.
- Off a checkout-looking path, only "place order", "pay now", "complete purchase" and "confirm and pay" count as checkout. "Buy now" sits on product pages.

## Tests

```sh
npm test               # rules, reader, tickets, service worker (fake Chrome APIs, fixed clock)
npm run test:browser   # loads the extension into Chromium, asos.com pointed at local fixture pages
```

The browser tests need Playwright with its Chromium (`channel: 'chromium'`, as headless shell can't
run extensions). Set `TM_SHOTS=<folder>` to save screenshots.

## Privacy

Nothing in this build uses the network. Page text is read in the tab and only the total, item count
and shop name reach the extension's own storage. Later, the scam check will look up the shop's
domain (and only the domain).
