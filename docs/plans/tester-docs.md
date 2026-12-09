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

Pages go from simple to detailed (2026-12-05, owner's request: testers couldn't picture a concept from the text alone, nor tell what `TENANT-R1` meant). Model: Diátaxis (explanation before reference) and progressive disclosure.

1. **In one sentence** (`::tip`): the idea in one line.
2. **Picture it**: a Mermaid diagram (status changes as `stateDiagram-v2`, hand-offs between people or systems as `sequenceDiagram`, structures as `flowchart`), a real-world comparison or a worked example table.
3. **See it in the app** or **Flow** (`::steps`): steps to follow on staging while reading, each with **Do** and **You should see**.
4. Reference: who can do what, rules, **Test cases**, open questions.

Writing rules:

- Plain words. Screen labels exactly as the app shows them (the sidebar groups: **Menu → Menu items**, **Cafe → Branches**, **Admin → Staff**). No code names (`awaiting_payment`, permission keys); a status code only as a hint in brackets, `(403)`. Role names are the app's: Admin, Manager, Staff, super admin. Example addresses (`/c/nuk`), never `<placeholders>`. Test cafes are **Cafe A** and **Cafe B**; branch names (Riverside) are only branches.
- A checklist ("why doesn't my item show?") is `::steps`, not a flowchart: Mermaid fans each "no" sideways and the text shrinks. Keep diagrams narrow (`flowchart LR` for a short chain), without cross-links, which tangle the layout. Look at every diagram rendered before committing.
- A card's icon must be one the app already names (the root icon scan doesn't read Markdown; a content test checks).

Every page: front matter (`title`, `description`, `status`, `verifiedOn`, `verifiedCommit`, `sources`). Rules are ``| rule | `AREA-R1` |`` and tests ``| setup | do | expected | `AREA-T1` |``: the **label** is the last cell, as code so it never wraps (the content test reads it there). Prefixes are plain words: CAFE, ROLE, ORDER, ITEM, LIBRARY, BRANCH, TABLE, STAFF, PROMO, PAYMENT, TELEGRAM, REPORT, CUSTOMER, EXPLORE, STUDIO, ASSISTANT, SECURITY, PLATFORM, REQUEST, SHARED, SALE, PROFILE, SETUP, SAMPLE, SHIFT. A message quoted in a test is copied from the code.

When a commit changes one of a page's `sources` (not a decision, plan, current-state or progress), the content test fails until the page is read against it and edited again: fix what moved and update `verifiedOn` and `verifiedCommit` (D295 follow-up). List the screens and server files a page describes as sources, so a change to them is noticed: an area page must name at least one screen (a feature folder such as `app/features/staff/`, or the screen files when the folder is shared with other pages).

Diagrams: a `mermaid` code block is drawn by `tester-docs/app/components/DocsPre.vue` (Mermaid 12, `securityLevel: 'strict'`, loaded on demand, redrawn on colour mode change), handed to `ContentRenderer` as `pre` on the docs page only. A diagram that fails to parse shows a warning above its text.

## Steps

1. **Decision, layer, guards, pilot (this PR):** D295, the layer and its tests, the e2e test; Start here, Cafes and branches, Roles and permissions, Order to payment. **Then the team reviews the format on staging.**
2. **Remaining areas** (under **Areas**), done: Menu items (with sold out), Menu libraries (categories, options, add-ons, availability), Branches and tables (hours, pausing online orders, tables and QR codes), Staff, Promotions, Payments and KHQR, Telegram and channels, Reports, Customer site and Explore, Shop designer (Studio), Assistant, Account security, Platform console and cafe requests. One PR, at the owner's request.
3. **Behaviour every feature shares**, done: [Shared behaviours](../../tester-docs/content/4.shared-behaviours.md): changed by someone else (409), retries and idempotency, two-cafe isolation, permission refusals (403 and 404), session transitions, network loss, phone layout, light and dark.
4. **Keeping it current**, done: AGENTS.md's completion rule names the tester page beside the assistant's help page.

After the owner reviews the business rules on staging, a page's `status` becomes `reviewed`. New screens get their tester page with the code (step 4's rule).

## System walkthrough expansion

_2026-12-09. The owner approved starting the system walkthrough. It serves testers, new readers and interviews using the existing staging docs. Use fictional cafe data in examples and captures._

1. **Connect the app.** Add entry points on [Start here](../../tester-docs/content/index.md), [System overview](../../tester-docs/content/0.system-overview.md), [From cafe setup to first sale](../../tester-docs/content/2.journeys/2.from-cafe-setup-to-first-sale.md), and [Interview demo](../../tester-docs/content/5.interview-demo.md). Correct the menu item example in Shared behaviours and preserve its case ID. The overview explains workspaces and handoffs. The journey links exact rules and test cases for the actions. The demo shows a short path through the same material.
2. **Set the feature detail standard.** The draft extends [Menu items](../../tester-docs/content/3.areas/01.menu-items.md) and [Shared behaviours](../../tester-docs/content/4.shared-behaviours.md) with cross-tab updates, sign-out, URL state, photo handling and recovery. [Cafe profile](../../tester-docs/content/3.areas/14.cafe-profile.md) covers the square logo crop and profile-specific Reload behaviour.
3. **Cover cafe operations.** Drafted [Overview and sample data](../../tester-docs/content/3.areas/15.overview-and-sample-data.md) and [Run a counter shift](../../tester-docs/content/2.journeys/3.run-a-counter-shift.md). The first-sale journey, branch setup, checkout, payment and report pages now link their day-to-day handoffs and recovery choices.
4. **Cover specialist flows.** Deepen account and staff lifecycle, platform operations and support, Telegram, Studio, Explore and Assistant.
5. **Verify and hand over.** Track the page and evidence for each route or shared behaviour. Rehearse on staging with assigned test accounts and record what ran. Owner review still controls whether a page becomes reviewed.

## Open questions

- The assistant's instructions name "the NUK Cafe admin portal" in every cafe (`server/features/assistant/assistant.prompt.ts`). Product name, or a hardcoded cafe name? Recorded on the Assistant page.
- The admin's Platform support help says each page a visitor opened is in the cafe's "audit history", which the admin doesn't show. Recorded on the Platform console page.
- A branch can't be archived or removed in the app, though its data has an archived state. How a cafe closes a location is an owner decision; the pages say so (TENANT-R4) instead of guessing.

- Show `docs/qa` (the QA standard and templates) inside `/docs` from its own files? Their relative links would need rewriting; until then the pages link to them on GitHub.
- When staging moves behind Access, nothing changes here: `/docs` is on the same domain.
