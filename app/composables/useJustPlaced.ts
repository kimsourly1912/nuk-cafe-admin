/**
 * The order placed a moment ago (D345): its page brings the voucher in instead of sliding like another
 * screen. Checkout says which one, and the order's page takes it once.
 */
export function useJustPlaced() {
  return useState<string | null>('order:just-placed', () => null)
}
