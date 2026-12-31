# Known limitations

> Living list (D296): limits of the current app that are known and accepted for now. Remove an item when it no longer holds.


- Our own API's rate limits are Workers bindings, counted per client address (D121), or per account for signed-in requests (D321, D325). A busy cafe's shared Wi-Fi is one address, so the limits are generous. Numbers and the rules at Cloudflare's edge: [security → Request protection](server/security.md#request-protection).
- A cafe's menu page (`/c/<slug>`) is cached for 60 s per Worker instance (D122): sold-out marks, the open state and menu edits can show up to a minute late there; checkout always reads the current menu. Every link to the page gets the same render, whatever its query (D321): the page reads `?item`, `?promo`, `?src` and `?explore` in the browser.
- The database holds at most 10 GB, about 2 million orders; after that D1 takes no more. System health and the ops chat warn at 6 and 8 GB (D322). Moving old orders out is [planned](plans/archive.md), not built.
- A promotion's results read every line it ever sold: slow after a year of a busy promotion ([load test](reviews/load-test-2026-12-25.md), problem 6).
- Uploads: abandoned or replaced images stay as `temporary` assets for up to 24 hours, then `media:purge-temporary` (hourly) deletes them and their R2 objects.
- The dependency audit ignores one advisory by id (owner, D54) without a patched version: `braces` GHSA-vfj7-8cjw-p6xm (2026-10-03, the build's file globbing only, not in the built server); `node-forge`'s was removed on 2026-10-31 (1.4.2 fixes it). Remove an exemption in `pnpm-workspace.yaml` once its package is patched. `tinypool` and `sharp` are forced to their patched versions by overrides (their parents pin the vulnerable ones).
- Backups: D1 Time Travel covers the database only (30 days on Workers Paid); R2 images aren't rolled back by a restore. Menu photos are copied nightly and kept about two months (D330), from its first deploy. Nightly encrypted copies of the database go to an R2 bucket (D225), once the owner has set it up; for now in the production account, so they don't survive losing that account; their restore isn't drilled yet.
- A 409 (someone else saved first) keeps the form open. Menu items, add-on groups and their add-ons, categories, availability rules, promotions and Branch settings offer Reload that keeps this person's changes on top of the newer version part by part (D153). Only Cafe profile's Reload keeps all of the input on top (D72). No value-by-value merge UI.
- A new menu item is made once after a lost reply while its form is open (D151). If the tab closes before the retry and the draft is restored, the save can make a second item: check the list first.
- Unsaved-changes comparison treats `1` and `'1'` as different and array order as meaningful (see docs/reference/forms.md).
- List filters in the URL support strings and numbers only, and one URL-synced list per page (`syncUrl: false` for others). See docs/reference/data-fetching.md.
- Data freshness: another device's change shows up only when the user returns to the tab or navigates (no push from the backend). No per-query opt-out yet. Polling only on live screens: the counter queue (D102) and a customer's order in progress (D114); pushes are planned ([plans/live-updates.md](plans/live-updates.md)).
