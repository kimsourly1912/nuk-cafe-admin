import { Time } from '@internationalized/date'

/**
 * A time of day for `UInputTime` (Availability rules and Branch hours, D91). Apart from `clock.ts`:
 * the customer's menu uses that one, and importing `Time` there put the whole calendar library into
 * the file every page loads (D313).
 */

/** Minutes after midnight as `UInputTime`'s value; `undefined` stays empty. */
export const minuteToTime = (minute?: number) => (minute === undefined ? undefined : new Time(Math.floor(minute / 60) % 24, minute % 60))

/** `UInputTime`'s value as minutes after midnight; `undefined` when cleared. */
export function timeToMinute(time: unknown): number | undefined {
  if (!time || typeof time !== 'object' || !('hour' in time) || !('minute' in time)) return undefined
  return Number(time.hour) * 60 + Number(time.minute)
}
