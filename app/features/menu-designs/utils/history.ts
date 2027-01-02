/** Undo and redo (D346): whole designs, which share every part that didn't change. */

export const UNDO_STEPS = 80

export interface History<T> {
  readonly past: readonly T[]
  readonly future: readonly T[]
}

export const emptyHistory = <T>(): History<T> => ({ past: [], future: [] })

/** A change was made: `before` is what undo goes back to. Redo ends here. */
export const recorded = <T>(history: History<T>, before: T): History<T> => ({ past: [...history.past, before].slice(-UNDO_STEPS), future: [] })

/** One step back from `current`; `null` when there is none. */
export function undone<T>(history: History<T>, current: T): { history: History<T>, value: T } | null {
  const value = history.past.at(-1)
  return value === undefined ? null : { value, history: { past: history.past.slice(0, -1), future: [...history.future, current] } }
}

export function redone<T>(history: History<T>, current: T): { history: History<T>, value: T } | null {
  const value = history.future.at(-1)
  return value === undefined ? null : { value, history: { past: [...history.past, current], future: history.future.slice(0, -1) } }
}
