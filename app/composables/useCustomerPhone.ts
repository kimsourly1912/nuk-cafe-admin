/**
 * The phone style of the customer's screens (D339, ui.md → Customer phone screens). `phone:` classes
 * (tailwind.css) apply below `sm` while the page is marked `data-customer`; the mark is on `<html>`,
 * so sheets and messages, which live outside the page, get it too. Called once per shell (`app.vue`,
 * `error.vue`).
 */
export function useCustomerMark() {
  const route = useRoute()
  useHead({ htmlAttrs: { 'data-customer': () => (isCustomerPath(route.path) ? '' : undefined) } })
}

/**
 * The same condition for what CSS can't decide. Only inside overlays and other parts the browser
 * alone renders: the server has no width (D95).
 */
export function useCustomerPhone() {
  const route = useRoute()
  const { isCompact } = useLayoutContext()
  return computed(() => isCompact.value && isCustomerPath(route.path))
}
