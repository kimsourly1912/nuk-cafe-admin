# Server security audit follow-up

Reviewed `main` at `09a775cb` on 2026-12-03. The audit covers tenant and branch access, staff and ownership changes, reports, private photos, media cleanup, account recovery, Bakong, Telegram, public checkout, table QRs, backup recovery, platform administration, payment reconciliation, the admin assistant and deployment workflows. The findings below are open.

For implementation, start with the [core cafe feature reliability batch](../plans/core-feature-reliability-batch.md). It defines the work to deliver in one PR, along with acceptance checks and the findings held for later.

## Recommended order

1. Keep email verification inside the two-step sign-in boundary. Exclude erased accounts from credential recovery and new access grants. Verify whether deployed request logs retain reset-token or table-QR paths. Correct the table-QR key rotation procedure.
2. Guard staff creation, support-code attempts, private Telegram link redemption and checkout eligibility in the write batch. Close guest sessions when transferring orders. Add the two-cafe HTTP cases below.
3. Keep KHQR payment and review records consistent, isolate failed recovery items, and guard payment returns and refund retries. Reject contradictory Bakong responses, handle lost database replies during media uploads, and recheck the destination before sending each Telegram report part.
4. Minimize the admin assistant's data in provider storage and logs. Preserve historical cancellation attribution and apply account erasure to generated names in local delivery history and personal fields in cafe-request mail. Recheck the protected account status when signing out another account. Handle delayed Telegram removal events. Reduce browser diagnostic data and give that route its own rate limit.
5. Review Bakong's long cooldown handling and decide the password-reset confirmation policy.

The owner-approved backup proof is a parallel priority. The [backup and recovery follow-up](#backup-and-recovery-follow-up) records what a successful storage report establishes, what the isolated restore must verify, and what should happen before a restored database goes live. The [deployment workflow follow-up](#deployment-workflow-follow-up) records controls to strengthen before a production release.

## Two-cafe HTTP permission coverage

Requested follow-up. Add a local HTTP suite using signed-in test accounts and two seeded cafes. Use the existing [counter HTTP tests](../../test/e2e/counter-orders-api.test.ts) and [shop HTTP tests](../../test/e2e/shop-orders-api.test.ts) for the test-server setup. Keep the existing repository isolation and [contract guard tests](../../server/tests/api-contract.test.ts).

| Boundary | Coverage to add |
| --- | --- |
| Cafe and resource ownership | An owner can read their own reports and exports. A second cafe's reports, order details, staff records and private photo sources stay outside that owner's scope. Cover both the cafe named by the route and the cafe that owns the record. |
| Branch and role | A cashier can perform an allowed action in their assigned branch. An action on an order in a different branch or cafe is denied. A manager can read reports for their assigned branch and cannot export reports. |
| Customer ownership | A customer can read their own order. Another customer's order remains private, including when the accounts use the same cafe. Retain the existing shop HTTP test for this case. |
| Platform support | A platform superadmin can read permitted data only during an active owner-granted visit for that cafe and session. Cover the access before and after revocation and confirm the visit cannot authorize writes or exports. |
| Account-wide effects | A cafe owner can reset an eligible member's password. A member who also works at the second cafe cannot be reset through this route. Verify the existing password and sessions are preserved on denial. |
| Telegram destinations | An owner can see and send to their own cafe's configured destinations. A second cafe's destination and saved delivery are unavailable, including when both cafes have a connection to the same Telegram chat. |
| Table QR and checkout | The table scan identifies an active table and its cafe. Checkout accepts the QR only for that cafe and branch. A refused dine-in order leaves the order, lines and outbox untouched. |

For each new case, pair the denial with a permitted request. Match the status and error code to the existing route policy, and assert that denied writes leave the target and its related business records intact. Use synthetic accounts, orders, photos and payment records. [Project security checklist](../server/security.md#checklist-for-every-route) · [OWASP access controls](https://devguide.owasp.org/en/04-design/02-web-app-checklist/07-access-controls/)

## Findings

### Email verification can create a session outside the two-step challenge

NUK Cafe allows sign-in before email verification and enables Better Auth's automatic sign-in after verification. In the installed Better Auth 1.7.7 code, email verification can mint a session for a previously unverified account, while the credential two-factor hook only challenges the password sign-in endpoints. The app's OAuth session guard covers OAuth paths. This creates a source-confirmed gap for accounts that enrolled in two-step sign-in before verifying their email. The documented superadmin setup already requires a verified email when assigning the role.

Keep mailbox verification available and require normal sign-in before granting a new session for an account with two-step sign-in enabled. Cover email verification, password and Google sign-in against the same session expectations. [Auth configuration](../../server/features/identity/identity.auth.ts#L104) · [Workspace permission check](../../server/features/identity/identity.service.ts#L89) · [Superadmin setup](../server/operations.md#setting-up-an-empty-environment-d220) · [Better Auth email verification](https://better-auth.com/docs/concepts/email#auto-sign-in-after-verification)

### Automatic request logging can retain reset-token and table-QR paths

The installed Better Auth password-reset link places its token in the request path, as do the table entry page and table lookup API for printed QR tokens. The app's structured logger masks those segments. The Worker configuration removes query strings from automatic URL metadata, and Cloudflare documents that invocation logs include the request URL. This leaves a potential exposure in the deployed logging path. The environment was not inspected, so ingestion is unverified.

Confirm the deployed log shape with harmless synthetic path markers. Keep live tokens out of automatic logging. Check both the event message and URL metadata while preserving request IDs for support. [Auth route allowlist](../../server/features/identity/auth-endpoints.ts#L26) · [Table QR path](../../server/features/branches/branches.qr.ts#L54) · [Application logger](../../server/utils/log.ts#L11) · [Worker settings](../../nuxt.config.ts#L151) · [Cloudflare invocation logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/#invocation-logs) · [OWASP email and token logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/Email_Validation_and_Verification_Cheat_Sheet.html#logging-and-monitoring)

### Staff creation can replace access granted concurrently

The create flow checks whether an existing account belongs to the cafe, then reads that account again when it plans the write. The plan can therefore pick up the account version from a concurrent grant and still use the general access replacement statements. The version guard protects the second read. The batch has no guard that the membership is still absent. A create can overwrite the role or branch assignments that another authorized operation just saved. The existing duplicate test covers an account that already had access before the request.

Make staff creation for an existing account an atomic grant that requires the membership to be absent. Keep role replacement in the staff edit flow, which applies the last-owner guard. The acceptance case is that a conflicting create returns 409 and preserves the winning membership, branches and audit. This is a source finding. [Create and plan](../../server/features/identity/staff.service.ts#L120) · [Access replacement](../../server/features/identity/staff.repository.ts#L257) · [Duplicate test](../../server/features/identity/tests/staff.service.test.ts#L87)

### Concurrent checks can exceed the support-code attempt limit

The support service checks the number of failed codes before verification and records each failure afterward. Concurrent checks can see the same count. The route requires a superadmin session, an active owner grant, and a valid authenticator code to open a visit. Reserve attempts atomically before verification so the approved five-per-superadmin rolling limit holds under concurrency. The password-confirmation reservation is a reference for atomicity. Preserve the support limit's account-wide scope. This is a source finding. [Support service](../../server/features/support/support.service.ts#L139) · [Support rules](../../server/features/support/support.rules.ts#L34) · [Confirmation service](../../server/features/identity/confirmation.service.ts#L45)

### Bakong can report both success and an error

The provider parser accepts success with valid transaction data even when the response also reports an error other than the token refusal it handles separately. Bakong's specification shows successful and failed lookups as distinct response shapes. Both the counter check and the scheduled recovery job rely on the parser before recording an automated payment. Reject contradictory responses before either caller can treat them as paid. Preserve the existing checks on recipient account, currency, amount and payment state. This is a source finding and does not indicate that any real payment was recorded incorrectly. [Response parser](../../server/features/orders/bakong.ts#L104) · [Counter check](../../server/features/orders/khqr-check.service.ts#L37) · [Recovery job](../../server/features/orders/khqr-recovery.service.ts#L259) · [Bakong API specification, section 5](https://bakong.nbc.gov.kh/download/KHQR/integration/Bakong%20Open%20API%20Document.pdf#page=15)

The shared cafe cooldown also accepts a provider retry date up to year 9999. An extreme reply can outlast the automatic recovery window. Review alerting and operator recovery for unusually long waits, while continuing to respect provider throttling. [Retry calculation](../../server/features/orders/bakong.ts#L91) · [Cooldown write](../../server/features/orders/bakong-token.service.ts#L109) · [Existing recovery policy](../server/operations.md#khqr)

### Media upload cleanup assumes a failed database call did not commit

Both uploads store objects before recording the asset and removing its provisional cleanup entry in one database batch. Their error handlers delete the objects. If the batch commits and its acknowledgement is lost, the asset rows can remain while their files are deleted. The existing upload test models a failed batch before commit.

Treat an uncertain batch result as a reconciliation case. Keep the files while the outcome is unknown and use the existing provisional cleanup entries to dispose of uncommitted uploads. Verify that a committed asset keeps its files after an acknowledgement failure and that a confirmed rollback still cleans up. This is a source-derived integrity risk. [Image upload](../../server/features/media/media.service.ts#L46) · [Photo upload](../../server/features/media/media.service.ts#L137) · [Existing cleanup test](../../server/features/media/tests/media.service.test.ts#L94)

### Browser diagnostics carry free text and share the public rate limit

The public report accepts messages and stack traces. The logger masks known credential patterns, but arbitrary personal information or opaque secrets can still be present in free text. The route also shares a per-address rate-limit bucket with public menu traffic. Prefer a structured error code and allowlisted diagnostic fields. Give this route an independent budget so diagnostics and menu requests do not consume each other's allowance. This is a source finding. [Report handler](../../server/api/client-errors.post.ts#L9) · [Rate-limit rules](../../server/utils/rate-limit.ts#L29) · [OWASP logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html#data-to-exclude)

### Owner decision on recent confirmation for password resets

Both the cafe staff reset and platform temporary-password routes issue a fresh credential after a role check. The staff path also checks account version and other-cafe membership, and revokes sessions with the credential write. The platform route requires the platform role and its two-step policy. Neither route asks for recent password confirmation as payment-routing and two-factor removal do. Decide whether issuing a temporary password should require the same fresh confirmation. [Reset procedures](../../server/features/identity/identity.procedures.ts#L102) · [Staff reset](../../server/features/identity/staff.service.ts#L246) · [Existing confirmation policy](../server/security.md#re-confirming-dangerous-changes-d246)

## Telegram and delivery follow-up

### Private chat links remain usable after owner access is revoked

The portal checks cafe permissions when issuing a link. Telegram redemption checks the code, expiry, state and chat type. For a private chat it creates or reconnects the destination directly, with no check of the issuing owner's current cafe access or the cafe's current status. A pending link can therefore create a lasting connection after that access has been revoked. Reconnection can reactivate existing rules for that destination. Group and channel links have a final portal confirmation.

Require current authority and an active cafe in the same guarded write that consumes a private link. Preserve one-time use and valid reconnection. Verify that revocation leaves the pending connection unfulfilled and that another cafe's destination stays intact. [Private link redemption](../../server/features/notifications/notifications.service.ts#L179) · [Destination upsert and rules](../../server/features/notifications/notifications.repository.ts#L123) · [Security boundary](../server/security.md#roles-and-permissions)

### A report can still start sending its CSV after a disconnect

Manual report delivery reads the destination once before claiming the work. It sends the text, saves that checkpoint and then uses the same destination for the CSV. If a disconnect is saved between those calls, the CSV can still be sent. A shared chat can remain available to the bot because another cafe uses it, and the portal does not ask the bot to leave private chats. The existing disconnected-destination test checks a send started after disconnect.

Check the connection again before each new outbound part and record the partial result when the text already went out. Keep the existing idempotency key and text checkpoint. An outbound request already accepted by Telegram may still complete. Decide separately whether reconnecting a destination should resume old queued work. [Manual send](../../server/features/notifications/notifications.reports.ts#L135) · [Disconnect](../../server/features/notifications/notifications.service.ts#L268) · [Existing disconnect test](../../server/features/notifications/tests/notifications.service.test.ts#L374)

### Account deletion leaves the former first name in saved Telegram messages

New-order and payment alerts copy the customer's first name into rendered text stored in delivery history. The account erasure batch clears the account and profiles, and order views read the new name. Saved Telegram snapshots still show the old generated name until retention cleanup. A pending delivery can also send the stored name after deletion.

Extend erasure to generated customer names in local snapshots and pending deliveries. Keep order, payment and audit records and preserve the retention rule for customer-authored order notes. Copies already sent to Telegram are outside the local erasure batch. [Account erasure policy](../plans/account-erasure.md#behaviour) · [Erasure batch](../../server/features/identity/erasure.service.ts#L52) · [Alert text](../../server/features/notifications/notifications.messages.ts#L126) · [Snapshot and retention](../../server/features/notifications/notifications.delivery.ts#L308)

### Late removal updates can block a fresh connection

Telegram membership updates carry the time the change happened, and Telegram documents that webhook updates can arrive out of order. Both handlers apply removal based on the shared chat ID and current connected status, using processing time. An old removal can therefore mark a newly restored destination blocked or a marketing channel removed. The update can affect multiple cafes that intentionally share that chat.

Compare the removal with the current connection and apply it only while it still describes that connection. Preserve legitimate removals and independent cafe state. [Notification handler](../../server/features/notifications/notifications.service.ts#L158) · [Marketing handler](../../server/features/marketing/marketing.service.ts#L198) · [Telegram update ordering](https://core.telegram.org/bots/api#update) · [Telegram membership event time](https://core.telegram.org/bots/api#chatmemberupdated)

## Public checkout and table QR follow-up

### Changing the QR secret leaves old printed codes active

The rotation instructions say that replacing the environment's QR secret invalidates all printed codes. The admin regenerates the displayed QR with the current secret, while public scans and checkout look up the existing stored hash. Replacing the secret alone leaves old matching hashes usable, and newly displayed QRs for existing tables may fail to scan until the stored hash is updated. The per-table Rotate QR action already changes the stored hash.

Correct the incident procedure and define a coordinated way to revoke and reissue table codes. Verify that the codes shown by the admin match the accepted hashes after a key change. Preserve the scoped per-table rotation guard. No environment secret was inspected or changed. [Rotation instructions](../server/operations.md#configuration) · [QR rendering](../../server/features/branches/branches.service.ts#L299) · [Stored hash lookup](../../server/features/branches/branches.repository.ts#L185) · [OWASP secret lifecycle](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html#27-secret-lifecycle)

### Cafe suspension and account erasure are checked outside the final checkout write

Checkout rechecks the menu, branch, table versions and database clock in the write batch. The cafe's active status and the buyer's eligibility are checked when the request starts. The batch can still insert an order if suspension or account erasure completes after that check. An erased account's row remains for order history, so its foreign key does not stop the insert.

Guard cafe and buyer eligibility in the same batch as order creation. Preserve genuine idempotent replays and existing error meanings. Verify that a refused first write leaves no order, lines, event, outbox row or idempotency reservation. [Initial access check](../../server/utils/access.ts#L33) · [Branch snapshot](../../server/features/branches/branches.repository.ts#L278) · [Checkout write](../../server/features/orders/orders.service.ts#L104) · [Account erasure guard](../../server/features/identity/erasure.service.ts#L52) · [OWASP business logic guidance](https://cheatsheetseries.owasp.org/cheatsheets/Business_Logic_Security_Cheat_Sheet.html)

### Guest transfer leaves the old session and checkout active

The installed Better Auth anonymous-account hook invokes the app's transfer, and the app opts to keep the anonymous user row for order history. The transfer updates existing orders but leaves the old guest sessions and guest checkout eligibility active. A checkout still using that identity can produce an order that stays with the guest after the registered account receives the earlier orders.

Make a successful transfer and retirement of the old guest sessions one transition. Preserve the guest row for historical references. Reject a new checkout against a transferred guest identity and cover an order already in flight when the transfer commits. Keep the existing intended transfer across cafes. [Better Auth hook configuration](../../server/features/identity/identity.auth.ts#L279) · [Transfer service](../../server/features/orders/orders.service.ts#L270) · [D156](../decisions.md#d156-customers-order-without-an-account-guests-and-without-verifying-their-email-2026-10-10)

### Guest transfer can change who appears to have cancelled past orders

The transfer changes the order's customer ID and keeps the original event actor. Tracking, the report timeline and cancellation totals compare the event actor to the current customer ID. A guest's own cancellation can therefore be reclassified as a cafe cancellation after the guest signs in.

Record who acted at the time of cancellation and preserve that classification when ownership moves. Keep the original event actor for audit and use historical evidence when classifying existing orders. The cancellation reason alone is insufficient because staff may record the customer's reason. [Customer tracking](../../server/features/orders/orders.service.ts#L140) · [Report counts](../../server/features/orders/reports.repository.ts#L86) · [Report timeline](../../server/features/orders/reports.service.ts#L184)

## Backup and recovery follow-up

The project's last recorded status leaves production backup recovery unproven after PR #253. The approved target is to restore service within four hours, with about a day of acceptable data loss for incidents beyond Time Travel's coverage once nightly backups work. The initial single-account setup and the exclusion of menu images from nightly backups are existing scope decisions. Check the live backup status and complete a timed, isolated restore with owner approval before relying on that target. [Current status](../current-state.md#waiting-on-the-owner) · [Restore drill](../server/operations.md#restoring-from-a-backup) · [Recovery target](../decisions.md#d229-back-within-4-hours-orders-kept-5-years-guests-cleared-after-90-days-q24-answered-2026-10-30)

### D1 exports require Write permission and can interrupt queries

The runbook starts with D1 Read and treats the required permission and service impact as unknown. Cloudflare now documents that export requires D1 Write and locks the database while it runs. The backup starts a fresh export on each combined-step retry, including when the preceding attempt finished exporting but failed during upload. Retries can continue beyond the intended overnight window. All cafes use the same database.

Correct the permission and availability guidance, retain a dedicated narrowly scoped export credential, and bound fresh export attempts to an approved maintenance window. Test retry timing and measure the interruption on representative data before scheduling any production experiment. [Setup and retry instructions](../server/operations.md#nightly-backups-d225) · [Workflow retry configuration](../../ops/backup/src/index.ts#L45) · [Cloudflare D1 export](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/export/) · [Cloudflare token permissions](https://developers.cloudflare.com/d1/observability/debug-d1/#error-10000-and-token-permissions)

### A repeated run can report metadata for the wrong backup object

The workflow preserves an existing locked object. It reports the encrypted byte count from the current attempt for every key, even when storage reports that the existing object was kept. The existing and newly encrypted bytes can come from different exports. The workflow drops the export bookmark after polling and records no per-object ciphertext digest. The restore runbook asks for evidence tied to the same snapshot, so the success message cannot supply that comparison.

Record the actual stored object's encrypted size and digest with its snapshot identifier and source database. Read existing metadata for an already-stored copy and report missing evidence explicitly. Keep provenance metadata free of signed download URLs, credentials and customer details. Preserve conditional writes. [Export completion](../../ops/backup/src/backup.ts#L169) · [Conditional upload](../../ops/backup/src/backup.ts#L257) · [Reported bytes](../../ops/backup/src/index.ts#L52) · [Restore checks](../server/operations.md#restoring-from-a-backup)

### Production cutover needs reconciliation before scheduled work resumes

The isolated drill keeps the restored database detached from the app and its integrations. The production replacement instructions then describe changing the database binding and deploying. A snapshot can make a session revoked after the snapshot valid again. It can restore pending outbox, notification and payment-recovery rows whose work already ran. The normal production configuration schedules those jobs every minute.

Add an explicit cutover check for session revocation and account erasure, order and payment reconciliation, and queued external work before reconnecting integrations. Keep the restore isolated until those checks finish. Exercise this handoff with synthetic data, including previously delivered messages and already settled payments. [Production cutover instructions](../server/operations.md#restoring-from-a-backup) · [Scheduled jobs](../../shared/scheduled-tasks.ts#L6) · [Cloudflare Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)

### A silent backup failure can go unnoticed until the weekly message is due

The backup sends an explicit failure after retries and normally sends success once a week. The deploy workflow triggers a backup but does not wait for the encrypted object. The app watchdog checks service health. The project previously deferred an independent freshness check, so a stopped schedule or an unavailable Telegram notification can leave a missed nightly copy undetected until an operator looks.

Review that decision against the one-day recovery-point target. Independently check the age of the latest stored backup and alert after a missed night. Track export size against the existing 40 MiB cap so approaching it is visible before the job refuses the dump. [Backup notifications](../../ops/backup/src/index.ts#L61) · [Deploy trigger](../../.github/workflows/backup.yml#L83) · [Existing decision](../decisions.md#d225-nightly-encrypted-backups-in-a-separate-cloudflare-account-2026-10-29)

### Backup alerts can forward raw provider error text

The export and upload helpers cap the text quoted in error messages, but they first read the whole response and forward provider text into the workflow error and the Ops message. A response or fetch exception can include an opaque credential or signed URL. The existing tests check that fixture credentials are not interpolated into a normal refusal.

Bound the bodies of control responses and keep alerts to a short allowlist of provider codes and actionable messages. Keep raw diagnostics out of chat and structured logs. [Export errors](../../ops/backup/src/backup.ts#L118) · [Upload errors](../../ops/backup/src/backup.ts#L257) · [Ops alert text](../../ops/backup/src/backup.ts#L287) · [OWASP logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html#data-to-exclude)

## Platform administration follow-up

### Erased accounts remain eligible for credential recovery and ownership

Account erasure replaces the identity's name and email, sets `anonymized_at` and removes credentials and sessions. The row remains because orders and profiles refer to it. The platform's account lookup and temporary-password write still accept that row as a registered, unbanned account. The password write can add a credential when none exists. The cafe-owner lookup and write guard also accept the row, and active-owner checks can count it after a grant. This can reconnect credentials to a retained identity or leave a cafe with an owner record that has no usable credentials. The platform permission check limits who can perform these actions. [Erasure plan](../plans/account-erasure.md#behaviour) · [Account lookup](../../server/features/identity/accounts.repository.ts#L102) · [Credential recovery](../../server/features/identity/accounts.service.ts#L155) · [Owner eligibility](../../server/features/identity/staff.repository.ts#L180) · [Active-owner predicate](../../server/features/identity/identity.repository.ts#L22)

Exclude erased accounts from credential recovery, access grants and active-owner counts. Apply the check to candidate reads and the commit guards for privileged writes. Keep the erased identity available to historical lookups. Verify that a removed identity cannot receive a password or become an owner, and that a rejected grant writes no membership or success audit. [OWASP authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)

### Cafe-request mail holds personal data beyond delivery and erasure

Approval and rejection queue the recipient address, cafe name and, for a rejection, an optional message. Successful delivery clears the payload. Terminal failure keeps it, and the expiry task only clears selected identity emails. Account erasure clears the optional message from the request row while any queued copy stays in the outbox. A delayed attempt can also use an address stored before the applicant changed or erased it. [Approval and rejection](../../server/features/tenants/cafe-requests.service.ts#L264) · [Mail delivery](../../server/features/tenants/cafe-requests.mail.ts#L67) · [Outbox expiry](../../server/features/platform/platform.outbox.repository.ts#L122) · [Request erasure](../../server/features/tenants/cafe-requests.repository.ts#L148)

Link each applicant notification to its request and account. Define when to cancel pending mail after erasure or an address change and how long a failed message needs its payload. Keep delivery status and a safe failure reason after scrubbing the personal fields. Verify the rule with retry, terminal failure and account-erasure cases.

### Account sign-out checks the protected role before the batch

The platform sign-out action checks that the target is neither the caller nor a superadmin, then deletes sessions by account ID in a later batch. If the target becomes a superadmin between the check and commit, the session deletion and success audit can still run. Ban, temporary-password and two-factor changes already check the target's role again in their guarded write. Apply the same current-role check inside the sign-out batch and preserve its repeatable behavior for an eligible account with zero sessions. [Sign-out service](../../server/features/identity/accounts.service.ts#L135) · [Session deletion](../../server/features/identity/staff.repository.ts#L287) · [Existing role guard](../../server/features/identity/accounts.repository.ts#L65)

### Owner decision on eligibility at cafe-request approval

Submitting a request requires a verified email, a full sign-in and an account without the superadmin role. Approval checks the request version, disallows self-approval and uses the general new-cafe owner eligibility check. The owner check refuses banned accounts and guests. It does not enforce current email verification, completion of a temporary password change or the applicant's current platform role. Decide which submission rules must still hold when another operator approves a pending request. Apply any approved rule in the same batch that creates the cafe. [Applicant check](../../server/features/tenants/cafe-requests.service.ts#L61) · [Approval](../../server/features/tenants/cafe-requests.service.ts#L264) · [D288 owner decisions](../plans/cafe-requests.md#owner-decisions-2026-11-28-go-with-your-recommendations)

## Payment and refund follow-up

### A KHQR charge can appear as both an accepted payment and a review case

The counter's manual confirmation checks that a charge belongs to the order and branch, then inserts a payment and ends recovery. It does not check for a review case on that charge. The mismatch path can write a review case while a manual payment for that charge is committing. For a scheduled check, the final recovery-state update checks the claim token, but a zero-row update does not roll back the case and its audit or the payment and its audit. This can leave a single charge recorded as both a payment the order accepted and a transfer the owner should review for return. The cafe makes any actual return outside the app. [Manual confirmation](../../server/features/orders/counter.service.ts#L187) · [Charge ownership](../../server/features/orders/khqr.service.ts#L167) · [Mismatch handling](../../server/features/orders/khqr-check.service.ts#L68) · [Recovery batches](../../server/features/orders/khqr-recovery.service.ts#L104) · [Claim update](../../server/features/orders/khqr-recovery.repository.ts#L102) · [Refund decision](../plans/admin-refund.md#behaviour)

Enforce the disposition of each charge in the write batches for both paths. Require the current claim to commit scheduled payment or review writes. Keep the existing manual fallback and the valid case where an order was paid with one payment and a **different** charge needs review. [OWASP guidance on atomic changes](https://cheatsheetseries.owasp.org/cheatsheets/Business_Logic_Security_Cheat_Sheet.html#prevent-race-conditions-on-sensitive-operations)

### One invalid provider amount can interrupt recovery for other cafes

The Bakong parser accepts a zero payment amount. Recovery converts provider amounts into cents or riel and treats a difference from the charge as a review case, but the database requires a positive amount there. That write fails. The scheduled task processes due charges across cafes in one loop, so a failure in one case ends the pass before later charges are handled. A charge that keeps failing can interrupt later passes too. [Provider amount validation](../../server/features/orders/bakong.ts#L68) · [Due-charge query](../../server/features/orders/khqr-recovery.repository.ts#L64) · [Recovery loop](../../server/features/orders/khqr-recovery.service.ts#L209) · [Review constraint](../../server/features/orders/orders.schema.ts#L318)

Validate provider amounts as positive, representable minor units before using them in a financial write. Record a safe reason for an unusable response so the charge remains visible for reconciliation. Isolate an individual charge's failure so unrelated charges can still be processed.

### Paid counter cancellation can commit without returning a payment row

The owner refund requires exactly one payment row to change, and that payment must still have no recorded return. Paid counter cancellation checks the order status and version, but its payment update checks neither condition. If existing data has no payment row, cancellation can still commit its order event and audit. If the payment already has return details, the update can overwrite them. Reuse the guarded payment update and require it to affect one row whenever the counter is cancelling a paid order. [Counter cancellation](../../server/features/orders/counter.service.ts#L291) · [Payment statements](../../server/features/orders/orders.repository.ts#L363) · [Owner refund guard](../../server/features/orders/refund.service.ts#L34)

### Refund retries omit the branch from the request fingerprint

The first refund checks that the order belongs to the path's branch. The order command checks the stored idempotency key before running that check again. The owner refund's fingerprint includes the order ID and body but omits the branch ID, and its final detail read is cafe-scoped. An owner allowed in both branches can receive the order from the original branch when retrying against the other branch. The replay adds no payment return and retains the same-cafe boundary. Scope the replay and its readback to the branch so the route's wrong-branch refusal also applies to retries. [Refund procedure](../../server/features/orders/orders.procedures.ts#L197) · [Refund service](../../server/features/orders/refund.service.ts#L22) · [Order command](../../server/features/orders/commands.ts#L51) · [Replay logic](../../server/features/platform/platform.service.ts#L45)

### Loyalty and vouchers remain deferred

Phase 7 is deferred and this checkout has no active loyalty ledger or voucher redemption writes. The older data model shows the loyalty account keyed by user and omits tenant IDs from the other planned loyalty records. Reconcile that design with the current cafe boundary before implementation. The owner would also need to decide what happens when a refund reverses points a customer has already spent, since the existing plan requires both a full reversal and a nonnegative balance. [Deferred phase](../progress.md#phase-7-loyalty-and-vouchers-deferred-by-the-owner-2026-09-30-d115) · [Planned data model](../server/data-model.md#customers--loyalty) · [Tenant rules](../server/repositories.md#the-tenant-rule)

## Admin assistant follow-up

### Chat requests leave OpenAI response storage at its default

The production configuration selects OpenAI when the Worker key is set. The app stores usage metadata locally and sends the recent conversation with each request. A local capture using the installed OpenAI SDK and an in-process transport confirmed that its streaming call goes to `/v1/responses` with `store` omitted. OpenAI documents 30-day application-state retention by default, subject to organization data controls. The live project's data controls and actual retention remain unverified. [Production configuration](../../nuxt.config.ts#L187) · [Chat submission](../../server/features/assistant/assistant.service.ts#L163) · [OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data#responses)

Send `store: false` explicitly for this chat flow and verify follow-up messages and page links on that setting. Document provider processing and any applicable abuse-monitoring retention. Use the provider's data control settings to verify the effective policy. [OpenAI response storage](https://developers.openai.com/api/docs/guides/conversation-state?api-mode=responses#data-retention-for-model-responses)

### The provider receives record-level paths and client-supplied page text

The admin panel normally sends the current route's pathname. The server only requires an admin-looking path with a length limit. The page lookup strips any query string or fragment to identify the page, but the prompt then includes the original submitted value in a system message. That can carry real admin record IDs, extra URL data or arbitrary text. The help answer only needs the page category. Send the matched page's fixed name or route, and use a generic admin context for an unknown page. The existing page-link tool already resolves links from a fixed list and has no data access or write operations. [Panel page context](../../app/features/assistant/components/AssistantPanel.vue#L33) · [Request schema](../../shared/contracts/assistant.ts#L61) · [Page matching](../../server/features/assistant/pages.ts#L46) · [System prompt](../../server/features/assistant/assistant.prompt.ts#L42)

### Provider error text can enter Workers Logs

The client receives a generic error, while the route logs the provider exception as a string. The shared logger bounds and redacts known credential patterns. It cannot reliably identify quoted chat text, personal data or unfamiliar token formats in a free-text provider message. Log an allowlisted failure category, safe status, provider and request ID. Keep provider messages and bodies out of the log. [Chat error handler](../../server/api/c/[slug]/admin/assistant/chat.post.ts#L12) · [Log redaction](../../server/utils/log.ts#L15) · [Logging standard](../server/security.md#logging-and-privacy)

### The chat quota measures conversations, while aborts can leave usage pending

Each chat reserves one daily slot per admin and cafe. The database guard prevents concurrent requests from taking the same last slot, but one answer can make several provider calls for tool steps and retries. The stream sets a timeout and settles usage on normal completion or error. It omits the SDK abort callback, so a timed-out stream can leave its row `pending`, still consuming a slot without a final outcome. Verify the intended production $20 hard spend setting for the project used by the Worker key. OpenAI documents a separate hard-limit switch and a delay before enforcement. Record aborted usage explicitly, with any token totals already known. [Quota guard](../../server/features/assistant/assistant.repository.ts#L47) · [Stream callbacks and limits](../../server/features/assistant/assistant.service.ts#L173) · [SDK abort behavior](https://ai-sdk.dev/docs/ai-sdk-core/error-handling#handling-stream-aborts) · [Production budget decision](../decisions.md#d230-the-production-assistant-uses-openai-with-a-20-monthly-cap-q43-answered-2026-10-30) · [OpenAI project limits](https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform)

### Usage metadata stays linked after an account is erased

The usage table links each request to the user ID and cafe, with a cascade when the user row is physically deleted. Account erasure keeps an anonymized user row for order history and has no assistant-usage cleanup. As a result the individual usage records keep that ID through the ordinary 90-day retention window, even though the schema describes them as leaving with the account. Decide whether the individual records should be removed or replaced with cost totals during erasure, and test the real erasure flow. The existing cascade test deletes the user row directly. [Usage schema](../../server/features/assistant/assistant.schema.ts#L17) · [Erasure batch](../../server/features/identity/erasure.service.ts#L52) · [Retention and cascade tests](../../server/features/assistant/tests/assistant.service.test.ts#L414)

## Deployment workflow follow-up

The production workflow is manual and restricted to `main` in the checked-in workflow. Its release job depends on lint, typecheck, the dependency audit, unit and server tests, and all six e2e shards in the same run. Actions are pinned to commits and the GitHub token defaults to read-only. Current branch and environment enforcement settings could not be read. [Checks](../../.github/workflows/ci.yml#L33) · [Verified release and production gate](../../.github/workflows/ci.yml#L189) · [GitHub environment protection](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)

### Production deployment credentials are available during the build

The CI job sets the Cloudflare token at job scope. Dependency installation, the `nuxt prepare` install hook and the full production build therefore run with the same credential later used for D1 migrations and Worker deployment. The documented token can edit Workers and D1 in the production account. A compromised build step or dependency would have that reach. Build the checked revision in a credential-free job, verify its deployment artifact and revision, and give the deploy job only the credentials it needs. Scope staging Access credentials to the smoke check that uses them. [Production job](../../.github/workflows/ci.yml#L213) · [Staging job](../../.github/workflows/ci.yml#L113) · [Install hook](../../package.json#L22) · [Token scope](../server/operations.md#production-step-82-d211) · [GitHub least-privilege guidance](https://docs.github.com/en/actions/reference/security/secure-use#use-secrets-for-sensitive-information)

### Backup and watchdog deployments use the app's deployment credential

The app, backup and watchdog jobs use the same GitHub `production` environment and `CLOUDFLARE_API_TOKEN` secret. A routine watchdog or backup deployment therefore runs with the credential intended for app deployment and D1 migrations. Give each operation a credential with the narrowest Cloudflare grants it needs. Keep the existing separation between deployment credentials and the backup's runtime export credential. Verify the effective scope against the Cloudflare account before recording the separation as complete. [App workflow](../../.github/workflows/ci.yml#L221) · [Backup workflow](../../.github/workflows/backup.yml#L16) · [Watchdog workflow](../../.github/workflows/watchdog.yml#L14) · [Documented production token](../server/operations.md#production-step-82-d211)

### Production checks leave staging revision verification to the reviewer

The verified-release artifact names the checked Git commit and its run. The staging deploy is a different run, and the production job does not compare the candidate to the revision serving staging. The operation guide requires the reviewer to make that comparison. Production smoke checks responses and security headers, while the health endpoint only reports health. These signals also look healthy if a different revision is serving requests. A queued production candidate can outlive later staging changes, and GitHub's default concurrency can replace pending runs, including staging runs. Record the Worker version and Git revision at deploy time and require a matching staging deployment and smoke result before production promotion. Capture the production revision during smoke verification. [Verified-release artifact](../../.github/workflows/ci.yml#L189) · [Production smoke](../../.github/workflows/ci.yml#L264) · [Health response](../../server/api/health.get.ts#L8) · [Release checklist](../plans/release-check.md#shift-check-before-production-promotion) · [GitHub queue behavior](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)

### The migration step does not require a valid recovery bookmark

The workflow requires Wrangler's bookmark command to exit successfully, but formats the parsed value inside an `echo`. A missing field becomes `null`, and a parser failure there can still leave `echo` successful. The next step can then apply migrations without a usable bookmark in the run summary. Parse and validate the expected nonempty bookmark in its own failing step before applying migrations. Check the missing and malformed response cases using local fixtures before relying on the gate. [Bookmark and migration steps](../../.github/workflows/ci.yml#L251) · [D1 bookmark contract](https://developers.cloudflare.com/api/typescript/resources/d1/subresources/database/subresources/time_travel/methods/get_bookmark/)

## Verification

Passed 157 existing local tests across seven server files covering staff, platform ownership, media, reports and support access. The report SQL reviewed filters by cafe and branch, and the private photo route checks the cafe's upload permission and returns `private, no-store`.

Passed 137 existing local tests across seven files covering account recovery, authentication, Google, Bakong and KHQR. Passed eight more tests covering two-step enrollment and sign-in. The password-reset tests cover matching responses for known and unknown addresses, link consumption and session revocation. The Bakong tests cover response limits and field validation, and the payment tests use local provider fixtures. [Account recovery tests](../../server/features/identity/tests/identity.accounts.test.ts#L129) · [Two-step tests](../../server/features/identity/tests/identity.two-factor.test.ts) · [Bakong parser tests](../../server/features/orders/tests/bakong.test.ts#L23)

Passed 112 existing local tests across six Telegram, marketing and account-erasure files. Confirmed the current code's one-time link guards, tenant-scoped destination lookups and report retry checkpoints. The Telegram findings are from source review. The tests use fake Telegram responses. [Telegram service tests](../../server/features/notifications/tests/notifications.service.test.ts) · [Tenant tests](../../server/features/notifications/tests/notifications.tenants.test.ts) · [Account-erasure tests](../../server/features/identity/tests/erasure.service.test.ts)

Passed 148 existing local tests across seven QR, checkout, guest, tracking and reporting files. The tests cover per-table QR rotation, wrong-branch and archived-table rejection, server pricing and rollback, and guest order transfer. The new checkout and QR findings are from source review. [Table tests](../../server/features/branches/tests/branches.service.test.ts#L351) · [Checkout tests](../../server/features/orders/tests/checkout-d1.test.ts) · [Guest tests](../../server/features/orders/tests/orders.guests.test.ts)

Passed 42 existing local backup and CI tests. The recovery test uses mocked D1/R2 responses, real age encryption and decryption, and an isolated in-memory SQLite database. The backup audit checked source and official Cloudflare documentation. A live backup run, retention locks, restore duration and production cutover remain unverified. [Synthetic recovery test](../../ops/backup/tests/backup.test.ts#L373) · [CI workflow tests](../../test/unit/ci-workflows.test.ts)

Passed 164 existing local tests across seven platform administration, erasure, outbox and address files. Existing cases cover concurrent approvals, an applicant banned during approval, a target promoted before a ban commits, and reservation of former cafe addresses. The new findings come from source review. Affected live records and the newly identified failure cases remain unverified. [Request tests](../../server/features/tenants/tests/cafe-requests.service.test.ts) · [Account tests](../../server/features/identity/tests/accounts.service.test.ts) · [Address reservation tests](../../server/features/tenants/tests/tenants.service.test.ts#L98)

Passed 147 existing local tests across seven refund, counter, Bakong, recovery, reports and route files. The suite covers the owner refund's duplicate-return guard, ordinary wrong-branch refusals, two payments on different charges and concurrent review returns. The new findings come from source review. Provider tests use fixtures, and no live payments or refunds were checked. [Refund tests](../../server/features/orders/tests/refund.service.test.ts) · [Recovery tests](../../server/features/orders/tests/khqr-recovery.service.test.ts) · [Route tests](../../server/tests/routes.test.ts)

Passed 68 existing local tests across five assistant, erasure, logging, request-body and route files. The assistant suite covers cafe-specific quotas, concurrent reservation of the last slot, rejection of files, reconstruction of link results and the conversation length cap. The OpenAI SDK capture used one synthetic greeting and an in-process transport. No requests were sent to OpenAI, and live settings, logs and affected data remain unverified. [Assistant tests](../../server/features/assistant/tests/assistant.service.test.ts) · [Log tests](../../server/tests/ids-and-log.test.ts) · [Erasure tests](../../server/features/identity/tests/erasure.service.test.ts)

Passed nine existing local workflow tests and three local health tests. They cover pinned actions, read-only defaults and health behavior. The deployment findings come from workflow and installed CLI source review. Live reviewers, rules on `main`, secret permissions, deployed revisions and bookmark collection remain unverified. No workflow or deployment was triggered in this pass. [Workflow tests](../../test/unit/ci-workflows.test.ts) · [Health tests](../../server/tests/health.test.ts)

The initial local full server run reported 2,089 passing tests before a Windows test worker crashed. Its affected file passed all 51 tests when rerun alone. The high and critical dependency check and all six e2e shards passed for the merged PR. The resulting main commit passed its staging smoke check. The Cloudflare connection lacked access to verify live WAF, staging Access, rate limits or log ingestion. The new failure cases and two-cafe HTTP suite are pending. [PR checks](https://github.com/kimsourly1912/nuk-cafe-admin/actions/runs/46848942276) · [Staging smoke check](https://github.com/kimsourly1912/nuk-cafe-admin/actions/runs/46850457489)
