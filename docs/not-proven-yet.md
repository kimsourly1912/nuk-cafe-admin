# Not proven yet

> Living list: work that depends on a schedule, an outside service or a real device, and that nobody has seen working for real. Add a row in the same pull request as the work.

**Why:** on 2027-01-01 the nightly backup saved under the previous day's name. The tests passed because they used an invented event time, and Cloudflare showed the run as Completed.

**A row closes only when a person saw the real result**: the file, the message, the order, the paper. A passing test or a "Completed" status never closes it. Then move it to [Proven](#proven) with the date. If that part changes later, add a new row.

| What | Outside service | How to prove it | Who | Date seen working |
|---|---|---|---|---|
| The scheduled nightly backup uses the right date ([#472](https://github.com/kimsourly1912/nuk-cafe-admin/pull/472)) | Cloudflare Workflows schedule, D1 export, R2 | After the run of 2027-01-02, 03:17 Cambodia time: R2 → `angder-backups` → `daily/` holds `angder-2027-01-02.sql.age`, uploaded that night. No message is not proof: a good night [sends one only on Mondays](server/operations.md#nightly-backups-d225) | Owner | |
| A backup can be decrypted and restored | R2, D1 | The [backup restore drill](server/backup-restore-drill.md) | Owner | |
| The new-order alert as it is since [#471](https://github.com/kimsourly1912/nuk-cafe-admin/pull/471) | Telegram | Place an order with an add-on at a cafe whose chat gets **new orders**: one message arrives and names the add-on once ([setup](server/operations.md#telegram)) | Owner | |
| The confirmation email reaches an inbox | Cloudflare Email Sending | Sign up with a real address, receive the email and follow its link ([email](server/operations.md#email)) | Owner | |
| Google sign-in, on staging and on production ([#475](https://github.com/kimsourly1912/nuk-cafe-admin/pull/475)) | Google | The [staging checks](plans/google-auth.md#verification-and-edge-cases) with a real account, on a computer and a phone; after the next production release, one sign-in at `angder.app` with an account that isn't a Google test user | Owner | |
| A guest order from a phone, without signing in | Cloudflare Turnstile, a real phone | In a private tab, scan a table's QR and place an order: the [browser check](server/operations.md#account-browser-verification-d217) passes and the counter shows the order | Owner | |
| A receipt on paper | The receipt printer | Nothing to test yet: the app prints [reports](plans/reports.md) through the browser, not order receipts. Once it does, print a real order's receipt and compare it with the order | Owner | |
| The counter on a real tablet | A real tablet | Take an order from payment to Completed, then lose and regain the connection with an order open. The [shift check](plans/release-check.md#shift-check-before-production-promotion) has the steps | Owner | |
| Angder's logo as the icon of an installed app (D337) | iPhone or iPad, Android | Install a cafe's counter: the home screen shows the whole cup and saucer, nothing cut off. An app installed before may need to be installed again | Owner | |
| Khmer typed on a real phone (D338) | A Khmer keyboard on iPhone and on Android | Find a menu item with a Khmer name by typing part of it, type a Khmer note at checkout, and type a phone number with Khmer digits: the item is found, the counter shows the note, the number is accepted | Owner | |
| Sign-in from a link opened in Facebook and in Telegram (D338) | Facebook, Telegram, Google | On iPhone and Android, open the cafe's link from a Facebook post and from a Telegram message, then **Sign in**. Facebook: the note with **Copy link** shows, and the copied link opens in Chrome or Safari, where Google works. Telegram: either the same note, or Google's button and it works | Owner | |
| Printed QR codes, scanned ([#478](https://github.com/kimsourly1912/nuk-cafe-admin/pull/478)) | A printer, an iPhone, an Android phone | Dining tables → **Print QR codes**: print a page of 6 and a **Menu QR**, and one downloaded PNG. Each opens with the camera of an iPhone and of an Android phone, at the right table; no card is cut and a Khmer name is whole | Owner | |
| The picture on a shared link ([#478](https://github.com/kimsourly1912/nuk-cafe-admin/pull/478)) | Facebook, Telegram | Send a cafe's menu link and `angder.app` in a Telegram chat, and put each in a Facebook post: both show a picture and the name. Once with a PNG or JPEG logo, once with a logo cropped in Chrome (a WebP: the app's picture) | Owner | |
| An order created at the counter, on a real tablet (D340) | A real tablet | At an open branch: tap a menu item with add-ons, a table, **Create order**, cash, **Mark ready**. Then once with Wi-Fi off: the order stays, and **Try again** with Wi-Fi on makes one order. The tablet doesn't ring for it; a second tablet does | Owner | |
| The Telegram alert of a counter order (D340) | Telegram | Create one at a cafe whose chat gets **new orders**: one message arrives and says **Counter order** | Owner | |
| The customer's redesigned screens on real phones (D343, D345) | An iPhone, an Android phone | On each: open the menu, scroll, add an item with choices, **View order**, **Edit** it, write a note and place the order; follow it to **Picked up**. No field zooms, nothing scrolls sideways or jumps, sheets and screens move smoothly on an old phone, the voucher's notches and edge are drawn in light and dark, and the counter shows the note and **Pickup**. Tap the page once: **Ready** plays one short sound (an iPhone's mute switch silences it) | Owner | |
| An order's note in the Telegram alert (D345) | Telegram | Place an order with a note in Khmer over two lines at a cafe whose chat gets **new orders**: one message arrives with the note near the top, the table or Pickup, and no "Guest" | Owner | |
| The stamp card on real phones (D346) | An iPhone, an Android phone | Turn the card on, order a drink signed in, complete it: the card under the voucher gets its stamp with a drop, once. Fill a card, use the free drink, and confirm a $0.00 order at the counter. A screen reader says "6 of 10 stamps" once | Owner | |
| A free drink in the Telegram alert (D346) | Telegram | Place an order with a free drink at a cafe whose chat gets **new orders**: one message arrives with "Free drink −$3.00" and the total paid | Owner | |
| The counter's keypad and KHQR for the customer (D342) | A real tablet, upright and lying down | Take a payment in dollars, in riel and in both: the tablet's keyboard stays closed and the change stays in sight. **Show to customer**, turned round: a bank app scans it. One payment with a Bluetooth keyboard | Owner | |
| The counter's phone version (D342, D344; [#483](https://github.com/kimsourly1912/nuk-cafe-admin/pull/483)) | A real iPhone and a real Android phone | The bar clears the phone's home line; nothing covers a message, Cancel, Confirm or the last order. Take a payment with change, press **Change given**, mark it ready, make a new order, open **More** and close it with Back | Owner | |
| The counter's one screen (D344; [#483](https://github.com/kimsourly1912/nuk-cafe-admin/pull/483)) | A real tablet, upright and lying down | Start a new order, take another order's payment in between and come back to it. The strip, the menu and the open order each scroll with a finger; the menu's photos load quickly; the change, Cancel and Confirm stay in sight | Owner | |

## Proven

| What | Date seen working | Evidence |
|---|---|---|
| A staging deploy with upload-artifact v7 and download-artifact v8 | 2027-01-01 | The owner saw it finish |
| A production deploy with the same actions | 2027-01-01 | The owner saw it finish: CI run #1230, without the Node.js 20 warning |
| A backup started by hand (Deploy backup) is stored | 2027-01-01 | The owner saw the run and its "BACKUP OK" message in Telegram. Says nothing about the schedule or a restore |
| A table QR scanned on a real phone, then signed in, keeps the table (staging) | 2026-10-30 | The owner, [release check](plans/release-check.md#hand-check-result-2026-10-30-staging-the-owner-passed) |
| Telegram alerts in a private chat and a group (staging), before #471 changed the new-order message | 2026-09-30 | The owner, [D113](decisions.md#d113-new-order-and-payment-alerts-the-closing-summary-and-the-delivery-history-step-81d-2026-09-30) |
