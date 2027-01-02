# UI helpers (API reference)

← [API Reference](./README.md)

- [`useConfirm`](#useconfirm)
- [`useTableSelection`](#usetableselection)
- [`useDialogFile`](#usedialogfile) (D313)
- [`<TaskFrame>`](#taskframe)
- [`<PasswordRequirements>` and `<GeneratePasswordButton>`](#passwordrequirements-and-generatepasswordbutton) (D210)
- [`<BottomActionBar>`](#bottomactionbar)
- [`<BulkActionsBar>`](#bulkactionsbar)
- [`useLayoutContext`](#uselayoutcontext)
- [`previewList` and `pluralize`](#previewlist-and-pluralize) (and `changeText`)
- [`<SearchInput>`](#searchinput)
- [`<RefreshBar>` and `useRefreshIndicator`](#refreshbar-and-userefreshindicator) (D206)
- [`<ListEmptyState>`](#listemptystate)
- [Keyboard shortcuts: `usePageShortcuts`, `useSubmitShortcut`, `<ShortcutsHelp>`](#keyboard-shortcuts)
- [`<StatCard>`](#statcard), [`<RecordSelect>`](#recordselect), [`<AppDrawer>`](#appdrawer), [`<ToolbarTabs>`](#toolbartabs), [`useUrlTab`](#useurltab) (D126), [`<PhoneInput>`](#phoneinput) (D127), [`useCenteredTab`](#usecenteredtab), [`<ListPagination>`](#listpagination), [`<QuantityStepper>`](#quantitystepper) (D128), [`<QrCode>`](#qrcode) (D130), [`<ImageInput>`](#imageinput), [`<MenuItemImage>`](#menuitemimage) (D158), [`useCafe` and `<CafeLogo>`](#usecafe-and-cafelogo) (D143), [Your cafes and the switcher](#your-cafes-and-the-switcher) (D144)

---

## `useConfirm`

Promise-based confirmation dialog.

Source: `app/composables/useConfirm.ts`, `app/components/ConfirmDialog.vue`

### Usage

```ts
const confirm = useConfirm()

if (!await confirm({ title: 'Discard changes?', confirmLabel: 'Discard', danger: true })) return
```

### Type

```ts signature
function useConfirm(): (options: ConfirmOptions) => Promise<boolean>

interface ConfirmOptions {
  title: string
  description?: string
  confirmLabel?: string // default 'Confirm'
  cancelLabel?: string  // default 'Cancel'
  danger?: boolean      // red confirm button
}
```

### Notes

- Resolves `true` on confirm and `false` on Cancel. The dialog can't be dismissed by clicking outside or pressing Escape, so the user must choose.
- It closes **as soon as the user answers**. Any work that follows runs in the background.
- For deletes, don't call it yourself. Set `confirm` on [`useMutation`](./mutations.md#options).
- Call `useConfirm()` during `setup` (or in route middleware), not inside an event handler. Each question opens its own dialog, which is removed when it closes.

---

## `useTableSelection`

Row selection for `UTable`, card grids and trees, keyed by id so the selection survives list refreshes.

Source: `app/composables/useTableSelection.ts`

### Usage

```ts
const rows = computed(() => (data.value?.content ?? []).filter(c => !remove.isRemoved(c.id!)))
const selection = useTableSelection(rows, c => c.id!, { resetOn: [query] })
```

```vue
<UTable
  v-model:row-selection="selection.rowSelection"
  :get-row-id="selection.getRowId"
  :data="rows"
  :columns="[{ id: 'select' }, ...otherColumns]"
>
  <template #select-header="{ table }">
    <UCheckbox
      :model-value="table.getIsSomePageRowsSelected() ? 'indeterminate' : table.getIsAllPageRowsSelected()"
      aria-label="Select all"
      @update:model-value="value => table.toggleAllPageRowsSelected(!!value)"
    />
  </template>
  <template #select-cell="{ row }">
    <UCheckbox
      :model-value="row.getIsSelected()"
      aria-label="Select row"
      @update:model-value="value => row.toggleSelected(!!value)"
    />
  </template>
</UTable>
```

### Type

```ts signature
import type { Reactive, WatchSource } from 'vue'

function useTableSelection<T>(
  rows: MaybeRefOrGetter<T[]>,
  getKey: (row: T) => string | number,
  options?: { resetOn?: WatchSource[] },
): Reactive<{
  rowSelection: Record<string, boolean> // bind with v-model:row-selection
  getRowId: (row: T) => string          // bind with :get-row-id
  selected: T[]                         // selected rows that are currently in `rows`
  count: number
  allSelected: boolean                   // every row in `rows` (and at least one)
  someSelected: boolean                  // some but not all: an "indeterminate" select-all
  isSelected: (row: T) => boolean
  toggle: (row: T, value?: boolean) => void // flips when `value` is omitted
  toggleAll: (value: boolean) => void       // every row in `rows`
  clear: () => void
  select: (keys: (string | number)[]) => void // replace the selection
}>
```

Without a table (cards, trees), bind the helpers:

```vue
<UCheckbox :model-value="selection.someSelected ? 'indeterminate' : selection.allSelected"
           aria-label="Select all" @update:model-value="v => selection.toggleAll(!!v)" />
<ProductCard v-for="p in rows" :selected="selection.isSelected(p)" @select="v => selection.toggle(p, v)" ... />
```

### Behavior

- **`selected` only contains rows currently in `rows`.** Deleted or filtered-out rows drop out on their own, and `count` follows.
- **`resetOn`:** the selection clears whenever one of these sources changes. Pass the list `query` so changing filters or the page clears it, and nobody acts on rows they can no longer see.
- `select(keys)` **replaces** the selection. After a batch, keep only the rows that failed:
  ```ts
  const result = await remove.executeMany(selection.selected)
  selection.select(result.failed.map(f => f.input.id!))
  ```
- The object is reactive: use `selection.count`, and don't destructure it.

---

## `<TaskFrame>`

The frame of a task-flow page ([page-patterns §5](./page-patterns.md#5-task-flow), D84, D97): a centered `UCard` from `sm` with the actions in its footer; on phones the full screen, the title at the top, the actions at the bottom above the safe area. CSS only (no `useLayoutContext`), so a server-rendered page and the browser agree. The layout gives it the height: a flex parent at least the screen tall (layouts `auth` and `account`).

Source: `app/components/TaskFrame.vue`. Slots: `header`, default, `footer` (each optional).

```vue
<TaskFrame>
  <template #header><h1 class="text-xl font-semibold">Sign in</h1></template>
  <UForm id="sign-in-form" :schema="schema" :state="state" @submit="onSubmit">…</UForm>
  <template #footer>
    <UButton type="submit" form="sign-in-form" label="Sign in" block />
  </template>
</TaskFrame>
```

The submit button is outside the form, joined with `form="<id>"`: Enter still submits.

`wide` lifts the card from `sm:max-w-sm` to `sm:max-w-3xl` for a step with side-by-side parts (the platform two-factor setup: QR code and backup codes in two columns from `md`); still one column on phones.

The `aside` slot puts a panel to the left of the card from `sm`, the two drawn as one card (`sm:max-w-2xl`, at least `sm:min-h-128`); the panel fills the height the card's content gives it and is hidden on phones. The sign-in style pages fill it with `<AuthAside title text>` (`app/components/AuthAside.vue`): the cafe photo, a large line and a line under it, an optional top row as its default slot (the account pages' cafe and light/dark button, `AccountAside`). Used by the account pages, the admin, counter and console sign-in and change-password pages (D97 follow-up). `<TaskFrameSkeleton>` and `<WorkspaceRefused>` pass an `aside` slot on, so the panel stays while the page loads or refuses the session. Not on the two-factor setup or account security (`wide`).

## `<PasswordRequirements>` and `<GeneratePasswordButton>`

The password rules as a checklist under every new-password field, and a Generate button inside it (D210): sign-up, reset password and the three change-password pages. Only the rules the server enforces, in this order: "At least 8 characters" (`PASSWORD_MIN`), "Repeat new password matches" on forms with a repeat, and last "Not a commonly used password" with its reason underneath ("Checked against passwords leaked from other websites, the first ones attackers try."): Better Auth's `haveIBeenPwned`. No composition rules (digits, capitals): those would be a new policy, an owner decision.

Source: `app/components/PasswordRequirements.vue`, `app/components/GeneratePasswordButton.vue`, `app/composables/usePasswordLeakCheck.ts`, and `app/utils/password-requirements.ts` (`passwordRequirements`, `isBreachedPassword`, `BREACHED_PASSWORD_MESSAGE`, `generatePassword`, `fillInput`). `<PasswordRequirements>` props: `password`, `confirm?` (leave out without a repeat field), `refused?` (the password the server refused as leaked), `generated?` (the last password Generate made). `<GeneratePasswordButton>` emits `generate` with a new password.

```vue
<script setup lang="ts">
const refusedPassword = ref<string>()
const generatedPassword = ref<string>()
// in the submit's catch:
if (isBreachedPassword(error)) refusedPassword.value = data.password

function fillGenerated(password: string) {
  showPassword.value = true
  generatedPassword.value = password
  fillInput(document.getElementById('new-password') as HTMLInputElement | null, password)
}
</script>

<template>
  <div class="space-y-2">
    <UFormField label="New password" name="password">
      <UInput id="new-password" v-model="state.password" :ui="{ trailing: 'pe-1' }">
        <template #trailing><GeneratePasswordButton @generate="fillGenerated" /></template>
      </UInput>
    </UFormField>
    <PasswordRequirements :password="state.password" :refused="refusedPassword" :generated="generatedPassword" />
  </div>
</template>
```

The account pages' `PasswordInput` (`autocomplete="new-password"`) has the button built in, beside its show button.

- **States:** pending (`i-lucide-circle`, muted), checking (`i-lucide-loader-circle`, spinning, muted), met (`i-lucide-circle-check`, success), failed (`i-lucide-circle-x`, error). A short password is the field's own error (on blur or submit), so its line never turns red.
- **The leaked-password line is checked while typing** (`usePasswordLeakCheck`): 400 ms after typing pauses, from 8 characters, the browser hashes the password (SHA-1, `crypto.subtle`) and asks [`GET /api/password-ranges/{prefix}`](../server/architecture.md#surfaces-and-routes) with only the hash's first 5 characters; the server asks Have I Been Pwned's range API (padded) and answers the matching suffixes; the browser compares the rest. The password never leaves the browser for this (Have I Been Pwned's k-anonymity, as Better Auth's own check). One `useApiQuery` key (`password:range`) with `watch`, so a newer prefix cancels an older request, and each answer carries its prefix, so an old answer never shows for a newer password.
- **A generated password is never looked up.** It's random (116 bits), so it can't be on the list: while the field holds exactly the `generated` one, the line is ticked at once and nothing is requested, however often Generate is pressed (each lookup is about 2,000 suffixes, some 75 KB before compression). An edit to it is checked as usual. Pages keep it in a `generatedPassword` ref, set before the field is filled (`PasswordInput` emits `generate` first).
- **No answer stays pending** ("checked when you save"): offline, the service down (503 `PASSWORD_CHECK_UNAVAILABLE`), rate limited, or a page without `crypto.subtle` (only https and localhost have it: a phone on `http://<LAN address>` doesn't check live). The server checks again on save either way; the live check is advice.
- **The server's refusal** (`PASSWORD_COMPROMISED`) is red while the field holds the refused password, also when it's typed back, whatever the live check said. The field's error reads "This password is too common. Choose another one."
- **Over 128 characters** is the field's error only; no line of its own.
- **Generate** makes four groups of five letters and digits without look-alikes (0/O, 1/l/I), like `k7Rmq-Xa3vT-9pWez-Hn4Ld`: about 116 bits from `crypto.getRandomValues`, without modulo bias. The page fills the new password (and its repeat) with `fillInput` and shows it, so it can be saved in a password manager or written down. `fillInput` sets the value and fires `input`, as typing does: the `v-model`, the checklist and the form's validation follow, and a server's error on the field clears.
- **Pressing Generate keeps the focus in the field** (`@mousedown.prevent`). A blur re-checked the field first; when that removed an error line, the centered card shrank and moved the button away before the mouse came up, and the click was lost (sign-up after a refusal; caught by `shop-account.test.ts`).
- **Screen readers:** the checklist is a list named "Password requirements", a polite live region; each line ends with a hidden ": done", ": checking", ": not yet" or ": refused". It isn't in the input's `aria-describedby`: Nuxt UI's field sets that attribute itself and replaces it with the error's id. Generate is an icon button named "Generate a strong password" with that tooltip, and says "A strong password was filled in…" through a `role="status"`.
- Group the field and the list in `space-y-2`, so the list sits under its field, not a form gap away.
- **E2e:** `mockApi` answers `GET /password-ranges/{prefix}` with nothing leaked by default; a test that wants a leaked password returns its SHA-1 suffix (`password.test.ts`).

## `<BottomActionBar>`

The one bottom action bar (D77 decision 3, D78): a page's mode bar (Select, Reorder), its Save bar or its bulk bar. The feature puts ordinary Nuxt UI buttons (and a short status text) in the slot; the bar owns only its placement:

- **Below `lg`:** fixed to the bottom of the screen, full width, with safe-area padding. While it shows, its scroll container (the panel body) gets matching bottom padding and `scroll-padding-bottom`, so the last row and a focused field are never under it. While a text field elsewhere has focus (an on-screen keyboard: `isTextEntry` in `app/utils/bottom-bar.ts`), it steps aside and comes back on blur; the padding stays, so nothing jumps. The room follows a `nav` bar that comes or goes before or after it, and a change of width class (D347).
- **From `lg`,** `expanded` decides: `inline` sits where it's placed (above the list), `pinned` sticks to the bottom of the panel (place it **last** in the body; Select and Reorder bars on Categories, Menu items and the add-on page, so they stay in view on a long list), `hidden` isn't shown (the page has the action in its navbar: the Add-on page's Save changes).
- **One bar at a time,** app-wide: the most recently opened one shows. A `nav` bar (the customer's Menu, Orders, Account below `sm`, D341; the counter's links below `md`, D344) doesn't count: an action bar sits above it. Its height is fixed, so its room is CSS (`data-bottom-nav` in `tailwind.css`): measuring it slowed the menu's first load.

It's a `role="toolbar"` named by `label`. Its only styling is Nuxt UI's surface tokens (`bg-default`, `border-default`); no blur, shadow or colors of its own. Overlays don't use it (owner, 2026-09-28): a modal's or slideover's footer is Nuxt UI's own `#footer` slot (the Options editor's Done reordering).

Source: `app/components/BottomActionBar.vue`

```vue
<template #body>
  <BottomActionBar v-if="mode === 'reorder'" label="Reorder">
    <p class="min-w-0 flex-1 text-sm text-muted">Drag a row or use its arrows.</p>
    <UButton label="Save order" icon="i-lucide-save" @click="saveOrder()" />
  </BottomActionBar>
  <!-- list… -->
</template>
```

| Prop / slot | Description |
|---|---|
| `label: string` | The toolbar's accessible name ("Bulk actions", "Reorder", "Settings actions"). |
| `open?: boolean` | Shown when true (default). `v-if` works too. |
| `expanded?: 'inline' \| 'pinned' \| 'hidden'` | Placement from `lg` (default `inline`). |
| `nav?: boolean \| 'md'` | The site's navigation: a `<nav>` of links, below `sm` on the customer's, below `md` at the counter (D344). |
| default slot | The bar's content: a flex row that wraps (`gap-2`); give text `min-w-0 flex-1`. |

## `<BulkActionsBar>`

The **Select mode** bar (page-patterns §2: selection is a mode, never always-on checkboxes; D89): "5 selected · Select all" and *your actions* ("None selected" while nothing is). A [`BottomActionBar`](#bottomactionbar): fixed to the bottom of the screen below `lg`, inline where it's placed from `lg` (under the status tabs). Render it while the page is in Select mode (`v-if`), so it shows with nothing selected too. It's a `role="toolbar"` named "Bulk actions". **It carries actions only (D129):** the page's **Select** toolbar button is a toggle (it reads **Cancel**, "Cancel selection", while selecting; `S` toggles too), and Escape leaves the mode. On phones the count has its own line and the actions share the next in equal widths. The page owns the mode: the toggle, checkboxes and the name selecting while in it, the ⋮ menus hidden, Escape (a plain keydown listener, like Categories). Used by Categories and Menu items, both `pinned`.

Source: `app/components/BulkActionsBar.vue`

```vue
<template #body>
  <StatusTabs v-model="filters.status" :tabs="TABS" :counts="counts" />
  <BulkActionsBar
    v-if="selecting"
    :count="selection.count"
    :all-selected="selection.allSelected"
    @toggle-all="selection.toggleAll(!selection.allSelected)"
  >
    <UButton label="Archive selected" icon="i-lucide-archive" color="neutral" variant="subtle" :disabled="!selection.count" @click="archiveSelected" />
  </BulkActionsBar>
  <!-- list… -->
</template>
```

| Prop / slot / event | Description |
|---|---|
| `count: number` | Number of selected rows. |
| `allSelected: boolean` | Whether every selectable row is selected: the link reads "Unselect all". |
| default slot | Action buttons; disable them while `count` is 0. |
| `@toggle-all` | Clicked Select all / Unselect all. |

## `useLayoutContext`

The viewport's width class for choices CSS can't make (D77, [responsive-layout §1](./responsive-layout.md#constrained-surfaces-container-queries)): `fullscreen` on a `UModal`, a `UDrawer` instead of a dropdown, which URL a list opens, or which of two collections to mount (Staff's rows vs its table, D79: one tree in the DOM instead of two hidden by CSS). Everything CSS can express uses Tailwind's `sm:`/`lg:` variants or container queries instead.

Source: `app/composables/useLayoutContext.ts`

```ts
const { isCompact, isExpanded } = useLayoutContext()
// <UModal :fullscreen="isCompact">
```

| Returns | Description |
|---|---|
| `isCompact: Ref<boolean>` | Narrower than Tailwind's `sm` (`width < 40rem`, 640px at the default font size). |
| `isExpanded: Ref<boolean>` | Tailwind's `lg` and wider (`width >= 64rem`). |
| `isTablet: Ref<boolean>` | Tailwind's `md` and wider (`width >= 48rem`, 768px): the counter's tablet screen (D344), nowhere else. |

The queries are Tailwind's own breakpoints in `rem`, so JavaScript and CSS switch at the same width even with a larger browser font. Width only: never the user agent, touch or hover.

### `useSelectSearch`

The `search-input` prop for a `USelectMenu`: the search box is focused on open only from `lg` (≥ 1024px), so a phone or tablet does not raise the on-screen keyboard over the list. Source: `app/composables/useSelectSearch.ts`.

```vue
<script setup lang="ts">
const searchInput = useSelectSearch({ placeholder: 'Search time zones…' }) // or a getter for reactive values
</script>
<USelectMenu :search-input="searchInput" … />
```

---

## `previewList` and `pluralize`

Text helpers for confirmations and summaries.

Source: `app/utils/text.ts`

```ts signature
function previewList(items: string[], max?: number): string // max: 5
function pluralize(count: number, [one, many]: [string, string]): string
```

```ts
previewList(['Coffee', 'Tea', 'Juice'])                    // 'Coffee, Tea, Juice'
previewList(['A', 'B', 'C', 'D', 'E', 'F', 'G'])           // 'A, B, C, D, E and 2 more'
pluralize(1, ['category', 'categories'])                   // '1 category'
pluralize(3, ['category', 'categories'])                   // '3 categories'
```

Typical use, in a batch confirmation:

```ts
confirm: categories => ({
  title: `Delete ${pluralize(categories.length, ['category', 'categories'])}?`,
  description: `${previewList(categories.map(c => c.name))}. This cannot be undone.`,
  confirmLabel: 'Delete',
  danger: true,
}),
```

---

`changeText(current, previous)` is the change against a previous number for a `<StatCard>`: `{ text: '+12%', up: true }`, `{ text: '−8%', up: false }`, or `null` when there's nothing to compare with (previous 0). Reports' Summary and the home page use it.

## `<SearchInput>`

Search box for list toolbars. Searches **as you type**, after a pause, so it doesn't call the API on every keystroke.

The component exposes `apply()` to commit the trimmed text immediately. Sales by item calls it before building the CSV request.

Source: `app/components/SearchInput.vue` (VueUse `watchDebounced`). E2E: `test/e2e/list-page.test.ts`.

```vue
<SearchInput v-model="filters.search" placeholder="Search categories…" class="w-64" />
```

| Prop | Type | Default | Meaning |
|---|---|---|---|
| `v-model` | `string` | `''` | Receives the **trimmed** text |
| `placeholder` | `string` | `'Search…'` | Also its accessible name (`searchbox` role) |
| `delay` | `number` | `300` | ms without typing before it applies |

- **Enter** applies at once. The **✕** button clears and applies at once.
- If the model changes from outside (Clear filters, URL, back/forward), the box shows the new value. Typing a trailing space doesn't count as a change.
- Stale responses can't win: `useAsyncData` cancels the previous request when the query changes.

---

## `<ListEmptyState>`

Content for `UTable`'s `#empty` slot. It tells "nothing exists yet" apart from "the filters hide everything".

Source: `app/components/ListEmptyState.vue`

```vue
<UTable :data="rows" :loading="loading">
  <template #loading>Loading categories…</template>
  <template #empty>
    <ListEmptyState noun="categories" :filtered="isFiltered" create-label="New category"
                    @create="openForm()" @clear="clearFilters()" />
  </template>
</UTable>
```

| Prop / event | Meaning |
|---|---|
| `noun` | Plural, lower case (`'categories'`) |
| `filtered` | `usePaginatedQuery().isFiltered` |
| `create-label` | Create button label. Omit on lists where users can't create (e.g. orders) |
| `@create` / `@clear` | Create clicked / Clear filters clicked |

| State | Shows |
|---|---|
| No filters, no rows | "No categories yet" + create button |
| Filters active, no rows | "No categories match your filters" + **Clear filters** |

- **Always fill UTable's `#loading` slot too.** Without it the table shows the empty state during the first load, so "No categories yet" flashes before the data arrives.

---

## Keyboard shortcuts

Source: `app/composables/useShortcuts.ts`, `app/components/ShortcutsHelp.vue`. Built on Nuxt UI `defineShortcuts`: keys like `n`, `/`, `meta_enter` (`meta` = ⌘ on macOS, Ctrl elsewhere). Every shortcut and its cases: [App-wide behavior → Keyboard shortcuts](./app-behavior.md#keyboard-shortcuts).

```ts signature
function usePageShortcuts(config: Record<string, () => void>): void
function useSubmitShortcut(submit: () => void): void
const SHORTCUTS: readonly { kbds: readonly string[], label: string }[]
```

- **`usePageShortcuts`**: page-level keys. They don't fire while typing in an input, or while a dialog, menu or open select is on screen.
- **`useSubmitShortcut`**: Ctrl/⌘+Enter, also while typing. Does nothing when another dialog is stacked on top.
- **`SHORTCUTS`**: the list `<ShortcutsHelp>` shows (`?`). Add every new shortcut to it.

```vue
<!-- List page -->
<script setup lang="ts">
usePageShortcuts({ n: () => openForm() })
</script>
<template>
  <UTooltip text="New category" :kbds="['n']">
    <UButton label="New category" icon="i-lucide-plus" @click="openForm()" />
  </UTooltip>
</template>
```

```vue
<!-- Form modal -->
<script setup lang="ts">
const form = useTemplateRef('form')
useSubmitShortcut(() => form.value?.submit()) // UForm.submit() runs validation first
</script>
<template>
  <UForm ref="form" ...>...</UForm>
  <UTooltip text="Save" :kbds="['meta', 'enter']">
    <UButton type="submit" label="Save" />
  </UTooltip>
</template>
```

`<SearchInput>` registers `/` itself.

---

## `<StatusTabs>`

Status filter as tabs with counts, "All 3 · Active 2 · Archived 1" (Shopify-style views). Binds to the list's status filter (`ANY` = "All"). The tabs sit in a `role="group"` named "Status" (`UTabs` can't name its `tablist`). Each resource names its own statuses: they differ (`active` / `archived`; menu items add `draft`), so there's no shared status constant or badge.

Source: `app/components/StatusTabs.vue`

```vue
<StatusTabs
  v-model="filters.status"
  :tabs="[{ label: 'Active', value: 'active' }, { label: 'Archived', value: 'archived' }]"
  :counts="{ all: 3, active: 2, archived: 1 }"
/>
```

| Prop | Description |
|---|---|
| `v-model` | The filter value: a status or `ANY` |
| `tabs` | The statuses after "All", `{ label, value }[]` |
| `counts` | Keyed by the tab values plus `all`; badges appear once known |
| `disabled` | e.g. while an unsaved order locks the filters |

Labels are never cut (D128): a row that doesn't fit scrolls sideways (no scrollbar shown), and the chosen status is brought to the middle of the row ([`useCenteredTab`](#usecenteredtab)); only the row scrolls, never the page.

Counts: a list loaded whole (Categories, the libraries) counts on the client; a paginated one reads them from a counts endpoint grouped by status, in one request with the list's filters, keyed `<feature>:counts` so `invalidate(feature)` refreshes it (`useItemCounts` and `GET /admin/menu/items/counts` in the products feature; not one `pageSize: 1` list request per status).

---

## Money: `toMinor`, `fromMinor`, `formatMinor`, `formatPrice`, `PRICE_FORMAT`, `formatRiel`

The API stores prices as integer cents of USD (`priceMinor`, `priceDeltaMinor`); forms and the display work in dollars. Convert only at the boundary: `toMinor` when sending, `fromMinor` when filling a form.

Source: `app/utils/money.ts` (moved from the products feature when Add-ons became the second screen with prices, D68; `formatRiel` from the counter and reports when four features had a copy). Tests: `test/unit/money.test.ts`.

```ts
toMinor(4.2) // 420 (half up, without floating-point noise: toMinor(1.005) is 101)
fromMinor(420) // 4.2
formatMinor(420) // "$4.20"; formatMinor(null) → "—"
formatPrice(4.2) // "$4.20" (dollars)
formatRiel(35900) // "៛35,900" (whole riel: cash at the counter, KHQR, reports)
```

```vue
<UInputNumber :model-value="row.price" :format-options="PRICE_FORMAT" :min="0" :step="0.05" />
```

Auto-imported in components. Pure files that are unit-tested in Node (`schemas/*.ts`) import it explicitly: `import { toMinor } from '~/utils/money'` (the unit project has the `~` alias).

---

## `<ListSkeleton>`

Placeholder rows or cards while a list loads for the first time, instead of "Loading…" text, so nothing jumps when the data arrives. `role="status"` with the label for screen readers.

Source: `app/components/ListSkeleton.vue`

```vue
<ListSkeleton v-if="loading" label="Loading menu items…" variant="card" />
```

| Prop | Default | |
|---|---|---|
| `label` | | Read by screen readers ("Loading menu items…") |
| `variant` | `'row'` | `'row'` or `'card'` |
| `count` | `5` | How many placeholders |

> Drive it with `useApiQuery`'s `loading`, and **don't give that query an empty-list `default`**: `loading` means "pending with no data yet", and `[]` counts as data, so the empty state would flash instead (a bug found by e2e, D37).

---

## `<RefreshBar>` and `useRefreshIndicator`

A refetch behind content already shown (`useApiQuery().refreshing`: a filter, search, sort, page or period changed, or the data went stale). A thin moving bar (indeterminate `UProgress`) overlays the header's bottom edge, and the panel's body fades to 60% until the new data arrives. It stays usable. Screen readers hear "Updating…" (D206).

Source: `app/components/RefreshBar.vue`, `app/composables/useRefreshIndicator.ts`, the dimming in `app/assets/css/tailwind.css`. Unit: `test/unit/refresh-indicator.test.ts`.

```vue
<UDashboardPanel id="staff">
  <template #header>
    <UDashboardNavbar title="Staff" />
    <UDashboardToolbar>…</UDashboardToolbar>
    <RefreshBar :active="refreshing" />
  </template>
  …
```

- **Last in the `#header` slot**, a direct child of the panel, never inside a toolbar. The dimming is CSS that looks for a panel (`[data-slot=root]`) with an active bar as a direct child, and dims that panel's `[data-slot=body]`. Nothing to wire on the body.
- **Timing** (`useRefreshIndicator`): nothing for a refresh under 150ms (`REFRESH_SHOW_DELAY`); once shown, at least 300ms (`REFRESH_MIN_SHOWN`); a new refresh while it's showing keeps it on, so typing in the search box doesn't make it blink.
- **Where there's no panel header** (a tab's content, like the branch's Tables tab), use the composable directly: `const showRefreshing = useRefreshIndicator(refreshing)`, then `<SearchInput :loading="showRefreshing">` and `opacity-60` + `aria-busy` on the list.
- **Reports** also pass `refreshing` to `ReportHeader`: "Updated 2:35 PM" reads "Updating…" in place.
- Not for a button the person pressed (Refresh, Save): that button shows its own `loading`. Not for the first load: that's `<ListSkeleton>`.

## Dates and times: `formatDate`, `formatShortDate`, `formatTime`, `formatDateTime`, `formatShortDateTime`, `formatDay`

Every timestamp on screen, in one style (D195): the day first, the 12-hour clock. Source: `app/utils/date-format.ts` (auto-imported; unit-tested code imports it from `~/utils/date-format`). Tests: `test/unit/date-format.test.ts`.

| Helper | Output |
|---|---|
| `formatDate(at)` | `"21 Oct 2026"` |
| `formatShortDate(at)` | `"21 Oct"` (this year's activity) |
| `formatTime(at)` | `"9:05 AM"` |
| `formatDateTime(at)` | `"21 Oct 2026, 9:05 AM"` |
| `formatShortDateTime(at)` | `"21 Oct, 9:05 AM"`; `{ weekday: true }`: `"Wed 21 Oct, 9:05 AM"` (also `formatShortDate`) |
| `formatDay('2026-10-21')` | `"Wed 21 Oct 2026"`: a calendar day, the same in every zone |
| `formatTimeAgo(at)` | `"2 hours ago"`, `"yesterday"`, `"just now"`: the console's lists and the Staff page's Last active here (moved from the platform feature when Staff needed it, D248). The counter keeps its own shorter `"4 min ago"` (`features/counter/utils/counter.ts`) |

`at` is an ISO string, epoch milliseconds or a `Date`. Pass `{ timeZone }` (a branch's or the cafe's zone) to show that zone's day and time; without it, this device's. ESLint refuses formatting a date by hand in `app/` (`toLocaleDateString`, `toLocaleTimeString`, `toLocaleString` with date options, `new Intl.DateTimeFormat`, in scripts and templates): a second style would creep back in. Numbers (`count.toLocaleString('en-US')`) are fine. A `YYYY-MM-DD` key that is never shown may disable the rule on its line, saying so.

```ts
formatDateTime(order.placedAt, { timeZone: branch.timezone }) // "21 Oct 2026, 9:05 AM"
```

## Times of day: `formatClock`, `timeRange`, `isOvernight`, `minuteToTime`, `timeToMinute`

Weekly windows (availability rules, branch hours) are minutes after midnight in the branch's local time. These helpers show them and bind them to `<TimeInput>` (D91). Source: `app/utils/clock.ts` (auto-imported; unit-tested code imports it from `~/utils/clock`); the last two are in `app/utils/clock-input.ts`, so a page that only shows times doesn't load the calendar library (D313).

| Helper | Does |
|---|---|
| `formatClock(450)` | `"7:30 AM"`; `0` and `1440` are `"12:00 AM"` |
| `timeRange(start, end)` | `"7:00 AM – 11:00 AM"`, `"All day"` for 0–1440 |
| `isOvernight(start, end)` | An end before the start runs into the next day (an end of 12:00 AM doesn't) |
| `minuteToTime(minute?)` / `timeToMinute(time)` | Minutes ↔ `<TimeInput>`'s `Time` value (`undefined` when empty) |

**`<TimeInput>`** (`app/components/TimeInput.vue`, D165) is `UInputTime` with every prop, event and slot, plus one change: **a tap or click on AM/PM switches it** (the time moves by 12 hours; nothing while empty). Reka changes AM/PM only from the keyboard (A, P, the arrows), and a phone's keyboard sends none of them (Android reports letters as "Unidentified"). `UInputTime` elsewhere is a lint error.

```vue
<TimeInput
  :model-value="minuteToTime(window.start)"
  :hour-cycle="12"
  aria-label="Opens"
  @update:model-value="value => window.start = timeToMinute(value)"
/>
```

**`<DateTimeInput>`** (`app/components/DateTimeInput.vue`) is a day plus a time of day in one field, replacing `type="datetime-local"` (a lint error: the browser's picker looks different everywhere and can't be themed). A button shows "Mon, 19 Oct 2026, 12:00 PM" and opens a `UCalendar` with a `<TimeInput>` under it: a popover from `sm`, a bottom sheet (`<AppDrawer>`, full-width calendar, Cancel / Done) on phones, like the report period picker. What's picked previews on the button, but **only Done sets the value**; closing any other way keeps the previous one. `v-model` is the same `YYYY-MM-DDTHH:mm` string in the device's time (`''` while empty); choosing a day keeps the time (12:00 PM when empty). `min`/`max` (same format) grey out days only, so validate the whole value in the form's rules.

```vue
<DateTimeInput
  v-model="form.at"
  label="Date and time"
  :min="localInputValue(new Date())"
/>
```

**`<DayInput>`** (`app/components/DayInput.vue`) is one calendar day (`YYYY-MM-DD`), the same in every time zone: a button shows "Mon 19 Oct 2026" and opens a `UCalendar`. `label` names it, `min` greys out earlier days. Used by a promotion's dates and a cafe's plan.

---

## `useReorderTransition`

The slide of a reorder list (D165): a row moved by its chevrons or ↑/↓ on its handle slides to its new place; a drag doesn't (Sortable animates it, and the dropped row is already there). Off for `prefers-reduced-motion`. Source: `app/composables/useReorderTransition.ts`, the `.reorder-move` class in `app/assets/css/tailwind.css`.

```ts
const { moveClass, onStart, onEnd } = useReorderTransition(() => mode.value === 'reorder')
const sortable = useSortable(listEl, [], { handle: '[data-handle]', onStart, onEnd, onUpdate })
```

```vue
<ol ref="listEl">
  <!-- no tag: the rows stay the Sortable list's children -->
  <TransitionGroup :move-class="moveClass">
    <Row v-for="row in rows" :key="row.id" />
  </TransitionGroup>
</ol>
```

The argument turns the slide on (only while reordering, so a filter or refresh never animates). Rows need stable keys (an index key moves contents, not rows). The move buttons use `i-lucide-chevron-up` / `i-lucide-chevron-down`.

---

## `useListTransition`

The enter and leave of a list whose rows come and go with the data (D263): a row added fades in; a row removed fades out pinned where it stood (absolute, `aria-hidden`, `inert`) while the rows after it slide up. Enter and slide 200 ms, leave 140 ms ([curves, D268](./ui.md#11-motion)), never on the first render, none for `prefers-reduced-motion` (the composable turns `css` off). Source: `app/composables/useListTransition.ts`, the `.list-*` classes in `app/assets/css/tailwind.css`. Used by the order's lines (`OrderLines`) and the counter's queue.

```ts
const listTransition = useListTransition({ instantWhen: [search, tab] })
```

```vue
<TransitionGroup tag="ul" class="relative flex flex-col gap-3" v-bind="listTransition">
  <li v-for="line in lines" :key="line.key">…</li>
</TransitionGroup>
```

- Rows that leave in one render ("Clear order") go one after another, 40 ms apart (from the ninth, together); each is pinned where it stood before any was taken out of the flow. To keep the container until the last row has gone, count `@before-leave` / `@after-leave` beside `v-bind` (Vue merges the handlers), as `OrderLines` does.
- `instantWhen`: the values that change *which* rows show (a search, a tab, a branch, the layout). While one changes, rows appear and go at once.
- Rows need stable keys (ids); other children of the group (an empty state) need their own `key`. The container is `relative`, so the leaving row is pinned inside it.
- Not for reorder lists (`useReorderTransition`) or tables (`UTable` owns its rows).
- **Testing:** a leaving row stays in the DOM for 200 ms, hidden from roles. Read a removal's state in the page on the next task (`await new Promise(r => setTimeout(r))` inside `evaluate`), not with a later round trip; `page.emulateMedia({ reducedMotion: 'reduce' })` removes rows at once.

---

## `<OrderLinePromotion>`

An order line's promotion as it was sold (D163): "20% off · Coffee week · was $7.00", in the error colour with a badge icon; nothing without one. The customer's order page, the counter's order panel and Finished today, and Order history put it under the line's detail.

Source: `app/components/OrderLinePromotion.vue`

```vue
<OrderLinePromotion :line="line" />
```

| Prop | Description |
|---|---|
| `line` | `{ quantity, regularUnitPriceMinor, promotion: { name, label } \| null }`: an `OrderLine` or a report's line |

---

## `<StatCard>`

One number on a page (ui.md §8, D126): the look of Nuxt UI's `subtle` card (`bg-elevated/50` with a light ring), a muted label, the value large, an optional change and icon. It renders one `div` holding its `dt`/`dd` (since D163: a `UCard` nested them too deep for a `<dl>`, an axe finding), so place it in a `<dl>`; the default slot may hold only `dd`s.

Source: `app/components/StatCard.vue`

```vue
<dl class="grid grid-cols-2 gap-3 lg:grid-cols-4">
  <StatCard label="Paid sales" :value="formatMinor(paid)" :change="{ text: '+12%', up: true }" change-label="vs yesterday" />
  <StatCard label="Refunds" :value="negativeMinor(refunds)">
    <template #value><span class="text-base font-normal text-muted">(2)</span></template>
  </StatCard>
</dl>
```

| Prop / slot | Description |
|---|---|
| `label`, `value` | The muted label and the formatted value |
| `icon` | Optional, beside the label |
| `change`, `changeLabel` | `{ text, up }`: green when up, red when down; "vs yesterday" in muted text |
| `#value` | Added after the value (a count in brackets) |
| default slot | Below, for a note (`dd` elements) |

---

## `<RecordSelect>`

A dropdown of the cafe's records (ui.md §14, D126): `USelectMenu` with a search box and virtual scroll. Search matches anywhere in the label; `pinned` values stay first and are never filtered out; no match says "No {noun} match “…”" (a row of its own when pinned rows remain). Attributes (`aria-label`, `placeholder`, `loading`, `disabled`, `multiple`, …) go to the select. Its trigger is a button (`aria-haspopup="listbox"`): in e2e, `getByRole('button', { name, exact: true })`, and wait for the `listbox` to close after picking before typing elsewhere (it hands focus back to its button as it closes).

Source: `app/components/RecordSelect.vue`. Used by `CategorySelect`, `AvailabilityRuleSelect`, and the branch and category filters. Its trigger has `role="combobox"` (D152): find it in tests with `getByRole('combobox', { name })`.

Width: the menu is at least as wide as its longest label (estimated in `ch`, since virtual rows can't size it), but never wider than the screen less a 1rem gutter each side; longer labels truncate. The cap goes inside `min-width` (`min(…, 100vw - 2rem)`), because CSS lets `min-width` win over `max-width`. Tested at 320 px with a long category path (`products.test.ts`, toolbar at every width).

```vue
<RecordSelect v-model="filters.branchId" :items="branchItems" noun="branches" :pinned="[ANY]" aria-label="Branch" />
```

| Prop | Description |
|---|---|
| `v-model` | A value, or values with `multiple` |
| `items` | `{ label, value, disabled? }[]` |
| `noun` | Plural: "Search branches…", "No branches match" |
| `pinned` | Values always shown above the matches ("All", "None") |

---

## `<AppDrawer>`

`UDrawer` without dragging (ui.md §8, D126): no handle, `handle-only`, so the sheet never moves under a finger; its X is on unless `:close="false"`. Back closes it (D201), with `routed` and `@back` as [`<AppModal>`](#appmodal-and-appslideover)'s. Every other prop, event and slot is `UDrawer`'s, also through `<component :is>` (`resolveComponent('AppDrawer')`). `UDrawer` itself is a lint error outside this file.

Source: `app/components/AppDrawer.vue`

```vue
<AppDrawer v-model:open="open" title="Filters">
  <UButton label="Filters" />
  <template #body>…</template>
</AppDrawer>
```

---

## `<AppModal>` and `<AppSlideover>`

`UModal` and `USlideover` that Back closes (ui.md → Overlays, D201): a phone's Back or edge swipe closes the one on top like Escape and stays on the page. Every prop, event and slot is Nuxt UI's, also through `<component :is>` (`resolveComponent('AppModal')`); `UModal` and `USlideover` are lint errors elsewhere. Two additions:

- `routed`: the page keeps the overlay in its address (`?item=` on Menu items, `?order=` on Order history), so Back is already the route change that closes it: no entry of its own (two would need two Backs).
- `@back`: what Back does instead. Without it Back closes a dismissible overlay and does nothing to one with `:dismissible="false"` (a password shown once). `ConfirmDialog` takes it as Cancel.

Sources: `app/components/AppModal.vue`, `app/components/AppSlideover.vue`

```vue
<AppModal v-model:open="open" title="New table">
  <template #body>…</template>
</AppModal>
```

### `useOverlayBack`

For Nuxt UI's own overlays, which the wrappers can't reach: `useOverlayBack(open, onBack)` gives the overlay an entry while `open` is true and calls `onBack` on Back. The layouts use it for the sidebar's phone menu, `AdminSearch` for the search palette, `AssistantPanel` below `lg`.

Source: `app/composables/useOverlayBack.ts`

```ts
useOverlayBack(open, () => {
  open.value = false
})
```

**How it works and its edges** (`app/utils/overlay-history.ts`, unit `test/unit/overlay-history.test.ts`, e2e `test/e2e/overlay-back.test.ts`): the entry is a copy of the page's history state, so its position is the page's. Vue Router's entries never share a position, so a `popstate` between equal positions is ours, kept from the router (a custom history in `app/router.options.ts`). Back puts the top overlay's entry back at once, then calls `onBack`: an overlay that stays open (unsaved input, Keep editing) still has one. A route change steps back over our entries before the router writes its own (`plugins/overlay-history.client.ts`, after the other guards); overlays still open get new ones. Every traversal, `router.back()` included, goes through one queue. An entry left behind (a reload with an overlay open, Forward after closing one) is stepped off. Opening an overlay drops the browser's Forward history, like any navigation. Chrome skips entries pushed without a recent tap: an overlay opened on load, or one kept open after Back, may be skipped by a later Back, which then leaves the page and the unsaved-changes guard asks.

---

## `useDialogFile`

A dialog whose code is loaded apart from its page (D313). `open(show, failed?)` loads the file, then calls `show` with the component. A file that can't be downloaded shows an error toast and opens nothing, so the next tap tries again; `failed` undoes what the page set for the dialog (its address). Of several taps while it loads only the last counts, and none does once the page is gone. `warm` also fetches it ahead: once the page is quiet, the condition holds and the photos on screen are there (D314). `true` on a server-rendered page; on a list that loads in the browser, that it has loaded (`() => !loading.value`).

Source: `app/composables/useDialogFile.ts`. Tests: e2e `shop-menu.test.ts`, `products.test.ts`, `assistant.test.ts`, `page-preload.test.ts`.

```ts
const withReorder = useDialogFile(() => import('./ReorderModal.vue'), 'Could not open Reorder', { warm: () => !loading.value })
const openReorder = () => withReorder(modal => overlay.create(modal, { destroyOnClose: true }).open())
```

## `useInstallApp`

"Install app" in the counter's and the admin's user menus (D203). `installed` is true inside the installed app (`display-mode: standalone`, or Safari's `navigator.standalone`): hide the item then. `install(appName)` opens the browser's own install dialog when Chrome or Edge offered one (`beforeinstallprompt`, kept by `plugins/install-prompt.client.ts`; Chrome doesn't offer it to a site without a service worker, D202), else `<InstallAppModal>` with the steps for this device (`installPlatform`, `INSTALL_STEPS` in `app/utils/install-app.ts`: Android, iPhone/iPad, computer). The device only changes the text, never a layout.

Source: `app/composables/useInstallApp.ts`, `app/components/InstallAppModal.vue`. Tests: unit `install-app.test.ts`, e2e `install-app.test.ts`.

```ts
const installApp = useInstallApp()
const items = computed(() => installApp.installed.value
  ? []
  : [{ label: 'Install app', icon: 'i-lucide-monitor-smartphone', onSelect: () => void installApp.install('NUK Cafe Counter') }])
```

## `<ToolbarTabs>`

Tabs in a `UDashboardToolbar` (ui.md §15, D126): the tabs drop their own line and sit on the toolbar's, the active underline right above it.

Source: `app/components/ToolbarTabs.vue`

```vue
<UDashboardToolbar>
  <ToolbarTabs v-model="tab" :items="tabs" aria-label="Branch sections" />
</UDashboardToolbar>
```

---

## `useUrlTab`

A page's tab kept in the URL (ui.md §15, D126). The first tab is the default and leaves the URL clean. Switching replaces the URL with `history.replaceState` (keeping Vue Router's `state.current` in step), not a route change: Back still leaves the page, and the unsaved-changes guard, which asks on every navigation, doesn't ask when a tab with a draft is only hidden. A page that redirects to the tab's page passes the query on (the Branch list).

Source: `app/composables/useUrlTab.ts`

```ts
const tab = useUrlTab(['settings', 'tables'] as const)            // ?tab=tables
const section = useUrlTab(ITEM_FORM_SECTIONS.map(s => s.value), 'section')
```

---

## `<QrCode>`

A QR code as an inline SVG, dark on light in both themes (scanners need the contrast, so the colors belong to the image): a table's link (D91), an order's KHQR at the counter (D130). `role="img"` named by `label`. The drawing is `qrImage(value)` (`uqr`, error correction M, a four-module quiet zone). The table downloads add names around it: `app/features/branches/utils/qr-picture.ts` (D339).

Source: `app/components/QrCode.vue`, `app/utils/qr-code.ts` (both auto-imported). Tests: `test/unit/qr-code.test.ts`.

```vue
<QrCode :value="charge.qr" :label="`KHQR for order 042, $8.75`" class="w-56" />
```

---

## `useSiteAddress` and `useSharePreview`

`useSiteAddress()` gives a page's public address for what leaves the app, such as a printed QR code: on the address in `NUXT_PUBLIC_SITE_URL`, never the address bar's, which can be another origin. `undefined` where none is set (a local machine), so say so instead of printing a wrong code.

`useSharePreview(() => ({ title, description, address, picture }))` sets what Facebook and Telegram show for a link (D339). They run no scripts: call it on a server-rendered page, with data the server already has. Only a JPEG or PNG `picture` is used; without one, the app's own (`/pwa/icon-512.png`).

Source: `app/composables/useSiteAddress.ts`, `app/composables/useSharePreview.ts`. Tests: `test/unit/share-preview.test.ts`, `shop-menu.test.ts`, `platform-home.test.ts`, `cafe-moved.test.ts`.

---

## `<PhoneInput>`

A phone number (D127): the country (a flag, a searchable `USelectMenu`) and the number, whose dial code leads the input, as one `UFieldGroup`. People type or paste anything, Khmer digits too (D338); the form's schema decides validity with `parsePhone(text, country)` from `#shared/contracts/phone` (the server checks the same rules on the E.164 it receives). A full number typed or pasted (`+852 9123 4567`, `00855…`, `855…`) switches the country and keeps the local part; leaving the field drops a trunk 0 and groups the digits (`012345678` → `12 345 678`). Nuxt UI hands a `UFormField`'s id and name to every control under it, so the menu lives in `PhoneInputCountry`, which provides no form field below it: the id, name and label stay the number's (side by side without it the field's id lands twice and the label points at the menu).

Source: `app/components/PhoneInput.vue`, `PhoneInputCountry.vue`; the rules in `shared/contracts/phone.ts` (`PHONE_COUNTRIES`, `parsePhone`, `formatPhone`, `phoneSchema`).

```vue
<UFormField label="Phone" name="phone">
  <PhoneInput v-model="state.phone" v-model:country="state.phoneCountry" />
</UFormField>
```

| Piece | Description |
|---|---|
| `v-model` | The number as typed (`12 345 678`) |
| `v-model:country` | `'KH' \| 'HK' \| 'AR'` |
| `parsePhone(text, country?)` | `{ ok: true, e164, country, national, local }` or `{ ok: false, reason, message }` ("Enter a valid Cambodian phone number", "Only Cambodia, Hong Kong or Argentina numbers for now"); without `country` only a full `+…` number reads |
| `phoneSchema` | A request field: a full number in a supported country → E.164; blank or `null` → `null` |
| `formatPhone(e164)` | `+855 12 345 678` for display |

A form keeps `phone` and `phoneCountry` in its draft, validates them together (`v.forward(v.partialCheck(…), ['phone'])`, the Branch form), and sends `parsePhone(…).e164`.

---

## `<ImageInput>`

An image for a record (the cafe's logo, D143, cropped square with `crop-ratio`, D180; a table look's photo, 4:3, D273; a menu item's photo has its own editor since D158, `PhotoEditorModal` in the products feature): a preview with Upload / Replace / Remove. A picked file is checked (JPEG, PNG or WebP; at most `IMAGE_MAX_ORIGINAL_BYTES` before shrinking), made smaller in the browser (the longest side at most `max-edge`, default 1600 px, WebP; D122), checked against `IMAGE_MAX_BYTES`, and uploaded at once through `useImageUpload()` (`POST /admin/media`, mutation `media:upload`, keyed per input). The form then holds the upload's `url` (the preview) and asset `id` (what the record saves); Remove clears both (saved as `null`). A form waits for `uploading` before saving.

Source: `app/components/ImageInput.vue`, `app/composables/useImageUpload.ts`, `app/utils/shrink-image.ts` (all auto-imported).

```vue
<UFormField label="Logo" name="logoId">
  <ImageInput v-model:image-url="state.logoUrl" v-model:image-id="state.logoId" v-model:uploading="uploading" alt="Cafe logo" noun="logo" />
</UFormField>
```

| Prop / model | Description |
|---|---|
| `alt` | The preview's text alternative ("Menu item image", "Cafe logo"); required |
| `noun` | The word on the buttons: "Upload logo", "Replace logo" (default `image`) |
| `disabled` | While the form saves |
| `v-model:image-url`, `v-model:image-id` | The upload's `url` and asset `id`; `undefined` for none |
| `v-model:uploading` | True while the file is being shrunk or uploaded |
| `crop-ratio` | Width ÷ height to crop every picked photo to (`1` square, `4 / 5` portrait). The crop modal opens after picking and the cropped file is uploaded (already small, not shrunk again). Without it the photo is uploaded whole |
| `max-edge` | The uploaded file's longest side, at most (default 1600 px). The cafe's logo uses 256: it is only shown at 20 to 48 px (D310) |

The server attaches the asset when the record is saved and releases the one it replaced (the media feature); an upload never saved is purged after 24 hours.

### `<ImageCropModal>`

Crops a picked photo to one shape (D180), for any photo upload. The photo is dragged and zoomed inside a frame of `aspectRatio` (drag, wheel, slider, arrow keys, + and −; it always fills the frame), with Rotate and Reset. **Use photo** makes the cropped file in the browser (WebP, JPEG where WebP can't be written; the longest side at most `maxEdge`, default 1600, never enlarged) and closes with it. Opened with `useOverlay`, a new instance each time; the result is the `File` or `null` when closed without one. It takes a file already checked for type and size; a file the browser can't open shows the error with Cancel only. Menu photos keep `PhotoEditorModal` (two views, D158). `isNearRatio(size, ratio)` (`image-crop.ts`) tells a photo that is already the shape, so a caller can skip the dialog (the poster does).

Source: `app/components/ImageCropModal.vue`; geometry `app/utils/image-crop.ts` (pure, `test/unit/image-crop.test.ts`); canvas `app/utils/image-canvas.ts`.

```ts
const cropped = await useOverlay().create(ImageCropModal, { destroyOnClose: true })
  .open({ file, aspectRatio: 4 / 5, title: 'Crop the poster' }).result
```

| Prop | Description |
|---|---|
| `file` | The photo to crop; required |
| `aspectRatio` | Width ÷ height of the frame (default `1`) |
| `title`, `description` | The dialog's heading and line (default "Crop photo") |
| `maxEdge` | The cropped file's longest side, at most (default 1600) |
| `quality` | The encoder's quality, 0 to 1 (default as for every upload; the poster uses 0.92 to keep text sharp) |
| `keepLabel` | Adds a button that closes with the picked `file` itself, uncropped: for designs that must stay whole (the promotion poster's "Keep whole poster"). Redraw it with `redrawPhoto` before uploading: the file still has its hidden data (D334) |

---

## `<MenuItemImage>`

A menu item's photo wherever it's shown (D158), chosen by **where it's used**, not by the screen: `usage="card"` (the 480 px square: menu cards, checkout, orders, the form's preview) or `usage="detail"` (the 4:3 photo: the item's page, the admin grid; `srcset` with the 600 px and 1200 px files and `sizes`). While it loads, the photo's tiny blurred placeholder fills the box, then the photo replaces it, without a fade (D314; the server-rendered page shows it as soon as it arrives, so hydration matches). Lazy unless `eager` (the one photo that must show at once: the item page). No photo, or one that fails to load: `icon`. The parent gives the box its size and shape; the photo covers it.

Source: `app/components/MenuItemImage.vue` (auto-imported).

```vue
<MenuItemImage :image="item.image" :src="item.imageUrl" usage="detail" eager class="aspect-4/3 w-full rounded-lg" />
<MenuItemImage :src="line.imageUrl" usage="card" class="size-14 rounded-md" />
```

| Prop | Description |
|---|---|
| `image` | `MenuImage` (`card`, `detail`, `detailSmall`, `placeholder`) from the API's `image` |
| `src` | Only a URL (a checkout line): used as every size, no placeholder |
| `usage` | `card` or `detail` |
| `sizes` | The detail photo's width on screen (default `(min-width: 640px) 32rem, 100vw`) |
| `eager` | Load at once with high priority (else `loading="lazy"`) |
| `later` | Below a phone's first screen on a server-rendered page: under 640 px the photo is asked for when it's near the screen and the scroll isn't racing past (D314). The page adds `PHOTO_WAITER_SCRIPT` (`app/utils/photos.ts`) to its HTML, as `MenuPage` does. Not for pages that render only in the browser: there it changes nothing |
| `alt`, `icon`, `muted` | Text alternative (default `''`: decorative beside the name), the fallback icon, greyed out (sold out, archived) |

---

## `useCafe` and `<CafeLogo>`

A cafe's name and logo (D143), wherever the app names the cafe: `useCafe()` reads the cafe of the page's address (`useOptionalTenantSlug`); `useCafe(slug)` another one (the account pages name the cafe they came from). No cafe (`null`, the platform's pages): nothing is read, `name` stays `''` (D221). It is `useApiQuery` on `GET /api/cafes/{slug}` (key `cafe:profile:<slug>`, server-rendered on the menu; invalidated by `cafe`) plus `name` (`''` until loaded) and `logoUrl` (`null` without a logo). A paused cafe still answers (its paused page names it). `<CafeLogo :url>` is the logo, or the coffee icon without one; decorative, so the name is always beside it.

Source: `app/composables/useCafe.ts`, `app/components/CafeLogo.vue`.

```vue
<script setup lang="ts">
const { name, logoUrl } = useCafe()
</script>

<template>
  <span class="flex items-center gap-2">
    <CafeLogo :url="logoUrl" class="size-5" />
    {{ name }} Admin
  </span>
</template>
```

Never write a cafe's name into a page: every cafe on the platform renders the same code.

---

## Your cafes and the switcher

The cafes the signed-in account works in (D144), from `GET /api/me/cafes`: each cafe's profile and the workspaces it may open there (`admin` for an owner, `counter` for an owner or branch staff), paused cafes included. **Another cafe always opens as a full page load** (`external` on the link): sessions, query data and drafts belong to the cafe of the address (D141).

Source: `app/utils/account-cafes.ts` (auto-imported); the cafe feature's `useAccountCafes()` (query `cafe:mine`) and `<CafeSwitcher>` (`~/features/cafe`).

```vue
<script setup lang="ts">
import { useAccountCafes } from '~/features/cafe'

const slug = useTenantSlug()
const { data: cafes } = useAccountCafes()
const others = computed(() => otherCafes(cafes.value, slug.value, 'counter'))
</script>

<template>
  <UButton v-for="cafe in others" :key="cafe.slug" :label="cafe.name" :to="workspaceUrl(cafe.slug, 'counter')" external />
</template>
```

| Piece | Description |
|---|---|
| `fetchAccountCafes()` | `AccountCafe[]` by name; throws `ApiError` (401 signed out) |
| `otherCafes(cafes, slug, workspace)` | The active cafes other than `slug` whose `workspace` opens |
| `workspaceUrl(slug, workspace)` | `/c/<slug>/admin` or `/c/<slug>/counter` |
| `otherAccess(cafes, slug, workspace, platform?)` | What a refused account opens instead (D239): `{ here, elsewhere, platform }`, this cafe's other workspace, whether another active cafe opens anything, and whether it's a platform team account (the console); `null` when nothing does. `NO_OTHER_ACCESS` is the all-false value |
| `changePasswordTargetOf(cafes, platform)` / `changePasswordTarget()` | Where a staff account on a temporary password replaces it, `{ path, name }`: the first active cafe's admin, else its counter, else `/platform/change-password` for the team; `null` when none (Q3, D241). The async one reads `/api/me/cafes` and the session and throws on failure |
| `isPlatformTeamSession()` | Whether Better Auth's session role includes `superadmin` (signed out: `false`); for Your cafes' console link (Q5). Only what to show |
| `WorkspaceDoor` | `Workspace \| 'console'`: the sign-ins that may refuse an account; the console's `slug` is `''` (D241) |
| `accessInstead(slug, workspace)` | `otherAccess` from `GET /api/me/cafes` and the session's role; `null` when nothing opens. **Throws** when it can't be checked: the sign-ins then keep the session and throw `WorkspaceRefusedError(null)` (Q4, D241). The sign-ins ask it after a 403 |
| `refusedSession(slug, workspace)` / `useRefusedSession(workspace)` | Arriving at sign-in already authenticated by an account the workspace refuses: `{ email, access }`; signed out, a guest or an account admitted here: `null`. Failed checks throw (D258), rather than imply signed out. The composable exposes `{ refused, checked, error, refresh, admitted }`, reads on mount and on tab return while refused, rejects superseded reads and lets Retry explicitly rerun a failed workspace check. Existing D241 access/refusal policy is retained |
| `PLATFORM_CONSOLE_PATH` | `/platform`, for the panel's Open the platform console |
| `<TaskFrameSkeleton fields cafe? message? actions?>` | Task-flow loading frame (D238/D258): `cafe` reserves the logo/name; `message` reserves a message illustration and copy, `fields` reserves form fields; `actions` (default 1) reserves footer buttons. The `aside` slot stays mounted; `role="status"` "Loading" (`app/components/TaskFrameSkeleton.vue`) |
| `usePlatformTeam()` | Cafe feature query `cafe:platform-team`: `data` is a boolean for what to offer, `known` means a real answer exists, `error` and `refresh` expose check failure/retry. A successful false answer survives ordinary refresh; clearing identity-bound data clears readiness. Never infer cafe or console authorization from this UI hint (D258) |
| `WorkspaceRefusedError` | `ApiError` (403, `WORKSPACE_REFUSED`) carrying `access` (`null`: the check failed, Q4): the sign-in kept the session; the page shows `<WorkspaceRefused>` |
| `<WorkspaceRefused workspace access email title retrying? @signed-out @retry>` | Replaces a sign-in form after `WorkspaceRefusedError` or for a refused session met on arrival: "No access to the admin app"/"the counter", why, "Signed in as", then Open the counter (this cafe's other workspace, a full page load), Your cafes, Open the platform console, and Use another account (signs out, then `signed-out`). With nothing else to offer (a customer), **Back to <cafe>'s menu** is the primary action (the safe page, D241). `access: null` (the check failed): "We couldn't check…" and **Try again** (`retry`; the page runs its whole check again). `access.locked` (over the staff limit of the cafe's plan, D328): "You can't use this counter at the moment. Ask the cafe's owner." and **Check again** (`retry`). `workspace="console"` (the platform console's sign-in, D241): the platform's header, no cafe, Your cafes or **Back to home** (`app/components/WorkspaceRefused.vue`) |
| `CAFES_PATH` | `/cafes`, Your cafes |
| `<CafeSwitcher workspace collapsed>` | The cafe's logo and name with "Admin"/"Counter", always a menu (D145): the other cafes (when there are any), View menu (the customer menu in a new tab) and All your cafes |

---

## `useCenteredTab`

Keeps a scrolling tab row's active tab in the middle (D128). Every `UTabs` scrolls sideways when its labels don't fit (`app.config.ts`: the list `overflow-x-auto scrollbar-none`, triggers `shrink-0`, labels never truncated). This composable scrolls only the row (never the page) so the active tab is centered: smoothly when it changes (a tap, the arrow keys, the URL; at once with reduced motion), at once on mounting and whenever the row or a tab changes size (counts arriving). A row that fits doesn't move. `<StatusTabs>` and `<ToolbarTabs>` call it; a page with its own `UTabs` calls it with a template ref around them.

Source: `app/composables/useCenteredTab.ts`. E2E: `list-page.test.ts` → "status tabs that don't fit".

```ts
const tabsRow = useTemplateRef('tabsRow') // on the UTabs or an element around it
useCenteredTab(tabsRow, () => tab.value)
```

---

## `<ListPagination>`

The pager of every paginated list (D128): "Page [3] of 10 · Rows per page [20]" on the left; first, previous, the page numbers ("1 2 3 … 8 9 10"), next and last on the right. Typing a page goes there on Enter (or leaving the box), kept between 1 and the last page. Rows per page is 10, 20, 50 or 100 (`PAGE_SIZES`); a new size goes back to page 1 and is kept in the URL (`usePaginatedQuery`). On phones: previous, "Page [3] of 10" and next on one line, rows per page under it. Nothing shows while the whole list fits on the smallest page.

Source: `app/components/ListPagination.vue`. Used by Staff, Menu items, Sales by item and Order history. E2E: `list-page.test.ts` → "the pager".

```vue
<ListPagination v-model:page="page" v-model:page-size="pageSize" :total="data?.total ?? 0" />
```

| Prop / model | Description |
|---|---|
| `v-model:page` | 1-based, from `usePaginatedQuery` |
| `v-model:page-size` | From `usePaginatedQuery` |
| `total` | The list's `total` from the API |

---

## `<QuantityStepper>`

A quantity: − the number + in a pill (D128), Nuxt UI buttons and input. The number stays within `min`–`max`; − is disabled at `min`, + at `max`. The field has `inputmode="none"`, so a tap on a phone or tablet doesn't open the keyboard (− and + are the way there); with a keyboard, enter whole digits (applied on Enter or leaving the field). Surrounding whitespace is ignored. Valid numbers stay within the limits, and mixed text, signs, decimals and blank input restore the previous quantity and ↑ / ↓ step it. The same markup for every visitor, so it's safe on server-rendered pages.

**The number glides (D345):** a [`<RollingNumber>`](#rollingnumber) lies over the field, while the field's own text stays transparent; focusing the field (typing on a computer) hides it. On a customer's screens it is a soft pill with round 34px buttons, and − is a red bin at 1 where `min` is 0. Tests read the value with `inputValue()`, never the visible text.

Source: `app/components/QuantityStepper.vue`. Used by the customer menu (the card's stepper from 0, which removes; the order panel's lines and the item detail from 1) and Your order (from 0, with Undo). Customer orders stop at 20 per line (`LINE_MAX_QUANTITY`, D98). E2E: `shop-menu.test.ts` → "a line's card".

```vue
<QuantityStepper v-model="quantity" :max="LINE_MAX_QUANTITY" :label="item.name" size="sm" />
```

| Prop | Description |
|---|---|
| `v-model` | The quantity |
| `label` | What is counted, for the names: "Increase quantity of Iced Latte", "Quantity of Iced Latte" |
| `min` / `max` | Default 1 and 99 |
| `disabled`, `size` | `'sm'` or `'md'` (default) |

---

## `<EmptyScreen>`

A customer's screen with nothing on it (D345): a drawing in the cafe's color, a short title, one line and at most one button in the slot. `picture` is `bag`, `ticket`, `find`, `board` or `off`; `small` is for the card beside the menu. The drawing sways, except for people who ask for less motion. The admin and the counter keep [`<ListEmptyState>`](#listemptystate).

Source: `app/components/EmptyScreen.vue`

```vue
<EmptyScreen picture="bag" title="Your order is empty" text="Your next coffee is waiting.">
  <UButton label="See the menu" size="lg" :to="tenantPath('/')" />
</EmptyScreen>
```

---

## `<RollingNumber>`

A number on one strip of digits (D345): a change glides there in 280 ms, and a second change meanwhile goes on from where the strip is. At rest only the number is in the page; a screen reader reads the number, never the strip. Its row is one line of the text around it. Instantly with less motion.

Source: `app/components/RollingNumber.vue`

```vue
<RollingNumber :value="quantity" />
```

---

## `useFoldTransition`

Rows of a customer's order (D345): a removed one folds away in 200 ms, one taken back unfolds, and what is below follows. The row's padding belongs to the row. A leaving row is `aria-hidden` and `inert`. Only a fade with less motion, and nothing for rows read from storage. Elsewhere use [`useListTransition`](#uselisttransition).

Source: `app/composables/useFoldTransition.ts`

```vue
<TransitionGroup tag="ul" v-bind="fold">
  <OrderLine v-for="line in lines" :key="line.key" />
</TransitionGroup>
```
