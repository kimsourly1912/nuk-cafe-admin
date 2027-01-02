# UI foundation

← [API Reference](./README.md) · Layout: [responsive-layout.md](./responsive-layout.md) · Patterns: [page-patterns.md](./page-patterns.md) · Review: [ui-review-checklist.md](./ui-review-checklist.md) · Helper APIs: [ui-helpers.md](./ui-helpers.md)

The canonical visual rules for NUK Cafe Admin: tokens, spacing, radius, type, density, icons, surfaces, actions, motion and accessibility. Where a rule lives here, other documents link to it instead of repeating it.

> **Nuxt UI is the component design system. Tailwind CSS tokens are the layout and styling language.** Every screen is composed from Nuxt UI components (their variants, slots and semantic colors, configured globally in `app/app.config.ts`) and laid out with Tailwind's standard spacing, breakpoint, container-query, typography and color-token utilities. There is no second component library and no custom visual language on top.

Status labels used below:
- **Owner-directed**: stated by the owner (D74, the UI standardization request of 2026-09-28, or the approved directions of the 2026-09-28 review).
- **Open**: waiting on an owner decision; **not implementable** until decided. Every decision, approved or open, is in [the owner-decision table](../plans/ui-standardization.md#6-owner-decisions); none is open at present.
- Unlabelled rules are the standard as written in D77.

---

## 1. Principles

1. **Nuxt UI first (owner-directed, D74).** Use Nuxt UI components with their default sizes, variants and slots. Mockups decide layout, positions and content, not styling.
2. **Configure globally, not per page (owner-directed).** Colors, radius, default sizes and component defaults change only in `app/app.config.ts` (`ui.colors`, a component's `slots`, `variants` or `defaultVariants`). Theme variables that Nuxt UI exposes as CSS variables (`--ui-primary`, `--ui-radius`) are set once in `app/assets/css/tailwind.css`. A page never restyles a component to look different from the same component elsewhere: no per-page `ui` overrides of color, size, radius or shadow.
3. **No parallel component library (owner-directed).** Shared app components ([ui-helpers.md](./ui-helpers.md)) wrap *behavior* (search, empty states, bulk actions). They don't re-skin Nuxt UI. Don't create `AppButton`, `BaseCard`, a styled row component or similar.
4. **Tailwind tokens only (owner-directed).** Layout uses Tailwind's standard scales: spacing (`gap-4`, `p-3`), breakpoints (`sm:`, `lg:`, `max-sm:`), container queries (`@container`, `@md:`), sizing (`size-5`, `max-w-md`), typography (`text-sm`, `font-semibold`) and Nuxt UI's semantic color utilities (`text-muted`, `bg-elevated`, `border-default`). **No arbitrary values** (`[13px]`, `min-[700px]:`, `@[500px]:`), no hex colors, no palette classes.
5. **Allowed layout-only tweaks on a component:** grid and flex placement, `min-w-0`, `shrink`, `break-words`, visibility per width class, and a `ui` slot class that changes *layout* only (a card body becoming a flex row). Anything that changes color, size, radius or shadow is not a layout tweak and belongs in `app.config.ts`.
6. **Custom CSS is limited (owner-directed)** to global theme variables, safe-area handling (`env(safe-area-inset-*)`, the one place a non-token value is allowed) and behavior that neither Nuxt UI nor Tailwind utilities can express (the existing pointer-cursor rule). No one-off CSS, no broad element selectors for styling.
7. **Avoid (owner-directed):** decorative gradients, glass and blur effects (`backdrop-blur`), custom shadows, excessive pills, and one-off styling. One exception (owner, 2026-11-02): the sign-in pages' picture panel (`<AuthAside>`) puts a frosted veil (`bg-default/50`, `backdrop-blur-md`, fading out with `mask-b-from-50%`) behind its words on the photo; nowhere else.

## 2. Color tokens

`app.config.ts` sets `primary: 'amber'` and `neutral: 'stone'`. Use **semantic** colors and utilities only, never palette classes (`bg-amber-400`, `text-gray-500`) or hex values.

| Role | Use | Classes / props |
|---|---|---|
| Primary | The one main action, the current navigation item, selected state | `color="primary"`; `text-primary`, `bg-primary/10`, `border-primary` |
| Neutral | Everything else: secondary buttons, badges without meaning | `color="neutral"` |
| Success | Active / completed / saved | `color="success"` |
| Warning | Needs attention, a conflict the user can resolve | `color="warning"` |
| Error | Failures, validation, destructive actions | `color="error"` |
| Info | Neutral notices (rare; prefer a muted paragraph) | `color="info"` |

| Text | Use |
|---|---|
| `text-highlighted` | Headings, names, the primary value in a row |
| `text-default` | Body text |
| `text-muted` | Supporting text, meta lines, help |
| `text-dimmed` | Placeholders and disabled-looking content only |

| Surface | Use |
|---|---|
| `bg-default` | Page, cards, overlays (the Overview page is `bg-elevated` with white cards, D155 follow-up) |
| `bg-elevated` (`/25`–`/50`) | Sidebar, a quiet grouped area (a table header, a main-category row), a card's header strip (`/25`, set once in `app.config.ts`), a number's soft card (`/50`, [`<StatCard>`](./ui-helpers.md#statcard)) |
| `bg-muted`, `bg-accented` | Rare; hover and pressed states come from Nuxt UI |

Borders: `border-default` for separators and outlines, `border-muted` for very quiet dividers, `divide-default` between rows. Color is never the only signal: status also has text or an icon (§10).

**Semantic color roles are preserved (owner-directed, approved 2026-09-28).** A role keeps its meaning app-wide; a screen never repurposes `warning` for decoration or `primary` for emphasis.

**Dark mode (owner-directed, 2026-09-28; switch added 2026-09-29, D96).** Everything is written with semantic tokens so it works in both modes; nothing is light-only. **Light by default, whatever the system prefers;** Nuxt UI's `UColorModeButton` switches (the admin sidebar's footer, the admin's sign-in pages, the store's header, the account pages), and the choice is kept in the browser for the whole site. Screens are checked in both modes.

## 3. Spacing (owner-directed: the current 4px ramp is preserved)

Use Tailwind's spacing scale in 4px steps: `1` (4px), `2` (8), `3` (12), `4` (16), `5` (20), `6` (24), `8` (32), `10` (40), `12` (48), `16` (64). Half steps (`0.5`, `1.5`) only *inside* a compact control or badge, never between layout blocks.

| Between… | Space |
|---|---|
| Icon and its text; items in a chip row | `gap-1`–`gap-2` |
| Controls in a toolbar or form row | `gap-2`–`gap-3` |
| Fields in a form | `space-y-4` (a `UForm` default) |
| Sections of a page or card | `space-y-6` / `gap-6` |
| Page gutter | the `UDashboardPanel` body default (16px compact, 24px from `sm`); don't add another |
| Card padding | the `UCard` default (16px compact, 24px from `sm`); don't override |

## 4. Radius

Use Nuxt UI's `--ui-radius` (the default): controls and badges get the component's own radius, and cards and overlays theirs. Don't set `rounded-*` on Nuxt UI components. Plain elements the app draws (a row container, a dot) use `rounded-md` / `rounded-lg`, or `rounded-full` for dots and avatars only. Changing the radius is a global theme change.

## 5. Typography

| Level | Style | Where |
|---|---|---|
| Page title | `UDashboardNavbar` `title` (its own style) | One per page |
| Record title on a detail page | `text-xl font-semibold text-highlighted` (an `h2` under the navbar's `h1`) | `/add-ons/[id]` |
| Section heading | `font-semibold text-highlighted` (`h2`/`h3`) | Card and form sections |
| Body | `text-sm` (the dashboard's base) | Lists, forms |
| Supporting | `text-sm text-muted` | Meta lines, intros, help |
| Small meta | `text-xs text-muted` | Counts under a label, "next day" |

- At most three sizes on one screen. Numbers and times use `tabular-nums`.
- Long names wrap (`break-words`); they're truncated only where a full value is one tap away.
- Headings follow document order (`h1` navbar → `h2` → `h3`), never skip a level for looks.
- Copy: sentence case, verbs on buttons ("Save changes", "Archive group"), no ALL CAPS.

## 6. Density and touch targets

- **Nuxt UI's default sizes at every width (owner, 2026-09-28, D81).** Buttons, fields, tabs, menu items and navigation links keep the theme's own sizes (`md` controls, about 32px) on phones too; nothing makes them bigger. The owner tried 44px controls on a phone (D78) and found them too big. WCAG 2.2 AA's 24×24px minimum (2.5.8) is the floor, and Nuxt UI's defaults meet it (`test/e2e/ui-foundations.test.ts` measures every Nuxt UI control on a phone). The customer's screens were bigger for a day (D341), and the owner refused that too (D343).
- **A customer screen has one markup at every width (D343).** CSS adapts it: grid columns, flex, container queries. Never a phone and a desktop version with one hidden. The top is `<CustomerHeader>`; a page has at most one main button, in a `<BottomActionBar>` above the bottom bar below `lg`. A disabled main button there is grey, never a paler version of the cafe's color.
- **Checkboxes, radios and switches** (16–20px boxes) get a larger **invisible** hit area below `sm`, set once in `app/app.config.ts` (a `max-sm:after:` inset on the control): 44px to tap, no visual change.
- **Pages and components never add `min-h-*`/`min-w-*` or size props for touch** (D74), and there's no broad CSS selector for it. A size change is a theme change in `app.config.ts`, for every page.
- **Where a target should be large, make it large by content, not by overrides:** a record's row is one button holding its name and meta line ([compact row composition](./page-patterns.md#compact-row-composition)), which is naturally 44px or taller.
- **A choice among a few options** (an item's sizes, milks, add-ons) is a plain `URadioGroup` or `UCheckbox` whose row fills the width (D343): name left, price right, the whole row the target. Each group is a block: a semibold heading with its rule badge, a divider between groups. Put a group's spacing on a wrapper, not the `fieldset`: its padding ignores the `legend`. Example: `MenuItemDetail.vue`.
- Adjacent targets keep at least `gap-2` (8px) between their hit areas on compact.
- A record in a list has **one large content target** that opens it, with its actions trigger beside it as a sibling, never inside it ([page-patterns → Compact row composition](./page-patterns.md#compact-row-composition)).

## 6b. Counter screens (owner, 2027-01-02, D342, D344)

The counter itself, Orders, Finished today, New order and Sold out. Control sizes are those of [§6](#6-density-and-touch-targets) (D81).

- **From 768px one screen of three parts,** each scrolling by itself: a rail of links (80px), the page in the middle, the open order on the right (`w-86`). Below that a phone's page with a bar at the bottom. The frame is `CounterShell`; the width is `isTablet` ([§1 of the responsive layout](./responsive-layout.md#1-width-classes-owner-directed)).
- **Look:** a white surface, thin lines between rows in place of a box for each, underlined tabs (`UTabs` `link`), one soft primary tint for what is chosen, one solid button per area. A row's own button is soft.
- **Status is a colored word:** To pay (`warning`), Preparing (`info`), Ready (`success`). 5 minutes or less to pay is `error`. Never the color alone.
- **On a phone** the four tabs with their counts are whole at 360px, and the search button is at the end of the branch's row; its field opens under the tabs (D347). Both stay in `CounterSearch`.
- **Large targets come from whole rows and tiles,** not from a size: a row, a strip card and a menu tile open with a tap anywhere on them; the keypad's keys fill their grid, 44px or more and 8px apart.
- **Links keep their words at every width,** the icon over the word. The bar is away while a payment or a cancellation is open.
- **More** is a menu beside the rail and a sheet on a phone, without a handle ([§8](#8-surface-hierarchy)): Cafe, This device and the person.
- **Photos** (`CounterPhoto`) come from the branch's menu by the line's `itemId`. Not found: no photo and no grey box. An order never waits for them.
- **Money is typed on the app's keypad** (`CounterCashPad`): real fields with `inputmode="none"`, a cursor drawn in the chosen one (still with reduced motion), keys without boxes that light up when pressed. The change and Confirm are in the footer, which never scrolls. The change is announced after a pause in typing, not at each key.
- **The open order changes only when the cashier chooses.** Once one is done the next takes its place, and its buttons wait 0.7 s for a finger that is still tapping.
- **A screen turned to the customer** (`CounterKhqrCustomer`) is white in dark mode too and shows only that order. `facing:` hides messages meanwhile.

## 6c. Customer screens (owner, 2027-01-02, D345)

The menu, Your order, an order, Orders, Account and the other pages a customer can open (`isCustomerPath`). `<html data-customer>` marks them, so their look is set once and the admin and the counter keep theirs. **Never restyle one of these pages with loose classes.**

- **Where the look lives:** colors and radius as tokens under `html[data-customer]` in `app/assets/css/tailwind.css`; a component's shape as `in-data-customer:` classes in `app/app.config.ts`. Sizes stay Nuxt UI's (D81).
- **Clear, not soft.** All text is at least 7:1 on what is behind it, what is off or sold out 4.5:1, and the borders of what people operate (fields, choices, outlined buttons, the + button) 3:1, in light and dark. **Lines that only decorate are quiet (D347):** a card's border and a divider are `border-default` (neutral-200, dark neutral-800), and the surface separates the cards. A line that says "tap here" is `border-accented`. Only Nuxt UI's tokens and palette steps make this, never a new hex color. `test/e2e/customer-contrast.test.ts` measures what the browser painted: add a new screen or state there.
- **Few words:** only what the customer needs to order. No second sentence that repeats the first, no count nobody uses, the total once.
- **Nothing on the screen:** `<EmptyScreen>` ([ui-helpers](./ui-helpers.md#emptyscreen)), a drawing, a short title, one line and at most one button. Never an illustration of a page's own.
- **An order line** is `OrderLine`, on Your order and in the card beside the menu: photo, name, choices, price, Edit only when there is something to choose, and the quantity, whose − is a bin at 1 and removes with Undo. One note for the whole order, never one on a line.

## 7. Icons

- Lucide only, bundled at build time; write names as literal strings (D18).
- `size-4` inline with text, `size-5` standalone. Decorative icons are hidden from assistive technology (`UIcon` is by default); icon-only buttons need an `aria-label` and a tooltip on expanded.
- **One icon per concept**, app-wide:

| Concept | Icon | Concept | Icon |
|---|---|---|---|
| Create | `i-lucide-plus` | Row actions | `i-lucide-ellipsis-vertical` |
| Edit | `i-lucide-pencil` | Search | `i-lucide-search` |
| Archive | `i-lucide-archive` | Restore | `i-lucide-archive-restore` |
| Reorder mode | `i-lucide-arrow-down-up` | Drag handle | `i-lucide-grip-vertical` |
| Move up / down | `i-lucide-arrow-up` / `i-lucide-arrow-down` | Back | `i-lucide-arrow-left` |
| Save | `i-lucide-save` | Close | Nuxt UI's close icon |
| Info note | `i-lucide-info` | Error | `i-lucide-circle-alert` |
| Busy | `i-lucide-loader-circle` (spinning) | Time | `i-lucide-clock` |

A feature's own icon is the one in its `navigation.ts`; its cards reuse it rather than picking icons per record.

## 8. Surface hierarchy

From the page outwards:
1. **Page** (`UDashboardPanel` body, `bg-default`).
2. **Section**: a heading plus content, separated by space or `USeparator`. Prefer sections to boxes.
3. **Card** (`UCard`, `variant="outline"`): one record in a collection, or one group of settings. **No card inside a card.** Rows inside a card use `divide-y`. A card's header is a quiet `bg-elevated/25` strip (`app.config.ts`, D126), so a group's title reads as its heading.
4. **Overlays**: `AppModal`, `AppSlideover`, `AppDrawer` (never `UModal`, `USlideover` or `UDrawer` themselves, below and [Overlays](#overlays)), menus and popovers. They're the only surfaces with shadows (Nuxt UI's own).

**Which surface (owner, 2026-10-02, D126):**

| What | Surface |
|---|---|
| The admin page | `bg-default` |
| A number (Reports Summary, a status card, a current rate) | [`<StatCard>`](./ui-helpers.md#statcard): Nuxt UI's `subtle` card, `bg-elevated/50` with a light ring, muted label, large value. Never a number styled by hand on a white box |
| A small figure inside a card (Current orders' three counts, the current rate beside its form) | `rounded-md bg-elevated/50 p-3` to `p-4`, no ring |
| A record with actions (a menu item, an option set, a dining table) | Outline card, white |
| A group of settings (Branch information, Weekly hours) | Outline card with a header; the strip comes from `app.config.ts` |
| A table header row, a main-category row | `bg-elevated/50` |

**Drawers and bottom sheets don't drag (owner, 2026-10-02, D126).** A sheet that moves under a finger closes by accident while its content scrolls or a stepper is tapped. `<AppDrawer>` is `UDrawer` with no handle and no dragging, its X on by default; it closes with X, a tap outside, Escape or Back (D201). `UDrawer` is a lint error anywhere else (`eslint.config.mjs`).

**Overlay layout and backdrop (owner, 2026-10-13, D165, D166):** see [§17 → Overlays](#overlays).

Alerts (`UAlert`, `variant="subtle"`) are for states that need action or explain a blocked action (conflict, archived, load error). A page's standing explanation is a muted intro paragraph, not an alert (D74).

## 9. Action hierarchy (owner-directed)

| Level | Style | Rule |
|---|---|---|
| Primary | `UButton` solid, `color="primary"` | **One per page** (the navbar's `#right`, e.g. "New rule"), and **at most one per card** or overlay footer |
| Secondary | `color="neutral" variant="outline"` | Cancel, Manage/View, Reorder |
| Tertiary | `variant="ghost"` or `variant="link"` | Inline and low-emphasis actions, presets |
| Destructive trigger | `color="error" variant="soft"` | Archive group, Archive option set |
| Destructive confirm | The confirm dialog's `danger` button | Only inside `useConfirm` / `useMutation` `confirm` |
| Overflow | `⋮` `UDropdownMenu` (or a bottom sheet on compact, see [page-patterns](./page-patterns.md#6-bottom-sheets)) | Everything beyond the one or two visible actions |

- A destructive action is never the primary button, never shown as the only visible action, and always confirms (with the effect in words).
- A disabled action that the user can't use yet stays visible with the reason (tooltip on expanded, description in menus and sheets).
- Labels are verb + object; icons don't replace labels for primary and secondary actions.

## 10. Status, badges and pills

- Status (Active, Archived, Draft, Required) is a `UBadge variant="subtle"` **with text**, plus an icon where helpful. Color alone never carries it.
- Badges are for status and counts. Plain attributes (a price, a category, a rule) are text, not pills. A row shows at most two badges.
- Chips (outline badges) are only for short previews of values (Options), capped with "+N more".

## 11. Motion

- Use Nuxt UI's transitions (overlays, menus, collapsibles). App-level motion is limited to state feedback: a moved row sliding to its place (`useReorderTransition`, [§17](#reordering)), a moved row's brief highlight, a spinner, the refresh bar and its dimming (`<RefreshBar>`), a fade of a bulk bar. It lasts ≤200ms, or ≤1.5s for a highlight that fades.
- **Rows that come and go (owner, 2026-11-05, D263):** a list whose rows are added or removed by the data (the order's lines, the counter's queue) uses `useListTransition` on a `<TransitionGroup>`: a row added fades in, a row removed fades out where it stood while the rows after it slide up (timing in the curves rule below). A search, tab, branch or layout change shows its rows at once (`instantWhen`); so does the first render. Rows need stable keys and a `relative` container. A leaving row is `aria-hidden` and `inert`.
- **Appearing feedback (D263), set once in `app.config.ts` or the shared component, never per page:** a field's error and every `UAlert` ease in from just above (`animate-reveal`, 150 ms); `<ListEmptyState>` fades in (`animate-fade-in`); a count that changed bumps (`animate-bump`, re-keyed by the count on an `inline-block`: the order's "N items"); a pressed button sinks to 97 % (not disabled or loading ones, and **never link-style ones**: any `scale` makes the button the containing block of its `::after`, so a card's stretched link, `after:absolute after:inset-0` on a `variant="link"` button, shrank to the button on press and lost the click). A stretched link stays `variant="link"`.
- **Leaving and controls (owner, 2026-11-05, D264):** a field's error eases out when fixed, then its help fades in (`UFormField` patched with a `<Transition>`, see the upgrade profile); a form's error alert (`<FormErrorAlert>`) eases out. Other conditional `UAlert`s ease in only: each sits in its page's own `v-if` (78 of them), so a leave needs a `<Transition name="alert">` there; add one where an alert goes away while the user watches. A checkbox's box and a radio's dot pop in and shrink out (Reka keeps them until the exit ends), and the tick draws left to right; already-checked boxes pop once when a form opens. `<QuantityStepper>`'s number glides to the new one (D345). "Clear order" takes the lines out one after another (`useListTransition`).
- **Curves and timing (2026-11-06, D268):** `--ease-enter` `cubic-bezier(0.23, 1, 0.32, 1)` for what appears or leaves (a tap answers at once, then settles); `--ease-move` `cubic-bezier(0.2, 0, 0, 1)` for what is on screen and moves or resizes. Both are also utilities (`ease-enter`, `ease-move`). No `ease-in` on interface motion. A frequently repeated control is quickest (120 ms), a leave is faster than its enter (140 / 200 ms), a move or resize 200 ms. Things scale from 0.96, never from small, and don't bounce: the overshoot is for tiny controls only (a checkbox's pop). Animate `transform` and `opacity`; a height only with `AnimatedHeight` or the grid-row trick, and never both on the same change (`AnimatedHeight` follows a grid-row transition instead of easing it twice).
- **What moves together (D268):** a move and the height around it share the curve and duration, so what sits below (the order's totals, the drawer's top) travels with the rows and never jumps. A row added below the scroll is brought into view (`block: 'nearest'`).
- Wrap app-level transitions in `motion-safe:`; nothing essential depends on motion (`prefers-reduced-motion`).
- No decorative or looping animation, no animated status indicators. One exception: the drawing of a customer's `<EmptyScreen>` sways (owner, D345).
- **A customer's screens move a little more (owner, 2027-01-02, D345)**, on one curve, `--ease-glide` (`GLIDE` in `app/utils/motion.ts`), with `transform` and `opacity` only, except a folding row:

  | What | How | Where |
  |---|---|---|
  | Another screen | the content slides 24px in 260 ms, from the left going back; the header and the bottom bar stay, and nothing waits for the old screen | `useScreenSlide` |
  | A sheet | up from 60% of its height in 260 ms while the page dims in 200, down in 180 | `tailwind.css` |
  | A removed line | folds in 200 ms, unfolds with Undo | `useFoldTransition` |
  | A quantity | one strip of digits glides in 280 ms, from where it is on quick taps | `<RollingNumber>` |
  | Something just added, placed or ready | pops or rises once | `glide`, `popFrames`, `animate-*` |

  Less motion leaves only fades. What was only read from storage never animates (`personActed`). Tests: `test/e2e/customer-motion.test.ts`.

## 12. Accessibility baseline (owner-directed: WCAG 2.2 AA minimum)

- **Contrast:** text meets 4.5:1 (3:1 for large text and UI boundaries). Use the matching token on tinted backgrounds (`text-primary` on `bg-primary/10`), never a lighter shade. **Light-mode primary text (owner-directed, approved 2026-09-28):** with `primary: 'amber'`, Nuxt UI's light-mode primary is the 500 shade, which as text on white is below 4.5:1 (links, the active tab, selected day toggles, outline badges). The fix is **one semantic theme variable**: set light mode's `--ui-primary` to a darker shade of the same primary palette in `app/assets/css/tailwind.css`, leaving dark mode on Nuxt UI's default. Never per page, never a palette class. **Done (D78): the 800 shade.** 700 passed on white but measured 4.4:1 on its own tint (`text-primary` on `bg-primary/10`: subtle badges), so 800; it passes on white, on the tint, and behind the white label of solid primary buttons. `test/e2e/ui-foundations.test.ts` measures all three in light mode, and primary text and solid buttons in dark mode.
- **Light-mode warning text (owner, 2026-09-28, D80):** the same fix for `warning`: Nuxt UI's yellow-500 is 1.9:1 on white, 700 gives 4.3:1 on its tint, so light mode's `--ui-warning` is the **800** shade (6.8:1 on white, 5.8:1 on the tint); dark mode keeps 400. Measured in the same test file.
- **Success, error and info (owner, 2026-09-28, D80):** fixed the same way, each at the lightest shade that passes on white, on its tint and on that tint over a soft panel (`bg-elevated/50`): success **800**, error **700**, info **700** (600 until 2026-12-22: 4.3:1 on the counter queue's Preparing badge; Nuxt UI's 500 shades measured 2.2, 3.8 and 3.8:1 on white). Dark mode keeps Nuxt UI's 400 shades, which pass on the dark background and on their tints. Every status color is measured in `test/e2e/ui-foundations.test.ts`.
- **Focus:** never remove focus outlines. Nuxt UI's focus-visible rings are the style. After an action, focus goes somewhere sensible: the next row after a delete, the moved row after a reorder, the trigger after a dialog closes.
- **Names:** every control has a visible label or `aria-label`; row actions name their record ("Actions for Oat milk").
- **Structure:** landmarks from the dashboard shell, headings in order, lists as `ul`/`ol`, tables as `UTable` with headers.
- **Announcements:** async results reach screen readers: toasts (`aria-live`), inline alerts, `role="status"` for "Saving…/Saved", `aria-live="polite"` for reorder positions. A loading skeleton named for screen readers is `role="status"` with `aria-busy="true"` and `aria-label="Loading …"`, like `ListSkeleton`: without a role, `aria-label` on a `div` is ignored (D256).
- **Scrolling regions:** a region that scrolls must be reachable by keyboard. When its content can have nothing focusable (a report of figures on an empty day), the content block is `role="region"` with an `aria-label` and `tabindex="0"`, with `focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary`; focused, the scroll keys scroll the region (axe `scrollable-region-focusable`; Safari doesn't make scrollers focusable). Example: `SummaryPage.vue`. Test such pages empty, not only with data that happens to hold a link.
- **Input:** everything works by keyboard; no hover-only information (tooltips duplicate something reachable); gestures have button alternatives ([page-patterns → Gestures](./page-patterns.md#7-gestures)).
- **Reflow and zoom:** content works at 320 CSS px wide and at 200% text zoom without two-dimensional scrolling ([checklist](./ui-review-checklist.md)).

## 13. Page width (owner, 2026-10-02, D126)

On a wide screen an admin page's content is centered and capped, so lines stay short and the eye doesn't travel across a 1920px screen. **Pages set no breakpoints and no max-width.** The navbar, the toolbar and the body share one side padding, `--page-gutter` (`app/assets/css/tailwind.css`, applied in `app.config.ts`), so the title, the tabs and the content line up:

| Page type | Width | How |
|---|---|---|
| Lists, tables, reports, detail pages (the default) | 80rem (1280px) | nothing |
| Settings and forms (Branch, Payments, Telegram, Sample data, the Menu item editor) | 56rem (896px) | `class="page-narrow"` on the page's `UDashboardPanel` |

Below the cap the side padding is Nuxt UI's (16px, 24px from `sm`). The width is the panel's, so it holds beside the sidebar and the assistant panel. The customer site and the counter have their own layouts.

## 14. Dropdowns (owner, 2026-10-02, D126)

Pick by **where the items come from**, not by how many there are today:

| Items | Component |
|---|---|
| A fixed set the code defines that never grows: status, role, sort, order type, payment method | `USelect` |
| **The cafe's own records**, which grow with use: categories, branches, availability rules, add-on groups, staff | [`<RecordSelect>`](./ui-helpers.md#recordselect): `USelectMenu` with a search box and virtual scroll; a combobox like `USelect` (its `aria-label` names it, the text on it is its value, D152) |
| A long fixed list: time zones, countries | `USelectMenu` with `virtualize` and a search box (the Branch time zone) |
| Records that can reach thousands: menu items, customers, orders | `USelectMenu` searched on the server (typing asks the API, results in pages). None yet |

- Search matches anywhere in the label: "milk" finds "Tea › Milk Tea".
- "All …" and "None" (`pinned`) stay first and are never filtered out; no match says "No categories match “…”".
- Virtual scroll is always on for records: it costs nothing on a short list and keeps a long one fast (only the rows in view are in the page).
- Exception: the customer site's branch choice stays a `USelect` (a handful of branches; the menu's JavaScript is kept small, D123).

## 15. Tabs and the sidebar (owner, 2026-10-02, D126)

- Tabs in a `UDashboardToolbar` are [`<ToolbarTabs>`](./ui-helpers.md#toolbartabs): the toolbar's full-width line is the tabs' line, with the active tab's underline on it. Never two lines.
- Status tabs (`<StatusTabs>`) have no line of their own either.
- Tabs anywhere else (a section switcher in a page body, a panel) keep Nuxt UI's `link` line, full width.
- A page's tabs are kept in the URL with [`useUrlTab`](./ui-helpers.md#useurltab) (`?tab=tables`): a reload or a shared link opens the same tab, Back still leaves the page, and switching never asks about unsaved changes.
- **Tabs that don't fit scroll (D128):** every `UTabs` row scrolls sideways with its scrollbar hidden; a label is never cut or shortened. The active tab is brought to the middle of the row when it changes (a tap, the keyboard, the URL) and on load ([`useCenteredTab`](./ui-helpers.md#usecenteredtab)); only the row scrolls, never the page.
- **Scrollbars are thin everywhere:** `tailwind.css` sets `scrollbar-width: thin` (width only, the browser's colors stay) on every element (`@layer base`), so modals, drawers, `UDashboardPanel` bodies and menus all match without a class on each (`scrollbar-width` isn't inherited, so html/body alone only styled the page). A utility on the element (`scrollbar-none`, `scrollbar-hover`, `scrollbar-auto`) overrides it.
- **Lists that scroll in their own box** (the order panel's lines) use the `scrollbar-hover` utility (`tailwind.css`): the thumb fades in on hover or keyboard focus and is transparent otherwise. The thin gutter is always reserved, so content never shifts. Use it on inner scroll areas, not the page.
- The sidebar's active item is the section the page is in, also on pages under it (`/admin/branches/<id>`, `/admin/products/new`): `withActiveItem` in `app/utils/navigation-active.ts`, used by the layout. Features add nothing.

## 16a. List toolbars and modes (owner, 2026-10-02, D129)

- A list toolbar never scrolls sideways: search on its own line on phones, one line with icon actions on tablets, labels from `xl`; mode actions behind `⋯` on phones ([responsive-layout §5](./responsive-layout.md#5-page-anatomy)).
- A mode (Select, Reorder) is a toggle: the button that starts it leaves it. Bulk bars carry actions only: the count on one line and, on phones, the actions in equal widths on the next.

## 16. Pagination and quantities (owner, 2026-10-02, D128)

- **Every paginated list ends with [`<ListPagination>`](./ui-helpers.md#listpagination):** "Page [n] of N · Rows per page" on the left, first / previous / numbers with ellipsis / next / last on the right; on phones previous, "Page [n] of N" and next, with rows per page under them. Rows per page is 10, 20, 50 or 100, kept in the URL; changing it goes back to page 1. Never a bare `UPagination`.
- **Every quantity is a [`<QuantityStepper>`](./ui-helpers.md#quantitystepper)** (− n + in a pill), never `UInputNumber`: on touch screens it opens no keyboard. Its limits come from the rule it serves (20 per line for customer orders, D98; 99 by default).
- **A customer's order line:** [§6c](#6c-customer-screens-owner-2027-01-02-d345).

## 17. Expected behavior (owner, 2026-10-13, D165, D166)

How controls behave, so every screen behaves the same. Each rule names what enforces it; [ui-review-checklist](./ui-review-checklist.md) checks the rest.

### Overlays

- **Back closes the overlay on top and stays on the page (D201).** A phone's Back (Android's button or edge swipe, iOS's edge swipe) is a history back, so every open modal, slide-over and drawer has a history entry of its own (`app/utils/overlay-history.ts`). Back works like Escape on the top one only: unsaved input asks first, an overlay that can't be dismissed stays, and the confirm dialog takes Back as Cancel. The next Back leaves the page. Closing it another way (X, Save) leaves no entry behind. Use `<AppModal>` / `<AppSlideover>` / `<AppDrawer>`: `UModal`, `USlideover` and `UDrawer` are lint errors elsewhere. Nuxt UI's own overlays (the sidebar's phone menu, the search palette, the assistant's phone sheet) call `useOverlayBack`. An overlay the page keeps in its address (`?item=`, `?order=`) passes `routed`: Back is already its route change. No custom swipe gestures: the system's own edge swipe is the gesture. Menus and popovers don't take Back.
- **The backdrop is black** behind every modal, slide-over and drawer: `bg-black/50` (`/60` in dark mode), set once in `app.config.ts`. Nuxt UI's light `bg-elevated/75` left the page almost as bright as the dialog.
- **A drawer's spacing is each part's own padding**, never the container's padding or gap (`app.config.ts` → `drawer`): the header `px-4 pt-4`, the body `p-4`, the footer `px-4` with the safe area at the bottom. **Only the body scrolls**, between a header and footer that stay in view; its scrollbar is at the drawer's edge, and the padding is inside the scrolling area, so the first and last content is never cut against the header or footer. A page adds borders or a footer's layout (`flex-row`), never spacing.

### Forms and their errors

- **An error appears** when the field's value changes (typing, picking, ticking) or the form is submitted, **never merely because a field was left**. Tabbing through an empty field shows nothing; the required-field messages appear on submit. Every `UForm` sets `:validate-on="['input', 'change']"`: Nuxt UI's default also validates on `blur`, so a form without the prop shows errors the moment a field is left ([forms → Validation timing](./forms.md#validation-timing)).
- **An error leaves the moment it's fixed, wherever the fix is.** A rule across fields (At most not below At least, two add-ons with one name, the two new passwords) clears when either field fixes it, and an error on a removed row goes with the row: every form calls `useFormErrorRecheck(form)` ([forms → Errors](./forms.md#useformerrorrecheck)). Fixing one field never shows new errors on fields not reached yet.
- **A server's error on a field** (`setErrors`: a name already used) stays until that field is edited, or the form is submitted again.
- **A removed or moved row takes its errors with it.** A row's error is named by its position (`values.2`), so removing a row must not leave the error for the row that moves into its place. Remove and move rows with `useFormRowErrors` ([forms → Rows and their errors](./forms.md#rows-and-their-errors), D171); a list that removes rows any other way is a bug.
- **A failed submit goes to the first error.** The first invalid field, highest on the page, scrolls into the middle of the view and takes focus, wherever it is (the 15th value of a list, a field in a scrolled modal): `@error="focusFirstInvalid"` on every `UForm` ([forms → Errors on submit](./forms.md#errors-on-submit), D178).
- **A control inside a group's field gets its own `UFormField`.** A `UCheckbox` or `USwitch` takes the id and the error colour of the nearest field: inside the group's field (Add-ons), every label ticked the first box and every box turned red with the group's error. Give each its own `UFormField`, named after its value (`modifiers.1.isDefault`); a checkbox list that *is* the field (a promotion's branches) keeps the group's colour, with an `id` per box.

### Page banners and retries

- **A page banner never leaves for the length of a retry.** An error or warning banner above the content (Review order's refusal, "Pay for your waiting order first") stays on screen while the same action is sent again. Clearing it on press collapses the banner, the content below jumps up, and it jumps back when the server refuses again: the page shakes. The button's own loading state says that something is happening.
- **It is replaced by the next answer, or dropped when it stops being true:** a success, a new failure (the text changes in place), or the page's state moving on (new prices, a fresh quote). Clear it in those places, never at the start of the request. Review order: `useCheckout.place()`.
- **Its action buttons ("Try again") are disabled while the action is in flight**, so a second press can't start a second request.

### Controls that save when changed

A checkbox or switch that saves at once (Preselected, Sold out, a notification switch) **never blocks the others**:

- It moves **at once**; only its own row shows that it's saving (a spinner beside it), and the rest of the page stays usable.
- **Separate records** (each sold-out switch is its own row) are sent in parallel.
- **Records under one version** (an add-on group's add-ons share the group's version, D59) are sent **in turn**: each change after the previous answer, with the version it gave (`usePreselectQueue`). Changing a control back before its turn sends nothing.
- **A refused change puts the control back** and says why (a toast; a conflict also on the page with Reload). A rule (the group's maximum) is checked on the controls as shown, not as last saved.
- No success toast for each change: the control itself shows it.

### Reordering

- **Move up / Move down are chevrons** (`i-lucide-chevron-up` / `-down`), beside a drag handle (`i-lucide-grip-vertical`; ↑/↓ on it also move). Never arrows: they read as "sort".
- **A row moved by its chevrons or keys slides to its new place** (`useReorderTransition`, 200 ms, off for `prefers-reduced-motion`). A drag shows Sortable's own animation. Every reorder list does both: Categories, Options, an add-on group's add-ons, Menu items, the add-on groups in the item form.

### Times of day

- **Every time of day is a `<TimeInput>`**: AM/PM switches with a tap or click, because a phone's keyboard can't type A or P. `UInputTime` is a lint error elsewhere.

