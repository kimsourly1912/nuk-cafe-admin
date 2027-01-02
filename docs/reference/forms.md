# Forms: unsaved changes

Warn the user before input they haven't saved is lost.

- [`useUnsavedChanges`](#useunsavedchanges): page forms
- [`useModalUnsavedChanges`](#usemodalunsavedchanges): forms in `AppModal` / `AppSlideover` / `AppDrawer`
- [`useLeaveGuard`](#useleaveguard): the app-wide check
- [`isSameFormValue` and `cloneFormValue`](#issameformvalue-and-cloneformvalue)
- [Drafts kept in the browser](#drafts-kept-in-the-browser): the `draft` option and `<FormDraftAlert>` (D151)
- [`mergeFormChanges`](#mergeformchanges): Reload after someone else saved first, keeping this input on top (D153)
- [`useFormErrorRecheck`](#useformerrorrecheck): errors leave as soon as they're fixed, a rule across fields too (D166)
- [Rows and their errors](#rows-and-their-errors): a removed or moved row takes its errors with it, `useFormRowErrors` (D171)

Source: `app/composables/useUnsavedChanges.ts`, `app/utils/form-value.ts`, `app/middleware/unsaved-changes.global.ts`, `app/plugins/leave-guard.client.ts`. Decision: [D19](../decisions.md).

## How it works

Every form that uses one of these composables registers itself app-wide while it's mounted. A form is **unsaved** when its values differ from what it opened with. Typing and then undoing it doesn't count, and a form is never unsaved while its save is running (`paused`).

| The user… | What happens |
|---|---|
| Closes a modal (X, Esc, outside click, Cancel, Back: D201) | "Discard unsaved changes?" with **Keep editing** / **Discard** (`useModalUnsavedChanges`) |
| Changes route: sidebar link, `navigateTo`, back/forward, same page with other params | The same dialog (global middleware). On **Discard** every open form is discarded and modals close |
| Logs out | The same dialog, **before** the backend logout (`useAuth().logout`) |
| Reloads, closes the tab, types a URL | The browser's own "Leave site?" dialog (text can't be customized) |
| Loses the session (redirect to login) | Nothing: the redirect is forced. A form keeping drafts keeps what was typed (D151) |
| Crashes, loses the tab, reloads (a form keeping drafts) | Next time the form opens: "Unsaved changes from 10:42 AM" with **Restore** / **Discard** (D151) |

However many forms are open (a modal over a page form, back pressed twice), the user sees **one** dialog.

## Where forms live, and what to use

This table only says **which guard** to use. Which surface a form belongs in (modal, slideover, route, full screen on compact) is decided in [page-patterns → Detail / editor](./page-patterns.md#4-detail--editor).

| Where | Examples | Use |
|---|---|---|
| Modal | Category form (reference) | `useModalUnsavedChanges` |
| Slideover / Drawer | Big forms (menu item with variants) | `useModalUnsavedChanges` (same `update:open` API) |
| Full page (`/x/new`, `/x/:id/edit`, settings) | Products, points settings, carbon settings | `useUnsavedChanges` |
| Tabs inside a page | Customer detail | Tabs switched by URL: covered. Tabs switched by local state: call `useLeaveGuard().confirmLeave()` before switching |
| Multi-step wizard | Vouchers, rewards | One `useUnsavedChanges` over the whole wizard state (not one per step) |
| Unsaved list reordering (drag and drop) | Category / product sort order | `useUnsavedChanges` over the ordered id array (order matters in `isSameFormValue`) |
| Inline actions that save at once | Status toggle, delete | Nothing: there is no unsaved state |
| List filters, search, login form | | Nothing: losing them costs nothing (filters are in the URL anyway) |

## Edge cases

Every case below is handled. **Keep this table and the tests in sync when changing the guard.** E2E tests: `test/e2e/unsaved-changes.test.ts`. Unit tests: `test/unit/form-value.test.ts`.

| # | Case | Behavior | How | Tested |
|---|---|---|---|---|
| 1 | Hard reload, close tab, type a URL, external link | Browser's own "Leave site?" (text can't be changed) | `beforeunload` in `leave-guard.client.ts` | e2e (dispatches `beforeunload`, since headless Chrome never shows it) |
| 2 | Nothing unsaved | No `beforeunload` listener at all | VueUse `useEventListener` with a reactive target. A permanent listener would disable the browser's back/forward cache | e2e |
| 3 | Sidebar link, `navigateTo`, browser back/forward | Our dialog. Keep editing: the URL is restored (Vue Router undoes the popstate) | Global middleware `unsaved-changes.global.ts` | e2e (back) |
| 4 | Same page, other params (`/products/1/edit` → `/2/edit`) | Our dialog (the middleware runs on every route change) | Global middleware | **Not tested**: no such page yet. The page must reset its form on param change (see caveats) |
| 5 | Modal open while the route changes (Back past the page with a long press, `navigateTo`) | Asks. On Discard the modal **closes** too: overlay modals are app-level and would otherwise stay open over the next page | `onDiscard` → `close` | e2e (Back past the page) |
| 5b | Back with a modal open (D201) | Back closes the modal, not the page: unsaved input asks as on X; Keep editing keeps it open (and Back asks again); Back on the question is Keep editing | The overlay's history entry (`useOverlayBack`) → `update:open` | e2e (`overlay-back.test.ts`) |
| 6 | Logout | Asks **before** the backend call. Keep editing: stays logged in | `useAuth().logout` calls `confirmLeave()` first | **Not tested in a browser**: a modal blocks the user menu, and no page form exists yet. Logout **from another tab** with unsaved input: e2e (`session.test.ts`, no dialog) |
| 7 | Session expired → forced redirect to login | No dialog; the form modal closes and its input is discarded | Middleware skips when logged out; the session boundary discards forms and closes overlays | e2e (`session.test.ts`: expiry during a save) |
| 8 | Modal: X, Esc, outside click, Cancel | Our dialog | `update:open` → `onOpenChange`, Cancel → `requestClose` | e2e (all four) |
| 9 | Save running | Not unsaved: closing works, the save continues ("Reopen" if it fails). Tab close still warns until the save ends (in-flight guard) | `paused: saving` | e2e |
| 10 | Save failed | Form stays open with the input and the backend reason; unsaved again; can retry | `paused` goes back to false | e2e |
| 11 | Reopened draft (after a failed background save) | Unsaved at once (compared to the original record) | `initial: toXForm(record)` | Not in e2e |
| 12 | Typed then undone; `''` vs `undefined`; `[]` vs missing | Not unsaved | `isSameFormValue` | unit + e2e |
| 13 | List refetches while an edit form is open (invalidate, tab focus) | Input untouched; baseline unchanged | The form keeps its own copy (`reactive({...})`), the baseline is a snapshot | By design |
| 14 | Input not in the values yet: a menu item's photo uploading or failed to upload (D160) | Unsaved: closing or leaving asks; Save waits for the photo (or its Cancel) | `pending: photoPending` | e2e (`products.test.ts`, checked to fail without it) |
| 14 | Several forms (modal over a page form); a route change while asking (Back past the page twice) | **One** dialog; Discard discards all | One registry, one in-flight `confirmLeave` promise | e2e (Back past the page twice) |
| 15 | Esc / outside click on the discard dialog itself | Nothing (it's "Keep editing" only by button). Never discards by accident | `ConfirmDialog` is `dismissible: false` | By design |
| 16 | Successful save then redirect (page forms) | No dialog | Call `markClean()` before `navigateTo` | e2e (`products.test.ts`: the Menu item page saves and returns to the list, D90) |
| 17 | Filter/search change on a list (URL `replace`) | No dialog unless a form is unsaved (none can be: modals block the list) | Middleware runs but finds nothing dirty | e2e (list-page) |
| 18 | Same form in two browser tabs | Not handled (no cross-tab sync) | Out of scope | |
| 19 | Reordering rows (drag and drop or ↑/↓ on a handle: menu-item variants, the categories tree) | Unsaved, like any edit; moving back to the original order makes it clean again | Order matters in `isSameFormValue`; row keys come from ids, so a freshly opened form compares equal | e2e (`products.test.ts`) |
| 20 | Removing the last row of a list that needs one (variant options) | The "Add at least one option" message appears on the next save, not at once: validation runs per edited field | UForm `validate-on` input/change | e2e |
| 21 | An unsaved list order on a page (the categories tree) and a filter change | Filters are **locked** until the order is saved or discarded: a filter change is a route change the guard could only cancel after the filters had changed | `:disabled` on the filter inputs while dirty | e2e (`categories-sort.test.ts`) |
| 22 | A modal closed with **Discard** whose closing changes the URL (the Menu items slide-over removes `?item=`, D90) | **One** dialog: the route guard doesn't ask again | `requestClose` calls `markClean()` before `close`: the form stays registered until the overlay unmounts | e2e (`products.test.ts` "asks only once", checked to fail without it) |
| 23 | Browser crash, dead battery, a phone dropping the tab, force reload (a form with `draft`) | Offered back the next time the form opens | Written to `localStorage` 0.5 s after typing settles, and at once on `visibilitychange` hidden / `pagehide` (D151) | e2e (`form-drafts.test.ts`) |
| 24 | Session expires while editing (a form with `draft`) | The form is discarded, its input kept for the **same person**, offered after signing in again | `discard('session')` writes before `markClean`; the key is fixed once known, so the input never lands under another account's key | e2e (checked to fail when the session drops the draft) |
| 25 | Voluntary sign-out | Every draft on the browser is removed (a shared tablet keeps nothing) | `plugins/form-drafts.client.ts` on `app:auth-changed` logout | e2e (checked to fail without it) |
| 26 | Another person signs in on the same browser | Never offered someone else's draft | The key holds the user id | e2e, unit |
| 27 | The record was saved by someone after the draft | Amber alert: restoring puts the draft's values over theirs | The draft keeps the version it was typed on | e2e |
| 28 | Storage blocked or full | Nothing kept; the form works as before | Every storage call guarded | unit |
| 29 | Someone else saved first (409), then **Reload** (the menu item editor, categories, availability rules, add-ons and their group's settings, the promotion editor) | Their version, with this person's changed parts on top; the parts both changed named; still unsaved, against their version | `mergeFormChanges` + `markClean(theirs)` (D153) | unit, e2e (`products.test.ts`, checked to fail when Reload takes theirs; `promotions.test.ts`) |
| 30 | A rule across fields is fixed in the *other* field (At most raised after "Can't be less than the minimum"; one of two same-named add-ons renamed; the second password fixed), or a row with an error is removed | The error leaves at once | `useFormErrorRecheck`: after each change, the fields showing a schema error are checked again (D166) | e2e (`modifier-groups.test.ts`) |
| 31 | A checkbox inside a group's field (Pre-selected inside Add-ons) | Its label ticks its own box; it isn't red when the group has an error | Its own `UFormField` (D165, D166) | e2e (`modifier-groups.test.ts`) |
| 32 | A row with its own error is removed or moved (an add-on, an option value) | The error goes with the row; the row that takes its place shows none | `useFormRowErrors` moves the errors with the rows (D171) | unit (`use-form-row-errors.test.ts`, `form-rows.test.ts`); browser check pending; staff branches, availability times, add-on groups and hours windows (D179) are wired but have no test of their own |
| 33 | Submit pressed while the invalid field is out of view (the 15th option value, a field in a long page or a scrolled modal) | The first invalid field (highest on the page) scrolls to the middle of the view and takes focus; nothing is sent | `@error="focusFirstInvalid"` on the `UForm` (D178) | e2e (`option-sets.test.ts`, checked to fail without it) |
| 34 | A page form in the platform console (Create a cafe, D185): Cancel, a sidebar link, `navigateTo` or back while it has input | Our dialog, like any page form. The route guard also runs for the platform session (it used to look only at the admin session, so no console page asked). While the save runs it is not unsaved: the page may be left, the result opens over the next page and a failure offers Reopen | `unsaved-changes.global.ts` checks `usePlatformSession().isSignedIn` too; `paused: saving` | e2e (`platform.test.ts`, checked to fail without the middleware change) |
| 35 | A field inside `UFormField` on a server-rendered page (the account pages) | The server's HTML labels the field: give the input no `id` of its own; `UFormField` names both. A server's field error finds the input by `name` inside the form (`useAccountForm({ formId, fields })`) | Nuxt UI 4.12.0 applies an input's own `id` to the label only after the label was rendered: the server's HTML had `for` an id nothing had until hydration (D256). `PasswordInput` keeps its id (its show/hide button and the generated password use it): harmless while those pages render a skeleton on the server | e2e `html-validity.test.ts` (`/forgot-password`), `shop-account.test.ts` (focus after a server error) |
| 36 | A background refresh brings another admin's order while a list is being reordered (the categories tree, a group's add-ons) | Lists not moved here follow the server and aren't sent. A moved one is saved with the versions its first move started from: a real clash is a 409 with Reload, never an order undone unseen | `MovedLists` (`category-tree.ts`), `moved` (`ModifierGroupPage.vue`) | unit, e2e (`categories.test.ts`, `modifier-groups.test.ts`) |
| 37 | The counter with a new order not sent: on the tablet's screen or a phone's New order (D340, D344) | Our dialog on another page, Clear, back and sign-out; the browser's own on a reload. Discard empties the order. While it is sent, and after an answer was lost, the order can't be edited | `useUnsavedChanges` in `useDraftOrder.ts`; the route guard runs for a counter session too | e2e (`counter-new-order.test.ts`) |

Implementation traps (each one broke something once, see [D19](../decisions.md)):
- `isSameFormValue` must read **through** reactive proxies. `toRaw` makes the `computed` stop tracking, so `isDirty` never changes. A unit test guards this.
- The modal component **must declare the `update:open` emit**. Otherwise the overlay's own `v-model:open` listener closes the modal before we can ask.
- `useConfirm` creates one overlay per question with `destroyOnClose`. Calling it from middleware must not accumulate overlay entries.
- **A server's field error can be wiped by the form's own check** (D149). `UForm` re-checks a field about 300 ms after it's typed into (`validate-on` `input`); when the save is pressed sooner (a pasted token saved at once) and the server answers first, that delayed check finds the field valid and removes the error `setErrors` just put there: the dialog stays open with no message. A form whose field is usually pasted and submitted at once checks it on `blur` and `change` only (`BakongTokenModal`); found by `payments.test.ts` under CPU load (2 in 12 runs, none after). The New cafe form (a modal then, now the Create a cafe page, D185) had the same race on a new owner's email (now `ACCOUNT_EXISTS`), seen on CI (PR 100): `platform.test.ts` now submits with Enter right after typing and checks the error is still there 600 ms later (6 in 6 runs failed before the fix, none after).
- E2E: reach the page **through the sidebar**, not `page.goto`, before testing back/forward. `goto` loads a new document, so Back would leave the SPA (a full page load), not change the route.

---

## `useUnsavedChanges`

For forms that live on a page. Route changes, logout and tab close are covered by the global guard, so nothing else is needed.

```ts signature
function useUnsavedChanges<T extends object>(
  state: MaybeRefOrGetter<T>,
  options?: UnsavedChangesOptions<T>,
): { isDirty: ComputedRef<boolean>, markClean: (saved?: T) => void, markSaved: () => void, draft: FormDraftOffer }

interface UnsavedChangesOptions<T> {
  initial?: T                          // what counts as saved; default: `state` when called
  paused?: MaybeRefOrGetter<boolean>   // treat as saved while true (e.g. while saving)
  pending?: MaybeRefOrGetter<boolean>  // unsaved while true, whatever the values: input not in them yet (a photo uploading or failed, D160)
  onDiscard?: () => void               // user discarded from outside the form (route change, logout)
  draft?: UnsavedDraftOptions          // keep the input in this browser (long forms only, D151)
}
```

### Returns

| Field | Meaning |
|---|---|
| `isDirty` | `true` while the values differ from the baseline or `pending` is true (and not `paused`) |
| `markClean(saved?)` | Makes the current values (or `saved`) the new baseline. Call it after a save when the form stays open, or **before redirecting away after a save**; with `saved` after Reload took a newer version (D153) |
| `markSaved()` | `markClean()` and the kept draft removed. A form with `draft` calls it after a successful save |
| `draft` | The offered draft, for `<FormDraftAlert>` (inert without the `draft` option) |

### Example

```vue check
<!-- features/products/components/ProductEditPage.vue (illustrative) -->
<script setup lang="ts">
import type { MutationResult } from '~/utils/mutation'

interface Product { id: string, version: number, name: string }
interface ProductForm { name: string }
declare const product: Ref<Product>
declare function toProductForm(product: Product): ProductForm
declare const update: { execute: (input: { id: string, body: ProductForm }) => Promise<MutationResult<Product>> }

const tenantPath = useTenantPath()
const state = reactive(toProductForm(product.value))
const saving = ref(false)
const { markClean } = useUnsavedChanges(state, { paused: saving })

async function onSubmit() {
  saving.value = true
  const result = await update.execute({ id: product.value.id, body: { ...state } })
  saving.value = false
  if (!result.ok) return
  markClean() // otherwise the redirect below asks "Discard unsaved changes?"
  await navigateTo(tenantPath('/admin/products'))
}
</script>
```

### Caveats

- A route that reuses the same page component for different params (`/products/1/edit` → `/products/2/edit`) is guarded, but Vue **reuses the component**. Reset the form state when the param changes, or key the page (`<NuxtPage :page-key="route => route.fullPath" />`).
- Tabs that switch by local state (not the URL) unmount a form without any route change. Guard the tab switch yourself with `useLeaveGuard().confirmLeave()`.

---

## `useModalUnsavedChanges`

`useUnsavedChanges` plus asking before the modal closes. It works for `AppModal`, `AppSlideover` and `AppDrawer` (they share the `update:open` API). Back reaches it through the same `update:open` (D201).

```ts signature
function useModalUnsavedChanges<T extends object>(
  state: MaybeRefOrGetter<T>,
  options: Omit<UnsavedChangesOptions<T>, 'onDiscard'> & { close: () => void },
): {
  isDirty: ComputedRef<boolean>
  markClean: (saved?: T) => void
  markSaved: () => void
  draft: FormDraftOffer
  requestClose: () => Promise<void>
  onOpenChange: (open: boolean) => void
}
```

Every `useUnsavedChanges` option but `onDiscard`: `close` is how the modal really closes (`emit('close', false)`). On Discard from a route change, it's also called to close the modal.

### Wiring (three places)

```vue check
<script setup lang="ts">
import type { MenuCategory } from '#shared/contracts/menu-categories'
import type { CategoryForm } from '~/features/categories/schemas/category-form'
import { toCategoryForm } from '~/features/categories/schemas/category-form'

const props = defineProps<{ category?: MenuCategory, draft?: CategoryForm }>()
// 1. Declare `update:open` so the overlay's listener doesn't close the modal directly.
const emit = defineEmits<{ 'close': [saved: boolean], 'update:open': [open: boolean] }>()
declare function save(form: CategoryForm): Promise<{ ok: boolean }>

const state = reactive<CategoryForm>({ ...(props.draft ?? toCategoryForm(props.category)) })
const saving = ref(false)
const unsaved = useModalUnsavedChanges(state, {
  initial: toCategoryForm(props.category), // a reopened draft counts as unsaved
  paused: saving,                          // closing mid-save keeps working (save continues)
  close: () => emit('close', false),
})

async function onSubmit() {
  const result = await save(state)
  if (!result.ok) return
  unsaved.markClean()
  emit('close', true)
}
</script>

<template>
  <!-- 2. X, Esc and outside click arrive here -->
  <UModal title="Edit category" @update:open="unsaved.onOpenChange">
    <!-- ... -->
    <!-- 3. Cancel asks too -->
    <UButton label="Cancel" @click="unsaved.requestClose()" />
  </UModal>
</template>
```

`app/features/categories/components/CategoryFormModal.vue` is the reference.

---

## `useLeaveGuard`

The app-wide check. You rarely call it: the route middleware, the tab-close plugin and `logout()` already do.

```ts signature
function useLeaveGuard(): {
  hasUnsavedChanges: ComputedRef<boolean>
  confirmLeave: () => Promise<boolean> // true: nothing unsaved, or user chose Discard (forms are discarded)
  discardAll: () => void              // discard every form without asking: only for forced transitions (session boundary)
}
```

Call `confirmLeave()` before any other action that throws away open forms and isn't a route change, such as switching local-state tabs, or an action that calls the backend and then navigates (like logout):

```ts check
declare const activeTab: Ref<string>
const { confirmLeave } = useLeaveGuard()
async function switchTab(tab: string) {
  if (!await confirmLeave()) return
  activeTab.value = tab
}
```

Concurrent calls share one dialog and one answer.

---

## Drafts kept in the browser

D151. The guard above only helps while the page is alive. A **long** form (minutes of input: the menu item editor, branch settings) also keeps its unsaved input in `localStorage`, and offers it back the next time it opens: after a crash, a dead battery, a phone dropping the tab, a force reload or an expired session.

```ts signature
interface UnsavedDraftOptions {
  /** Who, which form, which record (the cafe is added); null while unknown or read-only. Fixed once known. */
  key: MaybeRefOrGetter<{ owner: string, form: string, record: string } | null>
  /** The record's version the form opened at: the alert says when someone saved since. */
  version?: MaybeRefOrGetter<number | undefined>
}
```

```vue check
<script setup lang="ts">
import { useAuth } from '~/features/auth'

interface BranchSettings { id: string, version: number, name: string }
declare const saved: Ref<BranchSettings>
const state = reactive({ name: saved.value.name })
const saving = ref(false)
const auth = useAuth()
const unsaved = useUnsavedChanges(state, {
  paused: saving,
  draft: {
    key: () => (auth.user.value ? { owner: auth.user.value.userId, form: 'branch-settings', record: saved.value.id } : null),
    version: () => saved.value.version,
  },
})

async function onSubmit() {
  // …save…
  unsaved.markSaved() // clean, and the kept draft removed
}
</script>

<template>
  <FormDraftAlert :draft="unsaved.draft" record="branch" />
</template>
```

- **Written** 0.5 s after typing settles and at once when the tab is hidden (`pagehide`, `visibilitychange`); removed when the input matches what's saved again.
- **Offered, never applied on its own:** `<FormDraftAlert>` ("Unsaved changes from 10:42 AM", **Restore** / **Discard**). Restore fills the form, still unsaved; Save goes through the version check. A stored draft equal to the form is dropped silently. While the offer is unanswered, new typing is still written (the offer stays in memory).
- **Removed:** `markSaved()`, Discard in the alert, Discard in "Discard unsaved changes?" (route change, a modal's Cancel, voluntary sign-out); **every** draft on a voluntary sign-out; after 7 days.
- **Kept:** when the session ends on its own (`discard('session')`), for the same person.
- **Only for long forms and never for secrets** (passwords, the Bakong token). Source: `app/utils/form-draft.ts` (the store, unit-tested), `useUnsavedChanges.ts` (`useStoredDraft`), `components/FormDraftAlert.vue`, `plugins/form-drafts.client.ts`.

## Validation timing

Every `UForm` sets `:validate-on="['input', 'change']"`. Nuxt UI's default is `['blur', 'change', 'input']`, so leaving an untouched required field would show "is required" before the person has tried anything; with this prop the required messages appear when the form is submitted, and a field already edited updates as it changes. A new form copies the examples below; a form without the prop is a bug.

Exceptions, each for a reason in its own section (a server error must survive until the field is edited, D149): `BakongTokenModal`, `CafeCreatePage` and `CafeSupportOpenModal` use `['blur', 'change']`, and `TwoFactorCodeForm` uses `[]` (it validates on submit only). A new exception needs the same written reason.

## The submit button

- **An edit form's Save is disabled while nothing has changed**: `:disabled="!unsaved.isDirty.value"` (`isEdit && …` in a form that both creates and edits). An unchanged save would only send a request that bumps the version. `isDirty` is compared with the record as loaded, so a restored draft counts as a change, and it is `false` while saving (the button already shows `loading`).
- **A create, confirm or destructive form's button stays enabled.** The schema already stops an empty submit before any request, and a disabled button hides why (the required messages appear on submit, see above), is skipped by Tab and does nothing on touch.
- **Every submit button has `:loading="saving"`** and its `UForm` `:disabled="saving"`: that, not the pristine check, stops a double submit.
- The `Cmd/Ctrl + Enter` shortcut (`useSubmitShortcut`) submits the form directly and does not read the button's `disabled`; a pristine edit form still validates and sends. Guard it in the form's `onSubmit` where that matters.

## `useFormErrorRecheck`

Errors leave as soon as they're fixed (D166, [ui §17](./ui.md#forms-and-their-errors)). `UForm` checks only the field being edited, so an error another field caused stayed after that field fixed it. After every change, the fields that show an error **the schema gave** are checked again, silently: fixed ones clear, changed ones update. Nothing new appears on a field the person hasn't reached, and an error the server gave (`setErrors`) stays until its own field is edited.

Source: `app/composables/useFormErrorRecheck.ts` (auto-imported). **Every `UForm` calls it.**

```vue
<script setup lang="ts">
const form = useTemplateRef('form')
useFormErrorRecheck(form)
</script>

<template>
  <UForm ref="form" :schema="schema" :state="state" :validate-on="['input', 'change']">
    …
  </UForm>
</template>
```

It reads the form's `schema` and `state` props (any Standard Schema: Valibot here) and its exposed `getErrors` / `validate`; it needs nothing else.

## Rows and their errors

A list whose rows each have fields (option values, add-ons, availability windows) names each row's error by its position: `values.2`, `modifiers.2.price`. Removing a row with `splice` leaves that error on its old position, so the row that moves into it shows an error it never had (D171). `useFormRowErrors` moves the errors with the rows. Use it for every remove and move in such a list. A list inside a child component (the add-on groups of the item form, the weekly hours' windows) gets the page's `UForm` ref as a prop (`errors-form`) and passes it as a getter: `useFormRowErrors(() => props.errorsForm, 'addOnGroups')`; nested rows name the whole path (`days.2.windows`). Audited in D179: option values, add-ons, availability times, staff branches, add-on groups and hours windows all use it:

```vue
<script setup lang="ts">
const form = useTemplateRef('form')
const state = reactive({ values: ['', ''] })
const rowErrors = useFormRowErrors(form, 'values')
</script>

<template>
  <UForm ref="form" :schema="schema" :state="state" :validate-on="['input', 'change']">
    <UFormField v-for="(_, i) in state.values" :key="i" :name="`values.${i}`">
      <UInput v-model="state.values[i]" :aria-label="`Value ${i + 1}`" />
      <UButton icon="i-lucide-chevron-up" :disabled="i === 0" :aria-label="`Move value ${i + 1} up`" @click="rowErrors.moveRow(state.values, i, i - 1)" />
      <UButton icon="i-lucide-x" :aria-label="`Remove value ${i + 1}`" @click="rowErrors.removeRow(state.values, i)" />
    </UFormField>
  </UForm>
</template>
```

- `removeRow(list, index)` and `moveRow(list, from, to)` change the list in place. Anything else kept per row (a parallel array of keys, a row's id) must change the same way, in the same handler.
- Move a row's element with `:key` set to an id per row, not its position, so a moved row slides to its place ([ui §17](./ui.md#forms-and-their-errors)). Position keys are fine for a list that only removes rows.
- The field name is the list's name (`values`, `modifiers`). Sub-fields move too (`modifiers.2.price`); errors on other fields (the list's own "listed only once", the name) stay where they are.
- Pass the template ref itself. The ref is read at each call, so a call before the form is mounted only changes the list.
- Source: `app/composables/useFormRowErrors.ts` (auto-imported), its pure helper `followRowErrors` in `app/utils/form-rows.ts`. Unit tests: `test/unit/use-form-row-errors.test.ts`, `test/unit/form-rows.test.ts`. Used by the option set create modal (`values`) and the add-on group create modal (`modifiers`).

---

## Errors on submit

A submit that fails validation must show the person what's wrong, even when it is out of view: the 15th value of a list in a scrolled modal, a field lower on a long page (D178). Every `UForm` with a schema listens to its `error` event with `focusFirstInvalid`:

```vue
<UForm ref="form" :schema="schema" :state="state" @submit="onSubmit" @error="focusFirstInvalid" />
```

- Source: `app/utils/focus-first-invalid.ts` (auto-imported). It scrolls the **first invalid field in page order** (not the schema's order) to the middle of the view (so a sticky header or footer never covers it) and focuses it. A rows list works the same way: each row is its own `UFormField` named `values.<i>`.
- It waits one frame: the form keeps its fields disabled until after its events (`loadingAuto`), and a disabled field can't take focus.
- An error on a group with no input of its own (a list's "listed only once") has nothing to focus: the page scrolls to the first error message.
- A form whose sections hide fields (the menu item editor's tabs) opens the field's section first (`emit('invalid', section)`) and then calls `focusFirstInvalid(event)` from its own handler (it runs on the next frame, after the section is shown). A server's field error (`setErrors`) is not an `error` event: focus that field yourself, as the sign-in forms do.

## `isSameFormValue` and `cloneFormValue`

Pure helpers behind the composables (`app/utils/form-value.ts`, unit-tested in `test/unit/form-value.test.ts`).

- `isSameFormValue(a, b)`: deep comparison where `''`, `null`, `undefined`, `[]` and a missing key are all "empty". Array order matters, dates compare by time, files by identity. Reads through reactive proxies, so it can be used in a `computed`.
- `cloneFormValue(value)`: a deep copy of plain objects and arrays (unwrapping proxies). Files, blobs and dates are kept by reference.

Known limits: `1` and `'1'` are different (use numeric inputs for numbers), and multi-selects whose order can change without meaning anything should keep their array sorted.

## `mergeFormChanges`

Someone else saved the record while this form was open (409, D41). **Reload** fetches their version and puts this person's changes back on top, part by part (D153). Pure, in `app/utils/form-value.ts` (auto-imported; import it from `~/utils/form-value` in Node-tested code).

```ts
const { merged, overlap } = mergeFormChanges({
  base: loadedForm, // what the form opened with
  mine: cloneFormValue(state), // what's typed now
  theirs: toItemForm(latest), // the newer version
  parts: ITEM_FORM_PARTS, // fields that change as one, with the name the screen uses
})
unsaved.markClean(theirs) // still unsaved: measured against their version
Object.assign(state, merged)
// overlap: ['Prices'] → "You both changed the prices: yours are kept. Check them, then save."
```

| Option | Meaning |
|---|---|
| `base` | The form as it was opened (the version the save named) |
| `mine` / `theirs` | This input / the newer version, as forms |
| `parts` | `{ label, keys }`: fields taken together (an image's id and its preview; option sets and their grid). Keys in no part are compared one by one, named by the key |

A part this person changed keeps `mine`; every other part takes `theirs`. `overlap` names the parts both changed **differently** (the same change by both isn't named). Values are copies. Used by the menu item editor (`useItemEditor().reload`), the add-on group page's settings and the promotion editor (`mergePromotionForm`).
