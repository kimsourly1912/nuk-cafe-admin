# Marketing: promotions and posting them (owner, 2026-10-11)

The owner asked for a **Marketing** area: cafe owners run promotions and discounts in the app, and post them to their social channels in one click. Scope from the owner:

- **Posters are made elsewhere** (designed by the owner, or with an AI tool) and **uploaded finished**. Since 2027-01-02 a menu, a poster or a post can also be made in the app, with [Menu Studio](menu-studio.md) (D346); a promotion's poster is still uploaded.
- **Channels for now: a Telegram channel and a Facebook Page.** Instagram and TikTok later.
- The owner skipped the mockup round and asked us to design the screens (2026-10-11).

Built in two steps:

| Step | What | Status |
|---|---|---|
| **M1** | **Promotions**: the discount on the menu, the checkout and the order; the poster; the admin's Promotions pages; the customer menu's Offers; results (D163) | built, merged |
| **M2a** | **Post to a Telegram channel** (D164): connect it with a code, Post now or at a time, each post's result, orders counted per channel | built, merged (PR #111) |
| **Stamp card** | One stamp per drink, a full card is a free drink ([below](#the-stamp-card-d348)) | built (D348) |
| **M2b** | **Post to a Facebook Page**: needs Meta's App Review, Business Verification and a domain (QM1, Q4) | planned |

## M1: promotions (D163)

### The rules (decided, the owner delegated them)

| Rule | Decision | Why |
|---|---|---|
| Kinds | **Percent off** (1–100) or **Amount off each item** ($0.01–$1,000) | What cafes run; "buy one get one" and bundles need cart rules: later if asked |
| Applies to | **Chosen items and/or categories** (a main category covers its sub-categories, items added later too), or **the whole menu** | A category promotion keeps working as the menu changes |
| Add-ons | **Keep their price** | An extra shot is not part of "20% off coffee"; also simpler to explain |
| Two promotions on one item | **The bigger discount wins, never both** (a tie: the older promotion) | Stacking surprises owners; "best price" is what customers expect |
| A free drink (stamp card, D348) | Works with a promotion: it covers the price after it | The customer earned both |
| When | **Calendar days**, all day, from the first to the last day (or no end), **on each branch's clock** | "15–21 Oct" is how owners think; times of day (happy hour) later, through the availability rules |
| Where | **Every branch**, or chosen ones | Most cafes have one branch; the choice shows only with more |
| States | **Draft** (only admins see it), **Published** (scheduled / live / ended by its date), **Ended** by hand. Drafts are deleted; a published promotion is ended, never deleted (orders name it). An ended one can't change or restart: **Run again** copies it | Orders and results keep pointing at what ran |
| Rounding | A percent off is rounded to the nearest cent, half up; a price never goes below $0 | One function (`discountOff`) on the server and the editor's preview |
| Orders | **A snapshot**: each line keeps the price before the promotion and the promotion's name and badge; the line's price is what was paid | A later edit or end never changes an order; the counter and reports explain the lower price |

### How prices flow

```text
GET /public/menu (getPublicMenu)
  catalog (what could sell) → menuAt (now, at this branch) → applyPromotions (running at this branch today)
      each version: priceMinor = after the best promotion, regularPriceMinor = before, promotion = its tag
  └─ the checkout quote and placing an order read the same menu → the same prices by construction
       order_lines: unit_price_minor (paid), regular_unit_price_minor, promotion_id / name / label
```

Prices change only through the menu, so the existing protections hold: a promotion that starts or ends between the menu and the order is caught by the checkout's **PRICES_CHANGED** (D99).

### Data (migration `0036_promotions`)

- `menu_promotions` (tenant, name, description, status, discount kind with percent or amount, scope, starts_on, ends_on, poster asset, ended_at, version) with checks for each rule above.
- `menu_promotion_items`, `menu_promotion_categories`, `menu_promotion_branches`: composite foreign keys inside the tenant; items and categories cascade (only a sample-data reset deletes them), branches restrict.
- `order_lines` + `regular_unit_price_minor`, `promotion_id`, `promotion_name`, `promotion_label` (nullable: older lines have none), and a partial index for a promotion's results.

The server code lives in the **menu** feature (`promotions.*`): promotions change menu prices and link to menu items and categories. Results are an orders read (`promotionResults`), joined in the route.

### API (`/api/c/<slug>/admin/menu/promotions`, `menu: read / write`)

`GET` (all, with phase and links), `POST` (`publish` to publish at once), `GET /{id}`, `PUT /{id}` (the whole promotion at its version), `POST /{id}/publish`, `POST /{id}/end`, `DELETE /{id}` (a draft, at its version), `GET /{id}/results`. The public menu answers each version's `regularPriceMinor` and `promotion`, each item's badge and the live `promotions` (for Offers).

### Screens

- **Promotions** (Marketing in the sidebar): cards with the poster, the badge, what it covers, the dates and "Ends in 5 days"; tabs All / Live / Scheduled / Drafts / Ended, running ones first; search by promotion, item or category.
- **The editor** (`/promotions/new`, `/promotions/<id>/edit`): Details, Discount, What's included (**Choose items**: the menu as a checklist), When (two date pickers, quick lengths, No end date), Branches (only with more than one), Poster; beside it from `lg`, **How customers see it** (the offer card and an example price). Save draft / Publish, or Save changes; a note when another promotion covers the same items.
- **A promotion's page**: the results (orders, items sold, discount given, sales at its price), the details, the poster with Download; Publish, Edit, End now, Delete draft, Run again.
- **Customers**: the badge on the menu card's photo and the sale price with the old one struck through; the item's page; **Offers** at the top of the menu (the poster, the badge, the last day; opening one lists its items); the order panel's "You save"; Review order's badge per line and "Promotions saved you"; the order page's "You saved".
- **Staff**: the counter's order panel and Finished today, and Order history, show the promotion under each line.

### Not in M1

Times of day (happy hour), "buy one get one", a minimum order, codes customers type, a limit per customer, promotions on add-ons, scheduling a post (M2).

## M2a: post to a Telegram channel (D164)

### Connecting a channel

1. Marketing → **Channels** → **Connect a channel**: the dialog makes a one-time code (`/connect ABCD2345EF`, 15 minutes; only its hash is stored).
2. **Open Telegram** (`https://t.me/<bot>?startchannel&admin=post_messages+delete_messages`): the admin picks the channel and adds the bot as an admin that can post. That link carries nothing back to us, hence the code.
3. The admin posts the code in the channel. The webhook gets it as `channel_post`, checks the bot may post there (`getChatMember`), deletes the post and moves the code to **confirm** with the channel's title, @username and subscribers.
4. **Connect channel** in the dialog, which asks Telegram again whether the bot may post there (D333). Closing at that point cancels it, and the bot leaves the channel, unless a cafe has it connected or is confirming it.

The webhook must receive `channel_post`: making a code adds it to the webhook's `allowed_updates` when it's missing (same address and secret).

### Data (migration `0037_marketing_channels`)

- `marketing_channels`: kind (`telegram_channel`), the Telegram chat id, title, username, subscribers, status (connected, removed, disconnected), who connected it and when; unique per tenant and chat, so one channel can serve two cafes.
- `marketing_channel_links`: the code's hash, its status (waiting, confirm, connected, cancelled), the channel found, who made it, expiry.
- `marketing_posts`: the promotion and the channel, status (pending, sent, failed, cancelled), the caption and the message (HTML, the button, and the poster's key when made with one: the promotion's current poster is sent), when, tries, the next try, the post's id and link in Telegram, the reason.
- `orders.source` (`telegram`, `facebook` or null).

### API

| Route | Permission | |
|---|---|---|
| `GET /admin/marketing/channels` | menu: read | Whether this server has a bot, and the channels |
| `POST /admin/marketing/channels/links`, `GET …/links/{id}`, `POST …/links/{id}/confirm`, `…/cancel` | settings: manage | Connecting |
| `POST /admin/marketing/channels/{id}/disconnect` | settings: manage | `{ version }` |
| `GET /admin/menu/promotions/{id}/posts` | menu: read | Latest first |
| `POST /admin/menu/promotions/{id}/posts` | menu: write | `{ channelIds, caption, withPoster, at }` and an `Idempotency-Key`; without `at`, sent in the same request |
| `POST /admin/marketing/posts/{id}/cancel`, `…/retry` | menu: write | `{ version }` |

Scheduled posts: `marketing:deliver-posts` every minute.

### Screens

- **Channels**: the Telegram channels (Connected, or Bot removed with Reconnect; ⋮ Open in Telegram, Disconnect) and a Facebook Page card marked Coming soon.
- **A promotion's page**: **Posts** (Sent with View post, Scheduled with Cancel, Sending or Retrying, Failed with the reason and Try again, Cancelled) and **Post to channels** for a live or scheduled promotion: the channels, the caption started from the promotion, Include the poster, Now or Later (this device's time, up to 30 days and not after the last day), the post as followers see it. Results add "N orders from Telegram posts".
- **The customer menu**: `?promo=<id>` opens that offer (or says it isn't on right now); `?src=telegram` is kept in the browser for 24 hours and sent with the next order. Both leave the address.

## The stamp card (D348)

The owner's decisions are in [D348](../decisions.md#d348-a-stamp-card-one-stamp-per-drink-a-full-card-is-a-free-drink-2027-01-02); tables and what each order change writes in [data model](../server/data-model.md#stamp-card).

| Who | Where | What |
|---|---|---|
| Customer | Orders | The card on top, under an order in progress; green with **Order now** while a free drink waits. A guest sees the offer and **Sign in to start** |
| Customer | Your order | **Your free drink**, a switch, off at first, only with one available and a chosen drink in the order |
| Customer | The voucher | "Free drink −$3.00"; after pickup the card, and the new stamps drop in once |
| Cashier | The open order | "Free drink −$3.00" above the total. $0.00 is confirmed as cash, with nothing to type |
| Owner | Marketing → **Stamp card** | Switch, number, categories, value, preview, Save; three numbers under it |
| Owner | Reports, order detail, CSV, Telegram | A free drink's own line; paid sales are what was paid |

Routes: `GET /c/<slug>/public/stamps` (the offer), `GET /c/<slug>/shop/stamps` (the customer's own, never cached publicly), `GET` and `PUT /c/<slug>/admin/stamps` (`menu: read / write`; saving needs `stampCard` in the plan).

Not built: stamps by hand at the counter, a card per branch, stamps for counter orders, points and vouchers.

## M2b: post to a Facebook Page (planned)

- **Connect a Facebook Page**: "Continue with Facebook" (Facebook Login for Business), choose the Page; the Page token sealed per cafe like the Bakong token (D148). Posting uses the Graph API (`/{page-id}/photos`).
  - **Needs, before other cafes can use it:** a Meta app with **App Review** for `pages_manage_posts` and `pages_read_engagement`, **Business Verification**, a privacy policy page and **our own domain** (Q4). Until then it works only for the people added to the Meta app as testers (the owner's own Page).
- A Page joins as another channel kind: the Post to channels dialog, the posts and `source=facebook` are ready for it.
