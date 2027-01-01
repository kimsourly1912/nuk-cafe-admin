import { expect, it } from 'vitest'
import { shouldAskTable } from '../utils/table'

it('asks about a table 4 hours after its scan, and about one saved without a time (D338)', () => {
  const scannedAt = Date.parse('2026-09-29T03:00:00.000Z')
  const hours = (count: number) => scannedAt + count * 3_600_000
  expect(shouldAskTable({ scannedAt }, hours(0))).toBe(false)
  expect(shouldAskTable({ scannedAt }, hours(4) - 1)).toBe(false)
  expect(shouldAskTable({ scannedAt }, hours(4))).toBe(true)
  expect(shouldAskTable({ scannedAt: 0 }, hours(0))).toBe(true)
})
