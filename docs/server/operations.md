# Operations

← [Server standard](./README.md)

- [Environments](#environments)
- [Configuration](#configuration)
- [Migrations](#migrations)
- [Deploys](#deploys)
- [Backups and restore](#backups-and-restore)
- [Scheduled jobs](#scheduled-jobs)
- [Email](#email)
- [Monitoring](#monitoring)
- [Platform facts](#platform-facts): what the stack does and doesn't do for us

---

## Environments

| | Local | Staging | Production |
|---|---|---|---|
| Runs | `pnpm dev` | Cloudflare Worker | Cloudflare Worker |
| Database | SQLite in `.data/db` | its own D1 | its own D1 |
| Worker runs | | near Singapore, beside D1 ([placement](#worker-placement-d308)) | near Singapore, beside D1 |
| Files | `.data/blob` | its own R2 bucket | its own R2 bucket |
| Deployed | | on every merge to `main` | manually, from a commit that passed staging |
| Data | disposable, seeded | test data only, reset freely | real |
| Address | `http://localhost:3000` | https://staging.angder.app | https://angder.app |
| Email | logged to the console, not sent | Cloudflare Email Sending from `staging@mail.angder.app` (any recipient: staging holds test accounts only) | Cloudflare Email Sending from `no-reply@mail.angder.app` |

Nothing crosses environments: no production data in staging, no shared secrets, no shared buckets.

### Build toolchain

`package.json` declares patched Node 24 (`engines.node: ^24.22.1`) and exact pnpm (`packageManager: pnpm@12.15.0`). The checked-in staging pipeline builds in **GitHub Actions**, using both declarations, then uploads the Worker through Wrangler. No Cloudflare dashboard Node setting is needed for this pipeline. Workers runs Cloudflare's runtime, not the build machine's Node binary; upgrading build-time Node is not a Workers runtime security patch. Keep `compatibilityDate` and Workers compatibility flags independent of the Node upgrade.

If an additional **Workers Builds** project is enabled in the dashboard, its Node selection does not inherit `engines.node`. Under **Settings → Build → Build Variables and Secrets**, set the nonsecret build variable `NODE_VERSION=24.22.1` (or a later patched Node 24 satisfying the manifest), for each applicable build environment. Workers Builds reads exact pnpm from `packageManager`; remove any conflicting `PNPM_VERSION` override, or align it with the manifest if that integration requires one. This is a build setting, not a Worker runtime variable in `nuxt.config.ts` or Wrangler `vars`. Recheck these external overrides when changing the manifest.

For a separately configured Pages build, inspect its own build-image configuration and set `NODE_VERSION` and, where needed, `PNPM_VERSION` to the manifest's versions. This repository's deploy target is Workers, not Pages. Live dashboard settings were not inspected or changed in this audit; the dashboard actions above are conditional on those additional build integrations existing.

Sources: [Workers build image and overrides](https://developers.cloudflare.com/workers/ci-cd/builds/build-image/), [Pages build image](https://developers.cloudflare.com/pages/configuration/build-image/), [toolchain audit](../reviews/toolchain-audit-2026-10-25.md).

### Staging (step 2.1, D53)

| | |
|---|---|
| URL | https://staging.angder.app (a Workers Custom Domain, D211; the old `nuk-cafe-staging.kimsur61.workers.dev` is turned off) |
| Worker | `nuk-cafe-staging`, account `Kimsur61@gmail.com's Account` |
| D1 | `nuk-cafe-staging` (`33752107-bc40-4c31-8ff0-d3c50dc6a3a2`, Asia-Pacific), binding `DB` |
| R2 | `nuk-cafe-staging-media` (created in eastern North America: the tool had no location option), binding `BLOB` |
| Config | `$env.staging` in `nuxt.config.ts` (preset `cloudflare_module`, bindings, `NUXT_PUBLIC_SITE_URL` as a plain var, cron triggers, Workers Logs, security headers) |
| Telegram | `@nuk_cafe_bot` (production has its own bot) |
| Secrets | `NUXT_BETTER_AUTH_SECRET` (set once with `wrangler secret put`; generated, never written down); Email needs no secret: the Worker's `EMAIL` binding sends (D212); `NUXT_MAIL_FROM` and `NUXT_MAIL_FROM_NAME` are plain vars. The AI assistant: `NUXT_AI_API_KEY` (a Worker secret the owner sets; an OpenAI key), `NUXT_AI_ENABLED` = `true`, `NUXT_AI_PROVIDER` = `openai` and `NUXT_AI_MODEL` = `gpt-5.4-mini` as plain vars in `nuxt.config.ts` (owner, 2026-09-30, D108, D324) |

**Deploy by hand only what is on `main`** (or the branch about to be merged next): a branch deploy runs its migrations ahead of `main`, and the next deploy from `main` then runs older code against a newer database. (Happened in step 3.1: fixed by merging it right after.)

**Deploys** (step 2.2, D54, D133): every push to `main` deploys itself (its pull request ran the checks) (`.github/workflows/ci.yml` → `deploy-staging`). By hand, with Wrangler logged in (`npx wrangler login`): `pnpm deploy:staging` = `pnpm build:staging` (`nuxt build --envName staging`) → `pnpm db:migrate:staging` (`wrangler d1 migrations apply DB --remote`, tracked in `_hub_migrations`) → `wrangler deploy`.

**Accounts and cafes:** see [Setting up an empty environment](#setting-up-an-empty-environment-d220). The existing staging database needs nothing: migration `0024_tenants` made its data the cafe "NUK Cafe" (`nuk`) and its admins its owners.

**Super admins (the platform console, `/platform`, D142):** the first one is made by hand, once per environment ([below](#setting-up-an-empty-environment-d220)). The console then asks them to set up **two-step sign-in** (D188): an authenticator app's code after the password at every sign-in (the console, and also a cafe's admin, counter or customer account with that account), with ten backup codes shown once. **A super admin who lost both the app and the backup codes** is reset by hand, by another person on the team, after checking it's them; the next sign-in asks for setup again:

```bash
npx wrangler d1 execute nuk-cafe-staging --remote --command "DELETE FROM two_factor WHERE user_id = (SELECT id FROM user WHERE email = 'you@example.com'); UPDATE user SET two_factor_enabled = 0 WHERE email = 'you@example.com'; DELETE FROM session WHERE user_id = (SELECT id FROM user WHERE email = 'you@example.com')"
```

A super admin sees each cafe's usage numbers, never its menu, orders or customers. To take it away: `SET role = 'customer'`. Keep the team small: a super admin can create cafes with owners, pause any cafe and change its address. To give an owner another cafe, use **New cafe for this owner** on one of their cafes' pages, or New cafe → **An existing owner** (D146): they keep their own account and find the cafe under Your cafes.

### Production (step 8.2, D211)

**Live since 2026-10-26** (CI run 431, commit `91bdf1d`, the same as staging).

| | |
|---|---|
| URL | https://angder.app (Workers Custom Domain; `workers_dev` and preview URLs off) |
| Worker | `nuk-cafe-production`, same Cloudflare account (Workers Paid) |
| D1 | `nuk-cafe-production` (`755fb73c-36fc-4fb3-885a-9ea25117f019`, Singapore; new and empty on 2026-12-22, D312), binding `DB` |
| R2 | `nuk-cafe-production-media` (Asia-Pacific), binding `BLOB` |
| Rate limits | namespaces 2001–2016 (staging's are 1001–1016), which nothing else in the Cloudflare account may use: in order, the checkout quote, the public API, placing orders, sensitive account actions (deleting an account, confirming it's you, asking for a cafe; D237, D246, D288) browser error reports (D149), and since D321 new guests, a cafe's pages, photos, Your orders, the counter's lists, reports and the console, since D325 an account's ordinary requests, uploads and messages sent by hand, and since D327 the session check (`RATE_LIMIT_SESSION`: 1016 on staging, 2016 on production, 600 a minute per address). A deploy creates them. One that is missing on a deployed Worker lets requests through and logs `Rate limit missing; requests not limited` once per Worker instance. Numbers: `RATE_LIMITS` in `nuxt.config.ts` |
| Config | `$env.prod` in `nuxt.config.ts`, built with `--envName prod` (`pnpm build:production`). **Not** named `production`: without `--envName`, c12 uses `NODE_ENV`, so a `production` block would turn every plain production build (the e2e suite's Node server) into this Worker. `--envName prod` replaces `$production`, so the security headers are repeated there, as for staging. No Sample data variables, ever. No `NUXT_PUBLIC_STUDIO`, `NUXT_PUBLIC_MENU_STUDIO` or `NUXT_AI_…` variables: Studio, Menu Studio and the AI assistant are off until they are stable (D324, D345) |
| Telegram | `@angders_bot` |
| Secrets | each set once with `npx wrangler secret put <NAME> --name nuk-cafe-production`, generated on the owner's machine, **never copied from staging**: `NUXT_BETTER_AUTH_SECRET`, `NUXT_QR_SECRET` (before any QR is printed), `NUXT_BAKONG_ENCRYPTION_KEY` (kept in a password manager), the three `NUXT_TELEGRAM_…`; `NUXT_AI_API_KEY`: a production-only OpenAI key with a $20 monthly limit in OpenAI's billing settings (D230), needed only once the assistant is on again; a key already set does nothing while the assistant is switched off (D324). Email needs none: the `EMAIL` binding (D212) |

**Setting it up once** (the owner):
1. `npx wrangler d1 create nuk-cafe-production --location apac` and `npx wrangler r2 bucket create nuk-cafe-production-media --location apac`; the D1 id goes into `PRODUCTION.d1DatabaseId` in `nuxt.config.ts` and `D1_DATABASE_ID` in `ops/backup/wrangler.jsonc`. **`--location apac` is a hint and does not choose the city** ([Cloudflare](https://developers.cloudflare.com/d1/configuration/data-location/#provide-a-location-hint)): the first production database was in Osaka, the second in Singapore. Read `served_by_colo` before using a new database (`npx wrangler d1 execute nuk-cafe-production --remote --json --command "SELECT 1"`, under `meta`) and set `region` to match ([Worker placement](#worker-placement-d308)).
2. The secrets above, with Wrangler or in the dashboard (how production was set up): Workers & Pages → Create application → **Start with Hello World!** (never "Import a repository": that starts Cloudflare's own builds beside ours) → name `nuk-cafe-production` → Deploy; then the Worker → Settings → Variables and Secrets → Add, type **Secret** for every one (a Text variable set there is replaced by the next deploy) → Deploy. The first CI deploy replaces the placeholder's code and keeps the secrets; add nothing else there (bindings, domain, crons and vars come from `nuxt.config.ts`). A deploy before the secrets works, but sign-in, table QRs, Bakong tokens and Telegram stay off or refuse until they're set.
3. GitHub → Settings → Environments → `production`: **Required reviewers** (the owner), deployment branches `main` only, secrets `CLOUDFLARE_API_TOKEN` (its own token: "Edit Cloudflare Workers" plus **Account → D1 → Edit**, zone `angder.app`), `CLOUDFLARE_ACCOUNT_ID`.
4. Email (once, for both environments): Cloudflare dashboard → Compute → Email Service → Email Sending → **Onboard Domain** → `mail.angder.app`. Cloudflare adds its `cf-bounce` MX, SPF, DKIM and DMARC records itself. Until it's verified, sends fail with `E_SENDER_DOMAIN_NOT_AVAILABLE` and the messages stay queued.
5. After the first deploy: the first super admin and cafe ([Setting up an empty environment](#setting-up-an-empty-environment-d220), with `nuk-cafe-production`), and the Telegram webhook of `@angders_bot` pointed at `https://angder.app/api/webhooks/telegram` ([Telegram](#telegram)).

**Custom domains:** a deploy creates the domain's DNS record and certificate itself; the API token needs the zone `angder.app` (Workers Routes edit). The intended zone baseline is SSL **Full (strict)**, Always Use HTTPS, minimum TLS **1.2** with TLS 1.3 enabled, DNSSEC with a valid registrar DS chain, and no Rocket Loader or script minification that rewrites the CSP-protected scripts. Full (strict) controls external origin connections; the app itself is Worker-hosted. Modern browsers already require HTTPS on `.app`. Zone settings are outside the Worker build: use the [Cloudflare plan](../plans/cloudflare-improvements.md) and its [dated live evidence](../progress.md#cloudflare-security-baseline-d215-2026-10-26), not a source comment, to establish their actual state. If staging is put behind Cloudflare Access, the deploy's smoke check (which calls several staging addresses, not only `/api/health`) gets through with an Access service token in the staging environment's `STAGING_ACCESS_CLIENT_ID` / `STAGING_ACCESS_CLIENT_SECRET` secrets, and `/api/webhooks/telegram` and `/api/health` stay outside Access with a Bypass application (D244, [owner checklist](../plans/cloudflare-improvements.md#owner-security-checklist-d244)).

**Bot Fight Mode stays off on `angder.app` (D214).** It challenges every request that looks automated, across the whole zone, and on the Free zone plan it can't be skipped by any rule. Turned on, it answered 403 to the deploys' smoke checks from GitHub (production launch, 2026-10-26) and would do the same to Telegram's webhook calls and the platform health check. DDoS protection stays on regardless; the app limits its public API itself (D121). If bot protection is ever needed: Super Bot Fight Mode (Pro zone plan) with a skip rule for `/api/health` and `/api/webhooks/telegram`. A deploy whose smoke check gets 403 while a browser gets `ok`: look in Security → Events for the blocking service.

### Worker placement (D308)

A request asks D1 several questions one after another, so each deployed Worker runs near its database, not near the visitor. `nuxt.config.ts` keeps a fixed `placement.region` beside each `d1DatabaseId`:

| Environment | D1 location (checked 2026-12-22) | `region` |
|---|---|---|
| Staging | Singapore (SIN) | `aws:ap-southeast-1` |
| Production | Singapore (SIN) | `aws:ap-southeast-1` |

It's an AWS region name used only to say where: nothing of ours runs on AWS. **If a database moves, change its region in the same commit** (`test/unit/worker-placement.test.ts` pins each pair).

- **Static assets** (JavaScript, CSS, icons) are still served near the visitor: the Worker doesn't run before them (`assets.run_worker_first` stays unset).
- **Everything the Worker answers** goes to the placed location: pages, `/api/**` and `/media/**`. Its own calls out (Bakong, Telegram, email, AI) start there too.
- **Scheduled jobs aren't placed.** Cloudflare runs cron handlers where it has spare capacity, whatever the setting.
- **Rate limits** are counted in the location where the Worker runs, so each environment now has in practice one count per address, not one for each location visitors arrive at.

**Check it** (after the deploy; the second line is the value to read):

```bash
curl -s -D - -o /dev/null https://staging.angder.app/api/health | grep -i '^cf-placement'
# cf-placement: remote-SIN   (forwarded to near Singapore; local-SIN: the visitor already arrived there)
```

Production: the same with `https://angder.app`, expecting `remote-SIN` or `local-SIN`, or a nearby airport code. No header: placement isn't applied. The code is the data center Cloudflare picked for the region, so it may be a neighbour.

**Undo it:** revert the change that added `placement` (both `...({ placement: … })` lines, the two `region` values and the test) and deploy as usual. Rolling the Worker back to the previous version in the dashboard also restores the old placement until the next deploy. No data or migration is involved.

### CPU limit (D329)

One request or scheduled run may use 10 seconds of CPU time (`limits.cpu_ms`, staging and production; Cloudflare's default is 30). Waiting for D1, R2 or Telegram doesn't count. Measured locally on 2026-12-31, the most any path needs is about 0.4 s: an export of 20,000 orders. A run over the limit shows as `exceededCpu` in Workers Logs.

## Setting up an empty environment (D220)

The order is the same everywhere: infrastructure, one super admin made by hand, then everything else in the app. Only the first step differs.

| | Local | Staging / production |
|---|---|---|
| Infrastructure | `pnpm dev` (migrations run on start; delete `.data/` for a fresh start) | [Staging](#staging-step-21-d53) / [Production → Setting it up once](#production-step-82-d211): D1, R2, secrets, a deploy (it applies the migrations) |
| Accounts | `pnpm dev:accounts`: every role, two cafes with a branch each, one known password ([auth → Test accounts](../reference/auth.md#test-accounts-local-dev)). Stop here locally | the steps below |
| Test data | Admin → **Sample data** | staging: Admin → **Sample data**; production: none, the owner enters their menu |

Nobody types passwords into a deployed database: Better Auth stores them hashed in its own `account` table, so every account is made by signing up or by the app. No seed, setup page or bootstrap endpoint exists there (D49, D220): the first super admin is the one step done by hand.

1. **The first super admin.** Sign up on the site (`/sign-up`) and **follow the confirmation email** (sign-up doesn't require it, D156, so an unconfirmed account with your address could be someone else's). Then in the Cloudflare dashboard → Storage & databases → D1 → `nuk-cafe-production` (or `nuk-cafe-staging`) → **Console**, or with `npx wrangler d1 execute <database> --remote --command "…"`:
   ```sql
   UPDATE user SET role = 'superadmin' WHERE email = 'you@example.com' AND email_verified = 1;
   ```
   It must report **1 row** changed; 0 means the email isn't confirmed yet (or is spelled differently). Sign in at `/platform/sign-in`; two-step sign-in is set up first (D188). Further super admins: the same, for an account that person made and confirmed. Taking it away: `UPDATE user SET role = 'customer' WHERE email = '…';`.
2. **A cafe and its owner.** The platform console → Cafes → **New cafe**: the cafe, its address, its first branch, its owner and the audit in one batch (D142). A new owner's temporary password is shown once, to hand over privately; an existing account is made the owner instead (D146). Never by hand with SQL.
3. **The owner sets up the cafe** at `/c/<slug>/admin`: their own password at first sign-in, then the menu, branch hours and tables (table QRs need `NUXT_QR_SECRET`), Payments (riel rate, KHQR; Bakong needs `NUXT_BAKONG_ENCRYPTION_KEY`), Telegram, and **Staff** for managers and cashiers.
4. **Customers** sign up themselves, or order as guests.

## Configuration

Google (D259/D260): `NUXT_GOOGLE_AUTH_CLIENT_ID` and `NUXT_GOOGLE_AUTH_CLIENT_SECRET` are private Worker secrets. The public `NUXT_PUBLIC_GOOGLE_AUTH_ENABLED` flag is declared on in staging and production (D336); each environment has its own Google client and secrets. Dashboard-only vars are not durable across a Wrangler deploy. To turn Google off in one environment, set the flag to `false` on its Worker at once. Before the next deploy, also turn off both its Nuxt default and its declared Worker variable in `nuxt.config.ts`, and change the release check, which expects Google on in both. No provider is registered without both private credentials. [Exact callbacks and verification](../plans/google-auth.md).

Runtime config comes from environment variables (`NUXT_…`); secrets are Cloudflare secrets, never committed. `.env.example` lists every name.

| Variable | Purpose | Local | Staging / production |
|---|---|---|---|
| `NUXT_BETTER_AUTH_SECRET` | Signs sessions and tokens | `.env` | secret |
| `NUXT_PUBLIC_SITE_URL` | The app's origin (trusted origins, links in emails) | `http://localhost:3000` | the environment's URL |
| `NUXT_MAIL_FROM` / `NUXT_MAIL_FROM_NAME` | Sender address on the onboarded sending domain, and its display name (D212) | unset (console mail: no `EMAIL` binding) | plain vars from `nuxt.config.ts`; the `EMAIL` binding may send only from that address |
| `NUXT_MAIL_APP_NAME` | The platform's name in account emails' subject and text (D213) | `Angder` | the same default; set it to rename the emails |
| `NUXT_PUBLIC_SAMPLE_DATA_ENABLED` / `_ENVIRONMENT` | The Sample data page and its routes (D94), and the environment's name on it | on (`Local`, the dev server only) | `true` / `Staging` (`wrangler.vars` in `nuxt.config.ts`); **never set in production** (the routes answer 404) |
| `NUXT_PUBLIC_MENU_STUDIO` | Menu Studio (D345) | on (dev server and e2e) | `true` in staging; **off in production**: no link, its pages are not found, and its routes and `GET /admin/menu/paper` answer 404. Saved designs stay |
| `NUXT_PUBLIC_STUDIO` | Studio, the shop designer, with its Furniture looks page (D324) | on (dev server and e2e) | `true` in staging (`wrangler.vars` in `nuxt.config.ts`); **off in production**: no links, its pages are not found, and the layout, look and saved group routes answer 404. Saved data stays |
| `NUXT_PUBLIC_SHOP_DESIGNER_SCENES`, `NUXT_PUBLIC_EXPLORE` | Internal previews: the shop designer's surroundings (D274) and Explore (D275) | on (dev server and e2e) | `true` in staging (`wrangler.vars` in `nuxt.config.ts`), off in production, where Explore's page and public layout answer 404 |
| `NUXT_PUBLIC_CONTACT_TELEGRAM` | The platform's Telegram username, without `@`, for cafes that want a paid plan (D328) | empty | `CONTACT_VARS` in `nuxt.config.ts` (`wrangler.vars`), the owner's public username. While it is empty or not a valid username, no contact button shows |
| `NUXT_PUBLIC_CONTACT_EMAIL` | The contact email on the Terms and Privacy pages | empty | `CONTACT_VARS` in `nuxt.config.ts` (`wrangler.vars`), the owner's public address. While it is empty or not an email address, the pages say it will be added |
| `NUXT_PUBLIC_SENTRY_DSN` | Where unexpected errors are reported (D331). Public, not a secret. Empty or not a DSN: [error tracking](#error-tracking-d331) is fully off | empty | `sentryDsn` of `STAGING` / `PRODUCTION` in `nuxt.config.ts`, which also makes the build's browser source maps |
| `NUXT_PUBLIC_CAFE_TIME_ZONE` | The zone new branches start in and the platform console shows times in (D41) | `Asia/Phnom_Penh` | the same default |
| `NUXT_QR_SECRET` | Signs table QR tokens (D91). Revoke printed codes through the [table QR key rotation procedure](#table-qr-key-rotation-d91) | unset (the dev server uses a local secret) | Worker secret, one per environment. Table management that requires the secret returns 500 `QR_NOT_CONFIGURED` when it is absent |
| `NUXT_AI_ENABLED` | The AI assistant's switch (D324). Off, its routes answer 404 even with a key set, and the settings below are not read | on (dev server and e2e; it still needs a key) | `true` in staging, **off in production** |
| `NUXT_AI_PROVIDER`, `NUXT_AI_MODEL`, `NUXT_AI_API_KEY`, `NUXT_AI_BASE_URL`, `NUXT_AI_DAILY_LIMIT` | The AI assistant (D107, D108): the provider (`anthropic` \| `openai` \| `google` \| `openai-compatible`), its model id, the key, a base URL (required for `openai-compatible`; optional for a proxy), requests per admin per day (default 100) | unset (the assistant is off: its routes answer 404) | the key is a secret (`wrangler secret put NUXT_AI_API_KEY`), the rest plain variables; a key with an unknown provider, no model or (for `openai-compatible`) no URL answers 500 `AI_NOT_CONFIGURED`. Set a spending cap on the provider's account (production: $20 a month, D230) |
| `NUXT_TELEGRAM_BOT_TOKEN`, `NUXT_TELEGRAM_BOT_USERNAME`, `NUXT_TELEGRAM_WEBHOOK_SECRET` | Telegram (D112): the bot's token from @BotFather, its name without `@`, and the secret Telegram sends with every webhook call (32–256 letters, digits, `_` or `-`) | unset (Telegram is off: its routes answer 404, the Telegram page says it isn't set up) | all three are Worker secrets (`wrangler secret put …`; the name isn't secret, but a secret survives every deploy: see [Telegram](#telegram)); a token without a valid name or secret answers 500 `TELEGRAM_NOT_CONFIGURED`. Then point the webhook at the site once: [Telegram](#telegram) |
| `NUXT_BAKONG_ENCRYPTION_KEY`, `NUXT_BAKONG_API_URL` | Checking counter KHQRs with Bakong (D131): the key that seals each cafe's own Bakong token in the database (32 random bytes, base64; D148) and Bakong's address (default `https://api-bakong.nbc.gov.kh`; a relay can stand in front of it) | unset (no cafe can save a token; cashiers confirm KHQR payments by hand) | the key is a Worker secret, set once (`wrangler secret put NUXT_BAKONG_ENCRYPTION_KEY`): see [KHQR](#khqr). The tokens are the cafes' own, saved on Payments |
| `NUXT_DEV_ACCOUNTS_PASSWORD` | The password `pnpm dev:accounts` gives the test accounts (D209) | unset (`nuk-dev-password`) | not used: the dev tasks refuse outside the dev server |

Bindings (D1, R2) are configured per environment in `nuxt.config.ts` (`$env.<name>`: NuxtHub turns `hub.db.connection.databaseId` and `hub.blob.bucketName` into the Worker's `DB` and `BLOB` bindings), not as variables. **`--envName staging` replaces `$production`**: settings every deployed build needs (the security headers) are repeated in each environment block.

| Variable | Use | Default | Configuration |
|---|---|---|---|
| `NUXT_MAINTENANCE_OUTBOX_RETENTION_DAYS` | Days a sent outbox message is kept (D168, D322) | `30` | `0` keeps them forever. Never deletes a waiting or failed message, audit or orders |
| `NUXT_MAINTENANCE_NOTIFICATION_MAX_AGE_SECONDS` | Optional notification-generation success requirement | `0` (off) | Set e.g. `300` only with Telegram and the minute cron configured; missing/stale useful success makes health 503 (D169), including sustained all-failed generation. After `0039_job_success`, the job must run to establish fresh success. **Production: `300`** (D221), a plain var in `$env.prod`. Staging: not set |
| `NUXT_MAINTENANCE_DELIVERY_MAX_AGE_SECONDS` | Optional overdue-delivery health requirement (D169) | `0` (off) | Positive seconds rejects pending outbox/notification work whose due time is older than this threshold, across cafes. Future retries and sent/failed history are excluded. **Production: `900`** (D221), a plain var in `$env.prod`. Staging: not set |

### Table QR key rotation (D91)

Admin builds table links with the Worker's current secret. Public scans and checkout use each table's stored token hash. After a key change, the old printed link still works for an active table and the link shown in admin fails until that table is rotated. **New QR** replaces the stored hash and revokes the old code.

1. Rehearse in staging with a test table. For production, schedule the maintenance window with the owners of every affected cafe. Inventory each cafe's branches, active tables and printed or shared copies. Keep the old codes available for the revocation check. Track archived tables and unavailable cafes separately so their codes are reissued before they return to service. Use cafe, branch and table labels in the checklist and keep the links and key out of tickets and logs.
2. Work while branches are closed or have their online orders paused. For an open branch, **Pause orders** on the counter holds pickup and dine-in orders until the saved time, at most until closing. It leaves existing orders in place. Monitor the pause and renew it if the work overruns. Public scans keep resolving the old hashes until each row is rotated. Suspending a cafe blocks scans and also its admin and counter, so rotation cannot run during suspension.
3. Set a fresh random `NUXT_QR_SECRET` of at least 32 bytes in the selected Worker. For staging, run `pnpm exec wrangler secret put NUXT_QR_SECRET --name nuk-cafe-staging`. For production, use `--name nuk-cafe-production`. Enter the secret at the prompt. This activates a new Worker version. Confirm it is serving all traffic in the selected environment before starting table writes and coordinate the window with other deploys.
4. In each cafe's admin, open **Branches**, select the branch, then open **Dining tables**. Use **New QR** on each active table. Take the link from the confirmed rotation, then reload **View QR** and check that it shows the same code. If the rotation reply is lost or the edit reports a version conflict, reload the table and check the current and previous codes before retrying. Replace the old printed copies and update any shared links only after the new scan resolves to the correct cafe, branch and table and the previous scan is refused.
5. Resume online ordering for a branch once its active tables have passed those checks. In the staging rehearsal, use a branch that is accepting online orders to confirm checkout refuses the previous code and accepts a test dine-in order with the replacement. Keep unavailable or archived tables on the reissue checklist. **New QR** requires an active table. A table restore can make its old code work again until the hash is replaced, so restore and rotate during a closed or paused ordering window before putting that table back into use. Leave it archived if the brief return of public scan access is unacceptable.

If reissue stops partway, keep a record of the remaining tables and finish with the new key while ordering is closed or paused. Returning to the old key after rows have been rotated would make their admin links disagree with their stored hashes. Preserve the new key when rolling back unrelated application code. [Cloudflare Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

## Migrations

1. Change the feature's `*.schema.ts`.
2. `pnpm nuxt db generate`; **read the SQL**; rename the file to say what it does (update its tag in `meta/_journal.json`).
3. Local dev applies pending migrations on start. Tests build their database from the same files.
4. Before deploying the Worker: `wrangler d1 migrations apply DB --remote --config .output/server/wrangler.json` (`pnpm db:migrate:staging`). NuxtHub copies the migrations into the build and names the table `_hub_migrations`.

Rules:
- **Expand, then contract.** The new Worker starts after the migration, and the old one may still serve requests for a moment, so a migration must work with both: add columns/tables first, move the code, remove old columns in a later release.
- No destructive change (dropping a column or table, narrowing a type) without an export of the affected data first.
- Migrations are never edited after they reached staging; fix forward with a new one.
- **A migration that adds an index ends with `PRAGMA optimize;`** (D322). It refreshes what SQLite's planner knows, from a sample: 10 seconds on 1,000,000 orders locally. Statistics only help: a query that must stay fast says so itself ([repositories](repositories.md)), and `server/tests/history-reads.test.ts` checks it with no, old, sampled and fresh ones.
- An index on a large table reads every row once and holds the database meanwhile (0073: 33 seconds on 1,000,000 orders locally, nearly nothing on a small database): deploy it outside cafe hours.
- **A migration that rebuilds a table** (copies it to a new one and drops the old) gets its own check. Before the deploy that carries it, note the time or the D1 Time Travel bookmark (`npx wrangler d1 time-travel info <database>`; production's job records the bookmark itself). After it, open the screens that read those tables and, on staging, save something in each. Going back rewinds the whole database: [Backups and restore](#backups-and-restore). The checks for the tenant migrations of October 2026 are in [history](../history/roadmap-2026.md#migration-checks-0024-to-0030).
- Seed data never comes from migrations. Locally, `pnpm dev:accounts` (a dev-only Nitro task, D209) creates the cafes, their branches and an account for every role; it's safe to repeat ([auth → Test accounts](../reference/auth.md#test-accounts-local-dev)). Deployed environments have no seed: see [Setting up an empty environment](#setting-up-an-empty-environment-d220) (D220). Test data beyond that comes from the admin's **Sample data** page (D94), not from a task: a sample menu in three sizes, branch hours and tables, and a reset, where `NUXT_PUBLIC_SAMPLE_DATA_ENABLED` is on.

## Deploys

CI on every pull request and on demand (`.github/workflows/ci.yml`, Actions → CI → Run workflow), as parallel jobs: `check` (lint, typecheck, `pnpm audit --audit-level high`, unit + server tests) and `e2e (1/6)` to `e2e (6/6)` (`vitest --shard`, each builds the app once, D56). Lower advisories are reviewed with dependency updates.

**A docs-only pull request skips the browser tests (D311).** When every changed file is under `docs/` or is a Markdown file in the repository root, each `e2e` job reports success without its build and tests; `check` always runs in full. `scripts/docs-only-change.mjs` decides, from the merge commit GitHub checks out. The jobs themselves always run, because the ruleset on `main` waits for their names. `tester-docs/` and `server/**/*.md` are part of the build, so they are not docs-only. A run by hand, an empty list or a list that can't be read runs everything.

**Actions are pinned (D244).** Every `uses:` in `.github/workflows/` names a full commit id with its version in a comment (`actions/checkout@<40-hex id> # v6.1.0`), and each workflow's token is read-only by default; `test/unit/ci-workflows.test.ts` fails otherwise. To move an action to a newer release, look up the release tag's commit (`git ls-remote --tags https://github.com/<owner>/<action>`, the `^{}` line for an annotated tag), check its release notes, and change the id and the comment together.

**Checkouts keep no token (D292).** Every `actions/checkout` sets `persist-credentials: false`: no step needs the token after checkout (the docs-only step reads local history only), and otherwise it would stay in `.git/config` for every later step. The same test requires it. A step that does need git later gets the token passed to that step, not persisted. When you change a workflow, also run [actionlint](https://github.com/rhysd/actionlint) and [zizmor](https://docs.zizmor.sh/) (`zizmor --offline .github/workflows`). They are manual checks, not in CI, and both reported nothing on 2026-12-03.

**Keys only where they are used (D327).** The app is built in a job of its own, `build-staging` or `build-production`, without an environment or a secret, and handed to the deploy job of the same run as an artifact (`staging-build-<sha>`, kept 7 days; `production-build-<sha>`, 30 days). A deploy job installs from the frozen lockfile without install scripts and without the shared package cache. The Cloudflare token is set on the steps that call Cloudflare, and staging's Access values on the smoke check. The backup and watchdog workflows follow the same rule. `test/unit/ci-workflows.test.ts` fails when a secret is set for a workflow or a job, or given to an install or build step.

**Only the newest code of main (D333).** Every deploy job (staging, production, backup, watchdog) asks GitHub for the head of `main` right before its first change, the migrations or the deploy, and stops when its run is for another commit, or when GitHub doesn't answer. So **Re-run** on an older run deploys nothing: start a new run on `main`. After two merges close together the first staging run stops there, red, and the second deploys both. If `main` moves while a production run waits for approval, start a new one.

**Older code in production, on purpose (D333).** The fast way is the previous Worker version in the Cloudflare dashboard (["Was there a deploy just before?"](#when-an-alert-arrives)). To build and deploy an older commit: Actions → CI → Run workflow on `main`, tick **production** and put the full commit id in **rollback**. The run is named "Production ROLLBACK to …", checks that the commit is an older one of `main`, runs every check on that code, and waits for the same approval. The database isn't rolled back: migrations only add. It can't go back to a commit from before the release check (#452).

**The release check (D327).** `node scripts/check-release.mjs <staging|production>` reads the built `.output/server/wrangler.json` after the build and again before the deploy: every rate limit's value, period and namespace and the CPU limit (D329), that environment's D1, R2 and region, and workers.dev and preview addresses off. It also reads the settings built into the server and the Worker's variables, which win over them: the human check, with that environment's site key, and Google sign-in (D336) are on in both environments, and sample data, Studio, Explore, the shop designer scenes and the AI assistant are off in production (staging has them on). It names the setting, never its value. The expected values are written in the script a second time: changing a limit in `nuxt.config.ts` means changing it there too. It also refuses a build that has a value for one of the app's secrets, because the artifact of a public repository can be downloaded. Secrets are set on the Worker, never at build time. It accepts only the Wrangler settings it lists (`WRANGLER_KEYS`; a new one is added there with its check), no `build` command, and fixed paths for the Worker file, the public files and the migrations. The built settings are parsed, never run (D333).

On push to `main` (a merged pull request, already checked there: D133), `build-staging` and then `deploy-staging` run straight away (GitHub environment `staging`, one deploy at a time, never cancelled halfway):
1. `pnpm build:staging` and the release check, then the artifact;
2. `pnpm db:migrate:staging` (migrations before the Worker: expand, then contract);
3. `wrangler deploy`;
4. smoke check, right after the deploy: `GET /api/health` is ok (the database answers), NUK Cafe's branches answer at `/api/c/nuk/public/branches`, `/c/nuk/admin/login` has the CSP header (D141), `/` is the platform's page and `/admin/login`, an address from before cafe addresses, is 404 (D221), an unknown `/api` path is 404, and NUK Cafe's `/api/c/nuk/admin/me` without a session is 401 (D140). It doesn't sign in or place an order.
5. the source maps to Sentry when its token is set ([error tracking](#error-tracking-d331)), also when the smoke check failed.

GitHub environment `staging` secrets: `CLOUDFLARE_API_TOKEN` (template "Edit Cloudflare Workers" plus **Account → D1 → Edit**, this account only, and the zone `angder.app` for the custom domain, D211), `CLOUDFLARE_ACCOUNT_ID`. The old `NUXT_MAIL_RESEND_API_KEY` (GitHub secret and Worker secret) is no longer read since D212: delete both.

Production (D211): Actions → CI → Run workflow on `main` with **production** ticked. After `check` and all `e2e` shards pass, `verified-release` publishes `verified-release-<sha>`, `build-production` runs `pnpm build:production` and the release check, then `deploy-production` waits for the `production` environment's reviewer. Approve only after that same revision is on staging and the release checklist holds. The job: the built files → the release check → records the D1 Time Travel bookmark in the run's summary → `pnpm db:migrate:production` → `wrangler deploy` → smoke check (health, CSP and HSTS headers, the JSON 404, and 401 for `/api/platform/me` without a session; no cafe-specific address, since production may have no cafe yet). Without **production** ticked, the run only checks and records the candidate, as before.

Never deploy production by hand from a laptop: the job above is the one path. Rollback = redeploy the previous Worker version (possible because migrations are backwards compatible).

## Backups and restore

- **D1 Time Travel**: point-in-time restore for the retention window of the Cloudflare plan (checked on staging: `wrangler d1 time-travel info nuk-cafe-staging` gives the current bookmark). Note the bookmark before every production migration.
- **Nightly backups (D225; production verification pending)**: production's database, encrypted for the owner's key, every night in the R2 bucket `angder-backups`; kept 30 nights and 12 months, and no key can delete them early. For what Time Travel can't undo: a deleted database, damage found after 30 days. **For now the bucket is in the production account (owner, 2026-10-29), so the backups don't survive losing that account**; a separate account comes later. [Below](#nightly-backups-d225); restore: [backup restore drill](backup-restore-drill.md).
- **Menu photos (D330; not deployed yet)**: copied every night by the same Worker into `photos/<YYYY-MM>/` in the same bucket, and kept about two months. [Below](#menu-photos-d330).
- **Restore drill** on staging before launch and then yearly: restore to a bookmark, check the app works, write down how long it took. Runbook below (step 10.4, D119).

### Restore drill (staging)

D1 Time Travel is Cloudflare's, always on, no code of ours: every change is kept for the plan's window (**7 days on the free plan**, as the dashboard says; 30 on Workers Paid). It covers **only the D1 database**: R2 images and Worker secrets aren't rolled back. Run by the owner, about 10 minutes. **It puts the whole staging database back**: anything written on staging after the chosen moment (orders, menu changes, Telegram links) is undone. Staging holds test data only; tell anyone testing on it first.

**In the dashboard** (the usual way): Storage & databases → D1 → `nuk-cafe-staging` → **Time Travel**.

1. **Note the time now** (the dashboard shows times in your browser's zone, GMT+7 in Phnom Penh).
2. **A minute later, make a change you can see:** on staging, Admin → Categories → add a category named **Restore drill**.
3. **Restore, and time it:** Restore database → **Date** → the time from step 1 (a minute or two before the change) → **Restore database**. The page then shows the bookmark from just before the restore, **once**: copy it; **Undo** (or Bookmark → that id) puts the change back.
4. **Check the app:**
   - `https://staging.angder.app/api/health` answers 200;
   - the **Restore drill** category is gone;
   - you can sign in to the admin, the customer menu loads, and the counter queue opens.
5. **Write it down** in a pull request, with a short entry in `docs/progress.md` linking it (step 10.4): the date, how long step 3 took, and anything that didn't work.

**With Wrangler** (the same, from a terminal; also what a script would use): `npx wrangler d1 time-travel info nuk-cafe-staging` prints the current bookmark; `npx wrangler d1 time-travel restore nuk-cafe-staging --bookmark=<bookmark>` restores to it and prints the one from before the restore.

**Done 2026-10-01 by the owner** (dashboard, by date): restored in about 2 seconds; afterwards admin sign-in, the customer menu and the counter worked with their data.

For production (8.2): note the bookmark before every migration (see Deploys); a restore there loses real orders written after the bookmark, so it's the last resort after redeploying the previous Worker.
- Q24 answered (D229, 2026-10-30): back within **4 hours** (RTO); orders and payments kept 5 years; guest accounts unused for 90 days emptied (`identity:clear-idle-guests`, D236). Earlier parts: Workers Paid (D211), alerts (D223), backups (D225).

### Nightly backups (D225)

**Status:** what has been seen working, and what has not, is on [not proven yet](../not-proven-yet.md). Do not mark backups working until a real encrypted R2 object has been fully decrypted and restored into a separate test D1 database. Production deployment, manual triggering and access/restoration of real backup data require explicit owner approval.

`angder-backup` (`ops/backup`), a Worker beside the app, runs a Cloudflare Workflow every night at **03:17 Cambodia time**: it exports production's D1 database as SQL, encrypts it with **age** for the owner's public key, and stores it in the R2 bucket **`angder-backups`**, for now **in the production account** (owner, 2026-10-29; [moving it later](#moving-the-backups-to-a-separate-account-later)):

- `daily/angder-<YYYY-MM-DD>.sql.age` every night, kept **30 days**;
- `monthly/angder-<YYYY-MM>.sql.age` on the 1st, kept **365 days**.

The dates are Cambodia's, from the time the run was **scheduled** for (`event.schedule.scheduledTime`), not Cloudflare's `event.timestamp`, which can be earlier. A run started by hand has no schedule and uses `timestamp`.

Then it copies the menu photos to `photos/<YYYY-MM>/` ([below](#menu-photos-d330)), kept **62 days**.

The bucket's **lock rules** stop a key, the Worker's own included, from deleting or overwriting a copy before then (an account administrator can still remove the rules: that's the gap a separate account closes); its **lifecycle rules** delete them a day after. The Worker holds only the public key: **only the owner's private key can read a backup.** Lose that key and every backup is unreadable. A failed night sends **🔴 Angder backup FAILED** to Angder Ops (D223's bot); every Monday it sends **🟢 Angder backups are running**. A night that never started is noticed by the [watchdog](#when-the-watchdog-says-backup) at 09:00 the same morning (D329). Runs: Workers & Pages → Workflows → `angder-backup` (production account).

#### Setting it up

Once, by the owner, about 20 minutes, all in the **production account** except step 4.

1. **Protect the login**, since it now guards the backups too: two-step sign-in with an **authenticator app** (not SMS) on Cloudflare **and** on the email it uses, a unique password in the password manager, nobody else invited.
2. **The bucket:** R2 → Create bucket → `angder-backups`. Then its **Settings**:
   - **Bucket lock rules → Add rule:** name `daily-30-days`, prefix `daily/`, retain **30 days**; `monthly-365-days`, prefix `monthly/`, retain **365 days**; and `photos-61-days`, prefix `photos/`, retain **61 days**.
   - **Object lifecycle rules → Add rule:** prefix `daily/`, delete objects after **31 days**; prefix `monthly/`, delete after **366 days**; prefix `photos/`, delete after **62 days**.
3. **Its R2 key:** R2 → Manage API tokens → Create API token: **Object Read & Write**, applied to **`angder-backups` only**. Note the **Access Key ID**, the **Secret Access Key** and the **S3 endpoint** (`https://<account id>.r2.cloudflarestorage.com`, shown on the same page).
4. **The owner's key** (on the owner's computer, with [age](https://age-encryption.org): `brew install age`, `winget install FiloSottile.age`, or the `age` package on Linux): `age-keygen -o angder-backup-key.txt`. It prints the **public key** (`age1…`). Keep `angder-backup-key.txt` in the password manager **and** an offline copy (USB stick or printed): it is the only way to read the backups, and it must not be lost with the laptop. Optionally make a second key the same way for a trusted spare; both public keys go in the secret below, separated by a space.
5. **The export token** (production account): My Profile → API Tokens → Create Custom Token → permission **Account · D1 · Edit**, account resources: the production account. (**D1 · Read** isn't enough: the export was refused with HTTP 401, seen on December 31, 2026.)
6. **GitHub → Settings → Secrets and variables → Actions → New repository secret:** `BACKUP_D1_EXPORT_TOKEN` (step 5), `BACKUP_R2_ENDPOINT`, `BACKUP_R2_ACCESS_KEY_ID`, `BACKUP_R2_SECRET_ACCESS_KEY` (step 3), `BACKUP_AGE_RECIPIENTS` (step 4's public key or keys). `CLOUDFLARE_ACCOUNT_ID` and the `OPS_TELEGRAM_*` secrets already exist.
7. **Actions → Deploy backup → Run workflow** (on main), and approve it. Its last step takes a backup: **🟢 Angder backup stored** arrives in Angder Ops within a few minutes, and the file appears under R2 → `angder-backups` → `daily/`.
8. **Complete the [restore drill](backup-restore-drill.md)** after owner approval. A Telegram message or SQL prefix alone does not prove recoverability.

#### When "Angder backup FAILED" arrives

Earlier copies are untouched; the next run is the following night. A setup mistake (a refused token or key, a missing bucket, a bad public key) fails at once, so after **Deploy backup** it arrives within about a minute (D227); a busy or unreachable service retries the combined export/encrypt/upload step up to 10 times after the first attempt, with exponential delays starting at 30 seconds and a 10-minute timeout per attempt. Delays alone can total about 8.5 hours; active attempts add time. Export polling stops after five minutes (an in-flight API call may add up to 60 seconds). A new attempt starts a fresh export; a stored key is kept. No message at all a few minutes after Deploy backup: Workers & Pages → Workflows → `angder-backup` → the newest instance shows each step, its tries and its error. Read the **Reason**:

Alerts and Workflow failures identify the stage with a fixed code and an HTTP status when available. Export metadata and the R2 lock reply have a 16 KiB body limit. Provider response text, exception details and signed addresses stay out of alert text and Worker error logs.

- `D1_EXPORT_REFUSED` with HTTP 401 or 403 means the export token was revoked, expired or lacks permission. Check setup step 5 and replace `BACKUP_D1_EXPORT_TOKEN` if needed.
- `R2_UPLOAD_REFUSED` means the bucket rejected the upload. Check the HTTP status, endpoint, bucket and R2 key against setup step 3.
- `D1_EXPORT_TASK_FAILED` or `D1_EXPORT_TIMEOUT` means the next attempt starts a new export. For polling contract details, see the [D1 export API schema](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/export/) and [Wrangler implementation](https://github.com/cloudflare/workers-sdk/blob/main/packages/wrangler/src/d1/export.ts).
- `SETTINGS_MISSING` identifies an incomplete setup. Workers Logs lists the missing setting names. `AGE_RECIPIENT_INVALID` points to the age public key setting.
- `DUMP_TOO_LARGE` means the SQL dump exceeded the 40 MiB in-memory limit. The backup needs a streamed upload (D225).
- If the Ops message is unavailable, check the failed Workflow step and the most recent stored object. `TELEGRAM_NOTIFICATION_FAILED` identifies a notification failure.

After fixing, **Deploy backup** again: it redeploys and takes a backup now (a night already stored stays as it was).

#### Menu photos (D330)

After the database part, the same nightly run copies production's photo bucket (`nuk-cafe-production-media`) into one folder a month, by Cambodia's date: `photos/<YYYY-MM>/<the photo's own key>`. Each night it copies what is in the live bucket and not yet in this month's folder. So the first night of a month copies everything, and the other nights only what is new.

- **What is copied:** every file in the bucket, the private originals (`…/source/…`) included. One menu photo is up to four files, and the messages count files. An upload deleted before the night (unused for 24 hours) is not copied.
- **How long:** nothing in the code deletes a copy. The lifecycle rule does, 62 days after the copy was made; the lock rule stops anyone's key before that. So last month's folder is still whole while a new one fills, and every nightly database copy (kept 30 days) has the photos of its night in the folder of its month. A `monthly/` database copy older than about two months has none.
- **The two parts don't depend on each other.** The photos are copied when the database part failed, after its message. A photo failure sends its own message, and the run ends failed. The success message (after **Deploy backup**, and on Mondays) waits for the photos, because it says how many there are: some minutes on a first night with thousands of files. A database failure is told before the photos start.
- **The live bucket is only listed and read.** An R2 binding can always write, so the code's type for it has only `list` and `get`, and `test/unit/backup-photos.test.ts` fails on anything else. The copies are written through the backup bucket's S3 address with its own key.
- **Not encrypted with the owner's key,** unlike the database: they are as private as the live bucket is. Never make `angder-backups` public.
- **Size:** one step copies at most 50 files, 4 at a time, and repeats at most itself after a crash. Cloudflare's limits used: [Workflows](https://developers.cloudflare.com/workflows/reference/limits/) (10,000 steps a run, 1 MiB per step result, 10,000 requests a run raised to 1,000,000 in `ops/backup/wrangler.jsonc`), [Workers](https://developers.cloudflare.com/workers/platform/limits/) (128 MB of memory, 6 open connections) and [R2](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/) (1,000 files per list). Room for about 400,000 files.
- **The limit of this backup:** for now the copies are in the same Cloudflare account as the photos. They help after a deleted or damaged bucket or a bug, not after losing the account.

**🔴 PHOTO BACKUP FAILED** says nothing about the database. The copies made so far stay, and the next night copies the rest, so one failed night loses nothing. Two in a row need a look at the **Reason**:

- `PHOTO_FOLDER_LIST_REFUSED` or `R2_UPLOAD_REFUSED`: the backup bucket refused its key. Check setup step 3; the database part then fails too.
- `PHOTO_LIVE_READ_FAILED`, `PHOTO_FOLDER_LIST_FAILED`, `R2_UPLOAD_FAILED` or `PHOTO_COPY_MISSING`: R2 was busy or unreachable for the step's 4 tries. Check the [status page](https://www.cloudflarestatus.com), then run **Deploy backup** or wait a night.
- `PHOTO_SIZE_MISMATCH`: a copy has another size than its photo. Every other photo was copied. The lock keeps the wrong copy, so the message comes every night until the next month's folder. The Workflow's step results show which batch it is in.
- `PHOTO_TOO_LARGE`: a file over 20 MB, which the app doesn't make (its limit is 5 MB). Find out where it came from.
- `SETTINGS_MISSING` or `PHOTO_UNEXPECTED`: Workers Logs and the failed step.

Restoring them: [the drill's photo steps](backup-restore-drill.md#menu-photos-d330).

#### Restoring from a backup

**Explicit owner approval is required before downloading or decrypting real data, creating a remote database or running the drill.** The step-by-step drill, its pass criteria, durations, cleanup and the known gaps are in the **[backup restore drill](backup-restore-drill.md)** runbook. In short: download the night's file from `angder-backups` → decrypt **the whole file** with `age -d` and keep it only if `age` exits 0 → reorder it with `node ops/backup/restore/order-dump.mjs` → restore it locally as the baseline → restore it into a **new, isolated** D1 database (never production, never the shared staging database) → compare → record → delete the drill database and every plaintext copy.

Two corrections to the earlier steps here (found 2026-12-03 on a local D1, [drill findings](backup-restore-drill.md#findings) F1): loading the decrypted `.sql` directly with `wrangler d1 execute --file` fails (`no such table`), because D1's dump puts some rows before their parent table and creates indexes last. Local D1 also refuses `PRAGMA integrity_check`, so the drill uses `PRAGMA quick_check` and `PRAGMA foreign_key_check`.

The drill stops at the check. Production cutover or copying recovered rows is a separate recovery operation that the owner approves. **Only if separately approved:** to replace production (the database is gone or ruined), set `PRODUCTION.d1DatabaseId` in `nuxt.config.ts` (and `ops/backup/wrangler.jsonc`) to the restored database's id and deploy, after the steps in [Before a restored database goes live](#before-a-restored-database-goes-live). The restored data is only fully usable with production's `NUXT_BETTER_AUTH_SECRET`, `NUXT_BAKONG_ENCRYPTION_KEY` and `NUXT_QR_SECRET` (drill F3). To recover a few rows, copy them from the restored database instead. Anything written after that night's backup is lost; Time Travel may still have it if the old database exists.

The restore has not been drilled against a real backup yet. Until it has, treat these steps as untested.

##### Before a restored database goes live

A restored database is the whole app as it was that night: who was signed in, and who had access. Do these four steps after the drill's checks pass and **before** the `d1DatabaseId` deploy. They never delete an account, a two-step secret or an order, and each can be run again. `wr` is the drill's [Wrangler shortcut](backup-restore-drill.md#prerequisites-owner); `<restored>` and `<old>` are database names. Run each block with `wr d1 execute <database> --remote --command="$(cat step.sql)"` (with the `=`: a block may start with `--`; `--file` prints no rows from a remote database). The lists hold personal data: keep them in the drill's folder and delete them with it.

**1. End every session, every pending request and all support access**, on the restored database:

```sql
DELETE FROM session;
DELETE FROM verification;
UPDATE support_visits SET closed_at = unixepoch() * 1000 WHERE closed_at IS NULL AND expires_at > unixepoch() * 1000;
UPDATE support_grants SET ended_at = unixepoch() * 1000 WHERE ended_at IS NULL AND expires_at > unixepoch() * 1000;
```

`verification` holds password-reset links, sign-ins waiting for a two-step code and unfinished Google sign-ins. Everyone signs in again; a guest starts as a new guest and no longer sees their earlier orders. An email queued before the backup may still arrive with a reset link that no longer works.

A support visit that had already ended, or a permission its owner had already taken back, is open again in the backup if it ended after that night. The visit can't be used (its session is gone), but the permission lets the platform team in until its 24 hours are over. Both end here, and **Support** shows the restore's time as their end. An owner who still wants help allows it again. Visits opened after the backup are missing from the cafe's history: only the old database has them.

**2. Read what changed after the backup**, on the old database if it still answers. Put the file's date in place of `2026-01-31` everywhere; it starts at that day's midnight in Cambodia, so a change from just before the backup may be listed too, which is harmless.

```sql
-- Bans in force now.
SELECT id AS user_id, email, ban_reason, ban_expires FROM user
WHERE banned = 1 AND (ban_expires IS NULL OR ban_expires > unixepoch() * 1000);

-- Staff and owners removed, or their access changed. access_now is empty for someone removed.
SELECT c.cafe_id, c.user_id, c.action, m.role AS access_now FROM (
  SELECT tenant_id AS cafe_id, target_id AS user_id, action, at FROM audit_events
  WHERE action IN ('staff.disable', 'staff.access.update')
  UNION ALL
  SELECT target_id, json_extract(metadata, CASE action WHEN 'tenant.owner.remove' THEN '$.ownerId' ELSE '$.fromId' END), action, at FROM audit_events
  WHERE action IN ('tenant.owner.remove', 'tenant.owner.transfer')
) c LEFT JOIN member m ON m.organization_id = c.cafe_id AND m.user_id = c.user_id
WHERE c.at >= unixepoch('2026-01-31 00:00:00', '-7 hours') * 1000 ORDER BY c.at;

-- Passwords reset or changed.
SELECT user_id FROM account
WHERE provider_id = 'credential' AND updated_at >= unixepoch('2026-01-31 00:00:00', '-7 hours') * 1000
  AND created_at < unixepoch('2026-01-31 00:00:00', '-7 hours') * 1000 + 86400000;

-- Accounts deleted, their earlier guests included.
SELECT id AS user_id FROM user WHERE anonymized_at >= unixepoch('2026-01-31 00:00:00', '-7 hours') * 1000;
```

**If the old database can't be read:** take the bans from the platform team, and ask every cafe's owner to check **Staff** before their team signs in. Cloudflare's Email Sending log has the addresses that got a password reset or an account-deleted email (an account with an unconfirmed email got none). This finds their ids on the restored database, guests that joined the account included:

```sql
SELECT id AS user_id, email FROM user WHERE email IN ('<email>', '<email>')
UNION
SELECT g.id, u.email FROM user u
JOIN audit_events a ON a.actor_id = u.id AND a.action = 'identity.guest.link'
JOIN user g ON g.id = a.target_id AND g.is_anonymous = 1
WHERE u.email IN ('<email>', '<email>');
```

That log doesn't show a password changed while signed in or given by a manager. If the list may be incomplete, clear every password: the **Passwords** statement in step 3 without its `AND user_id IN (…)`.

**3. Repeat them on the restored database**, with the ids from step 2. Leave out a statement whose list is empty. An id that isn't there changes nothing.

```sql
-- Bans: one statement per person. The end is in milliseconds, or NULL.
UPDATE user SET banned = 1, ban_reason = '<reason>', ban_expires = <end or NULL>, updated_at = unixepoch() * 1000
WHERE id = '<banned user id>';

-- Staff and owners: all their access to that cafe.
DELETE FROM branch_staff WHERE (tenant_id, user_id) IN (VALUES ('<cafe id>', '<staff user id>'), ('<cafe id>', '<staff user id>'));
DELETE FROM member WHERE (organization_id, user_id) IN (VALUES ('<cafe id>', '<staff user id>'), ('<cafe id>', '<staff user id>'));

-- Passwords: the one from the backup stops working. The account stays.
UPDATE account SET password = NULL, updated_at = unixepoch() * 1000
WHERE provider_id = 'credential' AND user_id IN ('<reset user id>', '<reset user id>');

-- Deleted accounts: emptied again. The account's row and its orders stay.
UPDATE user SET name = CASE WHEN is_anonymous = 1 THEN 'Guest' ELSE 'Deleted account' END,
  email = CASE WHEN is_anonymous = 1 THEN email ELSE 'deleted-' || id || '@anonymous.invalid' END,
  email_verified = 0, image = NULL, anonymized_at = unixepoch() * 1000, updated_at = unixepoch() * 1000
WHERE anonymized_at IS NULL AND id IN ('<deleted user id>', '<deleted user id>');
```

Then this block, as it is. It finishes the deletions for every account marked deleted:

```sql
UPDATE account SET account_id = 'deleted-' || id, password = NULL, access_token = NULL, refresh_token = NULL, id_token = NULL, updated_at = unixepoch() * 1000
WHERE user_id IN (SELECT id FROM user WHERE anonymized_at IS NOT NULL);
DELETE FROM branch_staff WHERE user_id IN (SELECT id FROM user WHERE anonymized_at IS NOT NULL);
DELETE FROM member WHERE user_id IN (SELECT id FROM user WHERE anonymized_at IS NOT NULL);
DELETE FROM workspace_visits WHERE user_id IN (SELECT id FROM user WHERE anonymized_at IS NOT NULL);
DELETE FROM usage_daily WHERE scope = 'customer' AND scope_id IN (SELECT id FROM user WHERE anonymized_at IS NOT NULL);
UPDATE customer_profiles SET phone = NULL, marketing_opt_in = 0, anonymized_at = unixepoch() * 1000
WHERE anonymized_at IS NULL AND user_id IN (SELECT id FROM user WHERE anonymized_at IS NOT NULL);
UPDATE cafe_requests SET status = 'withdrawn', version = version + 1, updated_at = unixepoch() * 1000
WHERE status = 'pending' AND user_id IN (SELECT id FROM user WHERE anonymized_at IS NOT NULL);
UPDATE cafe_requests SET contact_phone = NULL, note = NULL, applicant_message = NULL
WHERE user_id IN (SELECT id FROM user WHERE anonymized_at IS NOT NULL);
UPDATE order_ready_alerts SET chat_id = NULL, code_hash = NULL, subscription_id = NULL, claim_token = NULL, claim_until = NULL, retry_at = NULL
WHERE order_id IN (SELECT o.id FROM orders o JOIN user u ON u.id = o.customer_id WHERE u.anonymized_at IS NOT NULL);
UPDATE notification_deliveries SET message = json_set(message, '$.html', 'Order of a deleted account')
WHERE kind IN ('new_order', 'payment') AND substr(dedupe_key, length(kind) + 2) IN
  (SELECT o.id FROM orders o JOIN user u ON u.id = o.customer_id WHERE u.anonymized_at IS NOT NULL);
```

**4. Check** on the restored database. Every number must be 0:

```sql
SELECT (SELECT count(*) FROM session) AS sessions,
  (SELECT count(*) FROM verification) AS pending_requests,
  (SELECT count(*) FROM support_visits WHERE closed_at IS NULL AND expires_at > unixepoch() * 1000) AS open_support_visits,
  (SELECT count(*) FROM support_grants WHERE ended_at IS NULL AND expires_at > unixepoch() * 1000) AS open_support_grants,
  (SELECT count(*) FROM account a JOIN user u ON u.id = a.user_id WHERE u.anonymized_at IS NOT NULL AND (a.password IS NOT NULL OR a.account_id <> 'deleted-' || a.id)) AS deleted_with_sign_in,
  (SELECT count(*) FROM member m JOIN user u ON u.id = m.user_id WHERE u.anonymized_at IS NOT NULL) AS deleted_with_access,
  (SELECT count(*) FROM orders o JOIN user u ON u.id = o.customer_id WHERE u.anonymized_at IS NOT NULL AND o.guest_name IS NOT NULL) AS deleted_with_guest_name,
  (SELECT count(*) FROM user WHERE anonymized_at IS NULL AND id IN ('<deleted user id>', '<deleted user id>')) AS not_deleted,
  (SELECT count(*) FROM user WHERE coalesce(banned, 0) = 0 AND id IN ('<banned user id>')) AS not_banned,
  (SELECT count(*) FROM member WHERE (organization_id, user_id) IN (VALUES ('<cafe id>', '<staff user id>'), ('<cafe id>', '<staff user id>'))) AS not_removed,
  (SELECT count(*) FROM account WHERE provider_id = 'credential' AND password IS NOT NULL AND user_id IN ('<reset user id>', '<reset user id>')) AS old_password;
```

Then deploy. If the old app still answered while you worked, run step 2 on the old database once more after the deploy and repeat step 3 for the new names (a session of theirs ends with `DELETE FROM session WHERE user_id = '<user id>'`).

By hand afterwards: someone whose password was cleared uses **Forgot password**, or a manager gives them a new one. Someone whose access only changed (`access_now` isn't empty) is given it again in **Staff**. A cafe left without an owner gets one in the console, which is also where to lift the ban of anyone unbanned since the backup and to look at two-step sign-in someone turned off or set up again since.

The SQL was checked on 2026-12-31 on a local D1 made from the migrations, with made-up rows (the support lines on 2027-01-01, on local SQLite). It has not run on a real backup.

#### Moving the backups to a separate account (later)

The owner's plan once the app has many users (D225 follow-up). No code changes in the backup: the Worker uploads through R2's S3 address, so only the bucket and three secrets move.

1. A new Cloudflare account for backups only: a **new mailbox** used for nothing else (not a `+alias` of the current one: a password reset would reach the same inbox), its own unique password, two-step sign-in with an authenticator app on both, nobody else invited.
2. In it, setup steps 2 and 3 above (bucket `angder-backups` with the same lock and lifecycle rules, its R2 key). The photos fill this month's folder there on the first night.
3. Replace `BACKUP_R2_ENDPOINT`, `BACKUP_R2_ACCESS_KEY_ID` and `BACKUP_R2_SECRET_ACCESS_KEY`, then **Deploy backup**: 🟢 means the new bucket works. The watchdog's look at the bucket (D329) works only inside one account: change it first (a small code change), or it reports every night as missing.
4. Leave the old bucket until its copies expire (30 days for `daily/`, a year for `monthly/`), then remove its lock rules and delete it.

## Scheduled jobs

Nitro tasks in `server/tasks/`, scheduled in `shared/scheduled-tasks.ts` (`SCHEDULED_TASKS`, given to `nitro.scheduledTasks` by `nuxt.config.ts`, cron in UTC; D192). Each run's outcome is recorded in `job_runs` by `runJob` (a success at most every 5 minutes) and shown in the console's **System health** (`/platform/health`), which lists every scheduled job, one that never ran too: Cloudflare cron triggers in deployed environments; the dev server runs them itself. Every task is **idempotent** (safe to run twice) and logs what it did. Every scheduled task runs its work through `runJob` (`server/utils/jobs.ts`, D150): a failure is logged with its stack, recorded for System health, then thrown again. Jobs belong to no cafe, so no cafe's Telegram chats hear about them (D221; until then they went to the oldest cafe's). An outbox message given up on is logged as an error. The [independent health check](#independent-platform-health-d168) and the [watchdog](#alerts-d223-d224) report work that stops moving **only where `NUXT_MAINTENANCE_NOTIFICATION_MAX_AGE_SECONDS` / `NUXT_MAINTENANCE_DELIVERY_MAX_AGE_SECONDS` are set**. **Production sets both** (300 s and 900 s, plain vars in `$env.prod`, so every deploy keeps them): health turns 503 when notification generation hasn't succeeded for 5 minutes or outbox/Telegram work is overdue by 15. The generation check needs production's three Telegram secrets: without a bot, `notifications:deliver` never generates and health stays 503. Staging sets neither. Locally a task runs on demand with `curl http://localhost:3000/_nitro/tasks/<name>` (dev only).

Built so far: `platform:deliver-outbox`, `orders:expire-unpaid`, `orders:recover-khqr`, `notifications:deliver` and `marketing:deliver-posts` (every minute), `platform:expire-idempotency-keys`, `platform:purge-usage`, `assistant:purge-usage`, `notifications:purge-deliveries`, `marketing:purge-links` and `identity:clear-idle-guests` (daily at 03:15 UTC), and `media:purge-temporary` and `platform:maintain-outbox` (hourly at :05). The list is `shared/scheduled-tasks.ts`.

| Task | Schedule | Does |
|---|---|---|
| `media:purge-temporary` | hourly | Deletes temporary assets older than 24 h and their R2 objects |
| `platform:expire-idempotency-keys` | daily | Removes expired idempotency keys |
| `platform:purge-usage` | daily | Removes customers' daily counts (`usage_daily`) older than 35 days, 500 rows a batch (D325) |
| `assistant:purge-usage` | daily | Removes AI assistant usage rows older than 90 days (D108) |
| `identity:clear-idle-guests` | daily | Empties guests with no change, session or order for 90 days: name "Guest", sessions and sign-ins deleted, `anonymized_at` set; the row and its orders stay (D229, D236). Logs `emptied` and `kept` (kept: an order in the 90 days though the sessions are gone) |
| `platform:deliver-outbox` | every minute | Sends pending outbox messages with retries and backoff. An order's own request already sends its new-order and payment alerts right after answering (D150); this run sends the rest and retries. A message given up on after its last try is logged as an error and counted in System health (D221) |
| `notifications:deliver` | every minute | Queues the closing summaries that are due and sends due Telegram deliveries, with retries (D113) |
| `notifications:purge-deliveries` | daily | Removes Telegram deliveries older than 90 days, customers' ready-alert requests after 2 days (D157) and chat connect links a day past expiry (N9) |
| `marketing:purge-links` | daily | Removes channel `/connect` codes a day past expiry that never connected (N9). Across cafes, so no cafe's Connect request does it for the others |
| `marketing:deliver-posts` | every minute | Sends the promotion posts whose time has come to their Telegram channels and retries the ones Telegram didn't take (D164): 25 a run within 20 seconds, each claimed first; a post whose promotion ended or is gone is cancelled, and one that couldn't be checked (a database error) is tried again a minute later (D333). Nothing without a bot |
| `orders:expire-unpaid` | every minute | Cancels orders still unpaid 30 minutes after placing (D45, D104): 100 a run, each guarded by status and version (a payment at that moment wins), an event with no actor and an audit entry; an order that fails is left for the next run, the others go on, and the run counts as failed |
| `orders:recover-khqr` | every minute | Asks Bakong about QRs the counter stopped checking (D266): 25 a run, each with the cafe's own token; records the payment of an order still waiting, opens a review case for money the order can't take; stops 24 hours after the QR expires. A cafe whose token fails is skipped for the rest of the run. Also asks once about the QRs an owner sent back with **Check again** (D298) |

`platform:maintain-outbox` runs hourly at :05: at most 500 expired email payloads are redacted, and messages sent more than 30 days ago are removed, 500 at a time, for at most 2.5 seconds or 50 batches a run (D322). Pending/failed work and financial history are retained. The idempotency expiry task deletes 500-row batches for at most five seconds per run. Monitor backlog and run again if a large cleanup exceeds that budget.

Notification generation uses a persistent 25-cafe page, catches per-cafe errors, and wraps after the last page. Existing deliveries run first, so a summary failure cannot block the queue. Delivery loops stop starting work after their budget; immediate order dispatch names its tenant, order and event. A claim token fences stale workers (D168).

## Email

- **Cloudflare Email Sending** (D212, beta; Workers Paid: 3,000 emails a month included, then 0.35 USD per 1,000), through the Worker's `EMAIL` binding, called only by outbox handlers (`identity.mail.ts`: verification, password reset), never inside a request. Each send has a 10-second deadline; a refusal throws with Cloudflare's code only (never the address), so the outbox retries.
- **At least once:** Cloudflare takes no idempotency key, so a send whose answer was lost can arrive twice (the same link; both work until one is used).
- Config: `NUXT_MAIL_FROM` and `NUXT_MAIL_FROM_NAME` in `nuxt.config.ts` (`mailConfig`), the `send_email` binding allowed only that sender. The domain `mail.angder.app` is onboarded once in Email Service (Production → Setting it up once); new accounts start with a small daily quota that grows with good sending. Delivery, bounces and suppressions are in the dashboard's Email Sending logs.
- **Locally** there is no binding: the dev server prints each email (with its link) to the console. A deployed build without the binding **refuses** to send (the messages stay queued and are logged as failing), so one-time links never land in production logs.
- Delivery takes up to a minute (the outbox task's schedule).
- Templates: plain, short, the platform's name (`NUXT_MAIL_APP_NAME`, default "Angder", D213: account emails are the platform's, never a cafe's), one link; no tracking pixels. English only (D45).

## Telegram

The bot sends reports and (from 8.1d) alerts to the chats connected on **Admin → Telegram** (D112). Telegram calls our webhook, `POST /api/webhooks/telegram`, which checks the secret header before reading anything.

**Setting up an environment** (the owner, on their own machine; the token is never pasted into a chat or a file in the repository):

1. In Telegram, talk to **@BotFather**: `/newbot`, choose a name (e.g. "NUK Cafe") and a username ending in `bot` (e.g. `NukCafeBot`). It answers with the **token**. `/setjoingroups` → Enable (so it can join the staff group); `/setprivacy` → Enable (it only sees commands in groups).
2. Make a webhook secret: 48 random characters, e.g. `node -e "console.log(require('crypto').randomBytes(36).toString('base64url'))"`.
3. Set all three on the Worker as secrets: `wrangler secret put NUXT_TELEGRAM_BOT_TOKEN`, `… NUXT_TELEGRAM_WEBHOOK_SECRET` and `… NUXT_TELEGRAM_BOT_USERNAME` (the name without `@`, e.g. `nuk_cafe_bot`; not secret, but a secret survives every deploy, while a plain variable set in the dashboard is replaced by the deploy's, and the same name as both a variable in `nuxt.config.ts` and a secret makes the deploy fail). Staging: `@nuk_cafe_bot`, set by the owner on 2026-09-30.
4. Point the webhook at the site, once (and again if the address or the secret changes):
   `curl -s "https://api.telegram.org/bot<TOKEN>/setWebhook" -d url=https://<site>/api/webhooks/telegram -d secret_token=<SECRET> -d 'allowed_updates=["message","my_chat_member","channel_post"]'`
   Telegram answers `{"ok":true,…}`. `…/getWebhookInfo` shows the last error, if any.
   `channel_post` lets cafes connect their Telegram channel (Marketing → Channels, D164). A webhook set before it is fixed by itself: making a channel code adds `channel_post` with the same address and secret (a warning "could not check the webhook for channel posts" in Workers Logs means it couldn't: run the command above).
   On Windows, PowerShell mangles the quotes `curl.exe` gets; this asks for the token and the secret without showing them (staging was set up this way):
   ```powershell
   $t = Read-Host 'Bot token' -AsSecureString; $s = Read-Host 'Webhook secret' -AsSecureString
   $token = [Net.NetworkCredential]::new('', $t).Password; $secret = [Net.NetworkCredential]::new('', $s).Password
   $body = @{ url = 'https://<site>/api/webhooks/telegram'; secret_token = $secret; allowed_updates = @('message', 'my_chat_member', 'channel_post') } | ConvertTo-Json
   Invoke-RestMethod -Method Post -ContentType 'application/json' -Uri "https://api.telegram.org/bot$token/setWebhook" -Body $body
   Invoke-RestMethod "https://api.telegram.org/bot$token/getWebhookInfo" | Select-Object -ExpandProperty result
   Remove-Variable token, secret, t, s
   ```
   Cloudflare never shows a secret again: if the webhook secret wasn't kept, make a new one and set it on the Worker and here. A 401 or 403 in `last_error_message` means the two differ.
5. Open **Admin → Telegram** and connect your private chat and the staff group.

Locally Telegram can't reach the dev server, so connecting is tested against staging; the server tests use a fake Telegram (grammY's `Api` with its `fetch` replaced).

**Notifications (8.1d, D113):** on the Telegram page, each chat can get **new orders**, **payments** and the **closing summary** (with its CSV as a second message). Orders write `orders.placed` / `orders.paid` outbox events in their own batches; `platform:deliver-outbox` turns them into deliveries (one per chat and order) and sends them at once. `notifications:deliver` (every minute) queues each branch's closing summary 30 minutes after the business day's last opening window ends, or after 04:00 when hours run across it (not on a closed day; skipped if more than 12 hours late, not counting hours the cafe was paused, D319) and sends whatever is due: Telegram's wait is respected, other failures back off 1, 2, 4 … minutes, and after 8 tries a delivery is **Failed** (Retry on the page). The history is kept 90 days (`notifications:purge-deliveries`). A lost answer after Telegram accepted a message can repeat it (Telegram has no idempotency key).

**Customers (D157):** from their order page a customer can ask the same bot to tell them when the order is ready (a one-time `t.me/<bot>?start=o_…` link, Start in their private chat). Mark ready writes `orders.ready`; the message goes right after the counter's answer and is retried by `platform:deliver-outbox`; a catch-up that failed or a worker that stopped is recovered by `notifications:deliver` (one claim with a 2-minute lease, D182; at least once, never exactly once). Nothing to set up beyond the bot itself; the bot's name is what customers see, so pick one that fits every cafe on the platform. At a paused cafe the message goes out too, since the order can be collected (D323). Their chat ids are cleared once the message is sent and the rows deleted after 2 days.

**How it behaves:** connect links work once, for 10 minutes, and only their hash is stored; a group is connected only after an admin of that group added the bot and a portal admin confirmed it. A chat that removed or blocked the bot is marked **Blocked**; a group upgraded to a supergroup keeps working (its new id is followed). A send that fails says why (blocked, Telegram's wait, or refused) and can be tried again with the same idempotency key, so a lost answer never sends twice.

## KHQR

The counter shows a KHQR made for each order (D130), set up on **Admin → Payments → KHQR at the counter**. With the cafe's own Bakong token saved there (D148), the counter also asks the server every 5 seconds whether the QR was paid, and the server asks the **Bakong Open API** (`check_transaction_by_md5`, by the QR text's MD5) with that cafe's token: paid to the cafe's account in the QR's currency and amount, the payment is recorded as the cashier whose screen asked (D131). Without a token, or when Bakong doesn't answer, cashiers confirm by hand as before.

**Recovery (D266, D289):** a Bakong HTTP 429 pauses automatic lookups for that cafe. The counter and the minute recovery task resume after Bakong's wait. In Admin → Payments → KHQR payments to review, look for the resume time, the age of overdue checks and any QRs whose recovery ended without an answer. Once the cause is fixed (a new token, Bakong reachable again), the owner presses **Check again** there: the next runs ask Bakong once more about up to 25 of them (D298). A new review case also reaches the chats with **Server errors and reminders** on Telegram. For an affected order, verify the payment in the bank app before using the counter's manual Confirm. The same Payments section shows any payment that later needs review.

**The server's key, once per environment (the platform team):** each cafe's token is stored sealed (AES-256-GCM) with `NUXT_BAKONG_ENCRYPTION_KEY`, a Worker secret. Without it, Payments says tokens can't be saved yet.

1. Make 32 random bytes, base64, on your own computer: `openssl rand -base64 32` (or in PowerShell: `[Convert]::ToBase64String((1..32 | ForEach-Object { Get-Random -Maximum 256 }) -as [byte[]])`). Don't paste it anywhere else.
2. Set it on the Worker: `npx wrangler secret put NUXT_BAKONG_ENCRYPTION_KEY --name <worker>` (staging: `nuk-cafe-staging`) and paste it when asked; or in the dashboard: Workers → the Worker → Settings → Variables and Secrets → Add → type **Secret**.
3. Keep the key: **changing or losing it makes every saved token unreadable** (Payments and the counter then say the token needs saving again; each cafe pastes its token again). Nothing else is encrypted with it.
4. The old server-wide `NUXT_BAKONG_TOKEN` (before D148) is no longer read: delete it (`npx wrangler secret delete NUXT_BAKONG_TOKEN --name <worker>`) once NUK Cafe's token is saved on Payments.

**Each cafe's token (the cafe's owner):**

1. Get the token from Bakong's developer portal (`api-bakong.nbc.gov.kh`, registered with the cafe's email). It lasts **90 days**.
2. **Admin → Payments → Automatic check with Bakong → Add token**, paste it, **Save token**. It's sealed before it reaches the database and never shown again; the page shows when it expires and who saved it. **Automatic check** says **On**.
3. Press **Test connection**:
   - **Connected**: Bakong answered. Try one real order at the counter (a small one: the money goes to the cafe's own account).
   - **Bakong didn't accept the token**: it was mistyped or has expired: **Replace token**.
   - **The saved token can't be read on this server any more**: the server's key changed: **Replace token** with the same token.
   - **Bakong refused this server**: Bakong reportedly answers only servers in Cambodia in production, and the Worker runs near its database, outside Cambodia ([placement](#worker-placement-d308); scheduled jobs run wherever Cloudflare has capacity). Cashiers confirm by hand meanwhile. The free way around it is a small relay inside Cambodia (a Cloudflare Tunnel to a device at the cafe, on a subdomain of `angder.app`) with `NUXT_BAKONG_API_URL` pointing at it.

**Renewing:** **Replace token** on Payments before the 90 days end. The app reads the expiry date from the token (D132): **Payments** shows it ("Token expires 21 Dec 2026 · 80 days left", amber within 14 days), and Telegram reminds that cafe's chats with **Server errors and reminders** on 14, 7, 3 and 1 days before and on the day; a new token's date replaces the old one by itself. An expired token shows at the counter as "Automatic check unavailable" and on Payments as "Bakong didn't accept the token"; payments are never lost meanwhile, they are confirmed by hand. **Remove token** turns the check off.

## Monitoring

Both environment builds keep Workers Logs enabled and set `observability.redact_query_string: true` (D215). Cloudflare invocation metadata is separate from our logger: query redaction prevents query parameters in its request URL logs/traces, not path tokens or custom log messages. It is prospective; existing logs retain their original contents until retention expires. Verify ingestion with a harmless staging query marker as described in the [Cloudflare plan](../plans/cloudflare-improvements.md#verification-and-rollback). Current sampling is unchanged; measure volume before tuning it.

- **Scheduled job failures** (D150, D221): in Workers Logs under "Scheduled job failed" and in System health; never sent to a cafe (see [Scheduled jobs](#scheduled-jobs)). **Server errors** reach Telegram only for the cafe whose API the request was in; the platform's own routes stay in the logs.
- **Workers Logs** for structured logs (see [security.md → Logging](./security.md#logging-and-privacy)); every error log has the request id.
- `GET /api/health` answers 200 when the Worker can reach D1. The only detail: `database: "over-6-gb"` or `"over-8-gb"` once the database passes that size (D322), for the watchdog. Never the size itself. Each Worker instance reuses its answer, a failure too, for 10 seconds, and requests that arrive together share one check (D327). The reused answer already counts what becomes overdue within those 10 seconds, so a stuck job is reported as early as before.
- **Browser errors (D149).** Search for **"Browser error"** in Workers Logs. Each entry has an allowlisted source, error code and app area, plus the server request ID and the Nuxt build ID when available. Use the build ID to see whether a cluster started after a deploy. This report goes only to Workers Logs; [error tracking](#error-tracking-d331) sends its own.
- **After a deploy**, open tabs of the admin, the counter and the platform console say "A new version of the app is ready" within about 5 minutes (D149); to check it on staging, keep a tab open across a deploy.
- **Server error alerts on Telegram** (step 10.4, D119): Admin → Telegram → Notifications → **Server errors**, per chat. Every unexpected failure (a 500 on `/api/**`) queues an alert with the route, the status and the request id (never the error's text: it stays in Workers Logs, found by the request id); at most one per route and chat every 15 minutes; sent by `notifications:deliver` within a minute. Not covered: a failure the Worker can't answer at all (it never reaches the handler). A failed scheduled task isn't sent to a cafe's chat (D221).
- **Platform alerts** (D223, D224): who is told when production breaks, and what to do: [Alerts](#alerts-d223-d224).

### Error tracking (D331)

With a DSN set, an unexpected error in a page, on the server or in a scheduled job becomes one grouped issue in Sentry: the stack, the app area (`admin`, `counter`, `platform`, `shop`, `table`, `site` or `job:<name>`), the environment, the release and, from the server, the request id. The error's text is not sent: search the request id in Workers Logs. The release is the build ID that "Browser error" lines carry.

The DSN of both environments is set in `nuxt.config.ts`: one Sentry project, where the `environment` tag tells staging from production. Local development and the tests have none, or use a stand-in.

**Setting it up (owner):**

1. In Sentry, create a project for the platform **Nuxt**. In its settings, under **Security & Privacy**, turn on **Prevent Storing of IP Addresses**.
2. Another project later: put its DSN in `sentryDsn` of `STAGING` and `PRODUCTION` in `nuxt.config.ts` and its address in `test/unit/source-maps.test.ts` (a pull request; the DSN is public).
3. For readable stacks, create an **organization auth token** in Sentry. In GitHub → Settings → Environments → `staging`, and the same in `production`, add the secret `SENTRY_AUTH_TOKEN` and the variables `SENTRY_ORG` and `SENTRY_PROJECT`, the two short names in the project's address. Without them the step "Send the source maps to Sentry" says so and does nothing. A failure there never fails a deploy: look at the step when a stack isn't readable.
4. After the deploy, send one test error: open staging's `/sign-in`, press F12, and in the Console run `setTimeout(() => useNuxtApp().$router.push({ name: 'sentry-test' }))`. An issue named `Error` with the environment `staging` appears.

**What the limits don't bound:** one page load sends the same error at most 3 times and 10 in all, one Worker instance 3 and 30. Many visitors, or many instances, each start from zero, so a bad release can use up the month's 5,000 errors. Sentry then refuses the rest; the app doesn't notice.

**Turning it off:** set `NUXT_PUBLIC_SENTRY_DSN` to empty on the Worker (at once), and `sentryDsn` back to `''` so the next deploy keeps it off (its test in `test/unit/source-maps.test.ts` expects the address).

### Independent platform health (D168)

`.github/workflows/platform-health.yml` checks HTTPS health every five minutes from GitHub Actions, independently of the Worker/D1/Telegram alert path (D216). It defaults to `https://angder.app/api/health`; `PLATFORM_HEALTH_URL` can override that address, and `PLATFORM_HEALTH_ENABLED=false` explicitly pauses the job. A manual run can choose staging. The check requires HTTP 200 and JSON `status: ok`, bounds the body to 4 KB and records elapsed time in the run summary. It becomes scheduled only after the workflow reaches main. Select/verify the responsible owner's existing GitHub Actions notification preferences; no new recipient or chat is selected by the workflow. Scheduled runs can be delayed, so this is not an uptime/paging guarantee. Alert delivery is the [watchdog's job](#alerts-d223-d224); the recovery targets are in D229.

**On in production since D221's follow-up (2026-10-27):** both ages; a red run of the health workflow means the database, generation or delivery is stuck. Enable `NUXT_MAINTENANCE_NOTIFICATION_MAX_AGE_SECONDS` after the notification cron is running to detect missing/stale useful generation success (D169), as well as a database outage. Configure `NUXT_MAINTENANCE_DELIVERY_MAX_AGE_SECONDS` separately to detect overdue pending outbox/notification work; generation success alone does not prove delivery. Defaults preserve database-only health. Test total generation failure, dispatcher backlog and database outage before enabling production traffic. The platform's own alerts go to the ops chat ([Alerts](#alerts-d223-d224)); a cafe's Telegram alerts cover only its own requests.

### Alerts (D223, D224)

Q24's alert part, answered by the owner (2026-10-29): the owner alone receives them for now (add a second person to the chat when there is one); a private Telegram group **Angder Ops** with its own small bot, never `@angders_bot` (a leaked ops token can only post alerts); email as the backup; always sent (silence the phone at night: cafes are closed). Nothing here may depend on the repository being public (D224). The recovery time (4 hours) and retention were answered on 2026-10-30 (D229).

| Level | What | Where it comes from | Channel | Look within |
|---|---|---|---|---|
| Critical | Production down: `/api/health` fails (the Worker, D1, stuck jobs or deliveries) | The **watchdog** Worker `angder-watchdog`, every minute (below) | Telegram **Angder Ops**: one DOWN, one RECOVERED | 15–30 minutes in cafe hours |
| Critical | All of Cloudflare down (the watchdog with it) | **cloudflarestatus.com** subscription, sent from outside Cloudflare | Email | When it arrives |
| Warning | Server errors rising while health is OK | Cloudflare **Monitor** (Beta) on production 5xx, when the account's datasets allow it (below) | Email | The same day |
| Warning | Cloudflare has an incident in a product we use | Cloudflare **Incident Alerts** | Email | The same day (nothing of ours to fix: check before debugging) |
| Warning | The database passed 6 GB, or 8 GB (D1 stops taking writes at 10 GB) | The **watchdog**, from `/api/health`: one **DATABASE** message per level, and a line in each weekly message while it lasts (D322) | Telegram | At 6 GB: this week, start the [archive plan](../plans/archive.md). At 8 GB: the same day |
| Warning | Last night's backup (on the 1st, the month's copy too) isn't in the bucket, or the bucket can't be checked | The **watchdog**, from 09:00 Cambodia time: one **BACKUP** message per missed night, one when a copy is there again (D329) | Telegram | The same day ([what to do](#when-the-watchdog-says-backup)) |
| Info | Usage spend crosses a threshold | Cloudflare **Budget alerts** | Email | This week |
| Info | The watchdog is alive | The watchdog's **weekly** message, Mondays 09:00 Cambodia time | Telegram | No Monday message: the watchdog itself is broken |

**The watchdog** (`ops/watchdog`, D224) is a separate Worker with no database, no app code and no public address (it can look into the backup bucket, below), so it keeps running when the app breaks. A Cron Trigger every minute asks one Durable Object to check `https://angder.app/api/health` (HTTP 200 with `{"status":"ok"}`, 10-second timeout). Two failed checks in a row send **DOWN** with the reason (one failure is a blip and says nothing); the first good check after that sends **RECOVERED** with how long it lasted; nothing is sent while nothing changes. A message Telegram doesn't take is sent again a minute later: the state only moves on once the chat has been told. It also says **"Watchdog started"** after every deploy (the delivery test) and sends the weekly message. The Durable Object keeps the up/down state, because cron runs land in different Cloudflare locations and KV could hand the next run an old state. Cost: included in Workers Paid (about 43,000 checks a month against 10 million requests and 1 million Durable Object requests included). It runs on Cloudflare, so a Cloudflare-wide outage silences it: that is the status page subscription's job.

**The GitHub check** ([Platform health](#independent-platform-health-d168)) stays as a free second opinion from outside Cloudflare while the repository is public; a red run only sends GitHub's email. If the repository becomes private (each run would then use paid minutes), pause it: repository variable `PLATFORM_HEALTH_ENABLED` = `false`. GitHub also disables scheduled workflows in a public repository after 60 days without activity: Actions shows a banner; Enable to restart it.

#### Setting it up (owner)

1. **The ops bot and group** (done 2026-10-29, D223): @BotFather → `/newbot`; a private group **Angder Ops** with the bot; the group's chat id from `https://api.telegram.org/bot<TOKEN>/getUpdates`. If the token ever leaks: @BotFather → `/revoke`, then update the GitHub secret and run **Deploy watchdog** again.
2. **Repository secrets** (done): Settings → Secrets and variables → Actions → **Repository secrets** (not an environment's): `OPS_TELEGRAM_BOT_TOKEN`, `OPS_TELEGRAM_CHAT_ID`.
3. **Deploy the watchdog** (done 2026-10-29: "Watchdog started" arrived, the owner confirmed it working): Actions → **Deploy watchdog** → Run workflow (branch `main`) → approve the `production` environment → within about a minute **Angder Ops** gets "Watchdog started: checking angder.app every minute…". That message is the test. Run it again whenever `ops/watchdog` or `ops/backup/src/backup-keys.ts` changes, the secrets change, or you want to re-check delivery; a deploy takes about a minute of GitHub Actions time.
4. **Cloudflare status by email** (done 2026-10-29, owner): `https://www.cloudflarestatus.com` → **Subscribe to updates** → email; choose Workers, D1, R2 and DNS if it asks for components.
5. **Cloudflare alerts** (done 2026-10-29, owner; Observability → Alerts; email destination is your account email):
   - **Platform Notifications → Incident Alerts**: add, filter to Workers, D1, R2 and DNS.
   - **Budget alerts** (Manage Account → Billing → Billable Usage): keep the default one Cloudflare may have created and add one at $25. Budget alerts are daily and informational: they never cap usage.
   - **Monitors** (Beta): **Create a Monitor → Threshold**. If a Workers dataset is listed for the account: production script `nuk-cafe-production`, HTTP status ≥ 500, count over 15 minutes, alert at **10 or more**, email. If no Workers dataset is listed, skip it and record that here; the fallback is a platform-level server-error alert from the app to the ops chat (a code change).

**Check it's alive:** the Monday message. **Its logs:** Workers & Pages → `angder-watchdog` → Observability: one line per minute, **Watchdog: checked** (a warning when a message didn't go through), never the token or the chat id:

| In the line | Meaning |
|---|---|
| `health: 'ok'`, `healthMs: 120` | Production answered healthy in 120 ms; otherwise the reason (`it answered HTTP 503`, `it did not answer within 10 seconds`) |
| `backup: 'found'`, `'missing'` or `'failed'` | What the look for last night's backup found; no value in the minutes it doesn't look |
| No `messages` field (Cloudflare leaves out an empty list) | Nothing to say this minute: the normal line |
| `result: 'sent'` | Telegram took the message |
| `result: 'refused 400: Bad Request: chat not found'` | Wrong chat id (the group became a supergroup: new id from getUpdates) — `401`: wrong token — `403`: the bot was removed from the group. Update the secret, run **Deploy watchdog** |
| `result: 'no answer (TimeoutError)'`, `ms: 10000` | Telegram didn't answer within 10 seconds; it's retried next minute |
| "OPS_TELEGRAM_BOT_TOKEN or OPS_TELEGRAM_CHAT_ID is not set" | The secrets didn't reach it: run **Deploy watchdog** again |

#### Routine checks (owner)

| When | What | Normal |
|---|---|---|
| Every Monday | The **Weekly check** message in Angder Ops (09:00 Cambodia time) | It arrives. **No message by Monday noon:** the watchdog itself is broken: open its Observability and read the newest line |
| Every few months, and after any change to `ops/watchdog` or the secrets | The fire drill below | DOWN, then RECOVERED |
| Monthly | Cloudflare → Manage Account → Billing → **Billable Usage** | Nothing unexpected; the $25 budget alert stays quiet |
| Any time you wonder | Workers & Pages → `angder-watchdog` → **Observability**, newest **Watchdog: checked** line | `secrets: true`, `health: "ok"`, no `messages` |

#### Fire drill: test DOWN and RECOVERED without affecting customers

The drill points only the watchdog at an address that doesn't exist; the site keeps working. About 5 minutes.

1. Cloudflare → Workers & Pages → `angder-watchdog` → **Settings → Variables and Secrets** → `HEALTH_URL` → Edit → `https://angder.app/api/health-drill` → Deploy (a warning that Wrangler manages the Worker is expected).
2. Within 2–3 minutes Angder Ops gets "Watchdog started…" (a setting change is a new version), then one **DOWN** "…2 times in a row…: it answered HTTP 404…" (HTTP 404 is the drill; a real outage reads `HTTP 500`/`503` or `did not answer within 10 seconds`). Then nothing more while it stays "down".
3. Restore from the repository: Actions → **Deploy watchdog** → Run workflow → approve. Within 1–2 minutes: "Watchdog started…" and **RECOVERED** "…after about N minutes".
4. Check `HEALTH_URL` is `https://angder.app/api/health` again.

No DOWN after 5 minutes, several DOWNs, or no RECOVERED: read the Observability lines (table above). Never test by breaking production itself.

#### Changing things later

| To… | Do |
|---|---|
| Re-test delivery | Actions → **Deploy watchdog** → Run → approve: a new "Watchdog started" message |
| Add a second person | Add them to the **Angder Ops** group; nothing else changes |
| Move alerts to another group | Add the bot there, `/start@<bot>` in it, its id from getUpdates → update `OPS_TELEGRAM_CHAT_ID` (repository secret) → **Deploy watchdog** |
| The token leaked | @BotFather → `/revoke` → update `OPS_TELEGRAM_BOT_TOKEN` → **Deploy watchdog** |
| Silence it at night | Mute the group in Telegram (messages still arrive; nothing in the watchdog changes) |
| Make the repository private | Repository variable `PLATFORM_HEALTH_ENABLED` = `false` (stops the GitHub check, which would use paid minutes); the watchdog is unaffected. A **Deploy watchdog** run uses about a minute of the private quota |
| Stop the watchdog for planned maintenance | Workers & Pages → `angder-watchdog` → Settings → Triggers → remove the cron (or expect one DOWN and one RECOVERED); **Deploy watchdog** restores it |
| Change the check or the messages | Edit `ops/watchdog/src/watchdog.ts` (tests in `ops/watchdog/tests`), PR, merge, **Deploy watchdog** |

#### What it costs

Included in Workers Paid; nothing extra (checked against Cloudflare's pricing on 2026-10-29). About 43,200 checks a month use roughly 0.4% of the included Worker requests and CPU, 4% of the included 1 million Durable Object requests, under 2% of their included duration, and under 1% of the included log events (20 million a month; from 1 December 2026, logs are counted in GB: 50 GB included, the watchdog writes about 0.1 GB). The included amounts are shared with the app's Workers; the app itself uses no Durable Objects. Calls to Telegram and to the site are not billed.

#### Where everything lives

| What | Where |
|---|---|
| The check and its messages | `ops/watchdog/src/watchdog.ts` (`runCheck`, the report) |
| The cron handler, the Durable Object, the log line | `ops/watchdog/src/index.ts` |
| Name, schedule, health address, bindings | `ops/watchdog/wrangler.jsonc` (Worker `angder-watchdog`, cron `* * * * *`, Durable Object `Watchdog` named `production`, R2 bucket `angder-backups`) |
| Tests | `ops/watchdog/tests/watchdog.test.ts` (unit project); `pnpm typecheck` runs `tsc -p ops/watchdog` |
| Deploy | `.github/workflows/watchdog.yml` (by hand, `production` environment; deploys, then `wrangler secret bulk`) |
| Secrets | GitHub repository secrets `OPS_TELEGRAM_BOT_TOKEN`, `OPS_TELEGRAM_CHAT_ID` → copied to the Worker's secrets by each deploy |
| The free outside check | `.github/workflows/platform-health.yml` (email only) |
| Why it's built this way | [D223](../decisions.md#d223-platform-alerts-one-down-and-one-recovered-message-to-a-private-ops-chat-2026-10-29), [D224](../decisions.md#d224-the-alarm-is-a-watchdog-worker-not-a-github-schedule-2026-10-29) |

#### When the watchdog says BACKUP

Once a day, from 09:00 Cambodia time, the watchdog looks whether last night's `daily/` file is in `angder-backups` and isn't empty (D329). It asks for the file's size only: its code never reads, writes or deletes one. The backup and the watchdog take the file's name from the same place, `ops/backup/src/backup-keys.ts`.

From 09:00 on the 1st of a month until it has an answer, it looks for that month's `monthly/` file too, on its own: either copy can be there without the other. Its messages start with **MONTHLY** and mean the same, once per month. Once told, it keeps looking until the month's copy is there.

| Message | Meaning | Do |
|---|---|---|
| **BACKUP MISSING**, **MONTHLY BACKUP MISSING** | The night's or the month's copy isn't there. One message per missed night, or month | Was there an **Angder backup FAILED** message? Follow [its steps](#when-angder-backup-failed-arrives). No message at all: the backup never started. Look at Workers & Pages → Workflows → `angder-backup`, then run **Deploy backup**, which also takes a copy now. A backup that is still retrying can also arrive later in the day |
| **BACKUP NOT CHECKED**, **MONTHLY BACKUP NOT CHECKED** | Five looks in a row failed, so it doesn't know. It keeps trying every minute | Check the [status page](https://www.cloudflarestatus.com) for R2, then that the bucket still exists |
| **BACKUP OK**, **MONTHLY BACKUP OK** | A new copy arrived after one of the messages above | Nothing |

It proves that a file is there, not that it can be restored: that is the [restore drill](backup-restore-drill.md).

#### When an alert arrives

1. **Is it real?** Open `https://angder.app/api/health`. `{"status":"ok"}` with a RECOVERED message soon after: a blip; note it.
2. **Is it Cloudflare?** Check `https://www.cloudflarestatus.com`. A Cloudflare incident: wait and tell cafes if it lasts; nothing to deploy.
3. **Was there a deploy just before?** Roll back: Cloudflare dashboard → Workers & Pages → `nuk-cafe-production` → **Deployments** → the three-dot menu on the previous version → **Rollback** (or `wrangler rollback`). Migrations are expand-only, so the previous Worker works with the current database. Then find the cause on staging.
4. **Otherwise,** Workers Logs (`nuk-cafe-production`) around the alert's time: errors carry a request id; "Scheduled job failed" and System health show stuck jobs.
5. **Data looks wrong or lost:** stop and follow [Backups and restore](#backups-and-restore) (a restore rewinds the whole database: decide the moment first).
6. Afterwards, write one line in progress (what happened, how long, what changed) so the next alert is easier.

### Public image delivery (D218)

`GET /media/<key>` serves only the existing public JPEG/PNG/WebP key shapes, including legacy keys. Workers use `public-menu-images-v1` with a one-hour edge TTL; responses retain the one-year immutable browser policy because edits create new object keys. Private photo sources stay on the authorized, no-store API. No bucket is made public and no paid image service is enabled.

`X-Media-Cache: HIT` means a cached representation was returned without NuxtHub's R2 body/metadata reads. `MISS` means the successful image was returned and a cache write scheduled; the write may fail or the entry be evicted. `BYPASS` marks eligible requests without a usable cache or cacheable response. Query, conditional, range, authorization and non-GET requests bypass without this diagnostic. Cookies do not fragment deliberately public images; keys include the complete origin and tenant path. Only content metadata is stored; Nitro applies the current security headers and request id on every request. Warnings report read/write cache unavailability without recording URLs or credentials.

After staging deployment, request the exact same existing public image twice without a browser's local cache, waiting for the first write to finish. Record body hashes, ETag, `X-Media-Cache`, response security headers and distinct request ids. Inspect `cf-ray` to distinguish data centers; a miss at another location is normal. Repeat for a second cafe and a new replacement key, then probe an invented missing key and `/media/t/<tenant>/source/<key>`: no positive cache entry or public/immutable error lifetime. Unit fixtures prove logic; Node e2e bypasses the Workers cache, and neither substitutes for this deployed read-back.

This is a per-data-center cache without tiered caching, in the data center where the Worker runs: with [placement](#worker-placement-d308) that is near the database, so a photo the browser doesn't already hold travels from there, cached or not. It saves R2 work on hits, not Worker invocations, and makes no capacity or latency guarantee. Deleting R2 does not revoke existing browser downloads; an old edge copy may last one hour. For an urgent public-image withdrawal, remove its menu references and use Cloudflare's supported URL purge if available for the deployed cache; do not claim that a local `cache.delete` purges every data center. Roll back the feature commit through the normal release process to return reads to NuxtHub; do not publish private buckets as a workaround. See [the plan](../plans/cloudflare-improvements.md#step-4-public-image-edge-delivery-d218) and [evidence](../progress.md#cloudflare-public-image-delivery-d218-2026-10-27).

### Account browser verification (D217)

Deployed staging/production builds enable `humanCheck` and their own public sitekey. Each existing Worker holds `NUXT_HUMAN_CHECK_SECRET` as a private binding; never copy it into vars, CI logs, source or chat. `NUXT_HUMAN_CHECK_ENABLED` and `NUXT_PUBLIC_HUMAN_CHECK_ENABLED` must agree. Local/e2e defaults off; test keys/fixtures are not accepted as a production bypass. The backend validates the exact hostname from `NUXT_PUBLIC_SITE_URL`, never a client-provided host allowlist.

Only password sign-in, sign-up, reset-email requests, verification-email resends and making a new guest at Place order (action `guest`, D321) require a token. A failed/blocked/expired browser challenge can be retried or cancelled without losing input. A missing key or unavailable Siteverify fails closed; submit again to generate a new single-use token. Do not retry a token-bearing auth write automatically. A returning guest's order, 2FA, OAuth, callbacks, health and polling are unchallenged. Per-address limits still apply and can affect a shared Wi-Fi connection; challenge verification is not a capacity guarantee.

While Turnstile can't be reached, a new customer can't order without an account: a returning guest and a signed-in customer still can, and the page sends the others to the counter. Verify real challenge success, a first guest order included, and token replay rejection on deployed staging before production release. Binding-name read-back only confirms configuration. Roll back feature code through the normal release process if needed; restoring matching client/server configuration is preferable to leaving one side enabled. Bot Fight Mode remains off (D214). See [D217 evidence](../progress.md#cloudflare-account-bot-protection-d217-2026-10-27).

### Browser performance and usage (D216)

Use the existing Cloudflare Web Analytics automatic installation; do not add a second manual beacon. Public menu documents permit only the official beacon file/version path, and collection stays at same-origin `/cdn-cgi/rum`. Direct account/workspace/order pages retain the restrictive CSP. Token entry documents (`/table/**`, `/reset-password`, `/verify-email`) use `no-store, no-transform` to prevent automatic injection; `strict-origin` referrers omit prior paths. These are document controls, not an SPA route firewall: an already loaded beacon can still observe subsequent SPA paths. Never put secrets or PII into analytics dimensions; review future internal navigation to token-bearing routes.

The live free analytics rule was narrowed from `*` to `/c/*`, but a rule read-back alone did not prove HTML exclusion. Verify both the beacon and response headers after deployment. See the [dated baseline](../reviews/cloudflare-monitoring-baseline-2026-10-26.md) for actual observations, sampling semantics, SQL examples, budget limits and rollout checks. Keep Worker logging sampling unchanged until measured volume justifies tuning it. Early RUM samples are not a capacity or mobile performance verdict.


## Platform facts

Verified behavior of the stack that the rest of the standard relies on. Re-check when upgrading NuxtHub, Better Auth or Wrangler.

| Fact | Consequence |
|---|---|
| In `nuxt.config.ts`, `@nuxthub/core` must come **before** `@nuxtjs/better-auth` in `modules` | Better Auth then generates its tables into NuxtHub's schema and migrations |
| Better Auth on Workers needs `NUXT_BETTER_AUTH_SECRET` and `NUXT_PUBLIC_SITE_URL` | Set both in every deployed environment |
| NuxtHub KV lacks the atomic operations Better Auth's secondary storage needs | Sessions and auth rate limits stay in the database (`rateLimit.storage: 'database'`) |
| Workers builds **don't** apply D1 migrations | CI applies them as its own step before deploying ([Deploys](#deploys)) |
| D1 **always enforces foreign keys** | Every `ON DELETE` is chosen on purpose: `restrict` for referenced records, `cascade` only for private children |
| D1 has **no interactive transactions**; a `batch` is atomic, but a conditional `UPDATE` matching no row does **not** fail it | Multi-statement writes are one batch with explicit guard statements ([architecture.md → Atomic writes](./architecture.md#atomic-writes)) |
| D1 refuses a statement with **more than 100 bound parameters** ("too many SQL variables"); local SQLite allows 32,766 | Growing lists are split into several statements; the test database enforces the limit (D62) |
| Local D1 (workerd, wrangler's platform proxy) refuses **SQL text over 100,000 bytes** (`SQLITE_TOOBIG`) and doesn't count bound values toward it (a 2.1 MB bound value passed); measured 2026-11-10 | Large values are bound, never written into SQL text; a shop layout writes each floor (≤ 64 KB) by its own statement (D273). Production's figures: re-check the D1 limits page, and on staging |
| An R2 upload and a D1 write can't share a transaction | Uploads start `temporary` and are attached by a later write; orphans are cleaned by a task |
| D1 has per-database size and throughput limits | Check query plans and rows read before adding caches; index every filter used by a list |
| Drizzle-kit quoted the JSON expression in `outbox_messages_order_idx` as malformed column names (D168) | `0038_delivery_reliability` uses inspected SQL `json_extract(payload, '$.orderId')`; retain the expression in the snapshot and verify future generated SQL before applying |
| libsql loads its native binary through a computed `require()` that Nitro's tracer can't follow | A `compiled` hook in `nuxt.config.ts` copies it into node builds (local and e2e); see D46 |
| A production build (`NODE_ENV=production`) refuses to serve auth without `NUXT_PUBLIC_SITE_URL` | Set it for every built server, including local smoke runs of `.output` |
| Local dev uses libsql; the server tests use in-memory libsql built from the migrations | The batch guards are proven on libsql; staging (step 2.2) proves them on D1 |

Sources: [NuxtHub database](https://hub.nuxt.com/docs/database), [NuxtHub migrations](https://hub.nuxt.com/docs/database/migrations), [Nuxt Better Auth + NuxtHub](https://better-auth.nuxt.dev/integrations/nuxthub), [D1 foreign keys](https://developers.cloudflare.com/d1/sql-api/foreign-keys/), [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/).
