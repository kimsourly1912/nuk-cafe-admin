/**
 * Nuxt UI's global configuration: the one place component styling changes (D74, D77,
 * docs/reference/ui.md). Pages never override color, size, radius or shadow.
 *
 * Touch targets (D81, ui.md §6): controls keep Nuxt UI's default sizes at every width (the owner
 * found 44px buttons too big on a phone). Only checkboxes, radios and switches get a larger
 * *invisible* hit area below `sm` (an `after:` inset): their 16–20px box is hard to hit, and nothing
 * changes visually. Classes here are added to Nuxt UI's own (tailwind-merge), per component.
 *
 * Customer phone screens (D341, ui.md §6a) are the exception: `phone:` classes (tailwind.css) make main
 * buttons and fields 48px high with 16px text, and round controls 44px. They never reach the
 * workspaces, or any screen from `sm`.
 *
 * The counter's serving screens (D342, ui.md §6b) are the other: `serving:` classes make what a cashier
 * taps 48px high at every width, on the queue, Finished, New order and Sold out only (`CounterHeader`).
 */
/** A checked control's indicator (checkbox box, radio dot): pops in, shrinks out (D264). */
const POP = 'motion-safe:data-[state=checked]:animate-pop-in motion-safe:data-[state=indeterminate]:animate-pop-in motion-safe:data-[state=unchecked]:animate-pop-out'

/** A field on a customer's phone: 48px, and 16px text, so iPhones don't zoom in on it (D341). */
const PHONE_FIELD = 'phone:min-h-12 phone:rounded-xl phone:text-base'

export default defineAppConfig({
  ui: {
    colors: {
      primary: 'amber',
      neutral: 'stone',
    },
    // Page width (D126, ui.md → Page width): the navbar, the toolbar and the body share one side
    // padding, `--page-gutter` (tailwind.css), which centers them on a wide screen. A page opts into
    // the narrow width with `class="page-narrow"` on its UDashboardPanel; nothing else per page.
    dashboardNavbar: {
      slots: { root: 'px-(--page-gutter) sm:px-(--page-gutter)' },
    },
    dashboardPanel: {
      slots: { body: 'px-(--page-gutter) sm:px-(--page-gutter)' },
    },
    // The toolbar never scrolls sideways on a phone (responsive-layout §5): its items wrap, and the
    // left group (search, filters) takes the room it needs.
    dashboardToolbar: {
      slots: {
        root: 'px-(--page-gutter) sm:px-(--page-gutter) max-sm:flex-wrap max-sm:gap-y-2 max-sm:py-2',
        left: 'max-sm:min-w-0 max-sm:flex-1 max-sm:flex-wrap',
      },
    },
    // Tabs never cut a label (owner, 2026-10-02, D128): a row that doesn't fit scrolls sideways (no
    // scrollbar), tabs keep their width, and the link variant's underline sits inside the row (a
    // scrolling box clips what hangs below it). The tapped tab is centered by useCenteredTab.
    tabs: {
      slots: { list: 'overflow-x-auto scrollbar-none', trigger: 'shrink-0 serving:min-h-12 serving:justify-center', label: 'overflow-visible whitespace-nowrap' },
      compoundVariants: [{ orientation: 'horizontal', variant: 'link', class: { indicator: 'bottom-0' } }],
    },
    // Surfaces (D126, ui.md → Surfaces): a card's header is a quiet strip, so a group's title reads as
    // its heading; numbers use <StatCard> (the soft `subtle` card).
    card: {
      slots: { header: 'bg-elevated/25' },
    },
    // Invisible hit areas below `sm`: 16px box + 14px on each side = 44px. `overflow-visible` so the
    // hit area isn't clipped; the indicator keeps the box's rounding itself.
    checkbox: {
      slots: {
        base: 'max-sm:relative max-sm:overflow-visible max-sm:after:absolute max-sm:after:-inset-3.5',
        // D264: the box pops in and shrinks out (Reka keeps it until the exit ends); the tick draws.
        indicator: `max-sm:rounded-sm ${POP}`,
        icon: 'motion-safe:animate-tick',
      },
    },
    radioGroup: {
      slots: {
        base: 'max-sm:relative max-sm:overflow-visible max-sm:after:absolute max-sm:after:-inset-3.5',
        indicator: `max-sm:rounded-full ${POP}`,
        // A card's description is `text-muted`, 4.1:1 on the checked card's `bg-primary/10`: under AA (4.5:1).
        description: 'text-toned',
      },
    },
    // The default switch is 36×20px: 4px more on each side and 12px above and below.
    switch: { slots: { base: 'max-sm:relative max-sm:after:absolute max-sm:after:-inset-x-1 max-sm:after:-inset-y-3' } },
    // Overlays (owner, 2026-10-13, D166, ui.md → Overlays): behind a modal, slide-over or drawer the
    // page is dimmed with black, in both modes (Nuxt UI's light `bg-elevated/75` barely dimmed it).
    // A modal's header: the title and description leave room for the close button (absolutely placed,
    // so long text ran under it), wrap long words, and grow with their lines. No minimum height (the
    // default's centered a short title in it, and left a long one uneven padding): the text block is
    // at least the button's height and centers within it, so a short title still lines up with the
    // button and a long one has the header's padding all round.
    modal: {
      slots: {
        overlay: 'bg-black/50! dark:bg-black/60',
        header: 'min-h-auto items-start',
        wrapper: 'flex min-h-8 min-w-0 flex-1 flex-col justify-center pe-10',
        title: 'wrap-break-word',
        description: 'wrap-break-word',
        body: 'scrollbar-thin',
      },
    },
    slideover: { slots: { overlay: 'bg-black/50 dark:bg-black/60' } },
    // Drawers and sheets (D166): the spacing is each part's own padding, not the container's padding
    // and gap, so the body scrolls on its own between a fixed header and footer, its scrollbar at the
    // edge and its content never cut at the top or bottom (a page sets borders, never spacing).
    drawer: {
      slots: {
        overlay: 'bg-black/50 dark:bg-black/60',
        container: 'gap-0 overflow-hidden p-0',
        header: 'p-4 min-h-auto items-start',
        body: 'min-h-0 overflow-y-auto p-4 scrollbar-thin',
        footer: 'px-4 pb-[max(--spacing(4),env(safe-area-inset-bottom))]',
        title: 'wrap-break-word',
        description: 'wrap-break-word',
      },
    },
    // State feedback (D263, ui.md §11), played once, never with reduced motion (`motion-safe:`): every
    // alert eases in when it appears, so a message that pushes the form down reads as new rather than
    // as a jump. A field's error eases in and out through the patched UFormField (D264, tailwind.css). A pressed button sinks a little (not a disabled or loading
    // one), so a tap on a phone shows it was taken. `transition-colors` widens to `scale` (Tailwind's
    // `scale-*` sets the `scale` property, not `transform`).
    // **Never a link-style button, not even `scale-100`:** any `scale` makes the button the box its
    // `::after` is placed in, and a card's stretched link (`after:absolute after:inset-0`, always
    // `variant="link"`) shrank to the button on press, so the click was lost (products e2e).
    alert: {
      slots: { root: 'motion-safe:animate-reveal' },
    },
    button: {
      compoundVariants: [
        {
          variant: ['solid', 'outline', 'soft', 'subtle', 'ghost'],
          class: { base: 'transition-[color,background-color,border-color,text-decoration-color,fill,stroke,scale] motion-safe:not-disabled:not-aria-disabled:active:scale-[0.97]' },
        },
        // Customer phone screens (D341). Order matters: an icon-only button ends as the round one.
        { variant: ['solid', 'outline', 'soft', 'subtle', 'ghost'], size: ['md', 'lg', 'xl'], class: { base: 'phone:min-h-12 phone:rounded-xl phone:px-4 phone:text-base' } },
        { variant: ['solid', 'outline', 'soft', 'subtle', 'ghost'], size: ['xs', 'sm'], class: { base: 'phone:min-h-10 phone:rounded-lg phone:px-3 phone:text-sm' } },
        { variant: 'link', size: ['sm', 'md', 'lg'], class: { base: 'phone:min-h-10' } },
        { square: true, size: ['sm', 'md', 'lg'], class: { base: 'phone:size-11 phone:min-h-11 phone:shrink-0 phone:justify-center phone:rounded-full phone:p-0' } },
        // The counter's serving screens (D342).
        { variant: ['solid', 'outline', 'soft', 'subtle', 'ghost'], class: { base: 'serving:min-h-12' } },
        { variant: ['solid', 'outline', 'soft', 'subtle', 'ghost'], square: true, class: { base: 'serving:min-w-12 serving:justify-center' } },
        // A main button that can't be pressed is plainly grey, not a paler main button. One that is
        // working (`loading`, which also disables it) keeps its color.
        { color: 'primary', variant: 'solid', loading: false, class: { base: 'phone:disabled:bg-accented phone:disabled:text-muted phone:disabled:opacity-100 phone:aria-disabled:bg-accented phone:aria-disabled:text-muted phone:aria-disabled:opacity-100' } },
      ],
    },
    input: { compoundVariants: [{ variant: ['outline', 'soft', 'subtle'], class: { base: `${PHONE_FIELD} serving:min-h-12` } }] },
    textarea: { compoundVariants: [{ variant: ['outline', 'soft', 'subtle'], class: { base: PHONE_FIELD } }] },
    selectMenu: { compoundVariants: [{ variant: ['outline', 'soft', 'subtle'], class: { base: PHONE_FIELD } }] },
    select: { compoundVariants: [{ variant: ['outline', 'soft', 'subtle'], class: { base: PHONE_FIELD } }] },
    pinInput: { slots: { base: 'phone:h-12 phone:w-11 phone:rounded-xl phone:text-lg' } },
  },
})
