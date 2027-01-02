# API Reference

Reference for the shared building blocks of the NUK Cafe admin portal: the composables, utilities and components every feature is built from.

> The admin UI calls our own API (`/api`, served by this app) with [`apiClient`](./data-fetching.md#apiclient), from the API contract (D291). Routes, error format and server structure: the [server standard](../server/README.md). Contracts live in `shared/contracts/`.

> The reference feature `app/features/categories/` uses everything documented here. When in doubt, read how Categories does it.

## Pages

| Page | Contents |
|---|---|
| [Server reliability](./server-reliability.md) | Body limits, delivery ownership and targeting, durable media cleanup, tenant job pages, maintenance and heartbeat APIs |
| [UI foundation](./ui.md) | **Canonical visual rules**: tokens, spacing, radius, type, density and touch targets, icons, surfaces, action hierarchy, motion, accessibility |
| [Responsive layout](./responsive-layout.md) | Width classes (compact/medium/expanded), shell and navigation, page anatomy, sticky bars, the responsive behavior matrix |
| [Page patterns](./page-patterns.md) | Resource index, settings, detail/editor and task-flow blueprints; editing surfaces; bottom sheets; gestures; the states every page handles |
| [UI review checklist](./ui-review-checklist.md) | Run before merging UI work: widths, keyboard, touch, focus, states, tests |
| [Data fetching](./data-fetching.md) | `apiClient`, `apiFetch`, `useApiQuery`, `usePaginatedQuery` (URL sync), `ANY` / `toApiQuery`, `invalidate` (also other tabs), `invalidateInThisTab`, `invalidateAll` |
| [Mutations](./mutations.md) | `useMutation` (create/update/delete, single and batch), `usePendingMutationCount` |
| [Errors](./errors.md) | `ApiError`, `getErrorMessage`, `isSilentError`, error codes, `<ApiErrorAlert>`, `useNotify` |
| [UI helpers](./ui-helpers.md) | `useConfirm`, `useTableSelection`, `<TaskFrame>`, `<PasswordRequirements>`, `<GeneratePasswordButton>`, `<BottomActionBar>`, `<BulkActionsBar>`, `useLayoutContext`, `previewList`, `pluralize`, `<SearchInput>`, `<ListEmptyState>`, `<StatusTabs>`, money (`toMinor`, `formatMinor`, `formatRiel`, …), `<ListSkeleton>`, `<StatCard>`, `<RecordSelect>`, `<AppDrawer>`, `<TimeInput>`, `useReorderTransition`, `useListTransition`, `<ToolbarTabs>`, `useUrlTab`, `useCenteredTab`, `<ListPagination>`, `<QuantityStepper>` |
| [App-wide behavior](./app-behavior.md) | Tab titles, refresh on tab focus/reconnect, offline banner, leave guards, session loss: every case handled |
| [Forms: unsaved changes](./forms.md) | `useUnsavedChanges`, `useModalUnsavedChanges`, `useLeaveGuard`, `isSameFormValue` |
| [Auth](./auth.md) | `useAuth`, public pages |
| [Feature public APIs](./features.md) | What each feature exports for other features (`CategorySelect`, `useCategoryOptions`, …) |

## All APIs at a glance

| API | Kind | Page | One-liner |
|---|---|---|---|
| `useApiQuery` | composable | [Data fetching](./data-fetching.md#useapiquery) | Read data. `useAsyncData` + boolean states + `ApiError` |
| `usePaginatedQuery` | composable | [Data fetching](./data-fetching.md#usepaginatedquery) | Filters + 1-based page → API query |
| `ANY`, `toApiQuery` | util | [Data fetching](./data-fetching.md#any--toapiquery) | "All" option for filter selects |
| `apiClient` | util | [Data fetching](./data-fetching.md#apiclient) | Call our API from its contract; throws `ApiError` |
| `apiFetch` | util | [Data fetching](./data-fetching.md#apifetch) | `apiClient`'s engine; call it for the few file routes outside the contract |
| `invalidate` | util | [Data fetching](./data-fetching.md#invalidate) | Refresh a feature's cached data |
| `invalidateAll` | util | [Data fetching](./data-fetching.md#invalidateall) | Refresh loaded (or only stale) queries in this tab |
| `invalidateInThisTab` | util | [Data fetching](./data-fetching.md#invalidateinthistab) | `invalidate` without telling other tabs |
| `useMutation` | composable | [Mutations](./mutations.md#usemutation) | Create/update/delete with every UI state handled |
| `usePendingMutationCount` | composable | [Mutations](./mutations.md#usependingmutationcount) | Number of writes in flight app-wide |
| `ApiError` | class | [Errors](./errors.md#apierror) | The one error type |
| `getErrorMessage` | util | [Errors](./errors.md#geterrormessage) | User-safe message for anything thrown |
| `isSilentError` | util | [Errors](./errors.md#issilenterror) | Errors that must not toast |
| `<ApiErrorAlert>` | component | [Errors](./errors.md#apierroralert) | Failed-load alert with Retry |
| `useNotify` | composable | [Errors](./errors.md#usenotify) | Toasts for non-mutation actions |
| `useConfirm` | composable | [UI helpers](./ui-helpers.md#useconfirm) | `await confirm({...})` → boolean |
| `useTableSelection` | composable | [UI helpers](./ui-helpers.md#usetableselection) | Selection for tables, card grids and trees |
| `<TaskFrame>` | component | [UI helpers](./ui-helpers.md#taskframe) | A task-flow page's frame: a card from `sm`, the full screen with the action at the bottom on phones |
| `<PasswordRequirements>`, `<GeneratePasswordButton>`, `usePasswordLeakCheck` | component, composable | [UI helpers](./ui-helpers.md#passwordrequirements-and-generatepasswordbutton) | The password rules as a live checklist under a new-password field, the leaked-password check while typing, the Generate button inside it (D210) |
| `<BottomActionBar>` | component | [UI helpers](./ui-helpers.md#bottomactionbar) | The one bottom bar: mode, Save and bulk bars |
| `<BulkActionsBar>` | component | [UI helpers](./ui-helpers.md#bulkactionsbar) | The Select mode bar: "5 selected · Select all" and the actions; Select mode left from its toolbar toggle (D129) (a `BottomActionBar`) |
| `useLayoutContext` | composable | [UI helpers](./ui-helpers.md#uselayoutcontext) | `isCompact` / `isExpanded` for choices CSS can't make; `isTablet` at the counter |
| `<StatusTabs>` | component | [UI helpers](./ui-helpers.md#statustabs) | "All 3 · Active 2 · Archived 1" |
| `<StatCard>` | component | [UI helpers](./ui-helpers.md#statcard) | One number on a page, in a soft card |
| `<OrderLinePromotion>` | component | [UI helpers](./ui-helpers.md#orderlinepromotion) | An order line's promotion as sold: "20% off · Coffee week · was $7.00" (D163) |
| `<RecordSelect>` | component | [UI helpers](./ui-helpers.md#recordselect) | A searchable, virtualized dropdown of records |
| `<AppDrawer>` | component | [UI helpers](./ui-helpers.md#appdrawer) | `UDrawer` without dragging: every drawer and bottom sheet; Back closes it |
| `<AppModal>`, `<AppSlideover>` | component | [UI helpers](./ui-helpers.md#appmodal-and-appslideover) | `UModal` / `USlideover` that Back closes (D201): every modal and slide-over |
| `useOverlayBack` | composable | [UI helpers](./ui-helpers.md#useoverlayback) | Back closes one of Nuxt UI's own overlays (sidebar menu, search palette) |
| `useInstallApp` | composable | [UI helpers](./ui-helpers.md#useinstallapp) | "Install app" in a user menu: the browser's dialog or the steps for this device (D203) |
| `<DayInput>` | component | [UI helpers](./ui-helpers.md#times-of-day-formatclock-timerange-isovernight-minutetotime-timetominute) | One calendar day: a button that opens a calendar |
| `<TimeInput>` | component | [UI helpers](./ui-helpers.md#times-of-day-formatclock-timerange-isovernight-minutetotime-timetominute) | `UInputTime` with AM/PM switched by a tap (phones) |
| `useFormErrorRecheck` | composable | [Forms](./forms.md#useformerrorrecheck) | Every `UForm`: an error leaves as soon as it's fixed, a rule across fields too |
| `useReorderTransition` | composable | [UI helpers](./ui-helpers.md#usereordertransition) | Reorder rows slide to their new place when moved by a button or key |
| `useListTransition` | composable | [UI helpers](./ui-helpers.md#uselisttransition) | Rows added fade in, rows removed fade out while the rest slide up; not on filters or tabs |
| `<ToolbarTabs>` | component | [UI helpers](./ui-helpers.md#toolbartabs) | Tabs on a toolbar's line |
| `useUrlTab` | composable | [UI helpers](./ui-helpers.md#useurltab) | A page's tab in the URL (`?tab=`) |
| `useCenteredTab` | composable | [UI helpers](./ui-helpers.md#usecenteredtab) | A scrolling tab row keeps its active tab in the middle (D128) |
| `<ListPagination>` | component | [UI helpers](./ui-helpers.md#listpagination) | "Page [3] of 10 · Rows per page" and the page numbers; every paginated list (D128) |
| `<QuantityStepper>` | component | [UI helpers](./ui-helpers.md#quantitystepper) | − n + in a pill, no keyboard on touch screens (D128) |
| `<EmptyScreen>` | component | [UI helpers](./ui-helpers.md#emptyscreen) | A customer's screen with nothing on it: a drawing, a title, one line, one button (D345) |
| `<RollingNumber>` | component | [UI helpers](./ui-helpers.md#rollingnumber) | A number that glides to its new value (D345) |
| `useFoldTransition` | composable | [UI helpers](./ui-helpers.md#usefoldtransition) | A removed row of a customer's order folds, Undo unfolds it (D345) |
| `<QrCode>`, `qrImage` | component, util | [UI helpers](./ui-helpers.md#qrcode) | A QR code (a table's link, a KHQR), dark on light in both themes (D130) |
| `<ImageInput>`, `<ImageCropModal>`, `useImageUpload`, `shrinkImage` | component, composable, util | [UI helpers](./ui-helpers.md#imageinput) | An image for a record (the cafe's logo): shrunk, uploaded on pick, Replace and Remove (D143); optional crop to a shape (D180) |
| `<MenuItemImage>` | component | [UI helpers](./ui-helpers.md#menuitemimage) | A menu item's photo by usage (`card` square, `detail` 4:3 with two sizes), blurred placeholder, lazy, `later` below a phone's first screen (D158, D314) |
| `useAccountCafes`, `<CafeSwitcher>`, `otherCafes`, `workspaceUrl` | composable, component, utils | [UI helpers](./ui-helpers.md#your-cafes-and-the-switcher) | The account's cafes, Your cafes and the switcher; another cafe is a full page load (D144) |
| `<AccountSecurity>`, `<TwoFactorSetupFrame>`, `<TwoFactorTurnOffModal>`, `useTwoFactorSettings`, `useAccountSessions`, `useSignOutOtherDevices` | components, composables | [Auth](./auth.md#account-security-two-step-sign-in-d242) | Turning two-step sign-in on and off, and Your devices, for the signed-in account (D242, D243) |
| `<WorkspaceRefused>`, `accessInstead`, `WorkspaceRefusedError` | component, utils | [UI helpers](./ui-helpers.md#your-cafes-and-the-switcher) | A sign-in refused here by an account that works elsewhere: where it may go instead (D239) |
| `useCafe`, `<CafeLogo>` | composable, component | [UI helpers](./ui-helpers.md#usecafe-and-cafelogo) | The cafe's name and logo, never written into a page (D143) |
| `<PlatformLogo>` | component | [Project map](../guides/project-map.md#shared-building-blocks-root-auto-imported) | Angder's mark beside its name, never for a cafe (D337) |
| `<PhoneInput>`, `parsePhone` | component, shared util | [UI helpers](./ui-helpers.md#phoneinput) | A phone number with its country; E.164 on the wire (D127) |
| `<ListSkeleton>` | component | [UI helpers](./ui-helpers.md#listskeleton) | First-load placeholders |
| `useSlugAvailability`, `<SlugCheckStatus>` | composable, component | [Project map](../guides/project-map.md#shared-building-blocks-root-auto-imported) | Whether a cafe address is free while typing, and its status line (D288) |
| `<SearchInput>` | component | [UI helpers](./ui-helpers.md#searchinput) | Search as you type (debounced) |
| `<ListEmptyState>` | component | [UI helpers](./ui-helpers.md#listemptystate) | "No X yet" vs "No X match your filters" |
| `previewList`, `pluralize`, `changeText` | util | [UI helpers](./ui-helpers.md#previewlist-and-pluralize) | "Coffee, Tea and 3 more", "3 categories", "+12%" |
| `toMinor`, `fromMinor`, `formatMinor`, `formatPrice`, `PRICE_FORMAT`, `formatRiel` | util | [UI helpers](./ui-helpers.md#money-tominor-fromminor-formatminor-formatprice-price_format-formatriel) | Cents ↔ dollars, "$4.20"; riel "៛35,900" |
| `formatDate`, `formatShortDate`, `formatTime`, `formatDateTime`, `formatShortDateTime`, `formatDay`, `formatTimeAgo` | util | [UI helpers](./ui-helpers.md#dates-and-times-formatdate-formatshortdate-formattime-formatdatetime-formatshortdatetime-formatday) | Timestamps on screen: "21 Oct 2026, 9:05 AM" (D195) |
| `formatClock`, `timeRange`, `isOvernight`, `minuteToTime`, `timeToMinute` | util | [UI helpers](./ui-helpers.md#times-of-day-formatclock-timerange-isovernight-minutetotime-timetominute) | Minutes after midnight ↔ "7:30 AM" and `UInputTime` |
| `useUnsavedChanges` | composable | [Forms](./forms.md#useunsavedchanges) | Warn before a page form's input is lost |
| `useModalUnsavedChanges` | composable | [Forms](./forms.md#usemodalunsavedchanges) | Same, plus asking before the modal closes |
| `useLeaveGuard` | composable | [Forms](./forms.md#useleaveguard) | App-wide "discard unsaved changes?" check |
| `usePageShortcuts`, `useSubmitShortcut` | composable | [UI helpers](./ui-helpers.md#keyboard-shortcuts) | Keyboard shortcuts; Ctrl/⌘+Enter to save |
| `useSiteAddress` | composable | [UI helpers](./ui-helpers.md#usesiteaddress-and-usesharepreview) | A page's public address for what leaves the app: a printed QR code, a shared link (D339) |
| `useSharePreview`, `sharePicture` | composable, util | [UI helpers](./ui-helpers.md#usesiteaddress-and-usesharepreview) | What Facebook and Telegram show for a link to a server-rendered page (D339) |
| `useTenantPath`, `useTenantSlug`, `useOptionalTenantSlug`, `tenantUrl`, `splitTenantUrl` | composable, util | [App-wide behavior](./app-behavior.md#cafe-addresses) | A cafe's page address: `tenantPath('/admin/products')` → `/c/nuk/admin/products` (D141) |
| `loginRedirectTarget` | util (auth) | [Auth](./auth.md#loginredirecttarget) | Safe post-login redirect (this cafe's admin pages only) |
| `useAuth` | composable | [Auth](./auth.md#useauth) | Session user, login, logout |

## Conventions that apply everywhere

- **Auto-imported:** everything in `app/composables/`, `app/utils/` and `app/components/` is available without imports in app code. Feature code (`app/features/**`) is **not** auto-imported: import it relatively inside the feature, or from `~/features/<name>` elsewhere.
- **Reactive return objects:** `useMutation`, `useTableSelection` and `useAuth().user` return reactive objects. **Don't destructure `useMutation` or `useTableSelection` results**, or you lose reactivity. Use `remove.pending`, `selection.count`.
- **Keys are `<feature>:<name>`.** Query keys and mutation ids share this namespace, so `invalidate('<feature>')` finds them.
- **Never duplicate request state:** no hand-rolled request `loading` refs, in-flight tracking, try/catch-and-toast, or `useToast()` for API calls. Reads use `useApiQuery`, writes use `useMutation`. A form's own submission state (`saving`) is fine ([feature-standard.md §5](../feature-standard.md#form-local-vs-shared-pending-state)).

## Quick start: a complete list page

The minimal shape of a feature list page, with filters, pagination, load errors, delete with confirmation, busy rows and batch delete. Details are on each API's page.

```ts
// features/rewards/composables/useRewards.ts (illustrative)
import type { Reward, RewardListQuery } from '#shared/contracts/rewards' // with `adminRewardsContract`, in `apiContract`

export function useRewardList(query: MaybeRefOrGetter<RewardListQuery>) {
  return useApiQuery('rewards:list', request => apiClient.admin.rewards.list(toValue(query), request), {
    watch: [() => ({ ...toValue(query) })],
  })
}

export function useRewardMutations() {
  const remove = useMutation(
    (reward: Reward) => apiClient.admin.rewards.delete({ rewardId: reward.id, version: reward.version }),
    {
      id: 'rewards:remove',
      key: reward => reward.id,
      removes: true,
      confirm: reward => ({ title: `Delete "${reward.title}"?`, confirmLabel: 'Delete', danger: true }),
      successMessage: (_, reward) => `Reward "${reward.title}" deleted`,
      errorMessage: reward => `Could not delete "${reward.title}"`,
      invalidate: ['rewards'],
      batch: { noun: ['reward', 'rewards'], verb: ['Deleting', 'deleted'] },
    },
  )
  return { remove, isBusy: (id: string) => remove.isPending(id) }
}
```

```vue
<!-- features/rewards/components/RewardListPage.vue (illustrative) -->
<script setup lang="ts">
import { useRewardList, useRewardMutations } from '../composables/useRewards'

const { page, pageSize, filters, query } = usePaginatedQuery({ search: '', status: ANY as Status | Any })
const { data, loading, error, refresh } = useRewardList(query)
const { remove, isBusy } = useRewardMutations()

const rows = computed(() => (data.value?.items ?? []).filter(r => !remove.isRemoved(r.id)))
const selection = useTableSelection(rows, r => r.id, { resetOn: [query] })

async function removeSelected() {
  const result = await remove.executeMany(selection.selected)
  selection.select(result.failed.map(f => f.input.id))
}
</script>

<template>
  <!-- inside UDashboardPanel #body -->
  <StatusTabs v-model="filters.status" :tabs="TABS" :counts="counts" />
  <ApiErrorAlert v-if="error" :error="error" title="Could not load rewards" @retry="refresh()" />
  <ListSkeleton v-else-if="loading" label="Loading rewards…" variant="card" />
  <ListEmptyState v-else-if="!rows.length" noun="rewards" ... />
  <!-- cards (RewardCard, like ProductCard) or a UTable, by what the screen is for (list-ui-refresh.md) -->
  <ListPagination v-model:page="page" v-model:page-size="pageSize" :total="data?.total ?? 0" />
  <BulkActionsBar v-if="selecting" :count="selection.count" :all-selected="selection.allSelected" @toggle-all="selection.toggleAll(!selection.allSelected)" @exit="exitSelect()">
    <UButton label="Archive selected" color="neutral" variant="subtle" :disabled="!selection.count" @click="archiveSelected" />
  </BulkActionsBar>
</template>
```

> The rewards snippet is illustrative: the feature isn't built, and its contract (`shared/contracts/rewards.ts`) and routes come first ([server standard → Features](../server/architecture.md)).

## Keeping this reference current

When you add or change a shared API, update its page here in the same change (see [AGENTS.md → Verification and completion](../../AGENTS.md#verification-and-completion)). Each entry follows the same format: **Usage → Type → Parameters → Returns → Examples → Caveats**.
