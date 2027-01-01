# Backup restore drill (D225)

The owner runs this to prove that a nightly backup can be read and restored. **It needs explicit owner approval first:** it downloads and decrypts real customer data and creates a database in the production account. Until a run passes, backups count as **not proven** ([current state](../current-state.md#waiting-on-the-owner)).

Prepared 2026-12-03 without production access. Everything below that says *verified locally* ran in a container against a local D1 (Wrangler 4.141.0 / miniflare) with synthetic data. Nothing touched Cloudflare. Items marked **check on the drill** could not be checked without the account.

## What a backup is

| | |
|---|---|
| **What** | One SQL dump of production's whole D1 database (`D1_DATABASE_ID` in `ops/backup/wrangler.jsonc`), made by D1's export API: every table (schema and rows), the `d1_migrations` history, indexes, `sqlite_sequence`. D1 leaves out its own `_cf_*` tables. |
| **Not included** | Menu photos (copied separately, [below](#menu-photos-d330)), Worker secrets and variables, KV, Cloudflare settings. See [findings](#findings) F3 and F4. |
| **Made by** | The `angder-backup` Worker's Workflow (`ops/backup/src/index.ts`), every night at 03:17 Cambodia time: export (polling) → download → encrypt → upload, all in one step. Unencrypted data stays in the Worker's memory and is never stored. |
| **Encrypted** | With [age](https://age-encryption.org) (`age-encryption` 0.3.1, X25519) for every public key in `BACKUP_AGE_RECIPIENTS`. The Worker has only the public keys, so it can't read a backup. Only the owner's private key (`angder-backup-key.txt`) can. age authenticates the data: a changed or cut-off file fails to decrypt. |
| **Stored** | R2 bucket `angder-backups`, through its S3 address, in the **production account** for now: `daily/angder-<YYYY-MM-DD>.sql.age` every night, and `monthly/angder-<YYYY-MM>.sql.age` on the 1st (Cambodia's date). A copy is never overwritten (`If-None-Match: *`). |
| **Kept** | Bucket lock rules keep `daily/` 30 days and `monthly/` 365 days. Lifecycle rules delete them 31 and 366 days after upload. These are dashboard settings, not code: **check on the drill** (step 1). |
| **Reported** | 🔴 *Angder backup FAILED* on any failed night. 🟢 *Angder backups are running* every Monday, and *Angder backup stored* after **Deploy backup**. Both 🟢 messages include the encrypted size. A message proves that a file was stored. It doesn't prove that the file can be restored. |
| **Limit** | The dump is held in memory: above 40 MB the run fails and asks for a streamed upload. |

## What was verified locally (2026-12-03)

| Check | Result |
|---|---|
| Backup Worker unit tests (`ops/backup/tests`) | 39 passed (33 existing, 6 new for the reordering) |
| Local D1 built from all 70 migrations (`0000`–`0069`) and filled with synthetic rows: 52 of 74 app tables through a generic FK-aware filler, plus 25 orders with lines, KHQR charges and payments. The values were awkward on purpose: Khmer text, quotes, newlines, `;` and `--` inside strings, NULLs, blobs, 13-digit integers | 293 rows in 58 tables (294 with `sqlite_sequence`) |
| `wrangler d1 export --local` (the same dump code shape as D1's export) | 256 KB, 507 statements |
| Encrypted with the Worker's own `encryptDump` for **two** throwaway keys, decrypted with the `age` CLI (v1.x, the owner's tool) | Both keys give a byte-identical dump (SHA-256 equal). A third key: refused. |
| **The dump loaded as-is into a fresh local D1** | **Fails:** `no such table: main.user`. The failed import left no tables (rolled back). [F1](#findings) |
| Reordered with `ops/backup/restore/order-dump.mjs`, then loaded | Passes. 210 schema objects identical; every table's row count and SHA-256 over all rows (with SQLite types) identical; `quick_check` ok; `foreign_key_check` empty; per-table counts from the generated `.counts.sql` equal on both databases |
| A tampered file (one byte changed) and a cut-off file | `age` exits 1 on both, **but leaves 196,608 bytes of partial plaintext** in the `-o` file. [F2](#findings) |
| `PRAGMA integrity_check` on local D1 | `not authorized` (`quick_check` and `foreign_key_check` work). The old runbook used it. |

**Not exercised:** the real Workflow engine, D1's remote export API, R2, the lock and lifecycle rules, Telegram, a remote `wrangler d1 execute --file` import, production's data and size, D1's export of a production-sized database. Cloudflare's documentation couldn't be reached from the session, so the D1 limits above come from local emulation only.

## Prerequisites (owner)

Names only. Never paste a key or token into chat, an issue, CI or this repository.

- **Owner approval** recorded in the drill's pull request before starting (date, which night's file).
- **The age private key** `angder-backup-key.txt`, from the password manager or the offline copy (setup step 4 in [operations](operations.md#setting-it-up)). If the spare key exists, try it too: it proves the spare works.
- **Cloudflare login** to the **production account** with two-step sign-in. It is used for the dashboard download and for Wrangler. Use your own `wrangler login` session on your machine. Do **not** use `CLOUDFLARE_API_TOKEN` or the backup Worker's tokens (`BACKUP_*`, `D1_EXPORT_TOKEN`): those stay in GitHub/Worker secrets.
- **A trusted computer** with full-disk encryption, `age` (`age --version`), Node 24 and pnpm, a checkout of `main` with `pnpm install` done, and about 3× the backup size free on disk.
- **A working folder outside the repository**, so no SQL can be committed by accident, e.g. `~/angder-drill-<date>`. Every command below runs in that folder with the repository's own Wrangler binary. That way, no Wrangler config or Nitro deploy redirect in the repository can point a command at the app's databases.

```sh
export REPO=~/code/nuk-cafe-admin                     # your checkout
export DRILL=~/angder-drill-$(date +%Y-%m-%d) && mkdir -m 700 "$DRILL" && cd "$DRILL"
wr() { "$REPO/node_modules/.bin/wrangler" "$@"; }    # the repository's Wrangler (4.141.0), run here
```

## The drill

Expected total: **45–75 minutes**, mostly reading and recording. The machine steps take minutes for a database of a few MB. Note the start and end time of every step: they become the RTO evidence (D229: back within 4 hours).

### 1. Choose the file and check the bucket (5 min)

1. Dashboard (production account) → R2 → `angder-backups` → `daily/`. Choose **last night's** object. Write down its key, size and upload time. Is a `daily/` object there for each of the last 30 nights? Are monthly objects there since setup? Record any gap.
2. **Settings:** confirm the two **bucket lock rules** (`daily/` 30 days, `monthly/` 365 days) and the two **lifecycle rules** (31 and 366 days). Record what you see.
3. Optional proof of the lock: on a `daily/` object younger than 30 days, try **Delete**. It must be refused. Do not try this on the only copy if you are unsure: the refusal is the expected outcome.

### 2. Download and decrypt (5 min)

```sh
# Download the object into $DRILL (dashboard → object → Download), then:
shasum -a 256 angder-<date>.sql.age | tee encrypted.sha256
age -d -i /path/to/angder-backup-key.txt -o angder.sql angder-<date>.sql.age \
  && echo DECRYPT_OK || { echo DECRYPT_FAILED; rm -f angder.sql; }
```

- **Pass:** `DECRYPT_OK`. Then `head -c 200 angder.sql` shows `PRAGMA defer_foreign_keys=TRUE;` and a `CREATE TABLE`.
- **On failure, stop.** `age` writes the parts it could check before it fails, so the `rm` above removes that partial file ([F2](#findings)). *no identity matched* → wrong key: try the spare or the offline copy. *failed to decrypt and authenticate* → the file is damaged or cut off: download it again, or try the night before.
- Never `age -d … | head` or pipe into an import: it hides a failed authentication.

### 3. Order the dump for D1 (1 min)

```sh
node "$REPO/ops/backup/restore/order-dump.mjs" "$DRILL/angder.sql" "$DRILL/angder.restore.sql"
```

This prints the statement and table counts and writes `angder.restore.sql` and `angder.restore.sql.counts.sql`. It only moves statements: it never adds, drops or changes one, and it refuses a cut-off file. If it reports a foreign-key cycle, stop and record it: a new migration needs a manual order.

### 4. Restore locally: the baseline (5 min, no Cloudflare)

A local D1 restore of the same file is the baseline for step 5. It is the same snapshot, so production's live counts don't need to be compared.

```sh
cat > wrangler.jsonc <<'EOF'
{ "name": "angder-drill", "compatibility_date": "2025-07-15",
  "d1_databases": [{ "binding": "LOCAL", "database_name": "angder-drill-local", "database_id": "00000000-0000-0000-0000-000000000000" }] }
EOF
wr d1 execute LOCAL --local --file angder.restore.sql -y
wr d1 execute LOCAL --local --command "$(cat angder.restore.sql.counts.sql)" --json > counts-local.json
```

**Pass:** the import ends without an error and `counts-local.json` lists every table. `--local` only writes under `$DRILL/.wrangler`.

### 5. Restore into an isolated D1 database (15–30 min)

**Never** name `DB`, `nuk-cafe-production`, `nuk-cafe-staging` or a database id from `nuxt.config.ts`. The drill database is new and is deleted in step 7.

```sh
wr d1 create angder-restore-drill-$(date +%Y%m%d)        # note the printed database id
wr d1 info angder-restore-drill-<yyyymmdd>               # the id must NOT be 755fb73c-… (production) or 33752107-… (staging)
wr d1 execute angder-restore-drill-<yyyymmdd> --remote --file angder.restore.sql   # time this
```

- The new database has no binding: no Worker, scheduled job, email, Telegram or bank integration can reach it. Don't add one.
- If the import fails, record the exact error. Check on the drill: does remote D1 accept the reordered file (local D1 did), including `DELETE FROM sqlite_sequence`, `ANALYZE sqlite_schema` and `sqlite_stat1` rows? If only the `sqlite_stat1`/`ANALYZE` lines are refused, remove them (they are query-planner statistics, not data) and run the import again into a **new** drill database.
- If you load the original `angder.sql` instead, it is expected to fail with `no such table` ([F1](#findings)).

### 6. Check: what counts as a pass (10–20 min)

```sh
DB=angder-restore-drill-<yyyymmdd>
wr d1 execute $DB --remote --command "PRAGMA quick_check; PRAGMA foreign_key_check;" --json
wr d1 execute $DB --remote --command "$(cat angder.restore.sql.counts.sql)" --json > counts-remote.json
node -e "const r=f=>require(f).map(x=>x.results[0]);const a=r('$DRILL/counts-local.json'),b=r('$DRILL/counts-remote.json');console.log('tables',a.length,'rows',a.reduce((s,x)=>s+x.row_count,0),'MATCH',JSON.stringify(a)===JSON.stringify(b))"
wr d1 execute $DB --remote --command "SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 1;
  SELECT tenant_id, count(*) AS orders, sum(total_minor) AS total_minor, max(placed_at) AS newest_placed_at FROM orders GROUP BY tenant_id;
  SELECT tenant_id, method, count(*) AS payments, sum(amount_minor) AS amount_minor FROM counter_payments GROUP BY tenant_id, method;
  SELECT tenant_id, count(*) AS charges, sum(amount) AS amount FROM khqr_charges GROUP BY tenant_id;
  SELECT count(*) AS orders_without_lines FROM orders o WHERE NOT EXISTS (SELECT 1 FROM order_lines l WHERE l.tenant_id = o.tenant_id AND l.order_id = o.id);" --json
```

Run the last command against the local baseline too: the same command with `LOCAL --local` in place of `$DB --remote`.

**The drill passes only if all of these hold:**

1. Step 2 printed `DECRYPT_OK`, with the owner's main key (and the spare, if there is one).
2. Step 5's import finished without an error.
3. `quick_check` is `ok` and `foreign_key_check` returns no rows.
4. `MATCH true`: every table's row count in the isolated database equals the local baseline.
5. The money totals per tenant (orders, counter payments by method, KHQR charges) are the same remotely and locally. `orders_without_lines` is the same in both (expected 0).
6. The newest migration equals the newest file in `server/db/migrations/sqlite/` at the time of that night's deploy. The newest `placed_at` is within about a day of the backup's night, given the cafes' hours.
7. Plausibility from the owner's knowledge: the number of cafes, users and orders looks right for that night. This is a judgment call: write it down as one.

Anything else is a **fail**. Record it and don't call backups working.

### 7. Record, then clean up (5–10 min)

Add to that pull request, with a short entry in `docs/progress.md` linking it (no customer data, no keys): date, approver, object key, encrypted size, `encrypted.sha256`, export night, drill database id, each pass item's result, each step's duration, the total time from download to step 6, and anything that failed or surprised you. Then:

```sh
wr d1 delete angder-restore-drill-<yyyymmdd>            # answer the prompt; check that it's gone in the dashboard
rm -P angder.sql angder.restore.sql angder-*.sql.age 2>/dev/null || shred -u angder.sql angder.restore.sql angder-*.sql.age
rm -rf "$DRILL"                                          # local baseline and counts files too
```

Also empty the download folder and the trash if the browser saved a copy. Put the private key back where it lives. Don't leave it in `$DRILL` or Downloads.

The drill never goes live. In a real recovery, the restored database first needs [the steps before it goes live](operations.md#before-a-restored-database-goes-live).

## Menu photos (D330)

The nightly run copies the photo bucket into `photos/<YYYY-MM>/` ([how](operations.md#menu-photos-d330)). `ops/backup/restore/restore-photos.mjs` copies one month's folder back into a bucket you name. It needs the same **owner approval** as the rest of the drill: the folder holds the cafes' private originals.

It only counts unless `--apply` is given, never replaces a file the target already has, and refuses the live production bucket without `--into-live-production`. Tested with fake storage and with Wrangler's local R2, **never with a real bucket**.

1. **Choose the month** of the database copy you restore: `daily/angder-2026-12-20.sql.age` goes with `photos/2026-12/`. That folder has every photo that was live that night, also those deleted later. Without a database restore, take this month's folder, or last month's if this month's first night failed. Don't use a folder whose 1st is more than 62 days ago: its first copies are already deleted.
2. **A new bucket for the drill** (production account): R2 → Create bucket → `angder-photo-drill`. No public access.
3. **Two temporary R2 keys** (R2 → Manage API tokens), each for one bucket and one day: **Object Read only** on `angder-backups`, and **Object Read & Write** on `angder-photo-drill`. A key for the drill bucket alone can't touch the live one, whatever is typed.
4. **Count, then copy** (on the trusted computer). `read -rs` keeps the secrets out of the shell's history:

```sh
cd "$REPO"
export BACKUP_R2_ENDPOINT=https://<account id>.r2.cloudflarestorage.com RESTORE_R2_ENDPOINT=https://<account id>.r2.cloudflarestorage.com
export BACKUP_R2_ACCESS_KEY_ID=<read key id> RESTORE_R2_ACCESS_KEY_ID=<drill key id>
read -rs BACKUP_R2_SECRET_ACCESS_KEY && export BACKUP_R2_SECRET_ACCESS_KEY
read -rs RESTORE_R2_SECRET_ACCESS_KEY && export RESTORE_R2_SECRET_ACCESS_KEY
node ops/backup/restore/restore-photos.mjs --month <YYYY-MM> --to angder-photo-drill           # counts, writes nothing
node ops/backup/restore/restore-photos.mjs --month <YYYY-MM> --to angder-photo-drill --apply   # copies
node ops/backup/restore/restore-photos.mjs --month <YYYY-MM> --to angder-photo-drill           # again: "Would copy: 0"
```

After a failure, run it again: it continues with what is missing.

**Pass:** the first count equals the ops chat's last number for that folder (or is a little higher, with the nights since); the last line says `Would copy: 0` and no line says `ANOTHER size`; five photos opened from the drill bucket in the dashboard look right, one of them under `source/`; and with a restored database, the files its `media_assets` rows name are there:

```sh
wr d1 execute $DB --remote --command "SELECT object_key FROM media_assets WHERE state = 'attached' ORDER BY random() LIMIT 10;"
```

**Clean up:** delete both keys, empty and delete `angder-photo-drill`, close the terminal.

**In a real recovery** (separately approved): copy into a **new** bucket, check it as above, then set `PRODUCTION.r2Bucket` in `nuxt.config.ts`, the bucket in `scripts/check-release.mjs` and `r2_buckets` in `ops/backup/wrangler.jsonc` (and `LIVE_PHOTO_BUCKET`) to it and deploy. If the live bucket still exists and only lost photos, `--to nuk-cafe-production-media --into-live-production` adds the missing ones and replaces nothing. A photo no record uses any more then stays in the bucket: the hourly cleanup only knows files that have a record.

## Findings

Evidence from the local run on 2026-12-03. Each finding needs the owner's decision or confirmation on the drill. Nothing in production was changed.

| # | Finding | Evidence | Status |
|---|---|---|---|
| **F1** | **The restore in the old runbook would fail.** D1's dump writes each table's `CREATE` and rows in creation order (`account` before `user`), and the indexes after all rows. D1 always enforces foreign keys: a row whose parent table doesn't exist yet fails (`no such table: main.user`), and a composite reference whose parent unique index isn't created yet fails (`foreign key mismatch`). `defer_foreign_keys` doesn't cover either. The existing synthetic test used one table without foreign keys, so it missed this. | Local round trip above. miniflare's `dumpSql` mirrors D1's (it keeps D1's insert-size statistics). | **Fix proposed (separate commit):** `ops/backup/restore/order-dump.mjs` + `src/restore-order.ts` with tests that fail when either ordering rule is removed. Remote D1 import: **check on the drill.** |
| **F2** | `age -d -o` leaves the authenticated part of a damaged file on disk when it fails. An import of that file could look like a smaller, "successful" backup. | A tampered file: exit 1 and 196,608 bytes written. | Runbook gates on the exit code and deletes the partial file. No code change. |
| **F3** | **A restored database needs production's app secrets to be fully usable.** Better Auth 1.7.16 encrypts each two-step (TOTP) secret and backup codes with `NUXT_BETTER_AUTH_SECRET`. Cafes' Bakong tokens are sealed with `NUXT_BAKONG_ENCRYPTION_KEY`. Table QR links are made with `NUXT_QR_SECRET`. [Operations](operations.md#production-step-82-d211) says that production's secrets are "generated on the owner's machine", and only the Bakong key is said to be kept in a password manager. If the account or the Worker is lost, the data comes back, but two-step users are locked out, Bakong tokens must be entered again, and with a new `NUXT_QR_SECRET` the table links shown in admin fail until each table gets a **New QR** ([rotation](operations.md#table-qr-key-rotation-d91)), which retires its printed code. Printed codes of active tables keep working until then: a scan compares the hash that comes back with the database (corrected 2026-12-22). | `better-auth/dist/plugins/two-factor/index.mjs` (`symmetricEncrypt` with `secretConfig`); operations → Configuration. | **Owner decision:** keep these three secrets with the age key (password manager + offline), or accept the loss. |
| F4 | R2 images weren't backed up. A restore keeps `media_assets` rows that point at objects that may no longer exist. | Operations → Backups ("re-uploadable"). | **Changed by D330:** copied every night into `photos/<YYYY-MM>/`. Not proven until [the photo steps](#menu-photos-d330) pass with real copies. |
| F5 | The bucket and its lock rules are in the production account. An administrator of that account (or someone who takes over the login) can remove the locks and the backups. | D225 follow-up (owner, 2026-10-29). | Accepted for now. The separate account remains the plan. |
| F6 | Nothing checks that a stored copy can be restored. The 🟢 messages report storage only. A backup can be stored every night and still not restore (F1 is such a case). | `successText` in `ops/backup/src/backup.ts`. | Mitigation: this drill yearly and after schema-shaping changes (a new FK cycle, a virtual table). Automating it is a possible later step, not proposed now. |
| F7 | Key custody depends on one person: one owner key, an optional spare. `BACKUP_AGE_RECIPIENTS` can be changed by anyone with admin rights on the repository's secrets. New backups would then be encrypted for a different key without anyone noticing until a restore. | Setup step 4/6. | Step 2 decrypts with the owner's own key, which proves the recipient. Owner decision: make a spare key and keep it apart. |
| F8 | D1 would refuse an export with a virtual table (FTS5). There is none today. | miniflare `dumpSql`: "cannot export databases with Virtual Tables". | Note for future migrations. |
| F9 | Minor: `backup.ts` mentions "the local end-to-end check" for `CLOUDFLARE_API_URL`/`TELEGRAM_API_URL`. No such check exists in the repository. | `grep CLOUDFLARE_API_URL`: one hit only. | Comment only. Left as is. |
