---
title: Start here
description: What the app is, where to test it, how to get accounts and data, and how to read and report against these pages.
status: draft
verifiedOn: 2026-12-04
verifiedCommit: 6fbdc5f
sources:
  - nuxt.config.ts
  - server/features/assistant/help/sample-data.md
  - server/features/assistant/help/staff.md
  - docs/qa/README.md
  - docs/qa/STANDARD.md
  - D94
  - D295
---

These pages are for the team that tests the app. They explain **how the app is supposed to work**, so you can check that it does, including the unusual cases. They exist only on staging and on a developer's computer. Production never has them.

## The app in one minute

One web app serves four groups of people. Each has its own part of the app, at its own address:

| Part | Who uses it | Address on staging |
|---|---|---|
| Customer site | Customers who order food and drinks | `https://staging.angder.app/c/<cafe>` |
| Admin | A cafe's owners (shown as **Admin**) | `https://staging.angder.app/c/<cafe>/admin` |
| Counter | A cafe's staff, managers and owners at a branch | `https://staging.angder.app/c/<cafe>/counter` |
| Platform console | The platform team (super admins) | `https://staging.angder.app/platform` |

`<cafe>` is the cafe's short name in the address (its slug), for example `/c/nuk`. Account pages such as sign-in, sign-up and **Your cafes** (`/cafes`) belong to no cafe.

Read [Cafes and branches](/docs/concepts/cafes-and-branches) and [Roles and permissions](/docs/concepts/roles-and-permissions) first. Every other page uses those words. [Shared behaviours](/docs/shared-behaviours) lists what every screen does the same way (changed by someone else, two cafes, refusals, phones): test it on every new screen.

## Where to test

| Environment | Address | Use it for |
|---|---|---|
| Staging | `https://staging.angder.app` | All testing. Its own database, files and email sender ("Angder (staging)"). |
| Production | `https://angder.app` | Real cafes. **Never test here.** |

Staging has things production doesn't: **Sample data** in the admin, the Explore page and the shop designer's surroundings. Don't report "missing in production" for those.

Staging is a new deploy after every merge to `main`. A page may change while you test: if the app says **A new version of the app is ready**, reload before you continue.

## Accounts

- **Ask the owner** for a staging account: an admin of a test cafe, or a platform team account if you test the console.
- **Staff and managers:** as an admin, add them in **Admin → Staff**. Copy the temporary password it shows once. The person must choose a new password at their first sign-in.
- **Customers:** sign up on the customer site, or order without an account (a guest gives only a first name).
- Use made-up names and test email addresses you control. Never use a real customer's details.
- **Never write a password in an issue, a screenshot or these docs.** Keep them in your password manager.

## Test data

In a test cafe's admin, **Sample data** (marked **Test**) can:

- **Load sample menu**: Small (12 items), Standard (40) or Large (150), including drafts, archived and sold-out items.
- **Load hours and tables**: Mon–Fri 7:00 AM – 9:00 PM, Sat–Sun 8:00 AM – 10:00 PM, and 12 tables with QR codes.
- **Reset menu data**: deletes every menu record and uploaded image. Type **RESET** to confirm. Staff and branch settings are kept.

Use your own test cafe for tests that change data. Several testers working on one cafe change each other's results.

## How to read a page

Every page starts with a **trust line**:

- **Draft** means the rules were written from the code and not yet confirmed by the owner. **Reviewed** means the owner confirmed them.
- **Checked against the code on … at commit …** says when the page was last compared with the app. A feature changed after that date may differ. Report the difference.

Pages go from simple to detailed. Read the top to understand, then keep the app open beside the page:

::steps{level="4"}
#### Understand

**In one sentence** (the green box) and **Picture it**: what the feature is, with an example.

#### Try it

**See it in the app** or **Flow**: numbered steps to follow on staging. Each says what to do and what you should see.

#### Test it

**Rules** and **Test cases**: the exact behaviour to check, with IDs to name in a report.
::

The parts, as pages use them:

| Part | What it tells you |
|---|---|
| In one sentence | The idea in one line. Start here. |
| Picture it | An example or comparison that makes the idea concrete. |
| Who can do what | Which roles may use the feature. Anyone else must be refused. |
| See it in the app, Flow | The normal path, step by step, with what you should see after each step. |
| Rules | Numbered business rules, for example `ORDER-R3`. A rule is what must always be true. |
| States | The statuses a record moves through, and which moves are allowed. |
| Cases | Numbered test cases, for example `ORDER-T12`: the setup, what you do and the exact expected result. |
| Open questions | Behaviour the owner hasn't decided yet. Don't report it as a bug. Ask. |

## When the app doesn't match a page

1. Check the page's date and commit. If the feature changed since, the page may be out of date: say so in your report.
2. Write the finding as the QA process describes, from the [QA standard](https://github.com/kimsourly1912/nuk-cafe-admin/blob/main/docs/qa/STANDARD.md) and its [issue template](https://github.com/kimsourly1912/nuk-cafe-admin/blob/main/docs/qa/_templates/ISSUE.md).
3. **Name the rule or case ID** you tested (for example "Fails `ORDER-T7`"). Then the fixer knows exactly what was expected.
4. Add evidence: the address, the account's role, the cafe, the time, and a screenshot or recording.

A message from the app is part of the expected result. When a case quotes a message, a different message is a finding too.
