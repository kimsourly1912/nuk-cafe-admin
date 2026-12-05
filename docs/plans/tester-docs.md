# Tester docs plan (D295)

_2026-12-04. Owner decisions: the docs are for the internal test team, detailed enough to test edge cases; in the app at `/docs` (not a separate site), on staging and local only, never production; English only; staging may stay public until the owner sets up Cloudflare Access (D244's checklist); the pilot journey is order to payment._

## Where it lives

```text
nuxt.config.ts
  $development / $production (e2e) / $env.staging ── extends ──► tester-docs/   (never $env.prod)
tester-docs/
  nuxt.config.ts        @nuxt/content, /docs ssr: false, Content's own SQLite file
  content.config.ts     collection `docs`: content/**/*.md at /docs/**, schema.ts
  schema.ts             status, verifiedOn, verifiedCommit, sources (Valibot)
  app/layouts/docs.vue  header, search, navigation (Nuxt UI content components)
  app/pages/docs/[...slug].vue   one page, its trust line, table of contents, previous/next
  content/              the pages; numbered folders and files set the order
  tests/                build.test.ts (per environment), content.test.ts (front matter, links, IDs)
test/e2e/tester-docs.test.ts     the pages under the real CSP
```

Request flow: `/docs/**` renders in the browser; Nuxt Content loads `/__nuxt_content/docs/sql_dump.txt` (a static asset on Cloudflare) into WebAssembly SQLite and answers navigation, page and search queries there. No session, no cafe, no API of ours.

## Page format

Pages go from simple to detailed (2026-12-05, owner's request: testers couldn't picture a concept from the text alone). Top of the page, to understand: **In one sentence** (a `::tip`), **Picture it** (a real-world comparison, `::card-group` cards, a concrete example table). Then, to try it: **See it in the app** or **Flow** as `::steps`, each step with **Do** and **You should see** (or who acts and what each screen shows), so the tester follows it on staging while reading. Then the reference below, unchanged. Nuxt UI's prose components only; a card's icon must be one the app already names (the root icon scan doesn't read Markdown; a content test checks). Piloted on Cafes and branches, Order to payment and Start here; the other pages move to it after the owner reviews the pilot.

Every page: front matter (`title`, `description`, `status`, `verifiedOn`, `verifiedCommit`, `sources`), then as applicable: who can do what, flow, rules (`| AREA-R1 | … |`), states, cases (`| AREA-E1 | setup | do | expected |`, with the exact messages), open questions (owner decisions still open: never guessed). A message quoted in a case is copied from the code; example values (branch "Riverside", order "042") replace placeholders.

## Steps

1. **Decision, layer, guards, pilot (this PR):** D295, the layer and its tests, the e2e test; Start here, Cafes and branches, Roles and permissions, Order to payment. **Then the team reviews the format on staging.**
2. **Remaining areas** (under **Areas**), done: Menu items (with sold out), Menu libraries (categories, options, add-ons, availability), Branches and tables (hours, pausing online orders, tables and QR codes), Staff, Promotions, Payments and KHQR, Telegram and channels, Reports, Customer site and Explore, Shop designer (Studio), Assistant, Account security, Platform console and cafe requests. One PR, at the owner's request.
3. **Behaviour every feature shares**, done: [Shared behaviours](../../tester-docs/content/4.shared-behaviours.md): changed by someone else (409), retries and idempotency, two-cafe isolation, permission refusals (403 and 404), session transitions, network loss, phone layout, light and dark.
4. **Keeping it current**, done: AGENTS.md's completion rule names the tester page beside the assistant's help page.

After the owner reviews the business rules on staging, a page's `status` becomes `reviewed`. New screens get their tester page with the code (step 4's rule).

## Open questions

- The assistant's instructions name "the NUK Cafe admin portal" in every cafe (`server/features/assistant/assistant.prompt.ts`). Product name, or a hardcoded cafe name? Recorded on the Assistant page.
- The admin's Platform support help says each page a visitor opened is in the cafe's "audit history", which the admin doesn't show. Recorded on the Platform console page.
- A branch can't be archived or removed in the app, though its data has an archived state. How a cafe closes a location is an owner decision; the pages say so (TENANT-R4) instead of guessing.

- Show `docs/qa` (the QA standard and templates) inside `/docs` from its own files? Their relative links would need rewriting; until then the pages link to them on GitHub.
- When staging moves behind Access, nothing changes here: `/docs` is on the same domain.
