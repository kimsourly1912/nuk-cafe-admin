# Feature public APIs

← [API Reference](./README.md)

What each feature exports from its `index.ts` for **other features and the app shell**. Import only from `~/features/<name>`: deep imports are lint errors.

A feature's public API contains **building blocks only** (pickers, option data, types, navigation), never pages or forms. That's what lets features that reference each other use each other's pickers without import cycles. See `docs/decisions.md` D8.

Admin features also export the shell's registrations, not repeated in the table: `<feature>Navigation` (the sidebar entry), `<feature>Search` (the admin search, collected in `app/utils/admin-search.ts`) and `<feature>Setup` (the setup checklist, collected in `app/utils/admin-setup.ts`).

| Feature | Exports |
|---|---|
| `auth` | [`useAuth`](./auth.md#useauth), [`loginRedirectTarget`](./auth.md#loginredirecttarget), `loginPath`, `changePasswordPath`, `adminHomePath`, `isAdminPath`, `SessionUser`, `Credentials`; the password rules `passwordFormSchema`, `emptyPasswordForm`, `PasswordForm` (also the counter's change-password page, D102) |
| `categories` | [`CategorySelect`](#categoryselect), [`useCategoryOptions`](#usecategoryoptions) |
| `option-sets` | [`useOptionSetOptions`](#useoptionsetoptions) (navigation label "Options") |
| `modifier-groups` | [`useModifierGroupOptions`](#usemodifiergroupoptions), [`describeRules`, `formatDelta`](#describerules-formatdelta) (navigation label "Add-ons") |
| `availability-rules` | [`AvailabilityRuleSelect`](#availabilityruleselect), [`useAvailabilityRuleOptions`](#useavailabilityruleoptions), [`describeWindows`](#describewindows) |
| `products` | Registrations only, including `menuPhotosSetup` (navigation label "Menu items"). A `ProductSelect` waits for its first consumer |
| `account` | `AccountButton`, `VerifyEmailBanner`, `AccountBrand` (the store header and the account layout's phone bar); `useCustomerAccount` (the signed-in customer, browser only: `account`, `known`, `refresh`), `useAccountActions` (Place order signing in a guest, D100, D156), `GuestOrdersQuestion` (the shop layout asks whether a guest's orders join the account, D317), `useClearDevice` ("Not you?", D317), `useResendVerification` (Resend with the shared 60 s wait), `useAccountSession` and `AccountIdentity` (who is signed in, without a cafe's profile: the platform's pages, D221), `useAccountHome` (the menu the account pages go back to, D141), `ACCOUNT_PATHS`, `accountLink(path, from)` (a sign-in or sign-up link that comes back), `initialsOf` |
| `orders` | `formatPickupNumber` ("007"), `tableName` ("Table T01" from "T01") (D100); `ActiveOrdersBar`, the menu's bar for an order in progress (mount it only for a signed-in customer or a guest, D156: it reads `/api/shop/orders`, D114) |
| `counter` | `useCounterSession` (the counter workspace's own session, the same lifecycle as `useAuth` (D258): `user` with its `branches`, `checked`, `sessionError`, `isSignedIn`, `can(branchId, permission)`, `signIn`, `finishSignIn`, `signOut`, `changePassword`, `twoFactorChanged`, `fetchSession`, `resetSession`, `generation`, `signingOut`), `isCounterPath`, `counterRedirectTarget`, `counterHomePath`, `counterSignInPath`, `counterChangePasswordPath`: for the shell (middleware, the API plugin, tab titles) (D102) |
| `menu` | `openingText` ("Opens tomorrow at 7:00 AM"; also the counter's closed banner, D102); `useCheckoutAttempt` (the pending Place order kept for the same tab, cafe and buyer, D100 follow-up); `useOrderAgain()` → `orderAgain({ branchId, lines: PastLine[] })`: adds an earlier order's lines still on that branch's menu to the order in this browser, returns `{ added, didNotFit, skipped, needsAddOnChoices, tableElsewhere }` (D114); `tableElsewhere` names a table this tab scanned at another branch, whose menu still shows (D141), and `switchToPickup()` forgets it; for Explore (D275 E4): `useMenuHandoff()` → `{ openMenu(branchId), chosenBranchId }` (chooses the branch and opens `/c/<slug>?explore=<branch>`, where the menu offers Back to café; a scanned table still wins, D141) and `useBranchOrderCount(branchId)` (a read-only item count of that branch's order) |
| `exchange-rates` | `exchangeRatesNavigation`, `khqrSetup`, `rielRateSetup` (navigation label "Payments", D102) |
| `branches` | [`useBranchOptions`](#usebranchoptions); for Explore (D275): [`loadSceneKit`](#loadscenekit) and the pure plan helpers beside it (`toPlan`, `planLane`, wall, slab and look helpers and their types) |
| `explore` | Nothing yet: the route imports `ExplorePage.vue` (D275) |
| `assistant` | `useAssistant` (`toggle` loads the panel's file, which carries the AI SDK, then opens it; the shell mounts `panel` once it's there, D254, D313). Only this feature calls `/api/admin/assistant` (D107, D109) |
| `cafe` | `CafeSwitcher`, `useAccountCafes`, `usePlatformTeam` (Your cafes and the switcher, D144). The cafe's name and logo on every page are the root `useCafe()` and `<CafeLogo>` |
| `errors` | `classifyError`, `PAGE_FORBIDDEN`, `ErrorKind`, `errorCopy`, `ErrorView`: what `app/error.vue` needs (D143). A new error page is a kind in `classifyError`, its words in `errorCopy` and its view in `ErrorView` |
| `marketing` | `useMarketingChannels` (M2a, D164) |
| `menu-designs` | `menuDesignsNavigation` only (Menu Studio, D346) |
| `notifications` | Registrations only (navigation label "Telegram", D112) |
| `plan` | `planNavigation`, `PlanReminderBar` with `planReminder` (the owner's reminder, mounted by the admin layout, D328). The plan window and `usePlan` are root building blocks |
| `platform` | `usePlatformSession`, `isPlatformPath`, `platformRedirectTarget` and the console's paths (`PLATFORM_HOME`, `PLATFORM_SIGN_IN`, `PLATFORM_TWO_FACTOR`, `PLATFORM_CHANGE_PASSWORD`, `CAFES_PATH`, `ACTIVITY_PATH`, `HEALTH_PATH`, `REQUESTS_PATH`) for the shell (D142); `useCafeRequestCounts` (D288) |
| `promotions` | Registrations only (M1, D163) |
| `stamps` | `useStampCard({ customer, orderId?, offer? })`, the customer's card or a guest's offer, `null` when there is none or it can't be read (never read it on the menu); `StampCard` and `StampCardButton`, which only draw it; `useShownStamps`, the orders whose new stamps already dropped in on this device (D348) |
| `reports` | `useReportAttempts` (the saved manual Telegram sends, D287) |
| `sample-data` | Registrations only |
| `staff` | Registrations only |
| `support` | `SupportBanner` (the strip while platform support is on, P5, D193) |

When you add a feature, add its section here. Pickers follow the contract in [feature-standard.md → Resource picker conventions](../feature-standard.md#6-resource-picker-conventions).

---

## categories

### `CategorySelect`

A category picker for forms and filters: a category's parent, a menu item's category, or a list filter. Reads the new API (`/api/admin/menu/categories`, D69).

```ts
import { CategorySelect } from '~/features/categories'
```

```vue
<!-- a menu item's category: only leaves (items go only in categories without sub-categories, D44) -->
<CategorySelect v-model="state.categoryId" level="leaf" :current-label="item?.categoryName" />

<!-- optional parent, with a "none" option; the edited category can't be its own parent -->
<CategorySelect
  v-model="state.parentId"
  level="main"
  :exclude-id="category?.id"
  none-label="None (main category)"
/>
```

| Prop | Type | Default | Description |
|---|---|---|---|
| `v-model` | `string \| undefined` | | Category id. Choosing the `noneLabel` option sets `undefined`. |
| `level` | `'main' \| 'leaf'` | all | `main`: top-level categories without menu items (they can take subcategories). `leaf`: categories without sub-categories (one with only archived sub-categories isn't a leaf either). |
| `excludeId` | `string` | | Hide one category. |
| `noneLabel` | `string` | | Adds an option that clears the value. `USelect` can't hold `undefined`, and this handles that internally. |
| `placeholder` | `string` | `'Select a category'` | |
| `currentLabel` | `string` | | Name of the current value from the edited record, shown if the value isn't among the options. |
| `includeArchived` | `boolean` | `false` | Also offer archived categories. **Only for filters**, where no new relationship is made. |

Other attributes (`aria-label`, `id`, …) go to the select itself, so they name it for screen readers and tests. `class` sizes the wrapper (full width by default).

Sub-categories are labelled "Parent › Child". Behavior (D31, D69, e2e `test/e2e/pickers.test.ts`):
- **Current value stays visible**, never cleared: labelled from the options, `currentLabel` or "Unknown category", marked "(archived)", "(has sub-categories)" or "(unavailable)".
- **Archived categories aren't offered as new selections** (the server refuses them, D45).
- **Load error:** shows the message with **Retry** instead of an empty list.

### `useCategoryOptions`

Every category, archived ones included, for pickers. The picker decides what's selectable.

```ts
function useCategoryOptions()
// → useApiQuery result, `data`: MenuCategory[] (`[]` until loaded)
```

- Key: `categories:all`, **shared with the Categories tree** (D69): a page with both makes one request and refreshes once on `invalidate('categories')`.
- Calls `GET /api/admin/menu/categories?status=all`.

### `categoriesNavigation`

The sidebar entry (`NavigationMenuItem`), grouped in `app/utils/navigation.ts`.

---

## availability-rules

### `AvailabilityRuleSelect`

Picks the availability rules of a category or menu item (`availabilityRuleIds`, at most 5).

```ts
import { AvailabilityRuleSelect } from '~/features/availability-rules'
```

```vue
<AvailabilityRuleSelect v-model="state.availabilityRuleIds" aria-label="Availability" />
```

| Prop | Type | Default | Description |
|---|---|---|---|
| `v-model` | `string[]` | `[]` | Rule ids. |
| `placeholder` | `string` | | |

Behavior (e2e `test/e2e/categories.test.ts`), the picker contract:
- **Chosen rules stay visible**, never cleared: "(archived)" (a record keeps an archived rule until it's removed, D63), "Unknown rule (unavailable)" when it no longer exists.
- **Only active rules are offered** as new selections; no more once 5 are chosen.
- **Load error:** the message with **Retry**.

### `useAvailabilityRuleOptions`

```ts
function useAvailabilityRuleOptions() // → useApiQuery result, `data`: AvailabilityRule[] (`[]` until loaded)
```

- Key: `availability-rules:list`, **shared with the Availability page** (like D69), refreshed by `invalidate('availability-rules')`.
- Calls `GET /api/admin/menu/availability-rules?status=all`.

### `describeWindows`

A rule's times in words, one part per group of days: `"Mon–Fri · 7:00 AM – 11:00 AM; Sat–Sun · 8:00 AM – 12:00 PM"` (consecutive days as a range since D76: "Sat–Sun", "Fri–Sat"; overnight times end in "(next day)"). The Categories list uses it for its availability tooltips.

```ts
import { describeWindows } from '~/features/availability-rules'
describeWindows(rule.windows)
```

### `availabilityRulesNavigation`

The sidebar entry ("Availability").

---

## option-sets

### `useOptionSetOptions`

Every option set with its values, archived ones included (an item may still use one), for the menu-item form. The form offers only active sets and builds the price grid from their active values.

```ts
function useOptionSetOptions() // → useApiQuery result, `data`: OptionSet[] (`[]` until loaded)
```

- Key: `option-sets:list`, **shared with the Options page** (like D69), refreshed by `invalidate('option-sets')`.
- Calls `GET /api/admin/menu/option-sets?status=all`.

---

## modifier-groups

### `useModifierGroupOptions`

Every add-on group with its add-ons, archived ones included, for the menu-item form (which offers only active groups).

```ts
function useModifierGroupOptions() // → useApiQuery result, `data`: ModifierGroup[] (`[]` until loaded)
```

- Key: `modifier-groups:list`, **shared with the Add-ons page**, refreshed by `invalidate('modifier-groups')`.
- Calls `GET /api/admin/menu/modifier-groups?status=all`.

### `describeRules`, `formatDelta`

```ts
describeRules(1, 1)     // "Required · choose exactly 1"
describeRules(0, 2)     // "Optional · up to 2"
describeRules(0, null)  // "Optional · choose any"
describeRules(1, null)  // "Required · choose at least 1"
describeRules(1, 3)     // "Required · choose 1–3"
formatDelta(50)         // "+$0.50"; 0 → "Free"
```

The wording is derived from `minSelect` / `maxSelect` each time, never stored (D75). It lives in `schemas/modifier-group-display.ts`, with `ruleParts` (badge + summary) and `explainRules` (a sentence) used by the Add-ons pages.

---

## branches

### `useBranchOptions`

The cafe's active branches (`BranchOption`: id and name), for pickers and filters: the Branch page, staff memberships and promotions.

```ts
import { useBranchOptions } from '~/features/branches'
const { data: branches } = useBranchOptions() // `data`: BranchOption[] | undefined until loaded
```

- Key: `branches:options`, the only query for this endpoint, so a branch change (`invalidate('branches')`) refreshes every screen that shows branches.
- Calls `GET /api/admin/branches/options`.

### `loadSceneKit`

The shop designer's three.js builders for another feature's 3D view (Explore, D275): one renderer for the editor and Explore. A dynamic import, so three.js joins only the chunk that awaits it, never the bundles that import the index (the admin shell does).

```ts check
import type { SceneKit, Stage } from '~/features/branches'
import { loadSceneKit } from '~/features/branches'

declare const canvas: HTMLCanvasElement
declare const scene: Parameters<SceneKit['buildScene']>[1] // { layout, tables, looks, itemLooks? }
declare const seed: string

const kit = await loadSceneKit()
const stage: Stage = kit.createStage({ canvas, dark: false, orbit: false }) // orbit: false, the caller moves the camera
const built = kit.buildScene(stage.context, scene)
const street = kit.buildSurroundings(stage.materials, scene.layout, 'neighborhood-lane', seed) // `null` for another preset; dispose its `context`
stage.scene.add(built.root)
if (street) stage.scene.add(street.root)
```

- `kit`: `createStage`, `buildScene`, `buildSurroundings`, `createBuildContext`, `disposeBuildContext`, `cm`, `yRotation`. Types (`SceneKit`, `Stage`, `StageDetails`, `StageStats`, `BuiltScene`, `BuiltSurroundings`, `BuildContext`, `MaterialLibrary`, `SurroundingsPlan`, `FrameSummary`) are type exports of the index.
- `createStage({ orbit: false })` keeps the orbit controls disabled and never updates them: their `update()` turns the camera toward their target even when disabled.
- A door's leaf and handle carry `userData.doorId` (the opening's id), to hinge them.
- Pure helpers exported beside it, no three.js: `chairPoses`, `placementExtent`, `rectCorners`, `outwardNormal`, `openingSpan`, `pointInPolygon`, `wallFacesOut`, `wallHeight`, `wallOutward`, `DOOR_HEIGHT_CM`, `RAILING_HEIGHT_CM`, `SLAB_THICKNESS_CM`, `BUILT_IN_LOOKS`, `findLook`, `ITEM_SPECS`, `pieceHeight`, `planLane`, `toPlan`, `summarizeFrames`.
