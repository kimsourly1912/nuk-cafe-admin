# API reliability audit and implementation handoff

Reviewed on 2026-12-01. The audit probes ran on `11b3435b`. The handoff starts from remote `main` at `b1806efb` (PR #330), which has the same source tree. The findings below are open implementation work. This branch records evidence and acceptance criteria.

## Where to start

1. Prevent duplicate orders after a lost checkout reply. Fix the expired-quote path in the same feature and make the recovery messages distinguish a lost reply, a rate limit, and a conflicting key.
2. Fix the KHQR currency switch and the amount shown when returning a riel KHQR payment. Reproduce each independently.
3. Preserve manual Telegram report delivery recovery when its dialog closes or the page reloads.
4. Fix overlapping query bookkeeping and forward cancellation through the existing client transport.
5. Close the API contract gaps and add focused response and request metadata tests.

Read [the project instructions](../../AGENTS.md) and the relevant sections of [API contracts](../plans/api-contract.md), [order and payment rules](../server/data-model.md), [idempotency and atomic writes](../server/architecture.md#idempotency), [security](../server/security.md), [data fetching](../reference/data-fetching.md), and [development checks](../guides/development.md). Use seeded local data and stand-in providers for the repros. Preserve tenant and branch checks, server permissions, the version and idempotency guards, atomic audit writes, and identity cleanup. Payments and refunds in these flows are records of money handled by the cafe. Any change to return policy, who may recover an attempt, or what a different identity may see requires the owner's decision. Continue independent fixes while such decisions are open.

## Checkout

### Recover the original order after a lost reply and reload

**Confirmed in Chrome against the built local server.** Submit an order with an unchanged cart. Forward the request to the real `POST /api/c/{slug}/shop/orders`, let it commit with `201`, and replace the reply seen by Chrome with a simulated `503`. Reload checkout and submit the same cart. The second request uses a new key and returns another `201` with a different order ID. The cart survives reload, while the key is local to the checkout composable. Existing HTTP coverage proves that the original key and request return `200` and the original order.

Recover the original attempt after reload in the same cafe and customer session. An attempt identifier is not authorization to read an order. Keep recovery state in a managed composable or behind an authenticated lookup, with a bounded lifetime and identity cleanup. Retain enough information to identify the original request without persisting secret fields or reusing a key with a changed payload. Clear or reconcile the cart only after the outcome is known. Preserve one atomic order and key write on the server. Confirm any cross-identity recovery policy with the owner.

**Acceptance.** First response lost, reload, and recover or retry yields the original order ID and a single order in the database. The same action can recover while the cart still exists. A deliberately new order gets its own key. Cover a named guest and a signed-in customer, changed input, and a cafe or identity change. A replay remains valid when the price changes after the first commit.

[Checkout attempt](../../app/features/menu/composables/useCheckout.ts) · [Stored cart](../../app/features/menu/composables/useShopMenu.ts) · [Order service](../../server/features/orders/orders.service.ts) · [Replay implementation](../../server/features/platform/platform.service.ts) · [Existing order HTTP tests](../../test/e2e/shop-orders-api.test.ts)

### Require a fresh quote before a new order

**Confirmed in Chrome against the built local server.** Deliver an expired quote to the browser, then simulate a `503` on the refresh triggered by Place order. The query keeps its prior data after the failure. Checkout still submits and the server accepts because the current price matches. Server-side repricing and the commit guard apply.

Allow a new submission only after a successful refresh for the current cart. Show the refresh failure with a retry action and preserve the cart. Keep recovery of an already-submitted attempt available independently of quote refresh. Preserve the existing price-change acknowledgement before a new submission.

**Acceptance.** An expired quote plus a failed refresh sends zero place requests. A successful refresh at the same price allows one submission. A changed price is shown before a new submission. A superseded quote or rapid repeat click cannot start a second submission.

[Checkout submission](../../app/features/menu/composables/useCheckout.ts) · [Retained query data](../../app/composables/useApiQuery.ts) · [Checkout validation](../../server/features/orders/checkout.service.ts) · [Checkout browser tests](../../test/e2e/shop-checkout.test.ts)

### Give rate limits and key conflicts different recovery actions

**Confirmed with the checkout error helper and generated OpenAPI.** Both `429 RATE_LIMITED` and `422 IDEMPOTENCY_MISMATCH` show the same generic Try again message. The configured server limiter supplies `Retry-After: 60`. Checkout loses that timing in `ApiError`, and the generated checkout operations omit the documented `429` and header.

Use `Retry-After` to tell customers when to try again. On a key conflict, guide them to check the existing attempt before submitting another order. Keep a distinct recovery action for a lost reply and preserve the original attempt in that flow. Document `429` and `Retry-After` on affected operations using the existing method/path rate-limit rule. Keep retries for writes explicit.

**Acceptance.** A simulated 429 displays the wait and sends no automatic write. A 422 key mismatch offers recovery of the existing attempt. A network failure keeps the original attempt available. The spec documents 429 on quote and placement and retains the normal response set for reads that have no such limiter. The Cloudflare binding itself needs separate environment evidence if its behavior changes.

[Checkout error mapping](../../app/features/menu/utils/checkout.ts) · [Rate-limit rules](../../server/utils/rate-limit.ts) · [Client error parsing](../../app/utils/api-error.ts) · [oRPC v1 operation metadata](https://v1.orpc.dev/docs/openapi/openapi-specification#operation-metadata)

## Counter payments and returns

### Confirm only the QR for the selected currency

**Confirmed in Chrome and the local database.** Open an order with USD and KHR KHQR available. Show its USD QR, select Riel, and hold the real KHR QR response before it reaches Chrome. Riel is marked selected while the USD QR remains visible and its Confirm button is enabled. Clicking Confirm recorded the original USD charge for $2.25.

Hide the old QR and disable confirmation while selecting and loading a replacement. Apply success or failure only for the active order and currency. Keep existing server checks and recovery for QRs already issued.

**Acceptance.** While a USD-to-KHR switch is pending, the old QR cannot be scanned from this panel and Confirm sends no command. After the current response, the QR and payment button agree with the selected currency. Cover delayed success, delayed failure, and leaving or changing the order while a load is pending. Check which charge the submitted payment records.

[KHQR loading and rendering](../../app/features/counter/components/CounterKhqr.vue) · [Payment form and confirmation](../../app/features/counter/components/CounterOrderPanel.vue) · [Counter browser tests](../../test/e2e/counter.test.ts)

### Return displays must use the recorded KHQR currency and amount

**Confirmed at the real local counter.** Record a KHR KHQR charge of **៛9,300** for a **$2.25** order. The payment detail returns `method: khqr`, `amountMinor: 225`, and `amountKhr: null`. On cancelling the paid order, the dialog says **“Give back $2.25, the full payment.”** The owner's Refund order dialog uses the same cash-only check for riel, confirmed in source. The customer refund and cancellation wording also needs coverage because it uses USD for some returned payments.

Use the historical charge's recorded currency and amount in the counter, owner, and relevant customer payment and return displays. Expose the needed fields through the existing payment responses with tenant-scoped reads, and keep the USD order total and accounting aggregates separate. Maintain compatibility with historical payments and manual KHQR records without a charge. If those records cannot establish a currency, document the limitation and defer any new fallback policy to the owner.

**Acceptance.** Cancellation and owner refund show **៛9,300**, including after the cafe's exchange rate changes. USD KHQR, cash KHR and cash USD still display their recorded amounts. Cover legacy/manual records, customer-facing wording, two-cafe charge isolation, and unchanged refund and audit guards. Test that the return action still only records an external return and keeps the existing order status policy.

[Counter cancel dialog](../../app/features/counter/components/CounterCancelModal.vue) · [Owner refund dialog](../../app/features/reports/components/RefundOrderModal.vue) · [Customer payment and return copy](../../app/features/orders/utils/order.ts) · [Report detail mapping](../../server/features/orders/reports.service.ts) · [Payment and refund rules](../server/data-model.md)

## Manual Telegram reports

### Recover unconfirmed delivery after closing or reloading

**Confirmed in Chrome with a mocked API, backed by service tests with fake Telegram.** Return `409 REPORT_DELIVERY_UNCERTAIN` to Send. The dialog removes its Send button. Close and reopen the same report, then send to the same destination with the same CSV setting. The browser submits an identical payload with a new key. The service reserves one delivery per key, so a new key can send a second copy. Existing tests prove that the original key preserves the delivery and that the server keeps an uncertain claim fenced.

Restore the existing delivery or its status after close, reopen and reload. Resolve it using the original attempt and the saved report snapshot. Offer an explicit reviewed action for a deliberate additional copy, subject to the existing report-export permission and any owner decisions about unresolved delivery. Retain the existing partial-CSV checkpoints and crash recovery rules.

**Acceptance.** A simulated lost or uncertain send followed by reopening and checking the same report sends at most one message to the fake provider. Cover sending in progress, uncertain outcome, definite refusal, and text accepted while CSV is incomplete. A separate intentional send remains possible. Recovery identifiers and delivery details stay within the authorized cafe and identity.

[Report dialog and key](../../app/features/reports/components/SendToTelegramModal.vue) · [Durable report delivery](../../server/features/notifications/notifications.reports.ts) · [Browser tests](../../test/e2e/telegram.test.ts) · [Service tests](../../server/features/notifications/tests/notifications.service.test.ts)

## Shared query and API transport

### Keep overlapping refreshes from reversing freshness or affecting the session

**Confirmed with the actual helpers in isolation.** Start two reads for one key. If the newer read fails and the old one succeeds later, the old completion marks the key reusable. If the newer read succeeds and the old one fails later, it becomes nonreusable. `useApiQuery` also ignores Nuxt's handler abort signal. In a separate `apiFetch` probe, a late simulated `401` invoked session loss until the existing `isCurrent` check marked the request superseded. Existing browser tests cover rendering and ordinary freshness. The new cache and transport edge cases were probed separately.

Let the newest eligible request settle freshness. Preserve invalidation and identity generation checks, joined first reads, retained data on retryable failures, and SSR. Forward Nuxt's `AbortSignal` through the query and client, and suppress auth effects from a superseded response even if the transport completes.

**Acceptance.** Test both completion orders, invalidation mid-flight, a superseded `401` before session effects, and replacement and cancellation during a watched search. A current `401` still clears the session. Add browser coverage for retained data, refresh state, and an identity transition. Run the request-budget checks.

[Freshness state](../../app/utils/invalidate.ts) · [Query wrapper](../../app/composables/useApiQuery.ts) · [API transport](../../app/utils/api-fetch.ts) · [Freshness browser tests](../../test/e2e/freshness.test.ts) · [Nuxt cancellation](https://nuxt.com/docs/4.x/api/composables/use-async-data)

### Preserve the request ID in frontend errors

**Confirmed by passing a real server-shaped error through `ApiError.fromResponse`.** The server includes `data.requestId` and sends `X-Request-Id`. The normalized client error drops the body ID. Preserve the ID as an optional first-class field on `ApiError`. Use it in support or diagnostics where it helps correlate a failure with server logs. Keep existing safe messages and field errors.

**Acceptance.** Our error envelope retains its `requestId` across wrapping. Better Auth responses, network errors and aborted requests without a request ID still normalize correctly. Internal errors continue to use safe copy.

[Server error response](../../server/utils/errors.ts) · [Request ID middleware](../../server/middleware/00.request-id.ts) · [Frontend error parser](../../app/utils/api-error.ts) · [Error tests](../../test/unit/api-error.test.ts)

## oRPC contract and OpenAPI

The app pins oRPC **1.16.7**. The main oRPC website covers v2. Its linked [v1 documentation](https://v1.orpc.dev/) matches the installed major version. On this baseline the app document contains 234 operations. The existing `apiClient` derives types and routing from the shared contract and transports through `apiFetch`, including its session, cancellation, confirmation and error handling. Keep that integration while improving the contract. [Dependencies](../../package.json) · [Client and transport arrangement](../../app/utils/api-client.ts)

### Require the idempotency key in our typed client

**Confirmed using the real TypeScript compiler configuration.** `apiClient.shop.orders.place(input)` type-checks without the key. OpenAPI already marks the header required and the server refuses an authorized request without it. The current checkout caller sends it correctly. Model the required key in the typed call, starting with checkout and then applying the pattern to other existing idempotent writes, including counter payment, refunds and manual reports.

Detailed oRPC input supports a named header. A small pilot can model the key there while adapting our custom `apiClient`. Keep the existing order of access checks and validation, UUID normalization and request shape. The caller owns the stable key for the action, including retries. Detailed output can declare both `201` creation and `200` replay from one response schema. An in-memory 1.16.7 probe generated both statuses and returned `200` at runtime. Preserve `Order` as the app's response body type if adopting this pattern.

**Acceptance.** A compile-time check rejects a call missing the required key. A valid call forwards the header and existing transport options. Real HTTP confirms missing or invalid key handling, authorized original creation, and replay with the same order ID. Check that auth refusals still come before procedure validation when applicable.

[Typed client](../../app/utils/api-client.ts) · [Order contract](../../shared/contracts/orders.ts) · [Server key guard](../../server/utils/idempotency.ts) · [Contract tests](../../server/tests/api-contract.test.ts) · [oRPC v1 input and output](https://v1.orpc.dev/docs/openapi/input-output-structure)

### Match real HTTP errors and evaluate native typed errors safely

**Confirmed in the generated spec and local probes.** Checkout lists `IDEMPOTENCY_MISMATCH` as `409`, while `withIdempotency` returns `422`. `PRICES_CHANGED` is `409`. Counter payment lists `200`, `401`, and a default error, although existing HTTP and service tests cover missing key `400`, `ORDER_CHANGED` `409`, and `PAYMENT_EXPIRED` `409`.

Correct the checkout status and document recovery-relevant counter payment and refund outcomes. Add examples for declared codes and keep a generic fallback where other errors can share a status. oRPC v1's `customErrorResponseBodySchema` receives declared codes grouped by HTTP status. It can enrich our existing `{ statusCode, message, data }` envelope without a transport rewrite.

**Native error adapter prerequisite.** A probe passed an oRPC `ORDER_CHANGED` at `409` through the real adapter. Its serialized code became `VERSION_CONFLICT`. The existing app `apiError` preserved `ORDER_CHANGED`. Keep using `apiError` for runtime business failures while enhancing the spec. If adopting native typed errors later, explicitly map approved status/code pairs and safe data through the adapter and test what the HTTP client receives. Keep validation mapping and 5xx redaction.

**Acceptance.** Assert status, `data.code`, and representative envelope fields in both the generated document and HTTP tests. Cover checkout `409` and `422`, one counter payment refusal, one refund refusal, and defaults. A pilot using native errors must prove code preservation, validation field errors, session handling, and safe 5xx behavior.

[Generated document](../../server/orpc/openapi.ts) · [Error adapter](../../server/orpc/bridge.ts) · [Checkout HTTP tests](../../test/e2e/shop-orders-api.test.ts) · [Counter HTTP tests](../../test/e2e/counter-orders-api.test.ts) · [oRPC v1 custom error formats](https://v1.orpc.dev/docs/openapi/advanced/customizing-error-response)

### Document the query constraints already validated at runtime

**Confirmed by comparing generated OpenAPI with Valibot.** Staff `role` is generated as any string, and `pageSize` is generated without bounds. The server accepts the role choices `admin`, `manager`, and `staff`, with empty input treated as absent. It rejects unknown roles, `page=0`, and `pageSize=101`. The pagination helper is shared across features. A pinned-version probe showed that Valibot metadata can add the enum and bounds without changing runtime validation.

Pilot this on Staff. Reuse the schema's constants and defaults. Preserve the optional/empty behavior and keep strings accepted on the wire where the server accepts them. Check other affected filters and versioned-delete query parameters after establishing a pattern.

**Acceptance.** The spec expresses the role choices and the `1–100` page-size bounds and default. Generated schemas and real Valibot outcomes agree on selected valid and rejected inputs. Include integer and required-version coverage before applying the pattern broadly.

[Staff query](../../shared/contracts/staff.ts) · [Shared input helpers](../../shared/contracts/common.ts) · [oRPC v1 OpenAPI metadata](https://v1.orpc.dev/docs/openapi/openapi-specification#operation-metadata)

### Optional improvements after the fixes

- Evaluate OpenTelemetry if measuring time in authorization, validation, or a service call would answer a checkout or counter latency question. Start with one measured path and safe attributes. [oRPC v1 OpenTelemetry](https://v1.orpc.dev/docs/integrations/opentelemetry)
- Measure visible counter queue delay in a shift before adding realtime delivery. The current queue polls every 10 seconds while visible. If a pilot is warranted, it needs branch-scoped authorization, reconnect and resync, and the existing refresh path for recovery. [Counter queue](../../app/features/counter/composables/useCounterQueue.ts) · [oRPC v1 events](https://v1.orpc.dev/docs/event-iterator)
- Assess shared OpenAPI schema components when a concrete consumer needs them. Registering three response schemas in an isolated generator probe increased document size, so repeat the measurement and check for actual references before adopting them for size. [oRPC v1 common schemas](https://v1.orpc.dev/docs/openapi/openapi-specification#common-schemas)
- Keep API SDKs and production docs behind the existing owner decisions about consumers, auth, revocation and versioning. A v2 upgrade is a separate compatibility review. Broad automatic write retries or batching do not address recovery after reload. [Outside access decisions](../plans/api-contract.md#outside-apps-owner-decisions-needed) · [oRPC v2 migration guide](https://orpc.dev/docs/migrations/from-v1)

## Evidence to carry into implementation

The counts below are from separate focused audit runs and overlap. They establish local evidence for the reviewed source tree. Repeat the relevant repro before each fix, keep it as a failing-before/passing-after regression test, and run the project checks before review.

| Audit pass | Local evidence |
|---|---|
| Contract and checkout baseline | 498 focused unit/server tests and 20 checkout/counter end-to-end tests passed. The TypeScript and OpenAPI probes checked the required header, status mismatch, and 200/201 output pattern. |
| Contracts and refresh | 487 focused unit/server and 27 browser tests passed. The admin browser suites use mocked APIs. Helper probes reproduced both freshness completion orders, the superseded `401`, native error mapping, and the lost request ID. |
| Checkout recovery | 18 focused end-to-end checks and 13 rate-limit tests passed. Chrome used the built server and seeded data for order writes, with simulated failed replies. The initial reload probe timed out, then reproduced on an isolated rerun and on the final run. The real CSV route preserved its file headers and BOM and refused a session from another cafe. |
| Payments and Telegram | Three targeted Chrome probes and 117 existing server tests passed. The counter probes used the local server and database. Telegram used browser mocks and a fake provider in the server suite. |

The temporary browser probes were removed after the audits. Existing coverage also confirms that the support banner stays put after a failed close and can retry. PR #330 contains that fix along with session metadata, saved layout response documentation, and the two checkout success statuses. Use the base behavior when adding coverage. Staging, production, live Bakong and live Telegram were outside the audit.

[Development checks and evidence](../guides/development.md) · [Support retry test](../../test/e2e/support-access.test.ts) · [Progress](../progress.md#api-reliability-audit-handoff-2026-12-01)
