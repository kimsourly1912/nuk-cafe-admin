/**
 * Sent by the customer site's own sign-in pages, never by the admin, the counter or the console
 * (D317): only then does the server offer to add this browser's guest orders to the account.
 */
export const CUSTOMER_SIGN_IN_HEADER = 'x-customer-sign-in'
