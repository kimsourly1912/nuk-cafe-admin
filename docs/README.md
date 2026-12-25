# Documentation navigation

Start with [AGENTS.md](../AGENTS.md), classify the task, then read the relevant sections. This index and every ordinary Markdown link are navigation, not automatic imports or a request to read all linked files. Search headings before opening large pages:

```bash
rg -n '^#{1,3} ' docs/reference/forms.md
sed -n '267,289p' docs/reference/forms.md
rg -n '^### D(135|140|141):' docs/decisions.md
```

Use the returned line numbers and stop at the next heading at the same level. For a decision, stop at the next `### D…` heading, including its lower-level subsections. Expand context when an affected rule references a dependency, not because the document has more links.

## Task-specific rules

| Work | First relevant documents | Expand for |
|---|---|---|
| Feature audit | [Audit tracker](audit-tracker.md) and open PRs | Scenario history, rechecks and recording evidence |
| UI copy/button | [UI](reference/ui.md): typography, actions, accessibility; [review checklist](reference/ui-review-checklist.md) affected items | Layout changes: page patterns and responsive rules |
| Responsive UI | [Responsive layout](reference/responsive-layout.md), [page patterns](reference/page-patterns.md), UI, review checklist | [UI standardization plan](plans/ui-standardization.md) for rollout/owner decisions; shell section if touched |
| Forms | [Forms](reference/forms.md), UI §17, [CRUD](guides/crud.md) | Mutations/errors, schema mapping and verification in [feature standard](feature-standard.md) |
| Queries/writes | [Data fetching](reference/data-fetching.md), [mutations](reference/mutations.md), [errors](reference/errors.md), CRUD | Relevant helpers and server domain invariants if the API changes |
| App boundaries | [App architecture](guides/app-architecture.md) | [Feature public APIs](reference/features.md), reference index, domain plan |
| Server | [Server index](server/README.md), [architecture](server/architecture.md), [security](server/security.md) route checklist | Affected [data-model](server/data-model.md) domain; operations for side effects/jobs |
| Auth/tenant isolation | Security identity/roles/sessions/request protection; [auth](reference/auth.md), [shell](guides/app-shell.md) | [App behavior](reference/app-behavior.md) session contract; [multi-tenant](plans/multi-tenant.md) for boundary changes |
| Security layers, daily budgets, abuse, running cost | [Security architecture](security-architecture.md) (proposal) | [Security](server/security.md) rules in force; [Cloudflare improvements](plans/cloudflare-improvements.md) owner checklist |
| Database/payment | Data-model domain, architecture versions/batches/idempotency, security permissions | [Operations](server/operations.md) migrations/configuration, [KHQR](plans/khqr.md), domain plan |
| Deploy/operations | Operations environments/configuration/deploys/backups/monitoring | [Release check](plans/release-check.md), progress environment notes and open questions |
| New feature | [Feature standard](feature-standard.md), applicable standards and domain plan | [Blueprint](plans/system-blueprint.md) journeys; the feature standard's UI design rule (no mockup round by default, D245) |
| QA | [QA folder](qa/README.md): [standard](qa/STANDARD.md), [retest queue](qa/RETEST-QUEUE.md), templates; area [Studio builder](qa/studio-builder/README.md); the testers' pages at `/docs` (`tester-docs/content`, [plan](plans/tester-docs.md), D295) | [Retest queue](qa/RETEST-QUEUE.md); [shop designer plan](plans/shop-designer.md), [Studio builder plan](plans/studio-builder.md), D278 |
| Explaining a flow (`/docs` pages) | [Flow docs standard](guides/flow-docs.md), its reference example [Table QR](../tester-docs/content/3.screens/2.customer-site/2.table-qr.md) | [Tester docs plan](plans/tester-docs.md) front matter and labels; [app docs plan](plans/app-docs.md) |
| Tests | [Development](guides/development.md) commands/checks/tests | [Verification](guides/verification.md) "How to verify" for affected harness/flake; reference edge-case tables |
| Shared helper | [Reference index](reference/README.md) Pages/API table or [catalog](guides/project-map.md#shared-building-blocks-root-auto-imported) | Only the helper's owning section in ui-helpers/app-behavior/etc. |

The five guides preserve former root instructions: project identity/resource/catalog map, app feature boundaries, CRUD recipes, authentication/shell, and development/checks/conventions. They are mandatory for tasks in their scope, retrieved by section. The sixth, [verification](guides/verification.md), holds the evidence labels and test pitfalls (D296). The seventh, [flow docs](guides/flow-docs.md), is how a `/docs` page explains a flow exactly as the code runs it (D302). API signatures and behavior live in the existing reference pages; update the owning page and affected guide summary together.

## Authority and history

- **Always required:** root security, tenant, permission, data-integrity, session and architecture invariants; verification and documentation maintenance rules.
- **Task-specific:** current feature standard and reference/server pages; extracted guide rules; accepted domain-plan requirements. `[Open]`, `[Proposed]` and deferred plan items do not authorize behavior. New screens follow the feature standard's UI design rule: no mockup round by default (D245).
- **Historical/on demand:** completed phases, old implementation evidence and decision context. A plan can contain both current domain rules and completed steps. Check current status before resuming it.

Read [current-state navigation](current-state.md) only for resumption/planning, then the [plans index](plans/README.md) and the relevant progress entry. Owner decisions still open are in [open questions](open-questions.md); accepted gaps in [known limitations](known-limitations.md). Search [decision index](decision-index.md) by ID/domain, read that entry and follow-ups when changing a pattern. D1–D5 describe a replaced stack; D39/D43/D71/D95/D135/D140/D141 explain subsequent changes. Earlier dates and "verified then" evidence are not current deployment status. Preserve existing IDs and anchors.

Root invariants apply everywhere. Task standards own their details; newer explicitly accepted decisions can supersede older rules, but must be reflected in the standards. When current documents disagree without an explicit supersession, record the conflict in [current-state](current-state.md) and defer only the dependent work; a recorded conflict is not permission to invent policy.

## Maintenance and agent loading

Keep `CLAUDE.md` as a small wrapper importing only root `AGENTS.md`. Do not add history, this index or guides to its import graph. Keep root guidance below 8 KiB as a local maintenance budget (not an agent limit); the docs test fails above it. Root instructions hold universal rules and routing only. No nested instruction files or skills are needed for this structure; future directory-specific rules must keep universal invariants and account for the different discovery models.

Update these with the change that affects them:

- **[progress](progress.md):** one entry of at most 3 lines per pull request, newest first, linking the pull request. The pull request holds the evidence, using the [template](../.github/pull_request_template.md). Older entries stay as they are (D306).
- **[current-state](current-state.md)** when what waits on the owner or the open follow-ups change, and the [plans index](plans/README.md) when a plan's status does. Neither lists pull requests.
- **[decisions](decisions.md):** add or amend one for architecture or a step.
- **The owning guide or reference** for a changed convention or shared API (examples must compile; fence real ones `ts check`).
- **Edge cases and their tests** in the owning page; test pitfalls under [verification → How to verify](guides/verification.md#how-to-verify).
- **Tester pages** for a screen change (D295, D300): the screen's page in `tester-docs/content/3.screens/` (what it does, rules, cases, quoted messages, the verified date and commit), and the assistant's matching help page for an admin screen. A change to behavior every screen shares updates its page in `4.behaviours/`.

An unfixed security finding goes into none of these (AGENTS.md).

Every decision heading is `### D<number>: Title (date)`; add its row to the decision index (the docs test prints the exact row when one is missing) and keep the domain navigation and history notice. [`test/unit/docs.test.ts`](../test/unit/docs.test.ts) runs in `pnpm test:unit` and fails on a broken relative link or anchor, a decision missing from the index, or a feature missing from the [feature reference](reference/features.md) (D296). In the pages agents copy from (`reference/`, `guides/`, `server/`, this index, the feature standard and AGENTS.md) it also fails on a repository path that doesn't exist, an `apiClient.…` call the API contract doesn't have, an `UPPER_SNAKE` code our code, workflows and config don't contain, or a table row naming a member a documented composable or component doesn't have; a snippet for a feature that isn't built says "illustrative" on the line that names its file. Examples fenced ` ```ts check ` / ` ```vue check ` are type-checked by `pnpm typecheck` ([development → conventions](guides/development.md#conventions)).

Where things live (D296): [progress](progress.md) is the dated work log only; living lists are [open questions](open-questions.md), [known limitations](known-limitations.md) and [verification](guides/verification.md) (evidence labels and test pitfalls); the October 2026 phase tables are [roadmap history](history/roadmap-2026.md). The 2026-10-13 [audit](reviews/agent-docs-audit-2026-10-13.md) is an evaluation record, not task context.

Codex and Claude discovery, links versus imports, skills, estimates and manual fresh-session checks are documented with official sources in the audit. Settings/user memory/host wrappers can add context; verify the actual loaded files in each client.
