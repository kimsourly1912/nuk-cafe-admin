/**
 * Keeps a local order in line with the latest list: ids that no longer exist are dropped, new
 * ones are appended. So a save never sends a partial or stale list, even if another tab added or
 * deleted a record while this order was being edited.
 */
export function mergeOrder(current: string[], available: string[]): string[] {
  const kept = current.filter(id => available.includes(id))
  return [...kept, ...available.filter(id => !kept.includes(id))]
}
