/**
 * Nuxt UI's global configuration: the one place component styling changes (D74, D77,
 * docs/reference/ui.md). Pages never override color, size, radius or shadow.
 *
 * Touch targets (D81, ui.md §6): controls keep Nuxt UI's default sizes at every width (the owner
 * found 44px buttons too big on a phone). Only checkboxes, radios and switches get a larger
 * *invisible* hit area below `sm` (an `after:` inset): their 16–20px box is hard to hit, and nothing
 * changes visually. Classes here are added to Nuxt UI's own (tailwind-merge), per component.
 */
/** A checked control's indicator (checkbox box, radio dot): pops in, shrinks out (D264). */
const POP = 'motion-safe:data-[state=checked]:animate-pop-in motion-safe:data-[state=indeterminate]:animate-pop-in motion-safe:data-[state=unchecked]:animate-pop-out'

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
      slots: { list: 'overflow-x-auto scrollbar-none', trigger: 'shrink-0', label: 'overflow-visible whitespace-nowrap' },
      compoundVariants: [{ orientation: 'horizontal', variant: 'link', class: { indicator: 'bottom-0' } }],
    },
    // Surfaces (D126, ui.md → Surfaces): a card's header is a quiet strip, so a group's title reads as
    // its heading; numbers use <StatCard> (the soft `subtle` card).
    card: {
      slots: { root: 'in-data-customer:rounded-2xl in-data-customer:shadow-sm', header: 'bg-elevated/25' },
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
    // The default switch is 36×20px: 4px more on each side and 12px above and below. On a customer's
    // screens one that is off has the fields' border color, 3:1 on the card (D345).
    switch: { slots: { base: 'max-sm:relative max-sm:after:absolute max-sm:after:-inset-x-1 max-sm:after:-inset-y-3 in-data-customer:data-[state=unchecked]:bg-(--ui-border-accented)' } },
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
        content: 'in-data-customer:rounded-2xl in-data-customer:sm:max-w-115',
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
        content: 'in-data-customer:rounded-t-2xl',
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
          class: { base: 'in-data-customer:disabled:opacity-100 in-data-customer:aria-disabled:opacity-100 transition-[color,background-color,border-color,text-decoration-color,fill,stroke,scale] motion-safe:not-disabled:not-aria-disabled:active:scale-[0.97]' },
        },
        // On a customer's screens a main button that can't be pressed is plainly grey, not a paler main
        // button (D341, D343). One that is working (`loading`, which also disables it) keeps its color.
        { color: 'primary', variant: 'solid', loading: false, class: { base: 'in-data-customer:disabled:bg-accented in-data-customer:disabled:text-muted in-data-customer:disabled:opacity-100 in-data-customer:aria-disabled:bg-accented in-data-customer:aria-disabled:text-muted in-data-customer:aria-disabled:opacity-100' } },
        // A customer's buttons under the pointer get darker, never paler: their words stay at 7:1 (D345).
        { color: 'primary', variant: 'solid', class: { base: 'in-data-customer:hover:bg-(--ui-text-primary) in-data-customer:active:bg-(--ui-text-primary)' } },
        { color: 'error', variant: 'solid', class: { base: 'in-data-customer:hover:bg-(--ui-text-error) in-data-customer:active:bg-(--ui-text-error)' } },
        { color: 'neutral', variant: 'soft', class: { base: 'in-data-customer:bg-accented in-data-customer:hover:bg-accented/75' } },
        { color: 'neutral', variant: ['outline', 'soft', 'subtle', 'ghost', 'link'], class: { base: 'in-data-customer:disabled:text-muted in-data-customer:aria-disabled:text-muted' } },
      ],
    },
  },
})
