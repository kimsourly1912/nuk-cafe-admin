/**
 * Report limits and names the browser's pages use, apart from the schemas, like `order-values.ts`
 * (D309): one value from `reports.ts`, which exports them too, brings the orders contract and the
 * phone library behind it into what the browser downloads.
 */

/** The longest period a report covers, in business days (owner, 2026-09-30, R5). */
export const REPORT_MAX_DAYS = 93

/** Letters of a branch's name a file name keeps: three bytes each in Khmer, and a name holds 255 bytes. */
const FILENAME_BRANCH_MAX = 60

/**
 * A report's CSV file name: `riverside-2026-09-30-summary.csv`, `riverside-2026-09-01-to-2026-09-30-items.csv`,
 * `ភ្នំពេញ-2026-09-30-summary.csv`. Letters, their vowel signs and digits of any script are kept
 * (Latin accents dropped); anything else becomes `-`, so no path, quote or line break gets through.
 */
export function csvFilename(branchName: string, period: { from: string, to: string }, kind: 'summary' | 'items' | 'orders'): string {
  const name = branchName.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036F\p{Cf}]/gu, '').normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-/, '')
  // Cut, a name never ends in `-` or in the Khmer sign that stacks the next letter (U+17D2).
  const branch = [...name].slice(0, FILENAME_BRANCH_MAX).join('').replace(/(?:-|\u17D2)+$/, '') || 'branch'
  const dates = period.from === period.to ? period.from : `${period.from}-to-${period.to}`
  return `${branch}-${dates}-${kind}.csv`
}

/** Whole days from one business date to another (both `YYYY-MM-DD`). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}
