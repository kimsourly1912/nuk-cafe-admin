/**
 * Marks a customer's page on `<html data-customer>` (D341), for the few styles that are only theirs
 * (`in-data-customer:`): the grey disabled main button and messages above the bottom bars. On `<html>`,
 * so sheets and messages, which live outside the page, get it too. Called once per shell (`app.vue`,
 * `error.vue`).
 */
export function useCustomerMark() {
  const route = useRoute()
  useHead({ htmlAttrs: { 'data-customer': () => (isCustomerPath(route.path) ? '' : undefined) } })
}
