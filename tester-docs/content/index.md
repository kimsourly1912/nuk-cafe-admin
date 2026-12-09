---
title: Start here
description: Understand NUK Cafe, follow a staging journey, rehearse the interview demo or find feature test cases.
status: draft
verifiedOn: 2026-12-09
verifiedCommit: acaad3d
sources:
  - nuxt.config.ts
  - server/features/assistant/help/sample-data.md
  - server/features/assistant/help/staff.md
  - app/utils/navigation.ts
  - docs/qa/README.md
  - docs/qa/STANDARD.md
  - D94
  - D295
---

::tip
**In one sentence** · These pages explain how NUK Cafe works, show you how to demonstrate it, and give testers the steps and results to check. They are available on staging and for local development.
::

## Choose where to start

::card-group
  :::card{title="Understand the system" icon="i-lucide-layers" to="/docs/system-overview"}
  See how the four workspaces fit together and follow one order from cafe setup to reporting.
  :::

  :::card{title="Test a feature" icon="i-lucide-shield" to="/docs#read-these-first"}
  Find the concepts, feature pages and shared rules. Start with the examples below.
  :::

  :::card{title="Run the interview demo" icon="i-lucide-coffee" to="/docs/interview-demo"}
  Follow the five-minute staging script with one order and a two-editor example.
  :::
::

## The app in one picture

One web app serves four groups of people. Each group has its own part of the app, at its own address.

```mermaid
flowchart LR
  customer["Customer"] --> site["Customer site<br>/c/nuk<br>browse the menu, order, pay"]
  owner["Cafe owner (Admin)"] --> admin["Admin<br>/c/nuk/admin<br>menu, branches, staff, reports"]
  staff["Staff and managers"] --> counter["Counter<br>/c/nuk/counter<br>take payments, prepare orders"]
  team["Platform team"] --> console["Platform console<br>/platform<br>create cafes, manage accounts"]
```

A customer's order on the customer site appears at the counter of that branch.

| Part | Who uses it | Address on staging |
|---|---|---|
| Customer site | Customers who order food and drinks | `https://staging.angder.app/c/nuk` |
| Admin | A cafe's owners (shown as **Admin**) | `https://staging.angder.app/c/nuk/admin` |
| Counter | A cafe's staff, managers and owners at a branch | `https://staging.angder.app/c/nuk/counter` |
| Platform console | The platform team (super admins) | `https://staging.angder.app/platform` |

`nuk` is the cafe's short name in the address. Your test cafe has its own: use it instead. Account pages such as sign-in, sign-up and **Your cafes** (`/cafes`) belong to no cafe.

## Read these first

::card-group
  :::card{title="Cafes and branches" icon="i-lucide-store" to="/docs/concepts/cafes-and-branches"}
  What a cafe is, what a branch is, and what they share. Every other page uses these words.
  :::

  :::card{title="Roles and permissions" icon="i-lucide-shield" to="/docs/concepts/roles-and-permissions"}
  Who can do what: Admin, Manager, Staff, customers and the platform team.
  :::

  :::card{title="Order to payment" icon="i-lucide-coffee" to="/docs/journeys/order-to-payment"}
  The main journey of the app: from a customer's order to the payment and pickup.
  :::

  :::card{title="Shared behaviours" icon="i-lucide-layers" to="/docs/shared-behaviours"}
  What every screen does the same way. Test it on every new screen.
  :::
::

## Get ready to test

::steps
### Use staging, never production

| Where | Address | Use it for |
|---|---|---|
| Staging | `https://staging.angder.app` | All testing. It has its own data, files and email sender ("Angder (staging)"). |
| Production | `https://angder.app` | Real cafes. **Never test here.** |

Staging has some things production doesn't: **Sample data** in the admin, the Explore page and the shop designer's surroundings. Don't report them as "missing in production".

Staging gets the newest version each time the developers finish a change. If the app says **A new version of the app is ready**, reload before you continue.

### Get your accounts

- **Ask the owner** for a staging account: an admin of a test cafe, or a platform team account if you test the console.
- **Staff and managers:** as an admin, add them in **Admin → Staff**. Copy the temporary password it shows once. The person must choose a new password the first time they sign in.
- **Customers:** sign up on the customer site, or order without an account (a guest gives only a first name).
- Use made-up names and test email addresses you control. Never use a real customer's details.

::warning
Never write a password in an issue, a screenshot or these pages. Keep them in your password manager.
::

### Load test data

See [Overview and sample data](/docs/areas/overview-and-sample-data) for setup steps, interrupted loads, and what the reset removes.

In your test cafe's admin, open **Admin → Sample data** (marked **Test**):

- **Load sample menu**: Small (12 items), Standard (40) or Large (150), including drafts, archived and sold-out items.
- **Load hours and tables**: Mon–Fri 7:00 AM – 9:00 PM, Sat–Sun 8:00 AM – 10:00 PM, and 12 tables with QR codes.
- **Reset menu data**: deletes every menu record and uploaded image. Type **RESET** to confirm. Staff and branch settings are kept.

Use your own test cafe for tests that change data. When several testers share one cafe, they change each other's results.
::

## How to read a page

Every page goes from simple to detailed. Read the top to understand, then keep the app open beside the page:

::steps{level="4"}
#### Understand

**In one sentence** (the green box) and **Picture it**: what the feature is, with a diagram or an example.

#### Try it

**See it in the app** or **Flow**: numbered steps to follow on staging. Each says what to do and what you should see.

#### Test it

**Rules** and **Test cases**: the exact behaviour to check. Each has a label.
::

At the top of every page, two lines say how far you can trust it:

- **Draft** means a developer wrote the rules from the code, and the owner hasn't confirmed them yet. **Reviewed** means the owner confirmed them.
- **Checked against the code on …** gives the date (and the code version) when the page was last compared with the app. A feature changed after that date may differ. Report the difference.

## Labels: CAFE-R4, ORDER-T1

Every rule and every test case has a short **label** in the last column of its table. It's a name for that one line, so everybody talks about the same thing.

| Example | Part of the label | Means |
|---|---|---|
| `CAFE`-R4 | The word | The area of the app: `CAFE` is cafes and branches, `ORDER` is orders |
| CAFE-`R4` | `R` and a number | A **rule**: something that must always be true. `CAFE-R4`: a cafe has at most 10 branches. |
| ORDER-`T1` | `T` and a number | A **test**: a setup, what to do, and the exact result to expect |

Write the label in your bug report, for example "Fails `ORDER-T1`". Then the developer knows exactly what you expected, without guessing.

::note
**Some tests say "call the API directly"** (the API is how the screens talk to our server). These tests skip the screen on purpose, to prove the **server** refuses even when the button is hidden. Ask a developer to show you how the first time: in the browser's developer tools, you copy a request the screen made and send it again with a change.
::

Some pages also have **Open questions**: behaviour the owner hasn't decided yet. Don't report it as a bug. Ask.

## When the app doesn't match a page

::steps{level="4"}
#### Check the date

Look at the page's **Checked against the code on …** date. If the feature changed since, the page may be out of date: say so in your report.

#### Write it down the usual way

Follow the [QA standard](https://github.com/kimsourly1912/nuk-cafe-admin/blob/main/docs/qa/STANDARD.md) and its [issue template](https://github.com/kimsourly1912/nuk-cafe-admin/blob/main/docs/qa/_templates/ISSUE.md).

#### Name the label

Write which rule or test failed, for example "Fails `ORDER-T1`".

#### Add evidence

The address, the account's role, the cafe, the time, and a screenshot or recording.
::

::note
A message from the app is part of the expected result. When a test quotes a message, a different message is a finding too.
::
