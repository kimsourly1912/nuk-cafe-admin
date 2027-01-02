# App-wide behavior

← [API Reference](./README.md)

Things the app shell does for every page, so features don't have to. Each section lists the cases it handles, and where they're tested. **If you change one of these, update the case table and its e2e test.**

**Paths on this page are inside a cafe** (D141): `/admin/login` means `/c/<slug>/admin/login`, `/counter/…` means `/c/<slug>/counter/…`, the menu `/` means `/c/<slug>`.

## Cafe addresses

Every cafe's pages live under its address (D141, [plan](../plans/multi-tenant.md)): the menu `/c/<slug>`, `/c/<slug>/checkout`, `/c/<slug>/orders/…`, `/c/<slug>/admin/…`, `/c/<slug>/counter/…`. The platform's own pages have none: the account pages (`/sign-in`, `/sign-up`, `/verify-email`, `/email-verified`, `/forgot-password`, `/reset-password`) and a table's QR link (`/table/<token>`). Feature code names a page inside the cafe and turns it into an address with **`useTenantPath()`**:

```ts
const tenantPath = useTenantPath()
await navigateTo(tenantPath(`/admin/add-ons/${group.id}`)) // /c/nuk/admin/add-ons/…
```

`useTenantSlug()` is the cafe of the page on screen and throws on a page without one; shared shell code (the app shell, `useCafe`, drafts) reads `useOptionalTenantSlug()`, `null` there. Nothing guesses a cafe (D221): `tenantPath` throws on the platform's pages too; `tenantUrl(slug, path)` and `splitTenantUrl(url)` (`app/utils/tenant-path.ts`) are the pure versions. Features' sidebar entries (`navigation.ts`) stay inside the cafe; the layout gives them the address. A lint rule refuses a bare cafe page in a link (`to="/admin…"`, `navigateTo('/checkout')`, `{ to: '/orders' }`); API paths (`apiFetch('/admin/…')`) aren't links and get the cafe from `apiFetch` itself ([data fetching](./data-fetching.md#apifetch)).

| Case | Handled | Test |
|---|---|---|
| A page of a cafe | Its API calls go to `/api/c/<slug>/…`: the browser reads the cafe from its own address (not the router's, which a route middleware runs ahead of), server rendering from the request's | e2e `cafes.test.ts` (both checked to fail with the default cafe instead) |
| An address that names no cafe (`/c/nowhere`), or a paused cafe | 404 / 403 page, from the server before rendering (`server/middleware/31.cafe-pages.ts`); their own pages come in T2 | e2e `cafes.test.ts` |
| The cafe's address changes while a page is open (D319) | Its next request is forwarded to the new address, so nothing fails. The page then opens there by itself, with the cart, the checkout attempt and kept form drafts. While something typed, a dialog, a save or an uncertain order is open, it stays and says "This cafe has moved" with **Open it now** | e2e `cafe-moved.test.ts` |
| The platform pauses the cafe while a page is open (D323) | **Order page, Orders:** the order stays, with a note that the cafe is paused; what leads to a new order goes. **Counter:** the bar "This cafe is paused: no new orders. You can finish the ones below"; Sold out and the manager's tools under More go. **Admin:** a strip with **Open the counter** and **Refund an order**; every other page is the paused page. **Checkout:** placing is refused in words, and the same try works after Resume | e2e `cafe-paused.test.ts` |
| The platform resumes the cafe (D323) | Open pages ask every 30 seconds, and on return to the tab. The paused page loads again; the others refresh their data. Nobody has to reload | e2e `cafe-paused.test.ts` |
| A branch is over the cafe's plan (D328) | **Menu:** opens, also from a table's code, with "This branch isn't taking online orders"; nothing can be added. **Checkout:** stays at its branch, keeps the items and says to choose another branch. **Counter:** the bar "This branch is locked by the cafe's plan: no new orders. You can finish the ones below"; its other pages lead to the queue. **Admin:** a Locked badge in the list; settings and tables read only. All of it opens by itself after a renewal | e2e `plan-locks.test.ts` |
| A person is over the cafe's plan (D328) | The counter's sign-in page says "You can't use this counter at the moment. Ask the cafe's owner." with **Check again**; they stay signed in. Staff shows the owner a Locked badge and who is locked; disabling someone opens the next person | e2e `plan-locks.test.ts` |
| An address in another case (`/C/nuk`, `/c/NUK`, `/TABLE/<token>`) | 404: pages match their exact case and slugs are lowercase, so the cafe check can't be skipped (D226) | e2e `cafes.test.ts` |
| The site's root (`/`) | The platform's page, never a cafe's (D221): a landing page: Angder's header with Sign in → Your cafes for owners and staff, "A better way to order from your cafe" with the storefront picture and "Looking for a cafe?" for customers, and "How it works" in three steps (`PlatformHomePage`, `shop` layout). The same for everyone: server-rendered without a session, no cafe and no list of cafes, cached for an hour (`swr`). A refused `?redirect=` after signing in lands here; the account pages' Back to it reads "Back to home" (`accountBackLabel`) | e2e `platform-home.test.ts`, `cafes.test.ts`, `shop-account.test.ts`, `accessibility.test.ts`; unit `account.test.ts` |
| Terms and Privacy (`/terms`, `/privacy`) | The platform's public pages, in the home page's header and footer (`SiteFrame`), server-rendered and cached like it. The words are the owner's, one file each in `app/features/platform/content/`; change `updated` with them. Linked from the footer and sign-up (new tab), never from inside a cafe (D348). The contact email is `NUXT_PUBLIC_CONTACT_EMAIL`; while it is empty the sentence says it will be added (`ContactSentence`) | e2e `legal.test.ts`, `html-validity.test.ts`, `accessibility.test.ts`; unit `legal.test.ts` |
| An address from before cafe addresses (`/admin/…`, `/counter/…`, `/checkout`, `/orders/…`) | Not found (D221): they no longer redirect to a default cafe; production never had them | e2e `cafes.test.ts` |
| A table's QR code | `/table/<token>` asks `/api/tables/<token>`, which names the cafe; the tab keeps the table and opens that cafe's menu | e2e `cafes.test.ts` |
| A table scanned 4 hours ago or more (or saved without a time), still in this tab (D338) | Checkout asks "Are you still at Table 5?" and Place order waits: **Yes** counts 4 hours again; someone who moved scans the code on the new table (D345). The cart stays | e2e `shop-checkout.test.ts` |
| A table scanned at another cafe or branch, still in this tab | Shown and used only at its own branch (branch ids are unique across cafes); the menu shows Pickup elsewhere | e2e `shop-checkout.test.ts` |
| The account pages (no cafe in their address) | Return to `?redirect=` when it's a cafe's customer page or a table link (never a workspace, another site or a sign-in page); "Back to the menu" is that page's cafe, else the platform's page `/` (`useAccountHome`, D221). They read who is signed in from Better Auth's session (`useAccountSession`), never a cafe's `/shop/me`, which would make the person that cafe's member. Email links carry `?redirect=` back to the cafe | unit `account.test.ts`, e2e `shop-account.test.ts` |
| A table QR that doesn't work | Says so; no link to any cafe's menu, since its cafe is unknown (D221) | e2e `shop-menu.test.ts` |
| A cafe's API called from a page without a cafe | Throws in `apiPath` (D221) instead of calling a default cafe's API | unit `api-path.test.ts` |
| Moving to another cafe | A full page load (the address changes before the app starts again); no in-app switch until T2 | — |
| Telegram's buttons | Built on the server with the cafe's address (`cafeSiteUrl`) | server `notifications.delivery.test.ts` |

- [Cafe addresses](#cafe-addresses): every cafe's pages under `/c/<slug>`
- [Browser tab titles](#browser-tab-titles)
- [Data freshness](#data-freshness): other tabs, returning to the tab, reconnect
- [Offline banner](#offline-banner)
- [A new version deployed](#a-new-version-deployed): Reload offered, the next page loads it (D149)
- [Browser errors reported](#browser-errors-reported): into Workers Logs (D149)
- [Installable counter and admin](#installable-counter-and-admin): a manifest per cafe (D202)
- [Leaving with unsaved or in-flight work](#leaving-with-unsaved-or-in-flight-work)
- [Session loss](#session-loss): including login/logout across tabs
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Icons](#icons)

Context that shapes these choices: the portal stays **open all day** on counter tablets and managers' laptops, several staff members edit the same menu, the screen can be **seen by customers**, and cafe **wifi drops**.

---

## Browser tab titles

Every tab reads `<Page> · <cafe> Admin` (the counter `· <cafe> Counter`, the customer site `· <cafe>`, the platform console `· Angder`), so staff with several tabs open can tell them apart. The cafe's name is its own (`useCafe()`, D143): never written into a page, and the tab follows a rename at once (the template is a computed, so unhead re-applies it).

Source: `app/app.vue` (`useHead` + `titleTemplate`), `app/types/page-meta.d.ts`, `app/error.vue`. E2E: `test/e2e/app-shell.test.ts`, `cafe-profile.test.ts`, `cafes.test.ts`.

**Every route file sets `title`:**

```ts
// app/pages/c/[slug]/admin/categories/index.vue
definePageMeta({ title: 'Categories' })
```

| Case | Tab title |
|---|---|
| Route file with `title` | `Categories · NUK Cafe Admin` |
| Route file without `title` | `NUK Cafe Admin` (add one) |
| Before the cafe's name has loaded | `Categories · Admin` |
| Unknown route / fatal error (`error.vue`, rendered instead of `app.vue`) | `Page not found · NUK Cafe Admin` / `Something went wrong · NUK Cafe Admin` |
| An address that names no cafe / a paused cafe (D143) | `Cafe not found` / `Ordering is paused · Quiet Corner` |
| Login | `Sign in · NUK Cafe Admin` |

A detail page can override it with `useHead({ title: () => product.value?.name })` in its page component.

---

## Data freshness

Lists stay current in three ways. This is the model TanStack Query, SWR and Pinia Colada use (refetch on visibility when data is stale, and on reconnect), plus cross-tab invalidation:

1. **A save in another tab of this browser** refreshes the same lists in every other tab **at once**, whether the tab is in the background or in a window side by side. `invalidate()` sends the feature names (never data) over a `BroadcastChannel`.
2. **Returning to the tab** refetches data loaded **more than 5 seconds ago**. This covers changes made by other staff on other devices.
3. **The connection coming back** refetches everything loaded, and so does **a page the browser brings back from its back/forward cache**, however young its data is (D334).

Reference data (categories, option sets, add-on groups, availability rules, branch options; on the customer site the menu and its branches) is also **kept between visits** for a minute (D173): opening it again shows it without a request; after a minute it's shown and refetched behind it. Any change we know of (a save here or in another tab) means the kept copy is never shown again.

Source: `app/plugins/data-freshness.client.ts` (VueUse `useBroadcastChannel`, `useDocumentVisibility`, `useOnline`), `app/utils/invalidate.ts` (`invalidate`, `invalidateInThisTab`, `invalidateAll({ olderThanMs })`, per-key load bookkeeping recorded by `useApiQuery`). E2E: `test/e2e/freshness.test.ts`, `request-budget.test.ts`. Decisions: [D22](../decisions.md), [D173](../decisions.md#d173-reference-data-kept-between-visits-a-querys-first-fetch-joins-a-running-one-2026-10-17).

| Case | Behavior |
|---|---|
| Create/edit/delete in tab 1, tab 2 shows the same list | Tab 2 refetches immediately (no need to switch to it) |
| Same, with two windows side by side | Same: the broadcast doesn't depend on visibility. A visibility-only approach misses this case: no `visibilitychange` fires between two visible windows |
| Tab 2 shows another page (Overview) | Nothing. The list loads fresh when opened (kept reference data too: it's marked changed, D173) |
| Reference data opened again within a minute (D173) | Shown from what was kept, no request |
| … after a minute | Shown at once, refetched behind it (`refreshing`) |
| … after a save of ours, or another tab's | Loaded fresh (loading state), never the kept copy |
| … after its last load failed (any error, a 403 included) | Loaded fresh |
| Two components of one page share a query (a form and its section) | One request: the second joins the first's load (D173) |
| Bulk delete of 10 in tab 1 | One message after the 30ms merge window → one refresh per list in tab 2 |
| The tab that saved | Refreshes once (its own `invalidate`). It doesn't receive its own message, and a received message is never re-sent (`invalidateInThisTab`), so there's no ping-pong |
| Change made on **another device** | Picked up when the user returns to the tab (if the data is ≥ 5s old), or on the next navigation |
| Quick tab switch (data < 5s old) | No refetch |
| Tab visible again while offline | Nothing now; the reconnect refetch covers it |
| Connection lost → back | Every loaded query refetches (and the offline banner hides) |
| Refetch while rows are shown | Old rows stay on screen, dimmed under the header's moving bar (`<RefreshBar>`, D206); `refreshing` is true, not `loading` |
| Refetch while a form is open | Form input is untouched (forms copy data into their own state). The list behind it updates |
| Session expired while away | The refetch gets 401 → redirect to login (see [Session loss](#session-loss)). A workspace page also checks its session itself: see "A workspace tab comes back" there |
| Browser without `BroadcastChannel` | Only return-to-tab and reconnect refetches (every supported browser has it: Safari ≥ 15.4) |
| Malformed message on the channel | Ignored (must be `{ features: string[] }`) |

**Why not the alternatives** (researched 2026-09-26, see D22):
- Listening to `focus` instead of `visibilitychange`: `focus` also fires after alert/confirm dialogs, file pickers, iframes and DevTools, which causes needless refetches. TanStack Query dropped it for this reason.
- Syncing **data** between tabs (TanStack's `broadcastQueryClient`): experimental, fails on non-cloneable values (Vue proxies, Files), and puts cached data on the channel. Sending only feature names is enough: each tab refetches with its own cookies.
- Polling: costs requests all day for changes that are rare. Live screens poll on their own (`useIntervalFn`, visible tab only): the counter's queue (D102) and a customer's order in progress (D114). Server push is planned for later ([plans/live-updates.md](../plans/live-updates.md)).
- Server push (WebSocket/SSE): the only way to see another device's change instantly. The backend has no such endpoint today.

---

## Offline banner

While the browser reports no connection, a banner at the bottom reads "You're offline: changes can't be saved until the connection is back".

Source: `app/components/OfflineBanner.vue` (mounted in `app/app.vue`, so it shows on login too; stacked under the new-version notice, D149). E2E: `test/e2e/freshness.test.ts`.

| Case | Behavior |
|---|---|
| Connection lost | Banner appears (`role="status"`) |
| Connection back | Banner hides, data refetches |
| Save while offline | Not blocked: it fails with the network-error toast ("Can't reach the server…"). The banner explains why |
| "Online" but the API is down | No banner (the browser only knows about the network). Load errors show `ApiErrorAlert` with Retry |

---

## A new version deployed

Tabs stay open all day while new builds are deployed (D149). Every tab asks every 5 minutes whether the deployed build is newer than its own (Nuxt's `builds/latest.json`, `experimental.checkOutdatedBuildInterval` in `nuxt.config.ts`).

Source: `app/plugins/new-version.client.ts` (records Nuxt's `app:manifest:update` in `useNewVersion()`), `app/components/NewVersionBanner.vue` (mounted in `app/app.vue`), `app/middleware/00.new-version.global.ts` and `app/composables/usePageReload.ts`. They do what Nuxt's chunk-reload plugin did (off: `emitRouteChunkError: 'manual'`), after asking the server first (D338). E2E: `test/e2e/reliability.test.ts`.

| Case | Behavior |
|---|---|
| A newer build deployed, in the admin, the counter or the platform console | "A new version of the app is ready" at the bottom, with **Reload** and **Later** (`role="status"`) |
| Reload with unsaved input | The browser's "Leave site?" first (the leave guard) |
| Later | Hidden for an hour, then shown again (D338) |
| The next move to another page (any route change, a filter in the URL too) | A full page load at that address (after the route guards: a dirty form is asked about first). The same address at most once in 10 seconds, so it never loops. A save still in flight gets the browser's "Leave site?" |
| The server doesn't answer within 5 seconds (`GET /api/health`; its 503 is an answer) when Reload is pressed, another page is opened or a page's file is gone | Nothing is loaded or asked: the page stays with what was typed, and a message says "Can't reach the server. You're still on this page. Try again when the connection is back." |
| The customer site | Nothing shown: the next page loads the new build |
| No newer build | Nothing; route changes stay in the app |
| Offline at the same time | Both notices, stacked |
| A test build | Nuxt's check is compiled out (`import.meta.test`); the e2e tests call `app:manifest:update` as the check would |

---

## Installable counter and admin

The counter and the admin install as the cafe's own apps (D202, [plan](../plans/installable-app.md)): a home-screen icon, full screen, no address bar. Their pages link `/c/<slug>/counter.webmanifest` or `/c/<slug>/admin.webmanifest` (`webManifestPath`), built from the cafe's public profile by `webManifest` in the tenants feature. No service worker: nothing is cached, and the new-version notice above works as in a tab.

Source: `app/app.vue` (the manifest link, `apple-touch-icon`, `apple-mobile-web-app-title`, `theme-color` from the chosen color mode), `server/routes/c/[slug]/{counter,admin}.webmanifest.get.ts`, `server/features/tenants/web-manifest.ts`, icons in `public/pwa/`. Tests: server `web-manifest.test.ts`, e2e `cafes.test.ts`.

| Case | Behavior |
|---|---|
| A counter or admin page (its sign-in too) | Links its own cafe's manifest; the customer site and the platform console link none |
| The manifest | `id` and `start_url` `/c/<slug>/<counter or admin>`, `name` "<cafe> Counter" / "<cafe> Admin", scope the workspace itself (D204; Your cafes and the account pages open with the browser's bar), `standalone`, one platform icon for every cafe (D204); `application/manifest+json`, `no-cache` |
| Unknown cafe · paused cafe · former address | 404 · its own manifest (the installed counter works, the installed admin opens on the paused page, D323) · 302 to the current address (the cafe-pages middleware); an app installed from it opens there with the browser's address bar until it is installed again (D319) |
| Two cafes, or a cafe's counter and admin, on one tablet | Separate apps: no app's scope covers another's start page (D204). An app installed before D204 (scope `/`) blocks the others until reinstalled |
| The cafe renamed | The next manifest check picks it up on Android; iOS keeps the name given at install |
| Offline at start | The browser's own offline page; once loaded, the offline banner |
| **Install app** in the user menu (D203) | The browser's own install dialog when it offered one; else a modal with the steps for this device. Hidden inside the installed app (`useInstallApp`) |

---

## Browser errors reported

An error nobody caught in the browser is sent to `POST /api/client-errors` and written to Workers Logs as "Browser error" (D149). Use the source, fixed error code, app area, build ID when available and the request ID to correlate reports. The browser sends an origin-only referrer and omits cookies.

With a Sentry DSN set, the same errors, and one that keeps the app from starting (`app:error`), also go to [error tracking](../server/operations.md#error-tracking-d331) (D331, `useErrorTracking` in `app/utils/error-tracking.ts`). Its code loads at the first error. Tests: unit `test/unit/error-tracking.test.ts`, e2e `test/e2e/error-tracking.test.ts`.

Source: `app/plugins/errors.ts` (still toasts "Unexpected error" as before), `app/utils/client-errors.ts`, `server/api/client-errors.post.ts`. Tests: unit `test/unit/client-errors.test.ts`, e2e `test/e2e/reliability.test.ts`.

| Case | Behavior |
|---|---|
| Vue's error handler, an uncaught script error, an unhandled rejection | Reported (`kind`: `vue`, `error`, `rejection`) |
| Our API's failure (`ApiError`) | Not reported: the server logged it (and alerts on a 5xx, D119) |
| A cancelled request (`AbortError`), an image that fails to load, another site's "Script error." | Not reported |
| The same source, code and app area again | Once per page load, with at most 10 reports total |
| The report fails (offline, rate limited) | Dropped silently |
| Someone posts reports by hand | Subject to the origin check, a strict schema and a dedicated per-address rate limit. Reports go to Workers Logs only |
| In an e2e test with `mockApi` | An unexpected browser error shows up as an unmocked `POST /client-errors`, failing the test |

---

## Leaving with unsaved or in-flight work

Two checks share one `beforeunload` listener (`app/plugins/leave-guard.client.ts`), attached only while needed:

- **Saves in flight** (`usePendingMutationCount() > 0`): only the browser's "Leave site?" on tab close/reload. In-app navigation is fine, because saves continue in the background.
- **Unsaved form input**: our "Discard unsaved changes?" dialog on route change, modal close and logout, plus the browser's dialog on tab close/reload.

Every case is in [Forms: unsaved changes → Edge cases](./forms.md#edge-cases).

When leaving happens anyway (a crash, a dropped tab, an expired session), the **long forms** (the menu item editor, branch settings) keep what was typed in the browser and offer it back the next time they open, per cafe and person; a voluntary log out removes every draft ([Drafts kept in the browser](./forms.md#drafts-kept-in-the-browser), D151).

---

## Session loss

| Case | Behavior |
|---|---|
| Session expired (401 from any request) | The identity ends (`useSessionIdentity().change('logout')`, `plugins/api.ts`) → redirect to `/admin/login?redirect=<current page>`. No refresh or retry: Better Auth keeps a live session's cookie fresh itself, so a 401 means it's over. **No unsaved-changes dialog**: staying isn't possible. Open form modals close, toasts clear (see the transition contract below) |
| A workspace sign-in ended (401 `SESSION_EXPIRED`: a day from sign-in (D243), 30 days kept (D286), or five wrong passwords in Confirm it's you (D246)), on arrival or mid-use | Same as a 401, and the admin, counter or console sign-in page shows the server's sentence above the form (`<SignInEndedAlert>`, `role="status"`): "Your sign-in has ended. For security, sign in again to continue." It goes when that page is left, signed in or not; a plain 401 shows nothing. Typical case: an owner signed in on the menu more than a day ago opens **Admin workspace** from the account menu (D299; e2e `auth.test.ts` → "an ended sign-in says why", `session.test.ts`) |
| Admin access removed mid-session (403 `NOT_ADMIN`; changing someone's access or disabling them also deletes their sessions, so usually a 401) | Same as a 401 |
| The session ends while checkout is open | An account's order leaves the screen and waits for its next sign-in: "Your order is empty" says so, with **Sign in**, which comes back to checkout (D334). A guest's stays, and `useCheckout` asks for its prices again (e2e `shop-checkout.test.ts`) |
| A workspace tab comes back (D334) | It checks its session with the same `GET …/me` as on opening: when the last answer is a minute old or more, so at most once a minute per tab, and always when the browser restores the page from its back/forward cache. Signed out, or a support visit that ended: its sign-in. No answer (offline, 429, 500) signs nobody out, and the next return asks again. The counter's branch picker checks at every return by itself. The customer site needs no extra request: its account is a query (`plugins/session-return.client.ts`, e2e `session-return.test.ts`) |
| Many requests fail at once | One session change: `plugins/api.ts` ends the identity only while someone is still signed in, so the later 401s change nothing |
| A customer signs in on the admin (or counter) sign-in | `/api/admin/me` answers 403 and `/api/me/cafes` names no cafe; the account is signed out again and the form says "This account doesn't have access to the admin app." (e2e `auth.test.ts`, both `NOT_ADMIN` and the route gate's `FORBIDDEN`; `counter.test.ts` on the real server) |
| A manager, staff member or another cafe's owner signs in on the admin sign-in (or another cafe's staff on the counter's) | 403, but `/api/me/cafes` names a way on: the account **stays signed in** and `<WorkspaceRefused>` replaces the form: "No access to the admin app", why, "Signed in as <email>", **Open the counter** (this cafe's), **Your cafes** (another cafe), **Use another account** (signs out, the empty form again) (D239; e2e `your-cafes.test.ts`, `cafes.test.ts` on the real server) |
| A platform team account (super admin) signs in on a cafe's admin or counter sign-in | 403; stays signed in; the panel says it's a platform account, which doesn't open a cafe's data, with **Open the platform console** and Use another account (D239; e2e `your-cafes.test.ts`) |
| An account off the platform team signs in at the console (`/platform/sign-in`) | `/api/platform/me` answers 403. Works at a cafe: **stays signed in**, `<WorkspaceRefused>` with the platform's header, "No access to the platform console", "This account isn't on the platform team", **Your cafes**, Use another account. Works nowhere (a customer): signed out again, "This account doesn't have access to the platform console." The check failed: kept, Try again (D241; e2e `your-cafes.test.ts`, `platform.test.ts`; `cafes.test.ts` on the real server, where the console API still answers 403) |
| Opening the console already signed in by an account off the team | Sent to its sign-in: the same panel at once; a customer gets "Only the platform team uses the console." with **Back to home** (`/`), session kept. A platform team account whose check failed for another reason gets the form, never a refusal (D241) |
| A staff account on its temporary password signs in on the customer site (`/sign-in`) | Stays signed in: "This account still has a temporary password. Choose a new one in <cafe>'s counter (or admin app, or the platform console), then sign in here." with **Change password**, a full page load to that workspace's change-password page (the first active cafe's admin, else its counter, else the console for the team). Every other request is still refused (403 `PASSWORD_CHANGE_REQUIRED`), and the store shows it signed out. No workspace opens, or the check fails: signed out again with the general message (Q3, D241; e2e `shop-account.test.ts` on the real server) |
| Your cafes (`/cafes`) | "Choose a cafe to continue." One row per cafe: its logo, its name (wrapping when long) and an Owner or Staff badge (an owner is an account that opens the admin app); under them one button per workspace it may open, **Admin** and/or **Counter**, in equal widths. A paused cafe has the Paused badge, what that means and only its **Counter** button (D323). With no cafe: the cafe illustration, "You don't have access to a cafe yet", **Switch account** (signs out, then sign-in with `?redirect=/cafes`) and **Back to home**. "Signed in as <email>" at the bottom. One skeleton until the cafes, the session and the platform role answer (D238). Signed out: sign-in first (D144 follow-up 2026-11-02; e2e `your-cafes.test.ts`) |
| Your cafes for a platform team account | **Open the platform console** in the footer: primary with no cafe ("This is a platform team account: its work is in the platform console."), outline beside its cafes (Q5, D241; e2e `your-cafes.test.ts`) |
| Opening a workspace already signed in by an account it refuses (a platform account, a manager on `/admin`, a signed-in customer) | Sent to its sign-in, which shows a skeleton, then the same panel at once instead of the form; with nothing to offer, "Only <cafe>'s owners use the admin app", **Back to <cafe>'s menu** (primary, the safe page) and Use another account; the session is kept, since it was signed in on purpose elsewhere (D239, D241; e2e `your-cafes.test.ts`, `cafes.test.ts` on the real server: a reload of the sign-in) |
| A refused sign-in whose `/api/me/cafes` check fails (the network) | The session is kept; the panel says "We couldn't check where this account works" with **Try again**, which runs the whole check again: in → on to the workspace; somewhere else → the panel says where; nowhere (a customer) → signed out with the form's message (Q1, Q4, D241; e2e `your-cafes.test.ts`) |
| Another tab changes the account while the panel shows | When this tab comes back into view, the panel reads the session again: another refused account → its email and ways on; signed out or now let in → the form (an admin signed in elsewhere is sent on by auth-sync) (E3, D241; e2e `your-cafes.test.ts`) |
| Two-step sign-in (D188) at a workspace that refuses the account | The refusal comes after the code, as after a password (E1; e2e `two-factor.test.ts`) |
| Signed in on a temporary password, or a route answers 403 `PASSWORD_CHANGE_REQUIRED` | Every admin page goes to `/admin/change-password` until it's changed ([auth → change-password page](./auth.md#public-pages-and-the-change-password-page)) |
| Better Auth refetches its own session (startup, tab focus) | No effect on the staff session: separate state keys (`staff-session:*` vs the module's `auth:*`) |
| Log out with unsaved input | Asks first ([`useLeaveGuard`](./forms.md#useleaveguard)), **before** calling the backend |
| **Logged out in another tab** | This tab goes to `/admin/login?redirect=<current page>` at once. Unsaved input in this tab is lost without a dialog (the session is gone for every tab) |
| **Logged in in another tab** | Tabs waiting on `/admin/login` continue to their `redirect` target. Logged-in tabs re-read the session (it may be a different staff member now) |
| Session expires in one tab | Only that tab redirects. The others find out on their next request or return (not broadcast) |
| Two tabs sign in to two accounts within seconds | The browser keeps one sign-in, the last answer's. That answer always reaches the other tabs, and every tab reads the account again and shows that one, the tab whose sign-in was overtaken too (D334; e2e `two-accounts.test.ts`) |
| After login | Back to the `redirect` page. Only this cafe's admin pages: `/c/<slug>/admin/x` is allowed; another cafe's, `//other-site.com`, `https://…`, a customer-site path and anything else go to this cafe's `/admin` (`loginRedirectTarget`). Blocks open redirects through crafted login links |
| A customer-site tab (any path outside `/admin`, D93) | Never reads the admin session: no login redirect, no password-change redirect, and another tab's login or logout rechecks its public account controls without reading a workspace session (`isAdminPath`; e2e `shop-menu.test.ts` checks `/admin/me` is never called) |

Source: `app/utils/api-fetch.ts`, `app/plugins/api.ts`, `app/plugins/auth-sync.client.ts` (VueUse `useBroadcastChannel`, channel `nuk-cafe-admin:auth`, hook `app:auth-changed` shared by all surfaces (D258)), `app/plugins/session-boundary.client.ts`, `app/middleware/*.global.ts`. See [Auth](./auth.md). Tests: `test/unit/api-fetch.test.ts`; e2e `test/e2e/auth.test.ts`, `test/e2e/session.test.ts` (each checked to fail with its mechanism disabled).

### Session-transition contract

**D258 follow-up (2026-11-02):** the generation belongs to `useSessionIdentity`, shared by all four surfaces (`useAuth().generation` remains an alias). Completed password/challenge sign-in, sign-up, customer sign-out/reset/erasure and counter/console sign-out use the same boundary. Login/logout broadcasts contain only event metadata; all workspaces receive them and only the active workspace is rechecked. During an external account switch its page unmounts behind a skeleton, so old forms/security setup cannot remain visible. Public account queries refresh without reading workspace sessions. A successful null account answer, no answer and a failed check are distinct states; ordinary same-identity refresh keeps the layout. Session-read revisions reject older responses before they can restore flags or trigger session-loss handling. See [Auth handoffs](./auth.md#consistent-session-checks-and-handoffs-d258) and [the implementation plan](../plans/auth-page-state-consistency.md).

Any identity change (login, logout, expiry, a different staff member via another tab) increments `useAuth().generation` synchronously and fires `app:session-changed` (D29). A workspace's **first** session check in a tab (admin, counter, platform) is not a change: the tab knew no staff identity before it, and what it had loaded (the customer site's account and menu) came with the same browser session (D97). Counting it cleared and re-read the menu being left, and its header flashed "Sign in" (e2e `counter.test.ts`, "opening the counter from the menu…"). Then, for a change:

| Left over from the previous identity | What happens | How |
|---|---|---|
| Responses to requests still in flight | Discarded (silent `aborted`): no data, no toast, no invalidation | `createApiFetch` (`apiFetch`) compares the generation at start and end |
| Query data (`<feature>:` keys) | Identity-bound data cleared; refetched when signed in, with public account controls rechecked on logout. Public cafe profiles, branches and menus stay | `clearNuxtData` + `refreshNuxtData` |
| Superseded/unmounted query responses | Ignored | Nuxt (promise identity), independent of the above |
| Unsaved forms | Discarded **without** a dialog; a form keeping drafts keeps the input for the same person (D151) | `useLeaveGuard().discardAll()` → `discard('session')` |
| Voluntary logout with unsaved input | Asks first; only "Discard" continues | `useAuth().logout` → `confirmLeave` |
| Voluntary logout | Signed out here first, then straight to login with no `?redirect=`: the home page isn't opened and nothing is read after the sign-out (the same for the counter and the console). The page being left stays as it was until login replaces it; the identity is cleared after that (`page:finish`, at most 2 s), so its empty states never flash (e2e `session.test.ts`) | `useWorkspaceSession().leaveSignedOut` sets `signingOut`, which the session-lost watcher in `plugins/api.ts` and the sign-in pages' "already signed in" redirect skip |
| Session lost on a workspace page (expired, logged out in another tab) | Until the redirect to sign-in lands, the shell shows the skeleton instead of the page without its session and data | `app.vue` (`sessionEnded`) |
| Use another account (`<WorkspaceRefused>`) | A sign-out like any other: this tab forgets the account and the other tabs are told | `identity.change('logout')` |
| Carts and notes of the customer site | Emptied for every cafe, in every open tab, after a voluntary sign-out (a workspace's too) or an account deletion. A session that only ends keeps them for that account, out of sight until it signs in again; a guest's join the account they sign in to (D317, D334) | `useSessionIdentity().forgetVisitor()` → hook `app:visitor-left` |
| Open overlays (form modals, confirmations) | Closed | `useOverlay().closeAll()` |
| Toasts ("Reopen" drafts, "Retry failed") | Cleared | `useToast().clear()` |
| Mutation errors, results, "removed" marks | Reset; in-flight calls and record locks stay until they settle | `resetMutationOutcomes()` |

Not covered: browsers without `BroadcastChannel` learn about another tab's account change only on their next request or session check.

### API timeouts and retries

| Case | Behavior |
|---|---|
| Normal request | 30 s (`apiFetch`; uploads pass 120 s). ofetch's automatic retries are **off** (`retry: 0`): a retried write could apply twice |
| 401 / 403 NOT_ADMIN | No retry; the session ends |
| GET network error | Fails at once |

Tests: `test/unit/api-fetch.test.ts`. D27 (partly superseded by D40).

### Cookies and CSRF (review, 2026-09-26)

Auth is Better Auth's HttpOnly session cookie on this same origin (the admin UI and `/api` are one app); the frontend never reads it. Better Auth protects its own routes (`/api/auth`, trusted origins). Our API's writes (POST/PATCH/PUT/DELETE) must carry this site's `Origin` or `Referer` (`server/middleware/10.origin-check.ts`), so a sibling subdomain can't write with the user's cookie even though `SameSite=Lax` would send it. There are no state-changing GET routes. Verified with a cross-origin POST (403) against `pnpm dev`; production also needs `NUXT_PUBLIC_SITE_URL` set to the real origin.

### Permissions

The admin session carries `permissions` (`resource:action`, D52). Owners hold every admin permission; a platform support visit (D193) holds only the read permissions. Each admin page names its permission in `definePageMeta` (D240): a session without it gets **No access to this page** before anything loads, and the sidebar and search don't list the page. Cases: a support visit has no Platform support or Sample data in the sidebar, and their addresses show the refusal with Back to dashboard (e2e `support-access.test.ts`). Buttons aren't hidden by permission yet: a support visit's saves are stopped by `useMutation`'s `readOnly`. The counter does the same per branch: `/counter/me` lists each branch's `permissions`, its pages name a `branchPermission`, and staff opening Dining tables or Reports by address get **No access to this page** with Back to the counter, with no request sent (e2e `manager-tools.test.ts`). A branch the session doesn't list (another person's, or one added since the session was read) is left to the server's 404. Who may do what: [security.md → Roles and permissions](../server/security.md#roles-and-permissions) (D45); the server checks every request.

## Server-rendered customer pages (D95)

The `/reset-password` token entry is client-rendered (D258), so the entry URL is absent from the server's Nuxt payload; other customer account pages retain their existing server rendering and client-only identity reads.

The customer site renders on the server; `/admin/**`, `/counter/**`, `/table/**`, `/checkout`, `/orders` and `/orders/**` render in the browser only.

| Case | Behavior |
|---|---|
| A visitor opens `/` | The server fetches the menu in-process and sends it in the page (readable without JavaScript, with a title and description); the browser takes over without fetching again |
| Different layouts by width (rows vs cards, sheet vs popover, search field vs button, the order panel) | CSS only, so the server's page and the browser's first render agree; `useLayoutContext` isn't used on these pages |
| The stored order, table or branch choice | Read after mounting: the first render shows the default branch, no table and an empty order, then the stored values apply (no hydration mismatch). The default is the server's: the first active branch by name with opening hours, else the first by name (D315) |
| A stored branch or table names another branch | The menu is fetched again for it after mounting (the server rendered the default one) |
| Items in the order, no branch picked, and the default moved (a branch added or renamed) | The order keeps its branch, on the menu and at checkout, also after a reload (D315). Without items, the new default shows |
| `apiFetch` while rendering | A per-request fetch, no session handling (public routes only); the browser's shared client isn't touched |

Tests: e2e `shop-menu.test.ts` on a seeded database (hydration clean at 1440 and 390, checked to fail with a deliberate mismatch; the HTML carries the menu; JavaScript off).

## Light and dark mode (D96)

| Case | Behavior |
|---|---|
| First visit, system in dark mode | Light: the system setting is ignored |
| The color-mode button (admin sidebar, admin sign-in, store header, account pages) | Switches at once; kept in this browser (`localStorage` `nuxt-color-mode`) for the store and the admin alike |
| A server-rendered page with dark chosen | The module's inline script sets the mode before the first paint: no light flash, no hydration mismatch |

Tests: e2e `color-mode.test.ts`, `ui-foundations.test.ts` (dark shades).

## The customer's account on the store (D97)

| Case | Behavior |
|---|---|
| Any visit | The server's page is the same for everyone; the header's account slot shows a placeholder until the browser knows (Better Auth's `get-session`, then `GET /api/shop/me` only with a session: no failed request for visitors) |
| Sign in from the header | Back to the same page afterwards (`?redirect=`); other hosts, the admin and sign-in/password pages go to the menu instead |
| Already signed in, opening `/sign-in` or `/sign-up` | A skeleton shaped like the form until the browser knows the session, then moves on to the return page; the form never shows (D238; e2e `shop-account.test.ts`) |
| Signed in, email not verified | A banner on the menu and a badge in the account menu, each with Resend email; one 60 s wait shared by every Resend in the tab |
| The verification link | In the browser signed in to that account: confirms it, signs the other devices out, lands on "Email verified". Any other browser, or a temporary password: "Sign in to confirm your email" first (D316); expired, replaced or foreign: "This link doesn't work anymore", with a new link (signed in) or sign-in first |
| The reset link | "Choose a new password", the token removed from the address bar; saving signs the account out everywhere and goes to sign-in, which says the password changed; expired or used: "This link doesn't work anymore" |
| Forgot password for an unknown email | The same "If an account exists…" answer |
| Signed in or out in another tab | The account is read again when this tab is next focused (data freshness), or at once from a tab of this site (the `account` invalidation) |
| An admin signed in on `/admin` | Is signed in on the store too (one Better Auth session per browser); signing out on either signs out both |

Tests: e2e `shop-account.test.ts`; unit `app/features/account/tests/account.test.ts`.

## Your order and the order placed (D100, D343)

`/checkout` and `/orders/<id>` render in the browser only: everything on them is this visitor's own.

| Case | Behavior |
|---|---|
| Whose order it is (D334) | A visitor's, a guest's included, is kept by branch; an account's by account and branch (`cartKey`, `app/features/menu/utils/cart.ts`). Nobody sees another account's. Signing in adds the visitor's to the account's, on whatever page (`adoptCarts`) |
| Opening Your order ("View order" below `lg`, "Go to checkout" in the panel from `lg`) | The order kept in this browser, priced by the server (`POST /api/public/checkout/quote`); skeletons until the answer. Empty: the empty screen with "See the menu" (D345) |
| A quantity changed or a line removed | Priced again (the running request is cancelled, D30). Typing the note doesn't ask again: it never changes a price |
| The note (D345) | One for the whole order, 200 characters, kept in this browser with the order. An order kept from before D345 moves its line notes into it ("Latte: less ice", cut at 200) and joins lines that differed only by note, but not while it waits for an answer: the retry sends the first body with its key |
| Edit on a line (D343) | Reads the menu, then opens the item's choices with this line's choices and quantity; Save keeps its place. Equal to another line: they join; the choices say how many more fit when together they would pass 20. The item is no longer on the menu: a message, and the line stays |
| A line that can't be ordered (sold out, gone) | Marked on the line with Remove, and Edit when other choices may fix it (a size sold out, an add-on changed); the button is off with "Remove or edit the sold out item to continue." |
| The cafe closed, its online orders paused by the counter (D199), or last orders passed (15 minutes before closing) | A warning with the next opening; the button is off, under it "You can order when the cafe opens." when closed, otherwise the server's reason ("… isn't taking online orders right now. Back at 3:30 PM.", "Online orders close 15 minutes before … closes."). The panel's button is off while closed or paused |
| Signed out, or a guest (D156) | No name is asked (D345). "Sign in" is in the page's header (back to `/checkout` with the order still there) |
| Place order with no account and no guest yet | The browser becomes a guest (`/api/auth/sign-in/anonymous`), then the order is placed. Later orders on this browser are the same guest's |
| An account, verified or not | Places under its own name (D156: verification no longer gates ordering) |
| The session ended while placing (401) | A guest: "Your session ended. Place your order again."; the account is read again, so placing again starts a new guest. An account: its order waits for its next sign-in (D334) |
| A guest signs in or creates an account on this browser | "Add 1 order from this device to your account?" above the page: **Add to my account** or **No** (D317). Nothing moves without a yes. Their cart joins the account's (D334) |
| A guest signs in or up while the answer to their order was lost | Checkout still knows about it: the order can't be placed again until the customer checks Orders or presses **Continue with a new order** (D317) |
| "Not you?" on a guest's Orders and account page | Asks, then ends the guest session and removes every cart and its note, in every open tab (D317) |
| A price changed since the page showed it | The server refuses (409 `PRICES_CHANGED`); the page asks again and shows "A price changed" with the old unit price struck through and the new total beside the button: pressing it again accepts them. Nothing is placed at a price the customer didn't see. The struck-through total is the old prices for the lines and quantities on the page now, and leaves when no line on it changed price |
| Refused because something sold out, or the branch closed or paused; then a new quote can be ordered | The refusal goes. No other refusal does: a quote can't say whether an earlier order was saved, nor fix a table |
| The quote is more than 10 minutes old at "Place order" | Asked again first; if prices moved, shown as above instead of placing |
| A table QR that stopped working (archived, new QR) | Refused with "Scan the code on your table again, or ask the staff."; never switched to pickup (Q42, D345) |
| No answer, or a server error, while placing | "We couldn't confirm your order. Try again: you won't get a second order." Try again sends the same `Idempotency-Key`, so an order that was placed comes back instead of a second one. Any change to the order makes a new key |
| Double click on Place order | One request: the controls are locked while placing |
| Two unpaid orders already | The server's message with **Orders** (D345) |
| 30 unpaid orders without a confirmed email waiting at the branch (D327, D333) | A guest: the server's message with **Sign in**. An account without a confirmed email: the message with **Confirm email**. Both come back to Your order, and the cart and the note stay. The counter can take the order too. A confirmed account never sees this |
| Too many requests while checking who is ordering (D327) | "Too many requests" with the wait; the cart and the note stay, and trying again uses the same guest |
| Placed | The order in this browser is emptied; `/orders/<id>` (replacing `/checkout` in the history): the steps, then a voucher that rises in (D343, D345): the 3-digit number, "Pay $5.00 at the counter", a bar with the time left and "Pay by 3:03 PM"; under the tear line the table or pickup, the time, the lines and the note. A table order is collected at the counter too (D106). Tracking: below |
| `/orders/<id>` reloaded, or opened in another tab | Read again from the server. Another account's order, or an unknown id: "We can't find this order" with the way to the menu. Signed out: Sign in, then back |
| The order in this browser is full (30 lines) | A new line isn't added; a warning toast says so. More of a line already there still counts (up to 20) |

Tests: e2e `shop-checkout.test.ts` (on the seeded database: an order with a note, a cart kept from before D345, Edit, a price changed underneath, dine-in, a table archived underneath, six widths); unit `app/features/menu/tests/checkout.test.ts`, `app/features/orders/tests/order.test.ts`.

## Order tracking (D114)

`/orders/<id>` follows the order; `/orders` lists them; the menu shows a bar while one is in progress. All read in the browser only.

| Case | Behavior |
|---|---|
| The counter takes payment, marks it ready or completes it | The page reads the order again every 10 s while it's in progress and the tab is visible (and on return to the tab, D22): the steps, one sentence for now ("We are making your order") and "Paid $9.75" under the lines. It stops once the order is completed or cancelled |
| The connection drops while following (a refresh fails) | The order stays on screen with "Can't reach the cafe right now, trying again · Updated 3 min ago"; polling goes on, and the next read that works follows the order again (`useApiQuery`, D150). Before, the page showed "Couldn't load this order" and stopped polling |
| Ready | "Ready. Show this number at the counter" and the number in green; the tab title becomes "Ready: 042". One short sound, only while the page is open and after a tap on it (D345: browsers allow no sound before one) |
| The time to pay runs out on this device's clock | The last 5 minutes in red; at 0 "Time is up" until the expiry task (D104) cancels it within a minute (the server decides, not the device) |
| Cancel order (only while unpaid) | A dialog in the middle at every width (D348): "Cancel order 042?", Keep order and a red Cancel order. For 0.7 s after it opens, a second tap neither cancels nor closes. A lost answer offers Try again with the same key; a refusal says why, with Close. Cancelled: "You cancelled this order", no steps |
| The cashier takes payment while the sheet is open | The server refuses (409): the sheet shows "Order 042 is paid now, so it can't be cancelled here. Ask at the counter." with Close, and the page reads the order again (Preparing) |
| No answer while cancelling | "Try again" sends the same `Idempotency-Key`: never two cancels |
| Cancelled by the cafe or not paid in time | "Cancelled by the cafe: item unavailable." / "Not paid within 30 minutes", and "$9.75 returned in cash." when a payment went back. Never the staff's own note (D106) |
| Order again (completed, cancelled and expired orders, D345) | The lines still on the branch's menu (same version and add-ons, no notes) go into the order in this browser, then Your order opens (D343): "Added 2 items to your order", and "Banana Bread isn't available now." for the rest. The order's own table isn't carried over |
| Order again while this tab has a scanned table, at any branch | The order is for that table: the lines are looked up on its branch's menu and added there (D141, D345) |
| Orders | In progress first, then Earlier with Order again (20 at a time, Load more; a refresh reads every page shown again). A guest: "Orders on this phone. Not you?". Empty: "No orders yet" and See the menu; signed out, also "Have an account? Sign in" |
| The menu, signed in or a guest (D156), an order in progress | A bar above the first section: "Order 042 · Preparing · View" (green "Order 042 is ready"); several: "2 orders in progress", to Orders. Read every 10 s only while an order is in progress |
| The menu, signed out and not a guest | No bar and no request for orders |
| A phone's bottom bar (D341): Menu, Orders, Account | On the menu, Orders, an order and the account page; not at checkout, sign-in, a table's page or while typing. Orders has a dot while an order is in progress, a green check when one is ready (said in words too), from orders already read. A paused cafe has no Menu link. Menu, Orders, Menu keeps the scroll place |
| The menu, signed in or a guest, a finished order here and none in progress | "Your last order" with its items and Order again, above the menu (D343). Not while the branch takes no orders or the cafe is paused |
| An earlier order in Orders | It reads "Iced latte, Croissant +2 more" with its date and total; each has Order again, the same as on its page |

Tests: e2e `shop-tracking.test.ts` (on the seeded database: the counter moves the order and the page follows, a dropped connection (D150), Order again, cancel on a phone, the race with a payment, another's order, the bar and Orders, no request signed out); unit `app/features/orders/tests/order.test.ts`, `app/features/menu/tests/menu.test.ts` (Order again).

## The counter workspace (D102)

`/counter/**` renders in the browser only, with its own session (`useCounterSession`); the admin's session isn't involved.

| Case | Behavior |
|---|---|
| Opening `/counter` signed out | `/counter/sign-in?redirect=…`; after signing in, back there |
| A customer (no branch) signs in at the counter | "This account doesn't work at any branch, so it can't use the counter."; signed out again |
| Staff on a temporary password | Every counter page goes to `/counter/change-password` first |
| **Switch person** (**More**; a shared tablet) | Signs out like Sign out, but the sign-in page then returns to the page being left (its branch), so the next person carries on there; the server still checks they work at that branch (account security Q4) |
| One branch / several | Straight to its queue / "Choose a branch" (`CounterHomePage`). An owner gets every active branch of the cafe, so one-branch cafes go straight to the queue for owners too; with several, **More** offers **Another branch** |
| The queue | Refreshes every 10 seconds while the tab is visible, and on return to the tab. A refresh never changes the open order: one that left the queue meanwhile says so, with Close (D344) |
| From 768px (D344) | One screen: links in a rail, the waiting orders in a strip over the menu, the open order with its payment on the right. Nothing chosen: the first waiting order, or "No order chosen". Orders has every waiting order as rows with tabs and a search |
| Order of the strip and the rows | To pay by the least time left, then Preparing and Ready by the longest wait |
| Tapping a menu item from 768px (D340, D344) | Starts a new order on the right; choices open the customer menu's dialog. It stays in the strip as "New, not sent yet" while a payment is taken, and asks before the page is left. Once created, its payment opens |
| Closed, paused by the platform, locked by the plan, or no `order:create` | No menu: the orders are in its place, with the reason in a notice or the bar. While the cafe is paused or the branch is locked, the rail leaves Orders out and its address leads to the counter |
| A tablet turned narrower than 768px with an order not sent | Only that order shows, until it is sent or cleared |
| `/orders` on a phone, `/new` on a tablet | Lead to the counter |
| A refresh fails (Wi-Fi drop, server down) | The board keeps the branch's last queue (`useApiQuery`, D150) under "The queue may be out of date · Last updated 10:42 AM (3 min ago)…"; the next refresh that works clears it. No queue loaded yet, or a refusal (access removed, 403/404): "Couldn't load the queue" with the reason and Retry |
| Still failing after 2 minutes | Red: "The queue isn't updating: check the connection", "⚠ (2) Queue" in the tab, and a warning sound once (three low notes; not when muted) (D150) |
| Sound held back by the browser (after a load or reload, before any tap) | "Sound is off until you tap the screen" with **Turn on sound**; the first tap anywhere turns it on (`useCounterSound`, D150) |
| Pull-to-refresh, swipe-back | Off on counter pages (`overscroll-behavior: none`, D150) |
| The tab's title | "(2) Queue · NUK Cafe Counter": the orders waiting for payment, so a background tab still shows them (D149); "Queue" when there are none |
| The screen | Kept on while a counter page is open (Screen Wake Lock, `layouts/counter.vue`, D149): asked for again when the tab is visible again; a browser that refuses (battery saver) changes nothing |
| A new order arrives | It says "New" for a minute and a short chime plays (unless muted under **More**, kept in this browser; a browser may block sound until the first tap) |
| Time to pay | "12 min left", from the server's clock (the queue carries it); red in the last 5 minutes; past it, the order leaves the queue (the server refuses its payment) |
| Cash with change, paid (D344) | "Order 001 is paid. Give back $3 + ៛1,100", what the customer gave and the total, until **Change given**. On the screen only: a reload or opening another order closes it. Without change, a message says the order is paid |
| Take payment: amount received less than the total | "Still to pay $x" above Confirm, which waits. Nothing typed means exact dollars; **Exact** with Riel chosen means the exact riel (D342) |
| Cash in dollars, with a riel rate (D338) | The change is whole dollars plus riel ("$1 + ៛3,100", "$1.75" smaller under it), the cents rounded up to ៛100. The **Riel** box adds riel to the dollars; what's still short is then in riel. Saved as `cash_usd` for the full total. Without a rate: dollars and cents |
| When the riel rate was set | The time and the person's name; with the date when that wasn't today on the branch's clock |
| A long customer name | Cut with an ellipsis on a card and in the panel; the page keeps the whole text for a screen reader |
| Cash in riel only | Saved as `cash_khr`: the total at the rate in force, rounded up to ៛100, its change in riel. No rate set: no Riel box, and it says why |
| Show to customer, on the KHQR tab (D342) | The code over the whole screen with the cafe, the order's number and the amount. Close, the payment or the end of the code closes it; the automatic check goes on |
| KHQR (once an admin set it up, D130) | A QR made by the server for this order: the total, "Order 042" and the minutes left by the server's clock; USD or riel when both are offered. Expired: it fades and New QR makes another; Confirm stays (the customer may have paid at the last second) |
| KHQR with the automatic check (a Bakong token saved, D131) | The open order asks the server every 5 seconds until 5 minutes after the QR expired. Paid as asked: recorded as this cashier and the panel closes. Something else arrived (wrong amount or account, or the order was paid another way): said on the panel, nothing recorded. Bakong unavailable or rate limited: said on the panel, Confirm by hand meanwhile |
| Another cashier (or tab) paid, or the rate changed, first | The panel says what the order is now (409 `ORDER_CHANGED`, `EXCHANGE_RATE_CHANGED`) with Reload; nothing is recorded |
| No answer while paying or cancelling | "We couldn't confirm the payment. Try again: it won't be recorded twice." Try again sends the same `Idempotency-Key` |
| The same, after another order was opened, the panel was closed or the cashier went to Sold out or Finished today | A message that stays names the order: "Order 012: payment not confirmed" (or "payment not recorded" with the reason, when refused). The attempt is kept per order, in memory (`useCounterAttempts`): the order opens with the alert and the payment as it was sent, and Try again, or Confirm with the same payment, uses the same key. It ends when the payment is settled or refused, when the queue shows the order paid or cancelled, and when the branch or the signed-in person changes; a page reload forgets it |
| The cancel dialog reopened after an answer was lost | The choices as sent, locked, and "The first try may have worked. Don't give the money back a second time." Only **Try again**, with the same key; it never asks again to give the money back |
| Mark ready / Complete tapped twice, or while another command runs on the order | One request (the order's lock); the card shows a spinner |
| Cancelling a paid order | Says how the money went back (cash or KHQR) and the full amount; a ready order can't be cancelled here |
| Session lost (401) | Back to `/counter/sign-in?redirect=…`; the previous person's data is cleared (the session boundary) |
| Phones (below 768px) | One list with tabs and counts, one row per order with its button; the links in a bar at the bottom, More as a sheet; an order over the whole screen, sliding up; its items behind "See order"; the cancel dialog a bottom sheet (D344) |
| Finished today (`/counter/<branchId>/finished`, D117) | Today's business day (from 4:00 in the branch's zone) completed and cancelled orders, the most recently finished first; on the queue its link says the count to a screen reader ("Finished today (24)"). Read again when a counter command changes an order and on return to the tab; no timer. Read only |
| Finished today: an order opened | Beside the list from 768px, a sheet from the bottom on phones: items, why it was cancelled (the staff's note included) and who returned the money, each step with who took it (whole names, D338; "automatically" for the 30-minute expiry) |
| `?order=` for an order no longer in the queue (Telegram's Open order) | Goes to Finished today with that order open (any of the branch's orders, even another day's); the link leaves the URL |
| The branch opens or closes while a counter page is open | The queue's refresh carries it: the badge, "Closed now · Opens …" and **Pause online orders** follow within 10 seconds. The top of Sold out and Finished today reads the open status and the pause every 30 seconds |
| Pause online orders (D199) | Managers and owners (`branch:pause`): **Pause online orders** under **More** (off while the branch is closed): 15 minutes, 30 minutes, 1 hour or until closing, with an optional reason; never past closing (a branch closed meanwhile is refused in the dialog, the choice kept). Orders already placed carry on. Everyone at the counter sees a badge in the header and a banner over the queue (who paused and why), refreshed with the board, so another tablet's pause shows within 10 seconds; **Resume online orders** in the menu, or **Resume now** on the banner (both by `branch:pause`, so an owner who is also the branch's staff has them), takes orders again. Customers see the branch as not taking online orders until the time shown |
| Dining tables, Reports (D198) | Managers and owners, from More (`table:manage`, `report:read` at this branch; others get **No access to this page**, D240): the Branch page's Dining tables tab and the admin's Summary, Sales by item and Order history, for this branch only; view and print, no CSV or Telegram sending at the counter |
| Sold out (`/counter/<branchId>/sold-out`, D105) | One switch per version of what the menu lists now; a switched-off row says since when and by whom; it stays off until switched back. Two people at once, or a retry, end in the state asked for (D64) |
| Sold out, in **More** | First what is sold out now, then the categories, an item with several versions folded to one line: "4 versions", or "1 of 2 sold out". More says how many when the menu is loaded already |
| Switching one back on in the sold-out list | The row stays there, now Available, so a slip can be undone; it goes back to its category when the search changes |
| The badge and "Since … by" disagree while the page refreshes | Can't: both come from the sold-out list (the menu only until the list loads) |
| A customer's open menu | Shows the change on its next load (no push); the Review order page re-checks every line anyway (D100) |

Tests: e2e `counter.test.ts` (the real seeded server: the screen kept on, the tab's count and a failing refresh (D149), the sound notice, the louder alert after 2 minutes and overscroll (D150), sign-in, cash with change and short, riel and cancelling a paid order, a payment recorded meanwhile → Reload, the tablet's one screen and the phone's tabs (D344), a customer refused, sold out switched off and back with the customer menu following, the Sold out page on a phone), `counter-orders-api.test.ts`; unit `app/features/counter/tests/counter.test.ts`, `sold-out.test.ts`.

## Keyboard shortcuts

For staff who use the portal all day. Press **`?`** (or user menu → Keyboard shortcuts) for the list.

**The home page, "Overview"** (`/admin`, D155; the sidebar and tab title say Overview, the code still says `dashboard`): today in each branch (the Reports summary, with **Summary** and **Open counter**) and **Set up your cafe**: each feature exports an `AdminSetupStep` from its `index.ts` (`setup.ts`), `utils/admin-setup.ts` lists them; the checks re-run each time the page opens (each reads through the run's `read`, so one address is fetched once; hidden, only the required ones run unless one is left again), a failed one says so. Today is one read for every branch (`/admin/reports/today`), and one alert if it fails. Steps to do list first (**Open**), done ones under "Completed" with **Manage**. Required steps left: the checklist comes first and can't be hidden; only optional ones left (badge "Essentials complete"): below today, **Hide checklist** kept in this browser per cafe and person. Shortcuts are `UPageCard` links. The page is gray (`bg-elevated`, `bg-muted` in dark) with Today, the checklist and Shortcuts in white cards. E2E: `dashboard.test.ts`.

**Ctrl/⌘+K** (or the sidebar's Search button) opens the admin's search (D152): two characters or more ask every source at once (menu items by the server's search, categories, option sets, add-on groups), the pages and a few actions are always listed; a source that fails says so in its group. Source: `components/AdminSearch.vue`, `utils/admin-search.ts`, each feature's `search.ts`. E2E: `admin-search.test.ts`.

| Keys | Where | Action |
|---|---|---|
| `/` | Any page with a `<SearchInput>` | Focus the search (hint `/` shown in the box while empty) |
| `N` | List pages | New item (tooltip on the "New …" button shows it) |
| `Ctrl`+`Enter` (`⌘`+`Enter` on Mac) | Open form modal | Save, including while typing in a field. Runs the form validation first |
| `S` / `R` | Categories | Select mode / Reorder mode (tooltips on the buttons show them) |
| `Esc` | Dialogs | Close (asks first if there are unsaved changes) |
| `Esc` | Categories in Select or Reorder mode | Leave the mode (an unsaved order stays until saved or discarded). Only when no dialog, menu or select is open: those close first. A plain keydown listener, not `defineShortcuts`, which would prevent the default and stop Escape closing menus |
| `Ctrl`+`/` (`⌘`+`/` on Mac) | Admin pages, where the assistant is on (D109); listed only there (D324) | Open or close the assistant, also while typing (in a form or in its question box) |
| `Ctrl`+`B` (`⌘`+`B` on Mac) | Admin and platform pages (`useSidebarShortcut`) | Collapse or expand the sidebar (from `lg` up); on a phone it opens or closes the menu. Skipped while a dialog, menu or select is open. Not while typing, so rich-text bold is untouched |
| `?` | Admin and platform pages | Show the shortcut list (also in the user menu). Each shell has its own list: `SHORTCUTS` (admin) and `PLATFORM_SHORTCUTS` (platform: `N` new cafe, `Ctrl`+`Enter`, `Esc`, `Ctrl`+`B`, `?`) |
| `V` `H` `R` `S` `O` `P` `W` `G`, `Enter`, `Tab`, arrows, `Shift`+`R`/`H`/`V`, `Delete`, `Ctrl`+`D`/`C`/`V`/`A`/`Z`/`/`, `Shift`+`1`/`2`/`0`, `Ctrl`+`+`/`-`/`0`, `Esc`, `?` | Studio in 2D (D278) | Figma's keys: Select, Hand, Room, Shape (rectangle, round), Edit points (also `Enter`), Draw wall; `G` cycles the snap step (1, 5, 10, 25 cm); `Tab` selects the next piece while the plan has the focus; arrows move 1 cm (`Shift` 10 cm); turn 90°; flip left–right or front–back; delete; duplicate, copy, paste, select all on the floor; undo (`Shift` redo); search actions (`Ctrl`+`/`); fit, zoom to selection, 100 %; zoom; `Esc` cancels, then leaves the tool, then clears the selection. The full list, mouse modifiers included, is Studio's own (`STUDIO_SHORTCUTS`, `STUDIO_DRAG_KEYS` in `app/features/branches/components/studio.ts`): change it with the keys. One plain keydown listener in `DesignShopEditor` (`onStudioKey`), not `defineShortcuts`, except undo and redo (`Ctrl`+`Z`, `Ctrl`+`Shift`+`Z`, `Ctrl`+`Y`), which `StudioPage` registers with `defineShortcuts` for both views (D277): the plan's keys depend on its tool and state, and `Esc` must stay a step ladder. Skipped while typing, with a dialog or menu open, and for arrows on the sidebar's resize handle, tabs or radio groups; a focused button keeps `Enter` and `Space` |

Source: `app/composables/useShortcuts.ts` (`usePageShortcuts`, `useSubmitShortcut`, `useSidebarShortcut`, `SHORTCUTS`, `PLATFORM_SHORTCUTS`) on Nuxt UI `defineShortcuts`, `app/components/ShortcutsHelp.vue` (takes the shell's list as its `shortcuts` prop). A new shortcut goes in its shell's list so the dialog stays true. E2E: `test/e2e/shortcuts.test.ts`.

**The sidebar's edge** (from `lg` up, `components/SidebarResizeHandle.vue` in both shells' `resize-handle` slot): a click collapses or expands the sidebar, a drag resizes it (dragging below the rail snaps it shut, dragging a collapsed rail out opens it). It sets the same `collapsed` model as `Ctrl`+`B`, so the two stay in step. A press becomes a drag only after 4 px; until then Nuxt UI's resize is not started, since it resizes from the first pixel and a click with a little sideways movement on the collapsed rail used to expand it mid-press and collapse it again on release. A drag that returns to where it began is still a drag. No double-click width reset (it would toggle twice first). The width animates (200 ms) except while dragging or with reduced motion. E2E: `app-shell.test.ts` → "sidebar edge".

| Case | Behavior |
|---|---|
| Typing in an input | Single-key shortcuts (`/`, `N`, `?`) don't fire: the key is typed |
| A dialog, menu or open select is on screen | Page shortcuts (`/`, `N`, `?`) don't fire. Otherwise `N` behind an **Edit** form would turn it into "New category" (the overlay is reused). The guard was checked by removing it |
| "Discard unsaved changes?" is over the form | `Ctrl`+`Enter` does nothing (it only acts when one dialog is open) |
| Empty required field + `Ctrl`+`Enter` | Validation message, no request |
| Windows / Linux vs macOS | `meta` = `Ctrl` / `⌘`, and the hints show the right key (`UKbd`) |
| Browser shortcuts (`Ctrl`+`F`, `/` quick find in Firefox) | `/` is taken by the app on list pages (it's prevented only when it acts). Others are untouched |

**Adding a shortcut:** register it with `usePageShortcuts` (page level) or `useSubmitShortcut` (forms), show it in the UI (`UTooltip :kbds`, `UKbd`), and add it to `SHORTCUTS` so `?` lists it.

---

## Icons

Icons are bundled into the client build; nothing is fetched from `api.iconify.design` at runtime (decision D18). Write icon names as **literal strings** (`'i-lucide-tags'`, or a ternary of two literals). A name built at runtime (`` `i-lucide-${x}` ``) isn't found by the build scan and renders blank.

## Printing

On a phone the reports' header scrolls away and only the title row stays (`useReportPanel`, D348); print, tablet and desktop don't change.

The reports' **Print** (D111) uses the browser's print dialog; any admin page prints the same way.

| Case | Handled by |
|---|---|
| The sidebar, the assistant and a page's toolbars would print | `print:hidden` on each (the layout, `ReportHeader`) |
| The dashboard is a fixed, scrolling frame: only the first screen would print | `print:static print:block print:overflow-visible` on `UDashboardGroup`, `print:overflow-visible` on the report panels' body |
| Printing in dark mode would print light text on white | The color tokens restated for print in `tailwind.css` (black on white, status colors in gray) |
| A card cut between two sheets | `break-inside-avoid` on the report cards |
| QR cards must be an exact A4 page on screen and on paper | `PrintSheet.vue` (D339): one element per sheet, lengths in millimetres of its own width, inside the print margins of `tailwind.css`, with a page break after each |
| When and by whom it was printed | `ReportPrintHeader`, the time read on `beforeprint` |

Covered by `test/e2e/reports.test.ts` ("prints only the report"), which emulates print media.
