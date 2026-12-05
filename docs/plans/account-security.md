# Account security: two-step sign-in, session length, re-confirming dangerous actions

Status: **step 1 done (D242, PR #231); step 2 done (D243, PR #232)**; step 3 done (D246, PR #234); step 3b done (D247, PR #235); step 4 done (D248, PR #236); step 5 done (2026-11-13, PR #312, no new decision: Q4). Left: two-step required for owners after a grace period (checked 2026-12-05). No mockup rounds (step 1 waived; D245 made that the default). Follows the [workspace access plan](workspace-access.md) (done: D239 refusal panels, D240 page access, D241 the sign-ins' rules). Related: D45 (sessions), D52 (admin is owners only), D97 (one session per browser), D102 (counter), D135 (platform team never opens cafe data), D188 (two-step sign-in for super admins), D193 (support access).

## 1. Where we are (checked in the code, 2026-10-30)

| Area | State |
|---|---|
| Access on every request, per cafe | ✅ `server/utils/access.ts` (D134); pages by permission (D240); refusal panels at every sign-in (D239, D241) |
| Passwords | Breached-password check on set; sign-in 5 per minute per network address (`identity.auth.ts` → `rateLimit`, `cf-connecting-ip`); human check on sign-up/sign-in |
| Ending access | Changing or removing a person's access, disabling them, or resetting their password deletes all their sessions (`staff.service.ts`, `staff.repository.ts` → "Signs the account out everywhere") |
| Two-step sign-in | Better Auth `twoFactor` plugin (`identity.auth.ts`). **Required for super admins** (D188); setup page only in the console (`app/features/platform/components/PlatformTwoFactorPage.vue`). The cafe sign-ins and the customer sign-in already ask for a code when an account has it (`<TwoFactorCodeForm>`, e2e `two-factor.test.ts`), but **owners and staff have no page to turn it on** |
| Sessions | **7 days for everyone, renewed once a day while used** (`session: { expiresIn: 7 * DAY, updateAge: DAY }`): customers, counter tablets, owners and super admins alike |
| Seeing sessions | No "your devices" page; the only way to end one's other sessions is changing the password (`revokeOtherSessions: true`). The console can sign an account out everywhere (P1, D187) |
| Dangerous actions | No re-confirmation: payment receiving settings (`PUT /api/c/<slug>/admin/khqr`, `…/khqr/token`), giving someone admin (staff create/update with `admin: true`), owners added/removed/transferred (`/api/platform/tenants/{id}/owners/**`) |
| Owners' view of staff | Name, email, roles; no last sign-in, no two-step status |

## 2. How others handle it

- **Two-step sign-in:** Shopify lets every staff account turn it on for itself; on its top plan owners can require it for everyone, with POS-only staff exempt ([Shopify: two-step authentication](https://help.shopify.com/en/manual/your-account/logging-in/two-step-authentication), [requiring it](https://help.shopify.com/en/manual/organization-settings/security/two-step-authentication)).
- **Session length:** every session needs an absolute limit, shorter for valuable accounts (OWASP: [insufficient session expiration](https://owasp.org/index.php/OWASP_Periodic_Table_of_Vulnerabilities_-_Insufficient_Session_Expiration)).
- **Re-confirming:** GitHub's "sudo mode" asks for the password or a code before sensitive actions, then trusts the session for a few hours ([GitHub: sudo mode](https://docs.github.com/en/enterprise-server@3.22/authentication/keeping-your-account-and-data-secure/sudo-mode)). Better Auth has a "fresh session" age (`freshAge`) for its own sensitive endpoints ([Better Auth: session management](https://www.better-auth.com/docs/concepts/session-management)); our routes need their own check.
- **Shared counters:** Toast and Square sign the device in once; each person then uses a short PIN, and an idle timeout returns to the PIN screen. Toast's kitchen-display screens are exempt from the idle lock so orders stay visible ([Toast: screen timeout](https://support.toasttab.com/en/article/Adjust-POS-Screen-Timeout), [Toast: passcodes](https://support.toasttab.com/en/article/Find-Change-or-Fix-Your-POS-Access-Code-Passcode), [Square: passcodes](https://square.com/help/us/en/article/5643)). **Our counter's queue is like that kitchen display: no idle lock.**

## 3. The owner's answers (2026-10-30: every recommendation)

- **Q1 Two-step sign-in for owners and staff:** available to every owner and staff member (self-service). Owners first optional, then **required for owners** after a short grace period (a later step; the period is set then). **Never required for counter staff** (it would slow the counter).
- **Q2 Session length:** customers keep **7 days** (renewed while used). Owners, staff and super admins: **1 day** absolute, so a tablet or phone left signed in is signed out by the next day. **Revised 2026-11-25 (D286):** customers **90 days** renewed while used (they were asked to sign in again after a week away); an owner may tick **Keep me signed in on this device** at the admin's sign-in for **30 days** from sign-in; counter staff, managers and super admins keep 1 day.
- **Q3 Re-confirm (password or code, valid about 15 minutes) before:** changing payment receiving settings (KHQR settings and the Bakong token); giving someone admin (owner) access; adding, removing or transferring owners (console).
- **Q4 PIN mode for the counter:** not now. Instead a **Switch person** action on the counter. Revisit PINs if cashiers find switching slow.

## 4. Steps (one branch and PR each, in this order)

### Step 1: two-step sign-in for owners and staff ✅ (D242, PR #231)

Built as planned: the page per workspace, the shared `<TwoFactorSetupFrame>` (the console's setup moved to the root), the Staff column. Also: a super admin can't turn it off (server). Deferred: the lost-authenticator recovery below (QA1, answered by D245: step 3b).

- An **account security** page for a signed-in owner or staff member, reachable from the admin's and the counter's user menus: turn two-step sign-in on (password → QR code and key → backup codes → a code from the app), and off (password). Reuse the console's setup flow (`PlatformTwoFactorPage.vue`, `usePlatformSession.startTwoFactor` / `confirmTwoFactor`, D188) rather than a copy: move the shared part to a root building block if both need it (app-architecture: promote when a second feature needs it).
- Setting it up already ends the account's other sessions (`identity.auth.ts` after-hook on `/two-factor/verify-totp`): keep that, and say so on the page.
- Staff page: a **Two-step sign-in: on/off** column or badge per person (the server adds `twoFactorEnabled` to the staff list; owners only see their own cafe's people).
- Tests: e2e setup and turn-off for an owner and a cashier (mocked API), the code asked at the next sign-in (real server, a seeded account), Staff shows the status, two-cafe isolation for the new field.
- Decision: a new D (how setup is shared with the console; what owners see).

### Step 2: session length by role, and "Your devices" ✅ (D243, PR #232)

Verified first, as asked: Better Auth 1.7.7 can set a per-session `expiresAt`, but its renewal would push a 1-day session to 7 days on the first read, and clamping renewals would write the session row on every request. Built instead: the day limit is checked on every workspace request (`workspaceSession`, `server/utils/access.ts`), from the session's own sign-in time; access gained mid-session therefore needs a new sign-in at the workspace. Your devices uses our own `GET /api/me/sessions` (Better Auth's `/list-sessions` returns tokens to the browser) and Better Auth's `/revoke-other-sessions`. It shows the sign-in time, not "last used" (Better Auth only updates a session when it renews it).

- 1 day for any account that is an owner, staff member or super admin; 7 days for others. **Needs verification first** (installed `better-auth` ^1.7.7, its current docs, never from memory): whether `databaseHooks.session.create.before` may set `expiresAt` per user, and whether `updateAge` renewal then extends it past the limit (the limit must be absolute: measured from sign-in, not renewed). If the hook can't do it, record the alternative before building.
- A role change after sign-in: removing access already deletes sessions; gaining access mid-session keeps the 7-day session until the next sign-in. Decide whether that's acceptable (likely yes: the server checks every request; record it).
- **Your devices** on the account security page: this browser and the others (device, last used), **Sign out other devices** (Better Auth's session list and revoke endpoints, checked against the installed version).
- Tests: server test that a staff sign-in's session ends after a day and a customer's doesn't; e2e for the devices list and signing others out.

### Step 3: re-confirm before dangerous actions (built, D246)

Built as below, with two choices made in the step: kept on the session row (`confirmed_at`, `confirm_failures`), and the password only (every staff and owner account has one). Staff access changes ask only when they **give** admin. [Decision](../decisions.md#d246-confirm-its-you-before-dangerous-changes-per-session-password-15-minutes-2026-11-01).


- A server check (a new access helper beside `requirePermission`, `server/utils/access.ts`) that the session was confirmed within 15 minutes; refused with a clear code (e.g. `CONFIRMATION_REQUIRED`). Confirming: the password, or a two-step code when the account has it. Where the confirmation time is kept (the session row's own field, or a small table) is decided in the step; it must be per session, server-side, and cleared at sign-out.
- The app: `apiFetch`/`useMutation` turns that code into a confirm dialog, then repeats the request once (the request's idempotency key and version unchanged).
- Applies to: `PUT …/admin/khqr`, `PUT/DELETE …/admin/khqr/token`, staff create/update that gives `admin`, console owner add/remove/transfer.
- Tests: each route refuses without confirmation and works after; removing the check fails its test; confirmation expires; another session's confirmation doesn't count.

### Step 3b: the platform team turns off a lost two-step sign-in (QA1, D245; built, D247)

Built as below. The account page also shows **Two-step sign-in: On/Off** for every account; the button appears only when it's on. [Decision](../decisions.md#d247-the-platform-team-turns-off-a-lost-two-step-sign-in-qa1-2026-11-01).


- Console → an account's page: **Turn off two-step sign-in**, beside Sign out everywhere, only when the account has it. Super admins with the console's account permission only; never a cafe owner (one account can work at several cafes).
- One batch: two-step data removed, every session of the account deleted, an audit row (who, whose account, when). Not for a super admin's own account, nor another super admin's (their two-step sign-in is required, D188; that stays the manual reset in operations).
- Re-confirmed like step 3's actions (it removes a protection). Tests: refused for cafe staff and owners, for super admin targets, without confirmation; the account's sessions end; the audit row; two-cafe accounts unaffected elsewhere.

### Step 4: owners see their staff's access (built, D248)

**Changed with the owner (2026-11-01):** not the account's sign-in from Better Auth's sessions, which is the platform's and would show when someone was at another cafe, but **Last active here**: when they last opened this cafe's admin or counter (`workspace_visits`, written by the `/me` checks at most hourly). Two-step status already came with step 1 (D242). [Decision](../decisions.md#d248-owners-see-when-staff-were-last-active-here-never-elsewhere-2026-11-01).


- Staff list: last sign-in (from Better Auth's sessions) and two-step status. Only this cafe's staff (two-cafe isolation test). No new action: disabling someone already signs them out everywhere.

### Step 5: Switch person on the counter (built, 2026-11-13)

- Counter user menu → **Switch person**: signs out and shows the counter sign-in at once, keeping the branch in `?redirect=`. No idle auto-lock (the queue must stay visible).
- Built: `useCounterSession().signOut({ switchPerson: true })`; the sign-in's `counterRedirectTarget` already keeps the redirect inside this cafe's counter, and the branch page's own checks (D240) refuse someone who doesn't work there. e2e: `counter.test.ts` "switching person at the counter" (fails with the redirect left out).

### Later (not planned in detail)

- Two-step required for owners after the grace period (Q1's second half).
- Per-account sign-in limits (many customers share a cafe's Wi-Fi address), "new sign-in" emails to owners.
- A PIN mode for the counter (Q4), only if asked.

## 5. Edge cases to keep in mind

- **Lost authenticator:** backup codes at setup; an owner without them is helped by the platform team. **QA1 answered (owner, 2026-11-01, D245):** the console can turn two-step off for an account (the platform team only, audited, signing the account out everywhere). Cafe owners can't do it for their staff: one account can work at several cafes.
- **Shared counter tablet with two-step:** counter staff aren't required to use it (Q1), but a staff member who turned it on enters a code at the counter like anywhere else.
- **Support visits (D193):** a super admin on a visit never re-confirms cafe actions: visits are read-only already.
- **Session cut at 1 day mid-shift:** the 401 already sends the person to sign-in with `?redirect=`; unsaved form drafts are kept by the existing draft rules. Check the counter's queue recovers cleanly after re-sign-in.
- **Two tabs:** confirming in one tab should count for the other (same session).
