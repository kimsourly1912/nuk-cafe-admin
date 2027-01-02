import { useMediaQuery } from '@vueuse/core'

/**
 * The viewport width class, for the choices CSS can't make: a full-screen `AppModal`, an `AppDrawer`
 * instead of a dropdown, which URL a list opens (D77, docs/reference/responsive-layout.md §1).
 * Layout that CSS can express uses Tailwind's `sm:` / `lg:` variants (or container queries) instead.
 *
 * The queries are Tailwind's own `sm` (40rem), `md` (48rem) and `lg` (64rem) breakpoints, written the way Tailwind
 * writes them, so JavaScript and CSS switch at the same width even with a larger browser font size.
 * Width only: never the user agent, touch or hover.
 *
 * `isTablet` is the counter's alone (D344): its tablet screen needs 768px for its three parts.
 *
 * @example
 * const { isCompact } = useLayoutContext()
 * <AppModal :fullscreen="isCompact">
 */
export function useLayoutContext() {
  /** Compact: narrower than `sm` (< 640px at the default font size). Phones. */
  const isCompact = useMediaQuery('(width < 40rem)')
  /** `md` and wider (≥ 768px): the counter's tablet screen (D344). Nothing else uses it. */
  const isTablet = useMediaQuery('(width >= 48rem)')
  /** Expanded: `lg` and wider (≥ 1024px). The persistent sidebar; below it the shell uses a drawer. */
  const isExpanded = useMediaQuery('(width >= 64rem)')
  return { isCompact, isTablet, isExpanded }
}
