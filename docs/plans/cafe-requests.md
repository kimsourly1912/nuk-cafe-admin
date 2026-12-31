# Cafe requests: a signed-in person asks for a cafe, the platform team approves (phase R)

_Status: R1–R4 built in one PR (D288), 2026-11-28, merged (PR #323); owner check on staging pending (2026-12-05). Owner: "any verified account, go with your recommendations"; then "start all of them in one PR"._

## Purpose and scope

Today a person who wants a cafe on Angder sends their details by chat, and a super admin types them
into New cafe (D142, D146). Mistyped emails, a wrong address or a temporary password sent to the
wrong person are possible, and nothing records who asked.

- **In scope:** any account with a verified email asks for a cafe from `/cafes`; the platform team
  sees the requests in `/platform`, edits them if needed, and approves (the cafe is created with the
  applicant as its first owner) or rejects; the applicant sees the status and is emailed the result.
- **Unchanged:** only the platform team decides that a cafe exists (multi-tenant plan, "Only super
  admins create tenants"). Approval is a super admin's action, never automatic.
- **Out of scope (T3):** instant self sign-up, trials, plans, limits, billing,
  automatic approval. An approved cafe starts on the Free plan ([D328](../decisions.md#d328-cafe-plans-free-regular-and-business-set-by-a-super-admin-2026-12-30)). This plan is not the start of T3; T3 may later add automatic approval on top of this table.

## Owner decisions (2026-11-28, "go with your recommendations")

1. **Who may ask:** any account with a verified email, including people who already own or work at
   a cafe (a second cafe). Not guests (Better Auth anonymous), not banned accounts, not unverified
   emails. **Super admin accounts don't ask**: they have New cafe, and a super admin never approves
   their own request (the console's self-protection rule).
2. **The form asks for:** cafe name, the address (`/c/<slug>`), the first branch's name, its time
   zone, a contact phone (required: the platform team needs to reach them) and an optional note
   (at most 1,000 characters). No business documents.
3. **One open request at a time.** After a rejection or a withdrawal the person may ask again at
   once; the rate limit and the one-open rule limit abuse.
4. **Rejection:** a required internal reason (platform team only, like ban reasons) and an optional
   message to the applicant. Without a message the applicant sees a fixed text.
5. **Free.** Approving creates the cafe as New cafe does today; no plan or invoice.

## Flow

```text
Signed-in person (verified email, not a guest, not banned, not a super admin)
   ↓  /cafes → Request a cafe (form; the address checked while typing)
POST /api/me/cafe-requests            the account from the session, never from the body
   ↓  one batch: request row (pending) + audit + outbox "new request" alert to the platform team
/platform/requests                    Pending first; open one
   ├─ Edit       name, address, branch, time zone (version-guarded), audited
   ├─ Approve →  ONE batch: the New cafe statements (owner = the applicant's account)
   │             + the request → approved, guarded on pending + version
   │             + tenant_notes (contact phone and name from the request)
   │             + audit + outbox email "Your cafe is ready" with /c/<slug>/admin
   └─ Reject  →  one batch: → rejected + reason + optional message + audit + outbox email
/cafes                                the applicant sees Pending / Approved (Open cafe) / Not approved;
                                      Withdraw while pending
```

## Who owns what

```text
app/features/account (or the feature owning /cafes)   Request a cafe form, status card, Withdraw
app/features/platform                                  Requests list and request page
server/api/me/cafe-requests/**                         applicant routes (thin)
server/api/platform/cafe-requests/**                   console routes (thin)
server/features/tenants/                               cafe-requests.service.ts, cafe-requests.repository.ts
                                                       (the tenants feature owns creating cafes, so it owns
                                                       turning a request into one)
shared/contracts/cafe-requests.ts                      schemas; reuses the cafe name, slug, branch name,
                                                       time zone and E.164 phone schemas
```

The request service calls the tenants feature's own create plan (below); no other feature's
repository is read. The applicant routes never return internal fields.

## Data model

`cafe_requests` (feature `tenants`, migration `0069_cafe_requests`, expand only). A platform row:
no `tenant_id`, because the cafe doesn't exist until approval.

| Column | Notes |
|---|---|
| `id` | Primary key |
| `user_id` → `user.id` | The applicant. ON DELETE CASCADE is not relied on: erasure handles it (below) |
| `cafe_name`, `requested_slug`, `branch_name`, `timezone` | The same rules as `createTenantSchema`. The slug is **not reserved** by a request (no address squatting) |
| `contact_phone` | E.164, required |
| `note` | Optional, at most 1,000 characters |
| `status` | `pending` \| `approved` \| `rejected` \| `withdrawn`, with a CHECK constraint |
| `decision_reason` | Internal, required on reject; never returned to the applicant |
| `applicant_message` | Optional, shown to the applicant on reject |
| `decided_by` → `user.id`, `decided_at` | Set on approve and reject |
| `tenant_id` → `organization.id`, nullable, RESTRICT | Set on approve; CHECK: set exactly when `status = 'approved'` |
| `version`, `created_at`, `updated_at` | Every edit, withdrawal and decision sends the version (409 when stale) |

Indexes and constraints:

- **Unique partial index `(user_id) WHERE status = 'pending'`**: one open request per account,
  enforced by the database. The service maps the violation to 409 `CAFE_REQUEST_OPEN`.
- Index `(status, created_at)` for the console's list.
- The address's uniqueness is enforced at approval by `tenant_slugs` (as New cafe does today).

**Lifecycle:** rows are never deleted by the app. `approved`, `rejected` and `withdrawn` are final.
A cafe is never deleted, so RESTRICT on `tenant_id` never blocks anything.

**Account erasure (D229, D237):** erasing an account withdraws its pending request and clears the
personal fields (`contact_phone`, `note`, `applicant_message`) on all of its requests in the
erasure's batch; the row stays as the record of a decision. An erasure test proves it, including a
request decided while the erasure runs. The unsent approved or rejected email to the applicant loses
its address and text in the same batch (its payload names the account); mail to the platform team
doesn't. Any unsent email about a request loses them after 24 hours.

**Daily limit:** 3 new requests per account from midnight in Phnom Penh, counted inside the create's
batch from the account's own rows (429 `DAILY_LIMIT_REACHED`). A retry with the same key isn't a new
one; a withdrawn request still counts.

## Server

### Applicant routes (`/api/me/cafe-requests`)

| Route | Rules |
|---|---|
| `GET /api/me/cafe-requests` | The session's account's requests, newest first; public fields only |
| `POST /api/me/cafe-requests` | Verified email (else 403 `EMAIL_NOT_VERIFIED`), not a guest, not banned, not a super admin (403 `CAFE_REQUEST_NOT_ALLOWED`); rate limited per address (`RATE_LIMIT_ACCOUNT`); no Turnstile (see "Verified while building"); 201 |
| `POST /api/me/cafe-requests/{id}/withdraw` | Own request only (another person's is 404); `pending` and the version read, else 409 |
| `GET /api/me/cafe-requests/slug-availability?slug=` | The same answer as the console's check, rate limited. Advisory: approval decides. Addresses are public, so this reveals nothing private |

Eligibility is checked again inside the insert's batch (the account still verified, not banned),
as `requireEligibleAccount` does for New cafe.

### Console routes (`/api/platform/cafe-requests`)

New grant `cafeRequest: ['read', 'review']` for the `superadmin` role (2FA already required).

| Route | Rules |
|---|---|
| `GET …` | Paged, filter by status, search name/email/address; Pending first |
| `GET …/{id}` | The request, the applicant's account summary (name, email, cafes they own or work at, as the account page shows) |
| `PATCH …/{id}` | Edit name, address, branch, time zone while pending; version-guarded; audit names the fields, not values |
| `POST …/{id}/approve` | Body: the version. Also needs `tenant: ['create']`. Refused when the actor is the applicant |
| `POST …/{id}/reject` | Body: the version, `reason` (required, ≤500), `message` (optional, ≤500) |

### Approval is one batch

**Problem:** `createTenant` (`server/features/tenants/tenants.service.ts`) plans its statements and
runs `db.batch` itself. If approval called it and then marked the request in a second write, a
failure between them would leave a cafe with a pending request, and two clicks could create two
cafes.

**Change:** split `createTenant` into `planTenantCreate(db, actor, input, now)`, which returns the
statements, the new ids and the error mapping it uses today, and a thin `createTenant` that runs
them. `approveCafeRequest` uses the same plan with `owner: { kind: 'existing', userId }` and adds,
in the same batch:

1. after the cafe's statements (the request names the new cafe by foreign key, which SQLite checks
   at once): `UPDATE cafe_requests SET status = 'approved', tenant_id = ?, … WHERE id = ? AND
   status = 'pending' AND version = ?`, then `requireOneChange`, which aborts the whole batch when no
   row changed. When the batch fails, the request is read again first: decided or changed meanwhile
   answers 409 (`INVALID_STATE` or `VERSION_CONFLICT`) even when the cafe's own address unique index
   failed first (a second approval), and only otherwise the cafe's own error (`SLUG_TAKEN`, …);
2. `tenant_notes` with the request's contact phone and the applicant's name;
3. the audit row `platform.cafe_request.approve` (cafe id, request id) next to `tenant.create`;
4. the outbox email.

A stale or already-decided request answers 409 `CAFE_REQUEST_CHANGED` and creates nothing. A taken
address answers `slugTaken` and the request stays pending, so the super admin edits the address and
approves again. An applicant banned or turned guest meanwhile is refused by the existing
`requireEligibleAccount` statement. New cafe's behavior doesn't change.

No idempotency key: no money moves, and the status and version guard makes a repeated approve a 409.

### Notifications

Both through the outbox (`tenant_id` null), delivered by `platform:deliver-outbox`, so a failed send
retries and never undoes the decision:

- to the platform team on a new request: an email to each super admin who can sign in, with the cafe's name and a link to the request (no applicant email or phone: open the console for those; see "Changed while building");
- to the applicant on approve ("Your cafe is ready", the admin link) and reject (the message or the
  fixed text). Withdrawal sends nothing.

Email text holds no internal reason.

## App

- **`/`:** the header has **Request a cafe** for visitors and eligible accounts, and **Your request** when there's a pending or rejected request to see. The actions fit the phone header.
- **`/cafes/request`:** signed-out visitors sign in or create an account with this page as their return address. After verifying their email, **Continue to cafe request** opens the form. It suggests the cafe's ordering address from its name, checks the address as they type, and asks for the first branch and a contact phone. A pending applicant can open **View your request**. Platform team accounts use New cafe in the console.
- **`/cafes`:** the applicant sees the submitted request and what happens next. They can withdraw while it waits or request again after a rejection. An approved cafe appears in the list, with **Admin** to start setup.
- **`/platform/requests`:** a list page (Pending count on Overview and in the navigation); a request
  page with the applicant summary, Edit, Approve, Reject (a dialog with reason and message).
  Approve's result links to the new cafe's page in the console.
- Reads with `useApiQuery`, writes with `useMutation`, the version sent on every write, the form's
  draft cleared on sign-out. English chrome, Nuxt UI defaults, light/dark.
- The assistant's help (`general.md`) mentions Request a cafe beside Your cafes.

## Tests

Server (`server/features/tenants/tests/cafe-requests.test.ts`, real database):

- create: verified account ✓; guest, unverified, banned, super admin → 403; a second pending → 409
  (the unique index, not only the service check); rate limit.
- the applicant reads and withdraws only their own (another's → 404).
- approve: the cafe, its branch, the owner membership, `tenant_notes`, both audit rows and the
  outbox row in one batch; the applicant can open `/api/c/<slug>/admin/...` afterwards.
- races: two approvals at once → one cafe; approve vs withdraw → exactly one wins; approve after an
  edit with the old version → 409; the address taken between request and approval → `slugTaken`,
  the request still pending; the applicant banned before approval → refused, nothing written.
- a super admin can't approve their own request.
- reject: the applicant's read has the message and never the reason.
- erasure: pending withdrawn, personal fields cleared, other people's requests untouched.
- New cafe's existing tests still pass after the `planTenantCreate` split.
- **Guard removal:** the pending/version guard, the one-open index, the self-approval check and
  the eligibility re-check, each removed in turn, must fail a test.

Tenant isolation: the request rows aren't tenant-owned; the test that matters is the approved
cafe's isolation, which the existing two-cafe tests cover, plus one test that the applicant gets
owner access to the new cafe and **no** access to any other.

e2e (`test/e2e/cafe-requests.test.ts`): request at phone width → super admin approves in the console
→ the applicant opens the cafe's admin; reject shows the message on `/cafes`.

## Steps

Small and medium steps share one PR with a commit each (owner's rule, 2026-11-11).

| Step | What | Verified by |
|---|---|---|
| R1 | Migration `0069_cafe_requests`, the `planTenantCreate` split, the service, both route sets, permissions, erasure, outbox kinds | Server tests above, guard removal, New cafe's tests |
| R2 | Request a cafe on `/cafes`: form, status card, Withdraw | e2e, UI checklist |
| R3 | Console Requests list and request page, the Overview count | e2e |
| R4 | The three emails and the platform alert | Server tests on the outbox payloads; a real send on staging |

One PR for R1–R4 unless R1 grows large, then R1 alone first.

## Known, assumptions, needs verification

- **Known:** `createTenant` already supports an existing owner (D146) and checks eligibility in its
  batch; `tenant_slugs` enforces addresses; email goes through the `EMAIL` binding (D212); the
  outbox has a platform scope (`tenant_id` null).
- **Verified while building (2026-11-28):** the human check (Turnstile, D217) runs inside Better
  Auth's before hook and the app's auth request helper only (`humanCheckAction` maps four auth
  paths). Calling it from our own route would need its own client flow, so the request route relies
  on the verified email (which already passed the check at sign-up), the one-open index and
  `RATE_LIMIT_ACCOUNT` (3 a minute). The guards reuse `server/utils/batch.ts`
  (`requireOneChange`, `requireCount`); no new guard mechanism.
- **Changed while building:** the ops chat's bot token (D223, D224) lives in the watchdog Worker,
  not the app's, and adding it to the app would widen what a leaked app secret can do. The
  new-request alert is an email to each super admin who can sign in and has a verified address
  (`platformTeamEmails`), one outbox message each, in the request's batch.
