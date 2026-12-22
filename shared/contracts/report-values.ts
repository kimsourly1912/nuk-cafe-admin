/**
 * Report limits and names the browser's pages use, apart from the schemas, like `order-values.ts`
 * (D309): one value from `reports.ts`, which exports them too, brings the orders contract and the
 * phone library behind it into what the browser downloads.
 */

/** The longest period a report covers, in business days (owner, 2026-09-30, R5). */
export const REPORT_MAX_DAYS = 93

/** A report's CSV file name: `riverside-2026-09-30-summary.csv`, `riverside-2026-09-01-to-2026-09-30-items.csv`. */
export function csvFilename(branchName: string, period: { from: string, to: string }, kind: 'summary' | 'items' | 'orders'): string {
  const branch = branchName.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'branch'
  const dates = period.from === period.to ? period.from : `${period.from}-to-${period.to}`
  return `${branch}-${dates}-${kind}.csv`
}

/** Whole days from one business date to another (both `YYYY-MM-DD`). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}
