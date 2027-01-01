# Auth

← [API Reference](./README.md)

- [`useAuth`](#useauth)
- [Public pages and the change-password page](#public-pages-and-the-change-password-page)
- [How the session works](#how-the-session-works)
- [Test accounts (local dev)](#test-accounts-local-dev)

Source: `app/features/auth/`. Import it from `~/features/auth` (feature code isn't auto-imported). Paths here are inside a cafe (D141): `/admin/login` means `/c/<slug>/admin/login`; the paths are functions of the cafe (`loginPath(slug)`, `changePasswordPath(slug)`, `adminHomePath(slug)`, `loginRedirectTarget(redirect, slug)`).

D258: `useSessionIdentity().updated()` broadcasts same-identity password/two-factor flag changes and refreshes account/device reads. Other tabs recheck their active workspace without clearing forms. `useAuthCompletion()` returns a scope assertion: call it after an awaited auth action and before navigation or page-local success state; it throws a silent aborted error after the page leaves. This complements the identity generation and per-read revision checks.

The global tenant navigation middleware retains the first cafe's public slug through account/platform routes and uses a full page load before entering a different cafe (D141). Same-cafe and first-cafe navigation use the normal router. No authorization comes from this binding.

During SSR or initial hydration, an existing Nuxt error owns the response: auth and tenant navigation middleware leave it intact. In particular, an unknown or suspended cafe must retain its server error page rather than redirect through staff sign-in. Normal subsequent navigation still checks the session. Regression: `test/e2e/cafes.test.ts`, unknown and paused cafe addresses on the store, admin and counter.

**Not here (D313):** Better Auth's own browser session. `useUserSession()`, `useAuthClient()` and an `auth` rule on a page exist by name but are left out of the app (`app:templates` in `nuxt.config.ts`): use the sessions on this page.

---

## `useAuth`

```ts
import { useAuth } from '~/features/auth'

const { user, isLoggedIn, logout } = useAuth()
```

### Returns

| Member | Type | Description |
|---|---|---|
| `user` | `Readonly<Ref<SessionUser \| null>>` | The signed-in admin. **No session token:** Better Auth keeps it in an HttpOnly cookie. |
| `isLoggedIn` | `ComputedRef<boolean>` | |
| `mustChangePassword` | `ComputedRef<boolean>` | On a temporary password: only the change-password page is available. |
| `checked` | `Readonly<Ref<boolean>>` | Whether the session has been checked against the server at least once. |
| `fetchSession()` | `() => Promise<SessionUser \| null>` | Calls `GET /api/admin/me`. **Never throws.** Signed out (401) or signed in without admin access (403) makes the user `null`; any other failure keeps the user and sets `sessionError` (D258). Only the latest read for the current identity is applied. A tab that comes back calls it again, at most once a minute (D334). |
| `sessionError` | `Readonly<Ref<ApiError \| undefined>>` | The last session read failed (network, server): the middleware doesn't read again by itself, and the sign-in page offers Retry. Cleared by a successful read |
| `generation` | `Readonly<Ref<number>>` | The shared identity generation (`useSessionIdentity`, below) |
| `resetSession(signedOut?)` | `(boolean?) => void` | Invalidates earlier reads and clears this workspace's session only; the session boundary calls it for the other workspaces on an identity change (D258) |
| `login(credentials)` | `({ email, password }) => Promise<PasswordStep>` | Signs in with Better Auth (`POST /api/auth/sign-in/email`, which sets the cookie), then reads `/api/admin/me`. Answers `'two-factor'` without reading it when the account has two-step sign-in (D188): the page shows `<TwoFactorCodeForm>`, then calls `finishLogin()`. **Throws `ApiError`**: "Incorrect email or password." (`kind: 'business'`), rate limiting, `WorkspaceRefusedError` (a 403 for an account that works somewhere: this cafe's counter or another cafe; or whose check of that failed, with `access: null` and Try again, Q4; it stays signed in and the page shows [`<WorkspaceRefused>`](./ui-helpers.md#your-cafes-and-the-switcher), D239, D241), or "This account doesn't have access to the admin app." (a 403 for an account that works nowhere, a customer, which is then signed out again). If automatic sign-out cannot be confirmed, the refusal panel offers **Use another account** to retry. |
| `finishLogin()` | `() => Promise<void>` | After the password (or the two-step code, or Google): reads `/api/admin/me` and refuses like `login` does. Throws `ApiError` |
| `changePassword(current, next)` | `(string, string) => Promise<'changed' \| 'cleared'>` | Better Auth `POST /api/auth/change-password` with `revokeOtherSessions: true`, then reads the session again (the server has cleared a temporary-password flag). An interrupted write returns `cleared` only when a fresh session for the same account confirms the temporary requirement ended. Other uncertain outcomes give sign-in guidance. **Throws `ApiError`**: "Your current password is incorrect." (`INVALID_PASSWORD`), Better Auth's `PASSWORD_COMPROMISED` / length messages. |
| `twoFactorChanged(enabled)` | `(boolean) => void` | Two-step sign-in was just turned on or off on the account security page (D242): sets `user.twoFactorEnabled` now and reads the session again in the background (the server swapped this browser's session). `useCounterSession` and `usePlatformSession` have the same. |
| `requirePasswordChange()` | `() => void` | Marks the session as needing a new password. `plugins/api.ts` calls it on every workspace's session when any request answers 403 `PASSWORD_CHANGE_REQUIRED`, then navigates to the change-password page. |
| `logout()` | `() => Promise<void>` | If a form has unsaved changes, asks first and does nothing on "Keep editing" ([`useLeaveGuard`](./forms.md#useleaveguard)). Then `POST /api/auth/sign-out` (on failure, check `GET /api/auth/get-session` once without cache. Only a `null` answer confirms sign-out. Otherwise stay here and show "Sign-out not confirmed" so the person can retry), goes to `/admin/login` (no `?redirect=`; `/cafes` outside a cafe) and clears this identity **once that page is on screen** (`leaveSignedOut`): clearing first re-rendered the page being left without its data. Meanwhile `signingOut` keeps the login page's middleware from sending the still-known user back, and the session-lost watcher in `plugins/api.ts` from redirecting twice. The counter's and the console's `signOut()` do the same. A newer identity supersedes pending cleanup and broadcasts. Other open tabs go to login after confirmation too (`plugins/auth-sync.client.ts`). e2e `session.test.ts`, `counter.test.ts`, `platform.test.ts` ("goes straight to …"). |
| `signingOut` | `Readonly<Ref<boolean>>` | True while `logout()` is on its way to the login page. Read by `middleware/auth.global.ts` and `plugins/api.ts`. |
| `can(permission)` | `(string) => boolean` | `'resource:action'` (`'staff:create'`), from the session's `permissions`. Read by the route middleware and the sidebar for each page's `permission` meta (D240). The server checks every request regardless. |

```ts
type SessionUser = AdminSession
// { userId, email, name, role: 'admin' | 'support', permissions: string[], mustChangePassword, twoFactorEnabled,
//   support?: { tenantId, visitExpiresAt, grantExpiresAt }, supportAllowedUntil: string | null } from #shared/contracts/identity
// 'support': a super admin's read-only visit the owner allowed (D193)
```

Only the cafe's **owners** may use the admin app (D52): branch managers and staff get "No access to the admin app" at login, stay signed in, and are offered Open the counter (D239). `permissions` lists every `resource:action` the session's role grants (an owner's from `server/features/identity/identity.permissions.ts`, a support visit's from `supportPermissionList()`, D193).

**Page permissions (D240):** an admin route file names the permission its main read asks the server for, `definePageMeta({ title: 'Staff', permission: 'staff:read' })`. `middleware/auth.global.ts` shows **No access to this page** (a fatal 403, code `PAGE_FORBIDDEN`) before the page loads when `can()` says no, and the sidebar and search leave the page out (`allowedNavigation`). Every new admin page names one unless every admin session may open it; `test/unit/page-permissions.test.ts` fails otherwise. Counter branch pages name a `branchPermission` the same way, checked with `useCounterSession().can(branchId, permission)` against `/counter/me`'s per-branch `permissions`.

The state keys are `staff-session:*`, never `auth:*`: `@nuxtjs/better-auth` keeps its own session in `auth:user` and refetches it on startup and tab focus; sharing the key let it overwrite the admin session (e2e: auth.test.ts → "Better Auth refetching its own session…").

Also exported: `isAdminPath(path)` (whether a path is an admin page of a cafe), besides the path functions above.

### Example: login form

```ts
const { login } = useAuth()
try {
  await login({ email, password })
  await navigateTo(redirectTo)
}
catch (e) {
  error.value = getErrorMessage(e) // "Incorrect email or password."
}
```

---

## Public pages and the change-password page

### Consistent session checks and handoffs (D258)

`useAuth`, `useCounterSession` and `usePlatformSession` keep their existing public session APIs and separate permissions. Their `generation` now reads the shared `useSessionIdentity().generation`. `sessionError` exposes an unsuccessful workspace session read; `checked` becomes true only after a successful or definitive unauthorized/forbidden answer. A first network/server failure remains an error, with Retry on the sign-in page. `resetSession(signedOut?)` invalidates earlier reads and clears only that surface; the identity boundary calls it for the other surfaces. `fetchSession()` applies only the latest read for the current identity. Password/2FA changes supersede old reads before reflecting their flags locally.

Customer `useAccountSession({ fresh?: boolean })` and `useCustomerAccount()` expose `known`, `error` and `refresh`. A successful signed-out answer is kept as an internal query result object, so ordinary refreshes keep the decided layout; clearing the query for an identity change makes `known` false again. Failure is never a signed-out answer. Arrival pages react to later external account changes; while their own form is submitting, that form controls the next step (sign-up still goes to Check your email).

`useCustomerAccount().userId` is the Better Auth user ID from the same read, including for an anonymous guest. Checkout uses it to scope its attempt fingerprint. The ID is null when the store has no usable session, and session transitions clear both the account query and the pending checkout attempt. One attempt stays: a guest's whose answer was lost, when that guest signs in or up on the customer site (D317).

Verification result and recovery pages wait for deciding session reads, keep their task-frame/aside skeleton and show Retry for a failed read. `/email-verified` confirms a fresh session before selecting success versus expired-link recovery. The customer code form stays on screen until finalization/navigation ends. Password-required navigation during sign-in belongs to the page/middleware handoff; the API plugin watches only protected pages for a requirement reported mid-session. Existing safe redirect rules still apply, including the original destination on an already-signed-in arrival. Recovery/nested verification sign-in retain a validated customer return path.

The email link confirms the address only in a browser signed in to that account, and never signs anyone in (D316). In any other browser `/email-verified` gets `?token=`: signed out it offers **Sign in** (which comes back to confirm) and **Reset the password**; signed in to another account it offers to sign out and use the other one. A session on a temporary password counts as signed out here: the person chooses their own password first. Confirming signs the account's other devices out. `confirmEmail` sends the token, and the page then drops it from the address. The page is client-rendered with the token-entry headers, like `/reset-password`. [Server rules](../server/security.md#customers).

`/reset-password` is client-rendered: Nuxt's SSR payload otherwise includes the token-bearing entry URL even without `useState`. The token exists only in the active page's client ref, is removed from the address with replace, and is cleared on departure, terminal failure or success. An interrupted submission keeps the link available for manual retry and recommends signing in with the new password first. A subsequent used-link response preserves this guidance. Back/reload without a fresh link shows the expired-link state. The admin's and the counter's "Forgot password?" pass their own address as `?redirect=`; `passwordPageLink`, `passwordSignInLink` and `afterResetLink` accept only those two pages besides the customer's paths, so a reset goes back there. No reset token goes into shared state or SSR HTML; token-entry security headers are retained. Browser failure evidence redacts credential URL parameters, password inputs, setup keys and backup codes.

Regressions: `auth-state.test.ts` (held verification reads, layout width, check errors/retry, mounted arrival, own sign-up, two-factor finalization, all workspace logout receivers, reset-token lifetime, recovery return paths and late password/2FA session responses); existing auth/password/session/two-factor/shop-account suites cover the existing policies and real-server flows. `api-fetch.test.ts` checks superseded success/401/password-required responses; `failure-redaction.test.ts` checks token redaction.

`useAuthCompletion()` binds UI completion to its Vue scope: a request may still finish its authorized server action, but an unmounted form cannot redirect the new page, reopen setup or show its old result. The real Vue effect-scope tests (`auth-completion.test.ts`) and a held sign-in navigated away from check this guard. `auth-layout.test.ts` checks all 15 pages plus the two handoff screens at 320, 390, 768, 1024, 1440 and landscape 844×390, in light/dark with reduced motion; optional `AUTH_LAYOUT_SCREENSHOTS=1` records the matrix.

**Every page requires a session by default** (`app/middleware/auth.global.ts`). To opt out:

```ts
definePageMeta({ public: true, layout: 'auth' })
```

- The customer site (every path outside `/admin`, D93) is public and never reads the admin session (`isAdminPath`).
- Unauthenticated users on an admin page are sent to `/admin/login?redirect=<original path>`; after login, a `redirect` outside `/admin` goes to `/admin`.
- Logged-in users visiting `/admin/login` are sent to `/admin`.
- **On a temporary password**, every admin page sends to `/admin/change-password?redirect=<original path>` (no sidebar: the `auth` layout). After the change the app continues to that path. The page is also in the user menu ("Change password") for a voluntary change; there it has a Back link, and after saving it goes back.

| Case | Behavior | Tested |
|---|---|---|
| Sign in with a temporary password | `/admin/me` says `mustChangePassword`; every page goes to the change-password page, titled "Choose your password", with Log out | e2e `password.test.ts` |
| Wrong temporary/current password | "Your current password is incorrect."; stays | e2e |
| Repeat doesn't match, or same as the current one | Field errors; nothing sent | e2e, unit `password-form.test.ts` |
| A route answers 403 `PASSWORD_CHANGE_REQUIRED` mid-session | Goes to the change-password page (not a lost session) | e2e, unit `api-fetch.test.ts` |
| A dangerous change answers 403 `CONFIRMATION_REQUIRED` (D246) | "Confirm it's you" (`<ConfirmIdentityModal>`, `POST /api/me/confirm`); confirmed, the same request is sent once more; a wrong password stays on its field; Cancel sends nothing, silently; a second refusal is shown as it is | unit `api-fetch.test.ts`; e2e `payments.test.ts` (mocked, and on the real server); server `confirmation.service.test.ts`, `routes.test.ts` |
| Five wrong passwords in a row in "Confirm it's you" | That session is deleted (401, signed out); the account's other devices stay signed in | server `confirmation.service.test.ts` |
| Password changed | Other devices are signed out (`revokeOtherSessions`), this one continues | e2e (request body); real-server |
| Typing a new password | The rules' checklist under the field ticks "At least 8 characters" and "Repeat new password matches"; "Not a commonly used password" (last, with why) is checked once typing pauses: a spinner, then ticked or red; no answer leaves it pending until the save ([`<PasswordRequirements>`](./ui-helpers.md#passwordrequirements-and-generatepasswordbutton), D210) | e2e `password.test.ts`, unit `password-requirements.test.ts` |
| Generate a strong password | The button in the New password field fills both new fields with a random `xxxxx-xxxxx-xxxxx-xxxxx` password, turns Show passwords on, and that is what is sent; its leaked-password line ticks | e2e `password.test.ts`, unit `password-requirements.test.ts` |
| Breached new password | Better Auth refuses (`PASSWORD_COMPROMISED`): "This password is too common. Choose another one." on the New password field (focused), the checklist's breach line red until the password is changed, no alert (D210) | e2e `password.test.ts` (mocked answer); real-server (step 1.2) |

---

## Account security: two-step sign-in (D242)

`/c/<slug>/admin/account-security` and `/c/<slug>/counter/account-security` (layout `auth`, in each user menu under Change password) turn two-step sign-in on and off for the signed-in account. Optional for owners and staff, never required at the counter (account security plan, Q1). Every session opens it (no `permission`: it touches only one's own account).

- `<AccountSecurity :enabled :email :back-to :back-label :changed>` (root): the status (**On**/**Off**), **Turn on** (shows `<TwoFactorSetupFrame>` with Cancel), **Turn off** (`<TwoFactorTurnOffModal>`), Back. The feature pages (`auth/AccountSecurityPage.vue`, `counter/CounterAccountSecurityPage.vue`) pass their session's `user.twoFactorEnabled` and `twoFactorChanged`.
- `<TwoFactorSetupFrame :intro :email :done>` (root): the whole setup task frame, shared with the console's `/platform/two-factor`: password → QR code and setup key → backup codes (shown once; Copy, Download; the tick) → a code from the app. Success toasts "Two-step sign-in is on / You were signed out on your other devices." and then awaits `done`; slot `secondary` (`{ saving }`) is the footer's second button (console: Log out; account security: Cancel).
- `<TwoFactorTurnOffModal>` (root): the password, then `useMutation` `account:two-factor-off` (invalidates `staff`); a wrong password beside the field, any other refusal in the modal; `close(true)` once off.
- `useTwoFactorSettings()` (root): `start(password)` (`/two-factor/enable`, `method: 'totp'`), `confirm(code)` (`/two-factor/verify-totp`), `turnOff(password)` (`/two-factor/disable`). After a timeout, network or server error during confirmation or disable, read `/api/auth/get-session` once without cache. Require a matching user ID, unchanged identity generation and an explicit boolean flag. If uncertain, show **Check status** to reload the page without repeating the write. `INVALID_PASSWORD` becomes "Your password is incorrect." on the `password` field. Better Auth 1.7.16: enabling again, or sending a code from a signed-in session, while on is `TOTP_ALREADY_ENABLED`; turning off needs the password and swaps this browser's session.

| Case | Behavior | Tested |
|---|---|---|
| Turn on (owner, cashier) | Password, codes, code; toast; status On; the other sessions end (server after-hook) | e2e `two-factor.test.ts` (mocked); server `identity.two-factor.test.ts` |
| Next sign-in | The password step asks for the code; no session until it | e2e `two-factor.test.ts` (real server, seeded `twoStepCashier`); server |
| Cancel during setup | Back to Off; Better Auth keeps an unverified secret that the next Turn on replaces; nothing is on | e2e |
| Turn off | Password; wrong one beside the field; then Off, and the password alone signs in | e2e (mocked, real server); server |
| A super admin turns it off (e.g. one who owns a cafe) | 403 `TWO_FACTOR_REQUIRED` from a before-hook in `identity.auth.ts` ("The platform team must keep two-step sign-in on."), shown in the modal; still on | server (guard removed: fails); e2e |
| Another person signs in from another tab mid-setup | The page body is keyed by `userId`: it starts over, no key or codes left | e2e `two-factor.test.ts` |
| Support visit (D193) | `useMutation` sends nothing in a read-only session ("Nothing was changed") | by `useMutation` |
| Lost authenticator and backup codes | The platform team: the console's account page, **Turn off two-step sign-in** with a reason and the super admin's own password (D247); every session ends; the password alone signs in again | server `accounts.service.test.ts` (Better Auth sign-in asks for a code before, not after; guards: still on, version, super admin, own account; the secret deleted), `routes.test.ts`; e2e `platform-accounts.test.ts` (mocked) |
| Your devices (D243) | `useAccountSessions` (`account-sessions:list`, `GET /api/me/sessions`): device, sign-in time, **This device**; a failed load is `<ApiErrorAlert>` with Retry. **Sign out N other devices**: `useSignOutOtherDevices(sessions)` (`account-sessions:sign-out-others`, confirm, Better Auth `/revoke-other-sessions`). After a network, timeout or server error, refresh the list once. Only a successful read with this session alone confirms the result. Retry on the list never repeats the write. Turning two-step sign-in on or off refreshes the list | e2e `two-factor.test.ts` (mocked; real server with two browsers); server `sessions.service.test.ts` |
| A workspace session a day old (D243), or 30 days for an owner who chose Keep me signed in (D286; never a super admin) | Any admin, counter or console request answers 401 `SESSION_EXPIRED` and the session is deleted (`requireWorkspaceSession`); the app's 401 handling goes to sign-in with `?redirect=`, where `<SignInEndedAlert>` shows "Your sign-in has ended. For security, sign in again to continue." (D299). The customer site shares the session: an owner signed in there more than a day ago meets this when opening Admin workspace | server `workspace-session.test.ts`, `routes.test.ts`; e2e `auth.test.ts`, `session.test.ts` |
| Staff | The **Two-step** column (On / Off), the phone row's "Two-step sign-in"; own cafe's people only | e2e `staff.test.ts`; server `staff.service.test.ts` (two cafes) |

## How the session works

- Better Auth (`@nuxtjs/better-auth`, `server/auth.config.ts`) owns accounts and the session cookie (HttpOnly, same origin) and keeps it fresh itself: there is no token refresh in the app.
- A Better Auth account is **not** admin access: customers and branch staff sign in through the same routes. Admin access is the account's role **in that cafe** (`member.role` owner, D135), checked by the server on every `/api/admin` request (`requirePermission`), plus a super admin's read-only support visit the owner allowed (D193). `user.role` (`customer` \| `superadmin`) is the platform role and grants no cafe access.
- On the first navigation, the middleware calls `fetchSession()` once. While it waits, `preloadPage(to)` (`app/utils/preload-page.ts`, D310) starts loading the page's code and its layout's; nothing waits for them, and nothing shows before the check ends. Public pages skip it.
- When any request answers 401 or 403 `NOT_ADMIN`, the API layer ends the identity (`useSessionIdentity().change('logout')`): the session boundary clears every workspace and its data, and `plugins/api.ts` redirects to `/admin/login?redirect=…`. No retry. (Changing someone's access, disabling them or resetting their password deletes all their sessions, so they usually get a 401.)
- Session-expiry errors are never toasted ([`isSilentError`](./errors.md#issilenterror)).
- **How long (D243, D286):** a customer's session lasts 90 days, renewed while used; a workspace's a day from sign-in, or 30 days for an owner who ticked **Keep me signed in on this device** on the admin's sign-in page. The page asks for it with `useKeepSignedIn()` (`app/features/auth/composables/useKeepSignedIn.ts`, `POST /api/me/keep-signed-in`) after a sign-in succeeded, on the password, two-step code and Google paths alike; a refusal is the toast "You're signed in for today only", and the sign-in still stands. Rules: [security → Sessions](../server/security.md#sessions).

## Test accounts (local dev)

The local setup on a fresh database, and for trying every role without onboarding each one (D209, D220). Staging and production: [operations → Setting up an empty environment](../server/operations.md#setting-up-an-empty-environment-d220). With `pnpm dev` running:

| Command | Does |
|---|---|
| `pnpm dev:accounts` | Creates or resets the test accounts below and writes them, with their sign-in links, to `dev-accounts.local.md` (git-ignored). Creates NUK Cafe and Second Cafe (`/c/second`) with a Main branch when missing. |
| `pnpm dev:reset <email>` | Any account (one made in the app too) back to the test password, keeping its roles. |
| `pnpm dev:mail` | The 10 newest password reset and email confirmation links from the outbox, sent or not, to follow the real "Forgot password" flow without a mail account. |

| Email | Role | Signs in at |
|---|---|---|
| `superadmin@nuk.test` | Platform super admin, no cafe access | `/platform/sign-in` |
| `owner@nuk.test` | Owner of NUK Cafe | `/c/nuk/admin/login` |
| `manager@nuk.test` / `staff@nuk.test` | Manager / staff at NUK's Main branch | `/c/nuk/counter/sign-in` |
| `customer@nuk.test` | Customer with a member profile at NUK | `/sign-in` |
| `owner@second.test` | Owner of Second Cafe, for checking cafe isolation by hand | `/c/second/admin/login` |

- **Password:** `nuk-dev-password` for all, or `NUXT_DEV_ACCOUNTS_PASSWORD`. Written straight to the database, so the breached-password check (sign-up, change password) doesn't apply to it.
- **Reset:** each run sets the password, the role and exactly that role's access in its cafe (a test account given other access there loses it), and clears a forced password change, two-step sign-in, a ban; it signs the account out everywhere and bumps its version (an open admin form gets a conflict). Audited as `dev.account.reset`.
- **Super admin:** the console still requires two-step sign-in (D188), so after a reset it asks to set it up again (any authenticator app).
- **Dev server only:** the tasks refuse outside `import.meta.dev`, and the services refuse without `dev: true`; Nitro's `/_nitro/tasks` endpoint exists only in dev anyway. The `.test` domain is reserved: these addresses never reach anyone.
- Source: `server/tasks/dev/`, `server/features/identity/dev-accounts.service.ts`, `scripts/dev-accounts.mjs` (`NUXT_DEV_URL` for another address than `http://localhost:3000`). Tests: `server/features/identity/tests/dev-accounts.test.ts`.

## `loginRedirectTarget`

```ts signature
import { loginRedirectTarget } from '~/features/auth'

function loginRedirectTarget(redirect: unknown, slug: string): string
```

Where to go after login: the `?redirect=` value if it's an admin page of **this** cafe (`/c/<slug>/admin/…`) other than its login page, otherwise the cafe's dashboard (`adminHomePath(slug)`). Another cafe's page, the customer site, `//other-site.com` (protocol-relative, an open redirect) and absolute URLs all go to the dashboard. Used by `LoginPage`, `ChangePasswordPage`, `AccountSecurityPage`, `middleware/auth.global.ts` and `plugins/auth-sync.client.ts` when another tab logs in. Exported from `~/features/auth`.

## Across tabs

A login or logout goes through `useSessionIdentity().change()`, which fires the runtime hook `app:auth-changed`. `plugins/auth-sync.client.ts` forwards it to the app's other open tabs, so they log out (to `/admin/login?redirect=<their page>`) or continue from the login page. Cases: [App-wide behavior → Session loss](./app-behavior.md#session-loss).

## Identity generation

`useSessionIdentity().generation` (read-only; `useAuth`, `useCounterSession` and `usePlatformSession` expose the same value as `generation`) increments whenever the signed-in identity changes: login, logout, expiry, or another person through another tab. The change fires the runtime hook `app:session-changed` (`{ signedIn, source }`). The API layer uses it to discard responses from an earlier identity, and `plugins/session-boundary.client.ts` clears that identity's data, toasts, overlays and forms. Features don't use it directly. Contract: [App-wide behavior → Session-transition contract](./app-behavior.md#session-transition-contract) (D29).


## Account browser verification (D217)

`useAuthRequest()` is the shared transport behind the four account/session composables. It captures Nuxt context during setup and returns the existing typed POST helper. With the deployed public configuration enabled, sign-in, sign-up, reset-email requests, verification-email resends and a new guest at Place order (D321) open `HumanCheckModal`; cancel/Back preserves input and sends no request. A check that wasn't passed rejects with an `ApiError` whose code is `HUMAN_CHECK_CANCELLED` or `HUMAN_CHECK_UNAVAILABLE`, or the server's `HUMAN_CHECK_FAILED`. Each submit uses a fresh single-use token header, with automatic HTTP retries disabled. The server independently requires strict action/hostname verification; changing client configuration cannot bypass it. Other auth actions retain their original behavior.

The modal loads Cloudflare's official script only on demand, removes each widget on close, and offers retry after load/network/expiry failure. Do not store tokens in state, localStorage, analytics or logs. See [operations](../server/operations.md#account-browser-verification-d217) and [verification evidence](../progress.md#cloudflare-account-bot-protection-d217-2026-10-27).

## Google accounts (D259)

The platform's sign-in and sign-up pages discover current availability through `useAccountProviders()` (`account:providers`, `GET /api/account/providers`, no-store) on every entry, including client navigation after sign-out. The small provider read joins the initial structure gate. A discovery failure leaves email/password usable with a retry alert; the endpoint returns no credentials. Public availability survives identity changes. They offer Google behind `NUXT_PUBLIC_GOOGLE_AUTH_ENABLED` (default false). The shared `useGoogleAuthPopup()` opens a browser popup synchronously on the click, then starts `useGoogleAuthRequest()` (Better Auth 1.7.16 `disableRedirect: true`), the same wiring as the workspace pages. The parent form stays mounted; its footer keeps its normal label/color while disabled. The callback sends only completion metadata on a same-origin per-attempt BroadcastChannel; the originating scope validates the sender origin, callback marker and attempt, verifies a fresh non-guest session, and announces login before navigation. Blocked popups, a popup closed before it reaches Google, initiation failures, provider errors and a three-minute timeout return a bounded inline error and allow retry; once at Google, Cancel ends the attempt without an error (see the cut handle below). Leaving the page, or an identity change before the callback reports, closes the popup and discards its completion. After the callback reports success the cookie already belongs to the Google account: another read on the page may observe it first (a phone's original tab refetches stale data when the popup tab closes), so the final check reads the server session directly and is not discarded by that identity generation. The channel and popup-close/timeout timers are scope-local, with no credentials, tokens or account data in storage. Only the completed, fresh callback session announces login through `useSessionIdentity`. D260: verified same-email password accounts reuse the existing account through Better Auth linking; both emails must be verified; temporary-password, banned and platform accounts without configured 2FA are refused before linking. D262 challenges configured two-step/platform users after Google; temporary passwords and platform 2FA setup still use password sign-in; Google-only users set a password through Forgot password for account security/deletion. Setup, rollout, errors and verification: [Google accounts](../plans/google-auth.md).


### Google popup window (D261, 2026-11-06)

The popup opens centered on the browser window (`googlePopupFeatures`). `/google-callback` has no layout and no visible content: it reports on the channel, then closes on acknowledgement or after 500 ms. The opener also closes the popup as soon as the result arrives. If the browser refuses to close it, the window continues on `/sign-in` with bounded query values (`googleCallbackFallback`). `onAPIError.errorURL` is `/google-callback`, so a failure without a usable state, which ignores `errorCallbackURL`, closes the window too; that address has no attempt, so it reports the failure on the shared failure-only channel `GOOGLE_POPUP_FAILURES` and the form says "did not finish".

**The handle is cut once the popup reaches Google.** Google's pages send a strict `Cross-Origin-Opener-Policy`, which moves the popup to another browsing context group: the form's handle then reads `closed === true` while the window is open, stays cut when the window returns to our origin, and `popup.close()` no longer reaches it. `useGoogleAuthPopup()` therefore trusts `popup.closed` only while the popup shows our blank page (during the initiation request). After that only the callback's message, `cancel()` or the three-minute timeout settle it. `GoogleSignInButton` reads "Cancel Google sign-in" in place while pending (emits `cancel`; pages call `googlePopup.cancel()`), which settles silently (`aborted`). A window the form can no longer close may still finish: its result reaches no listener and it closes itself or continues on `/sign-in`. Tests: the e2e Google mock sends `Cross-Origin-Opener-Policy: same-origin` (`GOOGLE_PAGE` in `google-account.test.ts`); never assert that the form closed a window already at Google (D261, 2026-11-06).

## Google at workspace sign-in (D262)

The shared root `useAccountProviders()` discovers availability on every sign-in page entry. The root `GoogleSignInButton` uses the same task-form layout and defaults on account, admin, counter and platform pages. `useGoogleAuthPopup({ start, finish, surface })` owns popup cleanup and same-origin/attempt validation; workspace callers use `useGoogleAuthRequest()` to start the platform Better Auth route and supply their existing `finishLogin` / `finishSignIn`. The returned step is `two-factor` or `signed-in`. A pending challenge never checks workspace access or announces login. A completed non-guest session announces the new identity before authorization, so a wrong-workspace login still clears the old account in other tabs. The existing completion check controls access, refusal, sign-out and redirects. All five forms use `TwoFactorCodeForm` when Google requires a code. No feature imports another feature's private Google code. On the customer's two pages `GoogleSignInOption` shows, in a browser built into another app (`isInAppBrowser()`, `app/utils/in-app-browser.ts`), where Google refuses to sign in, a note with **Copy link** in its place (D338); the workspaces' pages keep the button.

**Refusal reasons (D299).** A protected account gets its own code, lowercase from the link validation and uppercase from the session guard, both allowlisted by `googleSignInErrorCode()` (`app/utils/google-sign-in.ts`): `google_temporary_password` ("This account still has a temporary password. Sign in with your email and that password to choose a new one, then you can use Google."), `google_two_factor_setup_required` (a super admin without two-step sign-in), `google_account_disabled` (a ban; also Better Auth's own `BANNED_USER`), and `google_password_required` (no stored account, or a non-Google OAuth path). Order: ban, temporary password, super admin. Tests: server `google.auth.test.ts` (both paths, each code), unit `google-sign-in.test.ts`, e2e `google-account.test.ts`.

D262 supersedes the earlier Google-only password fallback for configured two-step/platform users. Temporary passwords, active bans and platform accounts without configured 2FA retain their password fallback; password confirmation and security setup still need a local password. Native challenge integration and verification are in [the Google plan](../plans/google-auth.md#workspace-google-sign-in-d262-2026-11-04).


### Google popup document policy (D261, 2026-11-05)

COOP belongs to the loaded document, not the current router URL. All app documents use `same-origin-allow-popups`, including public menu and workspace documents that can navigate to Google sign-in. The passive callback keeps `unsafe-none` and no-store. Narrow sign-in URL exceptions miss router navigation from a stricter document. No forced document reload or new navigation middleware is used; existing sign-out, session-expiry draft recovery, leave guards and redirects remain in control. This relaxes outgoing popup isolation for the OAuth integration while retaining isolation from cross-origin openers; the same-origin policy still restricts cross-origin reads. The Google destination allowlist, CSP, callback origin/attempt validation and fresh-session check remain unchanged. Browser regressions start from actual menu links and protected workspace redirects, assert popup completion/actual closure, and check that menu-to-auth navigation retains its document. See [the COOP directives](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Opener-Policy#same-origin-allow-popups).
