---
title: Overview
description: The whole app on one page. Who uses which part, what each part does, how these pages are organised, and where to start for a tour, testing or the engineering view.
status: draft
verifiedOn: 2026-12-25
verifiedCommit: '057f3c7b'
sources:
  - nuxt.config.ts
  - app/utils/navigation.ts
  - docs/server/architecture.md
  - docs/plans/app-docs.md
  - D295
---

::tip
**In one sentence:** Angder is a cafe ordering platform: customers order from a cafe's menu or a table's QR code, staff take the payment and make it at the counter, owners run their cafe in the admin, and the platform team looks after the cafes.
::

These pages describe **every screen and behaviour of the app in detail**, so you can understand it without opening it. They exist only on staging and on a developer's computer, never in production.

## The app in one picture

One web app serves four groups of people. Each group has its own part of the app, at its own address.

```mermaid
flowchart LR
  customer["Customer"] --> site["Customer site<br>/c/nuk<br>browse, order, track"]
  owner["Cafe owner (Admin)"] --> admin["Admin<br>/c/nuk/admin<br>menu, branches, staff, reports"]
  staff["Staff and managers"] --> counter["Counter<br>/c/nuk/counter<br>take payments, make orders"]
  team["Platform team"] --> console["Platform console<br>/platform<br>cafes, accounts, requests"]
```

A customer's order on the customer site appears at the counter of that branch; the owner sees it in the reports.

| Part | Who uses it | Address on staging | Screens |
|---|---|---|---|
| Customer site | Customers who order food and drinks | `https://staging.angder.app/c/nuk` | [6 screens](/docs/screens/customer-site/menu) |
| Counter | A cafe's staff, managers and owners at a branch | `https://staging.angder.app/c/nuk/counter` | [6 screens](/docs/screens/counter/queue) |
| Admin | A cafe's owners (shown as **Admin**) | `https://staging.angder.app/c/nuk/admin` | [19 screens](/docs/screens/admin/overview) |
| Platform console | The platform team (super admins) | `https://staging.angder.app/platform` | [7 screens](/docs/screens/platform/overview) |
| Accounts | Everyone: sign-up, sign-in, Your cafes | `https://staging.angder.app/sign-in` | [6 screens](/docs/screens/accounts/sign-in-and-passwords) |

`nuk` is the cafe's short name in the address. Your test cafe has its own: use it instead.

## How these pages are organised

From simple to deep. Read as far as you need. Each section is a tab at the top of the page (on a phone, in the menu), and the column on the left lists that section's pages.

| Section | What it holds | For |
|---|---|---|
| **Concepts** | What a cafe, a branch, a role and the menu libraries are | Everyone |
| **Journeys** | Work that crosses people and screens, step by step | Everyone |
| **Screens** | One page per screen: everything you can do there, how, and what you see | Everyone; testers read to the end |
| **Behaviours** | What every screen does the same way: lists, forms, tabs, sessions, images… | Everyone |
| **How it's built** | Architecture, data model, security, concurrency, decisions | Engineers |
| **Start**: this Overview, **Demo script** and **Testing** | The whole app on one page; a guided tour; how to test and report | Everyone; demos; testers |

Every screen page has the same shape: **In one sentence**, where it is and who uses it, a **screen map**, **Everything you can do**, the flows, **When it goes wrong**, the behaviours it **Uses**, then its **Rules** and **Test cases**.

## Start here

::card-group
  :::card{title="Roles and permissions" icon="i-lucide-shield" to="/docs/concepts/roles-and-permissions"}
  Who can do what: Admin, Manager, Staff, customers and the platform team.
  :::

  :::card{title="Order to payment" icon="i-lucide-coffee" to="/docs/journeys/order-to-payment"}
  The main journey: from a customer's order to the payment and pickup.
  :::

  :::card{title="Menu items" icon="i-lucide-layout-grid" to="/docs/screens/admin/menu-items"}
  The fullest screen page: every control of the admin's busiest screen.
  :::

  :::card{title="Lists" icon="i-lucide-layers" to="/docs/behaviours/lists"}
  How every list keeps its search, filters and page in the address.
  :::

  :::card{title="The system at a glance" icon="i-lucide-boxes" to="/docs/how-its-built/system-at-a-glance"}
  For engineers: what it's made of and why.
  :::

  :::card{title="Demo script" icon="i-lucide-presentation" to="/docs/demo-script"}
  A 5-minute tour and a 15-minute deep dive.
  :::

  :::card{title="Testing" icon="i-lucide-list-checks" to="/docs/testing"}
  Accounts, test data, labels and how to report.
  :::
::

## How far to trust a page

At the top of every page, two lines say how far you can trust it:

- **Draft** means a developer wrote it from the code, and the owner hasn't confirmed the rules yet. **Reviewed** means the owner confirmed them.
- **Checked against the code on …** gives the date (and the code version) when the page was last compared with the app. When a screen's code changes, a check makes the developers read its page again.
