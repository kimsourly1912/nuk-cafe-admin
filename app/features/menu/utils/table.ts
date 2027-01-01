/** How long a scanned table counts without asking: a long visit, not the next one (D338). */
export const TABLE_ASK_AFTER_MS = 4 * 60 * 60_000

/** Whether to ask "Are you still at Table 5?" before an order for it. One saved without a time is old. */
export const shouldAskTable = (table: { scannedAt: number }, now: number) => now - table.scannedAt >= TABLE_ASK_AFTER_MS
