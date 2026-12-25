# App docs plan: the whole app, screen by screen

> **Frozen ([D320](../decisions.md#d320-the-tester-docs-are-frozen-2026-12-25)).** The pages stay as they are, and the steps still open below won't be done.

_2026-12-09. Built (D300), extending [tester-docs.md](tester-docs.md) (D295). One page per screen (owner's choice); the steps below were done in one batch, except the e2e screenshots._

## Goal (owner, 2026-12-09)

Someone who reads `/docs` understands the **whole app and every detail of it** without opening the app: every screen, everything a person can do there, and how it behaves. Not a summary, and not only test cases.

Example of the depth: on **Admin → Menu → Menu items** a person can create an item, search, filter, change pages and rows per page (all kept in the URL), switch Grid / List, select several and publish or archive them, reorder, duplicate, crop and zoom the photo, and so on. The page lists **all** of it.

The same docs serve four readers:

| Reader | Uses it for | Reads down to |
|---|---|---|
| Owner | Seeing the whole app; deciding | Everything |
| Customer (a cafe owner, in a demo) | What the app does for their cafe | What it does, flows, pictures |
| Company or interviewer | How it's built and why | How it's built |
| Tester | Rules, edge cases, test cases | Test cases |

## What was missing (before D300)

- The pages are organised by **area** and written for **testing**. They describe the main flow and the rules well, but not **everything a screen can do**. Example: the Menu items page doesn't mention the no-photo filter, **Save and next**, **View on menu**, paste or drop a photo, **Rotate**, rows per page, or the phone page versus the side panel.
- **Behaviour shared by many screens** (lists in the URL, tab sync, unsaved changes, 409, image crop) has one page, **Shared behaviours**, which covers about 8 of them as test cases. The full detail exists, written for developers, in `docs/reference/app-behavior.md` and `docs/reference/ui.md` §17.
- Nothing explains **how it's built** in a form you can show (request flow, data model, isolation, concurrency, idempotency).

## Structure

One site, from simple to deep. Each section adds depth; nobody has to read past what they need.

```mermaid
flowchart LR
  O[0 Overview] --> C[1 Concepts] --> J[2 Journeys] --> S[3 Screens] --> B[4 Behaviours] --> H[5 How it's built] --> T[6 Testing]
```

| Section | What | Writing rule |
|---|---|---|
| 0. Overview | A system map (who uses which part), what the app does, a tour, the demo script | Plain words |
| 1. Concepts | Cafe, branch, roles (exists) | Plain words |
| 2. Journeys | Flows across people: order → payment (exists), menu setup, staff onboarding, a cafe joins the platform | Plain words |
| 3. Screens | **One page per screen**, every capability (replaces "Areas") | Plain words; screen labels exactly as shown |
| 4. Behaviours | One page per app-wide behaviour | Plain words |
| 5. How it's built | Architecture, data model, auth, isolation, concurrency, decisions | Technical terms allowed |
| 6. Demo script, 7. Testing | A guided tour; how to test and report | Plain words |

Test cases stay on the screen and behaviour pages (collapsed at the bottom), so a tester has the rules and the tests in one place.

## The screen page template

1. **In one sentence**, then **where** (sidebar path, address such as `/c/nuk/admin/products`) and **who** (roles).
2. **Screen map**: a flowchart of what opens what (list → side panel → photo editor → back).
3. **Everything you can do**: a table grouped by **View, Find, Open, Create and edit, Actions, Bulk, Reorder, Print and export** (only the groups the screen has). Each row: what, how, what you see.
4. **Flows**: the main tasks step by step (**Do** / **You should see**).
5. **Rules and states**: what's allowed and when; a state diagram for things with a lifecycle.
6. **When it goes wrong**: refused, changed by someone else, offline, no permission, empty, closed branch.
7. **Uses**: links to the behaviour pages this screen follows.
8. **Test cases** (collapsed).
9. Front matter `sources`: the screen's components, so the content test flags the page when they change (D295 follow-up).

Pages are written **from the code** (the screen's components and their header comments), not from memory.

## Visibility

Today `/docs` is on local and staging, never production (D295), and staging may still be public until Cloudflare Access is on (D244). Once the docs hold architecture, security rules, open questions and known limitations, a public page is a map for an attacker, and a customer shouldn't read "Open questions".

- Turn on Cloudflare Access for staging **before** writing section 5. The one-time email PIN can let an interviewer or a customer in for a demo.
- Demos are screen-shared from staging.
- A public copy (an `audience` field in front matter, internal pages left out of the build) only if a real need to send a link comes up.
- Never on production.

## Screen inventory

72 routes in `app/pages`, grouped into **44 screen pages** (a list and its editor are one page when they're one task). Capabilities are read from each screen's component and its header comment; each page's full table comes when it's written. "Today" is the current tester page that covers part of it.

### Site and accounts (everyone)

| Screen page | Routes | Who | What it can do | Today |
|---|---|---|---|---|
| Site home | `/` | Anyone | The platform's page, never a cafe's: how ordering works, sign in to **Your cafes**; same page for everyone (no list of cafes) | none |
| Create an account | `/sign-up`, `/verify-email`, `/email-verified` | Anyone | Name, email, password; signed in at once; "Check your email" with **Resend email** (60 s wait); the link's landing page, "doesn't work anymore" for any bad link; breached password and existing email on their fields | Account security (part) |
| Sign in and passwords | `/sign-in`, `/forgot-password`, `/reset-password`, `/google-callback` | Anyone | Email and password, Google, two-step code; return to `?redirect=`; already signed in goes straight on; forgot password answers the same whether or not the email exists; reset signs out everywhere; a staff account on a temporary password gets a link to change it | Account security |
| Your cafes | `/cafes` | Signed in | Cafes the account works in, role badge, the workspaces it may open (Admin, Counter); paused cafes without them; no cafe: Switch account; platform team: console link; request status | Cafes and branches (part) |
| Request a cafe | `/cafes/request` | Signed in, verified email | Name and address, first branch, phone, note; one request at a time; explanation instead of the form when unverified, already waiting or a platform account | Platform console (part) |
| Account security | `/c/nuk/admin/account-security`, `…/change-password`, the counter's and the console's | Admin, staff, platform team | Turn two-step on and off; change password (signs out other devices); forced while on a temporary password | Account security |

### Customer site (`/c/nuk`)

| Screen page | Routes | Who | What it can do | Today |
|---|---|---|---|---|
| Menu | `/c/nuk` | Anyone | Sticky header (cafe, branch, open or closed, search, Pickup or table); category bar follows the section being read; search replaces sections with matches; cards from tablet width, rows on phones; add in place; item detail (`?item=`); order panel beside (desktop) or bottom bar and drawer; **Clear order** asks; closed: browse but not add; order-in-progress bar | Customer site |
| Table QR | `/table/<token>` | Anyone | The QR names cafe, branch, table; this tab orders for that table; a bad token says it doesn't work, never why | Branches and tables (part) |
| Review order | `/c/nuk/checkout` | Anyone | Pickup or dine-in (Switch to pickup); quantity, Remove, note per line; lines that can't be ordered say why; server prices only; changed prices struck through; guest name or sign in; refused order says why; lost answer: **Try again** with the same key, never two orders | Order to payment |
| Order page | `/c/nuk/orders/<id>` | That customer only | Pickup number and status, four steps, time left to pay, payment, lines; Ready stands out (tab title "Ready: 042"); Cancel while unpaid; Order again; refund shown; re-read every 10 s while in progress | Order to payment |
| Your orders | `/c/nuk/orders` | Signed in or guest | In progress as cards, past as rows, **Load more**; guest told orders are kept on this device | Customer site |
| Explore | `/c/nuk/explore` | Anyone (when turned on) | Walk a street and the café in 3D, minimap, full map, waypoint, branches as districts; back to the menu | Customer site |

### Counter (`/c/nuk/counter`)

| Screen page | Routes | Who | What it can do | Today |
|---|---|---|---|---|
| Counter sign-in and branch choice | `…/counter/sign-in`, `…/counter` | Staff, Manager, Admin | Sign in; one branch goes straight to its queue, several pick one; an account from another cafe is told where to go | Roles (part) |
| Queue | `…/counter/<branch>` | Staff, Manager, Admin | **To pay · Preparing · Ready**, oldest first, refreshed every 10 s; three columns (tablet) or tabs with counts (phone); one action per card (Take payment, Mark ready, Complete); search; **Pause online orders** for a while, with a reason; new orders marked with a chime (mute in user menu); tab title counts orders to pay; refresh failing says when it last loaded, louder after 2 min; closed branch says when it opens; cards slide in and out | Order to payment |
| Take payment and cancel | (sheets on the queue) | Staff, Manager, Admin | Cash USD, cash riel, KHQR; cancel unpaid; cancel paid with how the money went back | Order to payment, Payments and KHQR |
| Finished today | `…/counter/<branch>/finished` | Staff, Manager, Admin | Today's completed and cancelled, newest first; search by number or name; All / Completed / Cancelled with counts; opens beside, in a panel, or full screen; read only | Order to payment |
| Sold out | `…/counter/<branch>/sold-out` | Staff, Manager, Admin | Switch off one version at a time; stays off until switched back; says since when and by whom; search, "Sold out" only, category chips; menu shows it on next load | Menu items |
| Manager tools | `…/counter/<branch>/tables`, `…/reports/*` | Manager, Admin | Dining tables and QR codes for this branch; branch reports, view and print (no CSV); staff see "No access to this page" | Branches and tables, Reports |

### Admin (`/c/nuk/admin`, Admin only)

| Screen page | Routes | What it can do | Today |
|---|---|---|---|
| Home | `admin` | Today per branch (paid sales against yesterday, orders, waiting, preparing); **Set up your cafe** while steps are left; shortcuts; every number links to its page | none |
| Menu items | `admin/products`, `…/products/<id>`, `…/new` | The full table in this plan's example: view, find, open, create and edit (four sections, price grid, add-ons), photo editor, row actions, Select mode, reorder | Menu items |
| Categories | `admin/categories` | A tree of groups and subcategories; search, status tabs, counts; three modes: browse (expand, row menus), select (Archive / Restore selected), reorder (drag, Move up / down, Save order or Discard); move to another parent only in Edit | Menu libraries |
| Options | `admin/options` | Option sets that make an item's versions; card per set; search set and value names; status tabs; create in a modal, then each change saves at once | Menu libraries |
| Add-ons | `admin/add-ons`, `…/add-ons/<id>` | Groups of extras with default prices and rules; a group's page: add-ons (price, Preselected, search, Add / Edit, Archive, Restore, Reorder) and Settings (name, selection rules, **Save changes**); tabs on phones | Menu libraries |
| Availability | `admin/availability` | When things can be ordered, as a weekly agenda per rule; search, status tabs | Menu libraries |
| Branches | `admin/branches`, `…/branches/<id>` | One branch opens at once, several are listed; **Add branch**; Settings tab (information, weekly hours, status cards, one **Save changes**, 409 keeps input); Dining tables tab (add, edit, archive, restore, QR show and download, new QR); a pause started at the counter shows here, and the owner can end it | Branches and tables |
| Shop designer (Studio) | `admin/studio`, `…/studio/<id>`, `admin/branches/looks` | Design the shop in 2D and see it in 3D; tables, walls, pieces, looks; layout history; starters; **Save layout** as one save; furniture looks library | Shop designer |
| Cafe profile | `admin/cafe` | Name and logo (crop); one **Save changes**; web address read only | Cafes and branches (part) |
| Staff | `admin/staff` | Everyone with access; table (rows on phones); filter by role and branch; **Add staff member**, **Edit access** (role, branches), **Reset password** (temporary password, shown once), **Disable** | Staff |
| Promotions | `admin/promotions`, `…/<id>`, `…/<id>/edit`, `…/new` | Cards with posters, phase tabs (Live first), search; editor (name, discount, on what, when, where, poster, live preview); save draft or publish; a promotion's page: results, details, poster download, Edit, Publish, End now, Delete draft, **Run again**, Post to channels | Promotions |
| Channels | `admin/channels` | Connect a Telegram channel with a one-time code; followers, state, Reconnect; Facebook shown as coming | Telegram and channels |
| Telegram | `admin/telegram` | Connect a private chat or staff group; state, last sent, **Send test**, Disconnect (asks), Reconnect; which chat gets which notification; delivery history | Telegram and channels |
| Payments | `admin/payments` | KHQR payments to review; KHQR at the counter; the riel rate (Change rate, history of 20; each payment keeps its rate) | Payments and KHQR |
| Reports | `admin/reports/summary`, `…/items`, `…/orders` | Summary (sales, orders, average, refunds, by hour or day, by method, current orders, best sellers, cancelled unpaid; print); Sales by item (sort by any column, totals row, 20 a page, CSV); Order history (search number; Type, Payment, Progress, Method filters, chips on phones; open an order beside; **Refund**) | Reports |
| Assistant | (panel in the admin) | A side panel: suggested questions for the page, answers streamed with buttons to the pages they mention, Stop, Try again, Clear chat; kept in this tab only, cleared when the account changes | Assistant |
| Platform support | `admin/support` | Let the platform team look for 24 h, read only; end it; who looked and when | Platform console |
| Sample data | `admin/sample-data` | Sample menu, hours and tables in one click; reset; local and staging only | none |
| Admin sign-in | `admin/login` | Sign in; **Keep me signed in on this device** (off by default) | Account security |

### Platform console (`/platform`, platform team)

| Screen page | Routes | What it can do | Today |
|---|---|---|---|
| Console sign-in and two-step | `platform/sign-in`, `platform/two-factor` | Sign in with the code; two-step required before any page; other accounts refused with where to go | Platform console |
| Overview | `platform` | Cafe counts and what needs the team, linked to the lists | Platform console |
| Cafes | `platform/cafes`, `…/<id>`, `…/new` | List with status and usage, search, filters, "No active owner"; a cafe's page (usage, owners, change address, pause, resume, add, remove, transfer owners, internal notes); create a cafe with its first branch and owner in one save (temporary password shown once) | Platform console |
| Accounts | `platform/accounts`, `…/<id>` | Every account, newest first; an account's page (cafes, sessions, ban or unban, sign out everywhere, temporary password, turn off two-step) | Platform console |
| Cafe requests | `platform/requests`, `…/<id>` | Waiting first; a request's page: Edit, Approve, Reject; nobody decides their own | Platform console |
| Activity | `platform/activity` | What the team did; filters in the URL; filtered to one cafe from its page | Platform console |
| System health | `platform/health` | Scheduled jobs, unsent messages, failing Telegram deliveries, Bakong token expiry; counts only; Refresh | Platform console |

## Behaviour pages

App-wide behaviours, each one page. Sources are the developer reference and the code; the page explains what a person sees.

| Behaviour page | Covers | Sources |
|---|---|---|
| Lists | Search, filters, status tabs, pages, rows per page, all in the URL (reload, Back, shared link keep your place); changing a filter goes to page 1; Clear filters; empty and no-match states; Grid / List remembered per browser | `usePaginatedQuery`, `useUrlTab`, `ListPagination`, `ListEmptyState`, ui.md §16, §16a |
| Select several | Select mode, the bar, partial failures stay selected | `useTableSelection`, `BulkActionsBar` |
| Reordering | Drag or Move up / down, Save order or Discard, refused when someone changed it | ui.md §17 Reordering |
| Forms | Errors on their fields, Save in the navbar or bottom bar, controls that save when changed, save continues after closing (**Reopen** on failure) | ui.md §17 Forms, Controls that save when changed |
| Unsaved changes and drafts | Leaving asks first (one question for all open forms); tab close and reload too; input kept from an earlier visit with **Restore** / **Discard** | `useUnsavedChanges`, `FormDraftAlert`, `form-drafts.client.ts`, app-behavior.md "Leaving with unsaved or in-flight work" |
| Two people change the same thing | Version check; refused save (409) keeps your input and offers **Reload** | app-behavior.md, every form's conflict alert |
| Several tabs and devices | A save in one tab refreshes the others at once; coming back to a tab after 5 s refreshes; reconnect refreshes; reference data kept for a minute; the moving bar while refreshing | `data-freshness.client.ts`, `RefreshBar`, app-behavior.md "Data freshness" |
| Sessions | Signing out in one tab signs out every tab; signed out by the server: the sign-in page says why, in the server's words; switching person; temporary password forces a change | `auth-sync.client.ts`, `session-boundary.client.ts`, app-behavior.md "Session loss" |
| Images | Pick a file (menu photos also take drop, paste and the phone camera); crop and zoom (slider, wheel, keys); frames; rotate; size and type limits; upload with the save | `ImageInput`, `ImageCropModal`, `PhotoEditorModal`, `useImageUpload` |
| Panels and dialogs | Modal, side panel, drawer; **Back** closes the panel instead of leaving the page; full screen on phones | `useOverlayBack`, `overlay-history.client.ts`, ui.md §17 Overlays |
| Double taps, retries, network | Buttons switch off while saving; orders and payments never twice; timeouts; offline banner; errors with **Retry** | `OfflineBanner`, `ApiErrorAlert`, app-behavior.md "API timeouts and retries" |
| New version | The banner after a deploy | `NewVersionBanner`, `new-version.client.ts` |
| Permissions | Hidden when not allowed, refused by the server anyway; "No access to this page"; another cafe's record is "not found" | roles page, app-behavior.md "Permissions" |
| Keyboard shortcuts | The list and where they work | `useShortcuts`, `ShortcutsHelp` |
| Phone, tablet, desktop | What changes by width (tabs vs columns, rows vs table, panel vs page) | `docs/reference/responsive-layout.md` |
| Light and dark, install, print | Colour mode, install as an app, what prints | app-behavior.md |

## Screen × behaviour grid (first pass, from a code scan)

A script followed each route's components inside `app/features` and looked for the shared pieces. It finds most uses but not all: behaviour that lives only in `app/components` (for example `<AccountSecurity>`) isn't counted. Each page confirms its row by reading the screen. Cross-tab refresh, sessions, offline and the new-version banner apply to every signed-in screen, so they aren't columns.

Columns: **URL** filters in the address, **Srch** search, **Page** pages, **View** Grid / List, **Bulk** select several, **Ord** reorder, **Warn** unsaved-changes warning, **Draft** restore earlier input, **409** changed by someone else, **Img** image crop, **Panel** dialogs and panels, **Auto** saves when changed, **Empty** empty state.

| Route | URL | Srch | Page | View | Bulk | Ord | Warn | Draft | 409 | Img | Panel | Auto | Empty |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| `admin/add-ons/[id]` |  |  |  |  |  | ● | ● |  | ● |  | ● |  |  |
| `admin/add-ons` | ● | ● |  |  |  |  | ● |  | ● |  | ● |  | ● |
| `admin/availability` | ● | ● |  |  |  |  | ● |  | ● |  | ● |  | ● |
| `admin/branches/[id]` |  | ● |  |  |  |  | ● | ● | ● |  | ● | ● | ● |
| `admin/branches` |  | ● |  |  |  |  | ● |  | ● |  | ● | ● | ● |
| `admin/branches/looks` |  |  |  |  |  |  | ● |  | ● | ● | ● | ● |  |
| `admin/cafe` |  |  |  |  |  |  | ● |  | ● | ● |  |  |  |
| `admin/categories` | ● | ● |  |  | ● | ● | ● |  | ● |  | ● |  | ● |
| `admin/change-password` |  |  |  |  |  |  | ● |  |  |  |  |  |  |
| `admin/channels` |  |  |  |  |  |  |  |  |  |  | ● |  |  |
| `admin/options` | ● | ● |  |  |  |  | ● |  | ● |  | ● | ● | ● |
| `admin/payments` |  |  |  |  |  |  | ● |  |  |  | ● |  |  |
| `admin/products/[id]` |  |  |  |  |  | ● | ● | ● | ● | ● | ● |  |  |
| `admin/products` | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● |  | ● |
| `admin/promotions/[id]/edit` |  |  |  |  |  |  | ● |  | ● | ● | ● |  |  |
| `admin/promotions/[id]` |  |  |  |  |  |  | ● |  |  |  | ● |  |  |
| `admin/promotions` | ● | ● |  |  |  |  |  |  |  |  |  |  | ● |
| `admin/promotions/new` |  |  |  |  |  |  | ● |  | ● | ● | ● |  |  |
| `admin/reports/items` | ● | ● | ● |  |  |  |  |  |  |  | ● |  | ● |
| `admin/reports/orders` | ● | ● | ● |  |  |  | ● |  |  |  | ● |  | ● |
| `admin/reports/summary` | ● |  |  |  |  |  |  |  |  |  | ● |  |  |
| `admin/sample-data` |  |  |  |  |  |  |  |  |  |  | ● |  |  |
| `admin/staff` | ● | ● | ● |  |  |  | ● |  |  |  | ● |  | ● |
| `admin/studio/[id]` |  | ● |  |  |  | ● | ● |  | ● | ● | ● | ● |  |
| `admin/studio` |  |  |  |  |  |  |  |  |  |  |  |  | ● |
| `admin/telegram` |  |  |  |  |  |  |  |  |  |  | ● |  |  |
| `checkout` |  |  |  |  |  |  |  |  |  |  | ● |  |  |
| `counter/[branchId]/finished` |  | ● |  |  |  |  | ● |  |  |  | ● |  |  |
| `counter/[branchId]` |  |  |  |  |  |  | ● |  |  |  | ● |  |  |
| `counter/[branchId]/reports/items` | ● | ● | ● |  |  |  | ● |  |  |  | ● |  | ● |
| `counter/[branchId]/reports/orders` | ● | ● | ● |  |  |  | ● |  |  |  | ● |  | ● |
| `counter/[branchId]/reports/summary` | ● | ● | ● |  |  |  | ● |  |  |  | ● |  | ● |
| `counter/[branchId]/sold-out` |  | ● |  |  |  |  | ● |  |  |  | ● |  |  |
| `counter/[branchId]/tables` |  | ● |  |  |  |  | ● |  | ● |  | ● | ● | ● |
| `counter/change-password` |  |  |  |  |  |  | ● |  |  |  |  |  |  |
| `explore` |  |  |  |  |  |  |  |  |  |  | ● |  |  |
| `c/nuk` (customer menu) |  | ● |  |  |  |  |  |  |  |  | ● |  |  |
| `orders/[id]` |  |  |  |  |  |  |  |  |  |  | ● |  |  |
| `orders` |  |  |  |  |  |  |  |  |  |  | ● |  |  |
| `cafes/request` |  | ● |  |  |  |  | ● |  |  |  |  |  |  |
| `platform/accounts/[id]` |  |  |  |  |  |  |  |  |  |  | ● |  |  |
| `platform/accounts` | ● | ● | ● |  |  |  |  |  |  |  |  |  | ● |
| `platform/activity` | ● | ● | ● |  |  |  |  |  |  |  |  |  | ● |
| `platform/cafes/[id]` |  | ● |  |  |  |  | ● |  | ● |  | ● |  |  |
| `platform/cafes` | ● | ● | ● |  |  |  |  |  |  |  |  |  | ● |
| `platform/cafes/new` |  | ● |  |  |  |  | ● |  |  |  | ● |  |  |
| `platform/change-password` |  |  |  |  |  |  | ● |  |  |  |  |  |  |
| `platform/requests/[id]` |  | ● |  |  |  |  | ● |  | ● |  | ● |  |  |
| `platform/requests` | ● | ● | ● |  |  |  |  |  |  |  |  |  | ● |

None detected (simple pages, or behaviour lives in shared components the scan skips): `admin/account-security`, `admin`, `admin/login`, `admin/reports`, `admin/support`, `counter/[branchId]/reports`, `counter/account-security`, `counter`, `counter/sign-in`, `cafes`, `email-verified`, `forgot-password`, `google-callback`, `/` (site home), `platform/health`, `platform`, `platform/sign-in`, `platform/two-factor`, `reset-password`, `sign-in`, `sign-up`, `table/[token]`, `verify-email`.

## How it's built (section 5)

For interviews and for the owner. Told from `docs/server/*`, `docs/decisions.md` and the reviews; technical terms allowed. Diagrams are flowcharts, ERDs and sequence diagrams.

| Page | Picture | Sources |
|---|---|---|
| The system at a glance | Flowchart: browser → Cloudflare Worker (Nuxt, Nitro, oRPC API) → D1 and R2; scheduled jobs (outbox, expiry) → Telegram, Bakong | `docs/server/architecture.md`, `nuxt.config.ts` |
| A request, step by step | Flowchart: route → auth → tenant scope → permission → service → repository → D1 | `docs/server/architecture.md`, `docs/server/repositories.md` |
| Data model | ERD: cafe, branch, menu (items, versions, options, add-ons), order, payment, staff | `docs/server/data-model.md` |
| Sign-in and sessions | Sequence: sign in, two-step, session cookie, sign-out in every tab | `docs/server/security.md`, app-behavior.md "Session loss" |
| Cafes never see each other | Flowchart: every query scoped by cafe; another cafe's id is "not found" | `docs/server/security.md` |
| Two people save the same record | Sequence: version check, 409, Reload | app-behavior.md, `docs/reviews/api-reliability-handoff-2026-12-01.md` |
| One order, never two | Sequence: idempotency key, lost answer, Try again | `docs/reviews/checkout-concurrency-2026-11-02.md` |
| KHQR payment | Sequence: customer, server, Bakong, counter | `docs/plans/khqr.md`, `docs/reviews/payment-reliability-2026-11-03.md` |
| Key decisions | 6–8 decisions, each **Problem → Decision → Tradeoff** | `docs/decisions.md` |
| How it's tested and run | Unit, e2e, content tests; staging; backups and the restore drill; monitoring | `docs/guides/verification.md`, `docs/server/operations.md` |

## Steps

Done in one batch (owner, 2026-12-09): steps 1 to 6. Step 7 is next.

1. **This inventory.** The owner reviews the screen list, the behaviour list and the grid. Missing screens or capabilities are added here first.
2. **Decision.** D300. Turning on Cloudflare Access for staging is the owner's step (D244).
3. **Pilot.** The **Menu items** screen page in the full template, the **Lists** behaviour page, and the Overview with the system map. The owner checks the depth on staging before the rest.
4. **Admin screens**, then Counter, Customer site, Platform console, Site and accounts. Each existing area page is split into its screen pages; rule and test labels (`ITEM-R1`, `SHARED-T3`) keep their names so QA files that cite them still work.
5. **Behaviour pages**, the **Uses** box on every screen page, and the grid on the Overview (checked by hand per page).
6. **How it's built**, then the demo script (a 5-minute tour and a 15-minute deep dive, with the test data they need).
7. **Flow depth (D302).** Every flow page rewritten to the [flow docs standard](../guides/flow-docs.md), one area per PR: Table QR done (the reference example, with its flow map and pictures, D304), Review order next, then the rest of the order flow. Later: one app map linking every flow's map.
8. **Screenshots from the e2e tests** for what moves (crop and zoom, banners, the queue), so they're regenerated when the screens change.

## Open questions

- State diagrams for lifecycles are used (order, promotion, request, tables, statuses).
- Field-level detail: every field and its validation message on each screen page, or only where a rule matters? Recommended: only where it matters; the rest stays in the forms.
- A public copy for sending a link to outsiders: only when needed.
